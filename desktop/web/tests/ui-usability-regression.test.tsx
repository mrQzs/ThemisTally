// M3 交互逻辑与样式回归测试：
// 1) TaskListView ArrowDown/ArrowUp/Home/End 焦点跟随与空匹配 [清除筛选]
// 2) IntegratePreviewAction 运行中禁用、初始「确认」、终态「重新预演」
// 3) RoleMatcherModal previewDirty 在回答/范围/调度选项变更时提示、重新生成后清除
// 4) ProfileForm 凭据变量输入框按 Enter 添加环境变量（含非法校验）
// 5) logs-SearchPanel 输入变化立即清除 qError / maxError
// 6) 关键 CSS 布局与溢出防护规则回归
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Envelope, IntegrationPreview, JobState, JobView, StatusRow, UsageData } from '../src/api';
import type { AttemptGroup } from '../src/pages/tasks/tasks-groups';

const hoisted = vi.hoisted(() => ({
  spies: {} as Record<string, ReturnType<typeof vi.fn>>,
  overrides: {} as Record<string, (...args: unknown[]) => unknown>,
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

const { TaskListView } = await import('../src/pages/tasks/TaskListView');
const { default: TasksPage } = await import('../src/pages/TasksPage');
const { default: SecretsPage } = await import('../src/pages/SecretsPage');
const { resetMockProfileBindingsForTests } = await import('../src/api');
const { IntegratePreviewAction } = await import('../src/writes/IntegratePreviewAction');
const { RoleMatcherModal } = await import('../src/pages/RoleMatcherModal');
const { NewProfileAction } = await import('../src/writes/ProfileForm');
const { SearchPanel } = await import('../src/pages/readonly2/logs-SearchPanel');
const { resetIntegrateStoreForTests } = await import('../src/jobs/integrateStore');
const { setLiveClientForTests } = await import('../src/live/mode');

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 16; i += 1) await Promise.resolve();
  });
}

function textOf(el: Element | null | undefined): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}

function findButton(root: ParentNode, label: string): HTMLButtonElement {
  const hit = (Array.from(root.querySelectorAll('button')) as HTMLButtonElement[]).find((b) => textOf(b) === label);
  expect(hit, `找不到按钮「${label}」`).toBeTruthy();
  return hit!;
}

function controlByLabel(root: ParentNode, labelText: string): HTMLInputElement | HTMLSelectElement {
  const label = (Array.from(root.querySelectorAll('label')) as HTMLLabelElement[]).find((l) => textOf(l) === labelText);
  expect(label, `找不到 label「${labelText}」`).toBeTruthy();
  const forId = label!.getAttribute('for');
  const ctrl = (Array.from(root.querySelectorAll('input, select')) as Array<HTMLInputElement | HTMLSelectElement>).find(
    (el) => el.id === forId,
  );
  expect(ctrl, `找不到控件「${labelText}」`).toBeTruthy();
  return ctrl!;
}

beforeEach(() => {
  window.location.hash = '';
  setLiveClientForTests(undefined);
  resetIntegrateStoreForTests();
  resetMockProfileBindingsForTests();
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
  Object.values(hoisted.spies).forEach((s) => s.mockClear());
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  resetIntegrateStoreForTests();
  resetMockProfileBindingsForTests();
  window.location.hash = '';
  vi.useRealTimers();
});

const statusRow = (over: Record<string, unknown>): StatusRow => ({
  attempt: 't/attempt-001',
  task_id: 't',
  plan_version: 1,
  attempt_no: 1,
  state: 'RUNNING',
  started: true,
  exit_code: null,
  wall_seconds: null,
  events_ok: true,
  violations: null,
  checks: '-',
  check_mode: null,
  verdict: null,
  failure_class: null,
  human_minutes: null,
  tokens: null,
  cost: null,
  cost_status: 'unknown',
  ...over,
} as unknown as StatusRow);

const TASK_ROWS: StatusRow[] = [
  statusRow({ attempt: 'alpha/attempt-001', task_id: 'alpha', attempt_no: 1, state: 'NEEDS_REVIEW' }),
  statusRow({ attempt: 'beta/attempt-001', task_id: 'beta', attempt_no: 1, state: 'PASS' }),
  statusRow({ attempt: 'gamma/attempt-001', task_id: 'gamma', attempt_no: 1, state: 'RUNNING' }),
];

function TaskListHarness({ initialGroups = [] as AttemptGroup[] }: { initialGroups?: AttemptGroup[] }) {
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  const [groups, setGroups] = useState<AttemptGroup[]>(initialGroups);
  return (
    <TaskListView
      rows={TASK_ROWS}
      selectedTask={selectedTask}
      groups={groups}
      onSelectTask={setSelectedTask}
      onGroupsChange={setGroups}
      onOpenAttempt={() => undefined}
      mock="data"
      navigate={() => undefined}
    />
  );
}

describe('M3 UI Usability Regression', () => {
  it('TaskListView: ArrowDown/ArrowUp/Home/End 移动 DOM 焦点，空匹配时 [清除筛选] 重置检索词与分组', () => {
    render(<TaskListHarness />);
    const options = () => Array.from(document.querySelectorAll('li[role="option"]')) as HTMLElement[];
    expect(options()).toHaveLength(3);

    options()[0].focus();
    expect(document.activeElement).toBe(options()[0]);

    fireEvent.keyDown(options()[0], { key: 'ArrowDown' });
    expect(options()[1].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(options()[1]);

    fireEvent.keyDown(options()[1], { key: 'ArrowUp' });
    expect(options()[0].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(options()[0]);

    fireEvent.keyDown(options()[0], { key: 'End' });
    expect(options()[2].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(options()[2]);

    fireEvent.keyDown(options()[2], { key: 'Home' });
    expect(options()[0].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(options()[0]);

    // 同时启用分组筛选 + 搜索词造成空匹配，再点击「清除筛选」一次性复位
    const runningChip = document.querySelector('button[data-group="running"]') as HTMLButtonElement;
    fireEvent.click(runningChip);
    expect(runningChip.getAttribute('aria-pressed')).toBe('true');
    expect(options()).toHaveLength(1);

    const searchInput = document.querySelector('input[type="search"]') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'no-such-task' } });
    expect(options()).toHaveLength(0);
    expect(textOf(document.body)).toContain('没有符合条件的任务');

    const clearBtn = findButton(document, '清除筛选');
    fireEvent.click(clearBtn);

    expect(searchInput.value).toBe('');
    expect(runningChip.getAttribute('aria-pressed')).toBe('false');
    expect(options()).toHaveLength(3);
  });

  it('IntegratePreviewAction: 初始为「确认」、运行中禁用、终态切换为「重新预演」并支持再次触发', async () => {
    const sha = 'a'.repeat(40);
    const previewOk: IntegrationPreview = {
      schema_version: 'integration-preview.v1',
      attempt: 'demo-task/attempt-001',
      run_dir: '.agent/runs/demo-task/attempt-001',
      contract: '.agent/plans/demo-task.v1.md',
      target: 'main',
      base: sha,
      head: sha,
      merge_base: sha,
      landing: 'ff',
      candidate_tree: sha,
      merged_tree: sha,
      conflicts: [],
      checks_reused: null,
      checks: [],
      modified_by_checks: [],
      unexpected_files_by_checks: [],
      ok: true,
      reasons: [],
      record: 'r',
    };
    const emptyEnv: Envelope<unknown> = { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 0 };
    const makeJob = (state: JobState): JobView => ({
      id: 'job-prev-1',
      kind: 'integrate-preview',
      state,
      reason: null,
      created_ms: 1,
      started_ms: state === 'queued' ? null : 2,
      finished_ms: state === 'succeeded' ? 3 : null,
      envelope: state === 'succeeded' ? { ...emptyEnv, data: previewOk } : null,
    });

    let pollState: JobState = 'running';
    let startCalls = 0;
    setLiveClientForTests({
      get: async <T,>() => emptyEnv as Envelope<T>,
      post: async <T,>() => ({ status: 200, body: emptyEnv as Envelope<T> }),
      getRaw: async <T,>() => ({ status: 200, body: makeJob(pollState) as T }),
      postRaw: async <T,>() => {
        startCalls += 1;
        return { status: 201, body: makeJob('queued') as T };
      },
    });

    vi.useFakeTimers();
    render(<IntegratePreviewAction task="demo-task" attempt="attempt-001" />);

    fireEvent.click(screen.getByRole('button', { name: '集成预演' }));
    const dlg = screen.getByRole('dialog');
    const initialBtn = within(dlg).getByRole('button', { name: '确认' }) as HTMLButtonElement;
    expect(initialBtn.disabled).toBe(false);

    fireEvent.click(initialBtn);
    await settle();
    expect(startCalls).toBe(1);

    // active 态按钮保持「确认」但 disabled
    const activeBtn = within(screen.getByRole('dialog')).getByRole('button', { name: '确认' }) as HTMLButtonElement;
    expect(activeBtn.disabled).toBe(true);

    // 推进到终态 succeeded
    pollState = 'succeeded';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await settle();

    const rerunBtn = within(screen.getByRole('dialog')).getByRole('button', { name: '重新预演' }) as HTMLButtonElement;
    expect(rerunBtn.disabled).toBe(false);
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: '确认' })).toBeNull();

    fireEvent.click(rerunBtn);
    await settle();
    expect(startCalls).toBe(2);
  });

  it('RoleMatcherModal: 预览后修改答案、范围或调度复选框均显示 previewDirty 提示，重新生成后清除', async () => {
    hoisted.overrides['getMatchQuestionnaire'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        questions: [
          {
            id: 'q1',
            code: 'Q1',
            title: '预算偏好',
            options: [
              { value: 'low', label: '低成本' },
              { value: 'high', label: '高质量' },
            ],
          },
        ],
        defaults: { q1: 'low' },
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['recommendMatch'] = async () => ({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          recommendations: [
            {
              target: 'executor',
              preserved: false,
              recommendedProfile: 'p-fast',
              recommendedThinking: 'medium',
              candidates: [{ provider: 'openai', model: 'gpt-5', score: 0.95 }],
            },
          ],
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 1,
      },
    });

    render(<RoleMatcherModal open onClose={() => undefined} onApplied={() => undefined} />);
    await settle();

    const dlg = screen.getByRole('dialog');
    // 尚未预览前更改选项不展示变更提示
    fireEvent.change(controlByLabel(dlg, '匹配范围'), { target: { value: 'hub' } });
    expect(textOf(dlg)).not.toContain('问卷或范围已变更');

    fireEvent.click(findButton(dlg, '生成推荐预览'));
    await settle();
    const previewBox = dlg.querySelector('.tt-matcher__preview') as HTMLElement;
    expect(previewBox).not.toBeNull();
    expect(textOf(previewBox)).not.toContain('问卷或范围已变更');

    // 1) 修改问卷答案
    fireEvent.change(controlByLabel(dlg, 'Q1 · 预算偏好'), { target: { value: 'high' } });
    expect(textOf(previewBox)).toContain('问卷或范围已变更，可重新点击「生成推荐预览」');

    // 重新点击生成推荐预览清除提示
    fireEvent.click(findButton(dlg, '生成推荐预览'));
    await settle();
    expect(textOf(previewBox)).not.toContain('问卷或范围已变更');

    // 2) 修改范围
    fireEvent.change(controlByLabel(dlg, '匹配范围'), { target: { value: 'dispatcher' } });
    expect(textOf(previewBox)).toContain('问卷或范围已变更，可重新点击「生成推荐预览」');

    fireEvent.click(findButton(dlg, '生成推荐预览'));
    await settle();
    expect(textOf(previewBox)).not.toContain('问卷或范围已变更');

    // 3) 切换「同时覆盖交互式/默认关闭的调度角色」
    const cb = within(dlg).getByRole('checkbox');
    fireEvent.click(cb);
    expect(textOf(previewBox)).toContain('问卷或范围已变更，可重新点击「生成推荐预览」');
  });

  it('ProfileForm: 在凭据变量输入框按 Enter 添加环境变量并校验格式', async () => {
    hoisted.overrides['getRuntimes'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { runtimes: [{ id: 'pi', adapter: 'pi' }] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });

    render(<NewProfileAction />);
    fireEvent.click(findButton(document, '新建 profile'));
    await settle();

    const dlg = screen.getByRole('dialog');
    const envInput = controlByLabel(dlg, '凭据变量') as HTMLInputElement;

    // 非法变量名按 Enter：报错且不添加 Tag
    fireEvent.change(envInput, { target: { value: '9BAD' } });
    fireEvent.keyDown(envInput, { key: 'Enter' });
    expect(textOf(dlg)).toContain('变量名只能用字母、数字与下划线');
    expect(dlg.querySelectorAll('.tt-tag')).toHaveLength(0);

    // 合法变量名按 Enter：清除错误并添加 Tag
    fireEvent.change(envInput, { target: { value: 'OPENAI_API_KEY' } });
    fireEvent.keyDown(envInput, { key: 'Enter' });
    expect(envInput.value).toBe('');
    expect(Array.from(dlg.querySelectorAll('.tt-tag')).map(textOf)).toEqual(['OPENAI_API_KEY']);
  });

  it('logs-SearchPanel: 输入变化时立即清除 qError 与 maxError', async () => {
    const usage = {
      executor: { attempts: [], counts: { known: 0, partial: 0, unknown: 0 }, skipped_links: 0, totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }, by_model: [] },
      planner: null,
    } as unknown as UsageData;
    const searchLogs = vi.fn();

    const { container } = render(<SearchPanel usage={usage} searchLogs={searchLogs} />);
    const form = container.querySelector('form') as HTMLFormElement;
    const qInput = form.querySelector('input[type="search"]') as HTMLInputElement;
    const maxInput = form.querySelector('input[type="number"]') as HTMLInputElement;

    fireEvent.change(maxInput, { target: { value: '0' } });
    fireEvent.submit(form);
    expect(searchLogs).not.toHaveBeenCalled();
    expect(textOf(form)).toContain('先输入要检索的内容');
    expect(textOf(form)).toContain('最多条数必须是不小于 1 的整数');
    expect(qInput.getAttribute('aria-invalid')).toBe('true');
    expect(maxInput.getAttribute('aria-invalid')).toBe('true');

    // 修改 q 立即清除 qError，保留 maxError
    fireEvent.change(qInput, { target: { value: 'err' } });
    expect(textOf(form)).not.toContain('先输入要检索的内容');
    expect(qInput.getAttribute('aria-invalid')).toBeNull();
    expect(textOf(form)).toContain('最多条数必须是不小于 1 的整数');

    // 修改 max 立即清除 maxError
    fireEvent.change(maxInput, { target: { value: '20' } });
    expect(textOf(form)).not.toContain('最多条数必须是不小于 1 的整数');
    expect(maxInput.getAttribute('aria-invalid')).toBeNull();
  });

  it('TasksPage: 从详情页切回 #/tasks 或切到 #/overview 不因 PageFrame 复用崩溃', async () => {
    window.location.hash = '#/tasks/logs-cat/attempt-002?mock=data';
    const first = render(<TasksPage />);
    await settle();
    expect(first.container.querySelector('[data-page="tasks"]')).toBeNull();
    expect(textOf(first.container)).toContain('logs-cat');

    // 1) detail -> list (#/tasks?mock=data): 独立 key="list" 卸载 detail PageFrame，避免把 AttemptDetailData 传给 TaskListLive
    window.location.hash = '#/tasks?mock=data';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await settle();
    expect(first.container.querySelector('[data-page="tasks"]')).not.toBeNull();
    first.unmount();

    // 2) detail -> non-tasks (#/overview?mock=data): hashchange 忽略非 tasks 路由，不切入 list 分支也不调 getStatus
    window.location.hash = '#/tasks/logs-cat/attempt-002?mock=data';
    const second = render(<TasksPage />);
    await settle();
    expect(textOf(second.container)).toContain('logs-cat');

    hoisted.spies['getStatus'].mockClear();
    window.location.hash = '#/overview?mock=data';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await settle();
    expect(second.container.querySelector('[data-page="tasks"]')).toBeNull();
    expect(hoisted.spies['getStatus']).not.toHaveBeenCalled();
  });

  it('CSS 布局与溢出防护规则回归：tasks/overview/hub/runtimes/logs/plugins/write-flow', () => {
    const readCss = (rel: string) => readFileSync(resolve(process.cwd(), 'src', rel), 'utf8');

    const tasksCss = readCss('pages/tasks/tasks-list.css');
    expect(tasksCss).toMatch(/\.tasks-list__table\s*\{[^}]*overflow-x:\s*auto/);
    expect(tasksCss).toMatch(/\.tasks-list__table\s*\{[^}]*max-width:\s*100%/);
    expect(tasksCss).toMatch(/\.tasks-list__table-wrap\s*\{\s*min-width:\s*1040px;/);
    expect(tasksCss).toContain('@container tt-content (max-width: 807px)');

    const overviewCss = readCss('pages/readonly1/overview-styles.css');
    expect(overviewCss).toContain('@container tt-content (max-width: 807px)');
    expect(overviewCss).toMatch(/\.ov-row__info\s*\{[^}]*flex-wrap:\s*wrap/);

    const hubCss = readCss('pages/readonly1/hub-styles.css');
    expect(hubCss).toMatch(/\.hub__toolbar\s*\{[^}]*display:\s*flex/);
    expect(hubCss).toMatch(/\.hub-task-ops\s*\{[^}]*gap:\s*var\(--tt-space-1\)/);
    expect(hubCss).toMatch(/\.hub-task-done\s*\{[^}]*var\(--tt-tone-info-bg\)/);

    const runtimesCss = readCss('pages/readonly1/runtimes-styles.css');
    expect(runtimesCss).toMatch(/\.rt-cmd\s*\{[^}]*text-overflow:\s*ellipsis/);

    const logsCss = readCss('pages/readonly2/logs-styles.css');
    expect(logsCss).toMatch(/\.r2-search__form\s*>\s*\.tt-field:has\(\s*>\s*\.r2-search__q\s*\)\s*\{[^}]*flex:\s*1\s+1\s+320px/);
    expect(logsCss).not.toMatch(/\.r2-search__q\s*\{[^}]*flex:\s*1\s+1\s+320px/);
    expect(logsCss).toMatch(/\.r2-search__form\s*\{[^}]*align-items:\s*flex-start/);
    expect(logsCss).toContain('margin-top: 20px;');

    const pluginsCss = readCss('pages/readonly2/plugins-styles.css');
    expect(pluginsCss).toContain('@container tt-content (max-width: 807px)');
    expect(pluginsCss).toContain('grid-template-columns: minmax(0, 1fr);');

    const writeFlowCss = readCss('writes/write-flow.css');
    expect(writeFlowCss).toContain('overflow-wrap: anywhere;');
  });

  it('SecretsPage: 两步式添加向导（第1步选供应商 → 第2步配密钥）、默认折叠 <details>、支持通义千问等国产预设搜索与自定义中转自动展开 (R3/R4)', async () => {
    render(<SecretsPage />);
    await settle();

    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dlg = screen.getByRole('dialog');

    // 第 1 步仅展示供应商选择，不混杂密钥输入和高级设置
    expect(dlg.querySelector('[data-wizard-step="1"]')).not.toBeNull();
    expect(textOf(dlg.querySelector('.tt-dialog__title'))).toContain('第 1 步：选择供应商');
    expect(dlg.querySelector('details.tt-accounts__advanced')).toBeNull();

    // 切换国产预设 Tab，验证主流国产平台齐备
    fireEvent.click(findButton(dlg, '国产模型 / Coding Plan'));
    for (const presetId of [
      'aliyun-bailian',
      'aliyun-bailian-coding',
      'zhipu-open',
      'volcengine-ark',
      'moonshot-kimi',
      'tencent-hunyuan',
      'iflytek-spark',
      'baidu-qianfan',
      'baichuan',
      'lingyi-yi',
      'modelscope',
    ]) {
      expect(dlg.querySelector(`[data-preset-id="${presetId}"]`), `缺少预设 ${presetId}`).not.toBeNull();
    }

    // 搜索「通义千问」并选中阿里云百炼预设 -> 自动进入第 2 步
    fireEvent.click(findButton(dlg, '全部预设'));
    const search = dlg.querySelector('input[aria-label="搜索供应商预设"]') as HTMLInputElement;
    fireEvent.change(search, { target: { value: '通义千问' } });
    const qwenPreset = dlg.querySelector('[data-preset-id="aliyun-bailian"]') as HTMLButtonElement;
    expect(qwenPreset).not.toBeNull();
    fireEvent.click(qwenPreset);

    expect(dlg.querySelector('[data-wizard-step="2"]')).not.toBeNull();
    expect(textOf(dlg.querySelector('.tt-dialog__title'))).toContain('第 2 步：配置密钥');
    expect(textOf(dlg)).toContain('已自动填入「通义千问 / 阿里云百炼 DashScope (Qwen)」的接口地址，填写下方 API Key 保存后即可在「角色与模型」里选用模型。');
    const advDetails = dlg.querySelector('details.tt-accounts__advanced') as HTMLDetailsElement;
    expect(advDetails).not.toBeNull();
    expect(advDetails.open).toBe(false);
    expect((controlByLabel(dlg, '显示名称（可选）') as HTMLInputElement).value).toBe('通义千问 / 阿里云百炼 DashScope (Qwen)');
    // 凭据表单不再强制单一「默认模型」，改为 CC Switch 可选模型快捷添加与手动新增
    expect(textOf(dlg)).not.toContain('默认模型（可选）');
    expect(controlByLabel(dlg, '新增可选模型（读取不到接口模型时手动添加）')).toBeTruthy();
    expect(findButton(dlg, '+ qwen3-max')).toBeTruthy();

    // 点选快捷模型加入可选列表，再次点击可取消
    fireEvent.click(findButton(dlg, '+ qwen3-max'));
    expect(dlg.querySelector('[data-custom-model="qwen3-max"]')).not.toBeNull();
    expect(findButton(dlg, '✓ qwen3-max')).toBeTruthy();

    // 点击「上一步」返回第 1 步，且允许重新点击「下一步：配置密钥」或改选自定义 OpenAI 中转
    fireEvent.click(findButton(dlg, '上一步'));
    expect(dlg.querySelector('[data-wizard-step="1"]')).not.toBeNull();
    expect(findButton(dlg, '下一步：配置密钥')).toBeTruthy();

    // 选择自定义 OpenAI 中转（空 baseUrl）时进入第 2 步并自动展开 <details>
    const searchAgain = dlg.querySelector('input[aria-label="搜索供应商预设"]') as HTMLInputElement;
    fireEvent.change(searchAgain, { target: { value: '' } });
    fireEvent.click(dlg.querySelector('[data-preset-id="custom-openai"]') as HTMLButtonElement);
    expect(dlg.querySelector('[data-wizard-step="2"]')).not.toBeNull();
    const advAfterCustom = dlg.querySelector('details.tt-accounts__advanced') as HTMLDetailsElement;
    expect(advAfterCustom.open).toBe(true);
  });

  it('AccountsSection: 凭据添加即完成（无「待启用/一键启用」），配置角色后显示「角色 → 对应模型」并支持串行解绑删除 (R2/R5)', async () => {
    let store: AccountSummaryLike[] = [];
    let boundAcct: string | null = null;
    let roleConfigured = false;
    type AccountSummaryLike = {
      account_id: string;
      provider: string;
      auth_mode: 'api_key';
      status: 'active';
      label?: string | null;
      models?: string[] | null;
      has_secret: boolean;
      has_refresh_token: boolean;
    };

    hoisted.overrides['listSecrets'] = async () => ({
      ok: true, exit_code: 0, data: { secrets: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getQuizsLive'] = async () => ({
      ok: true, exit_code: 0, data: { live: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true, exit_code: 0, data: { config_home: '/mock', accounts: [...store] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        profiles: [
          {
            id: 'ds-coder',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'deepseek',
            model: 'deepseek-chat',
            options: { thinking: 'high' },
            credential_env: [],
            ...(boundAcct ? { account: boundAcct } : {}),
          },
        ],
      },
      output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        roles: roleConfigured
          ? [
              {
                role: 'execution',
                binding: { mode: 'headless', profile: 'ds-coder' },
                profile: 'ds-coder',
              },
            ]
          : [],
      },
      output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getHubRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        posts: roleConfigured ? [{ post: 'coordinator', profile: 'ds-coder', source: 'config' }] : [],
      },
      output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['loginAccount'] = async (raw: unknown) => {
      const args = raw as { provider: string; account_id: string; label?: string; models?: string[] };
      const next: AccountSummaryLike = {
        account_id: args.account_id,
        provider: args.provider,
        auth_mode: 'api_key',
        status: 'active',
        label: args.label ?? null,
        models: args.models ?? null,
        has_secret: true,
        has_refresh_token: false,
      };
      store = [...store.filter((a) => a.account_id !== args.account_id), next];
      return { status: 200, body: { ok: true, exit_code: 0, data: { account: next }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['preview'] = async (_action: unknown, rawArgs: unknown) => {
      const args = rawArgs as { profile: string; account?: string };
      return {
        status: 200,
        body: {
          ok: true,
          exit_code: 0,
          data: {
            confirmation: `confirm-${args.account ? 'bind' : 'unbind'}`,
            command: ['config', 'profile', 'edit', args.profile],
            warnings: [],
            binding_changes: [],
            hub_changes: [],
            running_turns: [],
            running_attempts: [],
            notes: [],
            needs_yes: false,
          },
          output: [], messages: [], command: [], elapsed_ms: 1,
        },
      };
    };
    hoisted.overrides['bindProfileAccount'] = async (_profId: unknown, acctId: unknown) => {
      boundAcct = String(acctId) || null;
      return { status: 200, body: { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['logoutAccount'] = async (rawId: unknown) => {
      const id = String(rawId);
      store = store.filter((a) => a.account_id !== id);
      return { status: 200, body: { ok: true, exit_code: 0, data: { account_id: id, removed_record: true, removed_secret: true }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };

    render(<SecretsPage />);
    await settle();

    // 0 凭据、0 角色绑定时，不渲染未配置凭据的裸 Profile 列表
    expect(textOf(document.body)).not.toContain('ds-coder');
    expect(textOf(document.body)).not.toContain('已有模型与凭据状态');

    // 新增 DeepSeek 凭据（无需填默认模型，添加即完成）
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dlg = screen.getByRole('dialog');
    fireEvent.click(dlg.querySelector('[data-preset-id="deepseek-api"]') as HTMLButtonElement);
    fireEvent.change(controlByLabel(dlg, 'API Key'), { target: { value: 'sk-deepseek-novice-123456' } });
    fireEvent.click(findButton(dlg, '保存 API Key'));
    await settle();

    // 不再出现「未绑定」「待启用（尚未关联到模型）」「一键启用」等冗余状态
    expect(textOf(document.body)).not.toContain('未绑定');
    expect(textOf(document.body)).not.toContain('待启用');
    expect(textOf(document.body)).not.toContain('一键启用');
    const acctRow = document.querySelector('[data-account-id="deepseek-api-default"]') as HTMLElement;
    expect(acctRow).not.toBeNull();
    expect(textOf(document.body)).toContain('当前还没有为角色分配模型');

    // 模拟用户在「角色与模型」中完成角色配置后刷新 -> 显示「角色 → 对应模型」
    boundAcct = 'deepseek-api-default';
    roleConfigured = true;
    fireEvent.click(findButton(document, '刷新账号'));
    await settle();

    expect(textOf(document.body)).toContain('角色与已配置模型（2 项）');
    const execBinding = document.querySelector('[data-role-binding="role:execution"]') as HTMLElement;
    const coordBinding = document.querySelector('[data-role-binding="hub:coordinator"]') as HTMLElement;
    expect(execBinding).not.toBeNull();
    expect(textOf(execBinding)).toContain('执行端');
    expect(textOf(execBinding)).toContain('deepseek/deepseek-chat');
    expect(coordBinding).not.toBeNull();
    expect(textOf(coordBinding)).toContain('协调人');
    expect(textOf(coordBinding)).toContain('deepseek/deepseek-chat');
    expect(textOf(document.querySelector('[data-account-id="deepseek-api-default"]'))).toContain('已用于 执行端、协调人');

    // 点击「删除」-> 确认框列出关联模型并默认勾选解除绑定 -> 串行解绑并删除
    fireEvent.click(findButton(document.querySelector('[data-account-id="deepseek-api-default"]')!, '删除'));
    await settle();
    const delDlg = screen.getByRole('dialog');
    expect(textOf(delDlg)).toContain('ds-coder');
    expect(delDlg.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(findButton(delDlg, '确认删除'));
    await settle();

    expect(hoisted.spies['bindProfileAccount']).toHaveBeenLastCalledWith('ds-coder', '', 'confirm-unbind');
    expect(hoisted.spies['logoutAccount']).toHaveBeenCalledWith('deepseek-api-default');
    expect(document.querySelector('[data-account-id="deepseek-api-default"]')).toBeNull();
    expect(document.querySelector('[data-role-binding="role:execution"]')).toBeNull();
  });
});
