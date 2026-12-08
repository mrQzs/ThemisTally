import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {providerPermitScope} from '@themis/quizs-base/permit-scope';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {runTurn} from '@themis/quizs-core/turn';
import type {QuizsEvent} from '@themis/quizs-contracts';
import {QuizsError,SCHEMA_VERSION} from '@themis/quizs-contracts';
import {assertQuizsEvent} from '@themis/quizs-contracts/events-schema';
import {ProviderFailure} from '@themis/quizs-contracts/provider';
import type {ProviderAdapter} from '@themis/quizs-contracts/provider';
import {digest} from '@themis/quizs-base/encoding';
import {FAKE_PROFILE} from '@themis/quizs-providers/fake';
import {preparePrototypeRequest} from '@themis/quizs-providers/prepared';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import {MINIMAX_ENDPOINT,makeMiniMaxProfile} from '@themis/quizs-providers/minimax';
import {LiveProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import type {LivePlan} from '@themis/quizs-providers/live-plan';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {serveTls,testCa} from './helpers/tls-server.ts';
import {sseHeaders} from './helpers/http-server.ts';

// TT M19: a thrown gateway failure (HTTP 502 or 503) or a connection failure before anything went out is resent like an overload,
// under the same logical request; every other provider failure still ends the turn. The fixture server stands in for the approved
// endpoint, so the real HTTPS transport, StepFun or MiniMax error policy, spend ledger and permit store run.
const NL=String.fromCharCode(10);
const secret='synthetic-upstream-resend-key-0000';
const ANSWER='data: '+JSON.stringify({id:'r2',model:'step-5',choices:[{index:0,delta:{role:'assistant',content:'done'},finish_reason:'stop'}],
  usage:{prompt_tokens:100,completion_tokens:10,total_tokens:110,prompt_tokens_details:{cached_tokens:64}}})+NL+NL+'data: [DONE]'+NL+NL;
const STREAM_ERROR='data: '+JSON.stringify({error:{message:'synthetic stream failure',type:'server_error'}})+NL+NL;
const GATEWAY='<html><head><title>502 Bad Gateway</title></head><body>synthetic gateway</body></html>';
const OVERLOADED='{"type":"error","error":{"type":"overloaded_error","message":"synthetic"}}';
const FAST={waitsMs:[20,40,80],minRequestMs:1000};
const ENVELOPE=['schema_version','event_id','session_id','turn_id','seq','type','at'];
const payload=(event:QuizsEvent)=>Object.fromEntries(Object.entries(event).filter(([key])=>!ENVELOPE.includes(key)));

type Reply={status:number;body:string}|'drop';
interface Setup {
  route?:'stepfun'|'minimax';capacity?:1|4;retry?:{waitsMs:readonly number[];minRequestMs:number};budgets?:{max_requests:number};
  limits?:{max_requests:number;max_attempts:number};warmup?:boolean;
  /** Transport calls that fail without reaching the server: before dispatch, or after it without an HTTP status. */
  fail?:(call:number)=>'unsent'|'no_status'|null;
  /** unknown_remote permits another worker left in the provider scope before the turn. */
  stray?:number;
}
async function liveTurn(handler:(index:number)=>Reply,setup:Setup={}){
  const directory=mkdtempSync(join(tmpdir(),'quizs-upstream-resend-')),guard=new SecretGuard(),events:QuizsEvent[]=[],bodies:string[]=[];
  const server=await serveTls((request,res)=>{
    bodies.push(request.body);const reply=handler(bodies.length);
    if(reply==='drop'){res.destroy();return;}
    if(reply.status===200)sseHeaders(res);else res.writeHead(reply.status,{'Content-Type':'application/json'});
    res.end(reply.body);
  });
  const minimax=setup.route==='minimax';
  const base=minimax?{...sampleLivePlan(MINIMAX_ENDPOINT),model:'MiniMax-M3.1-Flash' as const,credential_ref:'quizs:provider:minimax-test'}:sampleLivePlan();
  const plan:LivePlan={...base,window_policy:'observe_qualification',...setup.limits};
  plan.account_partition=credentialPartition(plan.credential_ref,plan.endpoint,secret);
  // Capacity 4 is the approved opt-in ThemisTally's posts run with; the default is 1.
  const capacity=setup.capacity===1?{}:{capacity:4 as const};
  const profile=minimax?makeMiniMaxProfile({verifiedAt:'2026-11-13T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z',...capacity}):
    makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z',...capacity});
  const state=join(directory,'provider-state'),store=new SessionStore(directory,4194304,guard),permits=new ProviderPermitStore(state);
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('read only');},deleteCredential:()=>false}));
  let calls=0;
  const transport=async(options:LiveTransportOptions)=>{
    calls++;
    const failure=setup.fail?.(calls)??null;
    if(failure==='unsent')throw new QuizsError('UPSTREAM_CONNECTION','HTTPS connection failed',4);
    if(failure==='no_status'){options.onDispatch();throw new QuizsError('UPSTREAM','Synthetic upstream failure without a status',4);}
    const result=await postLiveSse({...options,plan:{...options.plan,endpoint:server.endpoint},testCa});
    return {...result,transport_evidence:{...result.transport_evidence!,endpoint_digest:digest('endpoint',options.plan.endpoint)}};
  };
  const provider=await LiveProvider.open({plan,profile,stateDirectory:state,vault,guard,mode:'qualification',testMode:true,testTransport:transport});
  const turn=(sessionId:string,sink:QuizsEvent[],budgets?:{max_requests:number})=>runTurn({store,permits,provider,sessionId,prompt:'synthetic task',
    system:'synthetic role',initialFiles:{a:'original'},tools:['read','write'],cwd:join(directory,'stage'),readonlyRoot:join(directory,'readonly'),
    model:profile.model,thinking:'high',deadline:Date.now()+10000,testMode:true,qualification:true,...(setup.retry?{overloadRetry:setup.retry}:{}),
    ...(budgets?{budgets}:{}),onEvent:async event=>{sink.push(event);}});
  try{
    if(setup.stray){
      const other=new ProviderPermitStore(state);
      try{
        for(let index=0;index<setup.stray;index++){
          const permit=await other.acquire({scope:providerPermitScope(profile),capacity:profile.concurrency_limit,attemptId:`stray-${index}`,
            signal:new AbortController().signal});
          permit.dispatch();permit.finish('unknown_remote');
        }
      }finally{other.close();}
    }
    // An earlier turn on the same plan spends one of the plan's attempts.
    if(setup.warmup)assert.equal(await turn('warmup',[]),0);
    const exit=await turn('resend',events,setup.budgets);
    const result=events.at(-1)!,requests=events.filter(event=>event.type==='request');
    const scope=(events[0]!.provider_concurrency as {scope:string}).scope;
    assert.equal(scope,providerPermitScope(profile));
    return {exit,result,events,bodies,calls,requests,retries:events.filter(event=>event.type==='retry'),session:store.session('resend'),
      attempts:store.attempts(result.turn_id as string).map(row=>row.state),
      ledger:requests.map(event=>provider.budgetAttempt(event.physical_attempt_id as string).state),
      permits:permits.inspect(scope),budget:provider.budgetSnapshot()};
  }finally{provider.close();permits.close();store.close();await server.close();
    assert.ok(directory.startsWith(join(tmpdir(),'quizs-upstream-resend-')));rmSync(directory,{recursive:true,force:true});}
}

test('TT M19: a StepFun 502 or 503 is resent after the wait under the same logical request, and the turn completes', async()=>{
  for(const status of [502,503]){
    const s=await liveTurn(index=>index===1?{status,body:GATEWAY}:{status:200,body:ANSWER},{retry:FAST});
    const label=String(status);
    assert.equal(s.exit,0,label);assert.equal(s.result.final_text,'done',label);
    assert.equal(s.bodies.length,2,label);assert.equal(s.bodies[1],s.bodies[0],label);
    assert.equal(s.requests.length,2,label);assert.equal(s.requests[1]!.logical_request_id,s.requests[0]!.logical_request_id,label);
    assert.notEqual(s.requests[1]!.physical_attempt_id,s.requests[0]!.physical_attempt_id,label);
    assert.deepEqual(s.retries.map(payload),[{logical_request_id:s.requests[0]!.logical_request_id,previous_attempt_id:s.requests[0]!.physical_attempt_id,
      next_attempt_no:2,reason:'upstream_unavailable',http_status:status,wait_ms:20}],label);
    // The failed attempt's own evidence is published before the retry, as the terminal path would publish it.
    const failed=s.events.findIndex(event=>event.type==='transport'&&event.physical_attempt_id===s.requests[0]!.physical_attempt_id);
    assert.ok(failed>=0&&failed<s.events.indexOf(s.retries[0]!),label);
    assert.equal(s.events[failed]!.http_status,status,label);assert.equal(s.events[failed]!.protocol_completed,false,label);
    // Its outcome stays unknown everywhere: session attempt, spend ledger and the permit the resend could not reuse.
    assert.deepEqual(s.attempts,['UNKNOWN','complete'],label);assert.deepEqual(s.ledger,['unknown','complete_unknown_cost'],label);
    assert.deepEqual([s.budget.requests,s.budget.attempts],[1,2],label);
    assert.equal(s.permits.counts.unknown_remote,1,label);assert.equal(s.permits.occupied,1,label);
    assert.equal(s.result.physical_attempts,2,label);assert.equal(s.session.state,'READY',label);
  }
});

test('TT M19: a connection failure before anything went out is resent, even on a provider scope of capacity 1', async()=>{
  const s=await liveTurn(()=>({status:200,body:ANSWER}),{retry:FAST,capacity:1,fail:call=>call===1?'unsent':null});
  assert.equal(s.exit,0);assert.equal(s.result.final_text,'done');assert.equal(s.calls,2);assert.equal(s.bodies.length,1);
  assert.equal(s.requests.length,2);assert.equal(s.requests[1]!.logical_request_id,s.requests[0]!.logical_request_id);
  assert.deepEqual(s.retries.map(payload),[{logical_request_id:s.requests[0]!.logical_request_id,previous_attempt_id:s.requests[0]!.physical_attempt_id,
    next_attempt_no:2,reason:'upstream_unavailable',attempt_outcome:'not_sent',wait_ms:20}]);
  // Nothing went out, so the first attempt has no transport evidence and released its permit.
  assert.deepEqual(s.events.filter(event=>event.type==='transport').map(event=>event.physical_attempt_id),[s.requests[1]!.physical_attempt_id]);
  assert.deepEqual(s.attempts,['not_sent','complete']);assert.deepEqual(s.ledger,['not_sent','complete_unknown_cost']);
  assert.deepEqual([s.budget.requests,s.budget.attempts],[1,2]);assert.equal(s.permits.counts.unknown_remote,0);assert.equal(s.permits.occupied,0);
});

// One wait, so the waits run out while the provider slot rule (TT M19b) would still let a second 502 resend.
test('TT M19: a 502 is resent until the waits are used up, then the turn ends with exit 4 and the 502', async()=>{
  const s=await liveTurn(()=>({status:502,body:GATEWAY}),{retry:{waitsMs:[20],minRequestMs:1000},limits:{max_requests:8,max_attempts:8},budgets:{max_requests:8}});
  assert.equal(s.exit,4);assert.equal(s.result.error_class,'UPSTREAM');assert.equal(s.result.stop_reason,'UPSTREAM_ERROR');assert.equal(s.result.http_status,502);
  assert.equal(s.bodies.length,2);assert.equal(new Set(s.requests.map(event=>event.logical_request_id)).size,1);
  assert.deepEqual(s.retries.map(event=>[event.next_attempt_no,event.reason,event.http_status,event.wait_ms]),[[2,'upstream_unavailable',502,20]]);
  assert.deepEqual(s.attempts,['UNKNOWN','UNKNOWN']);assert.equal(s.permits.counts.unknown_remote,2);
  assert.deepEqual([s.budget.requests,s.budget.attempts],[1,2]);assert.equal(s.session.state,'BLOCKED');
});

// Two overloads first, so the shared count runs out on the second 502 while the provider slot rule would still let it resend.
test('TT M19: a 529 overload and the 502s after it share one resend count, so three waits in all', async()=>{
  const s=await liveTurn(index=>index<=2?{status:529,body:OVERLOADED}:{status:502,body:GATEWAY},
    {route:'minimax',retry:FAST,limits:{max_requests:8,max_attempts:8},budgets:{max_requests:8}});
  assert.equal(s.exit,4);assert.equal(s.result.error_class,'UPSTREAM');assert.equal(s.result.http_status,502);assert.equal(s.bodies.length,4);
  assert.deepEqual(s.retries.map(event=>[event.next_attempt_no,event.reason,event.http_status??null,event.wait_ms]),
    [[2,'overloaded_error',null,20],[3,'overloaded_error',null,40],[4,'upstream_unavailable',502,80]]);
  // The overloads' permits completed; each 502 keeps its own.
  assert.equal(s.permits.counts.unknown_remote,2);assert.deepEqual([s.budget.requests,s.budget.attempts],[1,4]);
});

// Each turn below would get a 5 s wait from the policy alone; ending sooner shows it never waited.
test('TT M19: a 502 with no request slot, no plan attempt or no time left ends the turn at once, with no wait and no retry event', async()=>{
  const cases:[string,Setup,number,[number,number]][]=[
    ['no request slot',{retry:{waitsMs:[5000],minRequestMs:1000},budgets:{max_requests:1}},1,[1,1]],
    ['no plan attempt',{retry:{waitsMs:[5000],minRequestMs:1000},limits:{max_requests:2,max_attempts:2},warmup:true},2,[2,2]],
    ['no time',{retry:{waitsMs:[5000],minRequestMs:9000}},1,[1,1]],
  ];
  for(const [label,setup,bodies,budget] of cases){
    const s=await liveTurn(index=>setup.warmup&&index===1?{status:200,body:ANSWER}:{status:502,body:GATEWAY},setup);
    assert.equal(s.exit,4,label);assert.equal(s.result.error_class,'UPSTREAM',label);assert.equal(s.result.http_status,502,label);
    assert.equal(s.bodies.length,bodies,label);assert.equal(s.retries.length,0,label);
    assert.ok((s.result.elapsed_ms as number)<5000,`${label}: elapsed ${String(s.result.elapsed_ms)} ms`);
    assert.deepEqual([s.budget.requests,s.budget.attempts],budget,label);
    assert.deepEqual(s.attempts,['UNKNOWN'],label);assert.equal(s.permits.counts.unknown_remote,1,label);assert.equal(s.session.state,'BLOCKED',label);
  }
});

test('TT M19: on a provider scope of capacity 1 a 502 ends the turn at once, since its own unknown_remote permit leaves no slot', async()=>{
  const s=await liveTurn(()=>({status:502,body:GATEWAY}),{retry:{waitsMs:[5000],minRequestMs:1000},capacity:1});
  assert.equal(s.exit,4);assert.equal(s.result.error_class,'UPSTREAM');assert.equal(s.result.http_status,502);
  assert.equal(s.bodies.length,1);assert.equal(s.retries.length,0);
  assert.ok((s.result.elapsed_ms as number)<5000,`elapsed ${String(s.result.elapsed_ms)} ms`);
  assert.equal(s.permits.capacity,1);assert.equal(s.permits.counts.unknown_remote,1);
});

// TT M19b: after an unknown outcome the resend must leave one more slot free than it takes, so a burst of 502s cannot turn every
// slot of the scope into unknown_remote. Each case has waits, time and request slots to spare; only that rule stops the resend,
// and the next request would have succeeded.
test('TT M19b: at capacity 4 a third 502 in a row ends the turn: two resends, three unknown_remote permits and one slot left free', async()=>{
  const s=await liveTurn(index=>index<=3?{status:502,body:GATEWAY}:{status:200,body:ANSWER},{retry:FAST});
  assert.equal(s.exit,4);assert.equal(s.result.error_class,'UPSTREAM');assert.equal(s.result.http_status,502);assert.equal(s.bodies.length,3);
  assert.deepEqual(s.retries.map(event=>[event.next_attempt_no,event.http_status,event.wait_ms]),[[2,502,20],[3,502,40]]);
  assert.equal(s.permits.capacity,4);assert.equal(s.permits.counts.unknown_remote,3);assert.equal(s.permits.capacity-s.permits.occupied,1);
  assert.deepEqual([s.budget.requests,s.budget.attempts],[1,3]);
});
test('TT M19b: with one unknown_remote permit already in a capacity-4 scope the first 502 is resent and the second ends the turn', async()=>{
  const s=await liveTurn(index=>index<=2?{status:502,body:GATEWAY}:{status:200,body:ANSWER},{retry:FAST,stray:1});
  assert.equal(s.exit,4);assert.equal(s.result.error_class,'UPSTREAM');assert.equal(s.result.http_status,502);assert.equal(s.bodies.length,2);
  assert.deepEqual(s.retries.map(event=>[event.next_attempt_no,event.http_status,event.wait_ms]),[[2,502,20]]);
  assert.equal(s.permits.counts.unknown_remote,3);assert.equal(s.permits.capacity-s.permits.occupied,1);
});
test('TT M19b: a connection failure that sent nothing keeps no slot back and resends into the last free slot beside three unknown_remote permits', async()=>{
  const s=await liveTurn(()=>({status:200,body:ANSWER}),{retry:FAST,stray:3,fail:call=>call===1?'unsent':null});
  assert.equal(s.exit,0);assert.equal(s.result.final_text,'done');assert.equal(s.calls,2);assert.equal(s.bodies.length,1);
  assert.deepEqual(s.retries.map(event=>[event.next_attempt_no,event.attempt_outcome,event.wait_ms]),[[2,'not_sent',20]]);
  assert.equal(s.permits.capacity,4);assert.equal(s.permits.counts.unknown_remote,3);assert.equal(s.permits.occupied,3);
});

test('TT M19: other provider failures end the turn as before and are never resent', async()=>{
  const cases:[string,(index:number)=>Reply,Setup['fail'],string,number|undefined,number][]=[
    ['500',()=>({status:500,body:GATEWAY}),undefined,'UPSTREAM',500,1],
    ['504',()=>({status:504,body:GATEWAY}),undefined,'TIMEOUT',504,1],
    ['upstream without a status',()=>({status:200,body:ANSWER}),()=>'no_status','UPSTREAM',undefined,0],
    ['connection lost after dispatch',()=>'drop',undefined,'UPSTREAM_CONNECTION',undefined,1],
    ['stream error',()=>({status:200,body:STREAM_ERROR}),undefined,'UPSTREAM',undefined,1],
  ];
  for(const [label,handler,fail,errorClass,httpStatus,bodies] of cases){
    const s=await liveTurn(handler,{retry:FAST,...(fail?{fail}:{})});
    assert.equal(s.exit,4,label);assert.equal(s.result.error_class,errorClass,label);assert.equal(s.result.http_status,httpStatus,label);
    assert.equal(s.calls,1,label);assert.equal(s.bodies.length,bodies,label);assert.equal(s.retries.length,0,label);
    assert.deepEqual(s.attempts,['UNKNOWN'],label);assert.equal(s.permits.counts.unknown_remote,1,label);assert.equal(s.session.state,'BLOCKED',label);
    if(label==='stream error')assert.equal((s.result.error_details as Record<string,unknown>).decoder_reason,'STREAM_ERROR');
  }
});

// The outcome a failure claims is checked before a resend trusts it, as the terminal path checks it.
test('TT M19: a 502 whose claimed outcome contradicts its evidence is not resent and still ends as a format failure', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-upstream-resend-')),guard=new SecretGuard();
  const store=new SessionStore(directory,4194304,guard),permits=new ProviderPermitStore(join(directory,'permits'));
  let calls=0;
  const provider:ProviderAdapter={profile:FAKE_PROFILE,provenance:{source:'test'},prepare:input=>preparePrototypeRequest(input,FAKE_PROFILE),
    complete:async()=>{calls++;throw new ProviderFailure('UPSTREAM','Synthetic gateway failure',4,'not_sent',{http_status:502},{transport:'http_sse',
      endpoint_digest:'a'.repeat(64),sent_body_digest:'b'.repeat(64),response_body_digest:'c'.repeat(64),response_bytes:64,http_status:502,protocol_completed:false});}};
  try{
    const exit=await runTurn({store,permits,provider,sessionId:'s',system:'role',prompt:'task',tools:[],model:'fake-v1',thinking:'off',cwd:directory,
      readonlyRoot:join(directory,'base'),testMode:true,deadline:Date.now()+10000,overloadRetry:FAST});
    const events=store.events('s'),result=events.at(-1)!;
    assert.equal(exit,4);assert.equal(result.error_class,'PROVIDER_FORMAT');assert.deepEqual(result.error_details,{format_reason:'FAILURE_OUTCOME'});
    assert.equal(calls,1);assert.equal(events.filter(event=>event.type==='retry').length,0);
  }finally{permits.close();store.close();assert.ok(directory.startsWith(join(tmpdir(),'quizs-upstream-resend-')));rmSync(directory,{recursive:true,force:true});}
});

test('TT M19: the retry event takes upstream_unavailable only with a 502 or 503 status or a not_sent outcome', ()=>{
  const base={schema_version:SCHEMA_VERSION,event_id:randomUUID(),session_id:'s',turn_id:'t',seq:1,type:'retry',at:new Date().toISOString(),
    logical_request_id:'l',previous_attempt_id:'p',next_attempt_no:2,wait_ms:10000};
  for(const valid of [{reason:'overloaded_error'},{reason:'upstream_unavailable',http_status:502},{reason:'upstream_unavailable',http_status:503},
    {reason:'upstream_unavailable',attempt_outcome:'not_sent'}])assertQuizsEvent({...base,...valid});
  for(const invalid of [{reason:'upstream_unavailable'},{reason:'upstream_unavailable',http_status:500},{reason:'upstream_unavailable',attempt_outcome:'unknown'},
    {reason:'upstream_unavailable',http_status:502,attempt_outcome:'not_sent'},{reason:'overloaded_error',http_status:502},{reason:'gateway_error',http_status:502}]){
    assert.throws(()=>assertQuizsEvent({...base,...invalid}),{errorClass:'EVENT_SCHEMA'},JSON.stringify(invalid));
  }
});
