// 跟随链（T074）：把服务的跟随读接成「一次响应处理完才排下一次」的串行轮询。
// 网络由调用方注入的 read 负责，本模块自己不发请求；React 与 pages/ 下的东西都不引。
// 计时走注入的 setTimer／clearTimer（没给才用全局的），测试与探针靠它数计时器、推进时间。
import type { HttpReply, FileData } from '../api';
import { isEnvelope } from './transport';
import type { ViewerJsonlLine, ViewerPage } from '../components/evidence/viewerLines';

// 跟随页的形状：键名照服务端 data 的键。FileData 是从两份夹具 JSON 推出来的联合类型，
// 没有 poll_after_ms，所以跟随页另立局部类型，读 poll_after_ms 之前显式窄化。
interface FollowLine {
  n: number;
  text?: string;
  hidden?: string;
  part?: number;
  parts?: number;
}

interface FollowPage {
  path?: string;
  mode?: string;
  text?: string;
  lines?: readonly FollowLine[];
  done?: boolean;
  next_cursor?: string | null;
  poll_after_ms?: number;
}

export interface FileFollowOptions {
  read(cursor: string | null, follow: boolean): Promise<HttpReply<FileData>>;
  onPage(page: ViewerPage, info: { atTail: boolean }): void;
  onReset(): void;
  onFailure(failure: { reason: 'read' | 'conflict'; status: number; messages: string[] }): void;
  setTimer?: (fn: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface FileFollowHandle {
  readNow(): void;
  finish(): void;
  loadMore(): void;
  stop(): void;
}

// 轮询间隔：有限且大于 0 的数夹到 [1000, 30000]；缺省、NaN、≤0 与非有限值取 2000。
const POLL_FLOOR_MS = 1000;
const POLL_CEILING_MS = 30000;
const POLL_DEFAULT_MS = 2000;
// 重试退避：2、4、8、16、30 秒，共 5 次；第 5 次仍失败就停。
const RETRY_BASE_MS = 2000;
const RETRY_CEILING_MS = 30000;
const RETRY_LIMIT = 5;
// 游标失效：丢掉句柄、清掉已显示的页，等 2 秒从头读；一次跟随最多 3 次从头。
const CONFLICT_DELAY_MS = 2000;
const CONFLICT_LIMIT = 3;

const MSG_NOT_ENVELOPE = 'ERROR: 服务的响应不是跟随页（不是七字段信封）';
const MSG_NO_PAGE = 'ERROR: 服务的响应里没有跟随页';
const MSG_NO_REPLY = 'ERROR: 没有收到服务的回应';

/** 下一次轮询间隔：服务给的 poll_after_ms 夹到 [1000, 30000]，取不到就用 2000。 */
export function pollDelayMs(value: number | undefined): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return POLL_DEFAULT_MS;
  return Math.min(Math.max(value, POLL_FLOOR_MS), POLL_CEILING_MS);
}

/** 第 n 次连续失败后的重试间隔：2、4、8、16、30 秒，之后封顶 30 秒。 */
export function retryDelayMs(n: number): number {
  return Math.min(RETRY_BASE_MS * 2 ** (n - 1), RETRY_CEILING_MS);
}

function pageChars(page: ViewerPage): number {
  if (page.mode === 'jsonl') {
    let total = 0;
    // jsonl 行是联合类型：隐藏行没有 text，'text' in line 才收窄得到它。
    for (const line of page.lines) if ('text' in line && typeof line.text === 'string') total += line.text.length;
    return total;
  }
  return page.text.length;
}

/** 只留最近约 maxChars 个字符：按整页丢最旧，至少留一页。 */
export function keepRecent(pages: readonly ViewerPage[], maxChars: number): ViewerPage[] {
  const sizes = pages.map(pageChars);
  let total = sizes.reduce((sum, size) => sum + size, 0);
  let start = 0;
  while (pages.length - start > 1 && total > maxChars) {
    total -= sizes[start];
    start += 1;
  }
  return pages.slice(start);
}

function messagesOf(body: { messages: readonly string[] }): string[] {
  const list = Array.isArray(body.messages) ? body.messages.filter((item) => typeof item === 'string') : [];
  return list.length > 0 ? [...list] : [MSG_NO_PAGE];
}

/**
 * 启动一条跟随链：挂载即读第一页（无 cursor、follow 为真），之后按 poll_after_ms 串行轮询。
 * 返回的四个入口：readNow 活动中立即读下一页、finish 离开运行中（补读一次不带 follow 的）、
 * loadMore 手动加载下一页（不带 follow）、stop 卸载或切走（清计时器、作废在途）。
 */
export function startFileFollow(options: FileFollowOptions): FileFollowHandle {
  const setTimer = options.setTimer ?? ((fn: () => void, delayMs: number) => setTimeout(fn, delayMs));
  const clearTimer =
    options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  // 最后一个可接续的游标；null 表示没有下一页（服务没给、或已被 409 丢掉）。
  let cursor: string | null = null;
  // 活动标记：finish 与最终失败都置假，之后只接受手动加载。
  let following = true;
  let stopped = false;
  let inFlight = false;
  // 请求序号：只认最后一次，回来时序号不符就丢掉，不写状态、不排下一次。
  let seq = 0;
  let failures = 0;
  let conflicts = 0;
  let timerOn = false;
  let timer: unknown = null;

  function clearScheduled(): void {
    if (!timerOn) return;
    timerOn = false;
    clearTimer(timer);
    timer = null;
  }

  function schedule(delayMs: number, fn: () => void): void {
    clearScheduled();
    timerOn = true;
    timer = setTimer(fn, delayMs);
  }

  function issue(nextCursor: string | null, follow: boolean): void {
    seq += 1;
    const my = seq;
    inFlight = true;
    let pending: Promise<HttpReply<FileData>>;
    try {
      pending = options.read(nextCursor, follow);
    } catch (error) {
      onRejected(error);
      return;
    }
    pending.then(
      (reply) => {
        if (my === seq) onReply(reply);
      },
      (error: unknown) => {
        if (my === seq) onRejected(error);
      },
    );
  }

  function halt(): void {
    following = false;
    clearScheduled();
    inFlight = false;
  }

  function onRejected(error: unknown): void {
    inFlight = false;
    const message = error instanceof Error && error.message !== '' ? error.message : MSG_NO_REPLY;
    onReadFailure(0, [message]);
  }

  function onReadFailure(status: number, messages: string[]): void {
    failures += 1;
    // 5 次重试都失败才停：第 1 到第 5 次失败各排一次重试，第 6 次按最终失败处理。
    if (failures > RETRY_LIMIT) {
      options.onFailure({ reason: 'read', status, messages });
      halt();
      return;
    }
    // 离开运行中（finish）或已停之后不再自动排重试：补读失败只由界面那一次显示。
    if (!following) return;
    // 带同一个句柄重试；一次成功就由 onReply 清零计数。
    schedule(retryDelayMs(failures), () => issue(cursor, true));
  }

  function onConflict(status: number, messages: string[]): void {
    conflicts += 1;
    // 超过 3 次从头按最终失败处理：不清页、不重来，已显示的行保留。
    if (conflicts > CONFLICT_LIMIT) {
      options.onFailure({ reason: 'conflict', status, messages });
      halt();
      return;
    }
    // 离开运行中之后不从头重跟：那一次不带 follow 的补读说了算。
    if (!following) return;
    cursor = null;
    options.onReset();
    schedule(CONFLICT_DELAY_MS, () => issue(null, true));
  }

  function onReply(reply: HttpReply<FileData>): void {
    inFlight = false;
    const body: unknown = reply.body;
    if (!isEnvelope(body)) {
      onReadFailure(reply.status, [MSG_NOT_ENVELOPE]);
      return;
    }
    if (!body.ok) {
      const messages = messagesOf(body);
      if (reply.status === 409) {
        onConflict(reply.status, messages);
        return;
      }
      onReadFailure(reply.status, messages);
      return;
    }
    const data = body.data as unknown as FollowPage | null;
    if (data == null) {
      onReadFailure(reply.status, [MSG_NO_PAGE]);
      return;
    }
    failures = 0;
    const lines = Array.isArray(data.lines) ? data.lines : [];
    // 写完整的行才算一页，末尾没换行的半行服务根本不往下给；空页照样报「到尾了」（调用方决定要不要追加）。
    const atTail = lines.length === 0 || data.done === true;
    options.onPage({ mode: 'jsonl', lines: lines as unknown as ViewerJsonlLine[] }, { atTail });
    cursor = typeof data.next_cursor === 'string' && data.next_cursor !== '' ? data.next_cursor : null;
    // 拿不到可接续的游标就停轮询（不算失败）；补读与手动加载之后也不排计时器。
    if (cursor === null || !following) {
      clearScheduled();
      return;
    }
    schedule(pollDelayMs(data.poll_after_ms), () => issue(cursor, true));
  }

  function readNow(): void {
    if (stopped || !following || inFlight) return;
    if (cursor === null) return;
    issue(cursor, true);
  }

  function loadMore(): void {
    if (stopped || inFlight) return;
    if (cursor === null) return;
    issue(cursor, false);
  }

  function finish(): void {
    following = false;
    clearScheduled();
    // 作废在途：补读要带最后的句标重新发一次，不能拿在途那一次的结果当天花板。
    seq += 1;
    inFlight = false;
    if (cursor !== null) issue(cursor, false);
  }

  function stop(): void {
    stopped = true;
    following = false;
    clearScheduled();
    seq += 1;
    inFlight = false;
  }

  issue(null, true);

  return { readNow, finish, loadMore, stop };
}
