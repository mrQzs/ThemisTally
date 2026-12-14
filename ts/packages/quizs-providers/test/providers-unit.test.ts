import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AccountStore } from '@themis/quizs-auth/accounts';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { digest } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { ProviderInput, ProviderResponse } from '@themis/quizs-contracts/provider';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { loopbackEndpoint, retryAt } from '@themis/quizs-providers/http-transport';
import {
  isKnownModelId,
  isKnownProviderId,
  listAllProviders,
  listProviders,
  listSubscriptionProviders,
} from '@themis/quizs-providers/registry';
import { SseResponseDecoder } from '@themis/quizs-providers/sse-response';
import {
  SubscriptionProvider,
  makeSubscriptionProfile,
  parseClaudeMessagesSse,
  parseCodexResponsesSse,
  postSubscriptionSse,
  prepareSubscriptionRequest,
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
  test('registry lists providers and isKnownProviderId accepts runtime IDs, profile IDs, and Tier-2 *-api aliases', () => {
    const api = listProviders();
    const subs = listSubscriptionProviders();
    expect(api.map((p) => p.provider)).toEqual(['stepfun', 'deepseek', 'minimax', 'glm']);
    expect(subs.map((p) => p.provider)).toEqual(['claude-sub', 'codex-sub']);
    expect(listAllProviders().api_providers).toHaveLength(4);

    for (const id of [
      'claude-sub',
      'codex-sub',
      'deepseek',
      'deepseek-api',
      'stepfun',
      'stepfun-cn-step-plan',
      'stepfun-api',
      'minimax',
      'minimax-m-plan',
      'minimax-api',
      'glm',
      'glm-coding-plan',
      'glm-api',
    ]) {
      expect(isKnownProviderId(id), id).toBe(true);
    }
    expect(isKnownProviderId('unknown-provider')).toBe(false);
    expect(isKnownProviderId('')).toBe(false);

    expect(isKnownModelId('deepseek-flash')).toBe(true);
    expect(isKnownModelId('claude-sonnet-4-20250514')).toBe(true);
    expect(isKnownModelId('gpt-5-codex')).toBe(true);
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
});
