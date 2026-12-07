// 七端与信箱纯函数（合同第 12 步 / B6）：未读行的拼法、主任务的分组与排序、阶段与主任务状态的中文与色调、
// 阶段格的无障碍名称。不碰 DOM、不引计时器；从 ../../api 只 import type，形状由视图 import 这些函数渲染。
import { type HubBudgetReceipt, type HubLetter, type HubStatusStage, type HubStatusTask } from '../../api';
import { hubPostName } from './roles-logic';

/** 阶段格的色调：六个取值加 none（留空，给 null 状态用）。 */
export type HubTone = 'neutral' | 'info' | 'success' | 'danger' | 'warning' | 'none';

// 未读的固定次序（scripts/kit_roles.py 的 HUB_RECIPIENTS）：只数 new/ 里的信，收信（take）把信移到 cur/。
const UNREAD_ORDER: readonly string[] = ['womovie-c8', 'planner-opus', 'contract-glm', 'gate-sonnet', 'audit-sonnet', 'exec-step', 'jev-judge', '站主'];

// 工人名 → 岗位码：前六个收件人经 hubPostName 换成中文岗位名（协调人、规划端、合同端、门禁端、审核端、执行端）。
const WORKER_POSTS: Readonly<Record<string, string>> = {
  'womovie-c8': 'coordinator',
  'planner-opus': 'planner',
  'contract-glm': 'contract',
  'gate-sonnet': 'gate',
  'audit-sonnet': 'audit',
  'exec-step': 'exec',
};

/** 收件人的显示名：JEV 与站主写死，前六个走岗位中文名，未知名字原样。 */
function unreadName(who: string): string {
  if (who === 'jev-judge') return 'JEV';
  if (who === '站主') return '站主';
  const post = WORKER_POSTS[who];
  return post === undefined ? who : hubPostName(post);
}

/** 未读一行：按固定次序只列未读大于 0 的收件人，「显示名 数字」用「 · 」连；一个都没有时写「没有未读的信」。 */
export function hubUnreadText(unread: Record<string, number>): string {
  const parts: string[] = [];
  for (const who of UNREAD_ORDER) {
    const count = unread[who];
    if (typeof count === 'number' && count > 0) parts.push(`${unreadName(who)} ${count}`);
  }
  return parts.length > 0 ? parts.join(' · ') : '没有未读的信';
}

/** 未读是不是全 0（空态判定用：一个主任务都没有且未读全 0 才算空）。 */
export function hubUnreadAllZero(unread: Record<string, number>): boolean {
  return Object.values(unread).every((count) => !(typeof count === 'number' && count > 0));
}

/** 主任务号里的数字：读不出给 null（同组内排最后，保持输入顺序）。 */
function taskNumber(task: string | null): number | null {
  if (task === null) return null;
  const found = /\d+/.exec(task);
  return found === null ? null : Number(found[0]);
}

/** status 是不是 done：内核没给 status（null）或取值未知时都算没结项。 */
function isDone(task: HubStatusTask): boolean {
  return task.status === 'done';
}

/** 一组主任务：没结项的在上、已结项的在下；组内按任务号里的数字从大到小，读不出的排最后。 */
function sortedGroup(tasks: readonly HubStatusTask[]): HubStatusTask[] {
  return [...tasks].sort((a, b) => {
    const left = taskNumber(a.task);
    const right = taskNumber(b.task);
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return right - left;
  });
}

/** 没结项的主任务（status 不是 done），按任务号从大到小。 */
export function hubOpenTasks(tasks: readonly HubStatusTask[]): HubStatusTask[] {
  return sortedGroup(tasks.filter((task) => !isDone(task)));
}

/** 已结项的主任务（status 是 done），按任务号从大到小。 */
export function hubDoneTasks(tasks: readonly HubStatusTask[]): HubStatusTask[] {
  return sortedGroup(tasks.filter(isDone));
}

// 九个阶段的中文名（scripts/kit_roles.py 的 HUB_STAGES 的次序与名字）；未知阶段名原样。
const STAGE_NAMES: Readonly<Record<string, string>> = {
  '1-plan': '规划',
  '2-contract': '合同',
  '3-gate-pre': '门禁（战前）',
  '3j-jev': 'JEV（战前）',
  '4-audit-pre': '一审',
  '5-exec': '执行',
  '6-gate-post': '门禁（战后）',
  '6j-jev': 'JEV（战后）',
  '7-audit-post': '终审',
};

/** 阶段中文名：未知原样。 */
export function hubStageName(stage: string): string {
  return STAGE_NAMES[stage] ?? stage;
}

// 阶段状态的中文与色调（scripts/kit_hub.py 的阶段状态）：null 是没有记录，色调留空（none）。
const STAGE_STATUS_TEXT: Readonly<Record<string, string>> = {
  idle: '未开始',
  assigned: '进行中',
  delivered: '已交付',
  failed: '失败',
  paused: '暂停',
};

/** 阶段状态中文：null 写「没有记录」，未知原样。 */
export function hubStageStatusText(status: string | null): string {
  if (status === null) return '没有记录';
  return STAGE_STATUS_TEXT[status] ?? status;
}

const STAGE_TONES: Readonly<Record<string, HubTone>> = {
  idle: 'neutral',
  assigned: 'info',
  delivered: 'success',
  failed: 'danger',
  paused: 'warning',
};

/** 阶段色调：null 是 none（留空），未知归 neutral。 */
export function hubStageTone(status: string | null): HubTone {
  if (status === null) return 'none';
  return STAGE_TONES[status] ?? 'neutral';
}

// 主任务状态的中文与色调（scripts/kit_roles.py 的 HUB_TASK_FIELDS 的 status）：null 写「—」。
const TASK_STATUS_TEXT: Readonly<Record<string, string>> = {
  active: '进行中',
  blocked: '阻塞',
  done: '已结项',
  stopped: '已停止',
};

/** 主任务状态中文：null 写「—」，未知原样。 */
export function hubTaskStatusText(status: string | null): string {
  if (status === null) return '—';
  return TASK_STATUS_TEXT[status] ?? status;
}

const TASK_TONES: Readonly<Record<string, HubTone>> = {
  active: 'info',
  blocked: 'warning',
  done: 'success',
  stopped: 'neutral',
};

/** 主任务状态色调：null 与未知都归 neutral。 */
export function hubTaskTone(status: string | null): HubTone {
  if (status === null) return 'neutral';
  return TASK_TONES[status] ?? 'neutral';
}

/** 本地时间 MM-DD HH:mm；解析不了就原样显示内核给的原文（含被遮成 <redacted> 的值）。 */
function hubClock(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  const pad = (part: number): string => String(part).padStart(2, '0');
  return `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * 阶段格的无障碍名称（逐字）：`阶段中文名：阶段状态中文（工人名），开工 时刻，交付 时刻`。工人名为空时省略括号那截；
 * 开工、交付、暂停三个时刻有哪个写哪个（暂停写成「暂停 时刻」）。
 */
export function hubStageLabel(stage: HubStatusStage): string {
  const head = `${hubStageName(stage.stage)}：${hubStageStatusText(stage.status)}`;
  const who = stage.worker === '' ? '' : `（${stage.worker}）`;
  const times: string[] = [];
  if (stage.assigned_at !== null) times.push(`开工 ${hubClock(stage.assigned_at)}`);
  if (stage.delivered_at !== null) times.push(`交付 ${hubClock(stage.delivered_at)}`);
  if (stage.paused_at !== null) times.push(`暂停 ${hubClock(stage.paused_at)}`);
  return [head + who, ...times].join('，');
}

// --- 一个主任务的信件往来（r3 第 222 轮的 config hub letters）-----------------------------------------------

// 发信人与收信人里写死的三个名字（scripts/kit_hub.py 的 OWNER/KERNEL 与 SENDER_ALIAS 的 jev-judge）。
const LETTER_NAMES: Readonly<Record<string, string>> = {
  '站主': '站主',
  '内核': '内核',
  'jev-judge': 'JEV',
};

/** 发信人与收信人的显示名：null 写「—」；站主、内核与 JEV 写死，六个工人走岗位中文名，未知原样。 */
export function hubLetterName(who: string | null): string {
  if (who === null) return '—';
  const fixed = LETTER_NAMES[who];
  if (fixed !== undefined) return fixed;
  const post = WORKER_POSTS[who];
  return post === undefined ? who : hubPostName(post);
}

// 事由的形状：主任务号（scripts/kit_roles.py 的 HUB_TASK_RE）加可选的「-阶段后缀」。
const LETTER_TASK_RE = /^(T[0-9]{3,6})(?:-(.+))?$/u;

/** 事由的中文：null 写「—」；主任务号写「主任务」；带阶段后缀的写阶段中文名（未知后缀原样）；整体不认原样。 */
export function hubLetterStage(taskId: string | null): string {
  if (taskId === null) return '—';
  const found = LETTER_TASK_RE.exec(taskId);
  if (found === null) return taskId;
  const suffix = found[2];
  return suffix === undefined ? '主任务' : hubStageName(suffix);
}

// 信件类型的色调（scripts/kit_hub.py 四组类型的并集里要紧着看的几种）。
const LETTER_TYPE_TONES: Readonly<Record<string, HubTone>> = {
  阻塞: 'danger',
  返工: 'warning',
  返工完成: 'warning',
  交付: 'success',
  通过: 'success',
  核验: 'success',
};

/** 信件类型标签的色调：阻塞 danger，返工与返工完成 warning，交付、通过与核验 success，其余（含 null）neutral。 */
export function hubLetterTypeTone(type: string | null): HubTone {
  if (type === null) return 'neutral';
  return LETTER_TYPE_TONES[type] ?? 'neutral';
}

/** 一封信的时刻：at 能解析成日期时写本地时间 MM-DD HH:mm（照 hubClock），at 是 null 或解析不了时写信件编号。 */
export function hubLetterTime(at: string | null, msgId: string): string {
  if (at === null) return msgId;
  const parsed = new Date(at);
  return Number.isNaN(parsed.getTime()) ? msgId : hubClock(at);
}

/** 正文拆成第一行与其余：first 是第一段（正文为空则空串），rest 是其余各段用换行连起来（没有其余则空串）。 */
export function hubLetterBodyParts(body: string): { first: string; rest: string } {
  const lines = body.split('\n');
  return { first: lines[0] ?? '', rest: lines.slice(1).join('\n') };
}

/** 最新的在上：倒序的新数组，不改原数组（内核按文件名从旧到新给）。 */
export function hubLettersNewestFirst(letters: readonly HubLetter[]): HubLetter[] {
  return [...letters].reverse();
}

/** 正文被截断时的提示（内核按码点截到 BODY_LIMIT）：截过写一句，没截过给空串。 */
export function hubLetterTruncatedNote(truncated: boolean): string {
  return truncated ? '正文过长，只显示了前 16000 字' : '';
}

// --- 站主收件箱（本片的 config hub letters --to=站主 --last=200）-----------------------------------------

// 内核最多交出的封数（--last 的上限由服务写死成 200；超过时只显示最近这些）
const INBOX_LAST = 200;

/** 收件箱概况行：共几封、未读几封；超过上限时补一句只显示最近这么多。 */
export function hubInboxSummary(total: number, unread: number): string {
  const head = `共 ${total} 封，未读 ${unread} 封`;
  return total > INBOX_LAST ? `${head}，显示最近 ${INBOX_LAST} 封` : head;
}

/** 页首那枚按钮的无障碍名称：没有未读时不带数字（读屏不必念一个 0）。 */
export function hubInboxButtonLabel(unread: number): string {
  return unread > 0 ? `站主收件箱，${unread} 封未读` : '站主收件箱';
}

// 事由开头的主任务号（scripts/kit_roles.py 的 HUB_TASK_RE）：T 加 3 到 6 位 ASCII 数字。
const INBOX_TASK_RE = /^T[0-9]{3,6}/u;

/** 事由里的主任务号：T078-5-exec 取 T078；取不出（null、空串、形状不认）写「—」。 */
export function hubInboxTaskLabel(taskId: string | null): string {
  if (taskId === null) return '—';
  const found = INBOX_TASK_RE.exec(taskId);
  return found === null ? '—' : found[0];
}

/** 空态文案：全部那档是「没有发给站主的信」，未读那档是「没有未读的信」。 */
export function hubInboxEmptyText(unreadOnly: boolean): string {
  return unreadOnly ? '没有未读的信' : '没有发给站主的信';
}

// --- 站主回信（本片的 config hub reply）----------------------------------------------------------------------------------

// 正文上限：去首尾空白后不超过这么多码点（scripts/kit_hub.py 的 REPLY_MAX_CHARS）。
export const HUB_REPLY_MAX_CHARS = 2000;

// 能返工的七个阶段（内核 --rework 只认这七个；JEV 的两个阶段不给返工）。
export const HUB_REPLY_REWORK_STAGES: readonly { value: string; label: string }[] = [
  { value: '1-plan', label: hubStageName('1-plan') },
  { value: '2-contract', label: hubStageName('2-contract') },
  { value: '3-gate-pre', label: hubStageName('3-gate-pre') },
  { value: '4-audit-pre', label: hubStageName('4-audit-pre') },
  { value: '5-exec', label: hubStageName('5-exec') },
  { value: '6-gate-post', label: hubStageName('6-gate-post') },
  { value: '7-audit-post', label: hubStageName('7-audit-post') },
];

/** 事由里可提交的主任务号：^T[0-9]{3,6}$ 开头那一截（T085-5-exec 取 T085）；取不出给 null。 */
export function hubReplyTaskId(taskId: string | null): string | null {
  if (taskId === null) return null;
  const found = LETTER_TASK_RE.exec(taskId);
  return found === null ? null : found[1];
}

/** 能不能回：类型是「提问」或「阻塞」，且事由里取得到主任务号（其余类型界面上没有 [回信…]）。 */
export function hubReplyAllowed(letter: HubLetter): boolean {
  if (letter.type !== '提问' && letter.type !== '阻塞') return false;
  return hubReplyTaskId(letter.task_id) !== null;
}

/** 正文字数：去首尾空白后的码点数（代理对算一个）。 */
export function hubReplyChars(text: string): number {
  return [...text.trim()].length;
}

/** 三档决定的中文：undefined 是「照内核默认」（请求里不传 decision 键）。 */
export function hubReplyDecisionText(decision: boolean | undefined): string {
  if (decision === undefined) return '照内核默认';
  return decision ? '记为决定' : '不记';
}

/** 返工阶段的中文：undefined 是「不要」（请求里不传 rework 键），其余走阶段中文名。 */
export function hubReplyReworkText(rework: string | undefined): string {
  return rework === undefined ? '不要' : hubStageName(rework);
}

/** 回信之后那一行：送达号与审计号都有时写「已回信（信件 X，审计 Y）」，只有送达号时写「已回信（信件 X）」，都没有时写「已回信」。 */
export function hubReplySentLine(delivered: string | null, audit: string | null): string {
  if (delivered !== null && audit !== null) return `已回信（信件 ${delivered}，审计 ${audit}）`;
  if (delivered !== null) return `已回信（信件 ${delivered}）`;
  if (audit !== null) return `已回信（审计 ${audit}）`;
  return '已回信';
}

// --- 停止主任务（本片）--------------------------------------------------------------------------------------------------------

export const HUB_STOP_MAX_CHARS = 2000;

/** 只有进行中或阻塞、任务号又是完整主任务号的行才给停止入口。 */
export function hubTaskActionsAllowed(task: HubStatusTask): boolean {
  if (task.status !== 'active' && task.status !== 'blocked') return false;
  return task.task !== null && /^T[0-9]{3,6}$/u.test(task.task);
}

/** 停止之后页首那一行：送达号与审计号按实际拿到的组合显示。 */
export function hubStopDoneLine(task: string, delivered: string | null, audit: string | null): string {
  if (delivered !== null && audit !== null) return `已停止 ${task}（信件 ${delivered}，审计 ${audit}）`;
  if (delivered !== null) return `已停止 ${task}（信件 ${delivered}）`;
  if (audit !== null) return `已停止 ${task}（审计 ${audit}）`;
  return `已停止 ${task}`;
}

/** 正在办的原文照留，末尾补一句站主下一步能做什么。 */
export function hubTaskBusy(messages: readonly string[]): string[] {
  if (messages.some((message) => message.includes('执行端正在办') || message.includes('runner 正在办'))) {
    return [...messages, '稍后再试'];
  }
  return [...messages];
}

// --- 追加主任务预算（本片）--------------------------------------------------------------------------------------------------

export const HUB_BUDGET_MAX_ATTEMPTS = 20;
export const HUB_BUDGET_MAX_CHARS = 2000;

/** 新的 attempt 上限：只认 1–20 的十进制整数串，前导零可以。 */
export function hubBudgetAttempts(raw: string): number | null {
  if (!/^[0-9]+$/u.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= HUB_BUDGET_MAX_ATTEMPTS ? value : null;
}

/** 预览里的前后对照；现在是 null 时写长破折号。 */
export function hubBudgetPair(pair: [number | null, number]): string {
  return `${pair[0] ?? '—'} → ${pair[1]}`;
}

/** 累计墙钟：整小时与剩下的整分钟。 */
export function hubWallText(seconds: number | null): string {
  if (seconds === null) return '—';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours} 小时 ${minutes} 分`;
}

/** 执行端正在办才提示稍后再试；runner 那句内核原文已经带过了。 */
export function hubBudgetBusy(messages: readonly string[]): boolean {
  return messages.some((message) => message.includes('正在办') && !message.includes('稍后再试'));
}

/** 追加之后页首那一行：回执三项齐全时带上合同、上限与审计；排队那一档换一句，notes 原样列在下面。 */
export function hubBudgetDoneLine(task: string, receipt: HubBudgetReceipt): string {
  let head: string;
  if (receipt.queued) {
    // 排队时合同还是旧的那一版，写出来容易误读：这一档不写合同号。
    const limit = receipt.attempts === null ? '' : `（到 ${receipt.attempts} 次）`;
    head = `已排队：${task} 的预算追加${limit}等 runner 在下一步开始前取走，追加了没有会写信告诉站主`;
  } else if (receipt.contract !== null && receipt.attempts !== null && receipt.audit !== null) {
    head = `已追加 ${task} 的预算（合同 ${receipt.contract}，上限 ${receipt.attempts} 次，审计 ${receipt.audit}）`;
  } else {
    head = `已追加 ${task} 的预算`;
  }
  return receipt.notes.length > 0 ? [head, ...receipt.notes].join('\n') : head;
}

export const HUB_RECHECK_TIMEOUT_SECONDS = 10800;

export function hubRecheckPreviewRows(preview: HubRecheckPreview): { label: string; value: string }[] {
  const last = preview.last_check;
  const conclusion = last === null ? '没核验过' : `${last.check_ok === true ? '通过' : last.check_ok === false ? '没过' : '—'} · 退出码 ${last.check_exit ?? '—'} · 范围违规 ${last.scope_violations ?? '—'}`;
  const lane = preview.heavy_lane === null ? '—' : preview.heavy_lane
    ? `要进重活车道${preview.lane_holder === null ? '' : `（现在由 ${preview.lane_holder} 占着）`}`
    : '不进重活车道';
  return [
    { label: '要核验的 attempt', value: preview.attempt },
    { label: '执行阶段', value: preview.stage ?? '—' },
    { label: 'attempt 状态', value: preview.attempt_state ?? '—' },
    { label: '执行端退出码', value: String(preview.run_exit ?? '—') },
    { label: '接着被打断的那一次', value: preview.interrupted === true ? '是' : preview.interrupted === false ? '否' : '—' },
    { label: '上次核验', value: conclusion },
    { label: '车道', value: lane },
  ];
}

export function hubRecheckConclusionRows(result: HubRecheckResult): { label: string; value: string }[] {
  return [
    { label: '核验退出码', value: String(result.check_exit ?? '—') },
    { label: '范围违规', value: String(result.scope_violations ?? '—') },
    { label: '审计编号', value: result.audit ?? '—' },
    { label: '状态', value: result.status ?? '—' },
  ];
}

export function hubRecheckVerdictText(result: HubRecheckResult | null): string {
  if (result?.check_ok === true) return '核验通过';
  if (result?.check_ok === false) return '核验没过';
  return '—';
}

export function hubRecheckExitHint(exitCode: number | null): string | null {
  if (exitCode === 3) return '稍后再试';
  if (exitCode === 4) return '预览之后 attempt 或主任务变了，请重新预览';
  return null;
}

import type { HubRecheckPreview, HubRecheckResult, HubSweepPreview, HubSweepReceipt } from '../../api';

export function hubSweepHead12(head: string | null): string {
  return head === null ? '—' : head.slice(0, 12);
}

export function hubSweepPreviewRows(preview: HubSweepPreview): { label: string; value: string }[] {
  const last = preview.last;
  let conclusion = '—';
  if (last !== null) {
    if (last.passed === true) conclusion = last.flaky.length > 0 ? `通过（一过性 ${last.flaky.length} 条）` : '通过';
    else if (last.passed === false) conclusion = `没过（退出 ${last.exit ?? '—'}）`;
  }
  return [
    { label: '当前末端', value: hubSweepHead12(preview.head) },
    { label: '上次回归', value: last === null ? '还没跑过' : last.at === null ? '—' : hubClock(last.at) },
    { label: '结论', value: conclusion },
    { label: '上次末端', value: last === null ? '—' : hubSweepHead12(last.head) },
    { label: '门禁份数', value: last === null || last.gates === null ? '—' : `${last.gates} 份` },
    { label: '在跑或待跑', value: preview.running ? '正在跑' : preview.pending ? '待跑' : '没有' },
  ];
}

export function hubSweepDisabled(preview: HubSweepPreview): boolean {
  return preview.running || preview.pending;
}

export function hubSweepDoneLine(receipt: HubSweepReceipt): string {
  if (receipt.pending !== null && receipt.audit !== null) {
    return `已标好站主回归（末端 ${hubSweepHead12(receipt.pending)}）：supervisor 下一轮起回归，审计 ${receipt.audit}`;
  }
  if (receipt.pending !== null) return `已标好站主回归（末端 ${hubSweepHead12(receipt.pending)}）：supervisor 下一轮起回归`;
  if (receipt.audit !== null) return `已标好站主回归：supervisor 下一轮起回归，审计 ${receipt.audit}`;
  return '已标好站主回归：supervisor 下一轮起回归';
}
