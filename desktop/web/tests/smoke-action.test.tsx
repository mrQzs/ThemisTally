import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ProfilesTable } from '../src/pages/readonly1/roles-ProfilesTable';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { resetJobStoreForTests } from '../src/jobs/jobStore';
import type { Envelope, JobState, JobView, SmokePreview } from '../src/api';

const empty: Envelope<unknown> = { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 0 };
const preview: SmokePreview = { schema_version: 'smoke.v1', dry_run: true, provider: 'demo-provider', model: 'demo-model', thinking: 'high', timeout: 300, steps: ['no_tools', 'tools'], credential_env: [], max_seconds: 600, notice: '会联网、会花钱，最长 600 秒' };
let previews: SmokeParams[] = [];
let starts: SmokeParams[] = [];
let cancelCount = 0;
let startState: JobState = 'queued';
let queryStates: JobState[] = [];
let failedResult = false;
let previewError: string | null = null;
const params = { provider: 'demo-provider', model: 'demo-model', thinking: 'high', timeout: 300 };
interface SmokeParams { provider: string; model: string; thinking: string; timeout: number }
function result() {
  return {
    schema_version: 'smoke.v1', dry_run: false, ...params, pi_version: 'x', ok: !failedResult, exit_code: failedResult ? 1 : 0,
    wall_seconds: 2.5, cost_usd: failedResult ? null : 0.02, prompt_tokens: 1, cache_read_tokens: 0, output_tokens: 1, workspace: '/kept',
    steps: [
      { name: 'no_tools', ok: true, wall_seconds: 1, exit_code: 0, timed_out: false, reasons: [], cost_usd: 0.01, prompt_tokens: 1, cache_read_tokens: 0, output_tokens: 1 },
      { name: 'tools', ok: !failedResult, wall_seconds: 1.5, exit_code: failedResult ? 1 : 0, timed_out: false, reasons: failedResult ? ['认证失败：原始原因不翻译'] : [], cost_usd: null, prompt_tokens: null, cache_read_tokens: null, output_tokens: null },
    ],
  };
}
function job(state: JobState): JobView {
  return { id: 'smoke-1', kind: 'smoke', state, reason: state === 'failed' ? 'exit' : null, created_ms: 1, started_ms: 2, finished_ms: state === 'succeeded' || state === 'failed' ? 3 : null, envelope: state === 'succeeded' || state === 'failed' ? { ...empty, ok: !failedResult, exit_code: failedResult ? 1 : 0, data: result() } : null };
}
const client: LiveClient = {
  get: async <T,>() => empty as Envelope<T>,
  post: async <T,>(_path: string, body: unknown) => {
    previews.push(body as SmokeParams);
    if (previewError !== null) return { status: 200, body: { ...empty, ok: false, exit_code: 1, messages: [previewError] } as Envelope<T> };
    const timeout = (body as SmokeParams).timeout;
    return { status: 200, body: { ...empty, data: { ...preview, timeout, max_seconds: timeout * 2, notice: `会联网、会花钱，最长 ${timeout * 2} 秒` } } as Envelope<T> };
  },
  getRaw: async <T,>(path: string) => {
    if (path.endsWith('/cancel')) return { status: 200, body: job('cancelled') as T };
    const state = queryStates.shift() ?? 'succeeded';
    return { status: 200, body: job(state) as T };
  },
  postRaw: async <T,>(path: string, body: unknown) => {
    if (path.endsWith('/cancel')) { cancelCount += 1; return { status: 200, body: job('cancelled') as T }; }
    starts.push(body as SmokeParams);
    return { status: 201, body: job(startState) as T };
  },
};
const profiles = [
  { id: 'one', provider: 'demo-provider', model: 'demo-model', options: { thinking: 'high' } },
  { id: 'two', provider: 'other-provider', model: 'other-model', options: {} },
  { id: 'missing', model: 'demo-model', options: {} },
  { id: 'redacted', provider: '<redacted>', model: 'demo-model', options: {} },
] as any;
const button = (label: string) => screen.getAllByRole('button', { name: label }).find((node) => !(node as HTMLButtonElement).disabled) as HTMLButtonElement | undefined;
const anyButton = (label: string) => screen.getAllByRole('button', { name: label })[0] as HTMLButtonElement;
async function flush() { for (let i = 0; i < 12; i += 1) await act(async () => { await Promise.resolve(); }); }
async function advance() { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); await flush(); }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(10000);
  previews = []; starts = []; cancelCount = 0; startState = 'queued'; queryStates = []; failedResult = false; previewError = null;
  window.location.hash = ''; setLiveClientForTests(client);
});
afterEach(() => { cleanup(); resetJobStoreForTests(); setLiveClientForTests(undefined); vi.useRealTimers(); window.location.hash = ''; });

describe('profile 冒烟入口与对话框', () => {
  it('只有 provider/model 都有效的行有可点入口，列头与编辑照旧', () => {
    render(<ProfilesTable profiles={profiles} roles={[]} />);
    expect(screen.getAllByRole('columnheader').map((node) => node.textContent)).toEqual(['ID', 'runtime', '模型', 'thinking', '凭据变量', '被引用', '操作']);
    expect(screen.getAllByRole('button', { name: /^冒烟 / })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^冒烟 / }).map((node) => node.textContent)).toEqual(['冒烟…', '冒烟…']);
    expect(button('冒烟 demo-provider/demo-model')).toBeDefined();
    expect(button('冒烟 other-provider/other-model')).toBeDefined();
    expect(screen.getAllByRole('button', { name: '编辑' })).toHaveLength(4);
  });

  it('先取预览、确认框五行、改时限重取、空/0 禁用，确认框可取消', async () => {
    render(<ProfilesTable profiles={profiles} roles={[]} />);
    fireEvent.click(button('冒烟 demo-provider/demo-model')!);
    expect(screen.getByText('正在取预览…')).toBeTruthy();
    await flush();
    for (const line of ['提供方：demo-provider', '模型：demo-model', '思考档位：high', '每步时限：300 秒', '会联网、会花钱，最长 600 秒']) expect(screen.getByText(line)).toBeTruthy();
    expect(previews).toEqual([params]);
    let input = screen.getByRole('spinbutton', { name: '每步时限（秒）' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5' } });
    await flush();
    expect(previews[1].timeout).toBe(5);
    expect(screen.getByText('会联网、会花钱，最长 10 秒')).toBeTruthy();
    input = screen.getByRole('spinbutton', { name: '每步时限（秒）' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    expect(anyButton('确认').disabled).toBe(true);
    expect(screen.getByText('请给一个时限')).toBeTruthy();
    fireEvent.change(input, { target: { value: '0' } });
    expect(anyButton('确认').disabled).toBe(true);
    expect(starts).toEqual([]);
    fireEvent.click(anyButton('取消'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(starts).toEqual([]);
  });

  it('预览失败显示原文，不进确认框', async () => {
    previewError = 'ERROR: 预览失败原文';
    render(<ProfilesTable profiles={profiles} roles={[]} />);
    fireEvent.click(button('冒烟 demo-provider/demo-model')!);
    await flush();
    expect(screen.getByText('ERROR: 预览失败原文')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '确认' })).toBeNull();
  });

  it('确认后显示进度、别行禁用、可取消；关对话框不取消作业', async () => {
    render(<ProfilesTable profiles={profiles} roles={[]} />);
    fireEvent.click(button('冒烟 demo-provider/demo-model')!); await flush();
    fireEvent.click(anyButton('确认')); await flush();
    expect(starts).toEqual([params]);
    expect(screen.getByRole('progressbar', { name: '冒烟进行中' })).toBeTruthy();
    expect(screen.getByText('已用 0 秒')).toBeTruthy();
    expect(screen.getByRole('button', { name: '正在冒烟 demo-provider/demo-model' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '正在冒烟 demo-provider/demo-model' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(anyButton('关闭'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cancelCount).toBe(0);
    fireEvent.click(anyButton('取消'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    expect(cancelCount).toBe(1);
    await advance();
  });

  it('failed 也有逐步结果：通过/没过、原因原文、用时、未回报、合计与临时目录', async () => {
    failedResult = true; startState = 'failed';
    render(<ProfilesTable profiles={profiles} roles={[]} />);
    fireEvent.click(button('冒烟 demo-provider/demo-model')!); await flush();
    fireEvent.click(anyButton('确认')); await flush();
    expect(screen.getByText('冒烟失败')).toBeTruthy();
    expect(screen.getByText('no_tools · 通过')).toBeTruthy();
    expect(screen.getByText('tools · 没过')).toBeTruthy();
    expect(screen.getByText('认证失败：原始原因不翻译')).toBeTruthy();
    expect(screen.getByText('用时 1 秒')).toBeTruthy();
    expect(screen.getAllByText('花费 0.01 美元')).toHaveLength(1);
    expect(screen.getAllByText('未回报')).toHaveLength(2);
    expect(screen.getByText('合计')).toBeTruthy();
    expect(screen.getByText('临时目录已保留')).toBeTruthy();
  });
});
