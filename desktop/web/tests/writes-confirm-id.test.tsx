// 写确认框底栏的确认号（T105）：可确认（confirmable）时底栏显示「确认号 <43 位> · 60 秒内有效」，
// 其它阶段不显示。确认号只是给站主看的状态：不写日志、不外发、不进 URL。
import { useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Envelope, PresetsData, RolesData } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import presetsJson from '../src/mock/presets.json';
import rolesJson from '../src/mock/roles.json';
import { WriteConfirmDialog, WriteFlow, type ConfirmContent, type FlowView } from '../src/writes/WriteConfirmDialog';
import { useWriteFlow } from '../src/writes/useWriteFlow';

// 服务签发的确认号：43 位 base64url。
const CONFIRMATION = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v';

const PRESETS = presetsJson as unknown as PresetsData;
const ROLES = rolesJson as unknown as RolesData;

const PREVIEW = {
  binding_changes: [{ role: 'execution', before: 'step-high', after: 'step-low' }],
  changed: true,
  dry_run: true,
  needs_yes: false,
  notes: [],
  resources: [{ resource: 'roles' }],
  running_attempts: [],
  unreadable: [],
  warnings: [],
};
const PREVIEW_COMMAND = ['config', 'preset', 'use', 'economy', '--dry-run', '--json'];

const CONTENT: ConfirmContent = {
  command: 'config preset use economy',
  changes: [{ role: 'execution', from: 'step-high', to: 'step-low' }],
  warnings: [],
  running: [],
  hubChanges: [],
  runningTurns: [],
  notes: [],
};

const noop = () => {};

function envelope<T>(data: T, command: string[] = []): Envelope<T> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 3 };
}

function failEnvelope(messages: string[]): Envelope<null> {
  return { ok: false, exit_code: null, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}

const fake: LiveClient = {
  get<T>(path: string): Promise<Envelope<T>> {
    if (path === '/api/v1/presets') return Promise.resolve(envelope(PRESETS) as unknown as Envelope<T>);
    if (path === '/api/v1/roles') return Promise.resolve(envelope(ROLES) as unknown as Envelope<T>);
    return Promise.resolve(failEnvelope([`假服务没有编排 ${path} 的应答`]) as unknown as Envelope<T>);
  },
  post<T>(path: string): Promise<{ status: number; body: Envelope<T> }> {
    if (path === '/api/v1/preview') {
      return Promise.resolve({
        status: 200,
        body: envelope({ preview: PREVIEW, confirmation: CONFIRMATION }, PREVIEW_COMMAND) as unknown as Envelope<T>,
      });
    }
    return Promise.resolve({ status: 500, body: failEnvelope(['假服务没有编排执行应答']) as unknown as Envelope<T> });
  },
  getRaw<T>(): Promise<{ status: number; body: T }> {
    return Promise.resolve({ status: 404, body: null as unknown as T });
  },
  postRaw<T>(): Promise<{ status: number; body: T }> {
    return Promise.resolve({ status: 404, body: null as unknown as T });
  },
};

function footerText(): string {
  const footer = document.querySelector('.tt-dialog__footer');
  expect(footer, '写确认框应开着').not.toBeNull();
  return ((footer && footer.textContent) || '').replace(/\s+/g, ' ').trim();
}

function Harness({ view }: { view: FlowView }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>打开</button>
      <WriteConfirmDialog
        open={open}
        title="切换到方案 economy？"
        view={view}
        onCancel={() => setOpen(false)}
        onConfirm={noop}
        onRepreview={noop}
        onAck={() => setOpen(false)}
        onHistory={noop}
      />
    </>
  );
}

function FlowHarness() {
  const flow = useWriteFlow();
  return (
    <>
      <button type="button" onClick={() => flow.start({ action: 'preset.use', args: { name: 'economy' } })}>
        打开
      </button>
      <WriteFlow flow={flow.flow} />
    </>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  setLiveClientForTests(undefined);
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  window.location.hash = '';
});

describe('写确认框底栏的确认号（T105）', () => {
  it('确认号是 43 位 base64url', () => {
    expect(CONFIRMATION.length).toBe(43);
    expect(CONFIRMATION).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('可确认且有确认号：底栏显示「确认号 <43 位> · 60 秒内有效」', () => {
    const view: FlowView = { phase: 'confirmable', content: CONTENT, confirmation: CONFIRMATION };
    render(<Harness view={view} />);
    fireEvent.click(document.querySelector('button') as HTMLElement);
    expect(footerText()).toContain(`确认号 ${CONFIRMATION} · 60 秒内有效`);
  });

  it('可确认但没有确认号：底栏不显示那一行', () => {
    const view: FlowView = { phase: 'confirmable', content: CONTENT };
    render(<Harness view={view} />);
    fireEvent.click(document.querySelector('button') as HTMLElement);
    expect(footerText()).not.toContain('确认号');
  });

  it('其它阶段不显示那一行', () => {
    const views: FlowView[] = [
      { phase: 'previewing' },
      { phase: 'executing', content: CONTENT },
      { phase: 'confirming', content: CONTENT },
      { phase: 'rereading', content: CONTENT },
      { phase: 'doneWithWarning', warnings: ['WARN 有一条'] },
      { phase: 'failed', error: 'ERROR 写失败了', reason: null },
      { phase: 'stale' },
    ];
    for (const view of views) {
      const { unmount } = render(<Harness view={view} />);
      fireEvent.click(document.querySelector('button') as HTMLElement);
      expect(footerText(), view.phase).not.toContain('确认号');
      unmount();
    }
  });

  it('真实流程：预览成功后底栏显示服务给的确认号', async () => {
    setLiveClientForTests(fake);
    render(<FlowHarness />);
    fireEvent.click(document.querySelector('button') as HTMLElement);
    await settle();
    expect(footerText()).toContain(`确认号 ${CONFIRMATION} · 60 秒内有效`);
  });
});
