// 停止主任务的纯函数：能不能停、上限、成功那一行的四种组合与正在办提示。
import { describe, expect, it } from 'vitest';
import { HUB_STATUS_DATA } from '../src/mock/hub-status';
import {
  HUB_STOP_MAX_CHARS,
  hubStopDoneLine,
  hubTaskActionsAllowed,
  hubTaskBusy,
} from '../src/pages/readonly1/hub-logic';

function task(over: { task?: string | null; status?: string | null }) {
  return { ...HUB_STATUS_DATA.tasks[0]!, task: over.task === undefined ? 'T072' : over.task, status: over.status === undefined ? 'active' : over.status };
}

describe('hubTaskActionsAllowed 能不能停', () => {
  it('active 与 blocked、任务号形状正确时可以停', () => {
    expect(hubTaskActionsAllowed(task({ status: 'active' }))).toBe(true);
    expect(hubTaskActionsAllowed(task({ status: 'blocked' }))).toBe(true);
  });

  it('done、stopped、null 与未知状态都不能停', () => {
    for (const status of ['done', 'stopped', null, 'unknown']) {
      expect(hubTaskActionsAllowed(task({ status })), String(status)).toBe(false);
    }
  });

  it('null 与不合形状的任务号都不能停', () => {
    for (const taskNo of [null, '', 'T07', 'T1234567', 'T072-5-exec', 't072', '072']) {
      expect(hubTaskActionsAllowed(task({ task: taskNo })), String(taskNo)).toBe(false);
    }
    expect(hubTaskActionsAllowed(task({ task: 'T123456' }))).toBe(true);
  });

  it('上限是 2000', () => {
    expect(HUB_STOP_MAX_CHARS).toBe(2000);
  });
});

describe('hubStopDoneLine 成功那一行', () => {
  it('送达号与审计号都有', () => {
    expect(hubStopDoneLine('T072', 'd-1', 'a-1')).toBe('已停止 T072（信件 d-1，审计 a-1）');
  });

  it('只有送达号', () => {
    expect(hubStopDoneLine('T072', 'd-1', null)).toBe('已停止 T072（信件 d-1）');
  });

  it('只有审计号', () => {
    expect(hubStopDoneLine('T072', null, 'a-1')).toBe('已停止 T072（审计 a-1）');
  });

  it('两者都没有', () => {
    expect(hubStopDoneLine('T072', null, null)).toBe('已停止 T072');
  });
});

describe('hubTaskBusy 正在办', () => {
  it('执行端正在办：原文照留，末尾加稍后再试', () => {
    expect(hubTaskBusy(['ERROR: T072 的执行端正在办：等它交付再追加'])).toEqual([
      'ERROR: T072 的执行端正在办：等它交付再追加',
      '稍后再试',
    ]);
  });

  it('runner 正在办：同样加一句', () => {
    expect(hubTaskBusy(['ERROR: T072 的 runner 正在办手上这一步（不等它让出锁）：稍后再试'])).toEqual([
      'ERROR: T072 的 runner 正在办手上这一步（不等它让出锁）：稍后再试',
      '稍后再试',
    ]);
  });

  it('没有正在办：原样返回内容', () => {
    const messages = ['ERROR: 主任务 T072 已停止'];
    expect(hubTaskBusy(messages)).toEqual(messages);
    expect(hubTaskBusy([])).toEqual([]);
  });
});
