import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ALL_ACCOUNT_PROVIDER_IDS } from '@themis/quizs-auth/account-registry';
import { AccountStore } from '@themis/quizs-auth/accounts';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { digest } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { ProviderInput, ProviderResponse } from '@themis/quizs-contracts/provider';
import { makeDeepSeekProfile } from '@themis/quizs-providers/deepseek';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { loopbackEndpoint, retryAt } from '@themis/quizs-providers/http-transport';
import { assertLivePlan } from '@themis/quizs-providers/live-plan';
import { isSubscriptionProfile } from '@themis/quizs-providers/live-route';
import {
  isKnownModelId,
  isKnownProviderId,
  listAllProviders,
  listProviders,
  listSubscriptionProviders,
} from '@themis/quizs-providers/registry';
import { SseResponseDecoder } from '@themis/quizs-providers/sse-response';
import {
  SUBSCRIPTION_ROUTES,
  SubscriptionProvider,
  copilotSessionExchange,
  makeSubscriptionProfile,
  normalizeQwenResourceEndpoint,
  parseClaudeMessagesSse,
  parseCodexResponsesSse,
  parseGeminiCodeAssistSse,
  parseOpenAiChatSse,
  postSubscriptionSse,
  prepareGeminiCodeAssistBody,
  prepareOpenAiChatBody,
  prepareSubscriptionRequest,
  probeProviderEndpoint,
  resolveEndpointForProtocol,
  resolveModelsEndpointForProtocol,
} from '@themis/quizs-providers/subscription-routes';

function makeInput(model: string): ProviderInput {
  return {
    model,
    thinking: 'high',
    system: 'Unit test system prompt',
    tools: [
      {
        name: 'mail_send',
        effect: 'write',
        description: 'Deliver result',
        schema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
      },
    ],
    messages: [{ role: 'user', content: 'hello' }],
    output_limit_bytes: 65_536,
    stable_prefix_digest: digest('unit-prefix', model),
  };
}

describe('@themis/quizs-providers unit suite', () => {
  test('registry lists providers and isKnownProviderId accepts all 15 account IDs, runtime IDs, profile IDs, and *-api/custom aliases', () => {
    const api = listProviders();
    const subs = listSubscriptionProviders();
    expect(api.map((p) => p.provider)).toEqual(['stepfun', 'deepseek', 'minimax', 'glm']);
    expect(subs.map((p) => p.provider)).toEqual([...ALL_ACCOUNT_PROVIDER_IDS]);
    expect(subs).toHaveLength(15);
    expect(listAllProviders().api_providers).toHaveLength(4);

    for (const id of [
      ...ALL_ACCOUNT_PROVIDER_IDS,
      'openai',
      'anthropic',
      'deepseek',
      'stepfun',
      'stepfun-cn-step-plan',
      'minimax',
      'minimax-m-plan',
      'glm',
      'glm-coding-plan',
      'custom',
      'openai-compatible',
      'anthropic-compatible',
    ]) {
      expect(isKnownProviderId(id), id).toBe(true);
    }
    expect(isKnownProviderId('unknown-provider')).toBe(false);
    expect(isKnownProviderId('')).toBe(false);

    expect(isKnownModelId('deepseek-flash')).toBe(true);
    expect(isKnownModelId('claude-sonnet-4-20250514')).toBe(true);
    expect(isKnownModelId('gpt-5-codex')).toBe(true);
    expect(isKnownModelId('gemini-2.5-pro')).toBe(true);
    expect(isKnownModelId('qwen3-coder-plus')).toBe(true);
    expect(isKnownModelId('gpt-4o')).toBe(true);
    expect(isKnownModelId('totally-unknown-model-xyz')).toBe(false);
  });

  test('FakeProvider prepares and replays fixture responses and rejects exhaustion', async () => {
    const provider = new FakeProvider({
      schema_version: 'quizs.fake.v1',
      responses: [{ model: 'fake-v1', text: 'ok-1', thinking: 'high' }],
    });
    const prepared = provider.prepare(makeInput('fake-v1'));
    const res = await provider.complete(prepared, new AbortController().signal);
    expect(res.text).toBe('ok-1');
    expect(res.complete).toBe(true);
    await expect(provider.complete(prepared, new AbortController().signal)).rejects.toThrow(QuizsError);
  });

  test('SseResponseDecoder decodes text, tool calls, and enforces limits & framing', () => {
    const decoder = new SseResponseDecoder(65_536);
    const stream = [
      'event: start\ndata: {"model":"m1","thinking":"high"}\n\n',
      'event: text_delta\ndata: {"text":"hello "}\n\n',
      'event: text_delta\ndata: {"text":"world"}\n\n',
      'event: tool_call_delta\ndata: {"index":0,"id":"c1","name":"read","arguments":"{\\"path\\":"}\n\n',
      'event: tool_call_delta\ndata: {"index":0,"arguments":"\\"a.ts\\"}"}\n\n',
      'event: end\ndata: {"finish_reason":"tool_calls"}\n\n',
    ].join('');
    decoder.feed(Buffer.from(stream, 'utf8'));
    const parsed = decoder.finish();
    expect(parsed.model).toBe('m1');
    expect(parsed.text).toBe('hello world');
    expect(parsed.tool_calls).toEqual([{ id: 'c1', name: 'read', arguments: '{"path":"a.ts"}' }]);

    const tiny = new SseResponseDecoder(16);
    expect(() => tiny.feed(Buffer.from('event: start\ndata: {"model":"too-long"}\n\n', 'utf8'))).toThrow(QuizsError);
  });

  test('loopbackEndpoint and retryAt validate URLs and Retry-After headers', () => {
    expect(loopbackEndpoint('http://127.0.0.1:8080/sse')).toBe('http://127.0.0.1:8080/sse');
    expect(() => loopbackEndpoint('https://127.0.0.1:8080/sse')).toThrow(QuizsError);
    expect(() => loopbackEndpoint('http://example.com/sse')).toThrow(QuizsError);

    expect(retryAt('5')).not.toBeNull();
    expect(retryAt('Mon, 14 Dec 2026 12:00:00 GMT')).toBe('2026-12-14T12:00:00.000Z');
    expect(retryAt('invalid')).toBeNull();
  });

  test('Claude/Codex SSE parsers, HTTP 529 RATE_LIMIT classification, and SubscriptionProvider retry/backoff policy', async () => {
    const claudeSse = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","model":"claude-sonnet-4-20250514","usage":{"input_tokens":12,"output_tokens":3}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Hi"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":8}}\n\n',
    ].join('');
    const parsedClaude = parseClaudeMessagesSse(claudeSse, 'claude-sonnet-4-20250514');
    expect(parsedClaude.text).toBe('Hi');
    expect(parsedClaude.complete).toBe(true);

    const codexSse = [
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Codex OK"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"r1","model":"gpt-5-codex","status":"completed","output":[],"usage":{"input_tokens":20,"output_tokens":5}}}\n\n',
    ].join('');
    const parsedCodex = parseCodexResponsesSse(codexSse, 'gpt-5-codex');
    expect(parsedCodex.text).toBe('Codex OK');
    expect(parsedCodex.complete).toBe(true);

    // HTTP 529 classified as RATE_LIMIT via loopback server
    const server = createServer((_req, res) => {
      res.writeHead(529, { 'Content-Type': 'application/json', 'Retry-After': '3' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error' } }));
    });
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
    const port = (server.address() as AddressInfo).port;
    const tmp = mkdtempSync(join(tmpdir(), 'quizs-providers-sub-'));
    try {
      const profile = makeSubscriptionProfile({
        provider: 'claude-sub',
        accountId: 'sub-529',
        model: 'claude-sonnet-4-20250514',
      });
      const prepared = prepareSubscriptionRequest('claude-sub', makeInput('claude-sonnet-4-20250514'), profile);
      const res529 = await postSubscriptionSse(
        {
          provider: 'claude-sub',
          account_id: 'sub-529',
          endpoint: `http://127.0.0.1:${port}/v1/messages`,
          prepared,
          access_token: 'themis_stub_atok_529_test_123456',
          guard: new SecretGuard(),
          signal: new AbortController().signal,
          model: 'claude-sonnet-4-20250514',
        },
        true,
      );
      expect(res529.error?.class).toBe('RATE_LIMIT');
      expect(res529.error?.provider_code).toBe('HTTP_529');
      expect(res529.error?.retry_at_source).toBe('http_header');

      // SubscriptionProvider retries 429, 529, 502, 503 with Retry-After + exponential backoff + AbortSignal
      const store = new AccountStore({ configHome: tmp });
      await store.upsert(
        {
          account_id: 'retry-acct',
          provider: 'claude-sub',
          auth_mode: 'setup_token',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          access_token: 'themis_stub_atok_retry_acct_123456',
          token_type: 'Bearer',
        },
      );

      const nowMs = Date.UTC(2026, 11, 14, 12, 0, 0);
      const sleepDelays: number[] = [];
      let callCount = 0;
      const scripted: ProviderResponse[] = [
        {
          model: null,
          text: '',
          tool_calls: [],
          usage: [],
          complete: true,
          error: {
            class: 'RATE_LIMIT',
            retry_at: new Date(nowMs + 1200).toISOString(),
            provider_code: 'HTTP_429',
            retry_at_source: 'http_header',
          },
        },
        {
          model: null,
          text: '',
          tool_calls: [],
          usage: [],
          complete: true,
          error: { class: 'RATE_LIMIT', retry_at: null, provider_code: 'HTTP_529', retry_at_source: 'unknown' },
        },
        {
          model: null,
          text: '',
          tool_calls: [],
          usage: [],
          complete: true,
          error: { class: 'UPSTREAM', retry_at: null, provider_code: 'HTTP_503', retry_at_source: 'unknown' },
        },
        {
          model: 'claude-sonnet-4-20250514',
          thinking: null,
          text: 'Recovered after retries',
          tool_calls: [],
          usage: [],
          complete: true,
        },
      ];

      const subProvider = await SubscriptionProvider.open({
        provider: 'claude-sub',
        accountId: 'retry-acct',
        model: 'claude-sonnet-4-20250514',
        stateDirectory: join(tmp, 'state'),
        accountStore: store,
        vault: store.vault,
        guard: new SecretGuard(),
        retryPolicy: {
          maxRetries: 3,
          baseDelayMs: 100,
          maxDelayMs: 5_000,
          now: () => nowMs,
          sleep: async (ms) => {
            sleepDelays.push(ms);
          },
        },
        transport: async () => scripted[callCount++]!,
      });
      try {
        const req = subProvider.prepare(makeInput('claude-sonnet-4-20250514'));
        const okRes = await subProvider.complete(req, new AbortController().signal);
        expect(okRes.text).toBe('Recovered after retries');
        expect(callCount).toBe(4);
        // attempt 0 -> Retry-After 1200ms; attempt 1 -> 100*2^1 = 200ms; attempt 2 -> 100*2^2 = 400ms
        expect(sleepDelays).toEqual([1200, 200, 400]);
      } finally {
        subProvider.close();
      }

      // AbortSignal cancels during retry backoff
      const ac = new AbortController();
      const abortProvider = await SubscriptionProvider.open({
        provider: 'claude-sub',
        accountId: 'retry-acct',
        model: 'claude-sonnet-4-20250514',
        stateDirectory: join(tmp, 'state'),
        accountStore: store,
        vault: store.vault,
        guard: new SecretGuard(),
        retryPolicy: {
          maxRetries: 3,
          baseDelayMs: 100,
          maxDelayMs: 5_000,
          sleep: async (_ms, sig) => {
            ac.abort();
            if (sig?.aborted) throw new QuizsError('CANCELLED', 'aborted', 5);
          },
        },
        transport: async () => ({
          model: null,
          text: '',
          tool_calls: [],
          usage: [],
          complete: true,
          error: { class: 'UPSTREAM', retry_at: null, provider_code: 'HTTP_502', retry_at_source: 'unknown' },
        }),
      });
      try {
        const req = abortProvider.prepare(makeInput('claude-sonnet-4-20250514'));
        await expect(abortProvider.complete(req, ac.signal)).rejects.toMatchObject({ errorClass: 'CANCELLED' });
      } finally {
        abortProvider.close();
      }
    } finally {
      await new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      });
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('INV-09 audit regressions: Codex incomplete SSE stays complete=false and postSubscriptionSse enforces response_byte_limit', async () => {
    const incompleteCodexSse = [
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta","delta":"partial output"}',
      '',
      'event: response.output_item.added',
      'data: {"type":"response.output_item.added","item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"mail_send"}}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_1","delta":"{\\"summary\\":\\"trunc"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{"id":"resp_inc","model":"gpt-5.3-codex","status":"incomplete","output":[]}}',
      '',
      '',
    ].join('\n');
    const parsedIncomplete = parseCodexResponsesSse(incompleteCodexSse, 'gpt-5.3-codex');
    expect(parsedIncomplete.complete).toBe(false);
    expect(parsedIncomplete.text).toBe('partial output');
    expect(parsedIncomplete.tool_calls).toHaveLength(1);

    const chatLengthTruncated = [
      'data: {"id":"chat_1","model":"gpt-5.3-codex","choices":[{"index":0,"delta":{"content":"cut off"},"finish_reason":"length"}]}',
      '',
      '',
    ].join('\n');
    expect(parseCodexResponsesSse(chatLengthTruncated, 'gpt-5.3-codex').complete).toBe(false);

    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('x'.repeat(2048));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const profile = makeSubscriptionProfile({
        provider: 'claude-sub',
        accountId: 'sub-limit',
        model: 'claude-sonnet-4-20250514',
      });
      const prepared = {
        ...prepareSubscriptionRequest('claude-sub', makeInput('claude-sonnet-4-20250514'), profile),
        response_byte_limit: 512,
      };
      await expect(
        postSubscriptionSse(
          {
            provider: 'claude-sub',
            account_id: 'sub-limit',
            endpoint: `http://127.0.0.1:${port}/v1/messages`,
            model: 'claude-sonnet-4-20250514',
            prepared,
            access_token: 'themis_stub_atok_byte_limit_test_1234',
            guard: new SecretGuard(),
            signal: new AbortController().signal,
          },
          true,
        ),
      ).rejects.toMatchObject({ errorClass: 'UPSTREAM' });
    } finally {
      await new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      });
    }
  });

  test('All 14 account routes build valid profiles, prepared requests, and canonical HTTPS live plans', () => {
    for (const provider of ALL_ACCOUNT_PROVIDER_IDS) {
      const route = SUBSCRIPTION_ROUTES[provider];
      expect(route).toBeDefined();
      const model = route.defaultModels[0]!;
      const profile = makeSubscriptionProfile({
        provider,
        accountId: `acct-${provider}`,
        model,
      });
      expect(profile.id).toBe(provider);
      expect(profile.endpoint).toBe(route.endpoint);
      expect(profile.protocol).toBe(route.protocol);
      expect(isSubscriptionProfile(profile)).toBe(true);

      const prepared = prepareSubscriptionRequest(provider, makeInput(model), profile);
      expect(prepared.body.length).toBeGreaterThan(0);
      expect(prepared.count.unit).toBe('http_body_bytes');

      // Every route endpoint must satisfy strict canonical httpsEndpoint inside assertLivePlan
      expect(() =>
        assertLivePlan({
          schema_version: 'quizs.live-plan.v1',
          plan_id: `plan-${provider}`,
          purpose: 'qualified',
          endpoint: route.endpoint,
          model,
          credential_ref: `quizs:account:acct-${provider}`,
          account_partition: digest('acct', provider),
          authorization_digest: digest('auth', provider),
          expires_at_ms: Date.now() + 3600_000,
          max_requests: 4,
          max_attempts: 4,
          cost_policy: 'user_unbounded',
          max_cost_microusd: null,
          max_tool_calls: 32,
          max_input_bytes: 1024 * 1024,
          max_response_bytes: 2 * 1024 * 1024,
          max_object_bytes: 2 * 1024 * 1024,
          max_output_tokens: 16384,
          context_limit_tokens: route.contextLimitTokens,
          window_policy: 'accept_unverified_window',
          queue_timeout_ms: 10_000,
          turn_timeout_ms: 60_000,
          cache: { mode: 'automatic_prefix', max_ttl_seconds: null, max_storage_microusd: '0' },
        }),
      ).not.toThrow();
    }

    // Legacy LiveProvider DeepSeek profile must NOT be misclassified as a subscription profile
    const legacyDeepSeek = makeDeepSeekProfile({
      verifiedAt: '2026-01-01T00:00:00.000Z',
      validUntil: '2027-01-01T00:00:00.000Z',
    });
    expect(isSubscriptionProfile(legacyDeepSeek)).toBe(false);
  });

  test('prepareOpenAiChatBody / parseOpenAiChatSse parse text, tool_calls, usage, and enforce INV-09 length barrier', () => {
    const body = prepareOpenAiChatBody(makeInput('gpt-5'), 4096);
    expect(body['model']).toBe('gpt-5');
    expect(body['stream']).toBe(true);
    expect(body['max_tokens']).toBe(4096);
    expect(body['reasoning_effort']).toBe('high');

    const okStream = [
      'data: {"id":"chatcmpl_1","model":"gpt-5","choices":[{"index":0,"delta":{"content":"Working "},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_1","model":"gpt-5","choices":[{"index":0,"delta":{"content":"now","tool_calls":[{"index":0,"id":"call_oai_1","type":"function","function":{"name":"mail_send","arguments":"{\\"summary\\":"}}]},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_1","model":"gpt-5","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"done\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      'data: {"id":"chatcmpl_1","model":"gpt-5","choices":[],"usage":{"prompt_tokens":120,"completion_tokens":35,"prompt_tokens_details":{"cached_tokens":40},"completion_tokens_details":{"reasoning_tokens":10}}}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    const parsed = parseOpenAiChatSse(okStream, 'gpt-5');
    expect(parsed.complete).toBe(true);
    expect(parsed.model).toBe('gpt-5');
    expect(parsed.text).toBe('Working now');
    expect(parsed.tool_calls).toEqual([{ id: 'call_oai_1', name: 'mail_send', arguments: '{"summary":"done"}' }]);
    expect(parsed.usage).toHaveLength(1);
    expect(parsed.usage[0]).toMatchObject({
      total_input: 120,
      output: 35,
      cache_read: 40,
      reasoning: 10,
    });

    // INV-09: finish_reason === 'length' MUST set complete=false even with partial text, tool_calls, and [DONE]
    const truncatedStream = [
      'data: {"id":"chatcmpl_trunc","model":"gpt-5","choices":[{"index":0,"delta":{"content":"partial","tool_calls":[{"index":0,"id":"call_cut","type":"function","function":{"name":"mail_send","arguments":"{\\"summary\\":\\"cut"}}]},"finish_reason":"length"}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');
    const truncated = parseOpenAiChatSse(truncatedStream, 'gpt-5');
    expect(truncated.complete).toBe(false);
    expect(truncated.text).toBe('partial');
    expect(truncated.tool_calls).toHaveLength(1);
  });

  test('prepareGeminiCodeAssistBody / parseGeminiCodeAssistSse parse text, functionCall, usageMetadata, and enforce INV-09 MAX_TOKENS barrier', () => {
    const body = prepareGeminiCodeAssistBody(makeInput('gemini-2.5-pro'), 8192);
    expect(body['model']).toBe('gemini-2.5-pro');
    const innerReq = body['request'] as Record<string, unknown>;
    expect(innerReq['generationConfig']).toMatchObject({
      maxOutputTokens: 8192,
      thinkingConfig: { thinkingBudget: 8192 - 1 },
    });

    const okStream = [
      'data: {"response":{"responseId":"gem_1","modelVersion":"gemini-2.5-pro","candidates":[{"content":{"role":"model","parts":[{"text":"hidden thought","thought":true},{"text":"Gemini answer"}]}}]}}\n\n',
      'data: {"response":{"responseId":"gem_1","modelVersion":"gemini-2.5-pro","candidates":[{"content":{"role":"model","parts":[{"functionCall":{"id":"fc_gem_1","name":"mail_send","args":{"summary":"all set"}}}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":210,"candidatesTokenCount":45,"cachedContentTokenCount":30,"thoughtsTokenCount":12}}}\n\n',
    ].join('');
    const parsed = parseGeminiCodeAssistSse(okStream, 'gemini-2.5-pro');
    expect(parsed.complete).toBe(true);
    expect(parsed.model).toBe('gemini-2.5-pro');
    expect(parsed.text).toBe('Gemini answer');
    expect(parsed.tool_calls).toEqual([{ id: 'fc_gem_1', name: 'mail_send', arguments: '{"summary":"all set"}' }]);
    expect(parsed.usage).toHaveLength(1);
    expect(parsed.usage[0]).toMatchObject({
      total_input: 210,
      output: 45,
      cache_read: 30,
      reasoning: 12,
    });

    // INV-09: finishReason === 'MAX_TOKENS' MUST set complete=false even with partial text & functionCall
    const truncatedStream = [
      'data: {"response":{"responseId":"gem_cut","modelVersion":"gemini-2.5-pro","candidates":[{"content":{"role":"model","parts":[{"text":"cut text"},{"functionCall":{"name":"mail_send","args":{"summary":"partial"}}}]},"finishReason":"MAX_TOKENS"}]}}\n\n',
    ].join('');
    const truncated = parseGeminiCodeAssistSse(truncatedStream, 'gemini-2.5-pro');
    expect(truncated.complete).toBe(false);
    expect(truncated.text).toBe('cut text');
    expect(truncated.tool_calls).toHaveLength(1);
  });

  test('postSubscriptionSse sends x-api-key for anthropic-api (no oauth beta), Copilot headers & session exchange, Gemini ?alt=sse, and Qwen resource_url override', async () => {
    const captured: Array<{
      url: string;
      headers: Record<string, string | string[] | undefined>;
    }> = [];

    const server = createServer(async (req, res) => {
      for await (const _chunk of req) {
        // drain
      }
      captured.push({ url: req.url ?? '', headers: req.headers });
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      if (req.url?.startsWith('/anthropic')) {
        res.end(
          [
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_ant","model":"claude-sonnet-4-20250514","usage":{"input_tokens":10,"output_tokens":2}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Anthropic API OK"}}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}\n\n',
          ].join(''),
        );
        return;
      }
      if (req.url?.startsWith('/gemini')) {
        res.end(
          'data: {"response":{"responseId":"gem_loop","modelVersion":"gemini-2.5-pro","candidates":[{"content":{"role":"model","parts":[{"text":"Gemini SSE OK"}]},"finishReason":"STOP"}]}}\n\n',
        );
        return;
      }
      res.end(
        'data: {"id":"cop_1","model":"gpt-4o","choices":[{"index":0,"delta":{"content":"Copilot OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const tmp = mkdtempSync(join(tmpdir(), 'quizs-providers-all14-'));
    try {
      // 1. anthropic-api uses x-api-key, NO Authorization header, NO anthropic-beta oauth header
      const antProfile = makeSubscriptionProfile({
        provider: 'anthropic-api',
        accountId: 'ant-key-1',
        model: 'claude-sonnet-4-20250514',
      });
      const antPrepared = prepareSubscriptionRequest('anthropic-api', makeInput('claude-sonnet-4-20250514'), antProfile);
      const antRes = await postSubscriptionSse(
        {
          provider: 'anthropic-api',
          account_id: 'ant-key-1',
          endpoint: `http://127.0.0.1:${port}/anthropic/v1/messages`,
          prepared: antPrepared,
          access_token: 'sk-ant-api03-unit-test-secret-value-1234',
          guard: new SecretGuard(),
          signal: new AbortController().signal,
          model: 'claude-sonnet-4-20250514',
        },
        true,
      );
      expect(antRes.text).toBe('Anthropic API OK');
      expect(captured[0]!.headers['x-api-key']).toBe('sk-ant-api03-unit-test-secret-value-1234');
      expect(captured[0]!.headers['anthropic-version']).toBe('2023-06-01');
      expect(captured[0]!.headers['authorization']).toBeUndefined();
      expect(captured[0]!.headers['anthropic-beta']).toBeUndefined();

      // 2. copilot-oauth sends Copilot headers on loopback + copilotSessionExchange helper works
      const copProfile = makeSubscriptionProfile({
        provider: 'copilot-oauth',
        accountId: 'cop-1',
        model: 'gpt-4o',
      });
      const copPrepared = prepareSubscriptionRequest('copilot-oauth', makeInput('gpt-4o'), copProfile);
      const copRes = await postSubscriptionSse(
        {
          provider: 'copilot-oauth',
          account_id: 'cop-1',
          endpoint: `http://127.0.0.1:${port}/copilot/chat/completions`,
          prepared: copPrepared,
          access_token: 'themis_stub_atok_copilot_oauth_cop1_v1',
          guard: new SecretGuard(),
          signal: new AbortController().signal,
          model: 'gpt-4o',
        },
        true,
      );
      expect(copRes.text).toBe('Copilot OK');
      expect(captured[1]!.headers['authorization']).toBe('Bearer themis_stub_atok_copilot_oauth_cop1_v1');
      expect(captured[1]!.headers['editor-version']).toBe('vscode/1.99.0');
      expect(captured[1]!.headers['editor-plugin-version']).toBe('copilot-chat/0.26.0');
      expect(captured[1]!.headers['copilot-integration-id']).toBe('vscode-chat');

      const exchanged = await copilotSessionExchange({
        githubToken: 'gho_example_github_token_123456',
        fetchImpl: (async (url: string | URL, init?: RequestInit) => {
          expect(String(url)).toBe('https://api.github.com/copilot_internal/v2/token');
          const hdrs = init?.headers as Record<string, string>;
          expect(hdrs['Authorization']).toBe('token gho_example_github_token_123456');
          return new Response(
            JSON.stringify({
              token: 'tid=short_lived_copilot_bearer_123456',
              expires_at: 1800000000,
              endpoints: { api: 'https://api.individual.githubcopilot.com' },
            }),
            { status: 200 },
          );
        }) as unknown as typeof fetch,
      });
      expect(exchanged.token).toBe('tid=short_lived_copilot_bearer_123456');
      expect(exchanged.endpoint).toBe('https://api.individual.githubcopilot.com/chat/completions');
      expect(exchanged.expires_at).toBe(1800000000);

      // 3. gemini-oauth appends ?alt=sse at fetch time while keeping canonical route.endpoint clean
      const gemProfile = makeSubscriptionProfile({
        provider: 'gemini-oauth',
        accountId: 'gem-1',
        model: 'gemini-2.5-pro',
      });
      const gemPrepared = prepareSubscriptionRequest('gemini-oauth', makeInput('gemini-2.5-pro'), gemProfile);
      const gemRes = await postSubscriptionSse(
        {
          provider: 'gemini-oauth',
          account_id: 'gem-1',
          endpoint: `http://127.0.0.1:${port}/gemini/v1internal:streamGenerateContent`,
          prepared: gemPrepared,
          access_token: 'themis_stub_atok_gemini_oauth_gem1_v1',
          guard: new SecretGuard(),
          signal: new AbortController().signal,
          model: 'gemini-2.5-pro',
        },
        true,
      );
      expect(gemRes.text).toBe('Gemini SSE OK');
      expect(captured[2]!.url).toBe('/gemini/v1internal:streamGenerateContent?alt=sse');

      // 4. qwen-oauth honors secret.resource_url override in SubscriptionProvider.open
      expect(normalizeQwenResourceEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe(
        'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
      );
      expect(normalizeQwenResourceEndpoint('portal.qwen.ai')).toBe('https://portal.qwen.ai/v1/chat/completions');

      const store = new AccountStore({ configHome: tmp });
      await store.upsert(
        {
          account_id: 'qwen-custom-url',
          provider: 'qwen-oauth',
          auth_mode: 'device_code',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          access_token: 'themis_stub_atok_qwen_custom_123456',
          token_type: 'Bearer',
          resource_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        },
      );
      const seenEndpoints: string[] = [];
      const qwenProvider = await SubscriptionProvider.open({
        provider: 'qwen-oauth',
        accountId: 'qwen-custom-url',
        model: 'qwen3-coder-plus',
        stateDirectory: join(tmp, 'qwen-state'),
        accountStore: store,
        vault: store.vault,
        guard: new SecretGuard(),
        transport: async (input) => {
          seenEndpoints.push(input.endpoint);
          return {
            model: input.model,
            thinking: null,
            text: 'Qwen resource_url OK',
            tool_calls: [],
            usage: [],
            complete: true,
          };
        },
      });
      try {
        expect(qwenProvider.endpoint).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
        const req = qwenProvider.prepare(makeInput('qwen3-coder-plus'));
        const res = await qwenProvider.complete(req, new AbortController().signal);
        expect(res.text).toBe('Qwen resource_url OK');
        expect(seenEndpoints).toEqual(['https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions']);
      } finally {
        qwenProvider.close();
      }
    } finally {
      await new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      });
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('CC Switch custom base_url + api_format resolution, custom Anthropic x-api-key dispatch, and probeProviderEndpoint loopback tests', async () => {
    expect(resolveEndpointForProtocol('https://openrouter.ai/api/v1', 'openai.chat.v1')).toBe(
      'https://openrouter.ai/api/v1/chat/completions',
    );
    expect(resolveEndpointForProtocol('https://relay.example.com', 'openai.chat.v1')).toBe(
      'https://relay.example.com/v1/chat/completions',
    );
    expect(resolveEndpointForProtocol('https://relay.example.com', 'anthropic.messages.v1')).toBe(
      'https://relay.example.com/v1/messages',
    );
    expect(resolveEndpointForProtocol('https://relay.example.com/v1/messages', 'anthropic.messages.v1')).toBe(
      'https://relay.example.com/v1/messages',
    );
    expect(resolveModelsEndpointForProtocol('https://openrouter.ai/api/v1', 'openai.chat.v1')).toBe(
      'https://openrouter.ai/api/v1/models',
    );
    expect(resolveModelsEndpointForProtocol('https://api.anthropic.com', 'anthropic.messages.v1')).toBe(
      'https://api.anthropic.com/v1/models',
    );

    const tmp = mkdtempSync(join(tmpdir(), 'quizs-ccswitch-probe-'));
    const capturedHeaders: Array<{ url: string; xApiKey?: string | undefined; auth?: string | undefined; version?: string | undefined }> = [];
    const server = createServer((req, res) => {
      const reqUrl = req.url ?? '';
      capturedHeaders.push({
        url: reqUrl,
        xApiKey: typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : undefined,
        auth: typeof req.headers['authorization'] === 'string' ? req.headers['authorization'] : undefined,
        version: typeof req.headers['anthropic-version'] === 'string' ? req.headers['anthropic-version'] : undefined,
      });
      if (reqUrl === '/ok/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gpt-5' }, { id: 'deepseek-chat' }, { id: 'sk-ant-oat01-leaked-token-should-filter' }] }));
        return;
      }
      if (reqUrl === '/unauth/v1/models') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid API key' } }));
        return;
      }
      if (reqUrl === '/nomodels/v1/models') {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('Not Found');
        return;
      }
      if (reqUrl === '/anth/v1/messages') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(
          [
            'event: message_start',
            'data: {"type":"message_start","message":{"id":"msg_1","model":"claude-sonnet-4-20250514","usage":{"input_tokens":10,"output_tokens":0}}}',
            '',
            'event: content_block_start',
            'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Relay OK"}}',
            '',
            'event: message_delta',
            'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}',
            '',
            'event: message_stop',
            'data: {"type":"message_stop"}',
            '',
          ].join('\n'),
        );
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
    const port = (server.address() as AddressInfo).port;

    try {
      const secret = 'sk-custom-probe-secret-9876543210';

      const okProbe = await probeProviderEndpoint({
        provider: 'custom-api',
        baseUrl: `http://127.0.0.1:${port}/ok/v1`,
        apiFormat: 'openai.chat.v1',
        apiKey: secret,
      });
      expect(okProbe.reachable).toBe(true);
      expect(okProbe.auth_ok).toBe(true);
      expect(okProbe.http_status).toBe(200);
      expect(okProbe.latency_ms).toBeGreaterThanOrEqual(1);
      expect(okProbe.models).toEqual(['gpt-5', 'deepseek-chat']);
      expect(JSON.stringify(okProbe)).not.toContain(secret);

      const badProbe = await probeProviderEndpoint({
        provider: 'custom-api',
        baseUrl: `http://127.0.0.1:${port}/unauth/v1`,
        apiFormat: 'openai.chat.v1',
        apiKey: secret,
      });
      expect(badProbe.reachable).toBe(true);
      expect(badProbe.auth_ok).toBe(false);
      expect(badProbe.http_status).toBe(401);
      expect(badProbe.error).toContain('401');

      const noModelsProbe = await probeProviderEndpoint({
        provider: 'custom-api',
        baseUrl: `http://127.0.0.1:${port}/nomodels/v1`,
        apiFormat: 'openai.chat.v1',
        apiKey: secret,
      });
      expect(noModelsProbe.reachable).toBe(true);
      expect(noModelsProbe.auth_ok).toBeNull();
      expect(noModelsProbe.http_status).toBe(404);
      expect(noModelsProbe.note).toContain('/models');

      const store = new AccountStore({ configHome: tmp });
      const now = new Date().toISOString();
      await store.upsert(
        {
          account_id: 'custom-anth-local',
          provider: 'custom-api',
          auth_mode: 'api_key',
          base_url: `http://127.0.0.1:${port}/anth`,
          api_format: 'anthropic.messages.v1',
          default_model: 'claude-sonnet-4-20250514',
          created_at: now,
          updated_at: now,
        },
        { access_token: secret, api_key: secret, token_type: 'Bearer' },
      );
      const sub = await SubscriptionProvider.open({
        provider: 'custom-api',
        accountId: 'custom-anth-local',
        model: 'claude-sonnet-4-20250514',
        stateDirectory: join(tmp, 'state'),
        accountStore: store,
        vault: store.vault,
        guard: new SecretGuard(),
      });
      try {
        expect(sub.endpoint).toBe(`http://127.0.0.1:${port}/anth/v1/messages`);
        expect(sub.profile.protocol).toBe('anthropic.messages.v1');
        const req = sub.prepare(makeInput('claude-sonnet-4-20250514'));
        const res = await sub.complete(req, new AbortController().signal);
        expect(res.text).toBe('Relay OK');
        const anthHit = capturedHeaders.find((h) => h.url === '/anth/v1/messages');
        expect(anthHit?.xApiKey).toBe(secret);
        expect(anthHit?.version).toBe('2023-06-01');
      } finally {
        sub.close();
      }
    } finally {
      await new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      });
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('postSubscriptionSse tolerates high-reasoning SSE framing amplification within wire ceiling and times out hung streams', async () => {
    let mode: 'reasoning_sse' | 'oversized_logical' | 'stalled_stream' = 'reasoning_sse';
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (mode === 'reasoning_sse') {
        // 18 reasoning delta chunks (~2.8 KB raw SSE framing > 1024B logical limit), but decoded text is tiny ("OK")
        const lines: string[] = [];
        for (let i = 0; i < 18; i++) {
          lines.push(
            `data: ${JSON.stringify({
              id: 'chatcmpl-think-1',
              object: 'chat.completion.chunk',
              model: 'qwen3.7-plus',
              choices: [{ index: 0, delta: { reasoning_content: '思考步骤' }, finish_reason: null }],
            })}\n\n`,
          );
        }
        lines.push(
          `data: ${JSON.stringify({
            id: 'chatcmpl-think-1',
            object: 'chat.completion.chunk',
            model: 'qwen3.7-plus',
            choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 100, completion_tokens: 56, completion_tokens_details: { reasoning_tokens: 54 } },
          })}\n\ndata: [DONE]\n\n`,
        );
        res.end(lines.join(''));
      } else if (mode === 'oversized_logical') {
        const bigContent = 'A'.repeat(1600);
        res.end(
          `data: ${JSON.stringify({
            id: 'chatcmpl-big',
            model: 'qwen3.7-plus',
            choices: [{ index: 0, delta: { content: bigContent }, finish_reason: 'stop' }],
          })}\n\ndata: [DONE]\n\n`,
        );
      } else {
        res.write('data: {"id":"chatcmpl-stall","model":"qwen3.7-plus","choices":[{"index":0,"delta":{"reasoning_content":"..."},"finish_reason":null}]}\n\n');
        // intentionally never call res.end() to simulate half-open stalled SSE stream
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const profile = makeSubscriptionProfile({
        provider: 'custom-api',
        accountId: 'qwen-sse',
        model: 'qwen3.7-plus',
      });
      const prepared = {
        ...prepareSubscriptionRequest('custom-api', makeInput('qwen3.7-plus'), profile),
        response_byte_limit: 1024,
      };
      // 1. Raw SSE bytes (~2.9 KB) > 1024, within 8x wire ceiling (8192), decoded logical payload < 1024 => succeeds!
      const okRes = await postSubscriptionSse(
        {
          provider: 'custom-api',
          account_id: 'qwen-sse',
          endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
          model: 'qwen3.7-plus',
          prepared,
          access_token: 'themis_stub_atok_qwen_sse_framing_1234',
          guard: new SecretGuard(),
          signal: new AbortController().signal,
        },
        true,
      );
      expect(okRes.error).toBeUndefined();
      expect(okRes.text).toBe('OK');
      expect((okRes.transport_evidence?.response_bytes ?? 0) > 1024).toBe(true);

      // 2. Decoded logical payload > 1024 => rejected with UPSTREAM!
      mode = 'oversized_logical';
      await expect(
        postSubscriptionSse(
          {
            provider: 'custom-api',
            account_id: 'qwen-sse',
            endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
            model: 'qwen3.7-plus',
            prepared,
            access_token: 'themis_stub_atok_qwen_sse_framing_1234',
            guard: new SecretGuard(),
            signal: new AbortController().signal,
          },
          true,
        ),
      ).rejects.toMatchObject({ errorClass: 'UPSTREAM' });

      // 3. Half-open stalled SSE stream => aborts after idle_timeout_ms and returns retryable TIMEOUT (http_status 504)
      mode = 'stalled_stream';
      const stalledRes = await postSubscriptionSse(
        {
          provider: 'custom-api',
          account_id: 'qwen-sse',
          endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
          model: 'qwen3.7-plus',
          prepared,
          access_token: 'themis_stub_atok_qwen_sse_framing_1234',
          guard: new SecretGuard(),
          signal: new AbortController().signal,
          idle_timeout_ms: 80,
        },
        true,
      );
      expect(stalledRes.error?.class).toBe('TIMEOUT');
      expect(stalledRes.error?.provider_code).toBe('SSE_IDLE_TIMEOUT');
      expect(stalledRes.transport_evidence?.http_status).toBe(504);
    } finally {
      await new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      });
    }
  });
});
