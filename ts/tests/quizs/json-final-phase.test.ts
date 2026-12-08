import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertLivePlan,budgetLimitsForPlan} from '@themis/quizs-providers/live-plan';
import * as finalPolicy from '@themis/quizs-providers/final-response';
import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import {makeStepFunProfile,prepareStepFunRequest,validateStepFunPrepared} from '@themis/quizs-providers/stepfun';
import {canonicalJson,byteDigest,digest} from '@themis/quizs-base/encoding';
import {toolDefinitions} from '@themis/quizs-tools';
import type {ProviderInput} from '@themis/quizs-contracts/provider';
import type {QuizsEvent} from '@themis/quizs-contracts';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {StepFunProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import {runTurn} from '@themis/quizs-core/turn';
import type {TurnOptions} from '@themis/quizs-core/turn';
import {serveTls,testCa} from './helpers/tls-server.ts';
import {sampleLivePlan} from './helpers/live-plan.ts';

const policy='json_final_only_v1' as const;
const jsonPlan={...sampleLivePlan(),window_policy:'observe_qualification' as const,
  response_format:{type:'json_object' as const},final_response_policy:policy};

test('native final-only JSON accepts a qualification plan and an ordinary worker plan', ()=>{
  assert.doesNotThrow(()=>assertLivePlan(jsonPlan));
  assert.doesNotThrow(()=>assertLivePlan({...jsonPlan,purpose:'qualified',window_policy:'accept_unverified_window'}));
});

test('final-only policy requires its JSON contract and does not relax the legacy qualification restriction', ()=>{
  const {response_format:format,...withoutFormat}=jsonPlan;
  assert.throws(()=>assertLivePlan(withoutFormat),{errorClass:'LIVE_PLAN'});
  assert.throws(()=>assertLivePlan({...jsonPlan,final_response_policy:'last_request_without_tools'}),{errorClass:'LIVE_PLAN'});
  assert.doesNotThrow(()=>assertLivePlan({...sampleLivePlan(),response_format:{type:'json_object'}}));
});

test('JSON phase selection uses the local last slot, early draft and usable tool count', ()=>{
  assert.equal(typeof finalPolicy.isJsonFinalResponseRequest,'function');
  for(const [r,limit,pending,tools,want] of [
    [0,3,false,1,false],[1,3,false,1,false],[2,3,false,1,true],
    [1,3,true,1,true],[0,1,false,1,true],[0,3,false,0,true],
  ] as const)assert.equal(finalPolicy.isJsonFinalResponseRequest(r,limit,pending,tools),want);
});

test('JSON local limit preserves actual cumulative SQLite counters across a two plus one plan', ()=>{
  assert.equal(typeof finalPolicy.jsonFinalTurnLimit,'function');
  const directory=mkdtempSync(join(tmpdir(),'quizs-json-final-limit-')),plan={...jsonPlan,max_requests:3,max_attempts:3};
  const store=new SpendBudgetStore(directory,budgetLimitsForPlan(plan));
  try{
    assert.equal(finalPolicy.jsonFinalTurnLimit(plan,store.snapshot(),2),2);
    for(const id of ['first','second']){store.reserve(id,id,null,'a'.repeat(64));store.dispatch(id);store.complete(id,null);}
    const before=store.snapshot();assert.equal(before.requests,2);assert.equal(before.attempts,2);
    assert.equal(finalPolicy.jsonFinalTurnLimit(plan,before,2),1);
    assert.deepEqual(store.snapshot(),before);
    store.reserve('third','third',null,'b'.repeat(64));store.dispatch('third');store.complete('third',null);
    assert.throws(()=>finalPolicy.jsonFinalTurnLimit(plan,store.snapshot(),1),{errorClass:'BUDGET_EXHAUSTED'});
  }finally{store.close();assert.ok(directory.startsWith(join(tmpdir(),'quizs-json-final-limit-')));rmSync(directory,{recursive:true,force:true});}
});

const profile=makeStepFunProfile({accountPartition:jsonPlan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
const definitions=toolDefinitions(['read']);
const input:ProviderInput={model:jsonPlan.model,system:'Read before answering.',messages:[{role:'user',content:'Read probe.txt.'}],
  tools:definitions,thinking:'low',output_limit_bytes:65536,stable_prefix_digest:'a'.repeat(64)};
const finalInput:ProviderInput={...input,tools:[],messages:[...input.messages,finalPolicy.FINAL_RESPONSE_MESSAGE]};

test('native staged bytes omit JSON while tools are active and add it only with the final control', ()=>{
  const first=prepareStepFunRequest(input,profile,jsonPlan),last=prepareStepFunRequest(finalInput,profile,jsonPlan);
  const firstNative=JSON.parse(first.body),lastNative=JSON.parse(last.body);
  assert.equal(Object.hasOwn(firstNative,'response_format'),false);
  assert.equal(firstNative.tools.length,1);assert.equal(firstNative.tools[0].function.name,'read');
  assert.deepEqual(lastNative.response_format,{type:'json_object'});assert.equal(Object.hasOwn(lastNative,'tools'),false);
  assert.deepEqual(lastNative.messages.at(-1),finalPolicy.FINAL_RESPONSE_MESSAGE);
  for(const prepared of [first,last])assert.doesNotThrow(()=>validateStepFunPrepared(prepared,profile,jsonPlan));
});

test('core phase gate uses independent tools and rejects the wrong mode even after a valid native rehash', ()=>{
  assert.equal(typeof finalPolicy.assertJsonFinalResponsePayload,'function');
  const first=JSON.parse(prepareStepFunRequest(input,profile,jsonPlan).body),last=JSON.parse(prepareStepFunRequest(finalInput,profile,jsonPlan).body);
  assert.doesNotThrow(()=>finalPolicy.assertJsonFinalResponsePayload(first,false,definitions));
  assert.doesNotThrow(()=>finalPolicy.assertJsonFinalResponsePayload(last,true,definitions));
  const changedTool=structuredClone(first);changedTool.tools[0].function.description='Different tool contract';
  for(const bad of [changedTool,{...first,response_format:{type:'json_object'}},{...first,tools:[]},{...first,tool_choice:'auto'}]){
    assert.throws(()=>finalPolicy.assertJsonFinalResponsePayload(bad,false,definitions),{errorClass:'PREPARED_MISMATCH'});
  }
  for(const bad of [{...last,tools:first.tools},{...last,response_format:undefined},{...last,messages:input.messages},{...last,tool_choice:'auto'}]){
    assert.throws(()=>finalPolicy.assertJsonFinalResponsePayload(bad,true,definitions),{errorClass:'PREPARED_MISMATCH'});
  }
});

test('native staged validation rejects early JSON and incomplete final shape with recomputed digests', ()=>{
  const first=prepareStepFunRequest(input,profile,jsonPlan),last=prepareStepFunRequest(finalInput,profile,jsonPlan);
  for(const [prepared,alter] of [
    [first,(body:Record<string,unknown>)=>{body.response_format={type:'json_object'};}],
    [last,(body:Record<string,unknown>)=>{delete body.response_format;}],
    [last,(body:Record<string,unknown>)=>{body.tools=JSON.parse(first.body).tools;}],
    [last,(body:Record<string,unknown>)=>{body.messages=input.messages;}],
  ] as const){
    const native=JSON.parse(prepared.body);alter(native);const body=canonicalJson(native),hash=byteDigest(Buffer.from(body));
    const changed={...prepared,body,body_digest:hash,native_digest:digest('native-payload',native),count:{...prepared.count,input_digest:hash,value:Buffer.byteLength(body)}};
    assert.throws(()=>validateStepFunPrepared(changed,profile,jsonPlan),{errorClass:'PREPARED_MISMATCH'});
  }
});

const exactAnswer='{"probe":"read","value":"saved-nonce-71"}';
function responseWire(index:number,tool=false,text=exactAnswer){return 'data: '+JSON.stringify({id:'json-final-'+index,model:'step-5',
  choices:[{index:0,delta:tool?{role:'assistant',reasoning_content:'opaque-'+index,tool_calls:[{index:0,id:'read-'+index,type:'function',function:{name:'read',arguments:'{"path":"probe.txt"}'}}]}:
    {role:'assistant',content:text},finish_reason:tool?'tool_calls':'stop'}],usage:{prompt_tokens:20,completion_tokens:5,total_tokens:25}})+'\n\ndata: [DONE]\n\n';}
async function liveFixture(limit:number,responses:string[],planLimit=limit,toolCap=2){
  const directory=mkdtempSync(join(tmpdir(),'quizs-json-final-core-')),guard=new SecretGuard();
  const store=new SessionStore(join(directory,'sessions'),4194304,guard),state=join(directory,'state'),permits=new ProviderPermitStore(state);
  const secret='public-json-final-phase-local-tls-key',plan={...jsonPlan,max_requests:planLimit,max_attempts:planLimit,max_tool_calls:8};
  plan.account_partition=credentialPartition(plan.credential_ref,plan.endpoint,secret);
  const actualProfile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('Read only fixture');},deleteCredential:()=>false}));
  let reply=0;
  const server=await serveTls((_request,response)=>{response.setHeader('Content-Type','text/event-stream');response.end(responses[reply++]??responseWire(999,false,'Unexpected extra request'));});
  const transport=async(options:LiveTransportOptions)=>{const response=await postLiveSse({...options,plan:{...options.plan,endpoint:server.endpoint},testCa});
    return {...response,transport_evidence:{...response.transport_evidence!,endpoint_digest:digest('endpoint',options.plan.endpoint)}};};
  const provider=await StepFunProvider.open({plan,profile:actualProfile,stateDirectory:state,vault,guard,mode:'qualification',testMode:true,testTransport:transport});
  const events:QuizsEvent[]=[];
  const options:TurnOptions={store,permits,provider,sessionId:'json-test',prompt:'Read probe.txt and return only the requested JSON object.',
    system:'Use real tools before the final JSON answer.',tools:['read'],initialFiles:{'probe.txt':'saved-nonce-71\n'},cwd:directory,readonlyRoot:directory,
    model:plan.model,thinking:'low',deadline:Date.now()+20000,testMode:true,qualification:true,budgets:{max_requests:limit,max_tool_calls:toolCap,max_response_bytes:262144},
    onEvent:async event=>{events.push(event);}};
  return {store,permits,provider,plan,events,server,options,async run(overrides:Partial<TurnOptions>={}){
    const start=events.length,code=await runTurn({...options,deadline:Date.now()+20000,...overrides});return {code,events:events.slice(start)};
  },async close(){provider.close();permits.close();store.close();await server.close();assert.ok(directory.startsWith(join(tmpdir(),'quizs-json-final-core-')));rmSync(directory,{recursive:true,force:true});}};
}

test('native actual TLS reads then sends a final JSON request with effective tools removed from IR', async()=>{
  const s=await liveFixture(2,[responseWire(1,true),responseWire(2)],3,1);try{
    const result=await s.run();assert.equal(result.code,0);assert.equal(result.events.at(-1)!.final_text,exactAnswer);
    assert.equal(s.server.requests.length,2);assert.equal(result.events.filter(e=>e.type==='tool_call').length,1);
    const first=JSON.parse(s.server.requests[0]!.body),last=JSON.parse(s.server.requests[1]!.body);
    assert.equal(Object.hasOwn(first,'response_format'),false);assert.equal(first.tools[0].function.name,'read');
    assert.deepEqual(last.response_format,{type:'json_object'});assert.equal(Object.hasOwn(last,'tools'),false);
    assert.deepEqual(last.messages.at(-1),finalPolicy.FINAL_RESPONSE_MESSAGE);
    assert.ok(last.messages.some((m:{role:string;content?:string})=>m.role==='tool'&&m.content==='saved-nonce-71\n'));
    assert.ok(last.messages.some((m:{role:string;reasoning_content?:string})=>m.role==='assistant'&&m.reasoning_content==='opaque-1'));
    const snapshot=s.store.session('json-test').snapshot;
    assert.equal(snapshot.messages.some(m=>m.content===finalPolicy.FINAL_RESPONSE_MESSAGE.content),false);
    const request=result.events.filter(e=>e.type==='request')[1]!,attempt=s.store.attempts(request.turn_id!).find(a=>a.id===request.physical_attempt_id)!;
    const prepared=JSON.parse(s.store.getObject(attempt.prepared_ref));
    assert.equal(prepared.ir_digest,digest('semantic-ir',{model:s.plan.model,system:s.options.system,tools:[],
      messages:[...snapshot.messages.slice(0,-1),finalPolicy.FINAL_RESPONSE_MESSAGE],thinking:'low',output_limit_bytes:262144,
      stable_prefix_digest:digest('stable-prefix',{...snapshot.stable,tools:[]})}));
  }finally{await s.close();}
});

test('native early draft is preserved in history and followed by exactly one final request inside the cap', async()=>{
  const s=await liveFixture(4,[responseWire(1,false,'Early draft is not the final answer'),responseWire(2)]);try{
    const result=await s.run();assert.equal(result.code,0);assert.equal(s.server.requests.length,2);
    assert.equal(result.events.at(-1)!.final_text,exactAnswer);assert.equal(result.events.filter(e=>e.type==='tool_call').length,0);
    const last=JSON.parse(s.server.requests[1]!.body);assert.deepEqual(last.response_format,{type:'json_object'});
    assert.ok(last.messages.some((m:{role:string;content?:string})=>m.role==='assistant'&&m.content==='Early draft is not the final answer'));
    assert.equal(s.provider.budgetSnapshot().requests,2);
  }finally{await s.close();}
});

test('native one-slot and zero-tool-cap turns start in the JSON final phase', async()=>{
  for(const [limit,toolCap] of [[1,1],[3,0]]){
    const s=await liveFixture(limit!,[responseWire(1)],limit!,toolCap!);try{
      const result=await s.run();assert.equal(result.code,0);assert.equal(s.server.requests.length,1);
      const body=JSON.parse(s.server.requests[0]!.body);assert.equal(Object.hasOwn(body,'tools'),false);
      assert.deepEqual(body.response_format,{type:'json_object'});assert.deepEqual(body.messages.at(-1),finalPolicy.FINAL_RESPONSE_MESSAGE);
      assert.equal(result.events.filter(e=>e.type==='tool_call').length,0);
    }finally{await s.close();}
  }
});

test('native JSON read2 plus resumed final1 preserves global three-request authority and has no fourth send', async()=>{
  const s=await liveFixture(2,[responseWire(1,true),responseWire(2),responseWire(3)],3,1);try{
    assert.equal((await s.run()).code,0);const prior=structuredClone(s.store.session('json-test').snapshot.messages);
    let resumed:Awaited<ReturnType<typeof s.run>>|undefined;
    await assert.doesNotReject(async()=>{resumed=await s.run({resume:true,prompt:'Return the prior file value without tools.',budgets:{max_requests:1,max_tool_calls:1}});});
    assert.equal(resumed!.code,0);assert.equal(s.server.requests.length,3);assert.equal(resumed!.events.at(-1)!.final_text,exactAnswer);
    const body=JSON.parse(s.server.requests[2]!.body);assert.deepEqual(body.response_format,{type:'json_object'});assert.equal(Object.hasOwn(body,'tools'),false);
    assert.deepEqual(body.messages.slice(1,1+prior.length),prior.map(m=>m.role==='assistant'?m.continuation!.message:m.role==='tool'?{role:'tool',content:m.content,tool_call_id:m.call_id}:{role:'user',content:m.content}));
    assert.equal(s.provider.budgetSnapshot().requests,3);assert.equal(s.provider.budgetSnapshot().attempts,3);
    await assert.rejects(s.run({resume:true,prompt:'No remaining budget.',budgets:{max_requests:1,max_tool_calls:0}}),{errorClass:'BUDGET_EXHAUSTED'});
    assert.equal(s.server.requests.length,3);
  }finally{await s.close();}
});

test('core rejects a valid text payload substituted for its final phase', async()=>{
  const s=await liveFixture(2,[responseWire(1,true),responseWire(2)]),original=StepFunProvider.prototype.prepare;
  let substitutions=0;
  StepFunProvider.prototype.prepare=function(this:StepFunProvider,requestInput:ProviderInput){
    const prepared=original.call(this,requestInput);
    if(this!==s.provider||requestInput.tools.length!==0||!requestInput.messages.some(m=>m.role==='tool'))return prepared;
    const native=JSON.parse(prepared.body);
    native.messages.pop();delete native.response_format;
    native.tools=JSON.parse(original.call(this,{...requestInput,tools:definitions,messages:requestInput.messages.slice(0,-1)}).body).tools;
    const body=canonicalJson(native),hash=byteDigest(Buffer.from(body));
    const changed={...prepared,body,body_digest:hash,native_digest:digest('native-payload',native),
      count:{...prepared.count,input_digest:hash,value:Buffer.byteLength(body)}};
    validateStepFunPrepared(changed,this.profile,this.plan);substitutions++;
    return changed;
  };
  try{
    const result=await s.run();assert.equal(substitutions,1);assert.notEqual(result.code,0);
    assert.equal(result.events.at(-1)!.error_class,'PREPARED_MISMATCH');
    assert.equal(s.server.requests.length,1);assert.equal(s.provider.budgetSnapshot().requests,1);
    assert.equal(result.events.filter(e=>e.type==='request').length,1);
    assert.equal(result.events.filter(e=>e.type==='tool_call').length,1);
  }finally{StepFunProvider.prototype.prepare=original;await s.close();}
});

test('initial byte preflight uses the actual final phase before admitting a one-slot turn', async()=>{
  const s=await liveFixture(1,[responseWire(1)]),tools=['read','write','ls'];
  try{
    const ordinaryInput:ProviderInput={...input,system:s.options.system,messages:[{role:'user',content:s.options.prompt}],
      tools:toolDefinitions(tools),output_limit_bytes:262144};
    const ordinary=s.provider.prepare(ordinaryInput),final=s.provider.prepare({...ordinaryInput,tools:[],
      messages:[...ordinaryInput.messages,finalPolicy.FINAL_RESPONSE_MESSAGE]});
    assert.ok(ordinary.count.value>final.count.value,'Fixture has a budget that fits only the actual final request');
    const result=await s.run({tools,budgets:{max_requests:1,max_tool_calls:1,max_response_bytes:262144,max_input_bytes:final.count.value}});
    assert.equal(result.code,0);assert.equal(s.server.requests.length,1);
    assert.equal(Buffer.byteLength(s.server.requests[0]!.body),final.count.value);
    assert.equal(s.provider.budgetSnapshot().requests,1);
  }finally{await s.close();}
});

test('native illegal final tools fail before an additional tool action', async()=>{
  const s=await liveFixture(2,[responseWire(1,true),responseWire(2,true)],2,2);try{
    const result=await s.run();assert.notEqual(result.code,0);assert.equal(result.events.at(-1)!.error_class,'PROVIDER_FORMAT');
    assert.equal(result.events.at(-1)!.final_text,'');assert.equal(s.server.requests.length,2);
    assert.equal(result.events.filter(e=>e.type==='tool_call').length,1);
    for(const e of result.events.filter(e=>e.type==='request'))assert.equal(s.provider.budgetAttempt(e.physical_attempt_id as string).state,'complete_unknown_cost');
  }finally{await s.close();}
});

test('native truncated text response retains unknown remote occupancy and sends no JSON fallback', async()=>{
  const incomplete='data: {"id":"partial","model":"step-5","choices":[{"index":0,"delta":{"role":"assistant","content":"unfinished"},"finish_reason":null}]}\n\n';
  const s=await liveFixture(3,[incomplete]);try{
    const result=await s.run();assert.notEqual(result.code,0);assert.equal(s.server.requests.length,1);
    const event=result.events.find(e=>e.type==='request')!;assert.equal(s.provider.budgetAttempt(event.physical_attempt_id as string).state,'unknown');
    const scope=digest('provider-permit-scope',{provider:s.provider.profile.id,scope:s.provider.profile.concurrency_scope});
    assert.equal(s.permits.inspect(scope).counts.unknown_remote,1);assert.equal(result.events.filter(e=>e.type==='tool_call').length,0);
  }finally{await s.close();}
});
