// 主任务回合的纯格式函数：阶段、岗位、时刻、结局、花费、token、载体与合计。
import type { HubTurn, HubTurnsTotals } from '../../api';
import { hubLetterName, hubStageName } from './hub-logic';
import { minutesText, costText, totalCostText, countText } from '../readonly2/logs-hub-metrics-logic';

export const HUB_TURNS_LAST = 200;

const SESSION_RE = /^(T[0-9]{3,6})(?:-(.+))?$/u;

/** 阶段按 session_key 判：协调人回合写「协调」，未知后缀原样。 */
export function hubTurnStage(sessionKey: string | null): string {
  if (sessionKey === null) return '—';
  const found = SESSION_RE.exec(sessionKey);
  if (found === null) return sessionKey;
  return found[2] === undefined ? '协调' : hubStageName(found[2]);
}

/** 本地时刻 MM-DD HH:mm；null 写「—」，解析不了保留内核原文。 */
export function hubTurnTime(startedAt: string | null): string {
  if (startedAt === null) return '—';
  const at = new Date(startedAt);
  if (Number.isNaN(at.getTime())) return startedAt;
  const pad = (part: number): string => String(part).padStart(2, '0');
  return `${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** 结局只命中第一条；正数越权条数接在后面。 */
export function hubTurnOutcome(turn: HubTurn): string {
  let outcome: string;
  if (turn.timed_out === true) outcome = '超时';
  else if (turn.output_ok === true) outcome = '交上';
  else if (turn.output_ok === false) outcome = turn.exit_code === null ? '没交上' : `没交上（退出 ${turn.exit_code}）`;
  else outcome = '未记';
  return turn.violations !== null && turn.violations > 0 ? `${outcome} · 越权 ${countText(turn.violations)}` : outcome;
}

export function hubTurnCost(costUsd: number | null): string {
  return costText(costUsd);
}

/** 三项 token 全空才写「未回报」；否则三项都给，空项由 countText 写「未回报」。 */
export function hubTurnTokens(turn: HubTurn): { label: string; value: string }[] | null {
  if (turn.prompt_tokens === null && turn.cache_read_tokens === null && turn.output_tokens === null) return null;
  return [
    { label: '读', value: countText(turn.prompt_tokens) },
    { label: '缓存', value: countText(turn.cache_read_tokens) },
    { label: '出', value: countText(turn.output_tokens) },
  ];
}

/** 载体：adapter、请求模型与有效思考档位；models 不显示。 */
export function hubTurnCarrier(turn: HubTurn): string {
  const parts: string[] = [];
  if (turn.adapter !== null) parts.push(turn.adapter);
  if (turn.model_requested !== null) parts.push(turn.model_requested);
  if (turn.effort_effective !== null) parts.push(`档位 ${turn.effort_effective}`);
  return parts.length === 0 ? '—' : parts.join(' · ');
}

export function hubTurnsSummary(totals: HubTurnsTotals): { turns: string; minutes: string; cost: string; attempts: string } {
  return {
    turns: countText(totals.turns),
    minutes: minutesText(totals.seconds),
    cost: totalCostText(totals.cost_usd, totals.cost_turns, totals.turns),
    attempts: countText(totals.exec_attempts),
  };
}

export function hubTurnsTruncatedNote(truncated: boolean): string {
  return truncated ? '只显示最后 200 个回合' : '';
}
