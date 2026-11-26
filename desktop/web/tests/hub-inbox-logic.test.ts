// 站主收件箱纯函数测试（合同第 13 步 / D05）：概况行（含超过上限时的后半句）、页首按钮的无障碍名称、事由里的
// 主任务号与两种空态文案。
import { describe, expect, it } from 'vitest';
import {
  hubInboxButtonLabel,
  hubInboxEmptyText,
  hubInboxSummary,
  hubInboxTaskLabel,
} from '../src/pages/readonly1/hub-logic';

describe('hubInboxSummary 概况行', () => {
  it('共几封、未读几封', () => {
    expect(hubInboxSummary(4, 2)).toBe('共 4 封，未读 2 封');
    expect(hubInboxSummary(0, 0)).toBe('共 0 封，未读 0 封');
  });

  it('超过上限时接「，显示最近 200 封」', () => {
    expect(hubInboxSummary(200, 1)).toBe('共 200 封，未读 1 封');
    expect(hubInboxSummary(201, 3)).toBe('共 201 封，未读 3 封，显示最近 200 封');
    expect(hubInboxSummary(1000, 0)).toBe('共 1000 封，未读 0 封，显示最近 200 封');
  });
});

describe('hubInboxButtonLabel 按钮无障碍名称', () => {
  it('没有未读时不带数字', () => {
    expect(hubInboxButtonLabel(0)).toBe('站主收件箱');
  });

  it('有未读时报出封数', () => {
    expect(hubInboxButtonLabel(1)).toBe('站主收件箱，1 封未读');
    expect(hubInboxButtonLabel(12)).toBe('站主收件箱，12 封未读');
  });
});

describe('hubInboxTaskLabel 主任务号', () => {
  it('带阶段后缀的取开头的主任务号', () => {
    expect(hubInboxTaskLabel('T078-5-exec')).toBe('T078');
    expect(hubInboxTaskLabel('T079')).toBe('T079');
    expect(hubInboxTaskLabel('T1234-6-gate-post')).toBe('T1234');
  });

  it('取不出写「—」', () => {
    expect(hubInboxTaskLabel(null)).toBe('—');
    expect(hubInboxTaskLabel('')).toBe('—');
    expect(hubInboxTaskLabel('T07')).toBe('—');
    expect(hubInboxTaskLabel('hub')).toBe('—');
    expect(hubInboxTaskLabel('<redacted>')).toBe('—');
  });
});

describe('hubInboxEmptyText 两种空态', () => {
  it('全部那档是「没有发给站主的信」', () => {
    expect(hubInboxEmptyText(false)).toBe('没有发给站主的信');
  });

  it('未读那档是「没有未读的信」', () => {
    expect(hubInboxEmptyText(true)).toBe('没有未读的信');
  });
});
