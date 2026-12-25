import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { parseJson } from '@themis/base/jcs';
import { readInheritedPipe } from '@themis/base/native';
import { resolveAccountProviderId } from '@themis/quizs-auth/account-registry';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { CredentialVault } from '@themis/quizs-auth/credentials';
import { providerPermitScope } from '@themis/quizs-base/permit-scope';
import { ProviderPermitStore, type Permit } from '@themis/quizs-base/permits';
import { QuizsError } from '@themis/quizs-contracts';
import type { FakeFixture, Message, Snapshot, Source, Thinking, UsageObservation, UsageSummary } from '@themis/quizs-contracts';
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
import {
  isSubscriptionProviderId,
  SubscriptionProvider,
  subscriptionRouteByEndpoint,
  type SubscriptionProviderId,
} from '@themis/quizs-providers/subscription-routes';
import { v2ToolDefinitionsForManifest } from '@themis/quizs-tools/v2-tools';
import { EXIT_TRAP_PROMPT, mapErrorToNormalizedExitCode, MAX_EXIT_TRAP_RETRIES } from './exit-trap.ts';
import { BrokerIpcClient, IpcRpcError } from './ipc-client.ts';
import { mapThinking, prepareRequest } from './prepare.ts';
import { UsageLedger } from './usage.ts';

export interface BrokerWorkerTelemetry {
  schema_version: '2.0';
  provider: string;
  requested_model: string;
  actual_models: Array<{ provider: string; model: string }>;
  response_models: string[];
  model_match: boolean;
  model_verification_status: 'verified' | 'unverified' | 'mismatch';
  thinking: {
    requested: string;
    mapped: string;
    effective: string | null;
    verification_status: 'mapped_only' | 'unknown' | 'simulated_confirmed' | 'provider_reported';
    mapping_rule_ref: string;
    degradation: { reason: string; policy: 'cap' } | null;
  };
  usage: {
    total_input: number | null;
    cache_read: number | null;
    cache_write: number | null;
    output: number | null;
    reasoning: number | null;
    cost_microusd: string | null;
    cost_source: 'simulated' | 'unknown';
    currency: 'USD';
    unknown_attempts: number;
  };
  physical_attempts: number;
  tool_calls: number;
  exit_code: number;
  stop_reason: string;
  error_class: string | null;
}

function stopReasonForNormalizedCode(code: V2NormalizedExitCode): string {
  switch (code) {
    case V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED:
      return 'TURN_FINALIZED';
    case V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID:
      return 'AUTH_OR_TOKEN_INVALID';
    case V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT:
      return 'SANDBOX_VIOLATION_ABORT';
    case V2_NORMALIZED_EXIT_CODES.EXIT_TRAP_EXHAUSTED:
      return 'EXIT_TRAP_EXHAUSTED';
    case V2_NORMALIZED_EXIT_CODES.STATE_MACHINE_REJECTED:
      return 'STATE_MACHINE_REJECTED';
    case V2_NORMALIZED_EXIT_CODES.UPSTREAM_EXHAUSTED:
      return 'UPSTREAM_EXHAUSTED';
    case V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT:
      return 'TIMEOUT_OR_RESOURCE_LIMIT';
    case V2_NORMALIZED_EXIT_CODES.CANCELLED:
      return 'CANCELLED';
    case V2_NORMALIZED_EXIT_CODES.PERSISTENCE_FAILURE:
      return 'PERSISTENCE_FAILURE';
    case V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED:
      return 'CONFIG_OR_CAPABILITY_UNSUPPORTED';
    case V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN:
    default:
      return 'INTERNAL_OR_UNKNOWN';
  }
}

function extractErrorClass(err: unknown): string | null {
  if (err instanceof QuizsError) return err.errorClass;
  if (err instanceof IpcRpcError) {
    const code = err.data?.['code'];
    return typeof code === 'string' && code.length > 0 ? code : 'IPC_RPC_ERROR';
  }
  if (err instanceof Error) return err.name || 'INTERNAL';
  return 'INTERNAL';
}

function writeSafeStderr(msg: string, secrets: SecretGuard): void {
  try {
    secrets.assertSafe(msg);
    process.stderr.write(`${msg}\n`);
  } catch {
    process.stderr.write('worker run error (redacted)\n');
  }
}

async function writeTelemetryLine(payload: Record<string, unknown>, secrets: SecretGuard): Promise<void> {
  secrets.assertSafe(payload);
  const line = `${JSON.stringify(payload)}\n`;
  secrets.assertSafe(line);
  await new Promise<void>((resolveWrite, rejectWrite) => {
    const timer = setTimeout(() => resolveWrite(), 2000);
    timer.unref?.();
    process.stdout.write(line, 'utf8', (err) => {
      clearTimeout(timer);
      if (err) rejectWrite(err);
      else resolveWrite();
    });
  });
}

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

function subscriptionContextFromEnvelope(envelope: V2LaunchEnvelope): {
  isSubscription: boolean;
  providerId?: SubscriptionProviderId;
  accountId?: string;
} {
  const bundle = envelope.provider_bundle;
  const plan = bundle.live_plan as Record<string, unknown> | undefined;
  const profile = bundle.provider_profile as Record<string, unknown> | undefined;
  const credRef = typeof plan?.['credential_ref'] === 'string' ? plan['credential_ref'] : undefined;
  const isSubscription =
    bundle.mode === 'subscription' ||
    bundle.subscription_mode === true ||
    (credRef !== undefined && credRef.startsWith('quizs:account:'));
  if (!isSubscription) {
    return { isSubscription: false };
  }
  const accountId =
    bundle.account_id ??
    (credRef && credRef.startsWith('quizs:account:') ? credRef.slice('quizs:account:'.length) : undefined);
  const rawProfileId = typeof profile?.['id'] === 'string' ? profile['id'] : undefined;
  const resolvedProfileId = rawProfileId ? resolveAccountProviderId(rawProfileId) : null;
  const resolvedManifestProvider = resolveAccountProviderId(envelope.manifest.provider_ref);
  const endpointRoute =
    typeof plan?.['endpoint'] === 'string' ? subscriptionRouteByEndpoint(plan['endpoint']) : undefined;
  const providerId: SubscriptionProviderId | undefined =
    rawProfileId && isSubscriptionProviderId(rawProfileId)
      ? rawProfileId
      : resolvedProfileId && isSubscriptionProviderId(resolvedProfileId)
        ? resolvedProfileId
        : isSubscriptionProviderId(envelope.manifest.provider_ref)
          ? envelope.manifest.provider_ref
          : resolvedManifestProvider && isSubscriptionProviderId(resolvedManifestProvider)
            ? resolvedManifestProvider
            : endpointRoute?.provider;
  return {
    isSubscription: true,
    ...(providerId ? { providerId } : {}),
    ...(accountId ? { accountId } : {}),
  };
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
  const subCtx = subscriptionContextFromEnvelope(envelope);
  if (subCtx.isSubscription) {
    if (!subCtx.providerId || !subCtx.accountId) {
      throw new QuizsError('USAGE', 'Subscription provider_bundle requires subscription provider and account_id', 2);
    }
    const sub = await SubscriptionProvider.open({
      provider: subCtx.providerId,
      accountId: subCtx.accountId,
      model: envelope.manifest.model_id,
      stateDirectory: bundle.provider_state_dir,
      guard: secrets,
      ...(bundle.loopback_endpoint !== undefined ? { loopbackEndpoint: bundle.loopback_endpoint } : {}),
      ...(bundle.test_mode !== undefined ? { testMode: bundle.test_mode } : {}),
      ...(bundle.provider_profile !== undefined
        ? { profile: bundle.provider_profile as unknown as ProviderProfile }
        : {}),
      ...(bundle.live_plan !== undefined ? { plan: bundle.live_plan as unknown as Partial<LivePlan> } : {}),
    });
    return { provider: sub, closeProvider: () => sub.close() };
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
    writeSafeStderr(`worker run failed reading LaunchEnvelope: ${err instanceof Error ? err.message : String(err)}`, secrets);
    return V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
  }

  const manifest = envelope.manifest;
  const ipc = new BrokerIpcClient(envelope.pipe_path);
  const ledger = new UsageLedger();
  const actualModels: Array<{ provider: string; model: string }> = [];
  const responseModels: string[] = [];
  let modelVerificationStatus: 'verified' | 'unverified' | 'mismatch' = 'unverified';
  let modelMatch = false;
  const initialRequestedThinking = (manifest.requested_thinking_level ?? 'high') as Thinking;
  let thinkingState: BrokerWorkerTelemetry['thinking'] = {
    requested: initialRequestedThinking,
    mapped: initialRequestedThinking,
    effective: null,
    verification_status: 'unknown',
    mapping_rule_ref: 'unmapped',
    degradation: null,
  };
  let inferenceCalls = 0;
  let totalToolCalls = 0;
  let exitCode: V2NormalizedExitCode = V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
  let stopReasonStr = stopReasonForNormalizedCode(exitCode);
  let errorClass: string | null = 'INTERNAL';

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
    let bootstrapped = true;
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
      bootstrapped = false;
      writeSafeStderr(`worker.bootstrap rejected: ${err instanceof Error ? err.message : String(err)}`, secrets);
      const errCode = (err as NodeJS.ErrnoException | null)?.code;
      if (errCode === 'ENOENT' || errCode === 'ECONNREFUSED') {
        exitCode = V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
        errorClass = 'AUTH_REQUIRED';
      } else {
        exitCode = mapErrorToNormalizedExitCode(err);
        errorClass = extractErrorClass(err);
      }
      stopReasonStr = stopReasonForNormalizedCode(exitCode);
    }

    if (bootstrapped) {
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
      if (
        envelope.provider_bundle.provider_state_dir &&
        (envelope.provider_bundle.live_plan ||
          envelope.provider_bundle.subscription_mode ||
          envelope.provider_bundle.mode === 'subscription')
      ) {
        permitStore = new ProviderPermitStore(envelope.provider_bundle.provider_state_dir);
      }

      const thinkingLevel = (manifest.requested_thinking_level ?? 'high') as Thinking;
      const onUnsupported = manifest.degradation_policy === 'allow_explicit' ? 'cap' : 'reject';
      const thinking = mapThinking(thinkingLevel, provider.profile, onUnsupported);
      thinkingState = {
        requested: thinking.requested,
        mapped: thinking.mapped,
        effective: null,
        verification_status: 'mapped_only',
        mapping_rule_ref: thinking.mapping_rule_ref,
        degradation: thinking.degradation as { reason: string; policy: 'cap' } | null,
      };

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
      const rawPlanMaxResp = (envelope.provider_bundle.live_plan as Record<string, unknown> | undefined)?.['max_response_bytes'];
      const outputLimitBytes =
        provider instanceof LiveProvider
          ? Math.min(baseOutputLimitBytes, provider.plan.max_response_bytes)
          : provider instanceof SubscriptionProvider &&
              typeof rawPlanMaxResp === 'number' &&
              Number.isSafeInteger(rawPlanMaxResp) &&
              rawPlanMaxResp >= 1
            ? Math.min(baseOutputLimitBytes, rawPlanMaxResp)
            : baseOutputLimitBytes;

      let denials = 0;
      let exitTrapRetries = 0;
      let finalized = false;
      const maxDenials = manifest.limits.max_denials ?? 5;

      turnLoop: while (!finalized) {
        if (leaseState.error) throw leaseState.error;
        if (controller.signal.aborted) {
          if (controller.signal.reason === 'deadline' || controller.signal.reason === 'lease_lost') {
            exitCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
            stopReasonStr = stopReasonForNormalizedCode(exitCode);
            errorClass = controller.signal.reason === 'lease_lost' ? 'LEASE_EXPIRED' : 'TIMEOUT';
            break turnLoop;
          }
          exitCode = V2_NORMALIZED_EXIT_CODES.CANCELLED;
          stopReasonStr = stopReasonForNormalizedCode(exitCode);
          errorClass = 'CANCELLED';
          break turnLoop;
        }
        if (inferenceCalls >= manifest.limits.max_inference_calls) {
          exitCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
          stopReasonStr = stopReasonForNormalizedCode(exitCode);
          errorClass = 'BUDGET_EXHAUSTED';
          writeSafeStderr(
            `worker run stopped: BUDGET_EXHAUSTED (inference_calls=${inferenceCalls}/${manifest.limits.max_inference_calls}, tool_calls=${totalToolCalls}/${manifest.limits.max_tool_calls})`,
            secrets,
          );
          break turnLoop;
        }

        const prepared = prepareRequest(provider, provider.profile, snapshot, thinking.mapped, outputLimitBytes, false);
        secrets.assertSafe(prepared);

        inferenceCalls++;
        const logicalReqId = `req_${randomUUID()}`;
        const attemptReqId = `preq_${randomUUID()}`;
        ledger.startAttempt(
          attemptReqId,
          provider.profile.usage_scope === 'attempt_with_zero_baseline' ? 'zero' : undefined,
        );

        let response: ProviderResponse;
        if (permitStore) {
          const permitAccountId =
            provider instanceof SubscriptionProvider
              ? provider.accountId
              : envelope.provider_bundle.account_id;
          const permitScope = providerPermitScope({
            id: provider.profile.id,
            concurrency_scope: provider.profile.concurrency_scope,
            ...(permitAccountId ? { account_id: permitAccountId } : {}),
          });
          const queueController = new AbortController();
          const queueTimeoutMs =
            provider instanceof LiveProvider
              ? provider.plan.queue_timeout_ms
              : provider instanceof SubscriptionProvider
                ? provider.queueTimeoutMs
                : null;
          const queueTimer =
            queueTimeoutMs !== null
              ? setTimeout(() => queueController.abort(), queueTimeoutMs)
              : null;
          let permit: Permit | null = null;
          try {
            try {
              permitStore.reclaimDeadUnknownRemote(permitScope);
            } catch {
              // best effort: never block acquire on dead-permit reclamation
            }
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

        if (response.complete !== false) {
          for (const observation of response.usage ?? []) {
            ledger.observe(attemptReqId, observation);
          }
        }

        const respModel = typeof response.model === 'string' && response.model.length > 0 ? response.model : null;
        const respThinking = response.thinking ?? null;
        const lastUsageObs: UsageObservation | null =
          response.usage && response.usage.length > 0 ? response.usage[response.usage.length - 1]! : null;

        if (response.error) {
          if (respModel !== null) {
            if (!responseModels.includes(respModel)) responseModels.push(respModel);
            if (!actualModels.some((m) => m.provider === manifest.provider_ref && m.model === respModel)) {
              actualModels.push({ provider: manifest.provider_ref, model: respModel });
            }
          }
          const isModelMatchOnError = respModel !== null && respModel === manifest.model_id;
          modelVerificationStatus = respModel === null ? 'unverified' : isModelMatchOnError ? 'verified' : 'mismatch';
          modelMatch = isModelMatchOnError;
          await writeTelemetryLine(
            {
              type: 'provider_response',
              logical_request_id: logicalReqId,
              physical_attempt_id: attemptReqId,
              requested_model: manifest.model_id,
              actual_model: respModel,
              model_match: isModelMatchOnError,
              thinking: {
                requested: thinkingState.requested,
                mapped: thinkingState.mapped,
                effective: respThinking,
                verification_status:
                  respThinking !== null && respThinking === thinkingState.mapped
                    ? provider.profile.test_only
                      ? 'simulated_confirmed'
                      : 'provider_reported'
                    : 'unknown',
                mapping_rule_ref: thinkingState.mapping_rule_ref,
              },
              usage_observation: lastUsageObs,
            },
            secrets,
          );
          errorClass = response.error.class;
          if (response.error.class === 'AUTH') {
            exitCode = V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
          } else if (response.error.class === 'TIMEOUT') {
            exitCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
          } else {
            exitCode = V2_NORMALIZED_EXIT_CODES.UPSTREAM_EXHAUSTED;
          }
          stopReasonStr = stopReasonForNormalizedCode(exitCode);
          break turnLoop;
        }

        // INV-09 Complete-Response Barrier: never execute incomplete responses or MAX_TOKENS truncated tool calls
        if (response.complete === false) {
          await writeTelemetryLine(
            {
              type: 'format_rejected',
              reason: 'RESPONSE_INCOMPLETE',
              tool: response.tool_calls?.[0]?.name ?? null,
              has_tool_calls: (response.tool_calls?.length ?? 0) > 0,
            },
            secrets,
          );
          if ((response.tool_calls?.length ?? 0) > 0) {
            snapshot.messages.push({
              role: 'user',
              content: '[SYSTEM BARRIER] Previous response was incomplete (MAX_TOKENS/truncated); partial tool calls were rejected and NOT executed. Retry with concise output.',
            });
            continue;
          }
          exitCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
          stopReasonStr = stopReasonForNormalizedCode(exitCode);
          errorClass = 'RESPONSE_INCOMPLETE';
          break turnLoop;
        }

        // TQ-11: Verify upstream response.model against manifest.model_id on every provider response
        const isModelMatch = respModel !== null && respModel === manifest.model_id;
        if (respModel !== null) {
          if (!responseModels.includes(respModel)) responseModels.push(respModel);
          if (!actualModels.some((m) => m.provider === manifest.provider_ref && m.model === respModel)) {
            actualModels.push({ provider: manifest.provider_ref, model: respModel });
          }
        }

        const thinkingMatched = respThinking !== null && respThinking === thinkingState.mapped;
        const respThinkingVerification: BrokerWorkerTelemetry['thinking']['verification_status'] = thinkingMatched
          ? provider.profile.test_only
            ? 'simulated_confirmed'
            : 'provider_reported'
          : 'unknown';

        await writeTelemetryLine(
          {
            type: 'provider_response',
            logical_request_id: logicalReqId,
            physical_attempt_id: attemptReqId,
            requested_model: manifest.model_id,
            actual_model: respModel,
            model_match: isModelMatch,
            thinking: {
              requested: thinkingState.requested,
              mapped: thinkingState.mapped,
              effective: respThinking,
              verification_status: respThinkingVerification,
              mapping_rule_ref: thinkingState.mapping_rule_ref,
            },
            usage_observation: lastUsageObs,
          },
          secrets,
        );

        if (respModel === null) {
          modelVerificationStatus = 'unverified';
          modelMatch = false;
          throw new QuizsError('MODEL_UNVERIFIED', 'Provider did not report a model', 4);
        }
        if (!isModelMatch) {
          modelVerificationStatus = 'mismatch';
          modelMatch = false;
          throw new QuizsError('MODEL_MISMATCH', 'Reported model does not match requested model', 4);
        }
        modelVerificationStatus = 'verified';
        modelMatch = true;

        // TQ-10: Verify/record thinking 3-tuple; effective ONLY from verified upstream response metadata
        if (respThinking !== null) {
          if (respThinking !== thinkingState.mapped) {
            thinkingState = {
              ...thinkingState,
              effective: null,
              verification_status: 'unknown',
            };
            throw new QuizsError('THINKING_MISMATCH', 'Reported thinking does not match mapping', 4);
          }
          thinkingState = {
            ...thinkingState,
            effective: respThinking,
            verification_status: provider.profile.test_only ? 'simulated_confirmed' : 'provider_reported',
          };
        } else {
          thinkingState = {
            ...thinkingState,
            effective: null,
            verification_status: 'unknown',
          };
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
            exitCode = V2_NORMALIZED_EXIT_CODES.EXIT_TRAP_EXHAUSTED;
            stopReasonStr = stopReasonForNormalizedCode(exitCode);
            errorClass = 'EXIT_TRAP_EXHAUSTED';
            break turnLoop;
          }
          exitTrapRetries++;
          snapshot.messages.push({ role: 'user', content: EXIT_TRAP_PROMPT });
          continue;
        }

        if (calls.length > 32) {
          const firstTool = calls[0]?.name ?? 'batch';
          await writeTelemetryLine(
            {
              type: 'tool_batch_rejected',
              reason: 'BATCH_TOO_LARGE',
              tool: firstTool,
              call_count: calls.length,
            },
            secrets,
          );
          await writeTelemetryLine(
            {
              type: 'format_rejected',
              reason: 'BATCH_TOO_LARGE',
              tool: firstTool,
              call_count: calls.length,
            },
            secrets,
          );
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
        let barrierReason: string | null = null;
        let barrierTool: string | null = null;

        for (let i = 0; i < calls.length; i++) {
          const call = calls[i]!;
          if (!allowedTools.has(call.name)) {
            barrierError = `Tool "${call.name}" is not authorized for role ${manifest.role}`;
            barrierReason = 'TOOL_NOT_AUTHORIZED';
            barrierTool = call.name;
            break;
          }
          let decoded: unknown;
          try {
            decoded = parseJson(call.arguments);
            secrets.assertSafe(decoded);
          } catch {
            barrierError = `Tool "${call.name}" (call_index=${i}) has malformed or duplicate-key JSON arguments`;
            barrierReason = 'INVALID_ARGUMENT_JSON';
            barrierTool = call.name;
            break;
          }
          const validated = validateV2ToolInput({ tool: call.name, arguments: decoded });
          if (!validated.ok || !validated.value) {
            barrierError = `Tool "${call.name}" (call_index=${i}) failed schema validation: ${validated.error}`;
            barrierReason = 'ARGUMENT_SCHEMA';
            barrierTool = call.name;
            break;
          }
          const isTerminalMail = validated.value.tool === 'mail_send' && validated.value.arguments.disposition !== null;
          if (isTerminalMail && i !== calls.length - 1) {
            barrierError = `Terminal mail_send must be the LAST call_index in the batch (found at ${i} of ${calls.length - 1})`;
            barrierReason = 'TERMINAL_MAIL_NOT_LAST';
            barrierTool = call.name;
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
          await writeTelemetryLine(
            {
              type: 'tool_batch_rejected',
              reason: barrierReason ?? 'VALIDATION_REJECTED',
              tool: barrierTool ?? calls[0]?.name ?? null,
            },
            secrets,
          );
          if (
            barrierReason === 'INVALID_ARGUMENT_JSON' ||
            barrierReason === 'ARGUMENT_SCHEMA' ||
            barrierReason === 'TERMINAL_MAIL_NOT_LAST'
          ) {
            await writeTelemetryLine(
              {
                type: 'format_rejected',
                reason: barrierReason,
                tool: barrierTool ?? calls[0]?.name ?? null,
              },
              secrets,
            );
          }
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
            exitCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
            stopReasonStr = stopReasonForNormalizedCode(exitCode);
            errorClass = 'BUDGET_EXHAUSTED';
            writeSafeStderr(
              `worker run stopped: BUDGET_EXHAUSTED (tool_calls=${totalToolCalls}/${manifest.limits.max_tool_calls}, inference_calls=${inferenceCalls}/${manifest.limits.max_inference_calls})`,
              secrets,
            );
            break turnLoop;
          }
          totalToolCalls++;

          const opKey = `${acceptedResponseId}:${idx}:${item.id}`;
          let toolRpcTimeoutMs = 120_000;
          if (item.name === 'bash_exec') {
            const rawTimeout = item.args['timeout_ms'];
            const requestedCmdMs =
              typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) && rawTimeout > 0
                ? rawTimeout
                : 120_000;
            const boundedCmdMs = Math.min(requestedCmdMs, manifest.limits.command_timeout_ms);
            const remainingTurnMs = Math.max(0, Math.floor(turnDeadlineMono - performance.now()));
            toolRpcTimeoutMs = Math.max(
              120_000,
              Math.min(boundedCmdMs + 120_000, Math.max(120_000, remainingTurnMs + 30_000)),
            );
          }
          const rpcRes = await ipc.call<V2ToolResultEnvelope>(
            'worker.tool',
            {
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
            },
            toolRpcTimeoutMs,
          );

          const toolEnv = rpcRes.result;
          snapshot.messages.push({
            role: 'tool',
            call_id: item.id,
            content: JSON.stringify(toolEnv),
          });

          if (!toolEnv.ok && toolEnv.code === 'POLICY_DENIED') {
            denials++;
            if (denials > maxDenials) {
              exitCode = V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT;
              stopReasonStr = stopReasonForNormalizedCode(exitCode);
              errorClass = 'POLICY_DENIED';
              break turnLoop;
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
            exitCode = V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED;
            stopReasonStr = stopReasonForNormalizedCode(exitCode);
            errorClass = null;
            break turnLoop;
          }
        }
      }
    }
  } catch (err) {
    if (leaseState.error) {
      exitCode =
        leaseState.error instanceof IpcRpcError || leaseState.error instanceof QuizsError
          ? mapErrorToNormalizedExitCode(leaseState.error)
          : V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
      errorClass = extractErrorClass(leaseState.error) ?? 'LEASE_EXPIRED';
    } else if (controller.signal.aborted && (controller.signal.reason === 'deadline' || controller.signal.reason === 'lease_lost')) {
      exitCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
      errorClass = controller.signal.reason === 'lease_lost' ? 'LEASE_EXPIRED' : 'TIMEOUT';
    } else if (controller.signal.aborted && controller.signal.reason === 'signal') {
      exitCode = V2_NORMALIZED_EXIT_CODES.CANCELLED;
      errorClass = 'CANCELLED';
    } else if (err instanceof IpcRpcError || err instanceof QuizsError) {
      exitCode = mapErrorToNormalizedExitCode(err);
      errorClass = extractErrorClass(err);
    } else {
      exitCode = V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
      errorClass = extractErrorClass(err);
    }
    stopReasonStr = stopReasonForNormalizedCode(exitCode);
    const rawErr = leaseState.error ?? err;
    const errSummary = rawErr instanceof Error
      ? `${rawErr.name || 'Error'}: ${rawErr.message || '(no message)'}`
      : String(rawErr);
    const errWithStack = rawErr instanceof Error && rawErr.stack ? rawErr.stack : errSummary;
    const errPrefix = `worker run failed (exit_code=${exitCode}, error_class=${errorClass ?? 'INTERNAL'}): `;
    try {
      const fullLine = `${errPrefix}${errWithStack}`;
      secrets.assertSafe(fullLine);
      process.stderr.write(`${fullLine}\n`);
    } catch {
      writeSafeStderr(`${errPrefix}${errSummary}`, secrets);
    }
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

    let usageSummary: UsageSummary;
    if (inferenceCalls === 0) {
      usageSummary = {
        total_input: null,
        cache_read: null,
        cache_write: null,
        output: null,
        reasoning: null,
        cost_microusd: null,
        cost_source: 'unknown',
        currency: 'USD',
        unknown_attempts: 0,
      };
    } else {
      try {
        usageSummary = ledger.snapshot();
      } catch (snapErr) {
        writeSafeStderr(
          `worker run usage snapshot failed: ${snapErr instanceof Error ? snapErr.message : String(snapErr)}`,
          secrets,
        );
        if (exitCode === V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED) {
          exitCode = mapErrorToNormalizedExitCode(snapErr);
          stopReasonStr = stopReasonForNormalizedCode(exitCode);
          errorClass = extractErrorClass(snapErr) ?? 'USAGE_ERROR';
        }
        usageSummary = {
          total_input: null,
          cache_read: null,
          cache_write: null,
          output: null,
          reasoning: null,
          cost_microusd: null,
          cost_source: 'unknown',
          currency: 'USD',
          unknown_attempts: inferenceCalls,
        };
      }
    }

    const resultPayload: BrokerWorkerTelemetry & { type: 'result' } = {
      type: 'result',
      schema_version: '2.0',
      provider: manifest.provider_ref,
      requested_model: manifest.model_id,
      actual_models: actualModels,
      response_models: responseModels,
      model_match: modelMatch,
      model_verification_status: modelVerificationStatus,
      thinking: thinkingState,
      usage: usageSummary,
      physical_attempts: inferenceCalls,
      tool_calls: totalToolCalls,
      exit_code: exitCode,
      stop_reason: stopReasonStr,
      error_class: errorClass,
    };

    try {
      await writeTelemetryLine(resultPayload as unknown as Record<string, unknown>, secrets);
    } catch (telemetryErr) {
      if (telemetryErr instanceof QuizsError && telemetryErr.errorClass.startsWith('SECRET_')) {
        exitCode = V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT;
        stopReasonStr = stopReasonForNormalizedCode(exitCode);
        errorClass = 'SECRET_BOUNDARY';
        const sanitizedResult: BrokerWorkerTelemetry & { type: 'result' } = {
          type: 'result',
          schema_version: '2.0',
          provider: manifest.provider_ref,
          requested_model: manifest.model_id,
          actual_models: [],
          response_models: [],
          model_match: false,
          model_verification_status: 'unverified',
          thinking: {
            requested: thinkingState.requested,
            mapped: thinkingState.mapped,
            effective: null,
            verification_status: 'unknown',
            mapping_rule_ref: 'redacted',
            degradation: null,
          },
          usage: {
            total_input: null,
            cache_read: null,
            cache_write: null,
            output: null,
            reasoning: null,
            cost_microusd: null,
            cost_source: 'unknown',
            currency: 'USD',
            unknown_attempts: inferenceCalls,
          },
          physical_attempts: inferenceCalls,
          tool_calls: totalToolCalls,
          exit_code: exitCode,
          stop_reason: stopReasonStr,
          error_class: errorClass,
        };
        await writeTelemetryLine(sanitizedResult as unknown as Record<string, unknown>, secrets).catch(() => {});
      } else {
        writeSafeStderr(
          `worker run telemetry write failed: ${telemetryErr instanceof Error ? telemetryErr.message : String(telemetryErr)}`,
          secrets,
        );
      }
    }
  }

  return exitCode;
}
