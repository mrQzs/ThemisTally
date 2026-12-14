import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createParser } from 'eventsource-parser';
import {
  AccountStore,
  accountCredentialRef,
  type AccountSecretPayload,
} from '@themis/quizs-auth/accounts';
import { CredentialVault } from '@themis/quizs-auth/credentials';
import { createOAuthDriver, type OAuthDriver } from '@themis/quizs-auth/oauth';
import { SecretGuard, validateSecret } from '@themis/quizs-auth/secrets';
import { byteDigest, canonicalJson, digest, parseJson } from '@themis/quizs-base/encoding';
import {
  DEFAULT_SUBSCRIPTION_CONCURRENCY,
  DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  resolveSubscriptionCapacity,
} from '@themis/quizs-base/permits';
import { QuizsError, type JsonObject, type Thinking, type ToolCall, type UsageObservation } from '@themis/quizs-contracts';
import {
  ProviderFailure,
  type PreparedRequest,
  type ProviderAdapter,
  type ProviderAttemptContext,
  type ProviderInput,
  type ProviderProfile,
  type ProviderResponse,
  type TransportEvidence,
} from '@themis/quizs-contracts/provider';
import { retryAt } from './http-transport.ts';
import type { LivePlan } from './live-plan.ts';
import { freezeJson, validatePrepared } from './prepared.ts';

export type SubscriptionProviderId = 'claude-sub' | 'codex-sub';

export interface SubscriptionRouteSpec {
  readonly provider: SubscriptionProviderId;
  readonly profileId: SubscriptionProviderId;
  readonly endpoint: string;
  readonly protocol: 'anthropic.messages.v1' | 'codex.responses.v1';
  readonly concurrencyScope: string;
  readonly defaultModels: readonly string[];
  readonly thinking: readonly Thinking[];
  readonly contextLimitTokens: number;
  readonly outputLimitTokens: number;
  readonly defaultConcurrencyLimit: number;
  readonly defaultQueueTimeoutMs: number;
}

export const SUBSCRIPTION_ROUTES: Readonly<Record<SubscriptionProviderId, SubscriptionRouteSpec>> = Object.freeze({
  'claude-sub': Object.freeze({
    provider: 'claude-sub',
    profileId: 'claude-sub',
    endpoint: 'https://api.anthropic.com/v1/messages',
    protocol: 'anthropic.messages.v1',
    concurrencyScope: 'claude-sub:account-authority',
    defaultModels: Object.freeze([
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-haiku-4-5-20251001',
      'claude-sonnet-4',
      'claude-opus-4',
      'claude-haiku-4',
    ]),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'codex-sub': Object.freeze({
    provider: 'codex-sub',
    profileId: 'codex-sub',
    endpoint: 'https://chatgpt.com/backend-api/codex/responses',
    protocol: 'codex.responses.v1',
    concurrencyScope: 'codex-sub:account-authority',
    defaultModels: Object.freeze(['gpt-5.3-codex', 'gpt-5-codex', 'gpt-5', 'o3']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
});

export function isSubscriptionProviderId(id: string): id is SubscriptionProviderId {
  return id === 'claude-sub' || id === 'codex-sub';
}

export function getSubscriptionRoute(id: string): SubscriptionRouteSpec | undefined {
  return isSubscriptionProviderId(id) ? SUBSCRIPTION_ROUTES[id] : undefined;
}

export function subscriptionRouteByEndpoint(endpoint: string): SubscriptionRouteSpec | undefined {
  for (const route of Object.values(SUBSCRIPTION_ROUTES)) {
    if (route.endpoint === endpoint) return route;
  }
  return undefined;
}

export function isKnownSubscriptionModel(model: string): boolean {
  const trimmed = model.trim();
  if (!trimmed) return false;
  for (const route of Object.values(SUBSCRIPTION_ROUTES)) {
    if (route.defaultModels.includes(trimmed)) return true;
  }
  return /^(?:claude-|gpt-|codex|o[134])/i.test(trimmed);
}

export function makeSubscriptionProfile(options: {
  provider: SubscriptionProviderId;
  accountId: string;
  model: string;
  verifiedAt?: string | undefined;
  validUntil?: string | null | undefined;
  concurrencyLimit?: number | undefined;
}): ProviderProfile {
  const route = SUBSCRIPTION_ROUTES[options.provider];
  if (!options.model || options.model.trim().length === 0) {
    throw new QuizsError('PROFILE_SCHEMA', 'Subscription profile requires a non-empty model', 2);
  }
  const capacity = resolveSubscriptionCapacity(options.concurrencyLimit);
  return freezeJson({
    id: route.profileId,
    revision: `${route.provider}-v1`,
    model: options.model,
    endpoint: route.endpoint,
    test_only: false,
    transport: 'https_sse',
    protocol: route.protocol,
    policy_status: 'official_api',
    thinking: [...route.thinking],
    counting: 'exact_http_body_bytes_tokens_unverified',
    cache: 'automatic_prefix_best_effort',
    pricing: 'subscription_quota',
    concurrency_scope: route.concurrencyScope,
    concurrency_limit: capacity,
    usage_scope: 'attempt_with_zero_baseline',
    registry_version: 'quizs.provider-registry.v3',
    verified_at: options.verifiedAt ?? new Date().toISOString(),
    valid_until: options.validUntil ?? null,
    context_limit_tokens: route.contextLimitTokens,
    output_limit_tokens: route.outputLimitTokens,
    image_input: false,
    thinking_confirmation: 'unreported',
    capabilities: {
      text: true,
      tool_calls: true,
      streaming: 'complete_response_only',
      host_filesystem: false,
      shell: false,
      remote_cache: true,
      compaction: false,
      strict_window: false,
    },
    usage_mapping: {
      total_input: 'includes_cache',
      cache_read: 'input_subset',
      cache_write: 'input_subset',
      reasoning: 'output_subset',
      source: 'provider_reported',
    },
    billing: 'subscription_quota' as unknown as ProviderProfile['billing'],
    risk_acceptance: { accepted: false, source: null },
    evidence_refs: [
      route.endpoint,
      `quizs:account:${options.accountId}`,
    ],
  });
}

export interface SubscriptionTransportInput {
  readonly provider: SubscriptionProviderId;
  readonly account_id: string;
  readonly endpoint: string;
  readonly prepared: PreparedRequest;
  readonly access_token: string;
  readonly guard: SecretGuard;
  readonly signal: AbortSignal;
  readonly model: string;
}

export type SubscriptionTransport = (
  input: SubscriptionTransportInput,
) => Promise<ProviderResponse>;

const THINKING_BUDGETS: Readonly<Record<Thinking, number>> = {
  off: 0,
  low: 2048,
  medium: 4096,
  high: 8192,
  xhigh: 16384,
  max: 16384,
};

function prepareClaudeBody(input: ProviderInput, maxOutputTokens: number): JsonObject {
  const messages: JsonObject[] = [];
  for (const msg of input.messages) {
    if (msg.role === 'user') {
      messages.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'tool') {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: msg.call_id ?? '',
            content: msg.content,
          },
        ],
      });
    } else if (msg.role === 'assistant') {
      const blocks: JsonObject[] = [];
      if (msg.content) blocks.push({ type: 'text', text: msg.content });
      for (const tc of msg.tool_calls ?? []) {
        let parsedInput: unknown = {};
        try {
          parsedInput = parseJson(tc.arguments || '{}');
        } catch {
          parsedInput = { raw: tc.arguments };
        }
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: parsedInput,
        });
      }
      messages.push({ role: 'assistant', content: blocks.length > 0 ? blocks : '' });
    }
  }
  const budget = THINKING_BUDGETS[input.thinking] ?? 0;
  return {
    model: input.model,
    max_tokens: maxOutputTokens,
    system: input.system,
    messages,
    stream: true,
    ...(budget > 0 ? { thinking: { type: 'enabled', budget_tokens: Math.min(budget, maxOutputTokens - 1) } } : {}),
    ...(input.tools.length > 0
      ? {
          tools: input.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.schema,
          })),
        }
      : {}),
  };
}

function prepareCodexBody(input: ProviderInput): JsonObject {
  const items: JsonObject[] = [];
  for (const msg of input.messages) {
    if (msg.role === 'user') {
      items.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'tool') {
      items.push({
        type: 'function_call_output',
        call_id: msg.call_id ?? '',
        output: msg.content,
      });
    } else if (msg.role === 'assistant') {
      if (msg.content) {
        items.push({ role: 'assistant', content: msg.content });
      }
      for (const tc of msg.tool_calls ?? []) {
        items.push({
          type: 'function_call',
          call_id: tc.id,
          name: tc.name,
          arguments: tc.arguments,
        });
      }
    }
  }
  const effort =
    input.thinking === 'off'
      ? undefined
      : input.thinking === 'max' || input.thinking === 'xhigh'
        ? 'high'
        : input.thinking;
  return {
    model: input.model,
    instructions: input.system,
    input: items,
    store: false,
    stream: true,
    ...(effort ? { reasoning: { effort } } : {}),
    ...(input.tools.length > 0
      ? {
          tools: input.tools.map((t) => ({
            type: 'function',
            name: t.name,
            description: t.description,
            parameters: t.schema,
          })),
        }
      : {}),
  };
}

export function prepareSubscriptionRequest(
  provider: SubscriptionProviderId,
  input: ProviderInput,
  profile: ProviderProfile,
  maxOutputTokens = 16384,
): PreparedRequest {
  if (!Number.isSafeInteger(input.output_limit_bytes) || input.output_limit_bytes < 1) {
    throw new QuizsError('USAGE', 'Response byte limit must be a positive integer', 2);
  }
  const native =
    provider === 'claude-sub'
      ? prepareClaudeBody(input, maxOutputTokens)
      : prepareCodexBody(input);
  const body = canonicalJson(native);
  const bytes = Buffer.from(body, 'utf8');
  const hash = byteDigest(bytes);
  return freezeJson({
    body,
    body_digest: hash,
    ir_digest: digest('semantic-ir', input),
    native_digest: digest('native-payload', native),
    profile_digest: digest('profile', profile),
    stable_prefix_digest: input.stable_prefix_digest,
    count: { kind: 'exact', unit: 'http_body_bytes', value: bytes.length, input_digest: hash },
    response_byte_limit: input.output_limit_bytes,
    enforced_output_limit: maxOutputTokens,
    output_limit_unit: 'tokens',
    wire_observability: 'captured',
  });
}

export function parseClaudeMessagesSse(rawText: string, defaultModel: string): ProviderResponse {
  let model: string | null = defaultModel;
  let responseId = 'msg_sub';
  const texts: string[] = [];
  const blocks = new Map<number, { type: string; id?: string; name?: string; jsonParts: string[] }>();
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let stopReason: string | null = null;
  let streamError: string | null = null;

  const parser = createParser({
    onEvent(ev) {
      if (!ev.data || ev.data === '[DONE]') return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = (ev.event || (typeof parsed['type'] === 'string' ? parsed['type'] : '')) as string;
      if (type === 'error') {
        const err = parsed['error'] as Record<string, unknown> | undefined;
        streamError = typeof err?.['message'] === 'string' ? err['message'] : 'Stream error';
        return;
      }
      if (type === 'message_start') {
        const msg = parsed['message'] as Record<string, unknown> | undefined;
        if (typeof msg?.['id'] === 'string') responseId = msg['id'];
        if (typeof msg?.['model'] === 'string' && msg['model'].length > 0) model = msg['model'];
        const u = msg?.['usage'] as Record<string, unknown> | undefined;
        if (typeof u?.['input_tokens'] === 'number') inputTokens = u['input_tokens'];
        if (typeof u?.['cache_read_input_tokens'] === 'number') cacheRead = u['cache_read_input_tokens'];
        if (typeof u?.['cache_creation_input_tokens'] === 'number') cacheWrite = u['cache_creation_input_tokens'];
        if (typeof u?.['output_tokens'] === 'number') outputTokens = u['output_tokens'];
      } else if (type === 'content_block_start') {
        const idx = typeof parsed['index'] === 'number' ? parsed['index'] : blocks.size;
        const cb = parsed['content_block'] as Record<string, unknown> | undefined;
        const cbType = typeof cb?.['type'] === 'string' ? cb['type'] : 'text';
        if (cbType === 'tool_use') {
          blocks.set(idx, {
            type: 'tool_use',
            id: typeof cb?.['id'] === 'string' ? cb['id'] : `tool_${idx}`,
            name: typeof cb?.['name'] === 'string' ? cb['name'] : '',
            jsonParts: [],
          });
        } else {
          blocks.set(idx, { type: cbType, jsonParts: [] });
          if (typeof cb?.['text'] === 'string' && cb['text'].length > 0) {
            texts.push(cb['text']);
          }
        }
      } else if (type === 'content_block_delta') {
        const idx = typeof parsed['index'] === 'number' ? parsed['index'] : 0;
        const delta = parsed['delta'] as Record<string, unknown> | undefined;
        const dType = typeof delta?.['type'] === 'string' ? delta['type'] : '';
        if (dType === 'text_delta' && typeof delta?.['text'] === 'string') {
          texts.push(delta['text']);
        } else if (dType === 'input_json_delta' && typeof delta?.['partial_json'] === 'string') {
          const blk = blocks.get(idx);
          if (blk) blk.jsonParts.push(delta['partial_json']);
        }
      } else if (type === 'message_delta') {
        const delta = parsed['delta'] as Record<string, unknown> | undefined;
        if (typeof delta?.['stop_reason'] === 'string') stopReason = delta['stop_reason'];
        const u = parsed['usage'] as Record<string, unknown> | undefined;
        if (typeof u?.['output_tokens'] === 'number') outputTokens = u['output_tokens'];
      }
    },
  });
  parser.feed(rawText);

  if (streamError !== null) {
    throw new ProviderFailure('UPSTREAM', streamError, 4, 'unknown');
  }

  const toolCalls: ToolCall[] = [];
  for (const [, blk] of [...blocks.entries()].sort((a, b) => a[0] - b[0])) {
    if (blk.type === 'tool_use' && blk.id && blk.name) {
      toolCalls.push({
        id: blk.id,
        name: blk.name,
        arguments: blk.jsonParts.join('') || '{}',
      });
    }
  }

  const complete = stopReason !== 'max_tokens';
  const totalInput = inputTokens + cacheRead + cacheWrite;
  const usage: UsageObservation[] = [
    {
      observation_id: digest('claude-sub-usage', { responseId, totalInput, outputTokens, cacheRead, cacheWrite }),
      counter_epoch: responseId,
      mode: 'final',
      total_input: totalInput,
      cache_read: cacheRead,
      cache_write: cacheWrite,
      output: outputTokens,
      reasoning: null,
      cost_microusd: null,
    },
  ];

  return {
    model,
    thinking: null,
    text: texts.join(''),
    tool_calls: toolCalls,
    usage,
    complete,
  };
}

export function parseCodexResponsesSse(rawText: string, defaultModel: string): ProviderResponse {
  let model: string | null = defaultModel;
  let responseId = 'resp_codex';
  const texts: string[] = [];
  const fnCalls = new Map<string, { id: string; name: string; args: string[] }>();
  const fnOrder: string[] = [];
  const chatCalls = new Map<number, { id: string; name: string; args: string[] }>();
  let totalInput: number | null = null;
  let outputTokens: number | null = null;
  let cacheRead: number | null = null;
  let reasoningTokens: number | null = null;
  let complete = false;
  let explicitIncomplete = false;
  let streamError: string | null = null;

  const ensureFn = (key: string, id?: string, name?: string) => {
    let entry = fnCalls.get(key);
    if (!entry) {
      entry = { id: id || key, name: name || '', args: [] };
      fnCalls.set(key, entry);
      fnOrder.push(key);
    } else {
      if (id) entry.id = id;
      if (name) entry.name = name;
    }
    return entry;
  };

  const parser = createParser({
    onEvent(ev) {
      if (!ev.data) return;
      if (ev.data === '[DONE]') {
        complete = true;
        return;
      }
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = (ev.event || (typeof parsed['type'] === 'string' ? parsed['type'] : '')) as string;
      if (type === 'error' || type === 'response.failed') {
        const err = parsed['error'] as Record<string, unknown> | undefined;
        streamError = typeof err?.['message'] === 'string' ? err['message'] : 'Codex stream error';
        return;
      }
      if (type === 'response.created' || type === 'response.completed') {
        const resp = (parsed['response'] as Record<string, unknown> | undefined) ?? parsed;
        if (typeof resp['id'] === 'string') responseId = resp['id'];
        if (typeof resp['model'] === 'string' && resp['model'].length > 0) model = resp['model'];
        if (type === 'response.completed') {
          if (resp['status'] === 'incomplete') {
            explicitIncomplete = true;
            complete = false;
          } else {
            complete = true;
          }
          const output = Array.isArray(resp['output']) ? resp['output'] : [];
          for (const item of output) {
            if (!item || typeof item !== 'object') continue;
            const rec = item as Record<string, unknown>;
            if (rec['type'] === 'function_call') {
              const callId = typeof rec['call_id'] === 'string' ? rec['call_id'] : typeof rec['id'] === 'string' ? rec['id'] : '';
              const name = typeof rec['name'] === 'string' ? rec['name'] : '';
              const args = typeof rec['arguments'] === 'string' ? rec['arguments'] : '';
              if (callId) {
                const entry = ensureFn(callId, callId, name);
                if (entry.args.length === 0 && args) entry.args.push(args);
              }
            }
          }
          const u = resp['usage'] as Record<string, unknown> | undefined;
          if (u) {
            if (typeof u['input_tokens'] === 'number') totalInput = u['input_tokens'];
            if (typeof u['output_tokens'] === 'number') outputTokens = u['output_tokens'];
            const inDetails = u['input_tokens_details'] as Record<string, unknown> | undefined;
            if (typeof inDetails?.['cached_tokens'] === 'number') cacheRead = inDetails['cached_tokens'];
            const outDetails = u['output_tokens_details'] as Record<string, unknown> | undefined;
            if (typeof outDetails?.['reasoning_tokens'] === 'number') reasoningTokens = outDetails['reasoning_tokens'];
          }
        }
        return;
      }
      if (type === 'response.output_text.delta' && typeof parsed['delta'] === 'string') {
        texts.push(parsed['delta']);
        return;
      }
      if (type === 'response.output_item.added' || type === 'response.output_item.done') {
        const item = parsed['item'] as Record<string, unknown> | undefined;
        if (item?.['type'] === 'function_call') {
          const itemId = typeof item['id'] === 'string' ? item['id'] : '';
          const callId = typeof item['call_id'] === 'string' ? item['call_id'] : itemId;
          const name = typeof item['name'] === 'string' ? item['name'] : '';
          if (callId || itemId) {
            const entry = ensureFn(itemId || callId, callId, name);
            if (type === 'response.output_item.done' && typeof item['arguments'] === 'string' && entry.args.length === 0) {
              entry.args.push(item['arguments']);
            }
          }
        }
        return;
      }
      if (type === 'response.function_call_arguments.delta') {
        const key =
          typeof parsed['item_id'] === 'string'
            ? parsed['item_id']
            : typeof parsed['call_id'] === 'string'
              ? parsed['call_id']
              : '';
        if (key && typeof parsed['delta'] === 'string') {
          ensureFn(key).args.push(parsed['delta']);
        }
        return;
      }
      // Fallback: OpenAI Chat Completions SSE chunks (if a loopback test emits chat.completion.chunk)
      if (Array.isArray(parsed['choices']) && parsed['choices'].length > 0) {
        if (typeof parsed['id'] === 'string') responseId = parsed['id'];
        if (typeof parsed['model'] === 'string' && parsed['model'].length > 0) model = parsed['model'];
        const choice = parsed['choices'][0] as Record<string, unknown>;
        const delta = choice['delta'] as Record<string, unknown> | undefined;
        if (typeof delta?.['content'] === 'string') texts.push(delta['content']);
        if (Array.isArray(delta?.['tool_calls'])) {
          for (const tc of delta['tool_calls']) {
            if (!tc || typeof tc !== 'object') continue;
            const rec = tc as Record<string, unknown>;
            const idx = typeof rec['index'] === 'number' ? rec['index'] : 0;
            let entry = chatCalls.get(idx);
            if (!entry) {
              entry = { id: typeof rec['id'] === 'string' ? rec['id'] : `call_${idx}`, name: '', args: [] };
              chatCalls.set(idx, entry);
            }
            const fn = rec['function'] as Record<string, unknown> | undefined;
            if (typeof fn?.['name'] === 'string') entry.name += fn['name'];
            if (typeof fn?.['arguments'] === 'string') entry.args.push(fn['arguments']);
          }
        }
        if (typeof choice['finish_reason'] === 'string') {
          if (choice['finish_reason'] === 'length') {
            explicitIncomplete = true;
            complete = false;
          } else {
            complete = true;
          }
        }
        const u = parsed['usage'] as Record<string, unknown> | undefined;
        if (u) {
          if (typeof u['prompt_tokens'] === 'number') totalInput = u['prompt_tokens'];
          if (typeof u['completion_tokens'] === 'number') outputTokens = u['completion_tokens'];
        }
      }
    },
  });
  parser.feed(rawText);

  if (streamError !== null) {
    throw new ProviderFailure('UPSTREAM', streamError, 4, 'unknown');
  }

  const toolCalls: ToolCall[] = [];
  for (const key of fnOrder) {
    const entry = fnCalls.get(key)!;
    if (entry.name) {
      toolCalls.push({ id: entry.id, name: entry.name, arguments: entry.args.join('') || '{}' });
    }
  }
  for (const [, entry] of [...chatCalls.entries()].sort((a, b) => a[0] - b[0])) {
    if (entry.name) {
      toolCalls.push({ id: entry.id, name: entry.name, arguments: entry.args.join('') || '{}' });
    }
  }

  const usage: UsageObservation[] =
    totalInput !== null || outputTokens !== null
      ? [
          {
            observation_id: digest('codex-sub-usage', { responseId, totalInput, outputTokens, cacheRead, reasoningTokens }),
            counter_epoch: responseId,
            mode: 'final',
            total_input: totalInput,
            cache_read: cacheRead,
            cache_write: null,
            output: outputTokens,
            reasoning: reasoningTokens,
            cost_microusd: null,
          },
        ]
      : [];

  return {
    model,
    thinking: null,
    text: texts.join(''),
    tool_calls: toolCalls,
    usage,
    complete: !explicitIncomplete && (complete || texts.length > 0 || toolCalls.length > 0),
  };
}

function validateSubscriptionEndpoint(endpoint: string, allowLoopback: boolean): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new QuizsError('USAGE', 'Invalid subscription endpoint URL', 2);
  }
  if (url.protocol === 'https:') return url.href;
  if (
    allowLoopback &&
    url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost')
  ) {
    return url.href;
  }
  throw new QuizsError('USAGE', 'Subscription endpoint must be HTTPS (or localhost loopback in test mode)', 2);
}

export async function postSubscriptionSse(
  input: SubscriptionTransportInput,
  allowLoopback = false,
): Promise<ProviderResponse> {
  const target = validateSubscriptionEndpoint(input.endpoint, allowLoopback);
  validateSecret(input.access_token);
  input.guard.register(input.access_token);
  input.guard.assertSafe(input.prepared);

  if (input.signal.aborted) {
    throw new ProviderFailure('CANCELLED', 'Request cancelled before dispatch', 5, 'not_sent');
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${input.access_token}`,
    'Content-Type': 'application/json; charset=utf-8',
    Accept: 'text/event-stream',
    ...(input.provider === 'claude-sub'
      ? {
          'anthropic-version': '2023-06-01',
          'anthropic-beta': 'oauth-2025-04-20',
        }
      : {}),
  };

  let res: Response;
  try {
    res = await fetch(target, {
      method: 'POST',
      headers,
      body: input.prepared.body,
      signal: input.signal,
    });
  } catch (err) {
    if (input.signal.aborted) {
      throw new ProviderFailure('CANCELLED', 'Subscription request cancelled', 5, 'not_sent');
    }
    throw new ProviderFailure(
      'UPSTREAM_CONNECTION',
      err instanceof Error ? err.message : 'Subscription connection failed',
      4,
      'not_sent',
    );
  }

  const rawBytes = Buffer.from(await res.arrayBuffer());
  if (rawBytes.byteLength > input.prepared.response_byte_limit) {
    throw new ProviderFailure(
      'UPSTREAM',
      `Subscription response exceeded byte limit (${rawBytes.byteLength} > ${input.prepared.response_byte_limit})`,
      4,
      'unknown',
    );
  }
  input.guard.assertSafe(rawBytes);

  const evidence: TransportEvidence = {
    transport: target.startsWith('https://') ? 'https_sse' : 'http_sse',
    endpoint_digest: digest('endpoint', target),
    sent_body_digest: input.prepared.body_digest,
    response_body_digest: createHash('sha256').update(rawBytes).digest('hex'),
    response_bytes: rawBytes.byteLength,
    http_status: res.status,
    protocol_completed: res.status === 200,
  };

  if (res.status !== 200) {
    const errorClass =
      res.status === 401 || res.status === 403
        ? 'AUTH'
        : res.status === 402
          ? 'QUOTA'
          : res.status === 429 || res.status === 529
            ? 'RATE_LIMIT'
            : res.status === 408 || res.status === 504
              ? 'TIMEOUT'
              : 'UPSTREAM';
    const retry = retryAt(res.headers.get('retry-after') ?? undefined);
    return {
      model: null,
      text: '',
      tool_calls: [],
      usage: [],
      complete: true,
      error: {
        class: errorClass,
        retry_at: retry,
        provider_code: `HTTP_${res.status}`,
        retry_at_source: retry === null ? 'unknown' : 'http_header',
      },
      transport_evidence: evidence,
    };
  }

  const text = rawBytes.toString('utf8');
  const parsed =
    input.provider === 'claude-sub'
      ? parseClaudeMessagesSse(text, input.model)
      : parseCodexResponsesSse(text, input.model);
  input.guard.assertSafe(parsed);
  return { ...parsed, transport_evidence: evidence };
}

export const SUBSCRIPTION_RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 529, 502, 503, 504]);

export interface SubscriptionRetryPolicy {
  readonly maxRetries?: number | undefined;
  readonly baseDelayMs?: number | undefined;
  readonly maxDelayMs?: number | undefined;
  readonly sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

export const DEFAULT_SUBSCRIPTION_RETRY_POLICY = Object.freeze({
  maxRetries: 3,
  baseDelayMs: 500,
  maxDelayMs: 15_000,
});

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent'));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolveSleep, rejectSleep) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      rejectSleep(new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolveSleep();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryableHttpStatus(response: ProviderResponse): number | null {
  if (!response.error) return null;
  const fromEvidence = response.transport_evidence?.http_status;
  if (typeof fromEvidence === 'number') {
    return SUBSCRIPTION_RETRYABLE_STATUSES.has(fromEvidence) ? fromEvidence : null;
  }
  const code = response.error.provider_code;
  if (typeof code === 'string') {
    const match = /^HTTP_(\d{3})$/.exec(code);
    if (match) {
      const status = Number(match[1]);
      return SUBSCRIPTION_RETRYABLE_STATUSES.has(status) ? status : null;
    }
  }
  return null;
}

export interface SubscriptionProviderOptions {
  provider: SubscriptionProviderId;
  accountId: string;
  model: string;
  stateDirectory: string;
  vault?: CredentialVault | undefined;
  accountStore?: AccountStore | undefined;
  guard: SecretGuard;
  oauthDriver?: OAuthDriver | undefined;
  transport?: SubscriptionTransport | undefined;
  loopbackEndpoint?: string | undefined;
  testMode?: boolean | undefined;
  concurrencyLimit?: number | undefined;
  queueTimeoutMs?: number | undefined;
  profile?: ProviderProfile | undefined;
  plan?: Partial<LivePlan> | undefined;
  retryPolicy?: SubscriptionRetryPolicy | undefined;
}

function parseAccountSecret(raw: string): AccountSecretPayload {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const accessToken =
        typeof obj['access_token'] === 'string' && obj['access_token'].length > 0
          ? obj['access_token']
          : typeof obj['setup_token'] === 'string' && obj['setup_token'].length > 0
            ? obj['setup_token']
            : null;
      if (accessToken) {
        return {
          access_token: accessToken,
          ...(typeof obj['refresh_token'] === 'string' && obj['refresh_token'].length > 0
            ? { refresh_token: obj['refresh_token'] }
            : {}),
          token_type: typeof obj['token_type'] === 'string' ? obj['token_type'] : 'Bearer',
          ...(typeof obj['expires_at'] === 'string' ? { expires_at: obj['expires_at'] } : {}),
          ...(typeof obj['setup_token'] === 'string' ? { setup_token: obj['setup_token'] } : {}),
        };
      }
    } catch {
      // Fall through
    }
  }
  return { access_token: raw, token_type: 'Bearer' };
}

export class SubscriptionProvider implements ProviderAdapter {
  readonly profile: ProviderProfile;
  readonly provenance: JsonObject;
  readonly providerId: SubscriptionProviderId;
  readonly accountId: string;
  readonly credentialRef: string;
  readonly queueTimeoutMs: number;
  readonly stateDirectory: string;
  readonly endpoint: string;
  #secret: AccountSecretPayload;
  #guard: SecretGuard;
  #transport: SubscriptionTransport;
  #retryPolicy: {
    readonly maxRetries: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
    readonly now: () => number;
  };
  #closed = false;

  private constructor(
    options: SubscriptionProviderOptions,
    profile: ProviderProfile,
    secret: AccountSecretPayload,
    endpoint: string,
    transport: SubscriptionTransport,
  ) {
    this.providerId = options.provider;
    this.accountId = options.accountId;
    this.credentialRef = accountCredentialRef(options.accountId);
    this.profile = freezeJson(profile);
    this.stateDirectory = resolve(options.stateDirectory);
    this.queueTimeoutMs =
      options.queueTimeoutMs ??
      options.plan?.queue_timeout_ms ??
      SUBSCRIPTION_ROUTES[options.provider].defaultQueueTimeoutMs;
    this.endpoint = endpoint;
    this.#secret = secret;
    this.#guard = options.guard;
    this.#transport = transport;
    const baseDelayMs = Math.max(0, options.retryPolicy?.baseDelayMs ?? DEFAULT_SUBSCRIPTION_RETRY_POLICY.baseDelayMs);
    this.#retryPolicy = {
      maxRetries: Math.max(0, options.retryPolicy?.maxRetries ?? DEFAULT_SUBSCRIPTION_RETRY_POLICY.maxRetries),
      baseDelayMs,
      maxDelayMs: Math.max(baseDelayMs, options.retryPolicy?.maxDelayMs ?? DEFAULT_SUBSCRIPTION_RETRY_POLICY.maxDelayMs),
      sleep: options.retryPolicy?.sleep ?? abortableSleep,
      now: options.retryPolicy?.now ?? Date.now,
    };
    this.provenance = freezeJson({
      auth_mode: 'subscription',
      provider: this.providerId,
      account_id: this.accountId,
      credential_ref: this.credentialRef,
      protocol: this.profile.protocol,
      endpoint_digest: digest('endpoint', this.endpoint),
    });
    Object.freeze(this);
  }

  static async open(options: SubscriptionProviderOptions): Promise<SubscriptionProvider> {
    if (!isSubscriptionProviderId(options.provider)) {
      throw new QuizsError('UNSUPPORTED_PROVIDER', `Unsupported subscription provider: ${options.provider}`, 2);
    }
    const route = SUBSCRIPTION_ROUTES[options.provider];
    const ref = accountCredentialRef(options.accountId);
    const vault = options.vault ?? new CredentialVault();
    const accountStore = options.accountStore ?? new AccountStore({ vault });

    let secretPayload: AccountSecretPayload | undefined;
    await vault.use(ref, options.guard, (raw) => {
      secretPayload = parseAccountSecret(raw);
    });
    if (!secretPayload) {
      throw new QuizsError('CREDENTIAL_MISSING', `Subscription credential ${ref} is missing`, 2);
    }

    options.guard.register(secretPayload.access_token);
    if (secretPayload.refresh_token) options.guard.register(secretPayload.refresh_token);
    if (secretPayload.setup_token) options.guard.register(secretPayload.setup_token);

    if (secretPayload.expires_at && secretPayload.refresh_token) {
      const expMs = Date.parse(secretPayload.expires_at);
      if (Number.isFinite(expMs) && expMs <= Date.now() + 60_000) {
        const driver = options.oauthDriver ?? createOAuthDriver();
        const refreshed = await driver.refreshToken({
          provider: options.provider,
          account_id: options.accountId,
          refresh_token: secretPayload.refresh_token,
        });
        options.guard.register(refreshed.access_token);
        if (refreshed.refresh_token) options.guard.register(refreshed.refresh_token);
        secretPayload = {
          access_token: refreshed.access_token,
          ...(refreshed.refresh_token ? { refresh_token: refreshed.refresh_token } : {}),
          token_type: refreshed.token_type,
          ...(refreshed.expires_at ? { expires_at: refreshed.expires_at } : {}),
        };
        const existingRecord = await accountStore.get(options.accountId);
        if (existingRecord) {
          await accountStore.upsert(
            {
              ...existingRecord,
              updated_at: new Date().toISOString(),
              ...(refreshed.expires_at ? { expires_at: refreshed.expires_at } : {}),
            },
            secretPayload,
          );
        } else {
          await vault.set(ref, JSON.stringify(secretPayload));
        }
      }
    }

    const profile =
      options.profile ??
      makeSubscriptionProfile({
        provider: options.provider,
        accountId: options.accountId,
        model: options.model,
        concurrencyLimit: options.concurrencyLimit,
      });

    const allowLoopback = Boolean(options.loopbackEndpoint);
    const endpoint = options.loopbackEndpoint ?? options.plan?.endpoint ?? route.endpoint;
    validateSubscriptionEndpoint(endpoint, allowLoopback);

    const transport: SubscriptionTransport =
      options.transport ??
      ((input) => postSubscriptionSse(input, allowLoopback));

    options.guard.assertSafe({ profile, stateDirectory: options.stateDirectory, accountId: options.accountId });
    return new SubscriptionProvider(options, profile, secretPayload, endpoint, transport);
  }

  prepare(input: ProviderInput): PreparedRequest {
    if (this.#closed) throw new QuizsError('PROVIDER_CLOSED', 'Subscription provider has closed');
    const maxOutput = this.profile.output_limit_tokens ?? 16384;
    return prepareSubscriptionRequest(this.providerId, input, this.profile, maxOutput);
  }

  async complete(
    request: PreparedRequest,
    signal: AbortSignal,
    attempt?: ProviderAttemptContext,
  ): Promise<ProviderResponse> {
    if (this.#closed) throw new QuizsError('PROVIDER_CLOSED', 'Subscription provider has closed');
    validatePrepared(request, this.profile);
    this.#guard.assertSafe({ request, attempt });
    if (signal.aborted) {
      throw new ProviderFailure('CANCELLED', 'Turn cancelled before subscription dispatch', 5, 'not_sent');
    }
    let retryCount = 0;
    while (true) {
      const response = await this.#transport({
        provider: this.providerId,
        account_id: this.accountId,
        endpoint: this.endpoint,
        prepared: request,
        access_token: this.#secret.access_token,
        guard: this.#guard,
        signal,
        model: this.profile.model,
      });
      this.#guard.assertSafe(response);
      const retryStatus = retryableHttpStatus(response);
      if (retryStatus === null || retryCount >= this.#retryPolicy.maxRetries) {
        return response;
      }
      if (signal.aborted) {
        throw new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent');
      }
      let delayMs = Math.min(this.#retryPolicy.maxDelayMs, this.#retryPolicy.baseDelayMs * Math.pow(2, retryCount));
      if (response.error?.retry_at) {
        const retryAtMs = Date.parse(response.error.retry_at);
        if (Number.isFinite(retryAtMs)) {
          delayMs = Math.min(this.#retryPolicy.maxDelayMs, Math.max(0, retryAtMs - this.#retryPolicy.now()));
        }
      }
      await this.#retryPolicy.sleep(delayMs, signal);
      if (signal.aborted) {
        throw new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent');
      }
      retryCount += 1;
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#secret = { access_token: '', token_type: 'Bearer' };
  }
}
