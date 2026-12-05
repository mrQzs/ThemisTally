import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelHubRecheckJob, getHubRecheckJob, parseHubRecheckResult, previewHubRecheck,
  startHubRecheckJob, type HubRecheckPreviewData,
} from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const preview = {
  task_id: 'T071', attempt: 'attempt-002', stage: '5-exec', interrupted: false,
  attempt_state: 'failed', run_exit: 1,
  last_check: { check_ok: false, check_exit: 1, status: 'failed', scope_violations: 0 },
  heavy_lane: true, lane_holder: null,
};
const job = { id: 'j1', kind: 'hub-recheck', state: 'queued', reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope: null };
function env(data: unknown, ok = true, messages: string[] = []) {
  return { ok, exit_code: ok ? 0 : null, data, output: [], messages, command: [], elapsed_ms: 0 };
}
function clientWith(post = vi.fn(), postRaw = vi.fn(), getRaw = vi.fn()): LiveClient {
  return { post, postRaw, getRaw, get: vi.fn() } as unknown as LiveClient;
}
afterEach(() => setLiveClientForTests(undefined));

describe('重新核验数据层', () => {
  it('预览 URL、正文只有 task，并映射九键与确认号', async () => {
    const post = vi.fn().mockResolvedValue({ status: 200, body: env({ preview: { preview, notes: ['n'] }, confirmation: 'cf-1' }) });
    setLiveClientForTests(clientWith(post));
    const reply = await previewHubRecheck('T071');
    expect(post).toHaveBeenCalledWith('/api/v1/preview', { action: 'hub.recheck', args: { task: 'T071' } }, 30);
    expect(reply.body.data).toEqual({ preview, notes: ['n'], confirmation: 'cf-1' });
  });

  it('脱敏字段按未知处理，不拒绝整份预览', async () => {
    const redacted = { ...preview, stage: '<redacted>', interrupted: '<redacted>', run_exit: '<redacted>', heavy_lane: '<redacted>', last_check: { check_ok: '<redacted>', check_exit: '<redacted>', status: '<redacted>', scope_violations: '<redacted>' } };
    const post = vi.fn().mockResolvedValue({ status: 200, body: env({ preview: { preview: redacted, notes: 'bad' }, confirmation: 'cf' }) });
    setLiveClientForTests(clientWith(post));
    const reply = await previewHubRecheck('T071');
    expect(reply.body.data?.preview).toMatchObject({ stage: null, interrupted: null, run_exit: null, heavy_lane: null, last_check: { check_ok: null, check_exit: null, status: null, scope_violations: null } });
    expect(reply.body.data?.notes).toEqual([]);
  });

  it('缺 task_id 或确认号时 data 为 null，保留状态与原文', async () => {
    const post = vi.fn().mockResolvedValue({ status: 200, body: env({ preview: { preview: { ...preview, task_id: 1 } }, confirmation: 'cf' }) });
    setLiveClientForTests(clientWith(post));
    expect((await previewHubRecheck('T071')).body.data).toBeNull();
  });

  it('确认正文逐字只有 confirmation，201 才映射作业', async () => {
    const postRaw = vi.fn().mockResolvedValue({ status: 201, body: job });
    setLiveClientForTests(clientWith(vi.fn(), postRaw));
    const reply = await startHubRecheckJob('T071', 'cf-1');
    expect(postRaw).toHaveBeenCalledWith('/api/v1/hub/tasks/T071/recheck', { confirmation: 'cf-1' }, 15);
    expect(reply.body.data).toEqual(job);
  });

  it.each([
    [409, 'ERROR: 确认号无效、已过期或已用过：请重新预览'],
    [409, 'ERROR: 确认号与这次请求的参数不符：请重新预览'],
    [409, 'ERROR: 这个主任务已经有一个重新核验在跑'],
    [503, 'ERROR: 服务繁忙，请稍后重试'],
  ])('建作业 %i 保留信封原文', async (status, message) => {
    const body = env(null, false, [message]);
    const postRaw = vi.fn().mockResolvedValue({ status, body });
    setLiveClientForTests(clientWith(vi.fn(), postRaw));
    expect(await startHubRecheckJob('T071', 'cf')).toEqual({ status, body });
  });

  it('查询与取消复用既有路由', async () => {
    const getRaw = vi.fn().mockResolvedValue({ status: 200, body: job });
    const postRaw = vi.fn().mockResolvedValue({ status: 200, body: { ...job, state: 'cancelled' } });
    setLiveClientForTests(clientWith(vi.fn(), postRaw, getRaw));
    expect((await getHubRecheckJob('j1')).body.data?.kind).toBe('hub-recheck');
    expect(getRaw).toHaveBeenCalledWith('/api/v1/jobs/j1', undefined, 15);
    await cancelHubRecheckJob('j1');
    expect(postRaw).toHaveBeenCalledWith('/api/v1/jobs/j1/cancel', {}, 30);
  });

  it('结果八键宽容解析，非整数与脱敏均为未知', () => {
    expect(parseHubRecheckResult({ task_id: '<redacted>', attempt: 1, check_ok: '<redacted>', status: '<redacted>', check_exit: 1.5, scope_violations: 2, audit: '<redacted>', notes: ['n', 1] })).toEqual({
      task_id: null, attempt: null, check_ok: null, status: null, check_exit: null, scope_violations: 2, audit: null, notes: ['n'],
    });
    expect(parseHubRecheckResult(null)).toBeNull();
  });

  it('夹具模式 T071 可预览、T072 被内核拒绝', async () => {
    location.hash = '#/hub?write=ok';
    const yes = await previewHubRecheck('T071');
    expect(yes.body.ok).toBe(true);
    expect(yes.body.data?.confirmation).toBe('cf-hub-recheck-0123456789abcdefghijklmnopqrs');
    const no = await previewHubRecheck('T072');
    expect(no.body.data).toBeNull();
    expect(no.body.messages[0]).toContain('只有执行阶段判为失败');
  });
});
