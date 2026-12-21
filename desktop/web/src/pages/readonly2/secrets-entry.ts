// 凭据录入流程（合同 D01/D02）：真实模式下经服务建一次性录入作业、调宿主开凭据小窗口、轮询作业到终态。
// 只用 liveClient() 发请求（readonly2 源码守卫：对 api.ts 只许 import type，本文件不从 api 引任何值）；
// 读法与失败信封照 common-readers.ts 的 searchLogs——建作业/取消 30 秒、查询 15 秒、正文零键 {}；
// 轮询是单条 setTimeout 链、第一次 1000 毫秒之后。页面只在本次请求验证且作业成功时读 data.set 的验证结论，
// 不读 data.check，也不显示任何凭据值；一次性地址只用来调宿主。
import { liveClient } from '../../live/mode';
import { isEnvelope } from '../../live/transport';
import { hostHasSecretWindow, hostOpenSecretWindow } from '../../live/hostSecrets';

export type SecretEntryOutcome = {
  kind: 'succeeded' | 'cancelled' | 'failed' | 'timed_out' | 'error';
  message: string;
  verifyLine?: string;
};

export type SecretRemoveOutcome = {
  kind: 'succeeded' | 'failed' | 'error';
  message: string;
};

// 建作业与取消的时限（秒）——与服务握手同量级；查询的时限照 common-readers.ts 的 pollJob。
const CREATE_TIMEOUT = 30;
const POLL_TIMEOUT = 15;
// 轮询节奏：第一次在 1000 毫秒之后，之后每 1000 毫秒一次（照 common-readers.ts）。
const POLL_INTERVAL_MS = 1000;

/** 能否开始录入：真实模式（有服务连接）且宿主提供凭据窗口能力，缺一即假。 */
export function canStartSecretEntry(): boolean {
  return liveClient() !== null && hostHasSecretWindow();
}

// 错误对象的 message 原文（拿不到回应时 reject 交回的就是错误对象）。
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// 取消息规则（建作业的非 201 与查询的非 200）：七字段合法信封 → messages 第一条；{job:{envelope}} 且
// envelope 合法 → envelope.messages 第一条；都不是（含 messages 为空）→ ERROR: 服务返回 HTTP <n>。
function replyMessage(status: number, body: unknown): string {
  if (isEnvelope(body) && body.messages.length > 0) return body.messages[0];
  const job = body !== null && typeof body === 'object' ? (body as { job?: unknown }).job : null;
  const envelope = job !== null && typeof job === 'object' ? (job as { envelope?: unknown }).envelope : null;
  if (isEnvelope(envelope) && envelope.messages.length > 0) return envelope.messages[0];
  return `ERROR: 服务返回 HTTP ${status}`;
}

// 开窗失败的措辞（合同写死三个外壳失败词，其余原样）。
function windowWording(reason: string): string {
  if (reason === 'busy') return '已经开着另一个凭据窗口';
  if (reason === 'load-failed') return '凭据窗口加载失败';
  if (reason === 'bad-args') return '参数不对';
  return reason;
}

// 验证结论只读 data.set：说明文字非空才附在全角冒号后，否则用不带冒号的兜底。
function verifyLine(envelope: unknown): string {
  const data = envelope !== null && typeof envelope === 'object' ? (envelope as { data?: unknown }).data : null;
  const set = data !== null && typeof data === 'object' ? (data as { set?: unknown }).set : null;
  const values = set !== null && typeof set === 'object' && !Array.isArray(set) ? set as Record<string, unknown> : {};
  const note = typeof values['verify_note'] === 'string' && values['verify_note'].length > 0 ? values['verify_note'] : null;
  const error = typeof values['verify_error'] === 'string' && values['verify_error'].length > 0 ? values['verify_error'] : null;
  if (values['verified'] === true) return '验证通过';
  if (values['verified'] === false) return error === null ? '验证没过' : '验证没过：' + error;
  return note === null ? '没有验证' : '没有验证：' + note;
}

// 终态 → 结果短句：succeeded 已保存、cancelled 已取消；failed/timed_out 取终态信封 messages 第一条，
// 信封不合法或 messages 为空 → 固定的「录入作业失败」/「录入作业超时」。
function terminalOutcome(state: string, envelope: unknown, verify: boolean): SecretEntryOutcome {
  if (state === 'succeeded') return verify
    ? { kind: 'succeeded', message: '已保存', verifyLine: verifyLine(envelope) }
    : { kind: 'succeeded', message: '已保存' };
  if (state === 'cancelled') return { kind: 'cancelled', message: '已取消' };
  if (state === 'timed_out') {
    return isEnvelope(envelope) && envelope.messages.length > 0
      ? { kind: 'timed_out', message: envelope.messages[0] }
      : { kind: 'timed_out', message: '录入作业超时' };
  }
  return isEnvelope(envelope) && envelope.messages.length > 0
    ? { kind: 'failed', message: envelope.messages[0] }
    : { kind: 'failed', message: '录入作业失败' };
}

// 建作业的 201 正文 {job, url}：取出 job.id 与 url（都须是非空字符串，否则 null）。
function readCreateReply(body: unknown): { jobId: string | null; url: string | null } {
  const obj = body !== null && typeof body === 'object' ? (body as { job?: unknown; url?: unknown }) : null;
  if (obj === null) return { jobId: null, url: null };
  const job = obj.job !== null && typeof obj.job === 'object' ? (obj.job as { id?: unknown }) : null;
  const jobId = job !== null && typeof job.id === 'string' && job.id.length > 0 ? job.id : null;
  const url = typeof obj.url === 'string' && obj.url.length > 0 ? obj.url : null;
  return { jobId, url };
}

/**
 * 跑一次录入：建作业 → 开窗 → 轮询到终态。顺序与时限钉死（见上方常量）。
 * 非 201 / 形状不合法 / 开窗失败 / 查询失败都按固定文案收尾、不自动重试；
 * 开窗失败或 201 形状不合法（取得到 job.id 时）先取消一次，取消结果一概不管。
 * 停止信号：signal 已 aborted 或收到 abort → 清掉待用的计时器、不再发任何请求，本 Promise 不兑现。
 */
export function runSecretEntry(name: string, signal?: AbortSignal, verify?: boolean): Promise<SecretEntryOutcome> {
  return new Promise<SecretEntryOutcome>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const stop = (): void => {
      stopped = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    if (signal?.aborted) return;
    signal?.addEventListener('abort', stop);

    const client = liveClient();
    if (client === null) {
      resolve({ kind: 'error', message: '没有可用的服务连接' });
      return;
    }

    // 取消一次并等它回来，结果一概不管（200/409/404/reject 都一样：不改结论、不发第二次）。
    const cancelOnce = (jobId: string, done: () => void): void => {
      client
        .postRaw<unknown>('/api/v1/jobs/' + encodeURIComponent(jobId) + '/cancel', {}, CREATE_TIMEOUT)
        .then(() => { if (!stopped) done(); }, () => { if (!stopped) done(); });
    };

    // 轮询：单条 setTimeout 链，第一次 1000 毫秒之后、之后每 1000 毫秒一次，无次数上限。
    const query = (jobId: string): void => {
      client.getRaw<unknown>('/api/v1/jobs/' + encodeURIComponent(jobId), undefined, POLL_TIMEOUT).then((reply) => {
        if (stopped) return;
        if (reply.status !== 200) {
          resolve({ kind: 'error', message: replyMessage(reply.status, reply.body) });
          return;
        }
        const body = reply.body as { state?: unknown; envelope?: unknown } | null;
        if (body === null || typeof body !== 'object' || typeof body.state !== 'string') {
          resolve({ kind: 'error', message: '录入作业的查询回应不合法' });
          return;
        }
        const state = body.state;
        if (state !== 'succeeded' && state !== 'failed' && state !== 'cancelled' && state !== 'timed_out') {
          timer = setTimeout(() => query(jobId), POLL_INTERVAL_MS);
          return;
        }
        resolve(terminalOutcome(state, body.envelope, verify === true));
      }, (err) => { if (!stopped) resolve({ kind: 'error', message: errorMessage(err) }); });
    };

    client
      .postRaw<unknown>('/api/v1/secrets/' + encodeURIComponent(name) + '/entry', verify === true ? { verify: true } : {}, CREATE_TIMEOUT)
      .then((reply) => {
        if (stopped) return;
        if (reply.status !== 201) {
          resolve({ kind: 'error', message: replyMessage(reply.status, reply.body) });
          return;
        }
        const { jobId, url } = readCreateReply(reply.body);
        if (jobId === null || url === null) {
          // 形状不合：取得到 job.id 先取消一次，再回「录入作业的回应不合法」；取不到就直接回。
          if (jobId !== null) {
            cancelOnce(jobId, () => resolve({ kind: 'error', message: '录入作业的回应不合法' }));
          } else {
            resolve({ kind: 'error', message: '录入作业的回应不合法' });
          }
          return;
        }
        hostOpenSecretWindow(url, jobId).then((r) => {
          if (stopped) return;
          if (r.ok) {
            timer = setTimeout(() => query(jobId), POLL_INTERVAL_MS);
            return;
          }
          // 开窗失败：先取消一次，再给「没能打开凭据窗口：…」；不轮询、不重取清单。
          cancelOnce(jobId, () => resolve({ kind: 'error', message: '没能打开凭据窗口：' + windowWording(r.reason) }));
        });
      }, (err) => { if (!stopped) resolve({ kind: 'error', message: errorMessage(err) }); });
  });
}

function removeSuccessMessage(body: unknown): string {
  const data = body !== null && typeof body === 'object' ? (body as { data?: unknown }).data : null;
  const removedFrom = data !== null && typeof data === 'object' ? (data as { removed_from?: unknown }).removed_from : null;
  if (Array.isArray(removedFrom)) {
    const hasStore = removedFrom.includes('windows-credential-manager') || removedFrom.includes('credential_store');
    const hasFile = removedFrom.includes('file');
    if (hasStore && hasFile) return '已从系统凭据库与本机文件移除';
    if (hasStore) return '已从系统凭据库移除';
    if (hasFile) return '已从本机凭据文件移除';
    if (removedFrom.length === 0) return '该凭据变量已移除';
  }
  return '已从系统凭据库移除';
}

/**
 * 删除已录入的环境变量凭据（仅实时模式可用）：调用 POST /api/v1/secrets/:name/remove。
 * 停止信号：signal 已 aborted 或收到 abort → 不再交付结果。
 */
export function runSecretRemove(name: string, signal?: AbortSignal): Promise<SecretRemoveOutcome> {
  return new Promise<SecretRemoveOutcome>((resolve) => {
    let stopped = false;
    const stop = (): void => {
      stopped = true;
    };
    if (signal?.aborted) return;
    signal?.addEventListener('abort', stop);

    const client = liveClient();
    if (client === null) {
      resolve({ kind: 'error', message: '没有可用的服务连接' });
      return;
    }

    client
      .postRaw<unknown>('/api/v1/secrets/' + encodeURIComponent(name) + '/remove', {}, CREATE_TIMEOUT)
      .then((reply) => {
        if (stopped) return;
        if (reply.status === 200 && isEnvelope(reply.body)) {
          if (reply.body.ok) {
            resolve({ kind: 'succeeded', message: removeSuccessMessage(reply.body) });
            return;
          }
          resolve({
            kind: 'failed',
            message: reply.body.messages.length > 0 ? reply.body.messages[0] : '删除凭据失败',
          });
          return;
        }
        resolve({ kind: 'error', message: replyMessage(reply.status, reply.body) });
      }, (err) => {
        if (!stopped) resolve({ kind: 'error', message: errorMessage(err) });
      });
  });
}
