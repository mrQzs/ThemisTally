// 七端各岗位用量夹具（示意数据，合同步骤 3）：src/mock 下的桩只能是 .ts（不加 JSON）。形状照 ts/packages/ui/src/redaction.ts 的
// HUB_METRICS_ALLOW：agents[] 九项、tasks[] 七项、totals 八项；可空的只有 cost_usd、deliver_refusals、三项 token 与 totals 的两项 token。
// 各项自洽：回合、秒、花费、回报回合、token 的和与 totals 一致，执行端两项是各主任务之和。
// 纯类型导入（编译后擦除，不产生运行时循环）。
import type { HubMetricsData } from '../api';

// 五个工人：名册里的四个加名册外的 helper-x（原样显示）；花费与 token 覆盖「有值、null」两种。
export const HUB_METRICS_DATA: HubMetricsData = {
  schema_version: 'hub-metrics.v1',
  agents: [
    { agent: 'womovie-c8', turns: 18, seconds: 1263.4, cost_usd: 0.84, cost_turns: 6, deliver_refusals: 0, prompt_tokens: 1820000, cache_read_tokens: 1510000, output_tokens: 41200 },
    { agent: 'planner-opus', turns: 3, seconds: 4120.7, cost_usd: 9.37, cost_turns: 3, deliver_refusals: 1, prompt_tokens: 0, cache_read_tokens: 0, output_tokens: 0 },
    { agent: 'contract-glm', turns: 4, seconds: 2210.2, cost_usd: null, cost_turns: 0, deliver_refusals: 2, prompt_tokens: 2450000, cache_read_tokens: 1980000, output_tokens: 63100 },
    { agent: 'gate-sonnet', turns: 2, seconds: 980.0, cost_usd: null, cost_turns: 0, deliver_refusals: null, prompt_tokens: null, cache_read_tokens: null, output_tokens: null },
    { agent: 'helper-x', turns: 1, seconds: 45.5, cost_usd: 0.02, cost_turns: 1, deliver_refusals: 0, prompt_tokens: 12000, cache_read_tokens: 0, output_tokens: 800 },
  ],
  tasks: [
    { task: 'T079', turns: 20, seconds: 6400.1, cost_usd: 8.10, cost_turns: 7, exec_attempts: 2, exec_seconds: 3121.0 },
    { task: 'T080', turns: 8, seconds: 2219.7, cost_usd: 2.13, cost_turns: 3, exec_attempts: 0, exec_seconds: 0 },
  ],
  totals: { turns: 28, seconds: 8619.8, cost_usd: 10.23, cost_turns: 10, prompt_tokens: 4282000, output_tokens: 105100, exec_attempts: 2, exec_seconds: 3121.0 },
};

// 空样例：一个工人都没有、两个主任务都没有（没有七端回合时的内核输出）。
export const EMPTY_HUB_METRICS: HubMetricsData = {
  schema_version: 'hub-metrics.v1',
  agents: [],
  tasks: [],
  totals: { turns: 0, seconds: 0, cost_usd: null, cost_turns: 0, prompt_tokens: null, output_tokens: null, exec_attempts: 0, exec_seconds: 0 },
};
