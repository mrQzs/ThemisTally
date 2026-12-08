import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { parseJson } from '@themis/base/jcs';
import { readInheritedPipe } from '@themis/base/native';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { CredentialVault } from '@themis/quizs-auth/credentials';
import { providerPermitScope } from '@themis/quizs-base/permit-scope';
import { ProviderPermitStore, type Permit } from '@themis/quizs-base/permits';
import { QuizsError } from '@themis/quizs-contracts';
import type { FakeFixture, Message, Snapshot, Source, Thinking } from '@themis/quizs-contracts';
import { ProviderFailure, type ProviderAdapter, type ProviderProfile, type ProviderResponse } from '@themis/quizs-contracts/provider';
import {
  assertV2LaunchEnvelope,
  V2_HEARTBEAT_INTERVAL_MS,
  V2_NORMALIZED_EXIT_CODES,
  type V2LaunchEnvelope,
  type V2LaunchManifest,
  type V2NormalizedExitCode,
} from '@themis/contracts/quizs/v2-launch-manifest';
import { validateV2ToolInput, type V2ToolResultEnvelope } from '@themis/contracts/quizs/v2-tools';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { LoopbackSseProvider } from '@themis/quizs-providers/loopback-sse';
import type { LivePlan } from '@themis/quizs-providers/live-plan';
import { LiveProvider } from '@themis/quizs-providers/stepfun-provider';
import { v2ToolDefinitionsForManifest } from '@themis/quizs-tools/v2-tools';
import { EXIT_TRAP_PROMPT, mapErrorToNormalizedExitCode, MAX_EXIT_TRAP_RETRIES } from './exit-trap.ts';
import { BrokerIpcClient, IpcRpcError } from './ipc-client.ts';
import { mapThinking, prepareRequest } from './prepare.ts';

async function querySelfStartId(): Promise<string> {
  if (process.platform === 'win32' && typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
    try {
      const ffi = await import('bun:ffi');
      const T = ffi.FFIType;
      const k32 = ffi.dlopen('kernel32.dll', {
        GetCurrentProcess: { args: [], returns: T.i64 },
        GetProcessTimes: { args: [T.i64, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
      });
      const sym = k32.symbols as unknown as {
        GetCurrentProcess(): bigint;
        GetProcessTimes(h: bigint, c: Uint32Array, e: Uint32Array, kt: Uint32Array, u: Uint32Array): number;
      };
      const c = new Uint32Array(2);
      const e = new Uint32Array(2);
      const kt = new Uint32Array(2);
      const u = new Uint32Array(2);
      if (sym.GetProcessTimes(sym.GetCurrentProcess(), c, e, kt, u)) {
        return ((BigInt(c[1]!) << 32n) | BigInt(c[0]!)).toString();
      }
    } catch {
      // fallback
    }
  }
  return `${process.pid}:${Date.now()}`;
}

async function openProviderFromBundle(
  envelope: V2LaunchEnvelope,
  secrets: SecretGuard,
): Promise<{ provider: ProviderAdapter; closeProvider: () => void }> {
  const bundle = envelope.provider_bundle;
  if (bundle.mode === 'fake') {
    if (!bundle.test_mode || process.env.NODE_ENV === 'production') {
      throw new QuizsError('TEST_ONLY', 'Fake provider requires test_mode outside production', 2);
    }
    const fixture = bundle.fake_fixture as unknown as FakeFixture | undefined;
    if (!fixture) throw new QuizsError('USAGE', 'Missing fake_fixture in provider_bundle', 2);
    return { provider: new FakeProvider(fixture), closeProvider: () => {} };
  }
  if (bundle.mode === 'loopback-sse') {
    if (!bundle.test_mode || process.env.NODE_ENV === 'production') {
      throw new QuizsError('TEST_ONLY', 'Loopback provider requires test_mode outside production', 2);
    }
    if (!bundle.loopback_endpoint) throw new QuizsError('USAGE', 'Missing loopback_endpoint in provider_bundle', 2);
    return {
      provider: new LoopbackSseProvider({ endpoint: bundle.loopback_endpoint, testMode: true }),
      closeProvider: () => {},
    };
  }
  const plan = bundle.live_plan as unknown as LivePlan | undefined;
  const profile = bundle.provider_profile as unknown as ProviderProfile | undefined;
  if (!plan || !profile) {
    throw new QuizsError('USAGE', 'Live provider_bundle requires live_plan and provider_profile', 2);
  }
  const live = await LiveProvider.open({
    plan,
    profile,
    stateDirectory: bundle.provider_state_dir,
    vault: new CredentialVault(),
    guard: secrets,
    mode: 'worker',
    ...(bundle.qualification !== undefined ? { certificate: bundle.qualification } : {}),
  });
  return { provider: live, closeProvider: () => live.close() };
}

function buildSystemPrompt(manifest: V2LaunchManifest, remainingMs: number): string {
  const lines = [
    `You are Themis v2 worker "${manifest.worker_name}" (role=${manifest.role}, phase=${manifest.phase}, task=${manifest.task_id}, attempt=${manifest.attempt_id}).`,
    `Available tools: ${manifest.role_tools.join(', ')}.`,
    `Authorized read_roots: ${manifest.read_roots.join(', ')}.`,
    `Authorized write_rules: ${JSON.stringify(manifest.write_rules)}.`,
    `Limits: max_tool_calls=${manifest.limits.max_tool_calls}, max_inference_calls=${manifest.limits.max_inference_calls}, remaining_ms=${remainingMs}.`,
    `Do NOT read or write control.db, credentials, or provider_state_dir.`,
    `Every turn MUST terminate with a broker-accepted terminal mail_send (disposition DELIVERED|BLOCKED|QUESTION|HANDOFF).`,
  ];
  return lines.join('\n');
}

async function readArtifactFull(
  ipc: BrokerIpcClient,
  attemptId: string,
  artifactId: string,
): Promise<{ content: string; sha256: string }> {
  const chunks: string[] = [];
  let offset = 0;
  let sha256 = '';
  for (;;) {
    const res = await ipc.call<{ content: string; sha256: string; has_more: boolean }>('artifact.read', {
      attempt_id: attemptId,
      artifact_id: artifactId,
      offset,
      length: 32768,
    });
    if (!sha256) sha256 = res.result.sha256;
    const chunk = res.result.content;
    chunks.push(chunk);
    const byteLen = Buffer.byteLength(chunk, 'utf8');
    if (!res.result.has_more || byteLen === 0) break;
    offset += byteLen;
  }
  return { content: chunks.join(''), sha256 };
}

export interface WorkerRunOptions {
  readonly launchFd: string;
  readonly signal?: AbortSignal;
}

export async function runWorkerV2(options: WorkerRunOptions): Promise<V2NormalizedExitCode> {
  const startMono = performance.now();
  const secrets = new SecretGuard();
  let envelope: V2LaunchEnvelope;
  try {
    const rawBuf = await readInheritedPipe(options.launchFd);
    const parsed = parseJson(rawBuf.toString('utf8'));
    assertV2LaunchEnvelope(parsed);
    envelope = parsed;
  } catch (err) {
    process.stderr.write(`worker run failed reading LaunchEnvelope: ${err instanceof Error ? err.message : String(err)}\n`);
    return V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
  }

  const manifest = envelope.manifest;
  const ipc = new BrokerIpcClient(envelope.pipe_path);
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  const leaseState: { error: Error | null } = { error: null };
  let permitStore: ProviderPermitStore | undefined;
  let closeProvider = () => {};
  const controller = new AbortController();
  const onAbort = () => controller.abort('signal');
  options.signal?.addEventListener('abort', onAbort, { once: true });

  const turnDeadlineMono = startMono + manifest.limits.timeout_ms;
  const deadlineTimer = setTimeout(() => controller.abort('deadline'), manifest.limits.timeout_ms);

  try {
    try {
      await ipc.connect();
      const startId = await querySelfStartId();
      await ipc.call('worker.bootstrap', {
        ticket: envelope.ticket,
        pid: process.pid,
        process_start_id: startId,
        launch_manifest_sha256: envelope.launch_manifest_sha256,
      });
    } catch (err) {
      process.stderr.write(`worker.bootstrap rejected: ${err instanceof Error ? err.message : String(err)}\n`);
      const errCode = (err as NodeJS.ErrnoException | null)?.code;
      if (errCode === 'ENOENT' || errCode === 'ECONNREFUSED') {
        return V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
      }
      return mapErrorToNormalizedExitCode(err);
    }

    // Start independent 5s heartbeat loop (§8.5)
    let heartbeatBusy = false;
    heartbeatTimer = setInterval(() => {
      if (heartbeatBusy || controller.signal.aborted) return;
      heartbeatBusy = true;
      void ipc
        .call('worker.heartbeat', {
          attempt_id: manifest.attempt_id,
          kernel_epoch: manifest.kernel_epoch,
          fence: manifest.fence,
        })
        .catch((err) => {
          leaseState.error = err instanceof Error ? err : new Error(String(err));
          controller.abort('lease_lost');
        })
        .finally(() => {
          heartbeatBusy = false;
        });
    }, V2_HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref?.();

    const opened = await openProviderFromBundle(envelope, secrets);
    const provider = opened.provider;
    closeProvider = opened.closeProvider;
    if (envelope.provider_bundle.provider_state_dir && envelope.provider_bundle.live_plan) {
      permitStore = new ProviderPermitStore(envelope.provider_bundle.provider_state_dir);
    }

    const thinkingLevel = (manifest.requested_thinking_level ?? 'high') as Thinking;
    const onUnsupported = manifest.degradation_policy === 'allow_explicit' ? 'cap' : 'reject';
    const thinking = mapThinking(thinkingLevel, provider.profile, onUnsupported);

    // Fetch prompt artifact from Broker (loop while has_more === true)
    const promptArt = await readArtifactFull(ipc, manifest.attempt_id, manifest.prompt_artifact_id);

    const contextBlocks: string[] = [];
    for (const ctxId of manifest.context_artifact_ids) {
      const art = await readArtifactFull(ipc, manifest.attempt_id, ctxId);
      contextBlocks.push(art.content);
    }

    const definitions = v2ToolDefinitionsForManifest(manifest);
    const systemPrompt = buildSystemPrompt(manifest, Math.max(0, Math.floor(turnDeadlineMono - performance.now())));
    const userPromptParts = [
      ...contextBlocks,
      manifest.inbox_msg_ids.length > 0 ? `Inbox message IDs: ${manifest.inbox_msg_ids.join(', ')}` : '',
      promptArt.content,
    ].filter((s) => s.length > 0);

    const sources: Source[] = [
      { source_id: manifest.prompt_artifact_id, kind: 'broker_artifact', path: manifest.prompt_artifact_id, digest: promptArt.sha256, layer: 'L4' },
    ];

    const effectiveModel = provider.profile.test_only ? provider.profile.model : manifest.model_id;
    const snapshot: Snapshot = {
      stable: {
        provider: provider.profile.id,
        model: effectiveModel,
        system: systemPrompt,
        tools: definitions,
        cwd: 'src/',
        readonly_root: 'inputs/',
        sources,
        profile_revision: provider.profile.revision,
        provider_binding_digest: '0'.repeat(64),
        authorization: {
          schema_version: 'quizs.authorization.v1',
          policy_revision: 'v2-broker',
          task_id: manifest.task_id,
          role_id: manifest.role,
          tools: definitions.map((d) => d.name),
          effect_bounds: { read_roots: manifest.read_roots, write_rules: manifest.write_rules.length },
        } as unknown as Snapshot['stable']['authorization'],
      },
      messages: [{ role: 'user', content: userPromptParts.join('\n\n') } satisfies Message],
      files: {},
    };

    const baseOutputLimitBytes = provider.profile.test_only
      ? Math.min(4 * 1024 * 1024, 1024 * 1024)
      : Math.min(8 * 1024 * 1024, manifest.limits.output_budget_tokens * 512);
    const outputLimitBytes =
      provider instanceof LiveProvider
        ? Math.min(baseOutputLimitBytes, provider.plan.max_response_bytes)
        : baseOutputLimitBytes;

    let inferenceCalls = 0;
    let totalToolCalls = 0;
    let denials = 0;
    let exitTrapRetries = 0;
    let finalized = false;
    const maxDenials = manifest.limits.max_denials ?? 5;

    while (!finalized) {
      if (leaseState.error) throw leaseState.error;
      if (controller.signal.aborted) {
        if (controller.signal.reason === 'deadline' || controller.signal.reason === 'lease_lost') {
          return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
        }
        return V2_NORMALIZED_EXIT_CODES.CANCELLED;
      }
      if (inferenceCalls >= manifest.limits.max_inference_calls) {
        return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
      }

      const prepared = prepareRequest(provider, provider.profile, snapshot, thinking.mapped, outputLimitBytes, false);
      secrets.assertSafe(prepared);

      inferenceCalls++;
      const logicalReqId = `req_${randomUUID()}`;
      const attemptReqId = `preq_${randomUUID()}`;
      let response: ProviderResponse;
      if (permitStore) {
        const permitScope = providerPermitScope(provider.profile);
        const queueController = new AbortController();
        const queueTimer =
          provider instanceof LiveProvider
            ? setTimeout(() => queueController.abort(), provider.plan.queue_timeout_ms)
            : null;
        let permit: Permit | null = null;
        try {
          const acquireSignal =
            queueTimer !== null ? AbortSignal.any([controller.signal, queueController.signal]) : controller.signal;
          permit = await permitStore.acquire({
            scope: permitScope,
            capacity: provider.profile.concurrency_limit,
            attemptId: attemptReqId,
            signal: acquireSignal,
          });
        } catch (err) {
          if (queueController.signal.aborted && !controller.signal.aborted) {
            throw new QuizsError('QUEUE_TIMEOUT', 'Approved provider queue limit reached', 5);
          }
          throw err;
        } finally {
          if (queueTimer !== null) clearTimeout(queueTimer);
        }

        try {
          permit.dispatch();
          response = await provider.complete(prepared, controller.signal, {
            logical_request_id: logicalReqId,
            physical_attempt_id: attemptReqId,
            deadline_monotonic_ms: Math.floor(turnDeadlineMono),
          });
          permit.finish('complete');
        } catch (err) {
          if (err instanceof ProviderFailure) {
            const outcome = err.attemptOutcome === 'unknown' ? 'unknown_remote' : err.attemptOutcome;
            try {
              permit.finish(outcome);
            } catch {
              // ignore
            }
          } else if (err instanceof QuizsError && err.errorClass === 'CANCELLED') {
            try {
              permit.finish('not_sent');
            } catch {
              // ignore
            }
          } else {
            try {
              permit.finish('unknown_remote');
            } catch {
              // ignore
            }
          }
          throw err;
        } finally {
          try {
            permit.close();
          } catch {
            // ignore
          }
        }
      } else {
        response = await provider.complete(prepared, controller.signal, {
          logical_request_id: logicalReqId,
          physical_attempt_id: attemptReqId,
          deadline_monotonic_ms: Math.floor(turnDeadlineMono),
        });
      }

      secrets.assertSafe(response);
      if (response.error) {
        if (response.error.class === 'AUTH') return V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
        if (response.error.class === 'TIMEOUT') return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
        return V2_NORMALIZED_EXIT_CODES.UPSTREAM_EXHAUSTED;
      }

      // INV-09 Complete-Response Barrier: never execute incomplete responses or MAX_TOKENS truncated tool calls
      if (response.complete === false) {
        if ((response.tool_calls?.length ?? 0) > 0) {
          snapshot.messages.push({
            role: 'user',
            content: '[SYSTEM BARRIER] Previous response was incomplete (MAX_TOKENS/truncated); partial tool calls were rejected and NOT executed. Retry with concise output.',
          });
          continue;
        }
        return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
      }

      const calls = response.tool_calls ?? [];
      snapshot.messages.push({
        role: 'assistant',
        content: response.text,
        ...(calls.length > 0 ? { tool_calls: calls } : {}),
        ...(response.continuation ? { continuation: response.continuation } : {}),
      });

      if (calls.length === 0) {
        // END_TURN without terminal mail_send -> Exit Trap (§9.2)
        if (exitTrapRetries >= MAX_EXIT_TRAP_RETRIES) {
          return V2_NORMALIZED_EXIT_CODES.EXIT_TRAP_EXHAUSTED;
        }
        exitTrapRetries++;
        snapshot.messages.push({ role: 'user', content: EXIT_TRAP_PROMPT });
        continue;
      }

      if (calls.length > 32) {
        for (const call of calls) {
          snapshot.messages.push({
            role: 'tool',
            call_id: call.id,
            content: JSON.stringify({ ok: false, code: 'VALIDATION_REJECTED', error: { message: 'Batch exceeds 32 tool calls limit' } }),
          });
        }
        continue;
      }

      // Pre-execution batch barrier: validate all JSON arguments & terminal mail_send ordering
      const allowedTools = new Set<string>(manifest.role_tools);
      const parsedArgsList: Array<{ id: string; name: string; args: Record<string, unknown>; isTerminalMail: boolean }> = [];
      let barrierError: string | null = null;

      for (let i = 0; i < calls.length; i++) {
        const call = calls[i]!;
        if (!allowedTools.has(call.name)) {
          barrierError = `Tool "${call.name}" is not authorized for role ${manifest.role}`;
          break;
        }
        let decoded: unknown;
        try {
          decoded = parseJson(call.arguments);
          secrets.assertSafe(decoded);
        } catch {
          barrierError = `Tool "${call.name}" (call_index=${i}) has malformed or duplicate-key JSON arguments`;
          break;
        }
        const validated = validateV2ToolInput({ tool: call.name, arguments: decoded });
        if (!validated.ok || !validated.value) {
          barrierError = `Tool "${call.name}" (call_index=${i}) failed schema validation: ${validated.error}`;
          break;
        }
        const isTerminalMail = validated.value.tool === 'mail_send' && validated.value.arguments.disposition !== null;
        if (isTerminalMail && i !== calls.length - 1) {
          barrierError = `Terminal mail_send must be the LAST call_index in the batch (found at ${i} of ${calls.length - 1})`;
          break;
        }
        parsedArgsList.push({
          id: call.id,
          name: call.name,
          args: validated.value.arguments as unknown as Record<string, unknown>,
          isTerminalMail,
        });
      }

      if (barrierError !== null) {
        for (const call of calls) {
          snapshot.messages.push({
            role: 'tool',
            call_id: call.id,
            content: JSON.stringify({
              ok: false,
              code: 'VALIDATION_REJECTED',
              retryable: true,
              error: { message: barrierError },
            }),
          });
        }
        continue;
      }

      // Execute validated tool calls sequentially via Broker IPC
      const acceptedResponseId = `resp_${randomUUID()}`;
      for (let idx = 0; idx < parsedArgsList.length; idx++) {
        const item = parsedArgsList[idx]!;
        if (totalToolCalls >= manifest.limits.max_tool_calls) {
          return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
        }
        totalToolCalls++;

        const opKey = `${acceptedResponseId}:${idx}:${item.id}`;
        const rpcRes = await ipc.call<V2ToolResultEnvelope>('worker.tool', {
          attempt_id: manifest.attempt_id,
          kernel_epoch: manifest.kernel_epoch,
          fence: manifest.fence,
          accepted_response_id: acceptedResponseId,
          call_index: idx,
          operation_key: opKey,
          idempotency_key: opKey,
          call_id: item.id,
          tool: item.name,
          arguments: item.args,
        });

        const toolEnv = rpcRes.result;
        snapshot.messages.push({
          role: 'tool',
          call_id: item.id,
          content: JSON.stringify(toolEnv),
        });

        if (!toolEnv.ok && toolEnv.code === 'POLICY_DENIED') {
          denials++;
          if (denials > maxDenials) {
            return V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT;
          }
        }

        if (
          item.isTerminalMail &&
          toolEnv.ok &&
          toolEnv.data &&
          toolEnv.data['accepted'] === true &&
          toolEnv.data['terminal'] === true
        ) {
          finalized = true;
          break;
        }
      }
    }

    return V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED;
  } catch (err) {
    if (leaseState.error) {
      return leaseState.error instanceof IpcRpcError || leaseState.error instanceof QuizsError
        ? mapErrorToNormalizedExitCode(leaseState.error)
        : V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
    }
    if (controller.signal.aborted) {
      if (controller.signal.reason === 'deadline' || controller.signal.reason === 'lease_lost') {
        return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
      }
      if (controller.signal.reason === 'signal') {
        return V2_NORMALIZED_EXIT_CODES.CANCELLED;
      }
    }
    if (err instanceof IpcRpcError || err instanceof QuizsError) {
      return mapErrorToNormalizedExitCode(err);
    }
    return V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    clearTimeout(deadlineTimer);
    options.signal?.removeEventListener('abort', onAbort);
    try {
      permitStore?.close();
    } catch {
      // ignore
    }
    closeProvider();
    await ipc.close().catch(() => {});
  }
}
