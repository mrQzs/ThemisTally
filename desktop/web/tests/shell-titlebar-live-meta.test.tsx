// 标题栏连接胶囊的真实模式三行（T105）：pid 与启动于取服务侧 meta 路由给的 pid 与启动时刻，事件流按连接状态给；
// 取不到 meta 时 pid 与启动于是「—」（不猜、也不回退夹具值）。夹具模式照旧。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TitleBar } from '../src/shell/TitleBar';
import {
  SHELL_PID,
  SHELL_STARTED_AT,
  SHELL_STREAM_DISCONNECTED,
  SHELL_STREAM_SUBSCRIBED,
} from '../src/mock/shell';
import { setConnectionState } from '../src/live/connection';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

// 服务侧 meta 路由给的两样：服务进程的 pid 与启动时刻（ISO 8601 秒级）。
const PID = 4321;
const STARTED_AT = '2026-10-18T09:41:07Z';

function okEnvelope(data: unknown) {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command: ['--version'], elapsed_ms: 1 };
}

function failEnvelope() {
  return {
    ok: false,
    exit_code: null,
    data: null,
    output: [],
    messages: ['ERROR: 连不上本机服务（请求没有到达服务）'],
    command: [],
    elapsed_ms: 0,
  };
}

function installMeta(responder: () => unknown): void {
  setLiveClientForTests({ get: () => Promise.resolve(responder() as never) } as unknown as LiveClient);
}

function rows(container: HTMLElement): string[] {
  fireEvent.click(container.querySelector('.tt-pill') as HTMLElement);
  const pop = container.querySelector('.tt-pill-pop') as HTMLElement;
  expect(pop, '点开胶囊后应有浮层').not.toBeNull();
  return Array.from(pop.querySelectorAll('dd')).map((dd) => (dd.textContent || '').trim());
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  setConnectionState('connected');
  setLiveClientForTests(undefined);
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  setConnectionState('connected');
  setLiveClientForTests(undefined);
  window.location.hash = '';
});

describe('连接胶囊（真实模式，T105）', () => {
  it('meta 给了 pid 与启动时刻：三行都是真值', async () => {
    installMeta(() =>
      okEnvelope({ version: 'pi_dispatch 2.12.0', repo_name: 'live-repo', pid: PID, started_at: STARTED_AT }),
    );
    const { container } = render(
      <TitleBar theme="dark" onThemeChange={() => undefined} repoName="live-repo" />,
    );
    await settle();
    const values = rows(container);
    expect(values[0]).toBe(String(PID));
    expect(values[1]).not.toBe('—');
    expect(values[1]).not.toBe(SHELL_STARTED_AT);
    expect(values[1]).toContain('09:41:07');
    expect(values[2]).toBe(SHELL_STREAM_SUBSCRIBED);
  });

  it('meta 没有 pid 与 started_at：这两行是「—」，不回退夹具值', async () => {
    installMeta(() => okEnvelope({ version: 'pi_dispatch 2.12.0', repo_name: 'live-repo' }));
    const { container } = render(
      <TitleBar theme="dark" onThemeChange={() => undefined} repoName="live-repo" />,
    );
    await settle();
    const values = rows(container);
    expect(values[0]).toBe('—');
    expect(values[1]).toBe('—');
    expect(values[2]).toBe(SHELL_STREAM_SUBSCRIBED);
  });

  it('meta 读不到（信封失败）：pid 与启动于是「—」，不报错', async () => {
    installMeta(() => failEnvelope());
    const { container } = render(
      <TitleBar theme="dark" onThemeChange={() => undefined} repoName="live-repo" />,
    );
    await settle();
    const values = rows(container);
    expect(values[0]).toBe('—');
    expect(values[1]).toBe('—');
    expect(values[2]).toBe(SHELL_STREAM_SUBSCRIBED);
  });

  it('连接断开：事件流是「已断开」', async () => {
    installMeta(() =>
      okEnvelope({ version: 'pi_dispatch 2.12.0', repo_name: 'live-repo', pid: PID, started_at: STARTED_AT }),
    );
    const { container } = render(
      <TitleBar theme="dark" onThemeChange={() => undefined} repoName="live-repo" />,
    );
    await settle();
    act(() => {
      setConnectionState('disconnected');
    });
    expect(rows(container)[2]).toBe(SHELL_STREAM_DISCONNECTED);
  });

  it('重连中：事件流另写一句（还没恢复订阅）', async () => {
    installMeta(() =>
      okEnvelope({ version: 'pi_dispatch 2.12.0', repo_name: 'live-repo', pid: PID, started_at: STARTED_AT }),
    );
    const { container } = render(
      <TitleBar theme="dark" onThemeChange={() => undefined} repoName="live-repo" />,
    );
    await settle();
    act(() => {
      setConnectionState('reconnecting');
    });
    expect(rows(container)[2]).toBe('重连中，事件流未恢复');
  });

  it('夹具模式照旧：pid=18244、启动于 2026-10-18 09:41:07、事件流已订阅', () => {
    window.location.hash = '#/overview';
    const { container } = render(
      <TitleBar theme="dark" onThemeChange={() => undefined} repoName="demo-repo" />,
    );
    expect(rows(container)).toEqual([String(SHELL_PID), SHELL_STARTED_AT, SHELL_STREAM_SUBSCRIBED]);
  });
});
