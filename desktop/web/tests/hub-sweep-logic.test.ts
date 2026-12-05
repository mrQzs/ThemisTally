import { describe, expect, it } from 'vitest';
import type { HubSweepLast, HubSweepPreview, HubSweepReceipt } from '../src/api';
import { hubSweepDisabled, hubSweepDoneLine, hubSweepHead12, hubSweepPreviewRows } from '../src/pages/readonly1/hub-logic';

const HEAD = '1111111111111111111111111111111111111111';
const LAST_HEAD = '2222222222222222222222222222222222222222';
const LAST: HubSweepLast = { head: LAST_HEAD, at: '2026-12-05T02:00:00Z', exit: 0, passed: true, flaky: [], gates: 102 };
const PREVIEW: HubSweepPreview = { head: HEAD, last: LAST, running: false, pending: false };

describe('hubSweepHead12', () => {
  it('40 位末端取前 12 位，null 写破折号', () => {
    expect(hubSweepHead12(HEAD)).toBe('111111111111');
    expect(hubSweepHead12(LAST_HEAD)).toBe('222222222222');
    expect(hubSweepHead12(null)).toBe('—');
  });
});

describe('hubSweepPreviewRows', () => {
  it('六行顺序、标签与值逐字正确，时刻是本地 MM-DD HH:mm', () => {
    const rows = hubSweepPreviewRows(PREVIEW);
    expect(rows.map((row) => row.label)).toEqual(['当前末端', '上次回归', '结论', '上次末端', '门禁份数', '在跑或待跑']);
    expect(rows[0]).toEqual({ label: '当前末端', value: '111111111111' });
    expect(rows[1]?.value).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/u);
    expect(rows.slice(2)).toEqual([
      { label: '结论', value: '通过' },
      { label: '上次末端', value: '222222222222' },
      { label: '门禁份数', value: '102 份' },
      { label: '在跑或待跑', value: '没有' },
    ]);
  });

  it('last 为 null 时显示还没跑过，其余可空字段写破折号', () => {
    expect(hubSweepPreviewRows({ ...PREVIEW, last: null })).toEqual([
      { label: '当前末端', value: '111111111111' },
      { label: '上次回归', value: '还没跑过' },
      { label: '结论', value: '—' },
      { label: '上次末端', value: '—' },
      { label: '门禁份数', value: '—' },
      { label: '在跑或待跑', value: '没有' },
    ]);
  });

  it('flaky 非空显示一过性条数，失败显示退出码，null 显示破折号', () => {
    expect(hubSweepPreviewRows({ ...PREVIEW, last: { ...LAST, flaky: ['a', 'b'] } })[2]?.value).toBe('通过（一过性 2 条）');
    expect(hubSweepPreviewRows({ ...PREVIEW, last: { ...LAST, passed: false, exit: 7 } })[2]?.value).toBe('没过（退出 7）');
    expect(hubSweepPreviewRows({ ...PREVIEW, last: { ...LAST, passed: false, exit: null } })[2]?.value).toBe('没过（退出 —）');
    expect(hubSweepPreviewRows({ ...PREVIEW, last: { ...LAST, passed: null } })[2]?.value).toBe('—');
  });

  it('at、head、gates 为 null 时写破折号，解析不了的 at 原样显示', () => {
    const rows = hubSweepPreviewRows({ head: null, last: { ...LAST, head: null, at: null, gates: null }, running: false, pending: false });
    expect(rows.map((row) => row.value)).toEqual(['—', '—', '通过', '—', '—', '没有']);
    expect(hubSweepPreviewRows({ ...PREVIEW, last: { ...LAST, at: '时刻原文' } })[1]?.value).toBe('时刻原文');
  });

  it('正在跑优先于待跑，否则待跑', () => {
    expect(hubSweepPreviewRows({ ...PREVIEW, running: true })[5]?.value).toBe('正在跑');
    expect(hubSweepPreviewRows({ ...PREVIEW, running: true, pending: true })[5]?.value).toBe('正在跑');
    expect(hubSweepPreviewRows({ ...PREVIEW, pending: true })[5]?.value).toBe('待跑');
  });
});

describe('hubSweepDisabled', () => {
  it('在跑或待跑为真时禁用，两者为假时可用', () => {
    expect(hubSweepDisabled(PREVIEW)).toBe(false);
    expect(hubSweepDisabled({ ...PREVIEW, running: true })).toBe(true);
    expect(hubSweepDisabled({ ...PREVIEW, pending: true })).toBe(true);
  });
});

describe('hubSweepDoneLine', () => {
  it.each<[HubSweepReceipt, string]>([
    [{ pending: HEAD, since: 's', audit: 'aud-0123456789abcdef0123456789abcdef' }, '已标好站主回归（末端 111111111111）：supervisor 下一轮起回归，审计 aud-0123456789abcdef0123456789abcdef'],
    [{ pending: HEAD, since: null, audit: null }, '已标好站主回归（末端 111111111111）：supervisor 下一轮起回归'],
    [{ pending: null, since: null, audit: 'aud-x' }, '已标好站主回归：supervisor 下一轮起回归，审计 aud-x'],
    [{ pending: null, since: null, audit: null }, '已标好站主回归：supervisor 下一轮起回归'],
  ])('回执四种组合逐字正确：%j', (receipt, expected) => {
    expect(hubSweepDoneLine(receipt)).toBe(expected);
  });
});
