// 信件抽屉自测（合同第 13 步 / D06）：读取中、出错与重试、空、列表四态；未读标签、展开与收起、正文里的 HTML 字样
// 原样显示成文字；只认最后一次请求，卸载后不写状态。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { HubLettersDrawer, type HubLettersReader } from '../src/pages/readonly1/hub-LettersDrawer';
import { HUB_LETTERS_DATA } from '../src/mock/hub-letters';
import type { Envelope, HubLettersData } from '../src/api';

afterEach(cleanup);

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function ok(data: HubLettersData, command: string[]): Envelope<HubLettersData> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 };
}

function bad(messages: string[]): Envelope<HubLettersData> {
  return { ok: false, exit_code: 1, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}

/** 换一个任务号与正文的信件数据（只认最后一次请求的用例用它区分新旧结果）。 */
function lettersOf(task: string, body: string): HubLettersData {
  return {
    schema_version: 'hub-letters.v1',
    task,
    letters: [{ ...HUB_LETTERS_DATA.letters[0]!, msg_id: `${task}-letter`, body }],
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

async function mount(load: HubLettersReader, task = 'T072'): Promise<{ container: HTMLElement }> {
  const out = render(<HubLettersDrawer task={task} title={null} load={load} />);
  await settle();
  return out;
}

const sample = (): HubLettersReader => () => Promise.resolve(ok(HUB_LETTERS_DATA, ['config', 'hub', 'letters', '--task=T072', '--json']));

describe('信件抽屉的四态', () => {
  it('读取中：只有一行「正在读取…」', async () => {
    const out = render(<HubLettersDrawer task="T072" title={null} load={() => new Promise<Envelope<HubLettersData>>(() => {})} />);
    expect(text(out.container.querySelector('.hub-letters__hint'))).toBe('正在读取…');
    expect(out.container.querySelectorAll('li')).toHaveLength(0);
    await settle();
  });

  it('出错：「没能读到信件」加内核报错原文，「重试」重新读一次同一个任务', async () => {
    const seen: string[] = [];
    const load: HubLettersReader = (task) => {
      seen.push(task);
      return Promise.resolve(bad(['ERROR: 读不出信箱']));
    };
    const { container } = await mount(load);
    expect(text(container.querySelector('.hub-letters__error-title'))).toBe('没能读到信件');
    expect(text(container.querySelector('.hub-letters__error-msg'))).toBe('ERROR: 读不出信箱');
    expect(container.querySelectorAll('li')).toHaveLength(0);
    const retry = Array.from(container.querySelectorAll('button')).find((b) => text(b) === '重试') as HTMLButtonElement;
    expect(retry).toBeDefined();
    fireEvent.click(retry);
    await settle();
    expect(seen).toEqual(['T072', 'T072']);
  });

  it('空：「这个主任务还没有信」，不报错', async () => {
    const { container } = await mount(() => Promise.resolve(ok({ schema_version: 'hub-letters.v1', task: 'T072', letters: [] }, [])));
    expect(text(container.querySelector('.hub-letters__hint'))).toBe('这个主任务还没有信');
    expect(container.querySelectorAll('li')).toHaveLength(0);
  });

  it('列表：最新的在上，一封一项', async () => {
    const { container } = await mount(sample());
    const items = Array.from(container.querySelectorAll('li'));
    expect(items).toHaveLength(4);
    // 内核从旧到新给，界面倒序：最后一封（阻塞）在最上
    expect(text(items[0]?.querySelector('.hub-letter__at'))).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(text(items[0]?.querySelector('.hub-letter__who'))).toBe('门禁端 → JEV');
    expect(text(items[3]?.querySelector('.hub-letter__who'))).toBe('站主 → 协调人');
    expect(items[0]?.querySelector('.tt-tag')?.textContent).toBe('阻塞');
  });
});

describe('信件抽屉的一封', () => {
  it('头一行：时刻、发信人 → 收信人、类型标签、阶段标签与未读标签', async () => {
    const { container } = await mount(sample());
    const first = container.querySelectorAll('li')[3] as HTMLElement;
    expect(text(first.querySelector('.hub-letter__at'))).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(text(first.querySelector('.hub-letter__who'))).toBe('站主 → 协调人');
    const tags = Array.from(first.querySelectorAll('.tt-tag')).map((tag) => text(tag));
    expect(tags).toEqual(['任务', '主任务', '未读']);
    // 没有时刻的那封：时刻的位置写信件编号，阶段后缀给出阶段中文名
    const noTime = container.querySelectorAll('li')[1] as HTMLElement;
    expect(text(noTime.querySelector('.hub-letter__at'))).toBe('letter-without-time');
    expect(Array.from(noTime.querySelectorAll('.tt-tag')).map((tag) => text(tag))).toEqual(['提问', '合同', '未读']);
    // 阶段后缀给出阶段中文名
    const stage = container.querySelectorAll('li')[0] as HTMLElement;
    expect(Array.from(stage.querySelectorAll('.tt-tag')).map((tag) => text(tag))).toEqual(['阻塞', 'JEV（战前）']);
  });

  it('正文缺省只显示第一行，「展开」后显示其余，再点「收起」', async () => {
    const { container } = await mount(sample());
    const item = container.querySelectorAll('li')[3] as HTMLElement;
    expect(text(item.querySelector('.hub-letter__first'))).toBe('把信件往来接进桌面端');
    expect(item.querySelector('.hub-letter__rest')).toBeNull();
    const toggle = Array.from(item.querySelectorAll('button')).find((b) => text(b) === '展开') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(text(toggle)).toBe('收起');
    expect(text(item.querySelector('.hub-letter__rest'))).toBe('点开主任务就能看这个主任务的信');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(text(toggle)).toBe('展开');
    expect(item.querySelector('.hub-letter__rest')).toBeNull();
  });

  it('正文里的 HTML 字样原样显示成文字，不当标记解析', async () => {
    const { container } = await mount(sample());
    const item = container.querySelectorAll('li')[2] as HTMLElement;
    expect(text(item.querySelector('.hub-letter__first'))).toBe('第一行：摘要');
    fireEvent.click(Array.from(item.querySelectorAll('button')).find((b) => text(b) === '展开') as HTMLButtonElement);
    expect(text(item.querySelector('.hub-letter__rest'))).toBe('第二行：改动 <b>x</b> 已完成');
    expect(item.querySelector('b')).toBeNull();
    expect(item.innerHTML).not.toContain('<b>');
  });

  it('正文被截断时末尾加一行提示', async () => {
    const { container } = await mount(sample());
    const item = container.querySelectorAll('li')[1] as HTMLElement;
    expect(text(item.querySelector('.hub-letters__hint'))).toBe('正文过长，只显示了前 16000 字');
    const plain = container.querySelectorAll('li')[3] as HTMLElement;
    expect(plain.querySelector('.hub-letters__hint')).toBeNull();
  });
});

describe('信件抽屉的请求次序', () => {
  it('只认最后一次请求：后到的旧请求不覆盖新任务的结果', async () => {
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load: HubLettersReader = (task) =>
      task === 'T072'
        ? gate.then(() => ok(lettersOf('T072', '旧任务的信'), []))
        : Promise.resolve(ok(lettersOf('T073', '新任务的信'), []));
    const out = render(<HubLettersDrawer task="T072" title={null} load={load} />);
    out.rerender(<HubLettersDrawer task="T073" title={null} load={load} />);
    await settle();
    expect(text(out.container.querySelector('.hub-letter__first'))).toBe('新任务的信');
    release?.();
    await settle();
    expect(text(out.container.querySelector('.hub-letter__first'))).toBe('新任务的信');
  });

  it('卸载后不写状态：旧请求兑现时不报错', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load: HubLettersReader = () => gate.then(() => ok(lettersOf('T072', '晚到的信'), []));
    const out = render(<HubLettersDrawer task="T072" title={null} load={load} />);
    out.unmount();
    release?.();
    await settle();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
