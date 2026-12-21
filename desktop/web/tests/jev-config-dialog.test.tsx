import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { JevConfigDialog } from '../src/writes/JevConfigDialog';
import { setLiveClient, getLiveClient } from '../src/live/mode';

describe('JEV Config Dialog', () => {
  let mockClient: any;

  beforeEach(() => {
    mockClient = {
      get: vi.fn(),
      post: vi.fn(),
      getRaw: vi.fn(),
      postRaw: vi.fn(),
    };
    setLiveClient(mockClient);
  });

  afterEach(() => {
    setLiveClient(null);
    vi.restoreAllMocks();
  });

  it('renders dialog with environment detection', async () => {
    mockClient.get.mockImplementation((path: string) => {
      if (path === '/api/v1/config') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: {
            decisions: {
              mode: 'off',
              configured_mode: 'off',
              reason: null,
              marker_present: false,
              model: null,
              base_url: null,
              points: [],
              env_var_name: 'DECISIONS_API_KEY',
              battery_lock: 'ok',
            },
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      if (path === '/api/v1/secrets') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { secrets: [] },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    const onClose = vi.fn();
    const reload = vi.fn();
    render(<JevConfigDialog onClose={onClose} reload={reload} />);

    await waitFor(() => {
      expect(screen.getByText('JEV 决策端配置')).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByText('当前生效模式')).toBeInTheDocument();
      expect(screen.getByText('配置的模式')).toBeInTheDocument();
      expect(screen.getByText('凭据变量')).toBeInTheDocument();
    });
  });

  it('shows credential missing button and navigates to secrets', async () => {
    mockClient.get.mockImplementation((path: string) => {
      if (path === '/api/v1/config') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: {
            decisions: {
              mode: 'off',
              env_var_name: 'DECISIONS_API_KEY',
            },
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      if (path === '/api/v1/secrets') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { secrets: [] },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    const onClose = vi.fn();
    const reload = vi.fn();
    render(<JevConfigDialog onClose={onClose} reload={reload} />);

    await waitFor(() => {
      expect(screen.getByText('前往凭据页配置')).toBeInTheDocument();
    });

    const originalHash = window.location.hash;
    fireEvent.click(screen.getByText('前往凭据页配置'));

    expect(window.location.hash).toBe('#/secrets');
    expect(onClose).toHaveBeenCalled();
    window.location.hash = originalHash;
  });

  it('rechecks environment on button click', async () => {
    let callCount = 0;
    mockClient.get.mockImplementation((path: string) => {
      callCount++;
      if (path === '/api/v1/config') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { decisions: { mode: 'off' } },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      if (path === '/api/v1/secrets') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { secrets: [] },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    const onClose = vi.fn();
    const reload = vi.fn();
    render(<JevConfigDialog onClose={onClose} reload={reload} />);

    await waitFor(() => {
      expect(screen.getByText('重新检测')).toBeInTheDocument();
    });

    const initialCalls = callCount;
    fireEvent.click(screen.getByText('重新检测'));

    await waitFor(() => {
      expect(callCount).toBeGreaterThan(initialCalls);
    });
  });

  it('runs doctor job and polls for completion', async () => {
    vi.useFakeTimers();

    mockClient.get.mockImplementation((path: string) => {
      if (path === '/api/v1/config') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { decisions: { mode: 'off' } },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      if (path === '/api/v1/secrets') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { secrets: [] },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      if (path.startsWith('/api/v1/jobs/')) {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: {
            id: 'job-123',
            kind: 'doctor',
            state: 'succeeded',
            envelope: {
              ok: true,
              exit_code: 0,
              data: { ready: true },
              output: ['诊断完成'],
              messages: [],
              command: [],
              elapsed_ms: 0,
            },
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    mockClient.postRaw.mockImplementation((path: string, body: any) => {
      if (path === '/api/v1/jobs') {
        expect(body).toEqual({ kind: 'doctor' });
        return Promise.resolve({
          status: 201,
          body: {
            ok: true,
            exit_code: 0,
            data: {
              id: 'job-123',
              kind: 'doctor',
              state: 'queued',
            },
          },
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    const onClose = vi.fn();
    const reload = vi.fn();
    render(<JevConfigDialog onClose={onClose} reload={reload} />);

    await waitFor(() => {
      expect(screen.getByText('运行环境诊断')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('运行环境诊断'));

    await vi.advanceTimersByTimeAsync(500);

    await waitFor(() => {
      expect(mockClient.postRaw).toHaveBeenCalledWith('/api/v1/jobs', { kind: 'doctor' }, 15);
    });

    vi.useRealTimers();
  });

  it('saves configuration with useWriteFlow', async () => {
    mockClient.get.mockImplementation((path: string) => {
      if (path === '/api/v1/config') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { decisions: { mode: 'off', configured_mode: 'off' } },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      if (path === '/api/v1/secrets') {
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: { secrets: [] },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    mockClient.post.mockImplementation((path: string, body: any) => {
      if (path === '/api/v1/preview') {
        expect(body.action).toBe('config.decisions');
        expect(body.args.mode).toBe('on');
        return Promise.resolve({
          ok: true,
          exit_code: 0,
          data: {
            confirmation: 'confirm-123',
            needs_yes: false,
            warnings: [],
            running_attempts: [],
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 0,
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    mockClient.postRaw.mockImplementation((path: string, body: any) => {
      if (path === '/api/v1/config/decisions') {
        expect(body.mode).toBe('on');
        expect(body.confirmation).toBe('confirm-123');
        return Promise.resolve({
          status: 200,
          body: {
            ok: true,
            exit_code: 0,
            data: null,
            output: [],
            messages: [],
            command: [],
            elapsed_ms: 0,
          },
        });
      }
      return Promise.reject(new Error('Unknown path'));
    });

    const onClose = vi.fn();
    const reload = vi.fn();
    render(<JevConfigDialog onClose={onClose} reload={reload} />);

    await waitFor(() => {
      expect(screen.getByText('决策端模式')).toBeInTheDocument();
    });

    const select = screen.getByLabelText('决策端模式');
    fireEvent.change(select, { target: { value: 'on' } });

    await waitFor(() => {
      expect(screen.getByText('保存配置')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('保存配置'));

    await waitFor(() => {
      expect(mockClient.post).toHaveBeenCalled();
    });
  });
});
