// 检索页签在 StrictMode 下的回归（站主 11-27，T084 终审顺带查出的同一毛病）：开发版 StrictMode 把挂载效应跑两遍
// （setup → cleanup → setup）。logs-SearchPanel.tsx 原来只在清理时把 mountedRef 置 false、挂载时不复位，第一遍的清理之后
// 它一直是 false，检索的回应到了也不写状态，结果区永远停在读取中。PageFrame.tsx 与 useWriteFlow.ts 的写法是挂载时复位 true。
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogsView } from '../src/pages/readonly2/logs-LogsView';
import type { UsageData } from '../src/api';
import type { SearchData } from '../src/mock/readonly2-search';
import { HUB_METRICS_DATA } from '../src/mock/hub-metrics';

afterEach(cleanup);

const USAGE = {
  executor: {
    attempts: [],
    counts: { known: 0, partial: 0, unknown: 0 },
    skipped_links: 0,
    totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    by_model: [],
  },
  planner: null,
} as unknown as UsageData;

const RESULT: SearchData = {
  matches: [{ task: 'ta', attempt: 'attempt-001', path: 'a/x.md', line: 3, text: 'strict mode hit here' }],
  truncated: false,
  skipped_links: 0,
  skipped_large: 0,
};

const ok = (data: unknown) => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: ['demo'], elapsed_ms: 0 });
const panel = () => document.querySelector('[role="tabpanel"]') as HTMLElement;
const form = () => panel().querySelector('form') as HTMLFormElement;
const qBox = () => form().querySelector('input:not([type="number"])') as HTMLInputElement;

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

describe('检索页签：StrictMode', () => {
  it('挂载效应跑两遍之后，检索的回应照样落到结果区', async () => {
    const reader = vi.fn(() => Promise.resolve(ok(RESULT)));
    render(
      <StrictMode>
        <LogsView data={USAGE} searchLogs={reader as never} getHubMetrics={vi.fn(() => Promise.resolve(ok(HUB_METRICS_DATA))) as never} />
      </StrictMode>,
    );
    await settle();
    fireEvent.change(qBox(), { target: { value: 'strict' } });
    fireEvent.submit(form());
    await settle();
    expect(reader).toHaveBeenCalledTimes(1);
    expect(panel().textContent ?? '').toContain('strict mode hit here');
  });
});
