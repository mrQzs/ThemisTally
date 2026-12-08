import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
const moduleUrl = new URL(import.meta.resolve('@themis/quizs-core/usage'));
test('usage ledger is available', () => assert.ok(existsSync(moduleUrl), 'usage implementation missing'));
if (existsSync(moduleUrl)) {
  const { UsageLedger } = await import(moduleUrl.href);
  test('cumulative frames are differenced, duplicate frames ignored, subsets not added', () => {
    const ledger = new UsageLedger();
    ledger.startAttempt('a',{counter_epoch:'e',total_input:0,cache_read:0,output:0,reasoning:0,cost_microusd:'10000000'});
    const first = {observation_id:'o1',counter_epoch:'e',mode:'cumulative',total_input:1000,cache_read:800,output:100,reasoning:30,cost_microusd:'10000000'};
    ledger.observe('a',first);
    ledger.observe('a',first);
    ledger.observe('a',{...first,observation_id:'o2',cost_microusd:'12500000'});
    const out = ledger.snapshot();
    assert.equal(out.total_input,1000);
    assert.equal(out.output,100);
    assert.equal(out.cache_write,null);
    assert.equal(out.cost_microusd,'2500000');
    assert.throws(()=>ledger.observe('a',{...first,cost_microusd:'2'}),/conflict/i);
    assert.throws(()=>ledger.observe('a',{...first,observation_id:'o3',total_input:1}),/reset/i);
  });
  test('a cumulative counter without a known baseline remains unknown', ()=>{
    const ledger=new UsageLedger();ledger.startAttempt('a');
    ledger.observe('a',{observation_id:'a',counter_epoch:'e',mode:'cumulative',cost_microusd:'10000000'});
    ledger.observe('a',{observation_id:'b',counter_epoch:'e',mode:'cumulative',cost_microusd:'12500000'});
    assert.equal(ledger.snapshot().cost_microusd,null);
  });
  test('an ungrounded cumulative prefix stays unknown through later deltas', ()=>{
    for(const missingDelta of [false,true]){
      const ledger=new UsageLedger();ledger.startAttempt('a');
      if(missingDelta)ledger.observe('a',{observation_id:'missing',counter_epoch:'e',mode:'delta',output:1});
      ledger.observe('a',{observation_id:'counter',counter_epoch:'e',mode:'cumulative',cost_microusd:'100'});
      ledger.observe('a',{observation_id:'delta',counter_epoch:'e',mode:'delta',cost_microusd:'5'});
      assert.equal(ledger.snapshot().cost_microusd,null,'an unknown prefix is not a zero baseline');
      assert.equal(ledger.snapshot().unknown_attempts,1);
      ledger.observe('a',{observation_id:'final',counter_epoch:'e',mode:'final',cost_microusd:'8'});
      ledger.observe('a',{observation_id:'after',counter_epoch:'e',mode:'delta',cost_microusd:'2'});
      assert.equal(ledger.snapshot().cost_microusd,'10');assert.equal(ledger.snapshot().unknown_attempts,0);
    }
  });
  test('a cumulative counter cannot roll back a known delta or final total', ()=>{
    for(const mode of ['delta','final'] as const){
      const ledger=new UsageLedger();ledger.startAttempt('a',{counter_epoch:'e',cost_microusd:'100'});
      ledger.observe('a',{observation_id:'first',counter_epoch:'e',mode,cost_microusd:'10'});
      const before=ledger.snapshot();
      assert.throws(()=>ledger.observe('a',{observation_id:'counter',counter_epoch:'e',mode:'cumulative',cost_microusd:'105'}),/reset/i);
      assert.deepEqual(ledger.snapshot(),before,'rejected observations do not partially change the ledger');
      ledger.observe('a',{observation_id:'counter',counter_epoch:'e',mode:'cumulative',cost_microusd:'110'});
      assert.equal(ledger.snapshot().cost_microusd,'10');
    }
  });
  test('a missing delta component remains unknown until an authoritative final total', ()=>{
    const ledger=new UsageLedger();ledger.startAttempt('a');
    ledger.observe('a',{observation_id:'a',counter_epoch:'e',mode:'delta',output:2});
    ledger.observe('a',{observation_id:'b',counter_epoch:'e',mode:'delta',output:3,cache_read:7});
    assert.equal(ledger.snapshot().cache_read,null);assert.equal(ledger.snapshot().output,5);
    ledger.observe('a',{observation_id:'c',counter_epoch:'e',mode:'final',output:5,cache_read:7});
    assert.equal(ledger.snapshot().cache_read,7);
  });
  test('unknown usage propagates across attempts instead of becoming free', () => {
    const ledger = new UsageLedger();
    ledger.startAttempt('a');
    ledger.observe('a',{observation_id:'o',counter_epoch:'e',mode:'final',total_input:100,cost_microusd:'0'});
    ledger.startAttempt('b');
    assert.equal(ledger.snapshot().total_input,null);
    assert.equal(ledger.snapshot().cost_microusd,null);
    assert.equal(ledger.snapshot().unknown_attempts,1);
  });
  test('final snapshots replace totals in one epoch and decimal money stays exact', () => {
    const ledger = new UsageLedger();
    ledger.startAttempt('a');
    ledger.observe('a',{observation_id:'1',counter_epoch:'e',mode:'delta',output:2,cost_microusd:'9007199254740993'});
    ledger.observe('a',{observation_id:'2',counter_epoch:'e',mode:'final',output:3,cost_microusd:'9007199254740994'});
    assert.equal(ledger.snapshot().output,3);
    assert.equal(ledger.snapshot().cost_microusd,'9007199254740994');
  });
}
