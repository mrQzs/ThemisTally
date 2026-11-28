// 站主回信的演示数据（本片）：不联网，全部由 location.hash 里的 ?write= 情景决定（照 ./writes 的口径）。
// 预览给一份固定的回信预览（六项内容取入参）；确认时 writeScenario() 是 'stale' 才回 409、退出码 4 与内核那行原文，
// 否则回 200 与一行回执 JSON（按行拆开，照内核 --json 的 stdout 多行写法）。所有 Promise 都已兑现，不用计时器。
import type { HubReplyArgs, HubReplyPreviewData, HttpReply } from '../api';
import { writeScenario } from './writes';

// 固定的确认号：43 位 base64url，照服务 confirmations.ts 的 CONFIRMATION_ID_RE 与 mock/writes.ts 成功情景的长度。
const CONFIRMATION = 'cf-hub-reply-0123456789abcdefghijklmnopqrst';

export function mockHubReplyPreview(args: HubReplyArgs): Promise<HttpReply<HubReplyPreviewData>> {
  const data: HubReplyPreviewData = {
    preview: {
      from: '站主',
      to: 'womovie-c8',
      type: '回复',
      task_id: args.task,
      in_reply_to: args.reply_to,
      decision: args.decision === undefined ? true : args.decision,
      rework: args.rework === undefined ? null : args.rework,
      carry: null,
      facts_checked: false,
      chars: [...args.text.trim()].length,
      sha256_12: '0a1b2c3d4e5f',
    },
    confirmation: CONFIRMATION,
  };
  return Promise.resolve({
    status: 200,
    body: { ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 0 },
  });
}

export function mockHubReplySend(args: HubReplyArgs, confirmation: string): Promise<HttpReply<null>> {
  if (writeScenario() === 'stale') {
    return Promise.resolve({
      status: 409,
      body: {
        ok: false,
        exit_code: 4,
        data: null,
        output: [],
        messages: ['ERROR: 被回的信 ' + args.reply_to + ' 在预览之后变了：什么也没写，重新预览'],
        command: [],
        elapsed_ms: 12
      }
    });
  }
  const output = JSON.stringify(
    {
      delivered: '20261127T120000000000Z-owner-a1b2c3',
      decision: true,
      audit: 'aud-0123456789abcdef0123456789abcdef',
      notes: []
    },
    null,
    2
  ).split('\n');
  return Promise.resolve({
    status: 200,
    body: { ok: true, exit_code: 0, data: null, output, messages: [], command: [], elapsed_ms: 20 }
  });
}
