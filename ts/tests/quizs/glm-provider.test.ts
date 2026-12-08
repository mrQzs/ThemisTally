import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {runTurn} from '@themis/quizs-core/turn';
import type {QuizsEvent} from '@themis/quizs-contracts';
import {QuizsError} from '@themis/quizs-contracts';
import {assertProviderProfile} from '@themis/quizs-contracts/profile-schema';
import {assertProviderResponse} from '@themis/quizs-contracts/response-schema';
import type {ProviderInput} from '@themis/quizs-contracts/provider';
import {byteDigest,canonicalJson,digest} from '@themis/quizs-base/encoding';
import {GLM_CONCURRENCY_SCOPE,GLM_ENDPOINT,GLM_ROUTE,makeGlmProfile} from '@themis/quizs-providers/glm';
import {MINIMAX_ROUTE,makeMiniMaxProfile} from '@themis/quizs-providers/minimax';
import {prepareChatRequest,stepFunBinding,validateChatPrepared} from '@themis/quizs-providers/stepfun';
import {StepFunDecoder} from '@themis/quizs-providers/stepfun-protocol';
import {LiveProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import {liveRoute} from '@themis/quizs-providers/live-route';
import {listProviders} from '@themis/quizs-providers/registry';
import {assertLivePlan} from '@themis/quizs-providers/live-plan';
import type {LivePlan} from '@themis/quizs-providers/live-plan';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {serveTls,testCa} from './helpers/tls-server.ts';
import {sseHeaders} from './helpers/http-server.ts';

const NL=String.fromCharCode(10);
const secret='synthetic-glm-fixture-key-0000';
const profile=()=>makeGlmProfile({verifiedAt:'2026-11-16T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
function plan():LivePlan {
  const value={...sampleLivePlan(GLM_ENDPOINT),model:'glm-5.4',credential_ref:'quizs:provider:glm-test',window_policy:'observe_qualification' as const};
  value.account_partition=credentialPartition(value.credential_ref,value.endpoint,secret);return value;
}
const input=(thinking:ProviderInput['thinking']='high'):ProviderInput=>({model:'glm-5.4',system:'Synthetic fixture.',messages:[{role:'user',content:'你好'}],
  tools:[{name:'read',description:'Read a simulated file.',effect:'read',schema:{type:'object',properties:{path:{type:'string'}},required:['path'],additionalProperties:false}}],
  thinking,output_limit_bytes:65536,stable_prefix_digest:'b'.repeat(64)});
// Shapes follow the stream recorded on 2026-11-16: thinking arrives on reasoning_content, and usage (with the cached prompt subset
// and the reasoning tokens) rides on the chunk that finishes the choice; there is no dedicated usage chunk.
const id='20261116131030a8e4d0c52f6b7e4a19';
const chunk=(delta:Record<string,unknown>,finish:string|null=null,usage:Record<string,unknown>|null=null)=>'data: '+JSON.stringify({id,created:1794805830,
  model:'glm-5.4',object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason:finish}],...(usage?{usage}:{})})+NL+NL;
const done='data: [DONE]'+NL+NL;
const usage=(prompt:number,cached:number,completion:number,reasoning=0)=>({prompt_tokens:prompt,completion_tokens:completion,total_tokens:prompt+completion,
  prompt_tokens_details:{cached_tokens:cached},completion_tokens_details:{reasoning_tokens:reasoning}});
const decoder=()=>new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:65536,outputLimitTokens:1024,dialect:'glm'});
function decode(wire:string){const parsed=decoder();parsed.feed(Buffer.from(wire));return parsed.finish();}
function rejectsWith(wire:string,errorClass:string,reason:string):void {
  assert.throws(()=>decode(wire),(error:unknown)=>{
    assert.ok(error instanceof QuizsError);assert.equal(error.errorClass,errorClass);assert.equal(error.exitCode,4);
    assert.equal(error.details.decoder_reason,reason);return true;
  });
}
const minimaxBinding=()=>{
  const mmPlan={...sampleLivePlan('https://api.minimax.cn/v1/chat/completions'),model:'MiniMax-M3.1-Flash'};
  return stepFunBinding(makeMiniMaxProfile({verifiedAt:'2026-11-13T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'}),mmPlan);
};

test('GLM profile admits only glm-5.4 at high thinking on the coding plan endpoint', ()=>{
  const value=profile();assertProviderProfile(value);
  assert.equal(value.endpoint,'https://open.bigmodel.cn/api/coding/paas/v4/chat/completions');assert.deepEqual(value.thinking,['high']);
  assert.equal(value.protocol,'glm.chat.v1');assert.equal(value.billing,'glm_coding_plan');assert.equal(value.concurrency_limit,1);assert.equal(value.context_limit_tokens,null);
  for(const changed of [{model:'glm-5.2'},{endpoint:'https://open.bigmodel.cn/api/paas/v4/chat/completions'},{thinking:['high','max']},{thinking:['low']},
    {protocol:'minimax.chat.v1'},{concurrency_limit:2},{billing:'minimax_m_plan'},{context_limit_tokens:200000}]){
    assert.throws(()=>assertProviderProfile({...value,...changed}),{errorClass:'PROFILE_SCHEMA'});
  }
  const approved=makeGlmProfile({verifiedAt:'2026-11-16T00:00:00.000Z',validUntil:'2026-11-17T00:00:00.000Z',capacity:4});
  assertProviderProfile(approved);assert.equal(approved.concurrency_limit,4);
  assert.throws(()=>makeGlmProfile({verifiedAt:'2026-11-16T00:00:00.000Z',validUntil:'2026-11-17T00:00:00.000Z',capacity:2 as 4}),{errorClass:'PROFILE_SCHEMA'});
  assert.throws(()=>assertLivePlan({...plan(),model:'glm-5.2'}),{errorClass:'LIVE_PLAN'});
  assert.equal(liveRoute(value,plan()),GLM_ROUTE);
  const listed=listProviders().find(row=>row.provider==='glm');
  assert.deepEqual([listed?.id,listed?.model,listed?.credential_import],['glm-coding-plan','glm-5.4','import-glm-env']);
});

test('GLM native request enables thinking with the mapped effort and passes its own frozen-contract check', ()=>{
  const prepared=prepareChatRequest(GLM_ROUTE,input(),profile(),plan()),body=JSON.parse(prepared.body);
  assert.equal(body.reasoning_effort,'high');assert.deepEqual(body.thinking,{type:'enabled'});assert.equal(body.reasoning_split,undefined);
  assert.equal(body.model,'glm-5.4');assert.equal(body.stream,true);assert.deepEqual(body.stream_options,{include_usage:true});assert.equal(body.max_tokens,1024);
  validateChatPrepared(GLM_ROUTE,prepared,profile(),plan());
  for(const level of ['off','low','medium','xhigh','max'] as const)assert.throws(()=>prepareChatRequest(GLM_ROUTE,input(level),profile(),plan()),{errorClass:'USAGE'});
  // Rehashed bodies pass the byte bindings, so only the route's reasoning contract can reject them.
  const {thinking:_,...unthinking}=body;
  for(const native of [unthinking,{...body,thinking:{type:'disabled'}},{...body,reasoning_split:true}]){
    const text=canonicalJson(native),hash=byteDigest(Buffer.from(text));
    const changed={...prepared,body:text,body_digest:hash,native_digest:digest('native-payload',native),count:{...prepared.count,value:Buffer.byteLength(text),input_digest:hash}};
    assert.throws(()=>validateChatPrepared(GLM_ROUTE,changed,profile(),plan()),{errorClass:'PREPARED_MISMATCH'});
  }
  // The MiniMax route never accepts the GLM profile.
  assert.throws(()=>prepareChatRequest(MINIMAX_ROUTE,input(),profile(),plan()),{errorClass:'ROUTE_BINDING'});
});

test('GLM replays its own reasoning_content with tool history and rejects state bound to another route', ()=>{
  const p=profile(),native={role:'assistant',content:'',reasoning_content:'需要先读文件',tool_calls:[{id:'call_0',type:'function',function:{name:'read',arguments:'{"path":"a.txt"}'}}]};
  const continued=(binding:string):ProviderInput=>({...input(),messages:[...input().messages,
    {role:'assistant',content:'',tool_calls:[{id:'call_0',name:'read',arguments:'{"path":"a.txt"}'}],continuation:{binding_digest:binding,protocol:'glm.chat.v1',message:native}},
    {role:'tool',content:'file data',call_id:'call_0'}]});
  const body=JSON.parse(prepareChatRequest(GLM_ROUTE,continued(stepFunBinding(p,plan())),p,plan()).body);
  assert.equal(canonicalJson(body.messages[2]),canonicalJson(native));assert.deepEqual(body.messages[3],{role:'tool',tool_call_id:'call_0',content:'file data'});
  assert.throws(()=>prepareChatRequest(GLM_ROUTE,continued(minimaxBinding()),p,plan()),{errorClass:'CONTINUATION_BINDING'});
});

test('GLM stream keeps thinking apart and takes cached and reasoning tokens from the finishing chunk', ()=>{
  const wire=chunk({role:'assistant',reasoning_content:'思考'})+chunk({reasoning_content:'続'})+chunk({content:'QUIZS_OK'})+
    chunk({content:''},'stop',usage(42,32,6,4))+done;
  for(const size of [1,7,Buffer.byteLength(wire)]){
    const parsed=decoder(),bytes=Buffer.from(wire);
    for(let index=0;index<bytes.length;index+=size)parsed.feed(bytes.subarray(index,index+size));
    const response=parsed.finish();assertProviderResponse(response);
    assert.equal(response.text,'QUIZS_OK');assert.equal(response.model,'glm-5.4');
    assert.deepEqual(response.usage.map(({observation_id:_,...row})=>row),[{counter_epoch:id,mode:'final',total_input:42,output:6,cache_read:32,
      cache_write:null,reasoning:4,cost_microusd:null}]);
    assert.equal(response.continuation?.protocol,'glm.chat.v1');assert.equal(response.continuation?.message.reasoning_content,'思考続');
  }
});

test('GLM interrupted, filtered and context-bound finishes keep their meaning, and a missing usage fails closed', ()=>{
  rejectsWith(chunk({content:'x'})+chunk({content:''},'network_error',usage(4,0,1))+done,'UPSTREAM','FINISH_INTERRUPTED');
  assert.deepEqual(decode(chunk({content:'x'})+chunk({content:''},'sensitive',usage(4,0,1))+done).error,{class:'REFUSAL'});
  assert.deepEqual(decode(chunk({content:'x'})+chunk({content:''},'model_context_window_exceeded',usage(4,0,1))+done).error,
    {class:'UPSTREAM',provider_code:'CONTEXT_WINDOW_LIMIT'});
  rejectsWith(chunk({content:'x'})+chunk({content:''},'stop')+done,'PROVIDER_FORMAT','USAGE_MISSING');
  rejectsWith(chunk({content:'x'})+chunk({content:''},'abort',usage(4,0,1))+done,'PROVIDER_FORMAT','FINISH_REASON');
  // The GLM finish reasons are scoped to its dialect: the MiniMax decoder still refuses them.
  const minimax=new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:65536,outputLimitTokens:1024,dialect:'minimax'});
  assert.throws(()=>{minimax.feed(Buffer.from(chunk({content:''},'sensitive',usage(4,0,1))));},{errorClass:'PROVIDER_FORMAT'});
});

test('GLM HTTP statuses keep their documented meaning over real TLS', async()=>{
  // Zhipu's documented error body; its code becomes the provider code. 400 rejects parameters, 401 and 403 the key, 429 a rate,
  // concurrency or plan-window limit; 5xx (529 included, which GLM is not known to send) leave remote work unknown.
  const body='{"error":{"code":"1302","message":"synthetic rate limit"}}';
  for(const [status,classification,confirmed] of [[401,'AUTH',true],[403,'AUTH',true],[400,'UPSTREAM',true],[429,'RATE_LIMIT',true],
    [500,'UPSTREAM',false],[502,'UPSTREAM',false],[503,'UPSTREAM',false],[504,'TIMEOUT',false],[529,'UPSTREAM',false]] as const){
    const server=await serveTls((_req,res)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(body);});
    try{
      const options={plan:{...plan(),endpoint:server.endpoint},prepared:prepareChatRequest(GLM_ROUTE,input(),profile(),plan()),credential:secret,guard:new SecretGuard(),
        signal:new AbortController().signal,onDispatch:()=>{},decoder:decoder(),httpErrors:GLM_ROUTE.httpErrors,testCa};
      if(!confirmed){
        await assert.rejects(postLiveSse(options),{errorClass:classification,exitCode:4,attemptOutcome:'unknown'});
      }else{
        const result=await postLiveSse(options);
        assert.equal(result.error?.class,classification);assert.equal(result.transport_evidence?.http_status,status);
        assert.equal(result.error?.provider_code,'1302');
      }
      assert.equal(server.requests.length,1);
    }finally{await server.close();}
  }
});

async function liveTurn(handler:(index:number)=>{status:number;body:string},overloadRetry?:{waitsMs:readonly number[];minRequestMs:number},
  setup:{budgets?:{max_requests:number};limits?:{max_requests:number;max_attempts:number};warmup?:boolean}={}){
  const directory=mkdtempSync(join(tmpdir(),'quizs-glm-core-')),guard=new SecretGuard(),events:QuizsEvent[]=[],bodies:string[]=[];
  const server=await serveTls((request,res)=>{
    bodies.push(request.body);const reply=handler(bodies.length);
    if(reply.status===200)sseHeaders(res);else res.writeHead(reply.status,{'Content-Type':'application/json'});
    res.end(reply.body);
  });
  const approved={...plan(),...setup.limits},state=join(directory,'provider-state'),store=new SessionStore(directory,4194304,guard),permits=new ProviderPermitStore(state);
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('read only');},deleteCredential:()=>false}));
  // The fixture server stands in for the approved endpoint: the real transport, decoder and error policy run,
  // and only the endpoint digest is restored so the provider's sent-body and size bindings still apply.
  const transport=async(options:LiveTransportOptions)=>{
    const result=await postLiveSse({...options,plan:{...options.plan,endpoint:server.endpoint},testCa});
    return {...result,transport_evidence:{...result.transport_evidence!,endpoint_digest:digest('endpoint',options.plan.endpoint)}};
  };
  const provider=await LiveProvider.open({plan:approved,profile:profile(),stateDirectory:state,vault,guard,mode:'qualification',testMode:true,testTransport:transport});
  const turn=(sessionId:string,sink:QuizsEvent[],budgets?:{max_requests:number})=>runTurn({store,permits,provider,sessionId,prompt:'synthetic task',
    system:'synthetic role',initialFiles:{a:'original'},tools:['read','write'],cwd:join(directory,'stage'),readonlyRoot:join(directory,'readonly'),model:'glm-5.4',
    thinking:'high',deadline:Date.now()+10000,testMode:true,qualification:true,...(overloadRetry?{overloadRetry}:{}),...(budgets?{budgets}:{}),
    onEvent:async event=>{sink.push(event);}});
  try{
    // An earlier turn on the same plan, like an earlier probe of a qualification batch, spends one of the plan's attempts.
    if(setup.warmup)assert.equal(await turn('glm-warmup',[]),0);
    const exit=await turn('glm',events,setup.budgets);
    const permitScope=digest('provider-permit-scope',{provider:'glm-coding-plan',scope:GLM_CONCURRENCY_SCOPE});
    return {exit,result:events.at(-1)!,events,bodies,session:store.session('glm'),external:provider.externalRequests,permits:permits.inspect(permitScope),
      budget:provider.budgetSnapshot()};
  }finally{provider.close();permits.close();store.close();await server.close();
    assert.ok(directory.startsWith(join(tmpdir(),'quizs-glm-core-')));rmSync(directory,{recursive:true,force:true});}
}

test('GLM live core runs a high-effort tool turn, replays reasoning_content and totals cache-inclusive usage', async()=>{
  const tool=chunk({role:'assistant',reasoning_content:'先写文件'})+
    chunk({tool_calls:[{index:0,id:'call_0',type:'function',function:{name:'write',arguments:''}}]})+
    chunk({tool_calls:[{index:0,function:{arguments:'{"path":"a","content":"changed"}'}}]})+chunk({content:''},'tool_calls',usage(100,64,20,8))+done;
  const answer=chunk({role:'assistant',reasoning_content:'完成'})+chunk({content:'done'})+chunk({content:''},'stop',usage(150,128,5,2))+done;
  const s=await liveTurn(index=>({status:200,body:index===1?tool:answer}));
  assert.equal(s.exit,0);assert.equal(s.result.final_text,'done');assert.equal(s.bodies.length,2);assert.equal(s.external,0);
  const second=JSON.parse(s.bodies[1]!);
  assert.equal(second.reasoning_effort,'high');assert.deepEqual(second.thinking,{type:'enabled'});
  assert.deepEqual(second.messages[2],{role:'assistant',content:'',reasoning_content:'先写文件',
    tool_calls:[{id:'call_0',type:'function',function:{name:'write',arguments:'{"path":"a","content":"changed"}'}}]});
  assert.equal(second.messages[3].role,'tool');assert.equal(s.session.snapshot.files.a,'changed');
  const totals=s.result.usage as Record<string,unknown>;
  assert.equal(totals.total_input,250);assert.equal(totals.cache_read,192);assert.equal(totals.output,25);
  assert.equal(s.session.snapshot.messages.at(-1)!.continuation?.protocol,'glm.chat.v1');
});

test('GLM 429 holds with exit 3; a 500 fails with exit 4 and keeps its permit unknown_remote', async()=>{
  const limited=await liveTurn(()=>({status:429,body:'{"error":{"code":"1302","message":"synthetic rate limit"}}'}));
  assert.equal(limited.exit,3);assert.equal(limited.result.error_class,'RATE_LIMIT');assert.equal(limited.bodies.length,1,'No hidden retry');
  assert.equal(limited.permits.counts.unknown_remote,0);
  const unknown=await liveTurn(()=>({status:500,body:'{"error":{"code":"500","message":"synthetic"}}'}));
  assert.equal(unknown.exit,4);assert.equal(unknown.result.error_class,'UPSTREAM');assert.equal(unknown.result.http_status,500);
  assert.equal(unknown.permits.counts.unknown_remote,1);
});

// TT M18: GLM answers its own overload with HTTP 429 and code 1305 before any generation (fifteen renewals in a row failed on it on
// 2026-11-24), so the same request goes out again after each wait as MiniMax's 529 does. A spent plan quota (1308, with the time it
// resets) and a 429 without a code still hold at once.
const GLM_OVERLOADED='{"error":{"code":"1305","message":"synthetic overload"}}';
test('TT M18: GLM 429 with code 1305 is resent in the same turn after the wait, as a retry event, and the turn completes', async()=>{
  const answer=chunk({role:'assistant',reasoning_content:'完成'})+chunk({content:'done'})+chunk({content:''},'stop',usage(150,128,5,2))+done;
  const s=await liveTurn(index=>index===1?{status:429,body:GLM_OVERLOADED}:{status:200,body:answer},{waitsMs:[20,40,80],minRequestMs:1000});
  assert.equal(s.exit,0);assert.equal(s.result.final_text,'done');assert.equal(s.bodies.length,2);assert.equal(s.bodies[1],s.bodies[0]);
  const requests=s.events.filter(event=>event.type==='request'),retries=s.events.filter(event=>event.type==='retry');
  assert.equal(requests.length,2);assert.equal(requests[1]!.logical_request_id,requests[0]!.logical_request_id);
  assert.notEqual(requests[1]!.physical_attempt_id,requests[0]!.physical_attempt_id);
  // The event keeps the one reason the schema knows and TT counts.
  assert.deepEqual(retries.map(event=>[event.logical_request_id,event.previous_attempt_id,event.next_attempt_no,event.reason,event.wait_ms]),
    [[requests[0]!.logical_request_id,requests[0]!.physical_attempt_id,2,'overloaded_error',20]]);
  assert.equal(s.result.physical_attempts,2);assert.equal(s.permits.counts.unknown_remote,0);
  // The spend ledger sees one request with two attempts.
  assert.deepEqual([s.budget.requests,s.budget.attempts],[1,2]);
});
test('TT M18: GLM 429 with code 1308 (a spent plan quota) or with no code holds with exit 3 at once and is never resent', async()=>{
  for(const [body,code] of [['{"error":{"code":"1308","message":"synthetic quota, resets at a later time"}}','1308'],['{"error":{"message":"synthetic"}}',null]] as const){
    const s=await liveTurn(()=>({status:429,body}),{waitsMs:[20],minRequestMs:1000});
    assert.equal(s.exit,3,body);assert.equal(s.result.error_class,'RATE_LIMIT',body);assert.equal(s.bodies.length,1,body);
    assert.equal(s.events.filter(event=>event.type==='retry').length,0,body);
    assert.equal((s.result.error_details as Record<string,unknown>).provider_code,code,body);
  }
});

// TT M18b: a resend takes one of the turn's request slots and one more attempt of the plan. Without either it cannot go out, so the
// overload holds with exit 3 at once, as before M9 (TT's hub hands a QUOTA_HELD post to its stand-in), instead of waiting into a
// budget stop. Each turn below gets a 5 s wait from the policy alone; ending sooner shows it never waited.
test('TT M18b: GLM 429/1305 on the last request slot of the turn holds with exit 3 at once, with no retry event and no wait', async()=>{
  const s=await liveTurn(()=>({status:429,body:GLM_OVERLOADED}),{waitsMs:[5000],minRequestMs:1000},{budgets:{max_requests:1}});
  assert.equal(s.exit,3);assert.equal(s.result.error_class,'RATE_LIMIT');assert.equal(s.bodies.length,1);
  assert.equal(s.events.filter(event=>event.type==='retry').length,0);
  assert.ok((s.result.elapsed_ms as number)<5000,`elapsed ${String(s.result.elapsed_ms)} ms`);
  assert.deepEqual([s.budget.requests,s.budget.attempts],[1,1]);
});
test('TT M18b: GLM 429/1305 is not resent when the plan has no attempt left, though the turn still has request slots', async()=>{
  const answer=chunk({role:'assistant',reasoning_content:'完成'})+chunk({content:'done'})+chunk({content:''},'stop',usage(150,128,5,2))+done;
  const s=await liveTurn(index=>index===2?{status:429,body:GLM_OVERLOADED}:{status:200,body:answer},{waitsMs:[5000],minRequestMs:1000},
    {limits:{max_requests:2,max_attempts:2},warmup:true});
  assert.equal(s.exit,3);assert.equal(s.result.error_class,'RATE_LIMIT');assert.equal(s.bodies.length,2);
  assert.equal(s.events.filter(event=>event.type==='retry').length,0);
  assert.ok((s.result.elapsed_ms as number)<5000,`elapsed ${String(s.result.elapsed_ms)} ms`);
  assert.deepEqual([s.budget.requests,s.budget.attempts],[2,2]);
});
