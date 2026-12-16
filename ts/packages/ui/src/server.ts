// 服务入口（桌面端设计第 7 版 §5.1、§5.2）：整个包唯一出现 Bun.serve 的地方——一层薄适配，里面全是照 WHATWG 写的
// Request/Response。步骤：拿锁（被占就报错退出 1）→ 生成控制令牌 → 起服务（只绑 127.0.0.1、端口 0、请求体上限设成
// 两倍）→ 写 owner.json 再读回来核对 → 写握手行（stdout 只此一行）→ 起生命周期（stdin EOF、空闲时限、信号）→ 等
// 关停。关停只做一次，另设 3 秒看门狗强制退出。
import { pidAlive } from "@themis/base/process";
import { resolveGlobalConfigHome } from "@themis/config/global-store";
import { EXIT_ERROR, EXIT_OK, type UiArgs, type UiIo } from "./main.ts";
import { createApp, type App } from "./app.ts";
import { errorResponse } from "./envelope.ts";
import { withSecurityHeaders } from "./localhttp/headers.ts";
import { randomToken } from "./localhttp/tokens.ts";
import { acquireUiLock, busyMessage, type UiLock } from "./lockdir.ts";
import { idleMs, IdleTimer, watchSignals, watchStdinEof } from "./lifecycle.ts";
import { CursorTable } from "./cursors.ts";
import { KernelRunner } from "./kernel.ts";
import { readRoutes, type ReadRoutesState } from "./readroutes.ts";
import { EventHub, eventRoutes } from "./events.ts";
import { JobTable } from "./jobs.ts";
import { jobRoutes } from "./jobroutes.ts";
import { secretEntryRoutes } from "./secretentry.ts";
import { smokeRoutes } from "./smokeroutes.ts";
import { hubRecheckRoutes } from "./hubrecheckroutes.ts";
import { hubWorkflowRoutes } from "./hubworkflowroutes.ts";
import { selfIterateRoutes } from "./selfiterateroutes.ts";
import { integrateRoutes } from "./integrateroutes.ts";
import { writeRoutes } from "./writeroutes.ts";
import { accountRoutes, ACCOUNT_KERNEL_ROUTE_NAMES, PkceSessionTable } from "./accountroutes.ts";
import { matchRoutes, MATCH_KERNEL_ROUTE_NAMES } from "./matchroutes.ts";
import { globalRoutes } from "./globalroutes.ts";
import { findRoute, type Route } from "./routes.ts";
import { ConfirmationTable } from "./confirmations.ts";
import { OperationTable } from "./operations.ts";

/** 测试入口才会传的覆盖项（CLI 与环境变量都碰不到）。 */
export interface ServeOverrides {
  readonly nonceTtlMs?: number | undefined;
  /** 同时在跑的内核子进程上限（缺省 4）。 */
  readonly maxConcurrent?: number | undefined;
  /** FIFO 队列长度（缺省 16）。 */
  readonly maxQueue?: number | undefined;
  /** 各读路由的时限覆盖（路由名 → 秒）：测试用短的时限触发 504，不必等真时限。 */
  readonly timeouts?: Readonly<Record<string, number>> | undefined;
  /** SSE 的 stat 轮询间隔（毫秒；缺省 2000）。 */
  readonly statIntervalMs?: number | undefined;
  /** SSE 的去抖（毫秒；缺省 300）。 */
  readonly debounceMs?: number | undefined;
  /** SSE 的心跳间隔（毫秒；缺省 15000）。 */
  readonly heartbeatMs?: number | undefined;
  /** Bun 的全局连接空闲超时（秒）：只给测试入口覆盖，生产路径保持缺省（不设）。 */
  readonly bunIdleTimeoutSeconds?: number | undefined;
  /** SSE 全局同时开着的订阅数上限（缺省 16）。 */
  readonly maxSubscriptions?: number | undefined;
  /** SSE 每个会话的订阅数上限（缺省 4）。 */
  readonly maxSubscriptionsPerSession?: number | undefined;
  /** 确认号的有效期（毫秒）：只给测试入口覆盖确认号的 TTL，生产路径用缺省值（不设数字字面量）。 */
  readonly confirmationTtlMs?: number | undefined;
  /** 可选内核命令前缀（仅测试覆盖用）。 */
  readonly commandPrefix?: readonly string[] | undefined;
}

/** Bun.serve 用到的这几样（ts/ 里没有 Bun 的类型声明，只声明用到的）。 */
interface BunServeOptions {
  readonly hostname: string;
  readonly port: number;
  readonly maxRequestBodySize: number;
  readonly development: boolean;
  /** 全局连接空闲超时（秒）：只由 ServeOverrides.bunIdleTimeoutSeconds 覆盖，生产路径不设。 */
  readonly idleTimeout?: number | undefined;
  readonly fetch: (request: Request, server: BunServer) => Response | Promise<Response>;
  readonly error: (error: unknown) => Response | Promise<Response>;
}

interface BunServer {
  readonly port: number;
  /** 只放宽某一条连接的空闲超时（SSE 订阅时对这一条请求调 timeout(request, 0)）。 */
  timeout(request: Request, seconds: number): void;
  stop(closeActiveConnections?: boolean): void;
}

interface BunLike {
  serve(options: BunServeOptions): BunServer;
}

/** 看门狗：关停之后 3 秒进程还在就强制退出（退出码照关停的那一个）。 */
const WATCHDOG_MS = 3000;
/** 请求体上限的两倍（64 KiB * 2）：让服务自己的计数先起作用，Bun 这一层只是第二道防线。 */
const MAX_REQUEST_BODY_BYTES = 131072;

/** 跑服务：返回进程退出码（0 正常关闭，1 已有服务在运行或起不来）。 */
export async function serveUi(args: UiArgs, io: UiIo, overrides: ServeOverrides = {}): Promise<number> {
  const bun = (globalThis as unknown as { Bun?: BunLike }).Bun;
  if (bun === undefined) {
    io.stderr.write("ERROR: 本机服务只能在 Bun 下运行\n");
    return EXIT_ERROR;
  }
  const configHome = args.configHome ?? resolveGlobalConfigHome();
  const acquired = await acquireUiLock(args.repo, { pid: process.pid, pidAlive, configHome });
  if (!("lock" in acquired)) {
    io.stderr.write(`ERROR: ${busyMessage(acquired.busy)}\n`);
    return EXIT_ERROR;
  }
  const lock: UiLock = acquired.lock;
  const assets = args.assets ?? "";

  let app: App | null = null;
  let server: BunServer | null = null;
  // 由内核子进程应答、可能跑满路由时限的两批路由（19 条读路由 + 12 条写路由）：在 bun.serve 之后才建，fetch 里迟绑定判定
  let kernelAnsweredRoutes: readonly Route[] | null = null;
  try {
    server = bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      maxRequestBodySize: 131072,
      development: false,
      // 全局连接空闲超时只由测试入口覆盖，生产路径保持缺省（不设数字字面量；服务端写数据不重置空闲计时，站主拍板 B）
      ...(overrides.bunIdleTimeoutSeconds === undefined ? {} : { idleTimeout: overrides.bunIdleTimeoutSeconds }),
      fetch: (request: Request, bunServer: BunServer) => {
        // SSE 订阅，与由内核子进程应答的读路由/写路由：只关掉这一条连接的空闲超时；其余请求不动，全局 idleTimeout 也不动
        const batch = kernelAnsweredRoutes;
        if (isEventsRequest(request) || (batch !== null && matchesBatch(request, batch))) bunServer.timeout(request, 0);
        return app === null ? Promise.resolve(notReady()) : app.fetch(request);
      },
      error: () => withSecurityHeaders(errorResponse(500, "服务内部错误"), { noStore: true }),
    });
  } catch (error) {
    lock.release();
    io.stderr.write(`ERROR: 起不了本机服务：${error instanceof Error ? error.name : "未知错误"}\n`);
    return EXIT_ERROR;
  }
  const running = server;

  const controlToken = randomToken();
  // 第 2 片：19 条只读数据路由各起一个内核子进程；执行器、句柄表与临时根目录都归服务所有，关停时收干净
  const runner = new KernelRunner({
    repo: args.repo,
    configHome,
    ...(overrides.commandPrefix === undefined ? {} : { commandPrefix: overrides.commandPrefix }),
    ...(overrides.maxConcurrent === undefined ? {} : { maxConcurrent: overrides.maxConcurrent }),
    ...(overrides.maxQueue === undefined ? {} : { maxQueue: overrides.maxQueue }),
  });
  const readState: ReadRoutesState<string | null> = { repo: args.repo, configHome, runner, cursors: new CursorTable(), transcript: args.transcript };
  // 第 3 片：SSE 广播中枢与作业表。订阅算活动、空闲判定看它们；关停时先 hub.close() 再 runner.shutdown()
  const hub = new EventHub({
    repo: args.repo,
    runner,
    ...(overrides.statIntervalMs === undefined ? {} : { statIntervalMs: overrides.statIntervalMs }),
    ...(overrides.debounceMs === undefined ? {} : { debounceMs: overrides.debounceMs }),
    ...(overrides.heartbeatMs === undefined ? {} : { heartbeatMs: overrides.heartbeatMs }),
    ...(overrides.timeouts?.["api.status.get"] === undefined ? {} : { statusTimeoutSeconds: overrides.timeouts["api.status.get"] }),
    ...(overrides.maxSubscriptions === undefined ? {} : { maxSubscriptions: overrides.maxSubscriptions }),
    ...(overrides.maxSubscriptionsPerSession === undefined ? {} : { maxSubscriptionsPerSession: overrides.maxSubscriptionsPerSession }),
  });
  const jobs = new JobTable();
  const timeouts = overrides.timeouts ?? {};
  // 第 5 片：预览确认号表与操作记录表。确认号只在内存里，服务退出即失效；表不写 .agent/
  const confirmations = new ConfirmationTable({
    ...(overrides.confirmationTtlMs === undefined ? {} : { ttlMs: overrides.confirmationTtlMs }),
  });
  const operations = new OperationTable();
  const pkceSessions = new PkceSessionTable();
  const writeState = { runner, confirmations, operations };
  const accountKernelSet = new Set<string>(ACCOUNT_KERNEL_ROUTE_NAMES);
  const matchKernelSet = new Set<string>(MATCH_KERNEL_ROUTE_NAMES);
  const rRoutes = readRoutes(readState, timeouts);
  const eRoutes = eventRoutes(hub);
  const jRoutes = jobRoutes(runner, jobs, timeouts);
  const accRoutes = accountRoutes({ configHome, runner, writeState, pkceSessions, writeTimeout: timeouts["api.write"] });
  const mRoutes = matchRoutes({ runner, writeState, writeTimeout: timeouts["api.write"] });
  const gRoutes = globalRoutes({ repo: args.repo, configHome });
  const wRoutes = writeRoutes(writeState, timeouts);
  const secRoutes = secretEntryRoutes(runner, jobs, timeouts);
  const smkRoutes = smokeRoutes(runner, jobs, timeouts);
  const recheckRoutes = hubRecheckRoutes({ runner, confirmations, jobs }, timeouts);
  const workflowRoutes = hubWorkflowRoutes({ repo: args.repo, runner, jobs }, timeouts);
  const siRoutes = selfIterateRoutes({ repo: args.repo, runner, jobs }, timeouts);
  const intRoutes = integrateRoutes(runner, jobs, timeouts);
  // 合成全部路由交给 createApp（新路由不并进 readRoutes()）
  const extraRoutes = [
    ...rRoutes,
    ...eRoutes,
    ...jRoutes,
    ...accRoutes,
    ...mRoutes,
    ...gRoutes,
    ...wRoutes,
    ...secRoutes,
    ...smkRoutes,
    ...recheckRoutes,
    ...workflowRoutes,
    ...siRoutes,
    ...intRoutes,
  ];
  // 读路由、写路由、凭据录入与新增内核备份路由由内核子进程应答、可能跑满路由时限：为它们放宽这一条连接的空闲超时
  kernelAnsweredRoutes = [
    ...rRoutes,
    ...wRoutes,
    ...secRoutes,
    ...smkRoutes,
    ...recheckRoutes,
    ...workflowRoutes,
    ...siRoutes,
    ...intRoutes,
    ...accRoutes.filter((route) => accountKernelSet.has(route.name)),
    ...mRoutes.filter((route) => matchKernelSet.has(route.name)),
  ];
  const appOptions = {
    port: running.port,
    assets,
    controlToken,
    extraRoutes,
    onActivity: () => timer.touch(),
    ...(overrides.nonceTtlMs === undefined ? {} : { nonceTtlMs: overrides.nonceTtlMs }),
  };
  const timer = new IdleTimer(idleMs(args.idle_timeout), () => {
    // 空闲判定：inflight 为 0、hub 订阅者为 0、作业表里没有在等或在跑的作业、操作表里没有在跑或排队中的写、没有等待中的 PKCE 会话
    if (app === null || app.inflight() > 0 || hub.subscribers > 0 || jobs.active() > 0 || operations.active() > 0 || pkceSessions.active() > 0) timer.touch();
    else shutdown(EXIT_OK);
  });
  app = createApp(appOptions);

  // owner.json 写完之后再读回来核对令牌：不一致就是锁被抢走了
  try {
    lock.writeOwner(running.port);
  } catch (error) {
    running.stop(true);
    timer.stop();
    lock.release();
    io.stderr.write(`ERROR: 写不了锁的持有者信息：${error instanceof Error ? error.name : "未知错误"}\n`);
    return EXIT_ERROR;
  }
  const owner = lock.readOwner();
  if (owner === null || owner.token !== lock.token) {
    running.stop(true);
    timer.stop();
    io.stderr.write("ERROR: 锁目录被别的进程抢走了（.agent/.ui.lock）\n");
    return EXIT_ERROR;
  }

  // 握手行：stdout 只此一行，字段与次序照合同
  const nonce = app.issueBootstrap();
  io.stdout.write(
    `${JSON.stringify({
      themis_ui: 1,
      bootstrap: `${app.origin}/bootstrap/${nonce}`,
      origin: app.origin,
      control: controlToken,
      pid: process.pid,
    })}\n`,
  );

  const stopStdin = (): void => {
    const stream = process.stdin as unknown as { destroy?: () => void } | null | undefined;
    try {
      stream?.destroy?.();
    } catch {
      // 已经关了
    }
  };

  let exitCode = EXIT_OK;
  let finished = false;
  let finish: () => void = () => {};
  const shutdown = (code: number): void => {
    if (finished) return;
    finished = true;
    exitCode = code;
    // 看门狗只在关停开始时设：3 秒还没退完就强制退出（不挂住外壳）
    const watchdog = setTimeout(() => process.exit(exitCode), WATCHDOG_MS);
    watchdog.unref();
    try {
      running.stop(true);
    } catch {
      // 已经停了
    }
    timer.stop();
    stopStdin();
    // 先关 hub（关全部流、清全部定时器、中止在跑的 status），再关 PKCE 环回会话，再 runner.shutdown()（A12：空闲退出走同一条路）
    hub.close();
    void pkceSessions.closeAll().catch(() => undefined);
    // 取消在跑的内核子进程、清空队列、删掉临时根目录（看门狗 3 秒兜底，不拖住外壳）
    void runner.shutdown().catch(() => undefined);
    lock.release();
    finish();
  };

  const detachSignals = watchSignals(() => shutdown(EXIT_OK));
  void watchStdinEof(process.stdin, () => shutdown(EXIT_OK)).finally(() => {
    detachSignals();
  });
  timer.touch();

  await new Promise<void>((resolve) => {
    finish = resolve;
  });
  detachSignals();
  return exitCode;
}

/** 服务还没建好时的占位响应（只可能出现在起服务与建应用之间的几毫秒里）。 */
function notReady(): Response {
  return withSecurityHeaders(errorResponse(503, "服务正在启动"), { noStore: true });
}

/** 是不是 SSE 订阅请求（GET /api/v1/events）：对这一条请求关掉连接空闲超时。 */
function isEventsRequest(request: Request): boolean {
  if (request.method.toUpperCase() !== "GET") return false;
  try {
    return new URL(request.url).pathname === "/api/v1/events";
  } catch {
    return false;
  }
}

/** 请求命中的是不是这两批路由里的某一条（用 findRoute 判定，不另抄路径表；ping 等基础路由不算）。 */
function matchesBatch(request: Request, batch: readonly Route[]): boolean {
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return false;
  }
  const matched = findRoute(request.method.toUpperCase(), pathname, batch);
  return matched !== null && batch.includes(matched.route);
}
