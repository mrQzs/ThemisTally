// 站主收件箱夹具（合同第 7 步 / B4）：src/mock 下的桩只能是 .ts（不加 JSON）。形状只写真内核交得出的字段
// （ts/packages/ui/src/redaction.ts 的 HUB_INBOX_ALLOW）：七个顶层键加每封信的十个键。正文服务不登记、走默认脱敏，
// 所以这里只写普通文字，不放 JSON、也不放像凭据的文字。纯类型导入（编译后擦除，不产生运行时循环）。
// 整份文件只写一处信件数组：四封（两封未读、两封已读）都在 HUB_INBOX_DATA 里；未读那一份对应 --unread 那一次读取，
// 信箱里没有未读时就是它（letters 空、total 与 unread 都是 0）。
import type { HubInboxData } from '../api';

export const HUB_INBOX_DATA: HubInboxData = {
  schema_version: 'hub-inbox.v1',
  to: '站主',
  task: null,
  unread_only: false,
  last: 200,
  total: 4,
  unread: 2,
  letters: [
    {
      msg_id: '20261123T003000123456Z-exec-step-0a1b2c',
      at: '2026-11-23T00:30:00Z',
      from: 'exec-step',
      to: '站主',
      task_id: 'T078-5-exec',
      in_reply_to: 'none',
      type: '交付',
      unread: true,
      body: '第一行：摘要\n第二行：改动已完成',
      body_truncated: false,
    },
    {
      msg_id: '20261123T010500000000Z-gate-sonnet-c3d4e5',
      at: '2026-11-23T01:05:00Z',
      from: 'gate-sonnet',
      to: '站主',
      task_id: 'T079-1-plan',
      in_reply_to: '20261123T003000123456Z-exec-step-0a1b2c',
      type: '提问',
      unread: true,
      body: '规划报告里有一段 <b>x</b> 的标记，详见 https://example.com/t079/plan',
      body_truncated: true,
    },
    {
      msg_id: '20261123T020000000000Z-planner-opus-ff00ff',
      at: '2026-11-23T02:00:00Z',
      from: 'planner-opus',
      to: '站主',
      task_id: 'T078-2-contract',
      in_reply_to: 'none',
      type: '进度',
      unread: false,
      body: '合同已经写完，等站主过目',
      body_truncated: false,
    },
    {
      msg_id: '20261123T033000000000Z-owner-abcdef',
      at: '2026-11-23T03:30:00Z',
      from: '站主',
      to: 'womovie-c8',
      task_id: 'T079',
      in_reply_to: 'none',
      type: '任务',
      unread: false,
      body: '按合同执行，别扩大范围',
      body_truncated: false,
    },
  ],
};

// --unread 那一次读取：信箱里没有未读的信（letters 空、total 与 unread 都是 0）。
export const HUB_INBOX_UNREAD: HubInboxData = {
  schema_version: 'hub-inbox.v1',
  to: '站主',
  task: null,
  unread_only: true,
  last: 200,
  total: 0,
  unread: 0,
  letters: [],
};

// 空样例：没有信箱、或站主一封信都没有（letters 是空数组）。
export const EMPTY_HUB_INBOX: HubInboxData = {
  schema_version: 'hub-inbox.v1',
  to: '站主',
  task: null,
  unread_only: false,
  last: 200,
  total: 0,
  unread: 0,
  letters: [],
};
