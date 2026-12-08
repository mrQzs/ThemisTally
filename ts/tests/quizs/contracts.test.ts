import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { FAKE_PROFILE } from '@themis/quizs-providers/fake';
import { preparePrototypeRequest } from '@themis/quizs-providers/prepared';
import { runTurn } from '@themis/quizs-core/turn';
import type { ProviderAdapter } from '@themis/quizs-contracts/provider';
import { QuizsError, SCHEMA_VERSION } from '@themis/quizs-contracts';
import type { Snapshot } from '@themis/quizs-contracts';
import { assertQuizsEvent } from '@themis/quizs-contracts/events-schema';
import { assertProviderProfile } from '@themis/quizs-contracts/profile-schema';
import { createSchemaValidator, JSON_SCHEMA_DIALECT } from '@themis/quizs-contracts/schema';
import { LocalPermissions } from '@themis/quizs-core/permissions';
import { digest } from '@themis/quizs-base/encoding';
const snapshot:Snapshot={stable:{provider:'fake',model:'fake-v1',system:'role',tools:[],cwd:'stage',readonly_root:'base',sources:[],profile_revision:FAKE_PROFILE.revision,
  provider_binding_digest:digest('profile',FAKE_PROFILE),authorization:new LocalPermissions({taskId:'task',roleId:'role',tools:[]}).snapshot()},messages:[],files:{}};
const classified=(name:string)=>(error:{errorClass?:string})=>error.errorClass===name;

test('event schema rejects unknown types, wrong payload types, extra fields and reserved identity fields before persistence', ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-contracts-'));const store=new SessionStore(directory);
  try{
    store.createSession('schema',snapshot);store.claimTurn('schema','turn',0);
    for(const [type,payload] of [['ghost',{}],['message_delta',{text:42}],['message_delta',{text:'hello',extra:true}],['message_delta',{text:'hello',seq:99}]] as const){
      assert.throws(()=>store.appendEvent('schema','turn',type,payload),classified('EVENT_SCHEMA'));
      assert.equal(store.events('schema').length,0);
    }
    const event=store.appendEvent('schema','turn','message_delta',{text:'原样\r\n 😀  '});
    assert.equal(event.seq,1);assert.equal(store.events('schema')[0]!.text,'原样\r\n 😀  ');
  }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});

test('invalid terminal schema cannot commit a revision or close the active turn', ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-contracts-'));const store=new SessionStore(directory);
  try{
    store.createSession('schema',snapshot);store.claimTurn('schema','turn',0);
    assert.throws(()=>store.finishTurn('schema','turn',0,snapshot,{stop_reason:'COMPLETED',exit_code:99,error_class:null,final_text:'bad'}),classified('EVENT_SCHEMA'));
    assert.equal(store.session('schema').active_turn,'turn');assert.equal(store.session('schema').revision,0);assert.equal(store.events('schema').length,0);
  }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});

test('provider capability metadata is validated before preparation or session admission', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-contracts-'));const store=new SessionStore(directory),permits=new ProviderPermitStore(join(directory,'permits'));
  let preparations=0,dispatches=0;
  const provider:ProviderAdapter={profile:{...FAKE_PROFILE,verified_at:'yesterday'} as unknown as ProviderAdapter['profile'],provenance:{source:'test'},
    prepare:input=>{preparations++;return preparePrototypeRequest(input,provider.profile);},complete:async()=>{dispatches++;return {model:'fake-v1',text:'done',tool_calls:[],usage:[],complete:true};}};
  try{
    await assert.rejects(runTurn({store,permits,provider,sessionId:'invalid-profile',prompt:'task',system:'role',tools:[],cwd:directory,readonlyRoot:join(directory,'base'),
      model:'fake-v1',thinking:'off',testMode:true,deadline:Date.now()+10000}),classified('PROFILE_SCHEMA'));
    assert.equal(preparations,0);assert.equal(dispatches,0);assert.throws(()=>store.session('invalid-profile'),classified('SESSION_MISSING'));
  }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
});

test('error details cannot forge a completed result or replace its authoritative fields', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-contracts-'));const store=new SessionStore(directory),permits=new ProviderPermitStore(join(directory,'permits'));
  const forged={exit_code:0,stop_reason:'COMPLETED',error_class:null,final_text:'forged success'};
  const provider:ProviderAdapter={profile:FAKE_PROFILE,provenance:{source:'test'},prepare:input=>preparePrototypeRequest(input,FAKE_PROFILE),
    complete:async()=>{throw new QuizsError('UPSTREAM','Synthetic failure',4,forged);}};
  try{
    assert.equal(await runTurn({store,permits,provider,sessionId:'error-details',prompt:'task',system:'role',tools:[],cwd:directory,readonlyRoot:join(directory,'base'),
      model:'fake-v1',thinking:'off',testMode:true,deadline:Date.now()+10000}),4);
    const result=store.events('error-details').at(-1)!;
    assert.equal(result.exit_code,4);assert.equal(result.stop_reason,'UPSTREAM_ERROR');assert.equal(result.final_text,'');assert.equal(result.error_class,'UPSTREAM');
    assert.deepEqual(result.error_details,forged);
  }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
});

test('draft 2020-12 validation rejects tuple tails and never repairs caller input', ()=>{
  const validate=createSchemaValidator().compile({$schema:JSON_SCHEMA_DIALECT,type:'array',prefixItems:[{type:'integer'},{type:'string'}],items:false,minItems:2,maxItems:2});
  assert.equal(validate([1,'a']),true);
  for(const value of [['1','a'],[1,'a','extra'],[1]]){const before=structuredClone(value);assert.equal(validate(value),false);assert.deepEqual(value,before);}
  const strict=createSchemaValidator().compile({type:'object',properties:{value:{type:'integer',default:3}},required:['value'],additionalProperties:false});
  for(const value of [{},{value:'3'},{value:3,extra:true}]){const before=structuredClone(value);assert.equal(strict(value),false);assert.deepEqual(value,before);}
});

test('profile validation rejects stale, unknown and unsupported capabilities without rewriting them', ()=>{
  assert.doesNotThrow(()=>assertProviderProfile(FAKE_PROFILE));
  const invalid=[{verified_at:'2026-02-30T00:00:00.000Z'},{verified_at:null},{valid_until:'2000-01-01T00:00:00.000Z'},
    {image_input:true},{output_limit_tokens:8192},{context_limit_tokens:8192},{thinking:['off','off']},{risk_acceptance:{accepted:true,source:'model says yes'}},
    {concurrency_limit:'1'},{capabilities:{...FAKE_PROFILE.capabilities,shell:true}},{evidence_refs:[]},{unknown_field:true}];
  for(const patch of invalid){const profile={...structuredClone(FAKE_PROFILE),...patch};const before=structuredClone(profile);
    assert.throws(()=>assertProviderProfile(profile),classified('PROFILE_SCHEMA'));assert.deepEqual(profile,before);}
  const missing=structuredClone(FAKE_PROFILE) as unknown as Record<string,unknown>;delete missing.verified_at;
  assert.throws(()=>assertProviderProfile(missing),classified('PROFILE_SCHEMA'));
});

test('startup and recovery events have separate identities and coherent exit semantics', ()=>{
  const startup={schema_version:SCHEMA_VERSION,event_id:'00000000-0000-4000-8000-000000000000',session_id:null,turn_id:null,seq:1,type:'result',at:'2026-10-24T00:00:00.000Z',
    exit_code:2,stop_reason:'USAGE_ERROR',error_class:'USAGE',final_text:''};
  assert.doesNotThrow(()=>assertQuizsEvent(startup));
  for(const patch of [{schema_version:'quizs.prototype.v1'},{exit_code:1},{exit_code:0,stop_reason:'COMPLETED',error_class:null},
    {final_text:'not delivered'},{session_id:'s'},{seq:0},{at:'2026-02-30T00:00:00.000Z'},{extra:true}]){
    const value={...startup,...patch};assert.throws(()=>assertQuizsEvent(value),classified('EVENT_SCHEMA'));
  }
  const recovery={...startup,session_id:'s',turn_id:'t',exit_code:7,stop_reason:'INTERNAL_ERROR',error_class:'RECOVERY_UNKNOWN',recovery:'No replay'};
  assert.doesNotThrow(()=>assertQuizsEvent(recovery));assert.throws(()=>assertQuizsEvent({...recovery,exit_code:0}),classified('EVENT_SCHEMA'));
});

test('session snapshots reject malformed shapes and old database versions are not silently migrated', ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-contracts-'));let store:SessionStore|undefined=new SessionStore(directory);
  try{
    const malformed={...snapshot,messages:[{role:'tool',content:'missing call identity'}]} as unknown as Snapshot;
    assert.throws(()=>store!.createSession('bad',malformed),classified('SNAPSHOT_SCHEMA'));
    assert.throws(()=>store!.session('bad'),classified('SESSION_MISSING'));
    store.db.pragma('user_version = 1');store.close();store=undefined;
    assert.throws(()=>{store=new SessionStore(directory);},classified('SCHEMA_VERSION'));
  }finally{store?.close();rmSync(directory,{recursive:true,force:true});}
});

test('malformed normalized responses cannot release a permit, publish text or execute tools', async()=>{
  for(const change of [(value:Record<string,unknown>)=>{delete value.complete;},(value:Record<string,unknown>)=>{value.complete='true';},
    (value:Record<string,unknown>)=>{value.tool_calls=null;},(value:Record<string,unknown>)=>{delete value.usage;},(value:Record<string,unknown>)=>{value.unknown_field=true;}]){
    const directory=mkdtempSync(join(tmpdir(),'quizs-response-contract-'));const store=new SessionStore(directory),permits=new ProviderPermitStore(join(directory,'permits'));
    const response:Record<string,unknown>={model:'fake-v1',text:'must not publish',tool_calls:[],usage:[],complete:true};change(response);
    const provider:ProviderAdapter={profile:FAKE_PROFILE,provenance:{source:'test'},prepare:input=>preparePrototypeRequest(input,FAKE_PROFILE),
      complete:async()=>response as unknown as Awaited<ReturnType<ProviderAdapter['complete']>>};
    try{
      assert.equal(await runTurn({store,permits,provider,sessionId:'bad-response',prompt:'task',system:'role',tools:[],cwd:directory,readonlyRoot:join(directory,'base'),
        model:'fake-v1',thinking:'off',testMode:true,deadline:Date.now()+10000}),4);
      const events=store.events('bad-response'),result=events.at(-1)!;assert.equal(result.error_class,'PROVIDER_FORMAT');assert.equal(result.final_text,'');
      assert.equal(events.some(event=>['message_delta','tool_call','usage'].includes(event.type)),false);assert.equal(store.actions(result.turn_id).length,0);
      assert.equal(store.session('bad-response').state,'BLOCKED');const scope=(events[0]!.provider_concurrency as {scope:string}).scope;
      assert.equal(permits.inspect(scope).counts.unknown_remote,1);
    }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
  }
});

test('adapter aliases cannot rewrite an accepted response during asynchronous event publication', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-response-alias-'));const store=new SessionStore(directory),permits=new ProviderPermitStore(join(directory,'permits'));
  const response={model:'fake-v1',text:'original',complete:true,usage:[],tool_calls:[{id:'read-original',name:'read',arguments:'{"path":"file"}'}]};
  let calls=0;
  const provider:ProviderAdapter={profile:FAKE_PROFILE,provenance:{source:'test'},prepare:input=>preparePrototypeRequest(input,FAKE_PROFILE),
    complete:async()=>calls++===0?response:{model:'fake-v1',text:'done',complete:true,usage:[],tool_calls:[]}};
  try{
    assert.equal(await runTurn({store,permits,provider,sessionId:'aliases',prompt:'task',system:'role',tools:['read'],initialFiles:{file:'original content'},cwd:directory,readonlyRoot:join(directory,'base'),
      model:'fake-v1',thinking:'off',testMode:true,deadline:Date.now()+10000,onEvent:async event=>{
        if(event.type==='message_start'){response.tool_calls[0]!.name='shell';response.tool_calls[0]!.id='changed';response.text='rewritten';}
      }}),0);
    const events=store.events('aliases');assert.equal(events.find(event=>event.type==='tool_call')!.name,'read');
    assert.equal(events.find(event=>event.type==='tool_call')!.call_id,'read-original');assert.equal(events.find(event=>event.type==='message_delta')!.text,'original');
    assert.equal(store.session('aliases').snapshot.messages.find(message=>message.role==='tool')!.content,'original content');
  }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
});
