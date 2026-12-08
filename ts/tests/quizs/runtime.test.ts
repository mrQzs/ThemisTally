import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';

test('runtime admission distinguishes pinned Bun from its Node compatibility version and enforces the Node minimum', async () => {
  const entry=new URL(import.meta.resolve('@themis/quizs-cli/runtime'));
  assert.ok(existsSync(entry),'runtime admission policy is missing');
  const {runtimeReport}=await import(entry.href);
  for(const [versions,supported] of [
    [{node:'24.18.0'},false],[{node:'24.19.0'},true],[{node:'24.22.1'},true],
    [{node:'25.0.0'},false],[{node:'24.19.0-pre'},false],[{node:'24.999999999999999999.0'},false],
    [{node:'26.3.0',bun:'1.4.2'},true],[{node:'24.22.1',bun:'1.4.1'},false],
    [{node:'24.22.1',bun:'1.4.2-canary'},false],
  ] as const)assert.equal(runtimeReport(versions).supported,supported,JSON.stringify(versions));
  assert.equal(runtimeReport({node:'26.3.0',bun:'1.4.2'}).name,'bun');
  assert.equal(runtimeReport().supported,true,'the qualification runner must use an admitted runtime');
});
