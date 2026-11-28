// 站主回信纯函数自测（合同第 13 步 / D01、D02）：能不能回的三类信、主任务号的取法、字数（含代理对）、
// 三档决定与返工阶段的中文、顶部那一行的三种组合，以及七个返工阶段的中文名。
import { describe, expect, it } from 'vitest';
import type { HubLetter } from '../src/api';
import {
  HUB_REPLY_MAX_CHARS,
  HUB_REPLY_REWORK_STAGES,
  hubReplyAllowed,
  hubReplyChars,
  hubReplyDecisionText,
  hubReplyReworkText,
  hubReplySentLine,
  hubReplyTaskId,
} from '../src/pages/readonly1/hub-logic';

function letter(over: Partial<HubLetter>): HubLetter {
  return {
    msg_id: '20261127T120000123456Z-owner-9b48f1',
    at: '2026-11-27T12:00:00Z',
    from: 'planner-opus',
    to: '站主',
    task_id: 'T085-1-plan',
    in_reply_to: 'none',
    type: '提问',
    unread: true,
    body: '第一行',
    body_truncated: false,
    ...over,
  };
}

describe('hubReplyTaskId 主任务号', () => {
  it('带阶段后缀的取开头的主任务号', () => {
    expect(hubReplyTaskId('T085-5-exec')).toBe('T085');
    expect(hubReplyTaskId('T085')).toBe('T085');
    expect(hubReplyTaskId('T1234-6-gate-post')).toBe('T1234');
  });

  it('取不出给 null', () => {
    expect(hubReplyTaskId(null)).toBeNull();
    expect(hubReplyTaskId('')).toBeNull();
    expect(hubReplyTaskId('T07')).toBeNull();
    expect(hubReplyTaskId('hub')).toBeNull();
    expect(hubReplyTaskId('<redacted>')).toBeNull();
  });
});

describe('hubReplyAllowed 能不能回', () => {
  it('「提问」与「阻塞」且取得到主任务号时可以回', () => {
    expect(hubReplyAllowed(letter({ type: '提问' }))).toBe(true);
    expect(hubReplyAllowed(letter({ type: '阻塞' }))).toBe(true);
    expect(hubReplyAllowed(letter({ type: '阻塞', task_id: 'T085' }))).toBe(true);
  });

  it('其余类型都不能回', () => {
    for (const type of ['交付', '返工完成', '交接', '进度', '开工', '返工', '通过', '等待', '停止', '汇报', '任务', '回复', '核验', null]) {
      expect(hubReplyAllowed(letter({ type })), `类型 ${String(type)} 不该能回`).toBe(false);
    }
  });

  it('类型对但事由取不出主任务号时也不能回', () => {
    expect(hubReplyAllowed(letter({ type: '提问', task_id: null }))).toBe(false);
    expect(hubReplyAllowed(letter({ type: '阻塞', task_id: 'hub' }))).toBe(false);
  });
});

describe('hubReplyChars 字数', () => {
  it('空正文与只有空白的正文都是 0', () => {
    expect(hubReplyChars('')).toBe(0);
    expect(hubReplyChars('   \n\t ')).toBe(0);
  });

  it('去首尾空白后按码点数，代理对算一个', () => {
    expect(hubReplyChars('x')).toBe(1);
    expect(hubReplyChars('  站主  ')).toBe(2);
    expect(hubReplyChars('👍')).toBe(1);
    expect(hubReplyChars('a👍b')).toBe(3);
  });

  it('上限 2000：2000 与 2001 的边界', () => {
    expect(HUB_REPLY_MAX_CHARS).toBe(2000);
    expect(hubReplyChars('字'.repeat(2000))).toBe(2000);
    expect(hubReplyChars(`  ${'字'.repeat(2000)}  `)).toBe(2000);
    expect(hubReplyChars('字'.repeat(2001))).toBe(2001);
  });
});

describe('hubReplyDecisionText 三档决定', () => {
  it('三个取值各有一段中文', () => {
    expect(hubReplyDecisionText(undefined)).toBe('照内核默认');
    expect(hubReplyDecisionText(true)).toBe('记为决定');
    expect(hubReplyDecisionText(false)).toBe('不记');
  });
});

describe('hubReplyReworkText 返工阶段', () => {
  it('不要与阶段中文名', () => {
    expect(hubReplyReworkText(undefined)).toBe('不要');
    expect(hubReplyReworkText('5-exec')).toBe('执行');
    expect(hubReplyReworkText('3-gate-pre')).toBe('门禁（战前）');
  });
});

describe('HUB_REPLY_REWORK_STAGES 七个阶段', () => {
  it('七个后缀按合同次序，中文名取 hubStageName', () => {
    expect(HUB_REPLY_REWORK_STAGES.map((item) => item.value)).toEqual([
      '1-plan',
      '2-contract',
      '3-gate-pre',
      '4-audit-pre',
      '5-exec',
      '6-gate-post',
      '7-audit-post',
    ]);
    expect(HUB_REPLY_REWORK_STAGES.map((item) => item.label)).toEqual([
      '规划',
      '合同',
      '门禁（战前）',
      '一审',
      '执行',
      '门禁（战后）',
      '终审',
    ]);
  });

  it('没有 JEV 的两个阶段', () => {
    expect(HUB_REPLY_REWORK_STAGES.map((item) => item.value)).not.toContain('3j-jev');
    expect(HUB_REPLY_REWORK_STAGES.map((item) => item.value)).not.toContain('6j-jev');
  });
});

describe('hubReplySentLine 顶部那一行', () => {
  it('送达号与审计号都有', () => {
    expect(hubReplySentLine('d-1', 'a-1')).toBe('已回信（信件 d-1，审计 a-1）');
  });

  it('只有送达号', () => {
    expect(hubReplySentLine('d-1', null)).toBe('已回信（信件 d-1）');
  });

  it('两者都没有', () => {
    expect(hubReplySentLine(null, null)).toBe('已回信');
  });
});
