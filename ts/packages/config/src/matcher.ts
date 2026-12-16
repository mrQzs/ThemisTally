import type { PyDict, PyKey, PyValue } from "@themis/base/pyjson";
import {
  canonicalRuntimeProviderId,
  resolveAccountProvider,
  resolveAccountProviderId,
} from "@themis/quizs-auth/account-registry";
import { listProviders, listSubscriptionProviders } from "@themis/quizs-providers/registry";
import { ADAPTERS, HUB_POSTS, HUB_POST_ADAPTERS, ROLES, adapterOf, entries } from "./roles-check.ts";

export type CapabilityDimension =
  | "architecture_planning"
  | "contract_rigor"
  | "code_execution"
  | "latency_economy"
  | "context_depth";

export const CAPABILITY_DIMENSIONS: readonly CapabilityDimension[] = [
  "architecture_planning",
  "contract_rigor",
  "code_execution",
  "latency_economy",
  "context_depth",
];

export type CapabilityVector = Readonly<Record<CapabilityDimension, number>>;
export type PoolCategory = "subscription" | "api";
export type RecommendedThinking = "low" | "medium" | "high" | "max";

export type MatchTargetId =
  | "hub.coordinator"
  | "hub.planner"
  | "hub.contract"
  | "hub.gate"
  | "hub.audit"
  | "hub.exec"
  | "roles.execution"
  | "roles.planning_review"
  | "roles.contract"
  | "roles.scheduler_agent";

export const HUB_MATCH_TARGETS: readonly MatchTargetId[] = [
  "hub.coordinator",
  "hub.planner",
  "hub.contract",
  "hub.gate",
  "hub.audit",
  "hub.exec",
];

export const DISPATCHER_MATCH_TARGETS: readonly MatchTargetId[] = [
  "roles.execution",
  "roles.planning_review",
  "roles.contract",
  "roles.scheduler_agent",
];

export const ALL_MATCH_TARGETS: readonly MatchTargetId[] = [
  ...HUB_MATCH_TARGETS,
  ...DISPATCHER_MATCH_TARGETS,
];

export interface MatchAnswers {
  project_focus: "greenfield_arch" | "feature_delivery" | "bugfix_maintenance" | "security_compliance";
  codebase_scale: "small" | "medium" | "large_monorepo";
  verification_strictness: "fast_iteration" | "balanced" | "strict_contract_audit";
  quota_sensitivity: "quality_first" | "balanced" | "quota_saver";
  execution_autonomy: "guided_small_steps" | "autonomous_multi_file";
  latency_tolerance: "low_latency" | "standard" | "deep_review_ok";
  reuse_preference: "allow_single_model" | "prefer_specialized_when_available";
  pool_filter: "all_configured" | "subscription_only" | "api_only";
}

export const DEFAULT_MATCH_ANSWERS: MatchAnswers = {
  project_focus: "feature_delivery",
  codebase_scale: "medium",
  verification_strictness: "balanced",
  quota_sensitivity: "balanced",
  execution_autonomy: "autonomous_multi_file",
  latency_tolerance: "standard",
  reuse_preference: "allow_single_model",
  pool_filter: "all_configured",
};

export interface MatchQuestionOption {
  readonly value: string;
  readonly label: string;
}

export interface MatchQuestion {
  readonly id: keyof MatchAnswers;
  readonly code: "Q1" | "Q2" | "Q3" | "Q4" | "Q5" | "Q6" | "Q7" | "Q8";
  readonly title: string;
  readonly options: readonly MatchQuestionOption[];
}

export const MATCH_QUESTIONNAIRE: readonly MatchQuestion[] = [
  {
    id: "project_focus",
    code: "Q1",
    title: "当前任务与项目重心",
    options: [
      { value: "greenfield_arch", label: "新架构/多模块拆解（偏重规划与协调）" },
      { value: "feature_delivery", label: "功能交付（偏重代码实现）" },
      { value: "bugfix_maintenance", label: "缺陷修复与维护（代码+门禁验证）" },
      { value: "security_compliance", label: "安全与合规（高合同严谨度与审计）" },
    ],
  },
  {
    id: "codebase_scale",
    code: "Q2",
    title: "代码库规模",
    options: [
      { value: "small", label: "小型仓库（重速度与经济性）" },
      { value: "medium", label: "中型仓库（均衡）" },
      { value: "large_monorepo", label: "大型 Monorepo（重上下文深度）" },
    ],
  },
  {
    id: "verification_strictness",
    code: "Q3",
    title: "合同与验收严格度",
    options: [
      { value: "fast_iteration", label: "快速迭代（重门禁与审计响应速度）" },
      { value: "balanced", label: "均衡验证" },
      { value: "strict_contract_audit", label: "严格合同与审计（提升严谨度与思考深度）" },
    ],
  },
  {
    id: "quota_sensitivity",
    code: "Q4",
    title: "配额与成本敏感度",
    options: [
      { value: "quality_first", label: "质量优先（规划/合同/审计不惜配额）" },
      { value: "balanced", label: "均衡配额" },
      { value: "quota_saver", label: "节省配额（高频端降思考、提速省流）" },
    ],
  },
  {
    id: "execution_autonomy",
    code: "Q5",
    title: "执行自治度",
    options: [
      { value: "guided_small_steps", label: "小步引导（强化门禁检查）" },
      { value: "autonomous_multi_file", label: "多文件自治执行（强化执行与上下文）" },
    ],
  },
  {
    id: "latency_tolerance",
    code: "Q6",
    title: "响应时延容忍度",
    options: [
      { value: "low_latency", label: "低延迟优先（协调/门禁/调度加速）" },
      { value: "standard", label: "标准延迟" },
      { value: "deep_review_ok", label: "允许深度慢审（审计/合同加严）" },
    ],
  },
  {
    id: "reuse_preference",
    code: "Q7",
    title: "多角色模型复用偏好",
    options: [
      { value: "allow_single_model", label: "允许单模型复用（同分或相近优先复用执行主力）" },
      { value: "prefer_specialized_when_available", label: "有专用模型时优先专才分工" },
    ],
  },
  {
    id: "pool_filter",
    code: "Q8",
    title: "凭据池偏好",
    options: [
      { value: "all_configured", label: "全部已配置 Profile" },
      { value: "subscription_only", label: "优先订阅账号（Claude / Codex 等）" },
      { value: "api_only", label: "优先 API Key 路由" },
    ],
  },
];

interface SeededCapabilityRule {
  readonly pattern: string;
  readonly pool: PoolCategory;
  readonly vector: CapabilityVector;
}

const vec = (
  architecture_planning: number,
  contract_rigor: number,
  code_execution: number,
  latency_economy: number,
  context_depth: number,
): CapabilityVector => ({
  architecture_planning,
  contract_rigor,
  code_execution,
  latency_economy,
  context_depth,
});

const SEEDED_CAPABILITIES: readonly SeededCapabilityRule[] = [
  { pattern: "claude-opus-4", pool: "subscription", vector: vec(9.8, 9.6, 9.0, 4.5, 9.5) },
  { pattern: "claude-sonnet-4", pool: "subscription", vector: vec(8.8, 8.9, 9.2, 7.6, 9.0) },
  { pattern: "claude-haiku-4", pool: "subscription", vector: vec(6.6, 7.0, 7.4, 9.6, 7.4) },
  { pattern: "gpt-5.3-codex", pool: "subscription", vector: vec(8.7, 8.8, 9.6, 7.2, 8.8) },
  { pattern: "gpt-5-codex", pool: "subscription", vector: vec(8.7, 8.8, 9.6, 7.2, 8.8) },
  { pattern: "codex", pool: "subscription", vector: vec(8.7, 8.8, 9.6, 7.2, 8.8) },
  { pattern: "gpt-5", pool: "subscription", vector: vec(9.2, 9.0, 8.8, 6.8, 9.0) },
  { pattern: "gpt-4.1", pool: "api", vector: vec(8.4, 8.4, 8.9, 8.1, 9.2) },
  { pattern: "gpt-4o", pool: "subscription", vector: vec(8.2, 8.1, 8.3, 8.5, 8.2) },
  { pattern: "o3", pool: "subscription", vector: vec(9.5, 9.4, 8.4, 4.2, 8.5) },
  { pattern: "gemini-2.5-pro", pool: "subscription", vector: vec(8.7, 8.4, 8.5, 7.0, 9.8) },
  { pattern: "gemini-2.5-flash", pool: "subscription", vector: vec(6.8, 6.9, 7.2, 9.4, 8.8) },
  { pattern: "qwen3-coder-plus", pool: "subscription", vector: vec(7.9, 8.0, 8.9, 8.4, 8.6) },
  { pattern: "qwen3-max", pool: "subscription", vector: vec(8.6, 8.5, 8.6, 7.4, 8.8) },
  { pattern: "deepseek-reasoner", pool: "api", vector: vec(8.9, 8.8, 8.2, 6.5, 8.0) },
  { pattern: "deepseek-chat", pool: "api", vector: vec(7.8, 7.8, 8.3, 8.8, 8.0) },
  { pattern: "deepseek-flash", pool: "api", vector: vec(7.4, 7.5, 7.9, 9.2, 7.8) },
  { pattern: "deepseek", pool: "api", vector: vec(7.4, 7.5, 7.9, 9.2, 7.8) },
  { pattern: "minimax-m3.1-flash", pool: "api", vector: vec(7.3, 7.8, 8.0, 9.0, 8.2) },
  { pattern: "minimax", pool: "api", vector: vec(7.3, 7.8, 8.0, 9.0, 8.2) },
  { pattern: "glm-5.4", pool: "api", vector: vec(7.8, 8.2, 8.1, 8.4, 8.0) },
  { pattern: "glm", pool: "api", vector: vec(7.8, 8.2, 8.1, 8.4, 8.0) },
  { pattern: "step-5", pool: "api", vector: vec(7.7, 7.9, 8.5, 8.3, 8.0) },
  { pattern: "step", pool: "api", vector: vec(7.7, 7.9, 8.5, 8.3, 8.0) },
];

const FALLBACK_CAPABILITIES: CapabilityVector = vec(6.0, 6.0, 6.0, 6.0, 6.0);

interface RoleBaseSpec {
  readonly weights: CapabilityVector;
  readonly baseThinking: RecommendedThinking;
}

export const ROLE_BASE_WEIGHTS: Readonly<Record<MatchTargetId, RoleBaseSpec>> = {
  "hub.coordinator": { weights: vec(0.30, 0.20, 0.10, 0.20, 0.20), baseThinking: "medium" },
  "hub.planner": { weights: vec(0.40, 0.20, 0.10, 0.05, 0.25), baseThinking: "high" },
  "hub.contract": { weights: vec(0.20, 0.45, 0.10, 0.05, 0.20), baseThinking: "high" },
  "hub.gate": { weights: vec(0.10, 0.35, 0.15, 0.30, 0.10), baseThinking: "medium" },
  "hub.audit": { weights: vec(0.15, 0.40, 0.20, 0.05, 0.20), baseThinking: "high" },
  "hub.exec": { weights: vec(0.10, 0.15, 0.45, 0.15, 0.15), baseThinking: "medium" },
  "roles.execution": { weights: vec(0.10, 0.15, 0.45, 0.15, 0.15), baseThinking: "medium" },
  "roles.planning_review": { weights: vec(0.40, 0.20, 0.10, 0.05, 0.25), baseThinking: "high" },
  "roles.contract": { weights: vec(0.20, 0.45, 0.10, 0.05, 0.20), baseThinking: "high" },
  "roles.scheduler_agent": { weights: vec(0.15, 0.15, 0.15, 0.45, 0.10), baseThinking: "low" },
};

const THINKING_ORDER: readonly RecommendedThinking[] = ["low", "medium", "high", "max"];

export interface CandidateProfile {
  readonly id: string;
  readonly runtime: string;
  readonly adapter: string | null;
  readonly provider: string;
  readonly model: string;
  readonly account?: string | null | undefined;
  readonly credential_env?: readonly string[] | undefined;
  readonly thinking?: string | null | undefined;
  readonly credentialReady?: boolean | undefined;
}

export interface ScoredCandidate {
  readonly profileId: string;
  readonly provider: string;
  readonly model: string;
  readonly account: string | null;
  readonly pool: PoolCategory;
  readonly score: number;
  readonly baseDotProduct: number;
  readonly bonus: number;
  readonly capabilities: CapabilityVector;
  readonly matchedPattern: string;
}

export interface TargetRecommendation {
  readonly target: MatchTargetId;
  readonly recommendedProfile: string | null;
  readonly recommendedThinking: RecommendedThinking;
  readonly preserved: boolean;
  readonly preservedReason?: string | undefined;
  readonly normalizedWeights: CapabilityVector;
  readonly primaryDimension: CapabilityDimension;
  readonly candidates: readonly ScoredCandidate[];
  readonly currentBinding: Record<string, unknown> | null;
}

export interface MatchRecommendationResult {
  readonly answers: MatchAnswers;
  readonly scope: "all" | "hub" | "dispatcher";
  readonly includeAllDispatcher: boolean;
  readonly execAnchorProfile: string | null;
  readonly recommendations: readonly TargetRecommendation[];
}

export function lookupModelCapabilities(modelId: string): { pattern: string; capabilities: CapabilityVector } {
  const normalized = modelId.trim().toLowerCase();
  let best: SeededCapabilityRule | null = null;
  for (const rule of SEEDED_CAPABILITIES) {
    if (normalized === rule.pattern || normalized.startsWith(rule.pattern)) {
      if (best === null || rule.pattern.length > best.pattern.length) {
        best = rule;
      }
    }
  }
  if (best !== null) {
    return { pattern: best.pattern, capabilities: best.vector };
  }
  return { pattern: "*", capabilities: FALLBACK_CAPABILITIES };
}

export function classifyProfilePool(profile: Pick<CandidateProfile, "provider" | "account">): PoolCategory {
  const prov = profile.provider.trim().toLowerCase();
  const desc = resolveAccountProvider(prov);
  if (desc?.category === "api_key") return "api";
  if (desc?.category === "subscription") return "subscription";
  if (typeof profile.account === "string" && profile.account.trim().length > 0) {
    return "subscription";
  }
  return "api";
}

export function supportedThinkingForCandidate(
  candidate: Pick<CandidateProfile, "provider" | "model" | "account"> | null | undefined,
): readonly string[] {
  if (!candidate) return [];
  const raw = candidate.provider.trim().toLowerCase();
  const canonical = canonicalRuntimeProviderId(raw);
  const api = listProviders().find(
    (item) => item.provider === canonical || item.id === raw || item.id === canonical,
  );
  if (api) return [...api.thinking];
  const resolved = resolveAccountProviderId(raw);
  const sub = listSubscriptionProviders().find(
    (item) =>
      item.provider === raw ||
      item.provider === canonical ||
      (resolved !== null && item.provider === resolved) ||
      item.id === raw ||
      item.id === canonical,
  );
  if (sub) return [...sub.thinking];
  return [];
}

function round4(val: number): number {
  return Math.round((val + Number.EPSILON) * 10_000) / 10_000;
}

export function computeAdjustedWeights(target: MatchTargetId, answers: MatchAnswers): CapabilityVector {
  const base = ROLE_BASE_WEIGHTS[target].weights;
  const raw: Record<CapabilityDimension, number> = {
    architecture_planning: base.architecture_planning,
    contract_rigor: base.contract_rigor,
    code_execution: base.code_execution,
    latency_economy: base.latency_economy,
    context_depth: base.context_depth,
  };

  const add = (dim: CapabilityDimension, delta: number, targets: readonly MatchTargetId[]): void => {
    if (targets.includes(target)) raw[dim] += delta;
  };

  // Q1: project_focus
  switch (answers.project_focus) {
    case "greenfield_arch":
      add("architecture_planning", 0.15, ["hub.coordinator", "hub.planner", "roles.planning_review"]);
      break;
    case "feature_delivery":
      add("code_execution", 0.15, ["hub.exec", "roles.execution"]);
      break;
    case "bugfix_maintenance":
      add("code_execution", 0.10, ["hub.exec", "hub.gate", "roles.execution"]);
      add("contract_rigor", 0.05, ["hub.exec", "hub.gate", "roles.execution"]);
      break;
    case "security_compliance":
      add("contract_rigor", 0.20, ["hub.contract", "hub.gate", "hub.audit", "roles.contract"]);
      break;
  }

  // Q2: codebase_scale
  if (answers.codebase_scale === "small") {
    raw.latency_economy += 0.08;
  } else if (answers.codebase_scale === "large_monorepo") {
    add("context_depth", 0.15, [
      "hub.planner",
      "hub.contract",
      "hub.audit",
      "hub.exec",
      "roles.planning_review",
      "roles.contract",
      "roles.execution",
    ]);
  }

  // Q3: verification_strictness
  if (answers.verification_strictness === "fast_iteration") {
    add("latency_economy", 0.10, ["hub.gate", "hub.audit"]);
    add("contract_rigor", -0.05, ["hub.gate", "hub.audit"]);
  } else if (answers.verification_strictness === "strict_contract_audit") {
    add("contract_rigor", 0.15, ["hub.contract", "hub.gate", "hub.audit", "roles.contract"]);
  }

  // Q4: quota_sensitivity
  if (answers.quota_sensitivity === "quality_first") {
    add("latency_economy", -0.10, ["hub.planner", "hub.contract", "hub.audit"]);
    add("architecture_planning", 0.05, ["hub.planner", "hub.contract", "hub.audit"]);
    add("contract_rigor", 0.05, ["hub.planner", "hub.contract", "hub.audit"]);
  } else if (answers.quota_sensitivity === "quota_saver") {
    add("latency_economy", 0.20, ["hub.coordinator", "hub.gate", "roles.scheduler_agent"]);
    add("latency_economy", 0.10, ["hub.exec", "roles.execution"]);
  }

  // Q5: execution_autonomy
  if (answers.execution_autonomy === "guided_small_steps") {
    add("contract_rigor", 0.05, ["hub.gate"]);
  } else if (answers.execution_autonomy === "autonomous_multi_file") {
    add("code_execution", 0.15, ["hub.exec", "roles.execution"]);
    add("context_depth", 0.05, ["hub.exec", "roles.execution"]);
  }

  // Q6: latency_tolerance
  if (answers.latency_tolerance === "low_latency") {
    add("latency_economy", 0.15, ["hub.coordinator", "hub.gate", "roles.scheduler_agent"]);
  } else if (answers.latency_tolerance === "deep_review_ok") {
    add("contract_rigor", 0.10, ["hub.audit", "hub.contract"]);
  }

  // Clamp and renormalize
  let sum = 0;
  for (const dim of CAPABILITY_DIMENSIONS) {
    raw[dim] = Math.max(0, raw[dim]);
    sum += raw[dim];
  }
  if (sum <= 0) {
    return base;
  }
  return {
    architecture_planning: raw.architecture_planning / sum,
    contract_rigor: raw.contract_rigor / sum,
    code_execution: raw.code_execution / sum,
    latency_economy: raw.latency_economy / sum,
    context_depth: raw.context_depth / sum,
  };
}

export function primaryDimensionForWeights(weights: CapabilityVector): CapabilityDimension {
  let bestDim: CapabilityDimension = CAPABILITY_DIMENSIONS[0]!;
  let bestVal = -1;
  for (const dim of CAPABILITY_DIMENSIONS) {
    if (weights[dim] > bestVal) {
      bestVal = weights[dim];
      bestDim = dim;
    }
  }
  return bestDim;
}

export function recommendThinkingForTarget(
  target: MatchTargetId,
  answers: MatchAnswers,
  supportedThinking?: readonly string[],
): RecommendedThinking {
  const base = ROLE_BASE_WEIGHTS[target].baseThinking;
  let idx = THINKING_ORDER.indexOf(base);

  const stepUpTargets: readonly MatchTargetId[] = [
    "hub.planner",
    "hub.contract",
    "hub.audit",
    "roles.planning_review",
    "roles.contract",
  ];
  const stepDownTargets: readonly MatchTargetId[] = [
    "hub.coordinator",
    "hub.gate",
    "hub.exec",
    "roles.execution",
    "roles.scheduler_agent",
  ];

  if (
    stepUpTargets.includes(target) &&
    (answers.verification_strictness === "strict_contract_audit" ||
      answers.project_focus === "security_compliance" ||
      (target === "hub.audit" && answers.latency_tolerance === "deep_review_ok"))
  ) {
    idx = Math.min(THINKING_ORDER.length - 1, idx + 1);
  }

  if (
    stepDownTargets.includes(target) &&
    (answers.quota_sensitivity === "quota_saver" ||
      ((target === "hub.gate" || target === "roles.scheduler_agent") &&
        answers.verification_strictness === "fast_iteration"))
  ) {
    idx = Math.max(0, idx - 1);
  }

  const desired = THINKING_ORDER[idx]!;
  if (supportedThinking && supportedThinking.length > 0) {
    const supported = THINKING_ORDER.filter((level) => supportedThinking.includes(level));
    if (supported.length > 0) {
      if (supported.includes(desired)) return desired;
      const desiredIdx = THINKING_ORDER.indexOf(desired);
      let lower: RecommendedThinking | null = null;
      for (const level of supported) {
        if (THINKING_ORDER.indexOf(level) <= desiredIdx) {
          lower = level;
        }
      }
      if (lower !== null) return lower;
      return supported[0]!;
    }
  }
  return desired;
}

function hasUsableCredentialHint(candidate: CandidateProfile): boolean {
  if (candidate.credentialReady === true) return true;
  if (typeof candidate.account === "string" && candidate.account.trim().length > 0 && candidate.credentialReady !== false) {
    return true;
  }
  if (Array.isArray(candidate.credential_env) && candidate.credential_env.length > 0 && candidate.credentialReady !== false) {
    return true;
  }
  return false;
}

function isTargetCompatible(target: MatchTargetId, candidate: CandidateProfile): boolean {
  if (candidate.adapter === null || !Object.hasOwn(ADAPTERS, candidate.adapter)) return false;
  if (target.startsWith("hub.")) {
    const post = target.slice("hub.".length);
    const allowed = HUB_POST_ADAPTERS[post] ?? [];
    return allowed.includes(candidate.adapter);
  }
  if (target === "roles.execution" || target === "roles.contract") {
    return Boolean(ADAPTERS[candidate.adapter]?.headless_roles.includes(target.slice("roles.".length)));
  }
  // roles.planning_review & roles.scheduler_agent accept headless profiles in config schema
  return true;
}

function scoreCandidatesForTarget(
  target: MatchTargetId,
  candidates: readonly CandidateProfile[],
  answers: MatchAnswers,
  execAnchorProfile: string | null,
): {
  readonly normalizedWeights: CapabilityVector;
  readonly primaryDimension: CapabilityDimension;
  readonly scored: readonly ScoredCandidate[];
} {
  const normalizedWeights = computeAdjustedWeights(target, answers);
  const primaryDimension = primaryDimensionForWeights(normalizedWeights);

  const poolToScore = candidates.filter((c) => isTargetCompatible(target, c));

  const byId = new Map(poolToScore.map((c) => [c.id, c]));
  const scored: ScoredCandidate[] = poolToScore.map((candidate) => {
    const { pattern, capabilities } = lookupModelCapabilities(candidate.model);
    const pool = classifyProfilePool(candidate);
    let dot = 0;
    for (const dim of CAPABILITY_DIMENSIONS) {
      dot += normalizedWeights[dim] * capabilities[dim];
    }
    let bonus = 0;
    if (answers.pool_filter === "subscription_only" && pool === "subscription") {
      bonus += 1.5;
    } else if (answers.pool_filter === "api_only" && pool === "api") {
      bonus += 1.5;
    }
    if (
      target !== "hub.exec" &&
      answers.reuse_preference === "allow_single_model" &&
      execAnchorProfile !== null &&
      candidate.id === execAnchorProfile
    ) {
      bonus += 0.35;
    }
    const score = round4(dot + bonus);
    return {
      profileId: candidate.id,
      provider: candidate.provider,
      model: candidate.model,
      account: candidate.account ?? null,
      pool,
      score,
      baseDotProduct: round4(dot),
      bonus: round4(bonus),
      capabilities,
      matchedPattern: pattern,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const dimDiff = b.capabilities[primaryDimension] - a.capabilities[primaryDimension];
    if (dimDiff !== 0) return dimDiff;
    const aCred = hasUsableCredentialHint(byId.get(a.profileId)!);
    const bCred = hasUsableCredentialHint(byId.get(b.profileId)!);
    if (aCred !== bCred) return bCred ? 1 : -1;
    return a.profileId < b.profileId ? -1 : a.profileId > b.profileId ? 1 : 0;
  });

  return { normalizedWeights, primaryDimension, scored };
}

export function parseMatchAnswers(raw: unknown): MatchAnswers {
  if (raw === null || raw === undefined) return { ...DEFAULT_MATCH_ANSWERS };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Match answers must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  const out: MatchAnswers = { ...DEFAULT_MATCH_ANSWERS };
  for (const q of MATCH_QUESTIONNAIRE) {
    const val = obj[q.id];
    if (val === undefined) continue;
    const valid = q.options.some((opt) => opt.value === val);
    if (!valid) {
      throw new Error(`Invalid answer for ${q.id} (${q.code}): ${String(val)}`);
    }
    (out as unknown as Record<string, string>)[q.id] = val as string;
  }
  return out;
}

export function extractCandidateProfilesFromConfig(
  config: PyDict,
  accountReadyMap?: ReadonlyMap<string, boolean>,
): CandidateProfile[] {
  const rawProfiles = config.get("profiles");
  if (!(rawProfiles instanceof Map)) return [];
  const list: CandidateProfile[] = [];
  for (const [profileId, rawSpec] of entries(rawProfiles)) {
    if (!(rawSpec instanceof Map)) continue;
    const runtime = typeof rawSpec.get("runtime") === "string" ? (rawSpec.get("runtime") as string) : "";
    const adapter = adapterOf(config, runtime);
    const modelMap = rawSpec.get("model");
    const provider = modelMap instanceof Map && typeof modelMap.get("provider") === "string" ? (modelMap.get("provider") as string) : "";
    const model = modelMap instanceof Map && typeof modelMap.get("id") === "string" ? (modelMap.get("id") as string) : "";
    const optionsMap = rawSpec.get("options");
    const thinking = optionsMap instanceof Map && typeof optionsMap.get("thinking") === "string" ? (optionsMap.get("thinking") as string) : null;
    const account = typeof rawSpec.get("account") === "string" ? (rawSpec.get("account") as string) : null;
    const rawCreds = rawSpec.get("credential_env");
    const credential_env = Array.isArray(rawCreds) ? rawCreds.filter((x): x is string => typeof x === "string") : [];

    let credentialReady: boolean | undefined;
    if (account !== null && accountReadyMap) {
      credentialReady = accountReadyMap.get(account) ?? false;
    } else if (credential_env.length > 0) {
      credentialReady = credential_env.some((name) => Boolean(process.env[name]));
    }

    list.push({
      id: profileId,
      runtime,
      adapter,
      provider,
      model,
      account,
      credential_env,
      thinking,
      credentialReady,
    });
  }
  list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return list;
}

function currentBindingForTarget(config: PyDict, target: MatchTargetId): Record<string, unknown> | null {
  if (target.startsWith("hub.")) {
    const post = target.slice("hub.".length);
    const hubRoles = config.get("hub_roles");
    if (!(hubRoles instanceof Map)) return null;
    const binding = hubRoles.get(post);
    if (!(binding instanceof Map)) return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of binding) out[String(k)] = v;
    return out;
  }
  const role = target.slice("roles.".length);
  const roles = config.get("roles");
  if (!(roles instanceof Map)) return null;
  const binding = roles.get(role);
  if (!(binding instanceof Map)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of binding) out[String(k)] = v;
  return out;
}

export function recommendModels(
  candidates: readonly CandidateProfile[],
  answersInput: Partial<MatchAnswers> = {},
  options: {
    readonly scope?: "all" | "hub" | "dispatcher" | undefined;
    readonly includeAllDispatcher?: boolean | undefined;
    readonly currentConfig?: PyDict | undefined;
  } = {},
): MatchRecommendationResult {
  const answers = parseMatchAnswers(answersInput);
  const scope = options.scope ?? "all";
  const includeAllDispatcher = Boolean(options.includeAllDispatcher);

  // Anchor p*: highest-scoring compatible profile for hub.exec (computed before Q7 bonus)
  const execEval = scoreCandidatesForTarget("hub.exec", candidates, answers, null);
  const execAnchorProfile = execEval.scored[0]?.profileId ?? null;

  const targets: MatchTargetId[] =
    scope === "hub"
      ? [...HUB_MATCH_TARGETS]
      : scope === "dispatcher"
        ? [...DISPATCHER_MATCH_TARGETS]
        : [...ALL_MATCH_TARGETS];

  const candidateById = new Map(candidates.map((c) => [c.id, c]));

  const recommendations: TargetRecommendation[] = targets.map((target) => {
    const isPreservedDispatcher =
      !includeAllDispatcher &&
      (target === "roles.planning_review" || target === "roles.contract" || target === "roles.scheduler_agent");

    const { normalizedWeights, primaryDimension, scored } =
      target === "hub.exec"
        ? execEval
        : scoreCandidatesForTarget(target, candidates, answers, execAnchorProfile);

    const topProfile = isPreservedDispatcher ? null : (scored[0]?.profileId ?? null);
    const topCandidate = topProfile !== null ? (candidateById.get(topProfile) ?? null) : null;
    const supportedThinking = topCandidate !== null ? supportedThinkingForCandidate(topCandidate) : undefined;
    const recommendedThinking = recommendThinkingForTarget(target, answers, supportedThinking);

    return {
      target,
      recommendedProfile: topProfile,
      recommendedThinking,
      preserved: isPreservedDispatcher,
      ...(isPreservedDispatcher ? { preservedReason: "preserves_default_non_headless_mode" } : {}),
      normalizedWeights,
      primaryDimension,
      candidates: scored,
      currentBinding: options.currentConfig ? currentBindingForTarget(options.currentConfig, target) : null,
    };
  });

  return {
    answers,
    scope,
    includeAllDispatcher,
    execAnchorProfile,
    recommendations,
  };
}

export interface MatchApplyChange {
  readonly target: MatchTargetId;
  readonly action: "update" | "preserve";
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
}

export function applyMatchRecommendationsToConfig(
  config: PyDict,
  result: MatchRecommendationResult,
): { readonly changes: readonly MatchApplyChange[]; readonly changed: boolean } {
  const changes: MatchApplyChange[] = [];
  let changed = false;

  const rolesMap = new Map<PyKey, PyValue>(
    config.get("roles") instanceof Map ? (config.get("roles") as PyDict) : [],
  );
  const hubRolesMap = new Map<PyKey, PyValue>(
    config.get("hub_roles") instanceof Map ? (config.get("hub_roles") as PyDict) : [],
  );

  let touchedRoles = false;
  let touchedHubRoles = false;

  for (const rec of result.recommendations) {
    if (rec.preserved || rec.recommendedProfile === null) {
      changes.push({
        target: rec.target,
        action: "preserve",
        before: rec.currentBinding,
        after: rec.currentBinding,
      });
      continue;
    }

    if (rec.target.startsWith("hub.")) {
      const post = rec.target.slice("hub.".length);
      if (!HUB_POSTS.includes(post)) continue;
      const prev = hubRolesMap.get(post);
      const next = new Map<string, PyValue>([
        ["profile", rec.recommendedProfile],
        ["thinking", rec.recommendedThinking],
      ]);
      const prevProfile = prev instanceof Map ? prev.get("profile") : undefined;
      const prevThinking = prev instanceof Map ? prev.get("thinking") : undefined;
      if (prevProfile !== rec.recommendedProfile || prevThinking !== rec.recommendedThinking) {
        changed = true;
      }
      hubRolesMap.set(post, next);
      touchedHubRoles = true;
      changes.push({
        target: rec.target,
        action: "update",
        before: rec.currentBinding,
        after: { profile: rec.recommendedProfile, thinking: rec.recommendedThinking },
      });
    } else if (rec.target.startsWith("roles.")) {
      const role = rec.target.slice("roles.".length);
      if (!ROLES.includes(role)) continue;
      const prev = rolesMap.get(role);
      const next = new Map<string, PyValue>([
        ["mode", "headless"],
        ["profile", rec.recommendedProfile],
      ]);
      if (role === "scheduler_agent" && prev instanceof Map && prev.has("cadence_seconds")) {
        next.set("cadence_seconds", prev.get("cadence_seconds") as PyValue);
      }
      const prevMode = prev instanceof Map ? prev.get("mode") : undefined;
      const prevProfile = prev instanceof Map ? prev.get("profile") : undefined;
      if (prevMode !== "headless" || prevProfile !== rec.recommendedProfile) {
        changed = true;
      }
      rolesMap.set(role, next);
      touchedRoles = true;
      changes.push({
        target: rec.target,
        action: "update",
        before: rec.currentBinding,
        after: { mode: "headless", profile: rec.recommendedProfile },
      });
    }
  }

  if (touchedRoles) config.set("roles", rolesMap);
  if (touchedHubRoles) config.set("hub_roles", hubRolesMap);

  return { changes, changed };
}
