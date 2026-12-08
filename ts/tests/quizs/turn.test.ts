import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { FakeProvider } from '@themis/quizs-providers/fake';
import type { FakeFixture, QuizsEvent } from '@themis/quizs-contracts';
const moduleUrl = new URL(import.meta.resolve('@themis/quizs-core/turn'));
test('turn kernel is available', ()=>assert.ok(existsSync(moduleUrl),'turn implementation missing'));
if (existsSync(moduleUrl)) {
  const { runTurn } = await import(moduleUrl.href);
  async function run(fixture: FakeFixture, extra: Record<string,unknown> = {}) {
    const dir = mkdtempSync(join(tmpdir(),'quizs-turn-'));
    const store = new SessionStore(dir);
    const permits=new ProviderPermitStore(join(dir,'providers'));
    const events: QuizsEvent[] = [];
    try {
      const code = await runTurn({store,permits,sessionId:'s',prompt:'task',system:'explicit role',cwd:join(dir,'stage'),
        readonlyRoot:join(dir,'base'),provider:new FakeProvider(fixture),initialFiles:fixture.files,tools:['read','write','ls'],model:'fake-v1',thinking:'high',
        deadline:Date.now()+10000,testMode:true,...extra,onEvent:async (e:QuizsEvent)=>{
          events.push(e);
          if (extra.onEvent) await (extra.onEvent as (event:QuizsEvent)=>Promise<void>)(e);
        }});
      return {code,events,session:store.session('s'),actions:store.actions(events[0]!.turn_id)};
    } finally { permits.close();store.close(); rmSync(dir,{recursive:true,force:true}); }
  }
  const call = (id:string,name:string,args:unknown)=>({id,name,arguments:JSON.stringify(args)});
  test('accepted final text is unchanged and implicit sources remain empty', async()=>{
    const text = '你好\r\n```json\n{}\n```\u2028  \n';
    const out = await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',chunks:[text.slice(0,2),text.slice(2)]}]});
    assert.equal(out.code,0);
    assert.equal(out.events.at(-1)!.final_text,text);
    assert.deepEqual(out.events[0]!.mcp_servers,[]);
    assert.deepEqual(out.events[0]!.memory_files,[]);
    assert.equal((out.events.at(-1)!.thinking as any).effective,null);
    assert.equal((out.events.at(-1)!.usage as any).total_input,null);
    assert.equal(out.events.filter(e=>e.type==='result').length,1);
  });
  test('read-write-read batch observes model order and closes tool groups before final response', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',files:{'a.txt':'before'},responses:[{model:'fake-v1',text:'working',tool_calls:[
      call('a','read',{path:'a.txt'}),call('b','write',{path:'a.txt',content:'after'}),call('c','read',{path:'a.txt'})
    ]},{model:'fake-v1',text:'done'}]});
    assert.equal(out.code,0);
    const results=out.events.filter(e=>e.type==='tool_result');
    assert.deepEqual(results.map(e=>e.call_id),['a','b','c']);
    assert.deepEqual(results.map(e=>e.preview),['before','{"written_bytes":5}','after']);
    assert.equal(out.events.at(-1)!.final_text,'done');
    assert.equal(out.session.snapshot.files['a.txt'],'after');
  });
  for (const [label,response,code] of [
    ['incomplete response',{model:'fake-v1',complete:false,tool_calls:[call('a','write',{path:'a',content:'x'})]},4],
    ['wrong model',{model:'different',tool_calls:[call('a','write',{path:'a',content:'x'})]},4],
    ['invalid arguments',{model:'fake-v1',tool_calls:[call('a','write',{path:'a',content:'x'}),call('b','read',{path:3})]},4],
    ['unknown tool',{model:'fake-v1',tool_calls:[call('a','write',{path:'a',content:'x'}),call('b','bash',{command:'dir'})]},6],
    ['duplicate call ID',{model:'fake-v1',tool_calls:[call('a','write',{path:'a',content:'x'}),call('a','ls',{})]},4],
    ['path escape',{model:'fake-v1',tool_calls:[call('a','write',{path:'../outside',content:'x'})]},6],
  ] as const) test(`${label} rejects the entire batch before any action`, async()=>{
    const out=await run({schema_version:'quizs.fake.v1',responses:[response as any]});
    assert.equal(out.code,code);
    assert.equal(out.actions.length,0);
    assert.equal(out.events.filter(e=>e.type==='tool_result' && e.effect_status==='completed').length,0);
    assert.equal(out.events.at(-1)!.final_text,'');
  });
  test('tools not in the whitelist are rejected even if registered', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',tool_calls:[call('a','write',{path:'a',content:'x'})]}]}, {tools:['read']});
    assert.equal(out.code,6);
    assert.equal(out.actions.length,0);
  });
  test('request budget exhaustion terminates with code 5 and preserves audit', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',tool_calls:[call('a','ls',{})]}]}, {budgets:{max_requests:1}});
    assert.equal(out.code,5);
    assert.equal(out.events.at(-1)!.cancel_source,'budget_controller');
    assert.equal(out.events.at(-1)!.cancel_reason,'BUDGET_EXHAUSTED');
  });
  test('tool output is bounded before entering the next context and full bytes are stored', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',files:{'big':'😀'.repeat(50)},responses:[
      {model:'fake-v1',tool_calls:[call('a','read',{path:'big'})]}, {model:'fake-v1',text:'ok'}
    ]},{budgets:{tool_preview_bytes:17}});
    const result=out.events.find(e=>e.type==='tool_result')!;
    assert.equal(result.truncated,true);
    assert.ok(Buffer.byteLength(result.preview as string)<=17);
    assert.ok((result.preview as string).isWellFormed());
    assert.equal(result.total_bytes,200);
    assert.match(result.object_ref as string,/^[a-f0-9]{64}$/);
  });
  test('cancel during an incomplete upstream response never executes tools', async()=>{
    const controller=new AbortController();
    const result=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',delay_ms:500,tool_calls:[call('x','write',{path:'x',content:'x'})]}]}, {
      signal:controller.signal,onEvent:async (e:QuizsEvent)=>{if(e.type==='request')controller.abort();}
    });
    assert.equal(result.code,5);
    assert.equal(result.actions.length,0);
  });
  test('fake provider is rejected without explicit test mode', async()=>{
    await assert.rejects(()=>run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'ok'}]},{testMode:false}),/test.mode/i);
  });
  test('oversized responses cannot publish usage or assistant events first', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'x'.repeat(2000),usage:[
      {observation_id:'o',counter_epoch:'e',mode:'final',output:2000,cost_microusd:'0'}
    ]}]},{budgets:{max_response_bytes:500}});
    assert.equal(out.code,4);
    assert.equal(out.events.filter(e=>e.type==='usage'||e.type==='message_delta').length,0);
  });
  test('heartbeat audit stays bounded while the event consumer is blocked', async()=>{
    let heartbeatCount=0;
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',delay_ms:100,text:'ok'}]}, {
      budgets:{heartbeat_ms:1},
      onEvent:async(e:QuizsEvent)=>{if(e.type==='heartbeat'){heartbeatCount++;await new Promise(resolve=>setTimeout(resolve,50));}}
    });
    assert.equal(out.code,0);
    assert.ok(heartbeatCount<=4,`unbounded heartbeat queue: ${heartbeatCount}`);
  });
  test('a statically invalid directory write rejects the whole batch', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',tool_calls:[
      call('a','write',{path:'a',content:'x'}),call('b','write',{path:'.',content:'x'})
    ]}]});
    assert.equal(out.code,4);assert.equal(out.actions.length,0);
  });
  test('usage overflow produces one durable failure result and closes the turn', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'ok',usage:[
      {observation_id:'a',counter_epoch:'e',mode:'delta',output:Number.MAX_SAFE_INTEGER},
      {observation_id:'b',counter_epoch:'e',mode:'delta',output:1}
    ]}]});
    assert.equal(out.code,7);assert.equal(out.session.active_turn,null);
    assert.equal(out.events.filter(e=>e.type==='result').length,1);
  });
  test('snapshot growth beyond the object budget still commits a failure result', async()=>{
    const out=await run({schema_version:'quizs.fake.v1',files:{a:'x'.repeat(3700)},responses:[{model:'fake-v1',text:'x'.repeat(1500)}]},
      {tools:[],budgets:{max_object_bytes:5000,max_response_bytes:2000,tool_preview_bytes:1000}});
    assert.equal(out.code,5);assert.equal(out.session.active_turn,null);
    assert.equal(out.events.at(-1)!.cancel_source,'budget_controller');
  });
  test('time spent claiming the session consumes the original deadline', async()=>{
    const dir=mkdtempSync(join(tmpdir(),'quizs-deadline-'));
    const store=new SessionStore(dir);const permits=new ProviderPermitStore(join(dir,'providers'));const events:QuizsEvent[]=[];
    const original=store.claimTurn.bind(store);
    store.claimTurn=(...args:Parameters<typeof original>)=>{original(...args);Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,120);};
    try{
      const code=await runTurn({store,permits,sessionId:'slow',prompt:'x',system:'x',tools:[],provider:new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'ok'}]}),
        cwd:join(dir,'stage'),readonlyRoot:join(dir,'base'),model:'fake-v1',thinking:'off',testMode:true,deadline:Date.now()+100,onEvent:async(e:QuizsEvent)=>{events.push(e);}});
      assert.equal(code,5);assert.equal(events.filter(e=>e.type==='request').length,0);
    }finally{permits.close();store.close();rmSync(dir,{recursive:true,force:true});}
  });
  test('heartbeat delays outside timer and remaining-time limits are refused', async()=>{
    await assert.rejects(()=>run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'ok'}]},
      {budgets:{heartbeat_ms:2147483648}}),/heartbeat/i);
  });
  test('unsupported thinking requires explicit cap and is never claimed effective', async()=>{
    const fixture: FakeFixture={schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'ok'}]};
    await assert.rejects(()=>run(fixture,{thinking:'max'}),/thinking/i);
    const out=await run(fixture,{thinking:'max',onUnsupported:'cap'});
    const thinking=out.events.at(-1)!.thinking as any;
    assert.equal(thinking.requested,'max'); assert.equal(thinking.mapped,'high'); assert.equal(thinking.effective,null);
    assert.equal(thinking.degradation.policy,'cap');
  });
}
