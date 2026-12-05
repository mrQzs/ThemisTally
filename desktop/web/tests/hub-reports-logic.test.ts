import { describe, expect, it } from 'vitest';
import {
  HUB_REPORTS_LIMIT,
  hubReportsCoordinatorTitle,
  hubReportsCount,
  hubReportsHistoryNote,
  hubReportsMoment,
  hubReportsMutationStatus,
  hubReportsOracleLabel,
  hubReportsSectionTitle,
  hubReportsShortCommit,
  hubReportsStageSuffixes,
  hubReportsTruncatedNote,
} from '../src/pages/readonly1/hub-reports-logic';

describe('材料纯函数', () => {
  it('四段标题与阶段次序', () => {
    expect([hubReportsSectionTitle('oracles'), hubReportsSectionTitle('gates'), hubReportsSectionTitle('audits'), hubReportsSectionTitle('rest')]).toEqual(['基准测试', '门禁', '审核', '其余']);
    expect(hubReportsStageSuffixes('oracles')).toEqual([]);
    expect(hubReportsStageSuffixes('gates')).toEqual(['3-gate-pre', '6-gate-post']);
    expect(hubReportsStageSuffixes('audits')).toEqual(['4-audit-pre', '7-audit-post']);
    expect(hubReportsStageSuffixes('rest')).toEqual(['1-plan', '2-contract', '5-exec', '3j-jev', '6j-jev']);
  });

  it('oracle 标签只认完整形状，其余原样', () => {
    expect(hubReportsOracleLabel('refs/themis/oracle/t102-desktop-hub-materials-ui/v12', 12)).toBe('t102-desktop-hub-materials-ui v12');
    expect(hubReportsOracleLabel('refs/themis/oracle/base/v2', 1)).toBe('base v2');
    for (const ref of ['base/v1', 'refs/themis/oracle/base/v', 'refs/themis/oracle//v1', 'refs/other/oracle/base/v1']) {
      expect(hubReportsOracleLabel(ref, 1)).toBe(ref);
    }
  });

  it('短提交取前八位，短串原样', () => {
    expect(hubReportsShortCommit('abcdef123456')).toBe('abcdef12');
    expect(hubReportsShortCommit('abc')).toBe('abc');
    expect(hubReportsShortCommit('12345678')).toBe('12345678');
  });

  it('时刻原样，空值写破折号', () => {
    expect(hubReportsMoment('2026-12-05T10:37:32Z')).toBe('2026-12-05T10:37:32Z');
    expect(hubReportsMoment(null)).toBe('—');
  });

  it('计数十进制，空值写破折号', () => {
    expect(hubReportsCount(0)).toBe('0');
    expect(hubReportsCount(23)).toBe('23');
    expect(hubReportsCount(null)).toBe('—');
  });

  it('变异状态四个中文，未知与空值照约定', () => {
    expect(hubReportsMutationStatus('caught')).toBe('抓住');
    expect(hubReportsMutationStatus('missed')).toBe('漏掉');
    expect(hubReportsMutationStatus('skipped')).toBe('跳过');
    expect(hubReportsMutationStatus('error')).toBe('出错');
    expect(hubReportsMutationStatus('timeout')).toBe('timeout');
    expect(hubReportsMutationStatus(null)).toBe('—');
  });

  it('截断、历史与协调标题逐字', () => {
    expect(HUB_REPORTS_LIMIT).toBe(204800);
    expect(hubReportsTruncatedNote(300000)).toBe('报告过长，原文 300000 字节，只显示了前 204800 字节');
    expect(hubReportsHistoryNote(2)).toBe('历史报告 2 份');
    expect(hubReportsCoordinatorTitle('T102')).toBe('协调');
    expect(hubReportsCoordinatorTitle('T102-5-exec')).toBe('T102-5-exec');
    expect(hubReportsCoordinatorTitle('t102')).toBe('t102');
  });
});
