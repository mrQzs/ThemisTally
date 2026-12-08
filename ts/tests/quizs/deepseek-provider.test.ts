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
import {DEEPSEEK_CONCURRENCY_SCOPE,DEEPSEEK_ENDPOINT,DEEPSEEK_ROUTE,makeDeepSeekProfile} from '@themis/quizs-providers/deepseek';
import {STEPFUN_ROUTE,makeStepFunProfile,prepareChatRequest,stepFunBinding,validateChatPrepared} from '@themis/quizs-providers/stepfun';
import {StepFunDecoder} from '@themis/quizs-providers/stepfun-protocol';
import {LiveProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import {assertLivePlan} from '@themis/quizs-providers/live-plan';
import type {LivePlan} from '@themis/quizs-providers/live-plan';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {serveTls,testCa} from './helpers/tls-server.ts';
import {sseHeaders} from './helpers/http-server.ts';

const secret='synthetic-deepseek-fixture-key-0000';
const profile=()=>makeDeepSeekProfile({verifiedAt:'2026-11-07T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
function plan():LivePlan {
  const value={...sampleLivePlan(DEEPSEEK_ENDPOINT),model:'deepseek-flash',credential_ref:'quizs:provider:deepseek-test',window_policy:'observe_qualification' as const};
  value.account_partition=credentialPartition(value.credential_ref,value.endpoint,secret);return value;
}
const input=(thinking:ProviderInput['thinking']='high'):ProviderInput=>({model:'deepseek-flash',system:'Synthetic fixture.',messages:[{role:'user',content:'你好'}],
  tools:[{name:'read',description:'Read a simulated file.',effect:'read',schema:{type:'object',properties:{path:{type:'string'}},required:['path'],additionalProperties:false}}],
  thinking,output_limit_bytes:65536,stable_prefix_digest:'b'.repeat(64)});
// Shapes follow the official create-chat-completion stream: usage is null until the last content chunk,
// which carries finish_reason and the full usage; no usage-only chunk follows.
const id='071f229d-daa0-4557-a580-106a22e8df73';
const chunk=(delta:Record<string,unknown>,finish:string|null=null,usage:Record<string,unknown>|null=null)=>`data: ${JSON.stringify({id,
  object:'chat.completion.chunk',created:1762473600,model:'deepseek-flash',system_fingerprint:'fp_synthetic',choices:[{index:0,delta,logprobs:null,finish_reason:finish}],usage})}\n\n`;
const done='data: [DONE]\n\n';
const usage=(prompt:number,hit:number,completion:number,reasoning:number)=>({prompt_tokens:prompt,completion_tokens:completion,total_tokens:prompt+completion,
  prompt_tokens_details:{cached_tokens:hit},prompt_cache_hit_tokens:hit,prompt_cache_miss_tokens:prompt-hit,completion_tokens_details:{reasoning_tokens:reasoning}});
const decoder=(dialect:'stepfun'|'deepseek'='deepseek')=>new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:65536,outputLimitTokens:1024,dialect});
function decode(wire:string,dialect:'stepfun'|'deepseek'='deepseek'){const parsed=decoder(dialect);parsed.feed(Buffer.from(wire));return parsed.finish();}
function rejectsWith(wire:string,errorClass:string,reason:string):void {
  assert.throws(()=>decode(wire),(error:unknown)=>{
    assert.ok(error instanceof QuizsError);assert.equal(error.errorClass,errorClass);assert.equal(error.exitCode,4);
    assert.equal(error.details.decoder_reason,reason);return true;
  });
}

test('DeepSeek profile admits only deepseek-flash at low or high thinking on the documented endpoint', ()=>{
  const value=profile();assertProviderProfile(value);
  assert.equal(value.endpoint,'https://api.deepseek.com/chat/completions');assert.deepEqual(value.thinking,['low','high']);
  assert.equal(value.context_limit_tokens,null);assert.equal(value.protocol,'deepseek.chat.v1');assert.equal(value.billing,'deepseek_prepaid_balance');
  for(const changed of [{model:'deepseek-v4-pro'},{endpoint:'https://api.deepseek.com/v1/chat/completions'},{thinking:['high']},{thinking:['low','medium','high']},{thinking:['high','low']},{thinking:['max']},
    {protocol:'stepfun.chat.v1'},{concurrency_limit:2}]){
    assert.throws(()=>assertProviderProfile({...value,...changed}),{errorClass:'PROFILE_SCHEMA'});
  }
  assert.throws(()=>assertLivePlan({...plan(),model:'deepseek-v4-pro'}),{errorClass:'LIVE_PLAN'});
});

test('DeepSeek native request switches thinking on, carries high effort and passes its own frozen-contract check', ()=>{
  const prepared=prepareChatRequest(DEEPSEEK_ROUTE,input(),profile(),plan()),body=JSON.parse(prepared.body);
  assert.deepEqual(body.thinking,{type:'enabled'});assert.equal(body.reasoning_effort,'high');assert.equal(body.reasoning_format,undefined);
  assert.equal(body.model,'deepseek-flash');assert.equal(body.stream,true);assert.deepEqual(body.stream_options,{include_usage:true});assert.equal(body.max_tokens,1024);
  validateChatPrepared(DEEPSEEK_ROUTE,prepared,profile(),plan());
  // low is the other admitted level and reaches the wire as itself; medium would be mapped to high upstream, so it is refused here.
  const low=prepareChatRequest(DEEPSEEK_ROUTE,input('low'),profile(),plan()),lowBody=JSON.parse(low.body);
  assert.equal(lowBody.reasoning_effort,'low');assert.deepEqual(lowBody.thinking,{type:'enabled'});validateChatPrepared(DEEPSEEK_ROUTE,low,profile(),plan());
  for(const level of ['medium','off','max'] as const)assert.throws(()=>prepareChatRequest(DEEPSEEK_ROUTE,input(level),profile(),plan()),{errorClass:'USAGE'});
  const stepStyle={...body,reasoning_format:'deepseek-style'};delete stepStyle.thinking;
  const disabled={...body,thinking:{type:'disabled'}};
  // Rehashed bodies pass the byte bindings, so only the route's reasoning contract can reject them.
  for(const native of [stepStyle,disabled]){
    const text=canonicalJson(native),hash=byteDigest(Buffer.from(text));
    const changed={...prepared,body:text,body_digest:hash,native_digest:digest('native-payload',native),
      count:{...prepared.count,value:Buffer.byteLength(text),input_digest:hash}};
    assert.throws(()=>validateChatPrepared(DEEPSEEK_ROUTE,changed,profile(),plan()),{errorClass:'PREPARED_MISMATCH'});
  }
  // A route never accepts the other route's profile or plan.
  assert.throws(()=>prepareChatRequest(STEPFUN_ROUTE,{...input(),model:'deepseek-flash'},profile(),plan()),{errorClass:'ROUTE_BINDING'});
  const stepPlan=sampleLivePlan(),stepProfile=makeStepFunProfile({accountPartition:stepPlan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  assert.throws(()=>prepareChatRequest(DEEPSEEK_ROUTE,{...input('low'),model:'step-5'},stepProfile,stepPlan),{errorClass:'ROUTE_BINDING'});
});

test('DeepSeek replays its own reasoning_content with tool history and rejects state bound to another route', ()=>{
  const p=profile(),native={role:'assistant',content:'',reasoning_content:'需要先读文件',tool_calls:[{id:'call_0',type:'function',function:{name:'read',arguments:'{"path":"a.txt"}'}}]};
  const continued=(binding:string):ProviderInput=>({...input(),messages:[...input().messages,
    {role:'assistant',content:'',tool_calls:[{id:'call_0',name:'read',arguments:'{"path":"a.txt"}'}],continuation:{binding_digest:binding,protocol:'deepseek.chat.v1',message:native}},
    {role:'tool',content:'file data',call_id:'call_0'}]});
  const body=JSON.parse(prepareChatRequest(DEEPSEEK_ROUTE,continued(stepFunBinding(p,plan())),p,plan()).body);
  assert.equal(canonicalJson(body.messages[2]),canonicalJson(native));assert.deepEqual(body.messages[3],{role:'tool',tool_call_id:'call_0',content:'file data'});
  const stepPlan=sampleLivePlan(),stepProfile=makeStepFunProfile({accountPartition:stepPlan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  assert.throws(()=>prepareChatRequest(DEEPSEEK_ROUTE,continued(stepFunBinding(stepProfile,stepPlan)),p,plan()),{errorClass:'CONTINUATION_BINDING'});
});

test('DeepSeek stream carries usage on its last content chunk and maps cache hits to cache_read', ()=>{
  const wire=chunk({role:'assistant',content:null,reasoning_content:'思考'})+chunk({reasoning_content:'続'})+chunk({content:'QUIZS_OK'})+
    chunk({content:''},'stop',usage(42,32,6,2))+done;
  for(const size of [1,7,Buffer.byteLength(wire)]){
    const parsed=decoder(),bytes=Buffer.from(wire);
    for(let index=0;index<bytes.length;index+=size)parsed.feed(bytes.subarray(index,index+size));
    const response=parsed.finish();assertProviderResponse(response);
    assert.equal(response.text,'QUIZS_OK');assert.equal(response.model,'deepseek-flash');assert.equal(response.thinking,null);
    assert.deepEqual(response.usage.map(({observation_id:_,...row})=>row),[{counter_epoch:id,mode:'final',total_input:42,output:6,cache_read:32,
      cache_write:null,reasoning:2,cost_microusd:null}]);
    assert.equal(response.continuation?.protocol,'deepseek.chat.v1');assert.equal(response.continuation?.message.reasoning_content,'思考続');
  }
});

test('DeepSeek usage must reconcile its cache split and alias, and must be present', ()=>{
  const finish=(value:Record<string,unknown>|null)=>chunk({content:'x'})+chunk({content:''},'stop',value)+done;
  rejectsWith(finish({...usage(42,32,6,2),prompt_cache_miss_tokens:11}),'PROVIDER_FORMAT','USAGE_CACHE_SPLIT');
  rejectsWith(finish({...usage(42,32,6,2),prompt_tokens_details:{cached_tokens:31}}),'PROVIDER_FORMAT','USAGE_CACHE_CONFLICT');
  const {prompt_cache_hit_tokens:_,...withoutHits}=usage(42,32,6,2);
  rejectsWith(finish(withoutHits),'PROVIDER_FORMAT','USAGE_CACHE_COUNT');
  rejectsWith(finish(null),'PROVIDER_FORMAT','USAGE_MISSING');
  // The DeepSeek rules are scoped to its dialect: StepFun still treats absent usage as unknown.
  assert.equal(decode(finish(null),'stepfun').usage.length,0);
});

test('DeepSeek interrupted generations are transient upstream failures, not format defects', ()=>{
  for(const reason of ['insufficient_system_resource','aborted']){
    rejectsWith(chunk({content:'partial'})+chunk({content:''},reason,usage(42,0,6,0))+done,'UPSTREAM','FINISH_INTERRUPTED');
    assert.throws(()=>decode(chunk({content:'partial'})+chunk({content:''},reason)+done,'stepfun'),{errorClass:'PROVIDER_FORMAT'});
  }
});

test('DeepSeek HTTP statuses keep their documented meaning over real TLS', async()=>{
  // 402 is an exhausted balance (no retry helps); 429 has no documented reset time; 503 is a documented busy rejection; 500 leaves remote work unknown.
  for(const [status,classification,confirmed] of [[402,'BILLING',true],[429,'RATE_LIMIT',true],[401,'AUTH',true],[422,'UPSTREAM',true],[400,'UPSTREAM',true],
    [503,'UPSTREAM',true],[500,'UPSTREAM',false],[502,'UPSTREAM',false]] as const){
    const server=await serveTls((_req,res)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end('{"error":{"message":"synthetic","type":"synthetic_error"}}');});
    try{
      const options={plan:{...plan(),endpoint:server.endpoint},prepared:prepareChatRequest(DEEPSEEK_ROUTE,input(),profile(),plan()),credential:secret,guard:new SecretGuard(),
        signal:new AbortController().signal,onDispatch:()=>{},decoder:decoder(),httpErrors:DEEPSEEK_ROUTE.httpErrors,testCa};
      if(!confirmed){
        await assert.rejects(postLiveSse(options),{errorClass:classification,exitCode:4,attemptOutcome:'unknown'});
      }else{
        const result=await postLiveSse(options);
        assert.equal(result.error?.class,classification);assert.equal(result.error?.retry_at,null);assert.equal(result.transport_evidence?.http_status,status);
      }
      assert.equal(server.requests.length,1);
    }finally{await server.close();}
  }
});

async function liveTurn(handler:(index:number)=>{status:number;body:string},turns=1){
  const directory=mkdtempSync(join(tmpdir(),'quizs-deepseek-core-')),guard=new SecretGuard(),events:QuizsEvent[]=[],bodies:string[]=[];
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
    const results:{exit:number;result:QuizsEvent}[]=[];
    for(let turn=0;turn<turns;turn++){
      const sessionId=turn===0?'deepseek':'deepseek-'+turn;
      const exit=await runTurn({store,permits,provider,sessionId,prompt:'synthetic task',system:'synthetic role',initialFiles:{a:'original'},tools:['read','write'],
        cwd:join(directory,'stage-'+turn),readonlyRoot:join(directory,'readonly'),model:'deepseek-flash',thinking:'high',deadline:Date.now()+10000,testMode:true,
        qualification:true,onEvent:async event=>{events.push(event);}});
      results.push({exit,result:events.at(-1)!});
    }
    const permitScope=digest('provider-permit-scope',{provider:'deepseek-api',scope:DEEPSEEK_CONCURRENCY_SCOPE});
    return {...results[0]!,next:results.slice(1),bodies,session:store.session('deepseek'),external:provider.externalRequests,permits:permits.inspect(permitScope)};
  }finally{provider.close();permits.close();store.close();await server.close();
    assert.ok(directory.startsWith(join(tmpdir(),'quizs-deepseek-core-')));rmSync(directory,{recursive:true,force:true});}
}

test('DeepSeek live core runs a tool turn, replays reasoning_content and totals cache-inclusive usage', async()=>{
  const tool=chunk({role:'assistant',content:null,reasoning_content:'先写文件'})+
    chunk({tool_calls:[{index:0,id:'call_0',type:'function',function:{name:'write',arguments:''}}]})+
    chunk({tool_calls:[{index:0,function:{arguments:'{"path":"a","content":"changed"}'}}]})+chunk({content:''},'tool_calls',usage(100,64,20,5))+done;
  const answer=chunk({role:'assistant',content:null,reasoning_content:'完成'})+chunk({content:'done'})+chunk({content:''},'stop',usage(150,128,5,1))+done;
  const s=await liveTurn(index=>({status:200,body:index===1?tool:answer}));
  assert.equal(s.exit,0);assert.equal(s.result.final_text,'done');assert.equal(s.bodies.length,2);assert.equal(s.external,0);
  const second=JSON.parse(s.bodies[1]!);
  assert.deepEqual(second.thinking,{type:'enabled'});assert.equal(second.reasoning_effort,'high');
  assert.deepEqual(second.messages[2],{role:'assistant',content:'',reasoning_content:'先写文件',
    tool_calls:[{id:'call_0',type:'function',function:{name:'write',arguments:'{"path":"a","content":"changed"}'}}]});
  assert.equal(second.messages[3].role,'tool');assert.equal(s.session.snapshot.files.a,'changed');
  const totals=s.result.usage as Record<string,unknown>;
  assert.equal(totals.total_input,250);assert.equal(totals.cache_read,192);assert.equal(totals.output,25);
  assert.equal(s.session.snapshot.messages.at(-1)!.continuation?.protocol,'deepseek.chat.v1');
});

test('DeepSeek 429 holds with exit 3 and no reset time; 402 and 500 fail with exit 4', async()=>{
  for(const [status,exit,errorClass] of [[429,3,'RATE_LIMIT'],[402,4,'BILLING'],[500,4,'UPSTREAM'],[503,4,'UPSTREAM']] as const){
    const s=await liveTurn(()=>({status,body:'{"error":{"message":"synthetic","type":"synthetic_error"}}'}));
    assert.equal(s.exit,exit,String(status));assert.equal(s.result.exit_code,exit);assert.equal(s.result.error_class,errorClass);
    assert.equal(s.bodies.length,1,'No hidden retry');
    if(status===429)assert.equal(s.result.retry_at,null);
  }
});

test('DeepSeek 503 releases the only provider permit for the next turn while 500 keeps it unknown_remote', async()=>{
  const answer=chunk({role:'assistant',content:null,reasoning_content:'完成'})+chunk({content:'done'})+chunk({content:''},'stop',usage(50,0,5,1))+done;
  const busyBody='{"error":{"message":"Server is busy","type":"service_unavailable_error"}}';
  const busy=await liveTurn(index=>index===1?{status:503,body:busyBody}:{status:200,body:answer},2);
  assert.equal(busy.exit,4);assert.equal(busy.result.error_class,'UPSTREAM');assert.equal(busy.result.stop_reason,'UPSTREAM_ERROR');
  assert.equal(busy.result.retry_at,null);assert.equal(busy.result.http_status,undefined,'A confirmed rejection is a provider result, not an unknown transport outcome');
  assert.equal(busy.next[0]!.exit,0,'The next turn must not wait on a permit left by the 503');assert.equal(busy.next[0]!.result.final_text,'done');
  assert.equal(busy.bodies.length,2);assert.deepEqual(busy.permits.counts,{queued:0,held:0,dispatched:0,unknown_remote:0});
  const unknown=await liveTurn(()=>({status:500,body:'{"error":{"message":"synthetic","type":"synthetic_error"}}'}),2);
  assert.equal(unknown.exit,4);assert.equal(unknown.result.error_class,'UPSTREAM');assert.equal(unknown.result.http_status,500);
  assert.equal(unknown.next[0]!.exit,5);assert.equal(unknown.next[0]!.result.error_class,'QUEUE_TIMEOUT');assert.equal(unknown.bodies.length,1);
  assert.equal(unknown.permits.counts.unknown_remote,1);assert.equal(unknown.permits.occupied,1);
});
