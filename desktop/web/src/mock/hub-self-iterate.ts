// 自我迭代闭环夹具（M3）：仅纯类型导入 ../api，不产生运行时循环。
import type {
  Envelope,
  HttpReply,
  JobView,
  SelfIterateCandidate,
  SelfIterateDiscoverData,
  SelfIterateStartArgs,
  SelfIterateState,
  SelfIterateStatusData,
  SelfIterateStopData,
} from '../api';
import type { MockMode } from './scenario';

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const MOCK_SELF_ITERATE_CANDIDATES: SelfIterateCandidate[] = [
  {
    id: 'cand-a1b2c3d4e5f6',
    slug: 'add-ui-self-iterate-tests',
    title: '补齐自我迭代路由与工作台边界测试',
    tier: 'L1',
    priority: 95,
    category: 'test_gap',
    target_files: ['ts/packages/ui/src/selfiterateroutes.ts', 'ts/packages/ui/test/self-iterate-routes.test.ts'],
    allow_kernel_self_modify: true,
    brief: '针对 self-iterate HTTP 路由补充 409 互斥、参数校验与超时映射测试。',
    source: 'deterministic_scan',
    rationale: '检测到新增路由模块缺少对应回归测试覆盖。',
  },
  {
    id: 'cand-f6e5d4c3b2a1',
    slug: 'sync-self-iterate-docs',
    title: '同步自我迭代配置与操作指南文档',
    tier: 'L1',
    priority: 72,
    category: 'docs_sync',
    target_files: ['docs/themis-tally-自我迭代能力评估与闭环设计.md'],
    allow_kernel_self_modify: false,
    brief: '核对文档中的 CLI 与 HTTP 接口说明是否与当前代码实现一致。',
    source: 'deterministic_scan',
    rationale: '文档与最新命令行参数保持同步。',
  },
];

const BASE_STATE: SelfIterateState = {
  schema_version: 'themis.self-iterate.v1',
  session_id: 'si-mock-20261215-001',
  repo_root: '/mock/repo',
  status: 'completed',
  stop_reason: 'converged_no_candidates',
  started_at: '2026-12-15T07:50:00Z',
  updated_at: '2026-12-15T07:58:00Z',
  ended_at: '2026-12-15T07:58:00Z',
  config: {
    max_rounds: 3,
    tier: 'L1',
    max_consecutive_failures: 2,
    total_cap_usd: 15,
    total_cap_tokens: 500000,
    max_wall_seconds: 7200,
    allow_kernel_modify: true,
    allow_dirty_repo: false,
    dry_run: false,
  },
  current_round: 2,
  completed_rounds: 2,
  consecutive_failures: 0,
  totals: {
    tasks_created: 2,
    tasks_done: 2,
    tasks_failed_or_blocked: 0,
    cost_usd: 0.42,
    tokens: 18400,
  },
  attempted_candidate_ids: ['cand-a1b2c3d4e5f6'],
  rounds: [
    {
      round: 1,
      task_id: 'T101',
      candidate_id: 'cand-a1b2c3d4e5f6',
      title: '补齐自我迭代路由与工作台边界测试',
      tier: 'L1',
      base_head: 'a32459e800000000000000000000000000000000',
      landed_head: 'b43560f900000000000000000000000000000000',
      status: 'done',
      post_verify_ok: true,
      post_verify_summary: 'bun run typecheck & bun test passed',
      started_at: '2026-12-15T07:50:10Z',
      ended_at: '2026-12-15T07:54:00Z',
      error: null,
    },
    {
      round: 2,
      task_id: 'T102',
      candidate_id: 'cand-f6e5d4c3b2a1',
      title: '同步自我迭代配置与操作指南文档',
      tier: 'L1',
      base_head: 'b43560f900000000000000000000000000000000',
      landed_head: 'c54671a000000000000000000000000000000000',
      status: 'done',
      post_verify_ok: true,
      post_verify_summary: 'bun run typecheck & bun test passed',
      started_at: '2026-12-15T07:54:15Z',
      ended_at: '2026-12-15T07:58:00Z',
      error: null,
    },
  ],
};

export const MOCK_SELF_ITERATE_STATUS: SelfIterateStatusData = {
  state: BASE_STATE,
  readiness: {
    ready: true,
    mode: 'live',
    repo_root: '/mock/repo',
    roles: [
      { post: 'coordinator', profile: 'deepseek-main', provider: 'deepseek', model: 'deepseek-chat', thinking: 'medium', auth_mode: 'api', ready: true, problems: [] },
      { post: 'planner', profile: 'claude-opus', provider: 'claude-sub', model: 'claude-opus-4-20250514', thinking: 'high', auth_mode: 'subscription', ready: true, problems: [] },
      { post: 'contract', profile: 'glm-contract', provider: 'glm', model: 'glm-5', thinking: 'high', auth_mode: 'api', ready: true, problems: [] },
      { post: 'gate', profile: 'claude-sonnet', provider: 'claude-sub', model: 'claude-sonnet-4-20250514', thinking: 'medium', auth_mode: 'subscription', ready: true, problems: [] },
      { post: 'audit', profile: 'claude-sonnet', provider: 'claude-sub', model: 'claude-sonnet-4-20250514', thinking: 'high', auth_mode: 'subscription', ready: true, problems: [] },
      { post: 'exec', profile: 'step-exec', provider: 'stepfun', model: 'step-5', thinking: 'high', auth_mode: 'api', ready: true, problems: [] },
    ],
    blockers: [],
    warnings: [],
    next_steps: [],
  },
  stop_requested: false,
};

export const EMPTY_SELF_ITERATE_STATUS: SelfIterateStatusData = {
  state: {
    ...BASE_STATE,
    session_id: null,
    status: 'idle',
    stop_reason: null,
    started_at: null,
    updated_at: null,
    ended_at: null,
    current_round: 0,
    completed_rounds: 0,
    consecutive_failures: 0,
    totals: {
      tasks_created: 0,
      tasks_done: 0,
      tasks_failed_or_blocked: 0,
      cost_usd: 0,
      tokens: 0,
    },
    attempted_candidate_ids: [],
    rounds: [],
  },
  readiness: {
    ready: false,
    mode: 'unconfigured',
    repo_root: '/mock/repo',
    roles: [
      { post: 'coordinator', profile: null, provider: 'deepseek', model: 'deepseek-chat', thinking: 'medium', auth_mode: 'api', ready: false, problems: ['缺少 quizs-live 凭据文件'] },
      { post: 'planner', profile: null, provider: 'claude-sub', model: 'claude-opus-4-20250514', thinking: 'high', auth_mode: 'subscription', ready: false, problems: ['未登录订阅账号'] },
      { post: 'contract', profile: null, provider: 'glm', model: 'glm-5', thinking: 'high', auth_mode: 'api', ready: false, problems: ['缺少 quizs-live 凭据文件'] },
      { post: 'gate', profile: null, provider: 'claude-sub', model: 'claude-sonnet-4-20250514', thinking: 'medium', auth_mode: 'subscription', ready: false, problems: ['未登录订阅账号'] },
      { post: 'audit', profile: null, provider: 'claude-sub', model: 'claude-sonnet-4-20250514', thinking: 'high', auth_mode: 'subscription', ready: false, problems: ['未登录订阅账号'] },
      { post: 'exec', profile: null, provider: 'stepfun', model: 'step-5', thinking: 'high', auth_mode: 'api', ready: false, problems: ['缺少 quizs-live 凭据文件'] },
    ],
    blockers: ['尚未配置可用的 6 端模型凭据（请先完成认证与角色绑定）'],
    warnings: [],
    next_steps: [
      'themis auth login --provider claude-sub --account claude-default',
      'themis config profile add <id> --runtime quizs --model <model>',
      'themis config hub set <post> <id>',
    ],
  },
  stop_requested: false,
};

interface MockSelfIterateJobEntry {
  job: JobView;
  polls: number;
  command: string[];
}

let mockSeq = 0;
const mockJobs = new Map<string, MockSelfIterateJobEntry>();
let mockStopRequested = false;

function okEnv<T>(command: string[], data: T | null): Envelope<T> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 };
}

function globalRejected<T>(command: string[], message: string): HttpReply<T> {
  return {
    status: 409,
    body: {
      ok: false,
      exit_code: null,
      data: null,
      output: [],
      messages: [`ERROR: ${message}`],
      command,
      elapsed_ms: 0,
    },
  };
}

export function mockGetSelfIterateStatus(mode: MockMode, globalMode: boolean): Envelope<SelfIterateStatusData> {
  if (globalMode) {
    return {
      ok: false,
      exit_code: null,
      data: null,
      output: [],
      messages: ['ERROR: 全局配置模式未绑定仓库，无法查看自我迭代状态'],
      command: ['self-iterate', 'status', '--json'],
      elapsed_ms: 0,
    };
  }
  const base = mode === 'empty' ? clone(EMPTY_SELF_ITERATE_STATUS) : clone(MOCK_SELF_ITERATE_STATUS);
  base.stop_requested = mockStopRequested;
  return okEnv(['self-iterate', 'status', '--json'], base);
}

export function mockDiscoverSelfIterate(limit: number | undefined, globalMode: boolean): HttpReply<SelfIterateDiscoverData> {
  if (globalMode) {
    return globalRejected(['self-iterate', 'discover', '--json'], '全局配置模式未绑定仓库，无法发现自我迭代任务');
  }
  const items = limit !== undefined ? MOCK_SELF_ITERATE_CANDIDATES.slice(0, limit) : MOCK_SELF_ITERATE_CANDIDATES;
  const candidates = clone(items);
  return {
    status: 200,
    body: okEnv(
      ['self-iterate', 'discover', '--json', ...(limit !== undefined ? ['--limit', String(limit)] : [])],
      {
        ok: true,
        repo_root: '/mock/repo',
        candidates,
        count: candidates.length,
      },
    ),
  };
}

export function mockStartSelfIterate(args: SelfIterateStartArgs | undefined, globalMode: boolean): HttpReply<JobView> {
  if (globalMode) {
    return globalRejected(['self-iterate', 'start', '--json'], '全局配置模式未绑定仓库，无法启动自我迭代');
  }
  mockStopRequested = false;
  mockSeq += 1;
  const id = `mock-self-iterate-${mockSeq}`;
  const now = Date.now();
  const job: JobView = {
    id,
    kind: 'self-iterate',
    state: 'running',
    reason: null,
    created_ms: now,
    started_ms: now,
    finished_ms: null,
    envelope: null,
  };
  const command = ['self-iterate', 'start', '--json'];
  if (args?.max_rounds !== undefined) command.push('--max-rounds', String(args.max_rounds));
  if (args?.tier !== undefined) command.push('--tier', args.tier);
  if (args?.allow_kernel_modify === true) command.push('--allow-kernel-modify');
  if (args?.dry_run === true) command.push('--dry-run');
  mockJobs.set(id, { job, polls: 0, command });
  return { status: 201, body: okEnv([], clone(job)) };
}

export function mockStopSelfIterate(globalMode: boolean): HttpReply<SelfIterateStopData> {
  if (globalMode) {
    return globalRejected(['self-iterate', 'stop', '--json'], '全局配置模式未绑定仓库，无法停止自我迭代');
  }
  mockStopRequested = true;
  return {
    status: 200,
    body: okEnv(['self-iterate', 'stop', '--json'], {
      ok: true,
      stop_requested: true,
      stop_file: '/mock/repo/.agent/self-iterate/.stop',
    }),
  };
}

export function mockGetSelfIterateJob(id: string): HttpReply<JobView> {
  const entry = mockJobs.get(id);
  if (!entry) {
    return {
      status: 404,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR 没有这个作业'],
        command: ['jobs', id],
        elapsed_ms: 0,
      },
    };
  }
  if (entry.job.state === 'running') {
    entry.polls += 1;
    if (entry.polls >= 1) {
      entry.job = {
        ...entry.job,
        state: 'succeeded',
        finished_ms: Date.now(),
        envelope: {
          ok: true,
          exit_code: 0,
          data: clone(MOCK_SELF_ITERATE_STATUS.state),
          output: [],
          messages: [],
          command: entry.command,
          elapsed_ms: 120,
        },
      };
    }
  }
  return { status: 200, body: okEnv([], clone(entry.job)) };
}

export function mockCancelSelfIterateJob(id: string): HttpReply<JobView> {
  const entry = mockJobs.get(id);
  if (!entry) {
    return {
      status: 404,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR 没有这个作业'],
        command: ['jobs', id, 'cancel'],
        elapsed_ms: 0,
      },
    };
  }
  if (entry.job.state === 'queued' || entry.job.state === 'running') {
    entry.job = { ...entry.job, state: 'cancelled', reason: 'cancelled', finished_ms: Date.now(), envelope: null };
  }
  return { status: 200, body: okEnv([], clone(entry.job)) };
}
