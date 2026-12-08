import { test, spyOn } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Worker} from 'node:worker_threads';
import {SessionStore} from '@themis/quizs-base/store';
import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {runTurn} from '@themis/quizs-core/turn';
import type {TurnOptions} from '@themis/quizs-core/turn';
import type {QuizsEvent} from '@themis/quizs-contracts';
import {assertQuizsEvent} from '@themis/quizs-contracts/events-schema';
import {ProviderFailure} from '@themis/quizs-contracts/provider';
import {StepFunProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {byteDigest,digest} from '@themis/quizs-base/encoding';
import {issueQualification,qualificationRuntime} from '@themis/quizs-providers/qualification';
import {syntheticCertificateEvidence} from './helpers/qualification.ts';
import type {ProviderResponse} from '@themis/quizs-contracts/provider';

const secret='public-live-core-credential-sentinel-123';
function spendLocker(stateDirectory:string){
  const sync=new Int32Array(new SharedArrayBuffer(4));
  const locker=new Worker(`const {parentPort,workerData}=require('node:worker_threads');
    const {Database:DB}=require('bun:sqlite'),db=new DB(workerData.path),state=new Int32Array(workerData.sync);
    parentPort.on('message',()=>{db.exec('BEGIN IMMEDIATE');Atomics.store(state,0,1);Atomics.notify(state,0);
      Atomics.wait(state,0,1,120);db.exec('COMMIT');});parentPort.postMessage('ready');`,
    {eval:true,execArgv:[],workerData:{path:join(stateDirectory,'live-budgets','spend-budget.sqlite'),sync:sync.buffer}});
  return {sync,locker,ready:new Promise<void>((resolve,reject)=>{locker.once('message',()=>resolve());locker.once('error',reject);})};
}
const wire=(text:string,tool=false,model='step-5')=>`data: ${JSON.stringify({id:'r'+(tool?'1':'2'),model,choices:[{index:0,
  delta:tool?{role:'assistant',reasoning_content:'opaque synthetic state',tool_calls:[{index:0,id:'call-1',type:'function',function:{name:'write',arguments:'{"path":"a","content":"changed"}'}}]}:{role:'assistant',content:text},
  finish_reason:tool?'tool_calls':'stop'}],usage:{prompt_tokens:100,completion_tokens:10,total_tokens:110,prompt_tokens_details:{cached_tokens:64}}})}\n\ndata: [DONE]\n\n`;
async function scenario(responses:string[],unknown=false,alter?:(response:ProviderResponse)=>ProviderResponse){
  const directory=mkdtempSync(join(tmpdir(),'quizs-live-core-')),guard=new SecretGuard(),events:QuizsEvent[]=[],requests:LiveTransportOptions[]=[];
  const plan={...sampleLivePlan(),window_policy:'observe_qualification' as const};
  plan.account_partition=credentialPartition(plan.credential_ref,plan.endpoint,secret);
  const profile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  const state=join(directory,'provider-state'),store=new SessionStore(directory,4194304,guard),permits=new ProviderPermitStore(state);
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('read only');},deleteCredential:()=>false}));
  const transport=async (input:LiveTransportOptions):Promise<ProviderResponse>=>{
      input.onDispatch();requests.push(input);
      if(unknown)throw new ProviderFailure('TIMEOUT','synthetic unknown remote',4,'unknown');
      const body=responses[requests.length-1]!;input.decoder.feed(Buffer.from(body));
      const result:ProviderResponse={...input.decoder.finish(),transport_evidence:{transport:'https_sse',endpoint_digest:digest('endpoint',plan.endpoint),sent_body_digest:input.prepared.body_digest,
        response_body_digest:byteDigest(Buffer.from(body)),response_bytes:Buffer.byteLength(body),http_status:200,protocol_completed:true}};
      return alter?alter(result):result;
    };
  const provider=await StepFunProvider.open({plan,profile,stateDirectory:state,vault,guard,mode:'qualification',testMode:true,testTransport:transport});
  const options:TurnOptions={store,permits,provider,sessionId:'live',prompt:'synthetic task',system:'synthetic role',initialFiles:{a:'original'},tools:['read','write'],
    cwd:join(directory,'stage'),readonlyRoot:join(directory,'readonly'),model:profile.model,thinking:'low',deadline:Date.now()+10000,testMode:true,
    qualification:true,onEvent:async event=>{events.push(event);}};
  return {directory,store,provider,permits,options,requests,events,plan,vault,transport,async close(){provider.close();permits.close();store.close();assert.ok(directory.startsWith(join(tmpdir(),'quizs-live-core-')));rmSync(directory,{recursive:true,force:true});}};
}

test('controlled live core integrates native tools, opaque continuation, spend ledger and truthful unknown cost', async()=>{
  const s=await scenario([wire('',true),wire('done')]);
  try{
    assert.equal(await runTurn(s.options),0);assert.equal(s.requests.length,2);
    const second=JSON.parse(s.requests[1]!.prepared.body);
    assert.equal(second.messages[2].reasoning_content,'opaque synthetic state');
    assert.equal(second.messages[3].role,'tool');assert.equal(s.store.session('live').snapshot.files.a,'changed');
    assert.ok(s.store.session('live').snapshot.messages.at(-1)!.continuation);
    assert.equal(s.provider.budgetSnapshot().attempts,2);assert.equal(s.provider.budgetSnapshot().spent_microusd,null);
    const result=s.events.at(-1)!;assert.equal(result.exit_code,0);assert.equal(result.external_cost_microusd,null);
    assert.equal((result.usage as Record<string,unknown>).total_input,200);assert.equal((result.usage as Record<string,unknown>).cost_source,'unknown');
    assert.equal((result.thinking as Record<string,unknown>).effective,null);
    assert.equal(s.events.filter(e=>e.type==='provider_response').length,2);assert.equal(s.events.filter(e=>e.type==='result').length,1);
    assert.ok(!JSON.stringify(s.events).includes(secret));
  }finally{await s.close();}
});

test('ordinary worker cannot borrow qualification authority and test transport cannot masquerade as live', async()=>{
  const s=await scenario([wire('done')]);
  try{
    await assert.rejects(runTurn({...s.options,qualification:false}),{errorClass:'UNQUALIFIED_PROVIDER'});
    await assert.rejects(runTurn({...s.options,testMode:false}),{errorClass:'TEST_ONLY'});
    assert.equal(s.requests.length,0);assert.equal(s.provider.budgetSnapshot().attempts,0);
  }finally{await s.close();}
});

test('wrong actual model blocks the entire tool batch and leaves original memory state', async()=>{
  const s=await scenario([wire('',true,'wrong-model')]);
  try{
    assert.equal(await runTurn(s.options),4);assert.equal(s.events.at(-1)!.error_class,'MODEL_MISMATCH');
    assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);assert.equal(s.store.session('live').snapshot.files.a,'original');
    assert.equal(s.events.filter(e=>e.type==='tool_call'||e.type==='message_delta').length,0);
  }finally{await s.close();}
});

test('live parser diagnostics reach the terminal event without releasing tools or unknown accounting', async()=>{
  const s=await scenario([wire('rejected').replace('"role":"assistant"','"role":"system"')]);
  try{
    assert.equal(await runTurn(s.options),4);
    const result=s.events.at(-1)!;assert.equal(result.error_class,'PROVIDER_FORMAT');
    assert.equal((result.error_details as Record<string,unknown>).decoder_reason,'DELTA_ROLE');
    assert.equal((result.error_details as Record<string,unknown>).decoder_frame,1);
    assert.ok(Number.isSafeInteger((result.error_details as Record<string,unknown>).decoder_bytes));
    assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
    const attempt=s.store.attempts(s.events[0]!.turn_id)[0]!;
    assert.equal(s.provider.budgetAttempt(attempt.id).state,'unknown');
    assert.ok(!JSON.stringify(s.events).includes(secret));
  }finally{await s.close();}
});

function fragmentedToolWire(metadata:Record<string,unknown>={},nameParts=['wr','ite']):string {
  const parts=[{index:0,id:'call-1',type:'function',function:{name:nameParts[0],arguments:'{"path":"a","content":"chan'}},
    {index:0,id:'',type:'',...metadata},{index:0,id:'call-1',type:'function',function:{name:nameParts[1],arguments:'ged"}'}}];
  return parts.map(part=>`data: ${JSON.stringify({id:'r1',model:'step-5',choices:[{index:0,delta:{tool_calls:[part]}}]})}\n\n`).join('')+
    `data: ${JSON.stringify({id:'r1',model:'step-5',choices:[{index:0,delta:{},finish_reason:'tool_calls'}],usage:{prompt_tokens:100,completion_tokens:10,total_tokens:110}})}\n\ndata: [DONE]\n\n`;
}

test('live core preserves tool identity across empty metadata fragments before executing one complete tool', async()=>{
  const s=await scenario([fragmentedToolWire(),wire('done')]);
  try{
    assert.equal(await runTurn(s.options),0);assert.equal(s.requests.length,2);
    assert.equal(s.store.session('live').snapshot.files.a,'changed');assert.equal(s.store.actions(s.events[0]!.turn_id).length,1);
    const second=JSON.parse(s.requests[1]!.prepared.body);
    assert.deepEqual(second.messages[2].tool_calls,[{id:'call-1',type:'function',function:{name:'write',arguments:'{"path":"a","content":"changed"}'}}]);
    assert.equal(second.messages[3].tool_call_id,'call-1');
    assert.equal(s.events.filter(event=>event.type==='tool_call').length,1);assert.equal(s.events.filter(event=>event.type==='result').length,1);
    assert.equal(s.provider.budgetSnapshot().attempts,2);assert.ok(!JSON.stringify(s.events).includes(secret));
  }finally{await s.close();}
});

test('live core rejects conflicting tool metadata before effects and preserves unknown accounting', async()=>{
  const invalid:[Record<string,unknown>,string][]=[[{id:'changed-id',function:{}},'TOOL_ID_CHANGED'],
    [{type:'custom',function:{}},'TOOL_TYPE_CHANGED'],[{function:null},'TOOL_FUNCTION_TYPE']];
  for(const [metadata,reason] of invalid){
    const s=await scenario([fragmentedToolWire(metadata)]);
    try{
      assert.equal(await runTurn(s.options),4);assert.equal(s.requests.length,1);
      assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);assert.equal(s.store.session('live').snapshot.files.a,'original');
      assert.equal(s.events.filter(event=>event.type==='tool_call'||event.type==='tool_result').length,0);
      const result=s.events.at(-1)!;assert.equal(result.error_class,'PROVIDER_FORMAT');
      assert.equal((result.error_details as Record<string,unknown>).decoder_reason,reason);
      assert.equal(s.provider.budgetAttempt(s.store.attempts(s.events[0]!.turn_id)[0]!.id).state,'unknown');
      assert.equal(s.events.filter(event=>event.type==='result').length,1);assert.ok(!JSON.stringify(s.events).includes(secret));
    }finally{await s.close();}
  }
});

function withUsageFrames(body:string,candidate:unknown,summaries:unknown[]):string {
  const head=JSON.parse(body.split('\n\n')[0]!.slice('data: '.length));head.usage=candidate;
  return 'data: '+JSON.stringify(head)+'\n\n'+summaries.map(value=>'data: '+JSON.stringify({id:head.id,model:head.model,choices:[],usage:value})+'\n\n').join('')+'data: [DONE]\n\n';
}
const liveZeroUsage={prompt_tokens:0,completion_tokens:0,total_tokens:0};
const liveFinalUsage={prompt_tokens:90,completion_tokens:12,total_tokens:102,prompt_tokens_details:{cached_tokens:30},completion_tokens_details:{reasoning_tokens:4}};
const liveAliasUsage={prompt_tokens:90,completion_tokens:12,total_tokens:102,cached_tokens:30,completion_tokens_details:{reasoning_tokens:4}};

test('live core commits dedicated usage once after provisional and equivalent summary frames', async()=>{
  const selected={...liveAliasUsage,annotation:'public-provider-metadata'};
  const s=await scenario([withUsageFrames(wire('',true),liveZeroUsage,[liveFinalUsage,selected]),wire('done')]);
  try{
    assert.equal(await runTurn(s.options),0);assert.equal(s.requests.length,2);assert.equal(s.store.session('live').snapshot.files.a,'changed');
    assert.equal(s.events.filter(event=>event.type==='tool_call').length,1);assert.equal(s.events.filter(event=>event.type==='usage').length,2);
    const result=s.events.at(-1)!;assertQuizsEvent(result);
    assert.equal((result.usage as Record<string,unknown>).total_input,190);assert.equal((result.usage as Record<string,unknown>).output,22);
    assert.equal((result.usage as Record<string,unknown>).cache_read,94);assert.equal(result.external_cost_microusd,null);
    const native=s.events.find(event=>event.type==='provider_response')!.evidence as Record<string,unknown>;
    assert.deepEqual(native.usage,selected);assert.equal(s.provider.budgetSnapshot().attempts,2);
  }finally{await s.close();}
});

test('live core authoritative usage conflicts retain unknown accounting and publish schema-valid numeric diagnostics', async()=>{
  const s=await scenario([withUsageFrames(wire('',true),liveZeroUsage,[{...liveFinalUsage,annotation:secret},
    {...liveAliasUsage,completion_tokens:13,total_tokens:103,[secret]:secret}])]);
  try{
    assert.equal(await runTurn(s.options),4);assert.equal(s.requests.length,1);assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
    assert.equal(s.store.session('live').snapshot.files.a,'original');assert.equal(s.events.filter(event=>event.type==='tool_call'||event.type==='usage').length,0);
    const result=s.events.at(-1)!;assertQuizsEvent(result);assert.equal(result.error_class,'PROVIDER_FORMAT');
    const details=result.error_details as Record<string,unknown>;assert.equal(details.decoder_reason,'USAGE_CHANGED');
    assert.deepEqual(details.decoder_usage_previous,{input:90,output:12,total:102,cache_read:30,reasoning:4});
    assert.deepEqual(details.decoder_usage_current,{input:90,output:13,total:103,cache_read:30,reasoning:4});
    assert.equal(s.provider.budgetAttempt(s.store.attempts(s.events[0]!.turn_id)[0]!.id).state,'unknown');
    assert.ok(!JSON.stringify(s.events).includes(secret));assert.equal(s.events.filter(event=>event.type==='result').length,1);
  }finally{await s.close();}
});

test('live core still blocks secrets in equivalent raw usage metadata before storing or executing tools', async()=>{
  const s=await scenario([withUsageFrames(wire('',true),liveZeroUsage,[liveFinalUsage,{...liveAliasUsage,annotation:secret}])]);
  try{
    assert.equal(await runTurn(s.options),6);assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
    assert.equal(s.events.filter(event=>event.type==='provider_response'||event.type==='tool_call').length,0);
    assert.ok(!JSON.stringify(s.events).includes(secret));assert.equal(s.store.session('live').snapshot.files.a,'original');
    assertQuizsEvent(s.events.at(-1)!);
  }finally{await s.close();}
});

test('unknown live transport keeps persistent spend and remote permit state across a failed turn', async()=>{
  const s=await scenario([],true);
  try{
    assert.equal(await runTurn(s.options),4);assert.equal(s.store.session('live').state,'BLOCKED');
    const attempt=s.store.attempts(s.events[0]!.turn_id)[0]!;
    assert.equal(attempt.state,'UNKNOWN');assert.equal(s.provider.budgetAttempt(attempt.id).state,'unknown');
    assert.equal(s.provider.budgetSnapshot().attempts,1);assert.equal(s.requests.length,1);
    let queued=false;const cancel=new AbortController();
    const scope=(s.events[0]!.provider_concurrency as {scope:string}).scope;
    await assert.rejects(s.permits.acquire({scope,capacity:1,attemptId:'later-attempt',signal:cancel.signal,
      onQueued:async()=>{queued=true;cancel.abort();}}),{errorClass:'CANCELLED'});
    assert.equal(queued,true,'Unknown remote work must continue occupying the single shared permit');
    assert.equal(s.requests.length,1);
  }finally{await s.close();}
});

test('a secret in native continuation is blocked before storing, publishing or executing tools', async()=>{
  const s=await scenario([wire('',true).replace('opaque synthetic state',secret)]);
  try{
    assert.equal(await runTurn(s.options),6);assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
    assert.equal(s.events.filter(e=>e.type==='provider_response'||e.type==='message_delta').length,0);
    assert.ok(!JSON.stringify(s.events).includes(secret));
  }finally{await s.close();}
});

test('credential aliases and different keys cannot bypass the local Step Plan unknown-remote permit', async()=>{
  const s=await scenario([],true);
  try{
    assert.equal(await runTurn(s.options),4);
    const originalScope=(s.events[0]!.provider_concurrency as {scope:string}).scope;
    for(const [index,value] of [secret,secret+'-another-key'].entries()){
      const ref=`quizs:provider:alias-${index}`,plan={...s.plan,plan_id:`alias-plan-${index}`,credential_ref:ref,
        account_partition:credentialPartition(ref,s.plan.endpoint,value)};
      const profile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:s.provider.profile.verified_at,validUntil:s.provider.profile.valid_until!});
      const vault=new CredentialVault(()=>({getPassword:()=>value,setPassword(){throw new Error('read only');},deleteCredential:()=>false}));
      const alias=await StepFunProvider.open({plan,profile,stateDirectory:s.permits.directory,vault,guard:s.store.secrets,
        mode:'qualification',testMode:true,testTransport:s.transport});
      try{
        const cancel=new AbortController(),events:QuizsEvent[]=[];
        const code=await runTurn({...s.options,provider:alias,sessionId:`alias-${index}`,deadline:Date.now()+10000,signal:cancel.signal,
          onEvent:async event=>{events.push(event);if(event.type==='queued')cancel.abort();}});
        assert.equal(code,5,'An alias must wait behind the unknown remote request');
        assert.equal((events[0]!.provider_concurrency as {scope:string}).scope,originalScope);
        assert.equal(events.filter(event=>event.type==='queued').length,1);
        assert.equal(alias.budgetSnapshot().attempts,0);
        assert.equal(s.requests.length,1,'No second send is allowed through another credential alias or key');
      }finally{alias.close();}
    }
  }finally{await s.close();}
});

for(const operation of ['reserve','dispatch'] as const)test(`the caller deadline survives a real spend SQLite wait before ${operation}`, async()=>{
  const s=await scenario([wire('too late')]);
  const {sync,locker,ready}=spendLocker(s.permits.directory);
  const original=SpendBudgetStore.prototype[operation];let locked=false;
  const spy=spyOn(SpendBudgetStore.prototype,operation).mockImplementation(function(this:SpendBudgetStore,...args:unknown[]){
    locker.postMessage('lock');assert.notEqual(Atomics.wait(sync,0,0,1000),'timed-out');locked=true;
    return Reflect.apply(original,this,args);
  });
  try{
    await ready;
    const deadline=Date.now()+1000;
    assert.equal(await runTurn({...s.options,deadline,onEvent:async event=>{
      s.events.push(event);
      if(event.type==='request')await new Promise(resolve=>setTimeout(resolve,Math.max(1,deadline-Date.now()-70)));
    }}),5);
    assert.equal(locked,true,'The real second connection must hold the spend database lock');
    assert.equal(s.requests.length,0,'No transport dispatch is admitted after the caller cutoff');
    assert.equal(s.provider.budgetSnapshot().attempts,1);
    const attempt=s.store.attempts(s.events[0]!.turn_id)[0]!;
    assert.equal(s.provider.budgetAttempt(attempt.id).state,operation==='reserve'?'not_sent':'unknown');
    assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
  }finally{spy.mockRestore();await locker.terminate();await s.close();}
});

test('certificate expiry during a real spend dispatch lock prevents sending under a later caller deadline', async()=>{
  const s=await scenario([wire('too late')]);let ordinary:StepFunProvider|undefined;
  const {sync,locker,ready}=spendLocker(s.permits.directory);
  const original=SpendBudgetStore.prototype.dispatch;let locked=false;
  const spy=spyOn(SpendBudgetStore.prototype,'dispatch').mockImplementation(function(this:SpendBudgetStore,...args:unknown[]){
    locker.postMessage('lock');assert.notEqual(Atomics.wait(sync,0,0,1000),'timed-out');locked=true;
    return Reflect.apply(original,this,args);
  });
  try{
    await ready;
    const certificate=issueQualification(s.provider.profile,{...s.plan,expires_at_ms:Date.now()+1500},
      syntheticCertificateEvidence(qualificationRuntime()),secret);
    ordinary=await StepFunProvider.open({profile:s.provider.profile,
      plan:{...s.plan,plan_id:'ordinary-expiry',purpose:'qualified',window_policy:'accept_unverified_window'},
      stateDirectory:s.permits.directory,vault:s.vault,guard:s.store.secrets,mode:'worker',certificate,testMode:true,testTransport:s.transport});
    assert.equal(await runTurn({...s.options,provider:ordinary,qualification:false,deadline:Date.now()+5000,onEvent:async event=>{
      s.events.push(event);
      if(event.type==='request')await new Promise(resolve=>setTimeout(resolve,Math.max(1,certificate.expires_at_ms-Date.now()-70)));
    }}),2);
    assert.equal(locked,true);assert.equal(s.events.at(-1)!.error_class,'QUALIFICATION_EXPIRED');
    assert.equal(s.requests.length,0,'Expired authority must not dispatch even while the caller and plan deadlines remain valid');
    const attempt=s.store.attempts(s.events[0]!.turn_id)[0]!;
    assert.equal(ordinary.budgetAttempt(attempt.id).state,'unknown');
    assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
  }finally{spy.mockRestore();await locker.terminate();ordinary?.close();await s.close();}
});

test('ordinary worker requires both a valid certificate and an explicit plan for the unverified context boundary', async()=>{
  const s=await scenario([wire('done')]);let ordinary:StepFunProvider|undefined;
  try{
    const certificate=issueQualification(s.provider.profile,s.plan,syntheticCertificateEvidence(qualificationRuntime()),secret);
    const options={profile:s.provider.profile,plan:{...s.plan,plan_id:'ordinary',purpose:'qualified' as const,window_policy:'require_verified_bound' as const},
      stateDirectory:s.permits.directory,vault:s.vault,guard:s.store.secrets,mode:'worker' as const,certificate,testMode:true,testTransport:s.transport};
    await assert.rejects(StepFunProvider.open(options),{errorClass:'QUALIFICATION_CAPABILITY'});
    assert.equal(s.requests.length,0);
    ordinary=await StepFunProvider.open({...options,plan:{...options.plan,window_policy:'accept_unverified_window'}});
    assert.ok(Object.isFrozen(ordinary));
    assert.equal(await runTurn({...s.options,provider:ordinary,qualification:false}),0);assert.equal(s.requests.length,1);
  }finally{ordinary?.close();await s.close();}
});

test('live transport evidence must bind the actual endpoint and prepared body before releasing tools', async()=>{
  for(const field of ['endpoint_digest','sent_body_digest'] as const){
    const s=await scenario([wire('',true)],false,response=>({...response,transport_evidence:{...response.transport_evidence!,[field]:'f'.repeat(64)}}));
    try{
      assert.equal(await runTurn(s.options),4);assert.equal(s.events.at(-1)!.error_class,'TRANSPORT_BINDING');
      assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);assert.equal(s.requests.length,1);
    }finally{await s.close();}
  }
});
