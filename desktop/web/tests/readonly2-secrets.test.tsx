// 凭据页视图自测（合同 D01）：四列、没有「值」列、用在哪里合并、来源四种取值、遮蔽占位、禁用录入、说明与来源小节。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CircleXIcon } from '../src/icons';
import { SecretsIcon } from '../src/icons/frame';
import { SecretsView } from '../src/pages/readonly2/secrets-SecretsView';
import { runSecretRemove } from '../src/pages/readonly2/secrets-entry';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { SecretsData } from '../src/api';

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  delete (window as unknown as { themisHost?: unknown }).themisHost;
});

const DATA: SecretsData = {
  secrets: [
    { name: 'A_ENV', used_by: [{ kind: 'profile', id: 'p1' }, { kind: 'profile', id: 'p2' }, { kind: 'decisions' }], source: 'env' },
    { name: 'B_STORE', used_by: [{ kind: 'decisions' }, { kind: 'profile', id: 'p3' }, { kind: 'weird', id: 'w1' }, { kind: 'weird2' }], source: 'credential_store' },
    { name: 'C_FILE', used_by: [{ kind: 'profile', id: 'p1' }, { kind: 'decisions' }, { kind: 'profile', id: 'p2' }], source: 'file' },
    { name: 'D_NONE', used_by: [], source: 'none' },
    { name: 'E_VAULT', used_by: [{ kind: 'profile', id: '（值不显示）' }], source: 'vault' },
    { name: '（疑似凭据的键名）', used_by: [{ kind: 'profile', id: '<redacted>' }], source: 'env' },
  ],
} as unknown as SecretsData;

function mount() {
  const out = render(<SecretsView data={DATA} />);
  const table = out.container.querySelector('table[aria-label="凭据变量"]') as HTMLTableElement;
  return { ...out, table, rows: Array.from(table.querySelectorAll('tbody tr')) };
}
const cells = (row: Element) => Array.from(row.querySelectorAll('td'));
const text = (el: Element | null) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const rowByName = (rows: Element[], name: string) =>
  rows.find((r) => text(cells(r)[0]).includes(name)) as HTMLElement;

describe('凭据页：表', () => {
  it('四列、没有「值」列、rowHeight 44、每个变量一行', () => {
    const { table, rows } = mount();
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual(['变量名', '用在哪里', '来源', '操作']);
    expect(table.getAttribute('data-row-height')).toBe('44');
    expect(rows).toHaveLength(6);
    expect(Array.from(table.querySelectorAll('th, td')).some((c) => text(c) === '值')).toBe(false);
  });

  it('用在哪里按出现顺序、相邻 profile 合并、决策模型、未知 kind 原样带 id', () => {
    const { rows } = mount();
    expect(text(cells(rowByName(rows, 'A_ENV'))[1])).toBe('profile p1、p2、决策模型');
    expect(text(cells(rowByName(rows, 'B_STORE'))[1])).toBe('决策模型、profile p3、weird w1、weird2');
    expect(text(cells(rowByName(rows, 'C_FILE'))[1])).toBe('profile p1、决策模型、profile p2');
  });

  it('遮蔽占位用 span.tt-masked，只有变量名与 id 三处', () => {
    const { rows, container } = mount();
    const masked = Array.from(container.querySelectorAll('span.tt-masked'));
    expect(masked.map((m) => text(m))).toEqual(['（值不显示）', '（疑似凭据的键名）', '<redacted>']);
    for (const m of masked) expect(m.getAttribute('title')).toBe('内核已遮蔽');
    expect(text(cells(rowByName(rows, 'A_ENV'))[0]).includes('（')).toBe(false);
  });

  it('来源四种取值与未知值的文字、tone、图标、data-source', () => {
    const { rows } = mount();
    const cases: [string, string, string, string, typeof CircleXIcon | null][] = [
      ['A_ENV', 'env', '环境变量', 'success', null],
      ['B_STORE', 'credential_store', '系统凭据库', 'success', SecretsIcon],
      ['C_FILE', 'file', '0600 文件', 'success', null],
      ['D_NONE', 'none', '没有', 'danger', CircleXIcon],
      ['E_VAULT', 'vault', 'vault', 'neutral', null],
    ];
    for (const [name, source, label, tone] of cases) {
      const tag = cells(rowByName(rows, name))[2].querySelector('[data-source]') as HTMLElement;
      expect(tag, name).not.toBeNull();
      expect(tag.getAttribute('data-source')).toBe(source);
      expect(text(tag)).toBe(label);
      expect(tag.getAttribute('data-tone')).toBe(tone);
      const svg = tag.querySelector('svg');
      if (name === 'B_STORE') expect(svg?.getAttribute('width')).toBe('14');
      if (name === 'D_NONE') expect(svg?.getAttribute('width')).toBe('14');
      if (name === 'A_ENV' || name === 'C_FILE' || name === 'E_VAULT') expect(svg).toBeNull();
    }
  });

  it('每行一个禁用的 [录入…]；单元格里没有可聚焦元素', () => {
    const { table, rows } = mount();
    for (const r of rows) {
      const btn = cells(r)[3].querySelector('button') as HTMLButtonElement;
      expect(text(btn)).toBe('录入…');
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute('data-variant')).toBe('secondary');
      expect(btn.getAttribute('data-size')).toBe('sm');
      expect(btn.querySelector('svg')?.getAttribute('width')).toBe('14');
    }
    expect(table.querySelectorAll('tbody td a, tbody td input, tbody td select, tbody td [tabindex]').length).toBe(0);
    expect(table.querySelectorAll('tbody td button:not(:disabled)').length).toBe(0);
  });
});

describe('凭据页：说明、小节与视图结构', () => {
  it('表后一条不可关的 info 说明（不是 Banner、没有 role 与关闭钮）', () => {
    const { container, table } = mount();
    const note = Array.from(container.querySelectorAll('*')).find(
      (e) => text(e) === '录入只在单独的一次性页面里进行，值直接存进系统凭据库；这个界面拿不到值。',
    ) as HTMLElement;
    expect(note).toBeTruthy();
    expect(note.closest('.tt-banner')).toBeNull();
    expect(container.querySelector('button[aria-label="关闭提示"]')).toBeNull();
    expect(container.querySelector('[role="status"], [role="alert"]')).toBeNull();
    expect(table.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('「“来源”标签」小节列出四个标签，在表后', () => {
    const { container, table } = mount();
    const sec = Array.from(container.querySelectorAll('section')).find((s) => {
      const id = s.getAttribute('aria-labelledby');
      const h = id ? document.getElementById(id) : null;
      return !!h && h.tagName === 'H2' && text(h).includes('来源') && text(h).includes('标签');
    }) as HTMLElement;
    expect(sec).toBeTruthy();
    for (const label of ['环境变量', '系统凭据库', '0600 文件', '没有']) expect(text(sec)).toContain(label);
    expect(table.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('视图根 data-page=secrets：不写 data-page-state、不渲染 h1、没有内联 style', () => {
    const { container } = mount();
    const root = container.querySelector('[data-page="secrets"]') as HTMLElement;
    expect(root).not.toBeNull();
    expect(root.hasAttribute('data-page-state')).toBe(false);
    expect(root.querySelector('[data-page-state]')).toBeNull();
    expect(root.querySelector('h1')).toBeNull();
    expect(root.querySelector('[style]')).toBeNull();
    for (const s of Array.from(root.querySelectorAll('section'))) {
      const id = s.getAttribute('aria-labelledby');
      expect(id).toBeTruthy();
      expect(document.getElementById(id as string)?.tagName).toBe('H2');
    }
  });
});

async function settleSecrets() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

describe('runSecretRemove：删除已录入凭据变量（R2）', () => {
  it('未接入服务连接时返回 error', async () => {
    setLiveClientForTests(undefined);
    expect(await runSecretRemove('OPENAI_API_KEY')).toEqual({
      kind: 'error',
      message: '没有可用的服务连接',
    });
  });

  it('按存储来源映射移除结果，并在 failed / error / abort 时保持边界', async () => {
    const calls: Array<{ path: string; body: unknown; timeout?: number }> = [];
    let nextReply: { status: number; body: unknown } | Error = {
      status: 200,
      body: { ok: true, exit_code: 0, data: { name: 'A B', removed_from: ['windows-credential-manager'] }, output: [], messages: [], command: [], elapsed_ms: 1 },
    };
    setLiveClientForTests({
      get: async () => { throw new Error('unused'); },
      post: async () => { throw new Error('unused'); },
      getRaw: async () => { throw new Error('unused'); },
      postRaw: async (path, body, timeout) => {
        calls.push({ path, body, timeout });
        if (nextReply instanceof Error) throw nextReply;
        return nextReply as { status: number; body: never };
      },
    } as unknown as LiveClient);

    expect(await runSecretRemove('A B')).toEqual({ kind: 'succeeded', message: '已从系统凭据库移除' });
    expect(calls[0]).toEqual({ path: '/api/v1/secrets/A%20B/remove', body: {}, timeout: 30 });

    nextReply = {
      status: 200,
      body: { ok: true, exit_code: 0, data: { name: 'K_FILE', removed_from: ['file'] }, output: [], messages: [], command: [], elapsed_ms: 1 },
    };
    expect(await runSecretRemove('K_FILE')).toEqual({ kind: 'succeeded', message: '已从本机凭据文件移除' });

    nextReply = {
      status: 200,
      body: { ok: true, exit_code: 0, data: { name: 'K_BOTH', removed_from: ['windows-credential-manager', 'file'] }, output: [], messages: [], command: [], elapsed_ms: 1 },
    };
    expect(await runSecretRemove('K_BOTH')).toEqual({ kind: 'succeeded', message: '已从系统凭据库与本机文件移除' });

    nextReply = {
      status: 200,
      body: { ok: false, exit_code: 2, data: null, output: [], messages: ['删除出错'], command: [], elapsed_ms: 1 },
    };
    expect(await runSecretRemove('K_FAIL')).toEqual({ kind: 'failed', message: '删除出错' });

    nextReply = {
      status: 503,
      body: { ok: false, exit_code: null, data: null, output: [], messages: ['队列繁忙'], command: [], elapsed_ms: 1 },
    };
    expect(await runSecretRemove('K_BUSY')).toEqual({ kind: 'error', message: '队列繁忙' });

    nextReply = new Error('连接断开');
    expect(await runSecretRemove('K_ERR')).toEqual({ kind: 'error', message: '连接断开' });

    const ctrl = new AbortController();
    ctrl.abort();
    const countBefore = calls.length;
    let settled = false;
    void runSecretRemove('K_ABORT', ctrl.signal).then(() => { settled = true; });
    await settleSecrets();
    expect(calls.length).toBe(countBefore);
    expect(settled).toBe(false);
  });
});

describe('SecretsView 实时模式：凭据变量删除按钮与确认流程（R2）', () => {
  it('仅 credential_store/file 在实时+宿主环境下渲染「删除」，source=env/none/vault/遮蔽行不渲染', async () => {
    const postRaw = vi.fn(async () => ({
      status: 200,
      body: { ok: true, exit_code: 0, data: { name: 'B_STORE', removed_from: ['windows-credential-manager'] }, output: [], messages: [], command: [], elapsed_ms: 1 },
    }));
    setLiveClientForTests({
      get: async () => { throw new Error('unused'); },
      post: async () => { throw new Error('unused'); },
      getRaw: async () => { throw new Error('unused'); },
      postRaw: postRaw as unknown as LiveClient['postRaw'],
    });
    (window as unknown as { themisHost?: unknown }).themisHost = {
      openSecretWindow: vi.fn(async () => ({ ok: true })),
    };
    const reload = vi.fn(async () => {});

    const { container } = render(<SecretsView data={DATA} reload={reload} />);
    const rows = Array.from(container.querySelectorAll('table[aria-label="凭据变量"] tbody tr'));
    const hasDeleteBtn = (name: string) =>
      Array.from(cells(rowByName(rows, name))[3].querySelectorAll('button')).some((b) => text(b) === '删除');

    expect(hasDeleteBtn('B_STORE')).toBe(true);
    expect(hasDeleteBtn('C_FILE')).toBe(true);
    expect(hasDeleteBtn('A_ENV')).toBe(false);
    expect(hasDeleteBtn('D_NONE')).toBe(false);
    expect(hasDeleteBtn('E_VAULT')).toBe(false);
    expect(hasDeleteBtn('（疑似凭据的键名）')).toBe(false);

    // 点 B_STORE 删除按钮 -> 二次确认弹窗 -> 点取消不发请求
    const bDeleteBtn = Array.from(cells(rowByName(rows, 'B_STORE'))[3].querySelectorAll('button')).find((b) => text(b) === '删除')!;
    fireEvent.click(bDeleteBtn);
    await settleSecrets();
    const dlg1 = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dlg1).not.toBeNull();
    expect(text(dlg1)).toContain('删除凭据变量 B_STORE？');
    expect(text(dlg1)).toContain('系统凭据库');
    fireEvent.click(Array.from(dlg1.querySelectorAll('button')).find((b) => text(b) === '取消')!);
    await settleSecrets();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(postRaw).not.toHaveBeenCalled();

    // 再次点击删除并确认删除 -> 调用 /api/v1/secrets/B_STORE/remove 并触发 reload
    fireEvent.click(bDeleteBtn);
    await settleSecrets();
    const dlg2 = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(Array.from(dlg2.querySelectorAll('button')).find((b) => text(b) === '确认删除')!);
    await settleSecrets();
    expect(postRaw).toHaveBeenCalledWith('/api/v1/secrets/B_STORE/remove', {}, 30);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(text(cells(rowByName(rows, 'B_STORE'))[3])).toContain('已从系统凭据库移除');
  });
});
