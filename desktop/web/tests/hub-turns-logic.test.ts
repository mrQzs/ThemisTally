// 回合纯函数逐值规格：阶段、岗位、时刻、用时、结局、花费、token、载体、合计与截断提示。
import { describe, expect, it } from 'vitest';
import type { HubTurn, HubTurnsTotals } from '../src/api';
import {
  HUB_TURNS_LAST,
  hubTurnStage,
  hubTurnTime,
  hubTurnOutcome,
  hubTurnCost,
  hubTurnTokens,
  hubTurnCarrier,
  hubTurnsSummary,
  hubTurnsTruncatedNote,
} from '../src/pages/readonly1/hub-turns-logic';

function turn(over: Partial<HubTurn> = {}): HubTurn {
  return {
    turn_id: 'turn-1', session_key: 'T072-5-exec', agent: 'exec-step', started_at: null, finished_at: null,
    seconds: 738, exit_code: 0, output_ok: true, timed_out: false, violations: 0, deliver_refusals: 0,
    cost_usd: 0.42, prompt_tokens: 1000, cache_read_tokens: 2000, output_tokens: 300,
    adapter: 'pi', model_requested: 'step-5-preview', models: ['ignored-model'], binding_profile: null,
    effort_requested: null, effort_mapped: null, effort_effective: 'high', quizs_fallback: null,
    ...over,
  };
}

function totals(over: Partial<HubTurnsTotals> = {}): HubTurnsTotals {
  return { turns: 5, seconds: 96, cost_usd: 0.5, cost_turns: 5, exec_attempts: 1, exec_seconds: 100, ...over };
}

describe('回合的阶段、岗位、时刻与用时', () => {
  it('阶段按 session_key：null、协调、中文、未知后缀与不匹配原文', () => {
    expect(hubTurnStage(null)).toBe('—');
    expect(hubTurnStage('T072')).toBe('协调');
    expect(hubTurnStage('T072-1-plan')).toBe('规划');
    expect(hubTurnStage('T072-future-stage')).toBe('future-stage');
    expect(hubTurnStage('T072-1-plan-extra')).toBe('1-plan-extra');
    expect(hubTurnStage('session-other')).toBe('session-other');
  });

  it('时刻：null 写破折号，坏时刻保留原文，正常值是本地 MM-DD HH:mm', () => {
    expect(hubTurnTime(null)).toBe('—');
    expect(hubTurnTime('内核给的时刻')).toBe('内核给的时刻');
    expect(hubTurnTime(new Date(2026, 11, 1, 1, 0).toISOString())).toBe('12-01 01:00');
  });
});

describe('回合的结局、花费、token 与载体', () => {
  it('结局四种基本值与越权后缀，超时优先', () => {
    expect(hubTurnOutcome(turn({ output_ok: true }))).toBe('交上');
    expect(hubTurnOutcome(turn({ output_ok: false, exit_code: 3 }))).toBe('没交上（退出 3）');
    expect(hubTurnOutcome(turn({ output_ok: false, exit_code: null }))).toBe('没交上');
    expect(hubTurnOutcome(turn({ output_ok: null }))).toBe('未记');
    expect(hubTurnOutcome(turn({ timed_out: true, output_ok: false, exit_code: 1 }))).toBe('超时');
    expect(hubTurnOutcome(turn({ timed_out: true, output_ok: true, violations: 1 }))).toBe('超时 · 越权 1');
    expect(hubTurnOutcome(turn({ output_ok: false, exit_code: 3, violations: 1200 }))).toBe('没交上（退出 3） · 越权 1,200');
    expect(hubTurnOutcome(turn({ output_ok: null, violations: 0 }))).toBe('未记');
  });

  it('花费：$0.42 与未回报', () => {
    expect(hubTurnCost(0.42)).toBe('$0.42');
    expect(hubTurnCost(null)).toBe('未回报');
  });

  it('token：全空写未回报，否则三项都给并千分位', () => {
    expect(hubTurnTokens(turn({ prompt_tokens: null, cache_read_tokens: null, output_tokens: null }))).toBeNull();
    expect(hubTurnTokens(turn({ prompt_tokens: 1234, cache_read_tokens: null, output_tokens: 2 }))).toEqual([
      { label: '读', value: '1,234' }, { label: '缓存', value: '未回报' }, { label: '出', value: '2' },
    ]);
  });

  it('载体：adapter · 请求模型 · 有效档位，全空写破折号，models 不显示', () => {
    expect(hubTurnCarrier(turn())).toBe('pi · step-5-preview · 档位 high');
    expect(hubTurnCarrier(turn({ adapter: 'claude', model_requested: 'opus', effort_effective: null }))).toBe('claude · opus');
    expect(hubTurnCarrier(turn({ adapter: null, model_requested: null, effort_effective: null, models: ['ignored'] }))).toBe('—');
  });
});

describe('回合合计与截断提示', () => {
  it('合计行四种字段，三种花费情形', () => {
    expect(hubTurnsSummary(totals())).toEqual({ turns: '5', minutes: '1.6', cost: '$0.50', attempts: '1' });
    expect(hubTurnsSummary(totals({ turns: 1200, seconds: 60, cost_usd: 1.25, cost_turns: 2, exec_attempts: 1000 }))).toEqual({
      turns: '1,200', minutes: '1.0', cost: '$1.25（2 个回合回报了花费）', attempts: '1,000',
    });
    expect(hubTurnsSummary(totals({ cost_usd: null, cost_turns: 0 })).cost).toBe('花费未回报');
  });

  it('截断提示逐字，上限是 200', () => {
    expect(HUB_TURNS_LAST).toBe(200);
    expect(hubTurnsTruncatedNote(true)).toBe('只显示最后 200 个回合');
    expect(hubTurnsTruncatedNote(false)).toBe('');
  });
});
