import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { runTurn } from '@themis/quizs-core/turn';
import { QuizsError } from '@themis/quizs-contracts';
import type { QuizsEvent } from '@themis/quizs-contracts';
import type { ProviderResponse } from '@themis/quizs-contracts/provider';

const sentinel='quizs-q0-managed-sentinel-A87cf';
function setup(){
  const directory=mkdtempSync(join(tmpdir(),'quizs-secrets-'));
  const guard=new SecretGuard();guard.register(sentinel);
  const store=new SessionStore(directory,undefined,guard);
  const permits=new ProviderPermitStore(join(directory,'providers'));const events:QuizsEvent[]=[];
  const provider=new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'safe'}]});
  const options={store,permits,provider,sessionId:'s',prompt:'task',system:'role',cwd:join(directory,'stage'),readonlyRoot:join(directory,'base'),
    tools:['read','write','ls'],model:'fake-v1',thinking:'high' as const,deadline:Date.now()+10000,testMode:true,onEvent:async(e:QuizsEvent)=>{events.push(e);}};
  return {directory,store,permits,events,provider,options,
    clean(){permits.close();store.close();rmSync(directory,{recursive:true,force:true});},
    assertNoLeak(){
      assert.ok(!JSON.stringify(events).includes(sentinel));
      for(const entry of readdirSync(join(directory,'objects')))assert.equal(readFileSync(join(directory,'objects',entry)).includes(Buffer.from(sentinel)),false,entry);
      for(const name of ['sessions.sqlite','sessions.sqlite-wal']){
        try{assert.equal(readFileSync(join(directory,name)).includes(Buffer.from(sentinel)),false,name);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      }
    }};
}
test('managed secret input is rejected before session creation or provider preparation', async()=>{
  const s=setup();let prepared=0;const original=s.provider.prepare.bind(s.provider);s.provider.prepare=(input)=>{prepared++;return original(input);};
  try{
    await assert.rejects(()=>runTurn({...s.options,prompt:sentinel}),{errorClass:'SECRET_BOUNDARY'});
    assert.equal(prepared,0);assert.equal((s.store.db.prepare('SELECT count(*) n FROM sessions').get() as {n:number}).n,0);s.assertNoLeak();
  }finally{s.clean();}
});
test('object publication independently rejects managed secrets and leaves no partial object', ()=>{
  const s=setup();try{assert.throws(()=>s.store.putObject('prefix '+sentinel),{errorClass:'SECRET_BOUNDARY'});assert.deepEqual(readdirSync(join(s.directory,'objects')),[]);}finally{s.clean();}
});
for(const kind of ['text','arguments','partially_escaped_arguments','usage','transport_key','encoded_text'] as const){
  test(`whole response secret fence: ${kind}, no messages or tool actions are published`, async()=>{
    const s=setup();
    const response:ProviderResponse={model:'fake-v1',text:'working',complete:true,usage:[],tool_calls:[{id:'write',name:'write',arguments:JSON.stringify({path:'a',content:'safe'})}]};
    if(kind==='text')response.text=sentinel;
    if(kind==='encoded_text')response.text=Buffer.from(sentinel).toString('base64');
    if(kind==='arguments')response.tool_calls!.push({id:'leak',name:'write',arguments:JSON.stringify({path:'b',content:sentinel})});
    if(kind==='partially_escaped_arguments')response.tool_calls!.push({id:'leak',name:'write',arguments:JSON.stringify({path:'b',content:sentinel}).replace(sentinel,'\\u0071'+sentinel.slice(1))});
    if(kind==='usage')response.usage=[{observation_id:sentinel,counter_epoch:'e',mode:'delta',output:1}];
    if(kind==='transport_key')response.transport_evidence=Object.assign({},{[sentinel]:'payload'}) as unknown as NonNullable<ProviderResponse['transport_evidence']>;
    let calls=0;s.provider.complete=async()=>calls++===0?response:{model:'fake-v1',text:'done',complete:true,tool_calls:[],usage:[]};
    try{
      assert.equal(await runTurn(s.options),6);const result=s.events.at(-1)!;
      assert.equal(result.error_class,'SECRET_BOUNDARY');assert.equal(result.tool_calls,0);assert.equal(result.final_text,'');
      assert.equal(s.events.filter(e=>['message_start','message_delta','tool_call','usage','transport'].includes(e.type)).length,0);
      assert.deepEqual(s.store.actions(s.events[0]!.turn_id),[]);assert.equal(s.events.filter(e=>e.type==='result').length,1);s.assertNoLeak();
    }finally{s.clean();}
  });
}
test('a secret reconstructed from chunks is rejected before any assistant delta', async()=>{
  const s=setup();s.options.provider=new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',chunks:[sentinel.slice(0,10),sentinel.slice(10)]}]});
  try{assert.equal(await runTurn(s.options),6);assert.equal(s.events.some(e=>e.type==='message_delta'),false);s.assertNoLeak();}finally{s.clean();}
});
test('unsafe provider error classification and details are replaced before terminal publication', async()=>{
  const s=setup();s.provider.complete=async()=>{throw new QuizsError(sentinel,'safe',4,{retry_at:sentinel});};
  try{assert.equal(await runTurn(s.options),6);assert.equal(s.events.at(-1)!.error_class,'SECRET_BOUNDARY');s.assertNoLeak();}finally{s.clean();}
});
test('nonsecret final text remains byte-identical with a managed credential active', async()=>{
  const s=setup();const text='安全原文\r\n\u2028  🔑\n';s.provider.complete=async()=>({model:'fake-v1',text,complete:true,tool_calls:[],usage:[]});
  try{assert.equal(await runTurn(s.options),0);assert.equal(s.events.at(-1)!.final_text,text);s.assertNoLeak();}finally{s.clean();}
});
test('a snapshot secret-scan failure is finalized once without leaving the turn active', async()=>{
  const s=setup();const original=s.store.secrets.assertSafe.bind(s.store.secrets);
  s.store.secrets.assertSafe=(value:unknown)=>{
    if(value&&typeof value==='object'&&'stable' in value&&'messages' in value&&Array.isArray(value.messages)&&value.messages.length>0){
      throw new QuizsError('SECRET_BOUNDARY','Injected final snapshot guard failure',6);
    }
    original(value);
  };
  try{
    assert.equal(await runTurn(s.options),6);assert.equal(s.events.filter(e=>e.type==='result').length,1);
    assert.equal(s.events.at(-1)!.error_class,'SECRET_BOUNDARY');assert.equal(s.store.session('s').active_turn,null);assert.equal(s.store.session('s').revision,0);
  }finally{s.clean();}
});
