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
import {MINIMAX_CONCURRENCY_SCOPE,MINIMAX_ENDPOINT,MINIMAX_ROUTE,makeMiniMaxProfile} from '@themis/quizs-providers/minimax';
import {DEEPSEEK_ROUTE,makeDeepSeekProfile} from '@themis/quizs-providers/deepseek';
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
const secret='synthetic-minimax-fixture-key-0000';
const profile=()=>makeMiniMaxProfile({verifiedAt:'2026-11-13T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
function plan():LivePlan {
  const value={...sampleLivePlan(MINIMAX_ENDPOINT),model:'MiniMax-M3.1-Flash',credential_ref:'quizs:provider:minimax-test',window_policy:'observe_qualification' as const};
  value.account_partition=credentialPartition(value.credential_ref,value.endpoint,secret);return value;
}
const input=(thinking:ProviderInput['thinking']='high'):ProviderInput=>({model:'MiniMax-M3.1-Flash',system:'Synthetic fixture.',messages:[{role:'user',content:'你好'}],
  tools:[{name:'read',description:'Read a simulated file.',effect:'read',schema:{type:'object',properties:{path:{type:'string'}},required:['path'],additionalProperties:false}}],
  thinking,output_limit_bytes:65536,stable_prefix_digest:'b'.repeat(64)});
// Shapes follow the documented OpenAI-compatible stream: every chunk names the speaker and carries an empty audio field,
// thinking arrives on reasoning_content, and usage (with total_characters and the cached prompt subset) comes on the last chunk.
const id='066a34c738d29f6687fbf54ab6c98c34';
const chunk=(delta:Record<string,unknown>,finish:string|null=null,usage:Record<string,unknown>|null=null,extra:Record<string,unknown>={})=>'data: '+JSON.stringify({id,
  choices:[{index:0,delta:{name:'MiniMax AI',audio_content:'',...delta},finish_reason:finish}],created:1780154823,model:'MiniMax-M3.1-Flash',object:'chat.completion.chunk',
  input_sensitive:false,output_sensitive:false,input_sensitive_type:0,output_sensitive_type:0,output_sensitive_int:0,...(usage?{usage}:{}),...extra})+NL+NL;
const done='data: [DONE]'+NL+NL;
const usage=(prompt:number,cached:number,completion:number)=>({total_tokens:prompt+completion,total_characters:0,prompt_tokens:prompt,completion_tokens:completion,
  prompt_tokens_details:{cached_tokens:cached}});
const decoder=()=>new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:65536,outputLimitTokens:1024,dialect:'minimax'});
function decode(wire:string){const parsed=decoder();parsed.feed(Buffer.from(wire));return parsed.finish();}
function rejectsWith(wire:string,errorClass:string,reason:string):void {
  assert.throws(()=>decode(wire),(error:unknown)=>{
    assert.ok(error instanceof QuizsError);assert.equal(error.errorClass,errorClass);assert.equal(error.exitCode,4);
    assert.equal(error.details.decoder_reason,reason);return true;
  });
}

test('MiniMax profile admits only MiniMax-M3.1-Flash at high or max thinking on the mainland endpoint', ()=>{
  const value=profile();assertProviderProfile(value);
  assert.equal(value.endpoint,'https://api.minimax.cn/v1/chat/completions');assert.deepEqual(value.thinking,['high','max']);
  assert.equal(value.protocol,'minimax.chat.v1');assert.equal(value.billing,'minimax_m_plan');assert.equal(value.concurrency_limit,1);
  for(const changed of [{model:'MiniMax-M3'},{endpoint:'https://api.minimax.io/v1/chat/completions'},{thinking:['high']},{thinking:['max','high']},
    {thinking:['low','medium','high','xhigh','max']},{protocol:'deepseek.chat.v1'},{concurrency_limit:2},{billing:'deepseek_prepaid_balance'}]){
    assert.throws(()=>assertProviderProfile({...value,...changed}),{errorClass:'PROFILE_SCHEMA'});
  }
  assert.throws(()=>assertLivePlan({...plan(),model:'MiniMax-M3'}),{errorClass:'LIVE_PLAN'});
  const approved=makeMiniMaxProfile({verifiedAt:'2026-11-16T00:00:00.000Z',validUntil:'2026-11-17T00:00:00.000Z',capacity:4});
  assertProviderProfile(approved);assert.equal(approved.concurrency_limit,4);
  assert.throws(()=>makeMiniMaxProfile({verifiedAt:'2026-11-16T00:00:00.000Z',validUntil:'2026-11-17T00:00:00.000Z',capacity:2 as 4}),{errorClass:'PROFILE_SCHEMA'});
  assert.equal(liveRoute(value,plan()),MINIMAX_ROUTE);
  const listed=listProviders().find(row=>row.provider==='minimax');
  assert.deepEqual([listed?.id,listed?.model,listed?.credential_import],['minimax-m-plan','MiniMax-M3.1-Flash','import-minimax-env']);
});

test('MiniMax native request carries the mapped effort with reasoning_split and passes its own frozen-contract check', ()=>{
  const prepared=prepareChatRequest(MINIMAX_ROUTE,input(),profile(),plan()),body=JSON.parse(prepared.body);
  assert.equal(body.reasoning_effort,'high');assert.equal(body.reasoning_split,true);assert.equal(body.thinking,undefined);
  assert.equal(body.model,'MiniMax-M3.1-Flash');assert.equal(body.stream,true);assert.deepEqual(body.stream_options,{include_usage:true});assert.equal(body.max_tokens,1024);
  validateChatPrepared(MINIMAX_ROUTE,prepared,profile(),plan());
  const max=prepareChatRequest(MINIMAX_ROUTE,input('max'),profile(),plan());
  assert.equal(JSON.parse(max.body).reasoning_effort,'max');validateChatPrepared(MINIMAX_ROUTE,max,profile(),plan());
  for(const level of ['off','low','medium','xhigh'] as const)assert.throws(()=>prepareChatRequest(MINIMAX_ROUTE,input(level),profile(),plan()),{errorClass:'USAGE'});
  // Rehashed bodies pass the byte bindings, so only the route's reasoning contract can reject them.
  const {reasoning_split:_,...unsplit}=body;
  for(const native of [unsplit,{...body,reasoning_split:false},{...body,thinking:{type:'adaptive'}}]){
    const text=canonicalJson(native),hash=byteDigest(Buffer.from(text));
    const changed={...prepared,body:text,body_digest:hash,native_digest:digest('native-payload',native),count:{...prepared.count,value:Buffer.byteLength(text),input_digest:hash}};
    assert.throws(()=>validateChatPrepared(MINIMAX_ROUTE,changed,profile(),plan()),{errorClass:'PREPARED_MISMATCH'});
  }
  // The DeepSeek route never accepts the MiniMax profile, and the MiniMax route never accepts DeepSeek's.
  assert.throws(()=>prepareChatRequest(DEEPSEEK_ROUTE,input(),profile(),plan()),{errorClass:'ROUTE_BINDING'});
  const deepPlan={...sampleLivePlan('https://api.deepseek.com/chat/completions'),model:'deepseek-flash'};
  const deepProfile=makeDeepSeekProfile({verifiedAt:'2026-11-07T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  assert.throws(()=>prepareChatRequest(MINIMAX_ROUTE,{...input(),model:'deepseek-flash'},deepProfile,deepPlan),{errorClass:'ROUTE_BINDING'});
});

test('MiniMax replays its own reasoning_content with tool history and rejects state bound to another route', ()=>{
  const p=profile(),native={role:'assistant',content:'',reasoning_content:'需要先读文件',tool_calls:[{id:'call_0',type:'function',function:{name:'read',arguments:'{"path":"a.txt"}'}}]};
  const continued=(binding:string):ProviderInput=>({...input(),messages:[...input().messages,
    {role:'assistant',content:'',tool_calls:[{id:'call_0',name:'read',arguments:'{"path":"a.txt"}'}],continuation:{binding_digest:binding,protocol:'minimax.chat.v1',message:native}},
    {role:'tool',content:'file data',call_id:'call_0'}]});
  const body=JSON.parse(prepareChatRequest(MINIMAX_ROUTE,continued(stepFunBinding(p,plan())),p,plan()).body);
  assert.equal(canonicalJson(body.messages[2]),canonicalJson(native));assert.deepEqual(body.messages[3],{role:'tool',tool_call_id:'call_0',content:'file data'});
  const deepPlan={...sampleLivePlan('https://api.deepseek.com/chat/completions'),model:'deepseek-flash'};
  const deepProfile=makeDeepSeekProfile({verifiedAt:'2026-11-07T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  assert.throws(()=>prepareChatRequest(MINIMAX_ROUTE,continued(stepFunBinding(deepProfile,deepPlan)),p,plan()),{errorClass:'CONTINUATION_BINDING'});
});

test('MiniMax stream ignores the speaker name and empty audio, keeps thinking apart and maps cached tokens to cache_read', ()=>{
  const wire=chunk({role:'assistant',reasoning_content:'思考'})+chunk({reasoning_content:'続'})+chunk({content:'QUIZS_OK'})+
    chunk({content:''},'stop',usage(42,32,6))+done;
  for(const size of [1,7,Buffer.byteLength(wire)]){
    const parsed=decoder(),bytes=Buffer.from(wire);
    for(let index=0;index<bytes.length;index+=size)parsed.feed(bytes.subarray(index,index+size));
    const response=parsed.finish();assertProviderResponse(response);
    assert.equal(response.text,'QUIZS_OK');assert.equal(response.model,'MiniMax-M3.1-Flash');
    assert.deepEqual(response.usage.map(({observation_id:_,...row})=>row),[{counter_epoch:id,mode:'final',total_input:42,output:6,cache_read:32,
      cache_write:null,reasoning:null,cost_microusd:null}]);
    assert.equal(response.continuation?.protocol,'minimax.chat.v1');assert.equal(response.continuation?.message.reasoning_content,'思考続');
    assert.equal(Object.hasOwn(response.continuation?.message??{},'name'),false,'The speaker name is not replayed');
  }
});

test('MiniMax body-level stream errors fail as upstream errors, and non-empty audio or a missing usage fails closed', ()=>{
  rejectsWith(chunk({content:'x'})+chunk({content:''},'stop',usage(4,0,1),{base_resp:{status_code:1027,status_msg:'output content error'}})+done,'UPSTREAM','STREAM_ERROR');
  assert.equal(decode(chunk({content:'x'})+chunk({content:''},'stop',usage(4,0,1),{base_resp:{status_code:0,status_msg:'success'}})+done).text,'x');
  rejectsWith(chunk({content:'x',audio_content:'AAAA'})+chunk({content:''},'stop',usage(4,0,1))+done,'PROVIDER_FORMAT','AUDIO_CONTENT');
  rejectsWith(chunk({content:'x',name:7})+chunk({content:''},'stop',usage(4,0,1))+done,'PROVIDER_FORMAT','DELTA_NAME_TYPE');
  rejectsWith(chunk({content:'x'})+chunk({content:''},'stop')+done,'PROVIDER_FORMAT','USAGE_MISSING');
  // The MiniMax allowances are scoped to its dialect: the DeepSeek decoder still refuses the extra delta fields.
  const deep=new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:65536,outputLimitTokens:1024,dialect:'deepseek'});
  assert.throws(()=>{deep.feed(Buffer.from(chunk({content:'x'})));},{errorClass:'PROVIDER_FORMAT'});
});

test('MiniMax HTTP statuses keep their documented meaning over real TLS', async()=>{
  // 401 is the observed missing-key answer; 400 a rejected parameter; 429 a rate limit; 529 the observed overload refusal;
  // other 5xx leave remote work unknown.
  const body='{"type":"error","error":{"type":"authorized_error","message":"login fail (1004)","http_code":"401"},"request_id":"synthetic"}';
  for(const [status,classification,confirmed] of [[401,'AUTH',true],[403,'AUTH',true],[400,'UPSTREAM',true],[429,'RATE_LIMIT',true],[529,'RATE_LIMIT',true],
    [500,'UPSTREAM',false],[502,'UPSTREAM',false],[503,'UPSTREAM',false],[504,'TIMEOUT',false]] as const){
    const server=await serveTls((_req,res)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(body);});
    try{
      const options={plan:{...plan(),endpoint:server.endpoint},prepared:prepareChatRequest(MINIMAX_ROUTE,input(),profile(),plan()),credential:secret,guard:new SecretGuard(),
        signal:new AbortController().signal,onDispatch:()=>{},decoder:decoder(),httpErrors:MINIMAX_ROUTE.httpErrors,testCa};
      if(!confirmed){
        await assert.rejects(postLiveSse(options),{errorClass:classification,exitCode:4,attemptOutcome:'unknown'});
      }else{
        const result=await postLiveSse(options);
        assert.equal(result.error?.class,classification);assert.equal(result.transport_evidence?.http_status,status);
        if(status===401)assert.equal(result.error?.provider_code,'authorized_error');
      }
      assert.equal(server.requests.length,1);
    }finally{await server.close();}
  }
});

async function liveTurn(handler:(index:number)=>{status:number;body:string},thinking:'high'|'max'='high',overloadRetry?:{waitsMs:readonly number[];minRequestMs:number},
  budgets?:{max_requests:number}){
  const directory=mkdtempSync(join(tmpdir(),'quizs-minimax-core-')),guard=new SecretGuard(),events:QuizsEvent[]=[],bodies:string[]=[];
  const server=await serveTls((request,res)=>{
    bodies.push(request.body);const reply=handler(bodies.length);
    if(reply.status===200)sseHeaders(res);else res.writeHead(reply.status,{'Content-Type':'application/json'});
    res.end(reply.body);
  });
  const approved=plan(),state=join(directory,'provider-state'),store=new SessionStore(directory,4194304,guard),permits=new ProviderPermitStore(state);
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('read only');},deleteCredential:()=>false}));
  // The fixture server stands in for the approved endpoint: the real transport, decoder and error policy run,
  // and only the endpoint digest is restored so the provider's sent-body and size bindings still apply.
  const transport=async(options:LiveTransportOptions)=>{
    const result=await postLiveSse({...options,plan:{...options.plan,endpoint:server.endpoint},testCa});
    return {...result,transport_evidence:{...result.transport_evidence!,endpoint_digest:digest('endpoint',options.plan.endpoint)}};
  };
  const provider=await LiveProvider.open({plan:approved,profile:profile(),stateDirectory:state,vault,guard,mode:'qualification',testMode:true,testTransport:transport});
  try{
    const exit=await runTurn({store,permits,provider,sessionId:'minimax',prompt:'synthetic task',system:'synthetic role',initialFiles:{a:'original'},tools:['read','write'],
      cwd:join(directory,'stage'),readonlyRoot:join(directory,'readonly'),model:'MiniMax-M3.1-Flash',thinking,deadline:Date.now()+10000,testMode:true,
      qualification:true,...(overloadRetry?{overloadRetry}:{}),...(budgets?{budgets}:{}),onEvent:async event=>{events.push(event);}});
    const permitScope=digest('provider-permit-scope',{provider:'minimax-m-plan',scope:MINIMAX_CONCURRENCY_SCOPE});
    return {exit,result:events.at(-1)!,events,bodies,session:store.session('minimax'),external:provider.externalRequests,permits:permits.inspect(permitScope)};
  }finally{provider.close();permits.close();store.close();await server.close();
    assert.ok(directory.startsWith(join(tmpdir(),'quizs-minimax-core-')));rmSync(directory,{recursive:true,force:true});}
}

test('MiniMax live core runs a max-effort tool turn, replays reasoning_content and totals cache-inclusive usage', async()=>{
  const tool=chunk({role:'assistant',reasoning_content:'先写文件'})+
    chunk({tool_calls:[{index:0,id:'call_0',type:'function',function:{name:'write',arguments:''}}]})+
    chunk({tool_calls:[{index:0,function:{arguments:'{"path":"a","content":"changed"}'}}]})+chunk({content:''},'tool_calls',usage(100,64,20))+done;
  const answer=chunk({role:'assistant',reasoning_content:'完成'})+chunk({content:'done'})+chunk({content:''},'stop',usage(150,128,5))+done;
  const s=await liveTurn(index=>({status:200,body:index===1?tool:answer}),'max');
  assert.equal(s.exit,0);assert.equal(s.result.final_text,'done');assert.equal(s.bodies.length,2);assert.equal(s.external,0);
  const second=JSON.parse(s.bodies[1]!);
  assert.equal(second.reasoning_effort,'max');assert.equal(second.reasoning_split,true);
  assert.deepEqual(second.messages[2],{role:'assistant',content:'',reasoning_content:'先写文件',
    tool_calls:[{id:'call_0',type:'function',function:{name:'write',arguments:'{"path":"a","content":"changed"}'}}]});
  assert.equal(second.messages[3].role,'tool');assert.equal(s.session.snapshot.files.a,'changed');
  const totals=s.result.usage as Record<string,unknown>;
  assert.equal(totals.total_input,250);assert.equal(totals.cache_read,192);assert.equal(totals.output,25);
  assert.equal(s.session.snapshot.messages.at(-1)!.continuation?.protocol,'minimax.chat.v1');
});

test('MiniMax 429 and 529 hold with exit 3; a 500 fails with exit 4 and keeps its permit unknown_remote', async()=>{
  const body='{"type":"error","error":{"type":"rate_limit_error","message":"synthetic (1002)"}}';
  const limited=await liveTurn(()=>({status:429,body}));
  assert.equal(limited.exit,3);assert.equal(limited.result.error_class,'RATE_LIMIT');assert.equal(limited.bodies.length,1,'No hidden retry');
  assert.equal(limited.permits.counts.unknown_remote,0);
  const overloaded=await liveTurn(()=>({status:529,body:'{"type":"error","error":{"type":"overloaded_error","message":"synthetic"}}'}));
  assert.equal(overloaded.exit,3);assert.equal(overloaded.result.error_class,'RATE_LIMIT');assert.equal(overloaded.bodies.length,1,'No resend without time for a request after the wait');
  assert.equal(overloaded.permits.counts.unknown_remote,0);
  const unknown=await liveTurn(()=>({status:500,body:'{"type":"error","error":{"type":"api_error","message":"synthetic"}}'}));
  assert.equal(unknown.exit,4);assert.equal(unknown.result.error_class,'UPSTREAM');assert.equal(unknown.result.http_status,500);
  assert.equal(unknown.permits.counts.unknown_remote,1);
});

// TT M9: an overloaded MiniMax (HTTP 529 overloaded_error) refused the request before any generation, so the same request
// goes out again after each listed wait while the turn keeps time for a request; the turn's earlier work is kept.
const OVERLOADED='{"type":"error","error":{"type":"overloaded_error","message":"synthetic"}}';
test('MiniMax 529 is resent in the same turn after each wait, as retry events, and the turn completes', async()=>{
  const answer=chunk({role:'assistant',reasoning_content:'完成'})+chunk({content:'done'})+chunk({content:''},'stop',usage(150,128,5))+done;
  const s=await liveTurn(index=>index<=2?{status:529,body:OVERLOADED}:{status:200,body:answer},'high',{waitsMs:[20,40,80],minRequestMs:1000});
  assert.equal(s.exit,0);assert.equal(s.result.final_text,'done');assert.equal(s.bodies.length,3);
  assert.equal(s.bodies[1],s.bodies[0]);assert.equal(s.bodies[2],s.bodies[0]);
  const requests=s.events.filter(event=>event.type==='request'),retries=s.events.filter(event=>event.type==='retry');
  assert.equal(requests.length,3);assert.equal(new Set(requests.map(event=>event.logical_request_id)).size,1);
  assert.equal(new Set(requests.map(event=>event.physical_attempt_id)).size,3);
  assert.deepEqual(retries.map(event=>[event.logical_request_id,event.previous_attempt_id,event.next_attempt_no,event.reason,event.wait_ms]),[
    [requests[0]!.logical_request_id,requests[0]!.physical_attempt_id,2,'overloaded_error',20],
    [requests[0]!.logical_request_id,requests[1]!.physical_attempt_id,3,'overloaded_error',40]]);
  assert.equal(s.result.physical_attempts,3);assert.equal(s.permits.counts.unknown_remote,0);
});
test('MiniMax 529 holds with exit 3 once the waits are used up; a 429, and a 529 without time left, are not resent', async()=>{
  const exhausted=await liveTurn(()=>({status:529,body:OVERLOADED}),'high',{waitsMs:[20,20],minRequestMs:1000});
  assert.equal(exhausted.exit,3);assert.equal(exhausted.result.error_class,'RATE_LIMIT');assert.equal(exhausted.bodies.length,3);
  assert.equal(exhausted.events.filter(event=>event.type==='retry').length,2);
  const limited=await liveTurn(()=>({status:429,body:'{"type":"error","error":{"type":"rate_limit_error","message":"synthetic (1002)"}}'}),'high',{waitsMs:[20],minRequestMs:1000});
  assert.equal(limited.exit,3);assert.equal(limited.bodies.length,1);
  const late=await liveTurn(()=>({status:529,body:OVERLOADED}),'high',{waitsMs:[20],minRequestMs:60000});
  assert.equal(late.exit,3);assert.equal(late.bodies.length,1);assert.equal(late.events.filter(event=>event.type==='retry').length,0);
});
// TT M18b: the resend would need a request slot the turn no longer has, so the 529 holds with exit 3 at once, as before M9, instead
// of waiting 5 s (what the policy alone allows here) into a budget stop with exit 5.
test('TT M18b: MiniMax 529 on the last request slot of the turn holds with exit 3 at once, with no retry event and no wait', async()=>{
  const s=await liveTurn(()=>({status:529,body:OVERLOADED}),'high',{waitsMs:[5000],minRequestMs:1000},{max_requests:1});
  assert.equal(s.exit,3);assert.equal(s.result.error_class,'RATE_LIMIT');assert.equal(s.bodies.length,1);
  assert.equal(s.events.filter(event=>event.type==='retry').length,0);
  assert.ok((s.result.elapsed_ms as number)<5000,`elapsed ${String(s.result.elapsed_ms)} ms`);
});
