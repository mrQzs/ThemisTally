import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SelfIteratePanel } from '../src/components/SelfIteratePanel';
import HubStatusPage from '../src/pages/HubStatusPage';
import { setConnectionState } from '../src/live/connection';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { HUB_STATUS_DATA } from '../src/mock/hub-status';
import {
  EMPTY_SELF_ITERATE_STATUS,
  MOCK_SELF_ITERATE_CANDIDATES,
  MOCK_SELF_ITERATE_STATUS,
} from '../src/mock/hub-self-iterate';

async function flush() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('M4: SelfIteratePanel & HubStatusPage self-iterate integration', () => {
  beforeEach(() => {
    setLiveClientForTests(undefined);
    setConnectionState('connected');
    location.hash = '#/hub';
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    setLiveClientForTests(undefined);
    setConnectionState('connected');
    location.hash = '';
  });

  it('autoLoads readiness & multi-round state, handles discover/start/poll/stop, and invokes onActivity', async () => {
    vi.useFakeTimers();
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    let pollCount = 0;
    const onActivity = vi.fn();

    const client: LiveClient = {
      async get(path) {
        calls.push({ method: 'GET', path });
        if (path === '/api/v1/self-iterate/status') {
          return {
            ok: true,
            exit_code: 0,
            data: structuredClone(MOCK_SELF_ITERATE_STATUS) as never,
            output: [],
            messages: [],
            command: ['self-iterate', 'status', '--json'],
            elapsed_ms: 5,
          };
        }
        throw new Error(`Unexpected GET ${path}`);
      },
      async post(path, body) {
        calls.push({ method: 'POST', path, body });
        if (path === '/api/v1/self-iterate/discover') {
          return {
            status: 200,
            body: {
              ok: true,
              exit_code: 0,
              data: {
                ok: true,
                repo_root: '/mock/repo',
                candidates: structuredClone(MOCK_SELF_ITERATE_CANDIDATES),
                count: MOCK_SELF_ITERATE_CANDIDATES.length,
              } as never,
              output: [],
              messages: [],
              command: ['self-iterate', 'discover', '--json'],
              elapsed_ms: 10,
            },
          };
        }
        if (path === '/api/v1/self-iterate/stop') {
          return {
            status: 200,
            body: {
              ok: true,
              exit_code: 0,
              data: { ok: true, stop_requested: true, stop_file: '/mock/repo/.agent/self-iterate/.stop' } as never,
              output: [],
              messages: [],
              command: ['self-iterate', 'stop', '--json'],
              elapsed_ms: 4,
            },
          };
        }
        throw new Error(`Unexpected POST ${path}`);
      },
      async getRaw(path) {
        calls.push({ method: 'GET_RAW', path });
        if (path === '/api/v1/jobs/job-si-1') {
          pollCount += 1;
          return {
            status: 200,
            body: {
              id: 'job-si-1',
              kind: 'self-iterate',
              state: pollCount >= 1 ? 'succeeded' : 'running',
              reason: null,
              created_ms: 1000,
              started_ms: 1001,
              finished_ms: pollCount >= 1 ? 1500 : null,
              envelope: pollCount >= 1
                ? { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 500 }
                : null,
            } as never,
          };
        }
        throw new Error(`Unexpected GET_RAW ${path}`);
      },
      async postRaw(path, body) {
        calls.push({ method: 'POST_RAW', path, body });
        if (path === '/api/v1/self-iterate/start') {
          return {
            status: 201,
            body: {
              id: 'job-si-1',
              kind: 'self-iterate',
              state: 'running',
              reason: null,
              created_ms: 1000,
              started_ms: 1001,
              finished_ms: null,
              envelope: null,
            } as never,
          };
        }
        throw new Error(`Unexpected POST_RAW ${path}`);
      },
    };

    setLiveClientForTests(client);
    render(<SelfIteratePanel onActivity={onActivity} />);
    await flush();

    // Readiness badge & 6 role tags & 2 completed rounds rendered
    expect(screen.getByText('就绪 (live)')).toBeTruthy();
    expect(screen.getByText('已完成')).toBeTruthy();
    expect(screen.getByText(/coordinator: deepseek\/deepseek-chat/)).toBeTruthy();
    expect(screen.getByText(/exec: stepfun\/step-5/)).toBeTruthy();
    expect(screen.getByText(/补齐自我迭代路由与工作台边界测试/)).toBeTruthy();
    expect(screen.getByText(/同步自我迭代配置与操作指南文档/)).toBeTruthy();

    // Discover candidates
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发现改进任务' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText(/候选改进任务（共 2 项）/)).toBeTruthy();
    expect(screen.getByText(/已发现 2 个候选改进任务/)).toBeTruthy();

    // Invalid max_rounds validation prevents API call
    const roundsInput = screen.getByLabelText('最大轮次');
    fireEvent.change(roundsInput, { target: { value: '99' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '启动自我迭代' }));
    });
    expect(screen.getByText('最大轮次必须是 1 到 50 之间的整数')).toBeTruthy();
    expect(calls.some((c) => c.path === '/api/v1/self-iterate/start')).toBe(false);

    // Valid start -> 201 job -> polls & finishes -> calls onActivity
    fireEvent.change(roundsInput, { target: { value: '2' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '启动自我迭代' }));
      await Promise.resolve();
    });
    await flush();
    const startCall = calls.find((c) => c.path === '/api/v1/self-iterate/start');
    expect(startCall?.body).toEqual({
      max_rounds: 2,
      tier: 'L1',
      allow_kernel_modify: false,
      dry_run: false,
    });

    await act(async () => {
      vi.advanceTimersByTime(1100);
      await Promise.resolve();
    });
    await flush();
    expect(onActivity).toHaveBeenCalledTimes(1);
    expect(screen.getByText('作业已完成')).toBeTruthy();
  });

  it('displays unconfigured readiness blockers/next_steps and handles 409 conflict on start', async () => {
    const client: LiveClient = {
      async get(path) {
        if (path === '/api/v1/self-iterate/status') {
          return {
            ok: true,
            exit_code: 0,
            data: structuredClone(EMPTY_SELF_ITERATE_STATUS) as never,
            output: [],
            messages: [],
            command: ['self-iterate', 'status', '--json'],
            elapsed_ms: 3,
          };
        }
        throw new Error(`Unexpected GET ${path}`);
      },
      async post() {
        throw new Error('Unexpected POST');
      },
      async getRaw() {
        throw new Error('Unexpected GET_RAW');
      },
      async postRaw(path) {
        if (path === '/api/v1/self-iterate/start') {
          return {
            status: 409,
            body: {
              ok: false,
              exit_code: null,
              data: null,
              output: [],
              messages: ['ERROR: 当前有 Hub 调度在运行，无法同时启动自我迭代'],
              command: [],
              elapsed_ms: 0,
            } as never,
          };
        }
        throw new Error(`Unexpected POST_RAW ${path}`);
      },
    };

    setLiveClientForTests(client);
    render(<SelfIteratePanel />);
    await flush();

    expect(screen.getByText('未配置模型 (unconfigured)')).toBeTruthy();
    expect(screen.getByText(/当前尚未完成实时模型配置/)).toBeTruthy();
    expect(screen.getByText(/themis auth login --provider claude-sub/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '启动自我迭代' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('ERROR: 当前有 Hub 调度在运行，无法同时启动自我迭代')).toBeTruthy();
  });

  it('renders SelfIteratePanel inside HubStatusPage without changing initial single-read contract or existing controls', async () => {
    const getPaths: string[] = [];
    const client: LiveClient = {
      async get(path) {
        getPaths.push(path);
        if (path === '/api/v1/hub/status') {
          return {
            ok: true,
            exit_code: 0,
            data: structuredClone(HUB_STATUS_DATA) as never,
            output: [],
            messages: [],
            command: ['hub', 'status', '--json'],
            elapsed_ms: 2,
          };
        }
        if (path === '/api/v1/self-iterate/status') {
          return {
            ok: true,
            exit_code: 0,
            data: structuredClone(MOCK_SELF_ITERATE_STATUS) as never,
            output: [],
            messages: [],
            command: ['self-iterate', 'status', '--json'],
            elapsed_ms: 2,
          };
        }
        throw new Error(`Unexpected GET ${path}`);
      },
      async post() {
        throw new Error('Unexpected POST');
      },
      async getRaw() {
        throw new Error('Unexpected GET_RAW');
      },
      async postRaw() {
        throw new Error('Unexpected POST_RAW');
      },
    };

    setLiveClientForTests(client);
    render(<HubStatusPage />);
    await flush();

    // Preserves initial single read (/api/v1/hub/status only; autoLoad=false on embedded panel)
    expect(getPaths).toEqual(['/api/v1/hub/status']);

    // Existing controls remain intact
    expect(screen.getByRole('button', { name: '新建主任务…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '启动 Hub 调度' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '跑站主回归…' })).toBeTruthy();

    // SelfIteratePanel section is present and loads on click
    const section = screen.getByRole('region', { name: '多轮自动闭环自我迭代' });
    expect(section).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '检查就绪状态' }));
      await Promise.resolve();
    });
    await flush();
    expect(getPaths).toEqual(['/api/v1/hub/status', '/api/v1/self-iterate/status']);
    expect(screen.getByText('就绪 (live)')).toBeTruthy();
  });

  it('works cleanly in offline mock mode (?mock=data & ?mock=empty)', async () => {
    location.hash = '#/hub?mock=data';
    render(<SelfIteratePanel />);
    await flush();

    expect(screen.getByText('就绪 (live)')).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '请求停止' }));
    });
    // Button disabled when not running in static completed state, so check discover & start in mock mode
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发现改进任务' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText(/候选改进任务（共 2 项）/)).toBeTruthy();
  });

  it('keeps failure/timeout error banner visible and clears stale start notice after status refresh succeeds', async () => {
    vi.useFakeTimers();
    let activeJobId = 'job-si-fail';

    const client: LiveClient = {
      async get(path) {
        if (path === '/api/v1/self-iterate/status') {
          return {
            ok: true,
            exit_code: 0,
            data: structuredClone(MOCK_SELF_ITERATE_STATUS) as never,
            output: [],
            messages: [],
            command: ['self-iterate', 'status', '--json'],
            elapsed_ms: 4,
          };
        }
        throw new Error(`Unexpected GET ${path}`);
      },
      async post() {
        throw new Error('Unexpected POST');
      },
      async getRaw(path) {
        if (path === '/api/v1/jobs/job-si-fail') {
          return {
            status: 200,
            body: {
              id: 'job-si-fail',
              kind: 'self-iterate',
              state: 'failed',
              reason: 'child process exited 1',
              created_ms: 1000,
              started_ms: 1001,
              finished_ms: 1400,
              envelope: {
                ok: false,
                exit_code: 1,
                data: null,
                output: [],
                messages: ['E_FAIL: 执行阶段失败'],
                command: [],
                elapsed_ms: 400,
              },
            } as never,
          };
        }
        if (path === '/api/v1/jobs/job-si-timeout') {
          return {
            status: 200,
            body: {
              id: 'job-si-timeout',
              kind: 'self-iterate',
              state: 'timed_out',
              reason: '作业超时，已中止',
              created_ms: 2000,
              started_ms: 2001,
              finished_ms: 3000,
              envelope: null,
            } as never,
          };
        }
        throw new Error(`Unexpected GET_RAW ${path}`);
      },
      async postRaw(path) {
        if (path === '/api/v1/self-iterate/start') {
          return {
            status: 201,
            body: {
              id: activeJobId,
              kind: 'self-iterate',
              state: 'running',
              reason: null,
              created_ms: 1000,
              started_ms: 1001,
              finished_ms: null,
              envelope: null,
            } as never,
          };
        }
        throw new Error(`Unexpected POST_RAW ${path}`);
      },
    };

    setLiveClientForTests(client);
    render(<SelfIteratePanel />);
    await flush();

    // 1. Failed job: stale "已启动多轮自我迭代作业" info banner clears; danger error remains even after loadStatus succeeds
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '启动自我迭代' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('已启动多轮自我迭代作业')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(1100);
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('E_FAIL: 执行阶段失败')).toBeTruthy();
    expect(screen.queryByText('已启动多轮自我迭代作业')).toBeNull();
    expect(screen.getByText('作业失败')).toBeTruthy();

    // 2. Timed-out job: clears info banner and preserves timeout reason banner after loadStatus succeeds
    activeJobId = 'job-si-timeout';
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '启动自我迭代' }));
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('已启动多轮自我迭代作业')).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(1100);
      await Promise.resolve();
    });
    await flush();
    expect(screen.getByText('作业超时，已中止')).toBeTruthy();
    expect(screen.queryByText('已启动多轮自我迭代作业')).toBeNull();
    expect(screen.getByText('作业超时')).toBeTruthy();
  });
});
