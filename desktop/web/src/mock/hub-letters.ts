// 七端与信箱信件夹具（合同第 7 步 / B4）：src/mock 下的桩只能是 .ts（不加 JSON）。形状只写真内核交得出的字段
// （ts/packages/ui/src/redaction.ts 的 HUB_LETTERS_ALLOW）：一封信十个键里的九个——msg_id、at、from、to、task_id、
// in_reply_to、type、unread、body_truncated，加正文 body。正文服务不登记、走默认脱敏，所以这里只写普通文字，
// 不放 JSON、也不放像凭据的文字。纯类型导入（编译后擦除，不产生运行时循环）。
import type { HubLettersData } from '../api';

// 四封信：站主的任务、执行端的交付、规划端的提问与门禁端的阻塞，时刻从早到晚；任务号覆盖主任务与带阶段后缀两种，
// 收信人覆盖协调人、规划端、合同端、门禁端、JEV 与站主。信件编号照 kit_hub.new_msg_id 的形状写（投递时刻加别名
// 加 6 位十六进制）。
export const HUB_LETTERS_DATA: HubLettersData = {
  schema_version: 'hub-letters.v1',
  task: 'T072',
  letters: [
    {
      msg_id: '20261123T003000123456Z-owner-abcdef',
      at: '2026-11-23T00:30:00Z',
      from: '站主',
      to: 'womovie-c8',
      task_id: 'T072',
      in_reply_to: 'none',
      type: '任务',
      unread: true,
      body: '把信件往来接进桌面端\n点开主任务就能看这个主任务的信',
      body_truncated: false,
    },
    {
      msg_id: '20261123T010500000000Z-exec-step-0a1b2c',
      at: '2026-11-23T01:05:00Z',
      from: 'exec-step',
      to: 'womovie-c8',
      task_id: 'T072',
      in_reply_to: '20261123T003000123456Z-owner-abcdef',
      type: '交付',
      unread: false,
      body: '第一行：摘要\n第二行：改动 <b>x</b> 已完成',
      body_truncated: false,
    },
    {
      // 没有时刻（信件编号开头不合形状时内核给 null）、正文被截断、事由带 2-contract 后缀
      msg_id: 'letter-without-time',
      at: null,
      from: 'planner-opus',
      to: 'contract-glm',
      task_id: 'T072-2-contract',
      in_reply_to: 'none',
      type: '提问',
      unread: true,
      body: '合同要不要写消息队列\n后面的段落一律省略',
      body_truncated: true,
    },
    {
      msg_id: '20261123T033000000000Z-gate-sonnet-c3d4e5',
      at: '2026-11-23T03:30:00Z',
      from: 'gate-sonnet',
      to: 'jev-judge',
      task_id: 'T072-3j-jev',
      in_reply_to: '20261123T010500000000Z-exec-step-0a1b2c',
      type: '阻塞',
      unread: false,
      body: '战前门禁发现一个越界的枚举',
      body_truncated: false,
    },
  ],
};

// 空样例：这个主任务还没有信（letters 是空数组）。
export const EMPTY_HUB_LETTERS: HubLettersData = {
  schema_version: 'hub-letters.v1',
  task: 'T072',
  letters: [],
};
