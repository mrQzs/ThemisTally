// 七端与信箱纯函数测试（合同第 13 步 / D05）：未读行的拼法与全 0、主任务的分组与排序、阶段与主任务状态的中文与
// 着色、阶段格无障碍名称的逐字格式，加站主收件箱的四个纯函数。时刻用本地时间构造 ISO 串，不写死时区。
import { describe, expect, it } from 'vitest';
import type { HubStatusStage, HubStatusTask } from '../src/api';
import {
  hubDoneTasks,
  hubInboxButtonLabel,
  hubInboxEmptyText,
  hubInboxSummary,
  hubInboxTaskLabel,
  hubOpenTasks,
  hubStageLabel,
  hubStageName,
  hubStageStatusText,
  hubStageTone,
  hubTaskStatusText,
  hubTaskTone,
  hubUnreadAllZero,
  hubUnreadText,
} from '../src/pages/readonly1/hub-logic';
import { hubPostName } from '../src/pages/readonly1/roles-logic';

/** 本地时间的一个时刻 → 秒级 ISO UTC 串（渲染回本地时间应当原样）。 */
function localIso(year: number, month: number, day: number, hour: number, minute: number): string {
  return new Date(year, month - 1, day, hour, minute, 0).toISOString();
}

/** 一行阶段：只写用到的字段，其余给 null。 */
function stage(over: Partial<HubStatusStage>): HubStatusStage {
  return {
    stage: '2-contract',
    worker: 'contract-glm',
    status: null,
    last_letter: null,
    assigned_at: null,
    delivered_at: null,
    paused_at: null,
    ...over,
  };
}

/** 一个主任务：只写用到的字段。 */
function task(over: Partial<HubStatusTask>): HubStatusTask {
  return { task: 'T072', slug: 's', title: 't', status: 'active', created_at: null, stages: [], ...over };
}

const ALL_ZERO = {
  'womovie-c8': 0,
  'planner-opus': 0,
  'contract-glm': 0,
  'gate-sonnet': 0,
  'audit-sonnet': 0,
  'exec-step': 0,
  'jev-judge': 0,
  '站主': 0,
};

describe('未读一行', () => {
  it('只列未读大于 0 的，按固定次序，显示名走岗位中文名', () => {
    expect(hubUnreadText({ ...ALL_ZERO, 'womovie-c8': 1, '站主': 2 })).toBe('协调人 1 · 站主 2');
    expect(hubUnreadText({ ...ALL_ZERO, 'gate-sonnet': 2, 'audit-sonnet': 5, 'exec-step': 1 })).toBe('门禁端 2 · 审核端 5 · 执行端 1');
    expect(hubUnreadText({ ...ALL_ZERO, 'jev-judge': 3 })).toBe('JEV 3');
    expect(hubUnreadText({ ...ALL_ZERO, 'planner-opus': 1, 'contract-glm': 1 })).toBe('规划端 1 · 合同端 1');
  });

  it('一个都没有时整行是「没有未读的信」；固定次序之外的键不列', () => {
    expect(hubUnreadText(ALL_ZERO)).toBe('没有未读的信');
    expect(hubUnreadText({ ...ALL_ZERO, 'someone-else': 9 })).toBe('没有未读的信');
  });

  it('hubUnreadAllZero：全 0 为真，有正数为假', () => {
    expect(hubUnreadAllZero(ALL_ZERO)).toBe(true);
    expect(hubUnreadAllZero({ ...ALL_ZERO, '站主': 1 })).toBe(false);
  });
});

describe('分组与排序', () => {
  const rows: HubStatusTask[] = [
    task({ task: 'T071', status: 'active' }),
    task({ task: 'T072', status: 'active' }),
    task({ task: 'T069', status: 'done' }),
    task({ task: 'T070', status: 'done' }),
    task({ task: null, status: 'active' }),
    task({ task: 'T068', status: 'blocked' }),
    task({ task: 'T067', status: 'stopped' }),
    task({ task: 'X001', status: 'active' }),
  ];

  it('status 不是 done 的算没结项（在上），done 的在下', () => {
    expect(hubOpenTasks(rows).map((row) => row.task)).toEqual(['T072', 'T071', 'T068', 'T067', 'X001', null]);
    expect(hubDoneTasks(rows).map((row) => row.task)).toEqual(['T070', 'T069']);
  });

  it('读不出数字的排在该组最后，同组内保持输入顺序', () => {
    const tied = [task({ task: 'T010', status: 'active' }), task({ task: null, status: 'active' }), task({ task: 'T002', status: 'active' }), task({ task: '<redacted>', status: 'active' })];
    expect(hubOpenTasks(tied).map((row) => row.task)).toEqual(['T010', 'T002', null, '<redacted>']);
  });

  it('status 未知或 null 都归没结项', () => {
    expect(hubOpenTasks([task({ task: 'T001', status: null }), task({ task: 'T002', status: 'weird' })]).map((r) => r.task)).toEqual(['T002', 'T001']);
    expect(hubDoneTasks([task({ task: 'T001', status: null })])).toEqual([]);
  });
});

describe('阶段中文名、状态中文与色调', () => {
  it('九个阶段逐个对上，未知原样', () => {
    expect(hubStageName('1-plan')).toBe('规划');
    expect(hubStageName('2-contract')).toBe('合同');
    expect(hubStageName('3-gate-pre')).toBe('门禁（战前）');
    expect(hubStageName('3j-jev')).toBe('JEV（战前）');
    expect(hubStageName('4-audit-pre')).toBe('一审');
    expect(hubStageName('5-exec')).toBe('执行');
    expect(hubStageName('6-gate-post')).toBe('门禁（战后）');
    expect(hubStageName('6j-jev')).toBe('JEV（战后）');
    expect(hubStageName('7-audit-post')).toBe('终审');
    expect(hubStageName('9-bogus')).toBe('9-bogus');
  });

  it('阶段状态中文：null 是没有记录，未知原样', () => {
    expect(hubStageStatusText('idle')).toBe('未开始');
    expect(hubStageStatusText('assigned')).toBe('进行中');
    expect(hubStageStatusText('delivered')).toBe('已交付');
    expect(hubStageStatusText('failed')).toBe('失败');
    expect(hubStageStatusText('paused')).toBe('暂停');
    expect(hubStageStatusText(null)).toBe('没有记录');
    expect(hubStageStatusText('bogus')).toBe('bogus');
  });

  it('阶段色调：null 是 none，未知归 neutral', () => {
    expect(hubStageTone('idle')).toBe('neutral');
    expect(hubStageTone('assigned')).toBe('info');
    expect(hubStageTone('delivered')).toBe('success');
    expect(hubStageTone('failed')).toBe('danger');
    expect(hubStageTone('paused')).toBe('warning');
    expect(hubStageTone(null)).toBe('none');
    expect(hubStageTone('bogus')).toBe('neutral');
  });
});

describe('主任务状态中文与色调', () => {
  it('五个取值加未知', () => {
    expect(hubTaskStatusText('active')).toBe('进行中');
    expect(hubTaskStatusText('blocked')).toBe('阻塞');
    expect(hubTaskStatusText('done')).toBe('已结项');
    expect(hubTaskStatusText('stopped')).toBe('已停止');
    expect(hubTaskStatusText(null)).toBe('—');
    expect(hubTaskStatusText('bogus')).toBe('bogus');
  });

  it('色调：null 与未知归 neutral', () => {
    expect(hubTaskTone('active')).toBe('info');
    expect(hubTaskTone('blocked')).toBe('warning');
    expect(hubTaskTone('done')).toBe('success');
    expect(hubTaskTone('stopped')).toBe('neutral');
    expect(hubTaskTone(null)).toBe('neutral');
    expect(hubTaskTone('bogus')).toBe('neutral');
  });
});

describe('阶段格的无障碍名称', () => {
  it('逐字格式：阶段中文名：阶段状态中文（工人名），开工 时刻，交付 时刻', () => {
    const label = hubStageLabel(
      stage({ status: 'delivered', assigned_at: localIso(2026, 11, 23, 0, 38), delivered_at: localIso(2026, 11, 23, 1, 5) }),
    );
    expect(label).toBe('合同：已交付（contract-glm），开工 11-23 00:38，交付 11-23 01:05');
  });

  it('暂停写成「暂停 时刻」', () => {
    const label = hubStageLabel(stage({ status: 'paused', assigned_at: localIso(2026, 11, 23, 9, 0), paused_at: localIso(2026, 11, 23, 9, 40) }));
    expect(label).toBe('合同：暂停（contract-glm），开工 11-23 09:00，暂停 11-23 09:40');
  });

  it('工人名为空时省略括号那截', () => {
    expect(hubStageLabel(stage({ worker: '', status: 'idle' }))).toBe('合同：未开始');
  });

  it('三个时刻有哪个写哪个', () => {
    expect(hubStageLabel(stage({ status: 'assigned', assigned_at: localIso(2026, 11, 23, 0, 40) }))).toBe('合同：进行中（contract-glm），开工 11-23 00:40');
    expect(hubStageLabel(stage({ status: null }))).toBe('合同：没有记录（contract-glm）');
  });

  it('时刻解析不了就原样显示内核给的原文', () => {
    expect(hubStageLabel(stage({ status: 'delivered', assigned_at: 'not-a-time', delivered_at: '<redacted>' }))).toBe(
      '合同：已交付（contract-glm），开工 not-a-time，交付 <redacted>',
    );
  });

  it('阶段名与工人名未知时原样', () => {
    expect(hubStageLabel(stage({ stage: '9-bogus', worker: 'nobody', status: 'bogus' }))).toBe('9-bogus：bogus（nobody）');
  });
});

describe('信件抽屉复用的两个纯函数', () => {
  it('阶段中文名：信件事由里的阶段后缀走它（5-exec → 执行）', () => {
    expect(hubStageName('5-exec')).toBe('执行');
    expect(hubStageName('2-contract')).toBe('合同');
    expect(hubStageName('9-bogus')).toBe('9-bogus');
  });

  it('岗位中文名：信件里的六个工人名经它换（exec-step → 执行端）', () => {
    expect(hubPostName('exec')).toBe('执行端');
    expect(hubPostName('coordinator')).toBe('协调人');
    expect(hubPostName('bogus')).toBe('bogus');
  });
});

describe('站主收件箱的四个纯函数', () => {
  it('概况行：共几封、未读几封，超过上限接后半句', () => {
    expect(hubInboxSummary(4, 2)).toBe('共 4 封，未读 2 封');
    expect(hubInboxSummary(200, 0)).toBe('共 200 封，未读 0 封');
    expect(hubInboxSummary(512, 7)).toBe('共 512 封，未读 7 封，显示最近 200 封');
  });

  it('按钮无障碍名称：0 时不带数字，大于 0 时报出封数', () => {
    expect(hubInboxButtonLabel(0)).toBe('站主收件箱');
    expect(hubInboxButtonLabel(3)).toBe('站主收件箱，3 封未读');
  });

  it('主任务号：带阶段后缀取开头，取不出写「—」', () => {
    expect(hubInboxTaskLabel('T078-5-exec')).toBe('T078');
    expect(hubInboxTaskLabel('T079')).toBe('T079');
    expect(hubInboxTaskLabel(null)).toBe('—');
    expect(hubInboxTaskLabel('T07')).toBe('—');
  });

  it('两种空态文案', () => {
    expect(hubInboxEmptyText(false)).toBe('没有发给站主的信');
    expect(hubInboxEmptyText(true)).toBe('没有未读的信');
  });
});
