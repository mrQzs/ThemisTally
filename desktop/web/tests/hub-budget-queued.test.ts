// 追加主任务预算的排队一档：回执认得出「已排队」，notes 原样出现，夹具的排队情景从预览到完成行走通。
import { beforeEach, describe, expect, it } from 'vitest';
import { parseHubBudgetReceipt, previewHubBudget, sendHubBudget } from '../src/api';
import { hubBudgetDoneLine } from '../src/pages/readonly1/hub-logic';
import { setLiveClientForTests } from '../src/live/mode';

const QUEUED_LINE = '已排队：T072 的预算追加（到 8 次）等 runner 在下一步开始前取走，追加了没有会写信告诉站主';
const KERNEL_NOTE = 'T072 的预算追加（到 8 次）已排队，runner 在下一步开始前取走，取走之后内核写信告诉站主追加了没有';
const PREVIEW_NOTE = 'T072 的执行端正在办：确认后会排队，等它交付、runner 在下一步开始前取走再追加';

describe('追加预算的排队一档', () => {
  beforeEach(() => setLiveClientForTests(undefined));

  it('旧回执（没有 queued 与 notes）照旧是「已追加 …」', () => {
    const receipt = parseHubBudgetReceipt(JSON.stringify({ contract: 'K', attempts: 8, audit: 'Y' }, null, 2).split('\n'));
    expect(receipt.queued).toBe(false);
    expect(receipt.notes).toEqual([]);
    expect(hubBudgetDoneLine('T072', receipt)).toBe('已追加 T072 的预算（合同 K，上限 8 次，审计 Y）');
  });

  it('queued 为真时给排队那一句，不出现合同号', () => {
    const receipt = parseHubBudgetReceipt(JSON.stringify({ queued: true, contract: 'K-old', attempts: 8, audit: 'Y' }, null, 2).split('\n'));
    expect(receipt.queued).toBe(true);
    const line = hubBudgetDoneLine('T072', receipt);
    expect(line).toBe(QUEUED_LINE);
    expect(line).not.toContain('K-old');
  });

  it('notes 原样出现在完成行下面，一行一条', () => {
    const receipt = parseHubBudgetReceipt(JSON.stringify({ queued: true, contract: 'K-old', attempts: 8, audit: 'Y', notes: [KERNEL_NOTE] }, null, 2).split('\n'));
    expect(receipt.notes).toEqual([KERNEL_NOTE]);
    expect(hubBudgetDoneLine('T072', receipt).split('\n')).toEqual([QUEUED_LINE, KERNEL_NOTE]);
  });

  it('notes 里不是字符串的项丢掉，其余原样', () => {
    const receipt = parseHubBudgetReceipt([JSON.stringify({ queued: true, notes: [1, KERNEL_NOTE] })]);
    expect(receipt.notes).toEqual([KERNEL_NOTE]);
  });

  it('夹具的排队情景从预览到完成行走通', async () => {
    location.hash = '#/overview?write=budget-queued';
    const preview = await previewHubBudget({ task: 'T072', attempts: 8, reason: '理由' });
    expect(preview.body.data?.notes).toEqual([PREVIEW_NOTE]);
    const reply = await sendHubBudget({ task: 'T072', attempts: 8, reason: '理由' }, preview.body.data?.confirmation ?? '');
    expect(reply.status).toBe(200);
    const receipt = parseHubBudgetReceipt(reply.body.output);
    expect(receipt.queued).toBe(true);
    expect(receipt.notes).toEqual([KERNEL_NOTE]);
    expect(hubBudgetDoneLine('T072', receipt)).toBe(QUEUED_LINE + '\n' + KERNEL_NOTE);
  });
});
