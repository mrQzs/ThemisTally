// 七端岗位纯函数测试（合同第 10 节）：hubPostName 的六个中文名与未知岗位、allowedProfiles 的边界
// （adapter 为 null 不算、不在允许名单不算、允许名单为空则空）、normalizeHubPost 的缺键归 null。
import { describe, expect, it } from 'vitest';
import {
  allowedProfiles,
  findMatchingQuizsProfile,
  fullModelForAccount,
  hubPostName,
  makeAutoProfileId,
  matchAccountModelOption,
  normalizeHubPost,
  normalizeModelForAccount,
  parseModelListInput,
  resolveAccountModels,
} from '../src/pages/readonly1/roles-logic';

describe('hubPostName', () => {
  it('六个中文名，未知岗位码原样', () => {
    expect(hubPostName('coordinator')).toBe('协调人');
    expect(hubPostName('planner')).toBe('规划端');
    expect(hubPostName('contract')).toBe('合同端');
    expect(hubPostName('gate')).toBe('门禁端');
    expect(hubPostName('audit')).toBe('审核端');
    expect(hubPostName('exec')).toBe('执行端');
    expect(hubPostName('unknown-post')).toBe('unknown-post');
  });
});

describe('allowedProfiles', () => {
  const profiles = [
    { id: 'step-high', runtime: 'pi', adapter: 'pi', provider: 'bb', model: 'step-5-preview', options: {}, credential_env: [] },
    { id: 'quiz-one', runtime: 'quizs', adapter: 'quizs', provider: 'deepseek', model: 'deepseek-flash', options: {}, credential_env: [] },
    { id: 'no-adapter', runtime: 'ghost', adapter: null, provider: 'x', model: 'y', options: {}, credential_env: [] },
    { id: 'cc-one', runtime: 'cc', adapter: 'claude-code', provider: 'z', model: 'w', options: {}, credential_env: [] },
  ] as any;

  it('coordinator 同时许 quizs 与 pi（按输入顺序）', () => {
    expect(allowedProfiles(profiles, ['quizs', 'pi'])).toEqual(['step-high', 'quiz-one']);
  });
  it('planner 只许 claude-code', () => {
    expect(allowedProfiles(profiles, ['claude-code'])).toEqual(['cc-one']);
  });
  it('adapter 为 null（runtime 没登记）不算', () => {
    expect(allowedProfiles([profiles[2]], ['pi'])).toEqual([]);
  });
  it('不在允许名单不算', () => {
    expect(allowedProfiles(profiles, ['codex'])).toEqual([]);
  });
  it('允许名单为空则结果为空', () => {
    expect(allowedProfiles(profiles, [])).toEqual([]);
  });
});

describe('normalizeHubPost', () => {
  it('缺键按 null 归一', () => {
    const n: any = normalizeHubPost({ post: 'gate', source: 'default', allowed_adapters: ['pi'] } as any);
    expect(n.post).toBe('gate');
    expect(n.source).toBe('default');
    expect(n.allowedAdapters).toEqual(['pi']);
    ['adapter', 'provider', 'model', 'thinking', 'profile', 'runtime', 'fallback'].forEach((k) => {
      expect(n[k], k + ' 缺键应归 null').toBeNull();
    });
  });
  it('四键替补归一后补出 profile/runtime 两个 null', () => {
    const n: any = normalizeHubPost({
      post: 'coordinator', source: 'default', allowed_adapters: ['quizs', 'pi'], adapter: 'quizs',
      provider: 'deepseek', model: 'deepseek-flash', thinking: 'high', profile: null, runtime: null,
      fallback: { adapter: 'pi', provider: 'dsf', model: 'deepseek-flash', thinking: 'high' },
    } as any);
    expect(n.fallback).toEqual({ adapter: 'pi', provider: 'dsf', model: 'deepseek-flash', thinking: 'high', profile: null, runtime: null });
  });
  it('六键替补原样保留', () => {
    const fb = { profile: 'step-high', runtime: 'pi', adapter: 'pi', provider: 'bb', model: 'step-5-preview', thinking: 'high' };
    const n: any = normalizeHubPost({
      post: 'contract', source: 'config', allowed_adapters: ['pi', 'quizs'], adapter: 'quizs',
      provider: 'minimax', model: 'MiniMax-M3.1-Flash', thinking: 'high', profile: 'quizs-m3', runtime: 'quizs', fallback: fb,
    } as any);
    expect(n.fallback).toEqual(fb);
    expect(n.profile).toBe('quizs-m3');
    expect(n.runtime).toBe('quizs');
  });
});

describe('credential-first model helpers', () => {
  it('parseModelListInput separates ASCII/Chinese delimiters, dedupes, allows slash IDs, and flags invalid tokens', () => {
    expect(parseModelListInput(' qwen3-coder-plus, anthropic/claude-sonnet-4，qwen3-coder-plus\ndeepseek-r1 ')).toEqual({
      valid: ['qwen3-coder-plus', 'anthropic/claude-sonnet-4', 'deepseek-r1'],
      invalid: [],
    });
    expect(parseModelListInput('good-model, bad model!, -leading-dash')).toEqual({
      valid: ['good-model'],
      invalid: ['bad model!', '-leading-dash'],
    });
    expect(parseModelListInput('   ')).toEqual({ valid: [], invalid: [] });
  });

  it('fullModelForAccount normalizes provider prefixes and preserves slash-namespaced custom-api models', () => {
    expect(fullModelForAccount({ provider: 'deepseek-api' } as any, 'deepseek-chat')).toBe('deepseek/deepseek-chat');
    expect(fullModelForAccount({ provider: 'deepseek-api' } as any, 'deepseek/deepseek-chat')).toBe('deepseek/deepseek-chat');
    expect(fullModelForAccount({ provider: 'claude-sub' } as any, 'claude-sonnet-4-20250514')).toBe('claude-sub/claude-sonnet-4-20250514');
    expect(fullModelForAccount({ provider: 'custom-api' } as any, 'anthropic/claude-sonnet-4')).toBe('custom-api/anthropic/claude-sonnet-4');
    expect(fullModelForAccount({ provider: 'custom-api' } as any, 'custom-api/my-model')).toBe('custom-api/my-model');
  });

  it('resolveAccountModels respects probed > configured > preset-by-base-url > provider defaults, and returns empty for unknown custom-api relay', () => {
    const providers = [
      { id: 'deepseek-api', defaultModels: ['deepseek-chat', 'deepseek-reasoner'] },
      { id: 'custom-api', defaultModels: ['gpt-5'] },
    ] as any;
    const presets = [
      { id: 'aliyun-bailian', provider: 'custom-api', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen3-coder-plus', 'qwen3-max'] },
    ] as any;

    // 1. Probed merges with saved models and marks source as 'probed'
    expect(
      resolveAccountModels(
        { account_id: 'a1', provider: 'custom-api', models: ['old-m'] } as any,
        providers,
        presets,
        ['fresh-a', 'fresh-b'],
      ),
    ).toEqual({ models: ['old-m', 'fresh-a', 'fresh-b'], source: 'probed' });

    // 2. Configured account.models
    expect(
      resolveAccountModels(
        { account_id: 'a2', provider: 'custom-api', models: ['m1', 'm2'] } as any,
        providers,
        presets,
      ),
    ).toEqual({ models: ['m1', 'm2'], source: 'configured' });

    // 3. Preset match by base_url for custom-api with no explicit models
    expect(
      resolveAccountModels(
        { account_id: 'a3', provider: 'custom-api', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/' } as any,
        providers,
        presets,
      ),
    ).toEqual({ models: ['qwen3-coder-plus', 'qwen3-max'], source: 'preset' });

    // 4. Unknown custom-api relay with no models -> source: 'empty' (must NOT fabricate gpt-5)
    expect(
      resolveAccountModels(
        { account_id: 'a4', provider: 'custom-api', base_url: 'https://unknown.relay.example/v1' } as any,
        providers,
        presets,
      ),
    ).toEqual({ models: [], source: 'empty' });

    // 5. Standard provider falls back to provider.defaultModels
    expect(
      resolveAccountModels(
        { account_id: 'a5', provider: 'deepseek-api' } as any,
        providers,
        presets,
      ),
    ).toEqual({ models: ['deepseek-chat', 'deepseek-reasoner'], source: 'preset' });
  });

  it('findMatchingQuizsProfile & makeAutoProfileId handle slash models and ID collisions', () => {
    const profs = [
      { id: 'pi-other', adapter: 'pi', account: 'or-main', model: 'anthropic/claude-sonnet-4' },
      { id: 'or-main-sonnet', adapter: 'quizs', account: 'or-main', model: 'anthropic/claude-sonnet-4' },
    ] as any;
    expect(findMatchingQuizsProfile(profs, 'or-main', 'anthropic/claude-sonnet-4')).toBe('or-main-sonnet');
    expect(findMatchingQuizsProfile(profs, 'or-main', 'openai/gpt-5')).toBeNull();

    const id1 = makeAutoProfileId('OpenRouter_1', 'anthropic/claude-sonnet-4', new Set());
    expect(id1).toMatch(/^[a-z0-9][a-z0-9._-]{0,47}$/);
    const id2 = makeAutoProfileId('OpenRouter_1', 'anthropic/claude-sonnet-4', new Set([id1]));
    expect(id2).toBe(`${id1}-2`);
  });

  it('normalizeModelForAccount, matchAccountModelOption, and findMatchingQuizsProfile handle provider-prefixed models without duplicates or false collisions', () => {
    expect(normalizeModelForAccount('deepseek-api', 'deepseek/deepseek-chat')).toBe('deepseek-chat');
    expect(normalizeModelForAccount('deepseek', 'deepseek/deepseek-chat')).toBe('deepseek-chat');
    expect(normalizeModelForAccount('custom-api', 'anthropic/claude-sonnet-4')).toBe('anthropic/claude-sonnet-4');
    expect(normalizeModelForAccount('custom-api', 'custom-api/gpt-5')).toBe('gpt-5');

    expect(matchAccountModelOption('deepseek-api', 'deepseek-chat', ['deepseek/deepseek-chat', 'deepseek-reasoner'])).toBe(
      'deepseek/deepseek-chat',
    );
    expect(matchAccountModelOption('custom-api', 'anthropic/claude-sonnet-4', ['anthropic/claude-sonnet-4'])).toBe(
      'anthropic/claude-sonnet-4',
    );

    const profs = [
      { id: 'ds-chat', adapter: 'quizs', provider: 'deepseek', account: 'ds-main', model: 'deepseek-chat' },
      { id: 'custom-gpt5', adapter: 'quizs', provider: 'custom-api', account: 'relay-1', model: 'gpt-5' },
    ] as any;
    expect(findMatchingQuizsProfile(profs, 'ds-main', 'deepseek/deepseek-chat')).toBe('ds-chat');
    expect(findMatchingQuizsProfile(profs, 'ds-main', 'deepseek-chat')).toBe('ds-chat');
    // Must NOT falsely match 'openai/gpt-5' against custom-api/gpt-5
    expect(findMatchingQuizsProfile(profs, 'relay-1', 'openai/gpt-5')).toBeNull();
    expect(findMatchingQuizsProfile(profs, 'relay-1', 'custom-api/gpt-5')).toBe('custom-gpt5');
  });
});
