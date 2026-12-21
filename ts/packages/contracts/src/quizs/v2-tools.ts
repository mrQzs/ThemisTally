import { createSchemaValidator, JSON_SCHEMA_DIALECT } from './schema.ts';

export const V2_TOOLS = [
  'fs_read',
  'fs_list',
  'fs_search',
  'fs_write',
  'fs_patch',
  'bash_exec',
  'state_record',
  'mail_send',
] as const;

export type V2ToolName = (typeof V2_TOOLS)[number];

export const V2_ROSTER_WORKERS = [
  'womovie-c8',
  'planner-opus',
  'contract-glm',
  'gate-sonnet',
  'audit-sonnet',
  'exec-step',
  'jev-judge',
] as const;

export type V2WorkerName = (typeof V2_ROSTER_WORKERS)[number];

export type V2MailKind =
  | 'DELIVERY'
  | 'REWORK_DONE'
  | 'QUESTION'
  | 'BLOCKED'
  | 'HANDOFF'
  | 'PROGRESS'
  | 'STARTED'
  | 'APPROVAL'
  | 'REWORK'
  | 'WAITING'
  | 'STOP_REQUEST';

export type V2Disposition = 'DELIVERED' | 'BLOCKED' | 'QUESTION' | 'HANDOFF';

export interface FsReadArgs {
  path: string;
  offset_line?: number;
  limit_lines?: number;
  cursor?: string | null;
}

export interface FsListArgs {
  dir: string;
  glob?: string;
  max_depth?: number;
  limit?: number;
  cursor?: string | null;
}

export interface FsSearchArgs {
  pattern: string;
  path?: string;
  glob?: string;
  literal?: boolean;
  ignore_case?: boolean;
  context?: number;
  limit?: number;
}

export interface FsWriteArgs {
  path: string;
  content: string | null;
  mode: 'CREATE_ONLY' | 'REPLACE' | 'DELETE';
  expected_sha256: string | null;
  expected_generation: number;
}

export interface PatchBlock {
  search_block: string;
  replace_block: string;
}

export interface FsPatchArgs {
  path: string;
  expected_sha256: string;
  expected_generation: number;
  patches: PatchBlock[];
}

export interface BashExecArgs {
  runner_profile: string;
  argv?: string[];
  script?: string;
  cwd?: string;
  timeout_ms?: number;
}

export interface StateRecordArgs {
  did: string;
  result: string;
  next: string;
  uncertainties: string;
}

export interface MailSendArgs {
  to: V2WorkerName;
  in_reply_to: string | null;
  kind: V2MailKind;
  disposition: V2Disposition | null;
  summary: string;
  verification: string;
  deviation: string;
  decision_needed: string;
  evidence_ids: string[];
  candidate_manifest_sha256: string | null;
  commit_oid: string | null;
}

export type V2ToolCallInput =
  | { tool: 'fs_read'; arguments: FsReadArgs }
  | { tool: 'fs_list'; arguments: FsListArgs }
  | { tool: 'fs_search'; arguments: FsSearchArgs }
  | { tool: 'fs_write'; arguments: FsWriteArgs }
  | { tool: 'fs_patch'; arguments: FsPatchArgs }
  | { tool: 'bash_exec'; arguments: BashExecArgs }
  | { tool: 'state_record'; arguments: StateRecordArgs }
  | { tool: 'mail_send'; arguments: MailSendArgs };

export type V2ToolResultCode =
  | 'OK'
  | 'POLICY_DENIED'
  | 'CAS_CONFLICT'
  | 'STALE_CONTENT'
  | 'STALE_CURSOR'
  | 'PATCH_NO_MATCH'
  | 'PATCH_AMBIGUOUS'
  | 'PATCH_OVERLAP'
  | 'VALIDATION_REJECTED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'BUDGET_EXCEEDED'
  | 'SANDBOX_UNAVAILABLE'
  | 'RESULT_UNKNOWN'
  | 'TOOL_ERROR';

export interface V2ToolResultEnvelope<T = Record<string, unknown>> {
  schema_version: '2.0';
  call_id: string;
  ok: boolean;
  code: V2ToolResultCode;
  retryable: boolean;
  data: T | null;
  error: {
    message: string;
    details?: Record<string, unknown>;
  } | null;
  artifact_ids: string[];
  audit_event_seq: number;
}

export const V2_TOOLS_SCHEMA = {
  $schema: JSON_SCHEMA_DIALECT,
  $id: 'urn:themis:quizs:tool-input:2.0',
  title: 'Themis quizs v2 八工具输入',
  type: 'object',
  properties: {
    tool: { enum: [...V2_TOOLS] },
    arguments: {
      oneOf: [
        { $ref: '#/$defs/fs_read' },
        { $ref: '#/$defs/fs_list' },
        { $ref: '#/$defs/fs_search' },
        { $ref: '#/$defs/fs_write' },
        { $ref: '#/$defs/fs_patch' },
        { $ref: '#/$defs/bash_exec' },
        { $ref: '#/$defs/state_record' },
        { $ref: '#/$defs/mail_send' },
      ],
    },
  },
  required: ['tool', 'arguments'],
  additionalProperties: false,
  allOf: V2_TOOLS.map((name) => ({
    if: { properties: { tool: { const: name } }, required: ['tool'] },
    then: { properties: { arguments: { $ref: `#/$defs/${name}` } } },
  })),
  $defs: {
    safeNonnegativeInteger: { type: 'integer', minimum: 0, maximum: 9007199254740991 },
    sha256: { type: 'string', pattern: '^sha256:[0-9a-f]{64}$' },
    nullableSha256: { anyOf: [{ $ref: '#/$defs/sha256' }, { type: 'null' }] },
    logicalPath: { type: 'string', minLength: 1, maxLength: 1024 },
    nullableId: { type: ['string', 'null'] },
    gitOid: { type: 'string', pattern: '^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$' },
    fs_read: {
      type: 'object',
      properties: {
        path: { $ref: '#/$defs/logicalPath' },
        offset_line: { type: 'integer', minimum: 1, maximum: 9007199254740991, default: 1 },
        limit_lines: { type: 'integer', minimum: 1, maximum: 1000, default: 1000 },
        cursor: { type: ['string', 'null'], maxLength: 2048, default: null },
      },
      required: ['path'],
      additionalProperties: false,
      allOf: [
        {
          if: { required: ['cursor'], properties: { cursor: { type: 'string' } } },
          then: { not: { properties: { offset_line: {} }, required: ['offset_line'] } },
        },
      ],
    },
    fs_list: {
      type: 'object',
      properties: {
        dir: { $ref: '#/$defs/logicalPath' },
        glob: { type: 'string', maxLength: 256, default: '**' },
        max_depth: { type: 'integer', minimum: 0, maximum: 8, default: 3 },
        limit: { type: 'integer', minimum: 1, maximum: 1000, default: 200 },
        cursor: { type: ['string', 'null'], default: null },
      },
      required: ['dir'],
      additionalProperties: false,
    },
    fs_search: {
      type: 'object',
      properties: {
        pattern: { type: 'string', minLength: 1, maxLength: 4096 },
        path: { $ref: '#/$defs/logicalPath', default: 'src/' },
        glob: { type: 'string', minLength: 1, maxLength: 256 },
        literal: { type: 'boolean', default: false },
        ignore_case: { type: 'boolean', default: false },
        context: { type: 'integer', minimum: 0, maximum: 20, default: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 1000, default: 100 },
      },
      required: ['pattern'],
      additionalProperties: false,
    },
    fs_write: {
      type: 'object',
      properties: {
        path: { $ref: '#/$defs/logicalPath' },
        content: { type: ['string', 'null'] },
        mode: { enum: ['CREATE_ONLY', 'REPLACE', 'DELETE'] },
        expected_sha256: { $ref: '#/$defs/nullableSha256' },
        expected_generation: { $ref: '#/$defs/safeNonnegativeInteger' },
      },
      required: ['path', 'content', 'mode', 'expected_sha256', 'expected_generation'],
      additionalProperties: false,
      allOf: [
        {
          if: { properties: { mode: { const: 'CREATE_ONLY' } }, required: ['mode'] },
          then: { properties: { expected_sha256: { type: 'null' } } },
          else: { properties: { expected_sha256: { $ref: '#/$defs/sha256' } } },
        },
        {
          if: { properties: { mode: { const: 'DELETE' } }, required: ['mode'] },
          then: { properties: { content: { type: 'null' } } },
          else: { properties: { content: { type: 'string' } } },
        },
      ],
    },
    patchBlock: {
      type: 'object',
      properties: {
        search_block: { type: 'string', minLength: 1 },
        replace_block: { type: 'string' },
      },
      required: ['search_block', 'replace_block'],
      additionalProperties: false,
    },
    fs_patch: {
      type: 'object',
      properties: {
        path: { $ref: '#/$defs/logicalPath' },
        expected_sha256: { $ref: '#/$defs/sha256' },
        expected_generation: { $ref: '#/$defs/safeNonnegativeInteger' },
        patches: { type: 'array', minItems: 1, maxItems: 32, items: { $ref: '#/$defs/patchBlock' } },
      },
      required: ['path', 'expected_sha256', 'expected_generation', 'patches'],
      additionalProperties: false,
    },
    bash_exec: {
      type: 'object',
      properties: {
        runner_profile: { type: 'string', minLength: 1, maxLength: 64 },
        argv: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'string' } },
        script: { type: 'string' },
        cwd: { type: 'string', default: 'build/' },
        timeout_ms: { type: 'integer', minimum: 1, maximum: 600000, default: 120000 },
      },
      required: ['runner_profile'],
      additionalProperties: false,
      oneOf: [
        { properties: { argv: {} }, required: ['argv'], not: { properties: { script: {} }, required: ['script'] } },
        { properties: { script: {} }, required: ['script'], not: { properties: { argv: {} }, required: ['argv'] } },
      ],
    },
    state_record: {
      type: 'object',
      properties: {
        did: { type: 'string', minLength: 1, maxLength: 4096 },
        result: { type: 'string', minLength: 1, maxLength: 4096 },
        next: { type: 'string', minLength: 1, maxLength: 4096 },
        uncertainties: { type: 'string', maxLength: 4096 },
      },
      required: ['did', 'result', 'next', 'uncertainties'],
      additionalProperties: false,
    },
    mail_send: {
      type: 'object',
      properties: {
        to: { enum: [...V2_ROSTER_WORKERS] },
        in_reply_to: { $ref: '#/$defs/nullableId' },
        kind: {
          enum: [
            'DELIVERY',
            'REWORK_DONE',
            'QUESTION',
            'BLOCKED',
            'HANDOFF',
            'PROGRESS',
            'STARTED',
            'APPROVAL',
            'REWORK',
            'WAITING',
            'STOP_REQUEST',
          ],
        },
        disposition: { enum: ['DELIVERED', 'BLOCKED', 'QUESTION', 'HANDOFF', null] },
        summary: { type: 'string', minLength: 1, maxLength: 2000 },
        verification: { type: 'string', maxLength: 8192 },
        deviation: { type: 'string', maxLength: 8192 },
        decision_needed: { type: 'string', maxLength: 8192 },
        evidence_ids: { type: 'array', maxItems: 64, items: { type: 'string', minLength: 1, maxLength: 128 } },
        candidate_manifest_sha256: { $ref: '#/$defs/nullableSha256' },
        commit_oid: { anyOf: [{ $ref: '#/$defs/gitOid' }, { type: 'null' }] },
      },
      required: [
        'to',
        'in_reply_to',
        'kind',
        'disposition',
        'summary',
        'verification',
        'deviation',
        'decision_needed',
        'evidence_ids',
        'candidate_manifest_sha256',
        'commit_oid',
      ],
      additionalProperties: false,
      oneOf: [
        { properties: { kind: { const: 'QUESTION' }, disposition: { const: 'QUESTION' } } },
        { properties: { kind: { const: 'BLOCKED' }, disposition: { const: 'BLOCKED' } } },
        { properties: { kind: { const: 'HANDOFF' }, disposition: { const: 'HANDOFF' } } },
        { properties: { kind: { enum: ['DELIVERY', 'REWORK_DONE', 'APPROVAL'] }, disposition: { enum: ['DELIVERED', null] } } },
        {
          properties: {
            kind: { enum: ['PROGRESS', 'STARTED', 'REWORK', 'WAITING', 'STOP_REQUEST'] },
            disposition: { type: 'null' },
          },
        },
      ],
    },
  },
} as const;

const ajv = createSchemaValidator();
const compiledToolInput = ajv.compile<V2ToolCallInput>(V2_TOOLS_SCHEMA);

export const V2_MAX_TEXT_PAYLOAD_BYTES = 1048576; // 1 MiB
export const V2_BASH_ARGV_ITEM_MAX_BYTES = 8192;
export const V2_BASH_ARGV_TOTAL_MAX_BYTES = 65536;
export const V2_BASH_SCRIPT_MAX_BYTES = 65536;
export const V2_FS_SEARCH_PATTERN_MAX_BYTES = 4096;
export const V2_FS_SEARCH_GLOB_MAX_BYTES = 256;

export interface V2ToolValidationResult {
  readonly ok: boolean;
  readonly value?: V2ToolCallInput;
  readonly error?: string;
}

export function applyV2ToolDefaults(tool: V2ToolName, rawArgs: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...rawArgs };
  if (tool === 'fs_read') {
    if (copy['cursor'] === undefined) copy['cursor'] = null;
    // §10.2: Never inject offset_line=1 when cursor is non-null.
    if (copy['cursor'] === null && copy['offset_line'] === undefined) copy['offset_line'] = 1;
    if (copy['limit_lines'] === undefined) copy['limit_lines'] = 1000;
  } else if (tool === 'fs_list') {
    if (copy['glob'] === undefined) copy['glob'] = '**';
    if (copy['max_depth'] === undefined) copy['max_depth'] = 3;
    if (copy['limit'] === undefined) copy['limit'] = 200;
    if (copy['cursor'] === undefined) copy['cursor'] = null;
  } else if (tool === 'fs_search') {
    if (copy['path'] === undefined) copy['path'] = 'src/';
    if (copy['literal'] === undefined) copy['literal'] = false;
    if (copy['ignore_case'] === undefined) copy['ignore_case'] = false;
    if (copy['context'] === undefined) copy['context'] = 0;
    if (copy['limit'] === undefined) copy['limit'] = 100;
  } else if (tool === 'fs_write') {
    if (copy['mode'] === 'CREATE_ONLY' && copy['expected_sha256'] === undefined) copy['expected_sha256'] = null;
    if (copy['mode'] === 'DELETE' && copy['content'] === undefined) copy['content'] = null;
  } else if (tool === 'mail_send') {
    if (copy['in_reply_to'] === undefined) copy['in_reply_to'] = null;
    if (copy['disposition'] === undefined) copy['disposition'] = null;
    if (copy['candidate_manifest_sha256'] === undefined) copy['candidate_manifest_sha256'] = null;
    if (copy['commit_oid'] === undefined) copy['commit_oid'] = null;
  } else if (tool === 'bash_exec') {
    if (copy['cwd'] === undefined) copy['cwd'] = 'build/';
    if (copy['timeout_ms'] === undefined) copy['timeout_ms'] = 120000;
  }
  return copy;
}

export function validateV2ToolInput(raw: unknown): V2ToolValidationResult {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Tool input must be a JSON object' };
  }
  const obj = raw as Record<string, unknown>;
  const tool = obj['tool'];
  const rawArgs = obj['arguments'];
  if (typeof tool !== 'string' || !V2_TOOLS.includes(tool as V2ToolName)) {
    return { ok: false, error: 'Unknown v2 tool name' };
  }
  if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return { ok: false, error: 'Tool arguments must be a JSON object' };
  }
  const normalized = {
    tool: tool as V2ToolName,
    arguments: applyV2ToolDefaults(tool as V2ToolName, rawArgs as Record<string, unknown>),
  };
  if (!compiledToolInput(normalized)) {
    const first = compiledToolInput.errors?.[0];
    const params = first?.params && typeof first.params === 'object' ? ` (${JSON.stringify(first.params)})` : '';
    let gotHint = '';
    if (first?.instancePath) {
      let cur: unknown = normalized;
      for (const seg of first.instancePath.split('/').slice(1)) {
        if (cur !== null && typeof cur === 'object') cur = (cur as Record<string, unknown>)[seg];
        else { cur = undefined; break; }
      }
      if (cur === 'null') gotHint = ' [received string "null"; omit this field or use JSON literal null without quotes]';
      else if (cur !== undefined) gotHint = ` [received ${cur === null ? 'null' : typeof cur}]`;
    }
    const fsWriteHint =
      tool === 'fs_write'
        ? ' [fs_write rules: CREATE_ONLY requires omitting expected_sha256 (or JSON null) and string content; REPLACE requires expected_sha256="sha256:<64hex>" and string content; DELETE requires expected_sha256="sha256:<64hex>" and omitting content (or JSON null)]'
        : '';
    return {
      ok: false,
      error: first
        ? `${first.instancePath || '/'} ${first.message ?? 'schema mismatch'}${params}${gotHint}${fsWriteHint}`.trim()
        : `Schema validation failed${fsWriteHint}`,
    };
  }
  const typed = normalized as unknown as V2ToolCallInput;
  const byteError = checkV2ToolByteBounds(typed);
  if (byteError !== null) {
    return { ok: false, error: byteError };
  }
  return { ok: true, value: typed };
}

function checkV2ToolByteBounds(call: V2ToolCallInput): string | null {
  switch (call.tool) {
    case 'fs_search': {
      if (Buffer.byteLength(call.arguments.pattern, 'utf8') > V2_FS_SEARCH_PATTERN_MAX_BYTES) {
        return 'fs_search pattern exceeds 4096 UTF-8 byte limit';
      }
      if (call.arguments.glob !== undefined && Buffer.byteLength(call.arguments.glob, 'utf8') > V2_FS_SEARCH_GLOB_MAX_BYTES) {
        return 'fs_search glob exceeds 256 UTF-8 byte limit';
      }
      return null;
    }
    case 'fs_write': {
      if (typeof call.arguments.content === 'string' && Buffer.byteLength(call.arguments.content, 'utf8') > V2_MAX_TEXT_PAYLOAD_BYTES) {
        return 'fs_write content exceeds 1 MiB UTF-8 byte limit';
      }
      return null;
    }
    case 'fs_patch': {
      let total = Buffer.byteLength(call.arguments.path, 'utf8');
      for (const block of call.arguments.patches) {
        total += Buffer.byteLength(block.search_block, 'utf8') + Buffer.byteLength(block.replace_block, 'utf8');
      }
      if (total > V2_MAX_TEXT_PAYLOAD_BYTES) {
        return 'fs_patch total text exceeds 1 MiB UTF-8 byte limit';
      }
      return null;
    }
    case 'bash_exec': {
      if (call.arguments.argv !== undefined) {
        let total = 0;
        for (const item of call.arguments.argv) {
          const itemBytes = Buffer.byteLength(item, 'utf8');
          if (itemBytes > V2_BASH_ARGV_ITEM_MAX_BYTES) {
            return 'bash_exec argv item exceeds 8192 UTF-8 bytes';
          }
          total += itemBytes;
        }
        if (total > V2_BASH_ARGV_TOTAL_MAX_BYTES) {
          return 'bash_exec total argv exceeds 65536 UTF-8 bytes';
        }
      }
      if (call.arguments.script !== undefined && Buffer.byteLength(call.arguments.script, 'utf8') > V2_BASH_SCRIPT_MAX_BYTES) {
        return 'bash_exec script exceeds 65536 UTF-8 bytes';
      }
      return null;
    }
    default:
      return null;
  }
}
