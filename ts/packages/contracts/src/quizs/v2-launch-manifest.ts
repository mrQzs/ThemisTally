import { createSchemaValidator, JSON_SCHEMA_DIALECT } from './schema.ts';
import { V2_ROSTER_WORKERS, V2_TOOLS, type V2ToolName, type V2WorkerName } from './v2-tools.ts';

export const V2_ROLES = [
  'dispatcher',
  'planner',
  'contractor',
  'gate-pre',
  'gate-post',
  'auditor',
  'executor',
  'jev',
] as const;

export type V2Role = (typeof V2_ROLES)[number];

export const V2_PHASES = [
  'PLAN',
  'CONTRACT',
  'GATE_PRE',
  'JEV_CONTRACT',
  'AUDIT_PRE',
  'EXECUTE',
  'GATE_POST',
  'VERIFY',
  'JEV_EXEC',
  'AUDIT_POST',
] as const;

export type V2Phase = (typeof V2_PHASES)[number];

export type V2LogicalRoot = 'src' | 'inputs' | 'deps' | 'build' | 'tmp' | 'draft';
export type V2BackendProfile = 'TOOLS_ONLY' | 'STRICT_CONTAINER' | 'STRICT_VM' | 'LEGACY_UNVERIFIED';
export type V2ThinkingLevel = 'off' | 'low' | 'medium' | 'high' | 'max';

export interface V2WriteRule {
  root: 'src' | 'build' | 'tmp' | 'draft';
  pattern: string;
  actions: ('create' | 'modify' | 'delete')[];
}

export interface V2RunnerProfileSpec {
  id: string;
  kind: 'pytest' | 'python' | 'bun' | 'node' | 'git-ro' | 'npm-view' | 'powershell-clean' | 'posix-sh';
  executable?: string | null;
  allow_script: boolean;
  allowed_subcommands?: string[];
  env_allowlist?: Record<string, string>;
  max_timeout_ms: number;
  command_profile?: Record<string, unknown>;
  output_limits?: Record<string, unknown>;
  job_limits?: Record<string, unknown>;
}

export interface V2LaunchLimits {
  timeout_ms: number;
  command_timeout_ms: number;
  memory_limit_bytes: number;
  pids_limit: number;
  max_tool_calls: number;
  max_inference_calls: number;
  log_limit_bytes: number;
  total_log_limit_bytes: number;
  context_budget_tokens: number;
  output_budget_tokens: number;
  max_denials?: number;
}

export const ROLE_DEFAULT_LIMITS: Readonly<Record<V2Role, { max_tool_calls: number; max_inference_calls: number }>> = {
  executor: { max_tool_calls: 350, max_inference_calls: 350 },
  planner: { max_tool_calls: 300, max_inference_calls: 300 },
  'gate-pre': { max_tool_calls: 250, max_inference_calls: 250 },
  'gate-post': { max_tool_calls: 250, max_inference_calls: 250 },
  auditor: { max_tool_calls: 200, max_inference_calls: 200 },
  contractor: { max_tool_calls: 150, max_inference_calls: 150 },
  dispatcher: { max_tool_calls: 50, max_inference_calls: 50 },
  jev: { max_tool_calls: 50, max_inference_calls: 50 },
};

export interface V2LaunchManifest {
  schema_version: '2.0';
  launch_id: string;
  project_id: string;
  task_id: string;
  attempt_id: string;
  worker_name: V2WorkerName;
  role: V2Role;
  attempt_purpose: 'STAGE' | 'COORDINATE';
  session_id: string;
  phase: V2Phase;
  stage_revision: number;
  state_version: number;
  kernel_epoch: string;
  fence: number;
  config_revision: number;
  policy_sha256: string;
  prompt_artifact_id: string;
  context_artifact_ids: string[];
  source_manifest_sha256: string;
  role_tools: V2ToolName[];
  read_roots: V2LogicalRoot[];
  write_rules: V2WriteRule[];
  deny_rules: string[];
  backend_profile: V2BackendProfile;
  provider_ref: string;
  model_id: string;
  requested_thinking_level: V2ThinkingLevel;
  degradation_policy: 'reject' | 'allow_explicit';
  limits: V2LaunchLimits;
  inbox_msg_ids: string[];
  carry_source: string | null;
  runner_profiles?: Record<string, V2RunnerProfileSpec>;
}

export interface V2ProviderBundle {
  mode: 'live' | 'fake' | 'loopback-sse' | 'subscription';
  provider_state_dir: string;
  live_plan?: Record<string, unknown>;
  provider_profile?: Record<string, unknown>;
  qualification?: Record<string, unknown>;
  fake_fixture?: Record<string, unknown>;
  loopback_endpoint?: string;
  test_mode?: boolean;
  account_id?: string | undefined;
  subscription_mode?: boolean | undefined;
}

export interface V2LaunchEnvelope {
  api_version: '2.0';
  pipe_path: string;
  ticket: string;
  attempt_id: string;
  worker_id: string;
  role: V2Role;
  kernel_epoch: string;
  fence: number;
  launch_manifest_sha256: string;
  manifest: V2LaunchManifest;
  provider_bundle: V2ProviderBundle;
}

export const V2_IPC_FRAME_MAX_BYTES = 1048576; // 1 MiB
export const V2_TICKET_TTL_MS = 30_000;
export const V2_LEASE_TTL_MS = 30_000;
export const V2_HEARTBEAT_INTERVAL_MS = 5_000;

export const V2_NORMALIZED_EXIT_CODES = {
  TURN_FINALIZED: 0,
  AUTH_OR_TOKEN_INVALID: 10,
  SANDBOX_VIOLATION_ABORT: 11,
  EXIT_TRAP_EXHAUSTED: 12,
  STATE_MACHINE_REJECTED: 13,
  UPSTREAM_EXHAUSTED: 14,
  TIMEOUT_OR_RESOURCE_LIMIT: 15,
  CANCELLED: 16,
  PERSISTENCE_FAILURE: 17,
  CONFIG_OR_CAPABILITY_UNSUPPORTED: 18,
  INTERNAL_OR_UNKNOWN: 19,
} as const;

export type V2NormalizedExitCode = (typeof V2_NORMALIZED_EXIT_CODES)[keyof typeof V2_NORMALIZED_EXIT_CODES];

const ID_SCHEMA = { type: 'string', minLength: 1, maxLength: 128 } as const;
const POS_INT_SCHEMA = { type: 'integer', minimum: 1, maximum: 9007199254740991 } as const;
const NONNEG_INT_SCHEMA = { type: 'integer', minimum: 0, maximum: 9007199254740991 } as const;
const SHA256_SCHEMA = { type: 'string', pattern: '^sha256:[0-9a-f]{64}$' } as const;

export const V2_LAUNCH_MANIFEST_SCHEMA = {
  $schema: JSON_SCHEMA_DIALECT,
  $id: 'urn:themis:quizs:launch-manifest:2.0:manifest',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema_version',
    'launch_id',
    'project_id',
    'task_id',
    'attempt_id',
    'worker_name',
    'role',
    'attempt_purpose',
    'session_id',
    'phase',
    'stage_revision',
    'state_version',
    'kernel_epoch',
    'fence',
    'config_revision',
    'policy_sha256',
    'prompt_artifact_id',
    'context_artifact_ids',
    'source_manifest_sha256',
    'role_tools',
    'read_roots',
    'write_rules',
    'deny_rules',
    'backend_profile',
    'provider_ref',
    'model_id',
    'requested_thinking_level',
    'degradation_policy',
    'limits',
    'inbox_msg_ids',
    'carry_source',
  ],
  properties: {
    schema_version: { const: '2.0' },
    launch_id: ID_SCHEMA,
    project_id: ID_SCHEMA,
    task_id: ID_SCHEMA,
    attempt_id: ID_SCHEMA,
    worker_name: { enum: [...V2_ROSTER_WORKERS] },
    role: { enum: [...V2_ROLES] },
    attempt_purpose: { enum: ['STAGE', 'COORDINATE'] },
    session_id: ID_SCHEMA,
    phase: { enum: [...V2_PHASES] },
    stage_revision: POS_INT_SCHEMA,
    state_version: POS_INT_SCHEMA,
    kernel_epoch: ID_SCHEMA,
    fence: POS_INT_SCHEMA,
    config_revision: POS_INT_SCHEMA,
    policy_sha256: SHA256_SCHEMA,
    prompt_artifact_id: ID_SCHEMA,
    context_artifact_ids: { type: 'array', maxItems: 256, items: ID_SCHEMA },
    source_manifest_sha256: SHA256_SCHEMA,
    role_tools: { type: 'array', maxItems: V2_TOOLS.length, uniqueItems: true, items: { enum: [...V2_TOOLS] } },
    read_roots: { type: 'array', maxItems: 16, items: { enum: ['src', 'inputs', 'deps', 'build', 'tmp', 'draft'] } },
    write_rules: {
      type: 'array',
      maxItems: 256,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['root', 'pattern', 'actions'],
        properties: {
          root: { enum: ['src', 'build', 'tmp', 'draft'] },
          pattern: { type: 'string', minLength: 1, maxLength: 512 },
          actions: { type: 'array', minItems: 1, maxItems: 3, items: { enum: ['create', 'modify', 'delete'] } },
        },
      },
    },
    deny_rules: { type: 'array', maxItems: 512, items: { type: 'string', minLength: 1, maxLength: 512 } },
    backend_profile: { enum: ['TOOLS_ONLY', 'STRICT_CONTAINER', 'STRICT_VM', 'LEGACY_UNVERIFIED'] },
    provider_ref: { type: 'string', minLength: 1, maxLength: 128 },
    model_id: { type: 'string', minLength: 1, maxLength: 256 },
    requested_thinking_level: { enum: ['off', 'low', 'medium', 'high', 'max'] },
    degradation_policy: { enum: ['reject', 'allow_explicit'] },
    limits: {
      type: 'object',
      additionalProperties: false,
      required: [
        'timeout_ms',
        'command_timeout_ms',
        'memory_limit_bytes',
        'pids_limit',
        'max_tool_calls',
        'max_inference_calls',
        'log_limit_bytes',
        'total_log_limit_bytes',
        'context_budget_tokens',
        'output_budget_tokens',
      ],
      properties: {
        timeout_ms: POS_INT_SCHEMA,
        command_timeout_ms: POS_INT_SCHEMA,
        memory_limit_bytes: POS_INT_SCHEMA,
        pids_limit: POS_INT_SCHEMA,
        max_tool_calls: NONNEG_INT_SCHEMA,
        max_inference_calls: POS_INT_SCHEMA,
        log_limit_bytes: POS_INT_SCHEMA,
        total_log_limit_bytes: POS_INT_SCHEMA,
        context_budget_tokens: POS_INT_SCHEMA,
        output_budget_tokens: POS_INT_SCHEMA,
        max_denials: NONNEG_INT_SCHEMA,
      },
    },
    inbox_msg_ids: { type: 'array', maxItems: 128, items: ID_SCHEMA },
    carry_source: { type: ['string', 'null'], maxLength: 256 },
    runner_profiles: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind', 'allow_script', 'max_timeout_ms'],
        properties: {
          id: { type: 'string', minLength: 1, maxLength: 64 },
          kind: { enum: ['pytest', 'python', 'bun', 'node', 'git-ro', 'npm-view', 'powershell-clean', 'posix-sh'] },
          executable: { type: ['string', 'null'], maxLength: 1024 },
          allow_script: { type: 'boolean' },
          allowed_subcommands: { type: 'array', items: { type: 'string' }, maxItems: 64 },
          env_allowlist: { type: 'object', additionalProperties: { type: 'string' } },
          max_timeout_ms: { type: 'integer', minimum: 1000, maximum: 600000 },
          command_profile: { type: 'object' },
          output_limits: { type: 'object' },
          job_limits: { type: 'object' },
        },
      },
    },
  },
} as const;

export const V2_LAUNCH_ENVELOPE_SCHEMA = {
  $schema: JSON_SCHEMA_DIALECT,
  $id: 'urn:themis:quizs:launch-manifest:2.0:envelope',
  type: 'object',
  additionalProperties: false,
  required: [
    'api_version',
    'pipe_path',
    'ticket',
    'attempt_id',
    'worker_id',
    'role',
    'kernel_epoch',
    'fence',
    'launch_manifest_sha256',
    'manifest',
    'provider_bundle',
  ],
  properties: {
    api_version: { const: '2.0' },
    pipe_path: { type: 'string', minLength: 1, maxLength: 512 },
    ticket: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
    attempt_id: ID_SCHEMA,
    worker_id: ID_SCHEMA,
    role: { enum: [...V2_ROLES] },
    kernel_epoch: ID_SCHEMA,
    fence: POS_INT_SCHEMA,
    launch_manifest_sha256: SHA256_SCHEMA,
    manifest: V2_LAUNCH_MANIFEST_SCHEMA,
    provider_bundle: {
      type: 'object',
      additionalProperties: false,
      required: ['mode', 'provider_state_dir'],
      properties: {
        mode: { enum: ['live', 'fake', 'loopback-sse', 'subscription'] },
        provider_state_dir: { type: 'string', minLength: 1, maxLength: 1024 },
        live_plan: { type: 'object' },
        provider_profile: { type: 'object' },
        qualification: { type: 'object' },
        fake_fixture: { type: 'object' },
        loopback_endpoint: { type: 'string', maxLength: 2048 },
        test_mode: { type: 'boolean' },
        account_id: { type: 'string', minLength: 1, maxLength: 128 },
        subscription_mode: { type: 'boolean' },
      },
    },
  },
} as const;

const ajv = createSchemaValidator();
const validateManifestFn = ajv.compile<V2LaunchManifest>(V2_LAUNCH_MANIFEST_SCHEMA);
const validateEnvelopeFn = ajv.compile<V2LaunchEnvelope>(V2_LAUNCH_ENVELOPE_SCHEMA);

export function assertV2LaunchManifest(value: unknown): asserts value is V2LaunchManifest {
  if (!validateManifestFn(value)) {
    const err = validateManifestFn.errors?.[0];
    throw new Error(`Invalid LaunchManifest: ${err ? `${err.instancePath || '/'} ${err.message ?? ''}` : 'schema error'}`);
  }
}

export function assertV2LaunchEnvelope(value: unknown): asserts value is V2LaunchEnvelope {
  if (!validateEnvelopeFn(value)) {
    const err = validateEnvelopeFn.errors?.[0];
    throw new Error(`Invalid LaunchEnvelope: ${err ? `${err.instancePath || '/'} ${err.message ?? ''}` : 'schema error'}`);
  }
}
