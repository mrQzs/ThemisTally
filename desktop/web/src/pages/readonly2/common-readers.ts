// 页内读取函数（读法 A）：UI 文档 8.9 没有示例的三个读函数——searchLogs、getHistoryEntry、getPlugin。
// 信封与 ?mock= 规则同 api.ts：每次读 currentMock()；loading 返回永不兑现的 Promise；error 返回 ok false、
// exit_code 2、data null 与报错原文；empty 时检索返回空 matches；data 与 offline 返回深拷贝；夹具之外的参数
// 返回 ok false、exit_code 2 与「ERROR 夹具里没有这份数据：…」。getHistoryEntry 与 getPlugin 已并入 api.ts，
// 这里按原样转出，页面仍从本文件引入这三个函数。真实模式（liveClient() 不为 null）下 searchLogs 不落
// 夹具：建一个服务的 search 作业，交给界面取消句柄，每 1000 毫秒查一次，终态交回作业的信封。
import type { Envelope } from '../../api';
import type { SearchJob } from './logs-SearchPanel';
import { liveClient, type LiveClient } from '../../live/mode';
import { isEnvelope } from '../../live/transport';
import { currentMock, type MockMode } from '../../mock/scenario';
import { SEARCH_FIXTURE, SEARCH_PATTERN, type SearchData } from '../../mock/readonly2-search';

export { getHistoryEntry, getPlugin } from '../../api';

// error 开关的报错原文（Main 画布 :237–238），与 api.ts 同一句。
const ERROR_MESSAGE = 'ERROR [内核报错原文的示意] 读取 .agent/runs 失败：Permission denied';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function okEnvelope<T>(command: string[], data: T): Envelope<T> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 };
}

function missingEnvelope(command: string[], detail: string): Envelope<never> {
  return {
    ok: false,
    exit_code: 2,
    data: null,
    output: [],
    messages: [`ERROR 夹具里没有这份数据：${detail}`],
    command,
    elapsed_ms: 0,
  };
}

function errorEnvelope<T>(command: string[]): Envelope<T> {
  return { ok: false, exit_code: 2, data: null, output: [], messages: [ERROR_MESSAGE], command, elapsed_ms: 0 };
}

// loading：永不兑现的 Promise，不用计时器（假计时器下也拿不到结果）。
function pending<T>(): Promise<Envelope<T>> {
  return new Promise<Envelope<T>>(() => {});
}

// loading / error 两个开关先于参数校验：整次请求挂起或内核报错，与参数是否在夹具里无关。
function read<T>(command: string[], produce: (mode: MockMode) => Envelope<T>): Promise<Envelope<T>> {
  const mode = currentMock();
  if (mode === 'loading') return pending();
  if (mode === 'error') return Promise.resolve(errorEnvelope<T>(command));
  return Promise.resolve(produce(mode));
}

function searchCommand(q: string, task: string | null, max: number): string[] {
  const command = ['logs', 'search', q];
  if (task) command.push('--task', task);
  command.push('--max', String(max));
  return command;
}

// 建作业的正文：键恰好这几个（多一个键服务回 400「请求体含有未知键」），task 为 null 时不带这个键，max 传数字。
function jobBody(q: string, task: string | null, max: number): Record<string, unknown> {
  const body: Record<string, unknown> = { kind: 'search', pattern: q, max };
  if (task !== null) body.task = task;
  return body;
}

// 真实模式的固定报错信封：服务的话原样进 messages，正文不是合法七字段信封时按状态码合成一句。
function failureEnvelope(command: string[], messages: string[]): Envelope<never> {
  return { ok: false, exit_code: null, data: null, output: [], messages, command, elapsed_ms: 0 };
}

function replyMessages(status: number, body: unknown): string[] {
  return isEnvelope(body) ? body.messages : [`ERROR: 服务返回 HTTP ${status}`];
}

// 作业的 envelope 为 null 或不合法时的四句固定文案（按 state 取，逐字）。
function terminalMessage(state: string): string {
  if (state === 'failed') return 'ERROR: 检索作业失败';
  if (state === 'cancelled') return 'ERROR: 检索作业已取消';
  if (state === 'timed_out') return 'ERROR: 检索作业超时';
  return 'ERROR: 检索作业没有交回结果';
}

// 查询回 200 但正文不是作业对象时的固定文案（不是服务错误，是终态失败：不再查、不重试）。
const INVALID_JOB_BODY = 'ERROR: 检索作业的查询回应不合法';

// 查作业：单条 setTimeout 链，每 1000 毫秒一次，不设次数上限（服务的 180 秒时限保证作业会到终态）。
// 查询不是 200 一律立即停（503 是作业表满、401 是会话失效，都不当暂时的）；拿不到回应就 reject；
// 200 的正文不是作业对象也立即停（不是暂时的，再查也还是同一份不合法正文）。
function pollJob(client: LiveClient, path: string, command: string[]): Promise<Envelope<SearchData>> {
  return new Promise<Envelope<SearchData>>((resolve, reject) => {
    const query = (): void => {
      client.getRaw<unknown>(path, undefined, 15).then((reply) => {
        if (reply.status !== 200) {
          resolve(failureEnvelope(command, replyMessages(reply.status, reply.body)));
          return;
        }
        const body = reply.body as { state?: unknown; envelope?: unknown } | null;
        const isJobBody = typeof body === 'object' && body !== null && typeof body.state === 'string';
        if (!isJobBody) {
          resolve(failureEnvelope(command, [INVALID_JOB_BODY]));
          return;
        }
        const state = body.state;
        if (state !== 'succeeded' && state !== 'failed' && state !== 'cancelled' && state !== 'timed_out') {
          setTimeout(query, 1000);
          return;
        }
        resolve(isEnvelope(body.envelope)
          ? (body.envelope as Envelope<SearchData>)
          : failureEnvelope(command, [terminalMessage(state)]));
      }, reject);
    };
    setTimeout(query, 1000);
  });
}

/** logs search <q> [--task <task>] --max <max>：在全部证据里检索正则表达式。 */
export function searchLogs(q: string, task: string | null, max: number, onJob?: (job: SearchJob) => void): Promise<Envelope<SearchData>> {
  const command = searchCommand(q, task, max);
  const client = liveClient();
  // 真实模式：检索是服务那边的 search 作业——建作业，201 之后交出取消句柄，每 1000 毫秒查一次，终态交回作业的信封。
  if (client) {
    return client.postRaw<unknown>('/api/v1/jobs', jobBody(q, task, max), 15).then((reply) => {
      if (reply.status !== 201) return failureEnvelope(command, replyMessages(reply.status, reply.body));
      const id = (reply.body as { id?: unknown }).id;
      const cancel = (): Promise<boolean> => client
        .postRaw<unknown>('/api/v1/jobs/' + encodeURIComponent(String(id)) + '/cancel', {}, 30)
        .then((reply) => reply.status === 200);
      onJob?.({ cancel });
      return pollJob(client, '/api/v1/jobs/' + encodeURIComponent(String(id)), command);
    });
  }
  return read(command, (mode) => {
    if (mode === 'empty') {
      return okEnvelope(command, { matches: [], truncated: false, skipped_links: 0, skipped_large: 0 });
    }
    if (q !== SEARCH_PATTERN) return missingEnvelope(command, q);
    const all = SEARCH_FIXTURE.matches;
    if (task && !all.some((m) => m.task === task)) return missingEnvelope(command, `task ${task}`);
    const filtered = task ? all.filter((m) => m.task === task) : all;
    const matches = filtered.slice(0, Math.max(0, max));
    return okEnvelope(command, {
      matches: clone(matches),
      truncated: filtered.length > matches.length,
      skipped_links: SEARCH_FIXTURE.skipped_links,
      skipped_large: SEARCH_FIXTURE.skipped_large,
    });
  });
}
