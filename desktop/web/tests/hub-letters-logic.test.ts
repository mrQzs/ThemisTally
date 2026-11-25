// 七端与信箱信件纯函数测试（合同第 13 步 / D05）：显示名、阶段名、类型色调、时刻、第一行与其余的拆分、最新在上的
// 排序与截断提示。时刻用本地时间构造 ISO 串，不写死时区。
import { describe, expect, it } from 'vitest';
import {
  hubLetterBodyParts,
  hubLetterName,
  hubLetterStage,
  hubLetterTime,
  hubLetterTruncatedNote,
  hubLetterTypeTone,
  hubLettersNewestFirst,
} from '../src/pages/readonly1/hub-logic';
import type { HubLetter } from '../src/api';

/** 本地时间的一个时刻 → 秒级 ISO UTC 串（渲染回本地时间应当原样）。 */
function localIso(year: number, month: number, day: number, hour: number, minute: number): string {
  return new Date(year, month - 1, day, hour, minute, 0).toISOString();
}

/** 一封信：只写用到的字段，其余给缺省值。 */
function letter(over: Partial<HubLetter>): HubLetter {
  return {
    msg_id: '20261123T003000123456Z-owner-abcdef',
    at: '2026-11-23T00:30:00Z',
    from: '站主',
    to: 'womovie-c8',
    task_id: 'T072',
    in_reply_to: 'none',
    type: '任务',
    unread: true,
    body: '第一行',
    body_truncated: false,
    ...over,
  };
}

describe('hubLetterName', () => {
  it('null 写「—」，站主与内核照写，JEV 写 JEV', () => {
    expect(hubLetterName(null)).toBe('—');
    expect(hubLetterName('站主')).toBe('站主');
    expect(hubLetterName('内核')).toBe('内核');
    expect(hubLetterName('jev-judge')).toBe('JEV');
  });

  it('六个工人走岗位中文名，未知原样', () => {
    expect(hubLetterName('womovie-c8')).toBe('协调人');
    expect(hubLetterName('planner-opus')).toBe('规划端');
    expect(hubLetterName('contract-glm')).toBe('合同端');
    expect(hubLetterName('gate-sonnet')).toBe('门禁端');
    expect(hubLetterName('audit-sonnet')).toBe('审核端');
    expect(hubLetterName('exec-step')).toBe('执行端');
    expect(hubLetterName('someone-else')).toBe('someone-else');
  });
});

describe('hubLetterStage', () => {
  it('null 写「—」，主任务号写「主任务」', () => {
    expect(hubLetterStage(null)).toBe('—');
    expect(hubLetterStage('T072')).toBe('主任务');
    expect(hubLetterStage('T0721')).toBe('主任务');
  });

  it('带阶段后缀的写阶段中文名，未知后缀原样，整体不认原样', () => {
    expect(hubLetterStage('T073-5-exec')).toBe('执行');
    expect(hubLetterStage('T072-2-contract')).toBe('合同');
    expect(hubLetterStage('T072-3j-jev')).toBe('JEV（战前）');
    expect(hubLetterStage('T072-9-bogus')).toBe('9-bogus');
    expect(hubLetterStage('X001')).toBe('X001');
    expect(hubLetterStage('')).toBe('');
  });
});

describe('hubLetterTypeTone', () => {
  it('阻塞 danger，返工与返工完成 warning，交付/通过/核验 success，其余与 null neutral', () => {
    expect(hubLetterTypeTone('阻塞')).toBe('danger');
    expect(hubLetterTypeTone('返工')).toBe('warning');
    expect(hubLetterTypeTone('返工完成')).toBe('warning');
    expect(hubLetterTypeTone('交付')).toBe('success');
    expect(hubLetterTypeTone('通过')).toBe('success');
    expect(hubLetterTypeTone('核验')).toBe('success');
    expect(hubLetterTypeTone('提问')).toBe('neutral');
    expect(hubLetterTypeTone('')).toBe('neutral');
    expect(hubLetterTypeTone(null)).toBe('neutral');
  });
});

describe('hubLetterTime', () => {
  it('at 能解析时写本地时间 MM-DD HH:mm', () => {
    expect(hubLetterTime(localIso(2026, 11, 23, 1, 5), 'x')).toBe('11-23 01:05');
  });

  it('at 是 null 或解析不了时写信件编号', () => {
    expect(hubLetterTime(null, '20261123T003000123456Z-owner-abcdef')).toBe('20261123T003000123456Z-owner-abcdef');
    expect(hubLetterTime('not-a-time', 'letter-1')).toBe('letter-1');
    expect(hubLetterTime('', 'letter-2')).toBe('letter-2');
  });
});

describe('hubLetterBodyParts', () => {
  it('按换行切分：first 是第一段，rest 是其余各段用换行连起来', () => {
    expect(hubLetterBodyParts('第一行\n第二行\n第三行')).toEqual({ first: '第一行', rest: '第二行\n第三行' });
    expect(hubLetterBodyParts('只有一行')).toEqual({ first: '只有一行', rest: '' });
    expect(hubLetterBodyParts('')).toEqual({ first: '', rest: '' });
  });
});

describe('hubLettersNewestFirst', () => {
  it('倒序的新数组，不改原数组', () => {
    const first = letter({ msg_id: 'a' });
    const second = letter({ msg_id: 'b' });
    const third = letter({ msg_id: 'c' });
    const source = [first, second, third];
    expect(hubLettersNewestFirst(source).map((row) => row.msg_id)).toEqual(['c', 'b', 'a']);
    expect(source.map((row) => row.msg_id)).toEqual(['a', 'b', 'c']);
    expect(hubLettersNewestFirst([])).toEqual([]);
  });
});

describe('hubLetterTruncatedNote', () => {
  it('截过写一句，没截过给空串', () => {
    expect(hubLetterTruncatedNote(true)).toBe('正文过长，只显示了前 16000 字');
    expect(hubLetterTruncatedNote(false)).toBe('');
  });
});
