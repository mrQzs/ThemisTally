// 追加主任务预算纯函数：逐值钉住上限、前后对照、墙钟、忙提示与成功文案。
import { describe, expect, it } from 'vitest';
import {
  HUB_BUDGET_MAX_ATTEMPTS,
  HUB_BUDGET_MAX_CHARS,
  hubBudgetAttempts,
  hubBudgetBusy,
  hubBudgetDoneLine,
  hubBudgetPair,
  hubWallText,
} from '../src/pages/readonly1/hub-logic';

describe('追加预算纯函数', () => {
  it('HUB_BUDGET_MAX_ATTEMPTS 是 20、HUB_BUDGET_MAX_CHARS 是 2000', () => {
    expect(HUB_BUDGET_MAX_ATTEMPTS).toBe(20);
    expect(HUB_BUDGET_MAX_CHARS).toBe(2000);
  });

  it('hubBudgetAttempts 只认 1–20 的不带符号十进制整数串', () => {
    const cases: [string, number | null][] = [
      ['', null], ['0', null], ['1', 1], ['20', 20], ['21', null],
      ['2.5', null], ['+3', null], [' 3', null], ['3 ', null], ['1e1', null],
      ['03', 3], ['999999999999', null],
    ];
    for (const [raw, wanted] of cases) expect(hubBudgetAttempts(raw), raw).toBe(wanted);
  });

  it('hubBudgetPair 写现在 → 之后，null 写长破折号', () => {
    expect(hubBudgetPair([5, 8])).toBe('5 → 8');
    expect(hubBudgetPair([null, 8])).toBe('— → 8');
  });

  it('hubWallText 向下取整到小时与分钟', () => {
    const cases: [number | null, string][] = [
      [0, '0 小时 0 分'], [59, '0 小时 0 分'], [60, '0 小时 1 分'],
      [3600, '1 小时 0 分'], [21600, '6 小时 0 分'], [14828, '4 小时 7 分'], [null, '—'],
    ];
    for (const [seconds, wanted] of cases) expect(hubWallText(seconds), String(seconds)).toBe(wanted);
  });

  it('hubBudgetBusy 只把没有自带稍后再试的正在办原文算作忙', () => {
    expect(hubBudgetBusy(['T072 的执行端正在办：等它交付再追加'])).toBe(true);
    expect(hubBudgetBusy(['T072 的 runner 正在办手上这一步（不等它让出锁）：稍后再试'])).toBe(false);
    expect(hubBudgetBusy(['预算没有追加成：--attempts 要大于现在的 5'])).toBe(false);
    expect(hubBudgetBusy([])).toBe(false);
  });

  it('hubBudgetDoneLine 三项齐全时带合同、上限与审计，缺项时退回短句', () => {
    expect(hubBudgetDoneLine('T072', { contract: 'K', attempts: 8, audit: 'Y', queued: false, notes: [] }))
      .toBe('已追加 T072 的预算（合同 K，上限 8 次，审计 Y）');
    expect(hubBudgetDoneLine('T072', { contract: 'K', attempts: null, audit: 'Y', queued: false, notes: [] }))
      .toBe('已追加 T072 的预算');
    expect(hubBudgetDoneLine('T072', { contract: null, attempts: 8, audit: null, queued: false, notes: [] }))
      .toBe('已追加 T072 的预算');
  });
});
