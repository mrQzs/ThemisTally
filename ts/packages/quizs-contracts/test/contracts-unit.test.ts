import { describe, expect, test } from 'bun:test';

import { QuizsError, DEFAULT_BUDGETS, SCHEMA_VERSION, stopReason } from '@themis/quizs-contracts';
import {
  LOCAL_PERMISSION_REVISION,
  READONLY_PERMISSION_REVISION,
  WORKTREE_PERMISSION_REVISION,
  localAuthorizationSchema,
} from '@themis/quizs-contracts/authorization';
import { createSchemaValidator } from '@themis/quizs-contracts/schema';
import {
  ROLE_DEFAULT_LIMITS,
  V2_NORMALIZED_EXIT_CODES,
  assertV2LaunchEnvelope,
  assertV2LaunchManifest,
} from '@themis/quizs-contracts/v2-launch-manifest';
import { V2_TOOLS, applyV2ToolDefaults, validateV2ToolInput } from '@themis/quizs-contracts/v2-tools';

const SHA = `sha256:${'a'.repeat(64)}`;

describe('@themis/quizs-contracts unit suite', () => {
  test('QuizsError, stopReason, and DEFAULT_BUDGETS expose expected defaults', () => {
    expect(SCHEMA_VERSION).toBe('quizs.prototype.v3');
    expect(stopReason(0)).toBe('COMPLETED');
    expect(stopReason(2)).toBe('USAGE_ERROR');
    expect(stopReason(3)).toBe('QUOTA_HELD');
    expect(stopReason(4)).toBe('UPSTREAM_ERROR');
    expect(stopReason(5)).toBe('CANCELLED');
    expect(stopReason(6)).toBe('POLICY_DENIED');
    expect(stopReason(7)).toBe('INTERNAL_ERROR');
    expect(DEFAULT_BUDGETS.max_requests).toBeGreaterThan(0);

    const err = new QuizsError('USAGE', 'bad input', 2, { field: 'model' });
    expect(err.errorClass).toBe('USAGE');
    expect(err.exitCode).toBe(2);
    expect(err.details).toEqual({ field: 'model' });
  });

  test('applyV2ToolDefaults and validateV2ToolInput enforce v2 tool schemas and byte bounds', () => {
    // fs_read cursor vs offset_line rule
    expect(applyV2ToolDefaults('fs_read', { path: 'src/a.ts' })).toEqual({
      path: 'src/a.ts',
      cursor: null,
      offset_line: 1,
      limit_lines: 1000,
    });
    expect(applyV2ToolDefaults('fs_read', { path: 'src/a.ts', cursor: 'cur_1' })).toEqual({
      path: 'src/a.ts',
      cursor: 'cur_1',
      limit_lines: 1000,
    });

    expect(validateV2ToolInput({ tool: 'fs_read', arguments: { path: 'src/a.ts' } }).ok).toBe(true);
    expect(
      validateV2ToolInput({ tool: 'fs_read', arguments: { path: 'src/a.ts', cursor: 'c1', offset_line: 2 } }).ok,
    ).toBe(false);

    // fs_write CREATE_ONLY requires expected_sha256: null; DELETE requires content: null
    expect(
      validateV2ToolInput({
        tool: 'fs_write',
        arguments: { path: 'src/new.ts', content: 'hi', mode: 'CREATE_ONLY', expected_sha256: null, expected_generation: 0 },
      }).ok,
    ).toBe(true);
    expect(
      validateV2ToolInput({
        tool: 'fs_write',
        arguments: { path: 'src/new.ts', content: 'hi', mode: 'CREATE_ONLY', expected_sha256: SHA, expected_generation: 0 },
      }).ok,
    ).toBe(false);
    // Omitted nullable fields default cleanly to null for CREATE_ONLY / DELETE / mail_send, while REPLACE still requires expected_sha256
    expect(
      validateV2ToolInput({
        tool: 'fs_write',
        arguments: { path: 'src/new.ts', content: 'hi', mode: 'CREATE_ONLY', expected_generation: 0 },
      }).ok,
    ).toBe(true);
    expect(
      validateV2ToolInput({
        tool: 'fs_write',
        arguments: { path: 'src/new.ts', content: 'hi', mode: 'REPLACE', expected_generation: 1 },
      }).ok,
    ).toBe(false);
    expect(
      validateV2ToolInput({
        tool: 'fs_write',
        arguments: { path: 'src/new.ts', mode: 'DELETE', expected_sha256: SHA, expected_generation: 1 },
      }).ok,
    ).toBe(true);
    expect(
      validateV2ToolInput({
        tool: 'mail_send',
        arguments: {
          to: 'exec-step',
          kind: 'HANDOFF',
          disposition: 'HANDOFF',
          summary: 'handoff without nullable keys',
          verification: 'ok',
          deviation: '无',
          decision_needed: '无',
          evidence_ids: [],
        },
      }).ok,
    ).toBe(true);

    // bash_exec requires argv XOR script
    expect(validateV2ToolInput({ tool: 'bash_exec', arguments: { runner_profile: 'bun', argv: ['test'] } }).ok).toBe(true);
    expect(
      validateV2ToolInput({ tool: 'bash_exec', arguments: { runner_profile: 'bun', argv: ['test'], script: 'echo 1' } }).ok,
    ).toBe(false);

    // mail_send kind/disposition consistency
    expect(
      validateV2ToolInput({
        tool: 'mail_send',
        arguments: {
          to: 'womovie-c8',
          in_reply_to: null,
          kind: 'DELIVERY',
          disposition: 'DELIVERED',
          summary: 'done',
          verification: 'tests passed',
          deviation: '',
          decision_needed: '',
          evidence_ids: [],
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      }).ok,
    ).toBe(true);
    expect(
      validateV2ToolInput({
        tool: 'mail_send',
        arguments: {
          to: 'womovie-c8',
          in_reply_to: null,
          kind: 'PROGRESS',
          disposition: 'DELIVERED',
          summary: 'mismatch',
          verification: '',
          deviation: '',
          decision_needed: '',
          evidence_ids: [],
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      }).ok,
    ).toBe(false);
  });

  test('assertV2LaunchManifest, assertV2LaunchEnvelope, and localAuthorizationSchema validate correctly', () => {
    expect(ROLE_DEFAULT_LIMITS.executor.max_tool_calls).toBeGreaterThan(0);
    expect(V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED).toBe(0);

    const manifest = {
      schema_version: '2.0' as const,
      launch_id: 'launch-1',
      project_id: 'proj-1',
      task_id: 'T001',
      attempt_id: 'att-1',
      worker_name: 'exec-step' as const,
      role: 'executor' as const,
      attempt_purpose: 'STAGE' as const,
      session_id: 'sess-1',
      phase: 'EXECUTE' as const,
      stage_revision: 1,
      state_version: 1,
      kernel_epoch: 'epoch-1',
      fence: 1,
      config_revision: 1,
      policy_sha256: SHA,
      prompt_artifact_id: 'art-prompt',
      context_artifact_ids: [],
      source_manifest_sha256: SHA,
      role_tools: [...V2_TOOLS.slice(0, 4)],
      read_roots: ['src' as const],
      write_rules: [{ root: 'src' as const, pattern: '**', actions: ['modify' as const] }],
      deny_rules: [],
      backend_profile: 'TOOLS_ONLY' as const,
      provider_ref: 'claude-sub',
      model_id: 'claude-sonnet-4-20250514',
      requested_thinking_level: 'high' as const,
      degradation_policy: 'reject' as const,
      limits: {
        timeout_ms: 60_000,
        command_timeout_ms: 30_000,
        memory_limit_bytes: 1_000_000,
        pids_limit: 16,
        max_tool_calls: 32,
        max_inference_calls: 16,
        log_limit_bytes: 65_536,
        total_log_limit_bytes: 262_144,
        context_budget_tokens: 100_000,
        output_budget_tokens: 8_192,
      },
      inbox_msg_ids: [],
      carry_source: null,
    };
    expect(() => assertV2LaunchManifest(manifest)).not.toThrow();
    expect(() => assertV2LaunchManifest({ ...manifest, fence: 0 })).toThrow();

    const envelope = {
      api_version: '2.0' as const,
      pipe_path: '\\\\.\\pipe\\quizs-test',
      ticket: 'A'.repeat(43),
      attempt_id: 'att-1',
      worker_id: 'exec-step',
      role: 'executor' as const,
      kernel_epoch: 'epoch-1',
      fence: 1,
      launch_manifest_sha256: SHA,
      manifest,
      provider_bundle: { mode: 'fake' as const, provider_state_dir: '/tmp/state' },
    };
    expect(() => assertV2LaunchEnvelope(envelope)).not.toThrow();
    expect(() => assertV2LaunchEnvelope({ ...envelope, ticket: 'short' })).toThrow();

    const validateAuth = createSchemaValidator().compile(localAuthorizationSchema);
    expect(
      validateAuth({
        authority: 'local_explicit_inputs',
        task_id: 'T1',
        role_id: 'r1',
        policy_revision: LOCAL_PERMISSION_REVISION,
        granted_tools: ['read', 'write'],
      }),
    ).toBe(true);
    expect(
      validateAuth({
        authority: 'local_explicit_inputs',
        task_id: 'T1',
        role_id: 'r1',
        policy_revision: READONLY_PERMISSION_REVISION,
        granted_tools: ['read', 'grep'],
      }),
    ).toBe(true);
    expect(
      validateAuth({
        authority: 'local_explicit_inputs',
        task_id: 'T1',
        role_id: 'r1',
        policy_revision: WORKTREE_PERMISSION_REVISION,
        granted_tools: ['bash', 'read'],
      }),
    ).toBe(true);
  });
});
