import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const path = new URL(import.meta.resolve('@themis/quizs-base/encoding'));
test('encoding module is available', () => assert.ok(existsSync(path), 'encoding implementation missing'));

if (existsSync(path)) {
  const { parseJson, canonicalJson, digest, encodeEvent, decodeUtf8, validateJson } = await import(path.href);
  test('nonstandard array prototypes cannot run inherited serialization hooks', ()=>{
    let called=0;
    const custom=Object.create(Array.prototype);
    Object.defineProperty(custom,'toJSON',{get(){called++;return ()=>['replacement'];}});
    class CustomArray extends Array<string> { toJSON(){called++;return ['replacement'];} }
    for(const value of [Object.setPrototypeOf(['original'],custom),new CustomArray('original'),Object.setPrototypeOf(['original'],null)]){
      for(const encode of [validateJson,canonicalJson,encodeEvent])assert.throws(()=>encode(value),/plain|prototype|array/i);
    }
    assert.equal(called,0,'validation must refuse inherited hooks before encoding');
    assert.equal(canonicalJson(['original']),'["original"]');
  });
  test('JCS sorts UTF-16 keys and preserves arrays, Unicode and negative zero semantics', () => {
    assert.equal(canonicalJson({ '\ue000': 1, '😀': 2, a: [-0, 'e\u0301', 'é'] }), '{"a":[0,"é","é"],"😀":2,"":1}');
    assert.notEqual(digest('a', 'é'), digest('a', 'e\u0301'));
    assert.notEqual(digest('a', 'bc'), digest('ab', 'c'));
  });
  test('duplicate JSON keys are rejected before they become accepted data', () => {
    for (const text of ['{"a":1,"a":2}', '{"a":1,"\\u0061":2}', '{"x":[{"a":1,"a":2}]}']) {
      assert.throws(() => parseJson(text), /duplicate/i);
    }
    assert.deepEqual(parseJson('{"a":{"x":1},"b":{"x":2}}'), {a:{x:1},b:{x:2}});
    assert.equal((parseJson('{"__proto__":{"x":1}}') as any).__proto__.x, 1);
    assert.equal(({} as any).x, undefined);
  });
  test('non-JSON values, malformed Unicode and unsafe integers cannot acquire a digest', () => {
    for (const value of [NaN, Infinity, undefined, {x:undefined}, '\ud800', 9007199254740992]) {
      assert.throws(() => canonicalJson(value));
    }
    for (const text of ['1e400', '9007199254740993', '"\\udfff"', '{"a":1,}', '/*x*/{}']) {
      assert.throws(() => parseJson(text));
    }
    assert.throws(() => decodeUtf8(Buffer.from([0xc3, 0x28])));
  });
  test('JSONL has exactly one LF and preserves final text including separator characters', () => {
    const original = {final_text:'你好😀\r\n```json\n{}\n```\u0085\u2028\u2029  \n'};
    const line = encodeEvent(original);
    assert.equal(line.split('\n').length, 2);
    assert.ok(line.endsWith('\n'));
    assert.doesNotMatch(line, /[\u0085\u2028\u2029]/);
    assert.deepEqual(JSON.parse(line), original);
  });
}
