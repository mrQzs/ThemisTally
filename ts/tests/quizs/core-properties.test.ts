import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson, encodeEvent, parseJson } from '@themis/quizs-base/encoding';
import { UsageLedger } from '@themis/quizs-core/usage';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { runTurn } from '@themis/quizs-core/turn';
import type { UsageObservation } from '@themis/quizs-contracts';

const scalar=fc.oneof(fc.integer({min:0,max:0xd7ff}),fc.integer({min:0xe000,max:0x10ffff}));
const unicode=fc.array(scalar,{maxLength:80}).map(points=>String.fromCodePoint(...points));
const fields=['total_input','cache_read','cache_write','output','reasoning','cost_microusd'] as const;
const vector=fc.record({input:fc.nat(100000),read:fc.nat(100000),write:fc.nat(100000),output:fc.nat(100000),reasoning:fc.nat(100000),
  money:fc.bigInt({min:0n,max:10n**24n})}).map(raw=>[BigInt(raw.input),BigInt(raw.read%(raw.input+1)),BigInt(raw.write%(raw.input+1)),
    BigInt(raw.output),BigInt(raw.reasoning%(raw.output+1)),raw.money]);
const add=(a:bigint[],b:bigint[])=>a.map((value,index)=>value+b[index]!);
const observation=(id:string,mode:UsageObservation['mode'],values:bigint[],mask=63):UsageObservation=>({
  observation_id:id,counter_epoch:'epoch',mode,...Object.fromEntries(fields.flatMap((field,index)=>(mask&(1<<index))?
    [[field,field==='cost_microusd'?values[index]!.toString():Number(values[index]!)]]:[])),
});

test('generated Unicode and opaque trailing content survive canonical JSON and one-line transport', ()=>{
  fc.assert(fc.property(unicode,text=>{
    const original={text:text+'\r\n```json\n{"x":1}\n```\u0085\u2028\u2029  '},wire=encodeEvent(original);
    assert.equal(wire.endsWith('\n'),true);assert.equal(wire.slice(0,-1).includes('\n'),false);assert.equal(/[\u0085\u2028\u2029]/u.test(wire),false);
    assert.deepEqual(JSON.parse(wire),original);assert.deepEqual(parseJson(canonicalJson(original)),original);
    assert.equal(new TextDecoder('utf8',{fatal:true}).decode(Buffer.from(original.text)),original.text);
  }),{seed:20261025,numRuns:300});
});

test('generated mixed delta cumulative and final frames equal independent exact prefix sums', ()=>{
  fc.assert(fc.property(fc.array(fc.record({delta:vector,mode:fc.constantFrom('delta','cumulative','final')}),{minLength:1,maxLength:40}),frames=>{
    const ledger=new UsageLedger(),baseline=[5n,2n,1n,3n,1n,7n];
    ledger.startAttempt('a',{counter_epoch:'epoch',total_input:5,cache_read:2,cache_write:1,output:3,reasoning:1,cost_microusd:'7'});
    let total=fields.map(()=>0n);
    for(const [index,frame] of frames.entries()){
      total=add(total,frame.delta);
      const data=observation(String(index),frame.mode as UsageObservation['mode'],frame.mode==='delta'?frame.delta:frame.mode==='cumulative'?add(baseline,total):total);
      ledger.observe('a',data);ledger.observe('a',structuredClone(data)); // Repeated identity is idempotent.
      const actual=ledger.snapshot();
      for(const [i,field] of fields.entries())assert.equal(actual[field],field==='cost_microusd'?total[i]!.toString():Number(total[i]!));
      assert.equal(actual.unknown_attempts,0);assert.equal(actual.cost_source,'simulated');
    }
  }),{seed:20261025,numRuns:250});
});

test('generated missing deltas propagate unknown across attempts until an authoritative reconciliation', ()=>{
  fc.assert(fc.property(fc.array(fc.array(fc.record({delta:vector,mask:fc.integer({min:0,max:63})}),{minLength:1,maxLength:20}),{minLength:1,maxLength:4}),histories=>{
    const ledger=new UsageLedger(),totals=histories.map(history=>history.reduce((sum,frame)=>add(sum,frame.delta),fields.map(()=>0n)));
    for(const [attempt,history] of histories.entries()){
      ledger.startAttempt(String(attempt),'zero');for(const [index,frame] of history.entries())ledger.observe(String(attempt),observation(String(index),'delta',frame.delta,frame.mask));
    }
    const actual=ledger.snapshot();
    for(const [index,field] of fields.entries()){
      const known=histories.every(history=>history.every(frame=>(frame.mask&(1<<index))!==0)),total=totals.reduce((sum,row)=>sum+row[index]!,0n);
      assert.equal(actual[field],known?(field==='cost_microusd'?total.toString():Number(total)):null);
    }
    assert.equal(actual.unknown_attempts,histories.filter(history=>history.some(frame=>(frame.mask&32)===0)).length);
    for(const [index,total] of totals.entries())ledger.observe(String(index),observation('reconcile','final',total));
    const reconciled=ledger.snapshot();for(const [index,field] of fields.entries()){
      const total=totals.reduce((sum,row)=>sum+row[index]!,0n);assert.equal(reconciled[field],field==='cost_microusd'?total.toString():Number(total));
    }
    assert.equal(reconciled.unknown_attempts,0);
  }),{seed:20261025,numRuns:250});
});

test('generated partial baselines and mixed modes preserve unknown prefixes for every field', ()=>{
  const frameArb=fc.record({delta:fc.nat(1000000),mode:fc.constantFrom('delta','cumulative','final'),present:fc.boolean()});
  for(const field of fields)fc.assert(fc.property(fc.boolean(),fc.array(frameArb,{minLength:1,maxLength:40}),(baselineKnown,frames)=>{
    const ledger=new UsageLedger(),baseline=7n;
    const wireValue=(value:bigint)=>field==='cost_microusd'?value.toString():Number(value);
    ledger.startAttempt('a',baselineKnown?{counter_epoch:'epoch',[field]:wireValue(baseline)}:undefined);
    let truth=0n;
    const history:{mode:string;present:boolean;truth:bigint}[]=[];
    for(const [index,frame] of frames.entries()){
      // A delta covers an interval even when this field is omitted. Partial snapshots
      // only update present fields; absent fields assert no new measurement.
      if(frame.mode==='delta'||frame.present)truth+=BigInt(frame.delta);
      history.push({...frame,truth});
      const raw=frame.mode==='delta'?BigInt(frame.delta):frame.mode==='cumulative'?baseline+truth:truth;
      const data:UsageObservation={observation_id:String(index),counter_epoch:'epoch',mode:frame.mode as UsageObservation['mode'],
        ...(frame.present?{[field]:wireValue(raw)}:{})};
      ledger.observe('a',data);ledger.observe('a',structuredClone(data));
      // Independent oracle: find the last authoritative checkpoint in the entire
      // source history, then check whether every later interval is measurable.
      const checkpoint=history.findLastIndex(item=>item.present&&(item.mode==='final'||(item.mode==='cumulative'&&baselineKnown)));
      const suffix=history.slice(checkpoint+1);
      const covered=(checkpoint>=0||suffix.some(item=>item.present&&item.mode==='delta'))&&
        !suffix.some(item=>(item.mode==='delta'&&!item.present)||(item.mode==='cumulative'&&item.present&&!baselineKnown));
      assert.equal(ledger.snapshot()[field],covered?wireValue(truth):null,`${field}: ${JSON.stringify(history,(_,value)=>typeof value==='bigint'?value.toString():value)}`);
      if(field==='cost_microusd')assert.equal(ledger.snapshot().unknown_attempts,covered?0:1);
    }
    ledger.observe('a',{observation_id:'reconcile',counter_epoch:'epoch',mode:'final',[field]:wireValue(truth)});
    assert.equal(ledger.snapshot()[field],wireValue(truth));
    ledger.observe('a',{observation_id:'after',counter_epoch:'epoch',mode:'delta',[field]:wireValue(3n)});
    assert.equal(ledger.snapshot()[field],wireValue(truth+3n));
  }),{seed:20261025,numRuns:100});
});

test('generated invalid later calls never execute a valid write prefix', async()=>{
  await fc.assert(fc.asyncProperty(unicode,fc.constantFrom('wrong_type','extra_key','truncated','duplicate','unauthorized'),async(text,kind)=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-batch-property-')),store=new SessionStore(directory),permits=new ProviderPermitStore(join(directory,'permits'));
    const second={id:kind==='duplicate'?'first':'second',name:kind==='unauthorized'?'shell':'read',arguments:kind==='wrong_type'?'{"path":42}':kind==='extra_key'?'{"path":"file","unexpected":true}':kind==='truncated'?'{"path":':'{"path":"file"}'};
    const provider=new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'must not publish',tool_calls:[{id:'first',name:'write',arguments:JSON.stringify({path:'file',content:text})},second]},{model:'fake-v1',text:'done'}]});
    try{
      const code=await runTurn({store,permits,provider,sessionId:'s',system:'role',prompt:'task',tools:['write','read'],initialFiles:{file:'original'},model:'fake-v1',thinking:'off',
        cwd:directory,readonlyRoot:join(directory,'base'),deadline:Date.now()+10000,testMode:true});
      const events=store.events('s'),turn=events[0]!.turn_id;
      assert.equal(store.actions(turn).length,0,'whole-batch preflight must prevent every prefix effect');
      assert.equal(store.session('s').snapshot.files.file,'original');assert.equal(store.session('s').revision,0);
      assert.equal(events.some(e=>e.type==='message_delta'||e.type==='tool_call'),false);assert.equal(events.filter(e=>e.type==='result').length,1);
      assert.equal(code,kind==='unauthorized'?6:4);
    }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
  }),{seed:20261025,numRuns:50});
});
