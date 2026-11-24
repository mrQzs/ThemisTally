// 七端与信箱夹具（合同第 7 步）：src/mock 下的桩只能是 .ts（不加 JSON）。形状只写真内核交得出的字段
// （ts/packages/ui/src/redaction.ts 的 HUB_STATUS_ALLOW）：主任务的 task/slug/title/status/created_at 与九个阶段的
// stage/worker/status/last_letter/assigned_at/delivered_at/paused_at，加八个收件人的未读。阶段的 note、fields、
// owner_text 与主任务里的自由文本、路径服务不登记，前端拿不到也就不写。
// 纯类型导入（编译后擦除，不产生运行时循环）。
import type { HubStatusData } from '../api';

// 四个主任务：active（正在跑）、blocked（卡住）、done（已结项）、stopped（已停止）各一个，任务号从大到小排。
// 九个阶段照 scripts/kit_roles.py 的 HUB_STAGES 的次序，状态覆盖 idle/assigned/delivered/failed/paused 与 null。
export const HUB_STATUS_DATA: HubStatusData = {
  schema_version: 'hub-status.v1',
  tasks: [
    {
      task: 'T072',
      slug: 'desktop-hub-status',
      title: '七端与信箱只读页',
      status: 'active',
      created_at: '2026-11-23T00:30:00Z',
      stages: [
        { stage: '1-plan', worker: 'planner-opus', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-23T00:31:00Z', delivered_at: '2026-11-23T00:38:00Z', paused_at: null },
        { stage: '2-contract', worker: 'contract-glm', status: 'assigned', last_letter: '进度', assigned_at: '2026-11-23T00:40:00Z', delivered_at: null, paused_at: null },
        { stage: '3-gate-pre', worker: 'gate-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '3j-jev', worker: 'jev-judge', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '4-audit-pre', worker: 'audit-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '5-exec', worker: 'exec-step', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '6-gate-post', worker: 'gate-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '6j-jev', worker: 'jev-judge', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '7-audit-post', worker: 'audit-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
      ],
    },
    {
      task: 'T071',
      slug: 'older-blocked',
      title: '卡住的主任务',
      status: 'blocked',
      created_at: '2026-11-20T08:00:00Z',
      stages: [
        { stage: '1-plan', worker: 'planner-opus', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-20T08:01:00Z', delivered_at: '2026-11-20T08:20:00Z', paused_at: null },
        { stage: '2-contract', worker: 'contract-glm', status: 'failed', last_letter: '阻塞', assigned_at: '2026-11-20T08:30:00Z', delivered_at: null, paused_at: null },
        { stage: '3-gate-pre', worker: 'gate-sonnet', status: 'paused', last_letter: '提问', assigned_at: '2026-11-20T09:00:00Z', delivered_at: null, paused_at: '2026-11-20T09:40:00Z' },
        { stage: '3j-jev', worker: 'jev-judge', status: null, last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '4-audit-pre', worker: 'audit-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '5-exec', worker: 'exec-step', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '6-gate-post', worker: 'gate-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '6j-jev', worker: 'jev-judge', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '7-audit-post', worker: 'audit-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
      ],
    },
    {
      task: 'T069',
      slug: 'already-done',
      title: '已结项的主任务',
      status: 'done',
      created_at: '2026-11-18T08:00:00Z',
      stages: [
        { stage: '1-plan', worker: 'planner-opus', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-18T08:05:00Z', delivered_at: '2026-11-18T08:30:00Z', paused_at: null },
        { stage: '2-contract', worker: 'contract-glm', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-18T08:40:00Z', delivered_at: '2026-11-18T09:10:00Z', paused_at: null },
        { stage: '3-gate-pre', worker: 'gate-sonnet', status: 'delivered', last_letter: '返工完成', assigned_at: '2026-11-18T09:20:00Z', delivered_at: '2026-11-18T09:40:00Z', paused_at: null },
        { stage: '3j-jev', worker: 'jev-judge', status: 'delivered', last_letter: '交接', assigned_at: '2026-11-18T09:45:00Z', delivered_at: '2026-11-18T09:55:00Z', paused_at: null },
        { stage: '4-audit-pre', worker: 'audit-sonnet', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-18T10:00:00Z', delivered_at: '2026-11-18T10:30:00Z', paused_at: null },
        { stage: '5-exec', worker: 'exec-step', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-18T10:40:00Z', delivered_at: '2026-11-18T11:20:00Z', paused_at: null },
        { stage: '6-gate-post', worker: 'gate-sonnet', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-18T11:30:00Z', delivered_at: '2026-11-18T11:50:00Z', paused_at: null },
        { stage: '6j-jev', worker: 'jev-judge', status: 'delivered', last_letter: '交接', assigned_at: '2026-11-18T11:55:00Z', delivered_at: '2026-11-18T12:05:00Z', paused_at: null },
        { stage: '7-audit-post', worker: 'audit-sonnet', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-18T12:10:00Z', delivered_at: '2026-11-18T12:40:00Z', paused_at: null },
      ],
    },
    {
      task: 'T068',
      slug: 'stopped-one',
      title: '已停止的主任务',
      status: 'stopped',
      created_at: '2026-11-15T08:00:00Z',
      stages: [
        { stage: '1-plan', worker: 'planner-opus', status: 'delivered', last_letter: '交付', assigned_at: '2026-11-15T08:05:00Z', delivered_at: '2026-11-15T08:30:00Z', paused_at: null },
        { stage: '2-contract', worker: 'contract-glm', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '3-gate-pre', worker: 'gate-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '3j-jev', worker: 'jev-judge', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '4-audit-pre', worker: 'audit-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '5-exec', worker: 'exec-step', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '6-gate-post', worker: 'gate-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '6j-jev', worker: 'jev-judge', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
        { stage: '7-audit-post', worker: 'audit-sonnet', status: 'idle', last_letter: null, assigned_at: null, delivered_at: null, paused_at: null },
      ],
    },
  ],
  // 未读只数 new/ 里的信：协调人 1 封、站主 2 封，其余六个收件人都是 0。
  unread: {
    'womovie-c8': 1,
    'planner-opus': 0,
    'contract-glm': 0,
    'gate-sonnet': 0,
    'audit-sonnet': 0,
    'exec-step': 0,
    'jev-judge': 0,
    '站主': 2,
  },
};

// 空样例：一个主任务都没有、八个收件人全 0（没有信箱时的内核输出）。
export const EMPTY_HUB_STATUS: HubStatusData = {
  schema_version: 'hub-status.v1',
  tasks: [],
  unread: {
    'womovie-c8': 0,
    'planner-opus': 0,
    'contract-glm': 0,
    'gate-sonnet': 0,
    'audit-sonnet': 0,
    'exec-step': 0,
    'jev-judge': 0,
    '站主': 0,
  },
};
