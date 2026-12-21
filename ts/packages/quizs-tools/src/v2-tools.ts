import type { ToolDefinition } from '@themis/quizs-contracts';
import { JSON_SCHEMA_DIALECT } from '@themis/contracts/quizs/schema';
import type { V2LaunchManifest } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_ROSTER_WORKERS, type V2ToolName } from '@themis/contracts/quizs/v2-tools';

const SHA256_SCHEMA = { type: 'string', pattern: '^sha256:[0-9a-f]{64}$' };
const NULLABLE_SHA256_SCHEMA = { type: ['string', 'null'], pattern: '^sha256:[0-9a-f]{64}$' };

const V2_TOOL_DEFS: readonly ToolDefinition[] = [
  {
    name: 'fs_read',
    effect: 'read',
    description: 'Read a UTF-8 file under an authorized logical root (src/, inputs/, deps/, build/, tmp/, draft/) with line/cursor pagination.',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 1024 },
        offset_line: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        limit_lines: { type: 'integer', minimum: 1, maximum: 1000 },
        cursor: { type: ['string', 'null'], maxLength: 2048 },
      },
    },
  },
  {
    name: 'fs_list',
    effect: 'read',
    description: 'List files and directories under an authorized logical root with bounded depth, glob, and cursor.',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
      required: ['dir'],
      properties: {
        dir: { type: 'string', minLength: 1, maxLength: 1024 },
        glob: { type: 'string', maxLength: 256 },
        max_depth: { type: 'integer', minimum: 0, maximum: 8 },
        limit: { type: 'integer', minimum: 1, maximum: 1000 },
        cursor: { type: ['string', 'null'], maxLength: 2048 },
      },
    },
  },
  {
    name: 'fs_search',
    effect: 'read',
    description:
      'Search UTF-8 text files under an authorized logical root (src/, inputs/, deps/, build/, tmp/, draft/) using regex or literal matching with optional glob filter and bounded context lines.',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
      required: ['pattern'],
      properties: {
        pattern: { type: 'string', minLength: 1, maxLength: 4096 },
        path: { type: 'string', minLength: 1, maxLength: 1024 },
        glob: { type: 'string', minLength: 1, maxLength: 256 },
        literal: { type: 'boolean' },
        ignore_case: { type: 'boolean' },
        context: { type: 'integer', minimum: 0, maximum: 20 },
        limit: { type: 'integer', minimum: 1, maximum: 1000 },
      },
    },
  },
  {
    name: 'fs_write',
    effect: 'write',
    description:
      'Create, replace, or delete a regular file under an authorized writable logical root with SHA-256 and generation CAS. Rules: mode=CREATE_ONLY requires expected_sha256=null and string content; mode=REPLACE requires expected_sha256="sha256:<64hex>" and string content; mode=DELETE requires expected_sha256="sha256:<64hex>" and content=null; expected_generation is the attempt-wide generation integer (0 initially, then new_generation/actual_generation returned by prior writes).',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
      required: ['path', 'content', 'mode', 'expected_sha256', 'expected_generation'],
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 1024 },
        content: { type: ['string', 'null'], maxLength: 1048576 },
        mode: { enum: ['CREATE_ONLY', 'REPLACE', 'DELETE'] },
        expected_sha256: NULLABLE_SHA256_SCHEMA,
        expected_generation: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      },
    },
  },
  {
    name: 'fs_patch',
    effect: 'write',
    description: 'Apply 1..32 non-overlapping exact byte search/replace patches to an existing regular file with SHA-256 and generation CAS.',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
      required: ['path', 'expected_sha256', 'expected_generation', 'patches'],
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 1024 },
        expected_sha256: SHA256_SCHEMA,
        expected_generation: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        patches: {
          type: 'array',
          minItems: 1,
          maxItems: 32,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['search_block', 'replace_block'],
            properties: {
              search_block: { type: 'string', minLength: 1 },
              replace_block: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'bash_exec',
    effect: 'write',
    description: 'Execute a pre-registered runner_profile command inside the isolated execution domain (argv or script, never raw shell).',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
      required: ['runner_profile'],
      properties: {
        runner_profile: { type: 'string', minLength: 1, maxLength: 64 },
        argv: { type: 'array', minItems: 1, maxItems: 128, items: { type: 'string' } },
        script: { type: 'string', maxLength: 65536 },
        cwd: { type: 'string', maxLength: 1024 },
        timeout_ms: { type: 'integer', minimum: 1, maximum: 600000 },
      },
    },
  },
  {
    name: 'state_record',
    effect: 'write',
    description: 'Persist a structured progress checkpoint (did, result, next, uncertainties) into the kernel control store.',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
      required: ['did', 'result', 'next', 'uncertainties'],
      properties: {
        did: { type: 'string', minLength: 1, maxLength: 4096 },
        result: { type: 'string', minLength: 1, maxLength: 4096 },
        next: { type: 'string', minLength: 1, maxLength: 4096 },
        uncertainties: { type: 'string', maxLength: 4096 },
      },
    },
  },
  {
    name: 'mail_send',
    effect: 'write',
    description: 'Send a role message or terminal turn delivery (disposition DELIVERED|BLOCKED|QUESTION|HANDOFF) adjudicated by the TT Broker.',
    schema: {
      $schema: JSON_SCHEMA_DIALECT,
      type: 'object',
      additionalProperties: false,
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
      properties: {
        to: { enum: [...V2_ROSTER_WORKERS] },
        in_reply_to: { type: ['string', 'null'] },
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
        candidate_manifest_sha256: NULLABLE_SHA256_SCHEMA,
        commit_oid: { type: ['string', 'null'], pattern: '^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$' },
      },
    },
  },
];

export function allV2ToolDefinitions(): ToolDefinition[] {
  return structuredClone([...V2_TOOL_DEFS]);
}

export function v2ToolDefinitionsForManifest(manifest: V2LaunchManifest): ToolDefinition[] {
  const allowed = new Set<V2ToolName>(manifest.role_tools);
  return structuredClone(V2_TOOL_DEFS.filter((def) => allowed.has(def.name as V2ToolName)));
}
