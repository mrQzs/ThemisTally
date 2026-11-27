// 七端各岗位一节的纯格式函数（合同步骤 4）：分钟、花费与计数的千分位手写，不用 Intl、toLocaleString。
// 不放岗位名（岗位名由 readonly1 的 hubLetterName 给）；不引 api.ts 的值。
import { formatThousands } from './common-format';

/** 分钟：秒除以 60，四舍五入到一位小数，整数部分千分位。 */
export function minutesText(seconds: number): string {
  const tenths = Math.round((seconds / 60) * 10);
  return `${formatThousands(Math.floor(tenths / 10))}.${tenths % 10}`;
}

/** 花费：两位小数加 $，整数部分千分位；null 写「未回报」。 */
export function costText(cost: number | null): string {
  if (cost === null) return '未回报';
  const cents = Math.round(cost * 100);
  return `$${formatThousands(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, '0')}`;
}

/**
 * 合计行的花费：null 写「花费未回报」；回报回合数不小于总回合数时只写 $X.XX，
 * 否则紧接「（N 个回合回报了花费）」（中间不加空格）。
 */
export function totalCostText(cost: number | null, costTurns: number, turns: number): string {
  if (cost === null) return '花费未回报';
  const base = costText(cost);
  return costTurns >= turns ? base : `${base}（${formatThousands(costTurns)} 个回合回报了花费）`;
}

/** 计数：整数千分位；null 写「未回报」，0 写 0。 */
export function countText(value: number | null): string {
  return value === null ? '未回报' : formatThousands(value);
}
