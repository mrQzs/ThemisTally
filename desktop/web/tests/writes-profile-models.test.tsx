// profile 对话框「模型」字段的 [列出模型] 自测（T076 第 10 步 / D05）：起真的 models 作业（kind 与 runtime 照
// 断言），成功后从列出的模型里选；只有 adapter 为 pi 的运行时才有这个入口；列不出来时写「没能列出模型」、文本框
// 照旧；<redacted> 的行不进下拉；换 runtime 退回文本框且值保留；忙于别的 runtime 时禁用并写明正在忙谁。
// 假计时器：先推进 0 毫秒（首次查询）、再推进 1000 毫秒（轮询）。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  spies: {} as Record<string, { mock: { calls: unknown[] }; mockClear: () => void }>,
  overrides: {} as Record<string, (...args: unknown[]) => Promise<unknown>>,
}));
vi.mock('../src/api', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...actual };
  for (const [name, fn] of Object.entries(actual)) {
    if (typeof fn === 'function') {
      const spy = vi.fn((...args: unknown[]) =>
        hoisted.overrides[name] ? hoisted.overrides[name](...args) : (fn as (...a: unknown[]) => unknown)(...args),
      );
      hoisted.spies[name] = spy;
      out[name] = spy;
    }
  }
  return out;
});

const { NewProfileAction } = await import('../src/writes/ProfileForm');
const { resetJobStoreForTests } = await import('../src/jobs/jobStore');

const JOB_ID = 'models-field-job-00000000000000000000';
const MODEL_HELP = '手填的模型没有核实';

// 四个适配器各一个运行时：pi 有 [列出模型]，claude-code / opencode / quizs 没有。
const RUNTIMES = {
  runtimes: [
    { id: 'pi', adapter: 'pi', source: 'local', command: ['pi'], notes: [] },
    { id: 'claude-code', adapter: 'claude-code', source: 'path', command: ['claude'], notes: [] },
    { id: 'opencode', adapter: 'opencode', source: 'missing', command: null, notes: [] },
    { id: 'quizs', adapter: 'quizs', source: 'env', command: ['quizs'], notes: [] },
  ],
};

// 四行模型：三行可用，一行 provider 与 model 都是 <redacted>（不进下拉）。
const MODELS = [
  { provider: 'stepfun', model: 'step-5-preview', allowed: true },
  { provider: 'deepseek', model: 'deepseek-chat', allowed: false },
  { provider: 'anthropic', model: 'claude-x', allowed: null },
  { provider: '<redacted>', model: '<redacted>', allowed: true },
];

let jobState = 'running';
let jobEnvelope: unknown = null;
const creates: unknown[] = [];

function jobView(state: string, envelope: unknown): unknown {
  const terminal = ['succeeded', 'failed', 'cancelled', 'timed_out'].indexOf(state) >= 0;
  return {
    id: JOB_ID,
    kind: 'models',
    state,
    reason: null,
    created_ms: 1,
    started_ms: state === 'queued' ? null : 2,
    finished_ms: terminal ? 3 : null,
    envelope,
  };
}

function modelsEnv(models: unknown[], runtime = 'pi'): unknown {
  return {
    ok: true,
    exit_code: 0,
    data: { runtime, models, allowed_executors_set: true },
    output: [],
    messages: [],
    command: [],
    elapsed_ms: 1,
  };
}

function runtimesEnv(): unknown {
  return { ok: true, exit_code: 0, data: RUNTIMES, output: [], messages: [], command: [], elapsed_ms: 0 };
}

function jobEnvelopeOf(data: unknown): unknown {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 0 };
}

function set(name: string, value: (...args: unknown[]) => Promise<unknown>) {
  hoisted.overrides[name] = value;
}

beforeEach(() => {
  vi.useFakeTimers();
  window.location.hash = '';
  jobState = 'running';
  jobEnvelope = null;
  creates.length = 0;
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
  Object.values(hoisted.spies).forEach((s) => s.mockClear());
  set('getRuntimes', () => Promise.resolve(runtimesEnv()));
  set('startJob', (_kind: unknown, runtime: unknown) => {
    creates.push({ kind: _kind, runtime });
    return Promise.resolve({ status: 201, body: jobEnvelopeOf(jobView('queued', null)) });
  });
  set('getJob', () => Promise.resolve({ status: 200, body: jobEnvelopeOf(jobView(jobState, jobEnvelope)) }));
  set('cancelJob', () => Promise.resolve({ status: 200, body: null }));
});

afterEach(() => {
  cleanup();
  resetJobStoreForTests();
  vi.useRealTimers();
  window.location.hash = '';
});

const text = (el: Element | null) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const modalDialogs = () => Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')) as HTMLElement[];
const formDialog = () => {
  const d = modalDialogs().find((x) => Array.from(x.querySelectorAll('label')).some((l) => text(l) === 'ID'));
  expect(d, '表单对话框应开着').toBeTruthy();
  return d as HTMLElement;
};
const buttonByText = (root: ParentNode, label: string) =>
  Array.from(root.querySelectorAll('button')).find((b) => text(b) === label) as HTMLButtonElement | undefined;
function controlByLabel(d: HTMLElement, labelText: string): HTMLInputElement | HTMLSelectElement {
  const label = Array.from(d.querySelectorAll('label')).find((l) => text(l) === labelText) as HTMLElement;
  expect(label, `应有 label「${labelText}」`).toBeTruthy();
  const hit = Array.from(d.querySelectorAll('input, select')).find((el) => el.id === label.getAttribute('for')) as
    | HTMLInputElement
    | HTMLSelectElement;
  expect(hit, `label 关联的控件「${labelText}」应在`).toBeTruthy();
  return hit;
}
async function settle() {
  await act(async () => {
    for (let i = 0; i < 16; i += 1) await Promise.resolve();
  });
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function openForm() {
  render(<NewProfileAction />);
  fireEvent.click(buttonByText(document.body, '新建 profile') as HTMLButtonElement);
  await settle();
  return formDialog();
}

describe('profile 模型字段：[列出模型]', () => {
  it('pi 运行时有 [列出模型]（secondary、sm）；claude-code / opencode / quizs 没有', async () => {
    const d = await openForm();
    const list = buttonByText(d, '列出模型') as HTMLButtonElement;
    expect(list, 'pi 运行时应有 [列出模型]').toBeTruthy();
    expect(list.getAttribute('data-variant')).toBe('secondary');
    expect(list.getAttribute('data-size')).toBe('sm');
    for (const id of ['claude-code', 'opencode']) {
      fireEvent.change(controlByLabel(d, 'runtime'), { target: { value: id } });
      await settle();
      expect(buttonByText(d, '列出模型'), id).toBeUndefined();
      expect(text(d), id).toContain(MODEL_HELP);
    }
    // quizs 一支走档案下拉（hasArchive），同样没有 [列出模型]
    fireEvent.change(controlByLabel(d, 'runtime'), { target: { value: 'quizs' } });
    await advance(400);
    expect(buttonByText(d, '列出模型'), 'quizs').toBeUndefined();
    expect(text(d), 'quizs 一支是档案下拉').not.toContain(MODEL_HELP);
  }, 30000);

  it('成功：起一个 models 作业（kind 与 runtime），完成后出现下拉，选一项 model 填入、手填提示消失', async () => {
    const d = await openForm();
    jobState = 'succeeded';
    jobEnvelope = modelsEnv(MODELS);
    fireEvent.click(buttonByText(d, '列出模型') as HTMLButtonElement);
    await advance(0);
    expect(creates, '创建正文照 jobStore 的口径').toEqual([{ kind: 'models', runtime: 'pi' }]);
    await advance(1000);
    const select = controlByLabel(d, '模型') as HTMLSelectElement;
    expect(select.tagName, '列出后应是下拉').toBe('SELECT');
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toEqual(['stepfun/step-5-preview', 'deepseek/deepseek-chat', 'anthropic/claude-x', '']);
    expect(Array.from(select.options).map((o) => text(o))).toEqual([
      'stepfun/step-5-preview',
      'deepseek/deepseek-chat',
      'anthropic/claude-x',
      '手填…',
    ]);
    expect(text(d), '<redacted> 的行不进下拉').not.toContain('<redacted>');
    // 不自动选第一项：仍是「手填…」，手填提示还在
    expect(select.value).toBe('');
    expect(text(d)).toContain(MODEL_HELP);
    fireEvent.change(controlByLabel(d, 'ID'), { target: { value: 'gate-x' } });
    fireEvent.change(select, { target: { value: 'stepfun/step-5-preview' } });
    await advance(400);
    expect(select.value).toBe('stepfun/step-5-preview');
    expect(text(d), '选了列表项就不显示手填提示').not.toContain(MODEL_HELP);
    expect(text(d)).toContain('--model=stepfun/step-5-preview');
    // 选「手填…」：回到文本框，提示回来，但 model 的值不清空（预览命令照旧带 --model=）。
    fireEvent.change(select, { target: { value: '' } });
    await advance(400);
    const manualField = controlByLabel(d, '模型') as HTMLInputElement;
    expect(manualField.tagName, '选「手填…」回到文本框').toBe('INPUT');
    expect(manualField.value, 'model 的值不清空').toBe('stepfun/step-5-preview');
    expect(text(d), '手填提示回来').toContain(MODEL_HELP);
    expect(text(d)).toContain('--model=stepfun/step-5-preview');
    fireEvent.change(manualField, { target: { value: 'zz/own' } });
    await advance(400);
    expect(text(d)).toContain('--model=zz/own');
  }, 30000);

  it('列表为空：当没列出，仍是文本框', async () => {
    const d = await openForm();
    jobState = 'succeeded';
    jobEnvelope = modelsEnv([]);
    fireEvent.click(buttonByText(d, '列出模型') as HTMLButtonElement);
    await advance(0);
    await advance(1000);
    const field = controlByLabel(d, '模型') as HTMLInputElement;
    expect(field.tagName, '空列表退回文本框').toBe('INPUT');
    expect(text(d)).toContain(MODEL_HELP);
  }, 30000);

  it('作业还在跑：不写「没能列出模型」，按钮写「正在列出模型…」并禁用', async () => {
    const d = await openForm();
    jobState = 'running';
    jobEnvelope = null;
    fireEvent.click(buttonByText(d, '列出模型') as HTMLButtonElement);
    await advance(0);
    expect(text(d), '排队/运行中不是失败').not.toContain('没能列出模型');
    const busy = buttonByText(d, '正在列出模型…') as HTMLButtonElement;
    expect(busy, '跑时按钮写「正在列出模型…」').toBeTruthy();
    expect(busy.disabled).toBe(true);
    // 作业成功之后失败文案也不该出现
    jobState = 'succeeded';
    jobEnvelope = modelsEnv(MODELS);
    await advance(1000);
    expect(text(d)).not.toContain('没能列出模型');
  }, 30000);

  it('列不出来：写「没能列出模型」，文本框照旧可手填', async () => {
    const d = await openForm();
    jobState = 'failed';
    jobEnvelope = { ok: false, exit_code: 1, data: null, output: [], messages: ['ERROR: 列不出模型'], command: [], elapsed_ms: 0 };
    fireEvent.click(buttonByText(d, '列出模型') as HTMLButtonElement);
    await advance(0);
    await advance(1000);
    expect(text(d)).toContain('没能列出模型：ERROR: 列不出模型');
    const field = controlByLabel(d, '模型') as HTMLInputElement;
    expect(field.tagName).toBe('INPUT');
    fireEvent.change(field, { target: { value: 'bb/m1' } });
    await advance(400);
    expect(field.value).toBe('bb/m1');
  }, 30000);

  it('换 runtime：退回文本框且 model 的值保留', async () => {
    const d = await openForm();
    jobState = 'succeeded';
    jobEnvelope = modelsEnv(MODELS);
    fireEvent.click(buttonByText(d, '列出模型') as HTMLButtonElement);
    await advance(0);
    await advance(1000);
    fireEvent.change(controlByLabel(d, '模型'), { target: { value: 'deepseek/deepseek-chat' } });
    await advance(400);
    fireEvent.change(controlByLabel(d, 'runtime'), { target: { value: 'claude-code' } });
    await settle();
    const field = controlByLabel(d, '模型') as HTMLInputElement;
    expect(field.tagName, '换 runtime 退回文本框').toBe('INPUT');
    expect(field.value, 'model 的值保留').toBe('deepseek/deepseek-chat');
    expect(text(d)).toContain(MODEL_HELP);
  }, 30000);
});
