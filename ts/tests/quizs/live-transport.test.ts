import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {byteDigest,digest} from '@themis/quizs-base/encoding';
import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import {QuizsError} from '@themis/quizs-contracts';
import {ProviderFailure} from '@themis/quizs-contracts/provider';
import type {PreparedRequest} from '@themis/quizs-contracts/provider';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import {budgetLimitsForPlan} from '@themis/quizs-providers/live-plan';
import {SseResponseDecoder} from '@themis/quizs-providers/sse-response';
import {StepFunDecoder} from '@themis/quizs-providers/stepfun-protocol';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {serveTls,testCa} from './helpers/tls-server.ts';
import {sseHeaders,start,end,event} from './helpers/http-server.ts';

const credential='synthetic-fixture-credential-123456789';
function prepared(body='{"hello":"界"}',limit=65536):PreparedRequest{
  const hash=byteDigest(Buffer.from(body));
  return {body,body_digest:hash,ir_digest:hash,native_digest:hash,profile_digest:hash,stable_prefix_digest:hash,
    count:{kind:'exact',unit:'http_body_bytes',value:Buffer.byteLength(body),input_digest:hash},response_byte_limit:limit,
    enforced_output_limit:1024,wire_observability:'captured'};
}
function options(endpoint:string){return {plan:sampleLivePlan(endpoint),prepared:prepared(),credential,guard:new SecretGuard(),
  signal:new AbortController().signal,onDispatch:()=>{},decoder:new SseResponseDecoder(65536),testCa};}

test('real TLS sends frozen UTF-8 bytes once with bearer auth, bounded evidence and no secret publication', async()=>{
  const server=await serveTls((_req,res)=>{sseHeaders(res);res.end(start()+event('text_delta',{text:'ok'})+end());});
  try{
    let dispatches=0;const input=options(server.endpoint);input.onDispatch=()=>{dispatches++;};
    const result=await postLiveSse(input);
    assert.equal(result.text,'ok');assert.equal(dispatches,1);assert.equal(server.requests.length,1);
    assert.equal(server.requests[0]!.body,input.prepared.body);assert.equal(server.requests[0]!.headers.authorization,`Bearer ${credential}`);
    assert.equal(Number(server.requests[0]!.headers['content-length']),Buffer.byteLength(input.prepared.body));
    assert.equal(result.transport_evidence?.sent_body_digest,input.prepared.body_digest);
    assert.equal(result.transport_evidence?.protocol_completed,true);assert.ok(!JSON.stringify(result).includes(credential));
  }finally{await server.close();}
});

test('system CA and hostname checks cannot be bypassed', async()=>{
  for(const wrongName of [false,true]){
    const server=await serveTls((_req,res)=>{res.end();},wrongName);
    try{
      const input=options(server.endpoint);if(wrongName)input.testCa=server.ca;else delete (input as {testCa?:string}).testCa;
      await assert.rejects(postLiveSse(input),{errorClass:'UPSTREAM_TLS',attemptOutcome:'unknown'});
      assert.equal(server.requests.length,0);
    }finally{await server.close();}
  }
});

test('persistent admission rejection and pre-cancelled requests produce zero service requests', async()=>{
  const server=await serveTls((_req,res)=>{sseHeaders(res);res.end(start()+end());});
  const directory=mkdtempSync(join(tmpdir(),'quizs-live-budget-'));
  const plan={...sampleLivePlan(server.endpoint),max_requests:1,max_attempts:1};
  const store=new SpendBudgetStore(directory,budgetLimitsForPlan(plan));
  try{
    store.reserve('r','a',null,prepared().body_digest);store.notSent('a');
    await assert.rejects(postLiveSse({...options(server.endpoint),plan,onDispatch:()=>store.dispatch('a')}),{errorClass:'BUDGET_STATE',attemptOutcome:'not_sent'});
    await assert.rejects(postLiveSse({...options(server.endpoint),signal:AbortSignal.abort()}),{errorClass:'CANCELLED',attemptOutcome:'not_sent'});
    assert.equal(server.requests.length,0);assert.equal(store.attempt('a').state,'not_sent');
  }finally{store.close();await server.close();assert.ok(directory.startsWith(join(tmpdir(),'quizs-live-budget-')));rmSync(directory,{recursive:true,force:true});}
});

test('wire mutation, oversized input and unsafe CA override are rejected before dispatch', async()=>{
  let dispatches=0;
  for(const patch of [{prepared:{...prepared(),body:'tampered'}},{plan:{...sampleLivePlan(),max_input_bytes:1}},
    {prepared:{...prepared(),response_byte_limit:4194305}},{credential:'bad\r\nheader'}]){
    await assert.rejects(postLiveSse({...options('https://127.0.0.1:1/turn'),...patch,onDispatch:()=>{dispatches++;}}));
  }
  await assert.rejects(postLiveSse({...options('https://api.stepfun.com/step_plan/v1/chat/completions'),onDispatch:()=>{dispatches++;}}),{errorClass:'TLS_TEST_ONLY'});
  assert.equal(dispatches,0);
});

test('redirects are refused without following Location or retrying', async()=>{
  const target=await serveTls((_req,res)=>{res.end();});
  const source=await serveTls((_req,res)=>{res.writeHead(302,{Location:target.endpoint});res.end();});
  try{
    await assert.rejects(postLiveSse(options(source.endpoint)),{errorClass:'REDIRECT_REFUSED'});
    assert.equal(source.requests.length,1);assert.equal(target.requests.length,0);
  }finally{await source.close();await target.close();}
});

test('HTTP errors retain status and validated retry source without hidden attempts', async()=>{
  for(const [status,classification] of [[401,'AUTH'],[403,'AUTH'],[402,'QUOTA'],[404,'UPSTREAM'],[429,'RATE_LIMIT'],[451,'REFUSAL'],[500,'UPSTREAM'],[504,'TIMEOUT'],[400,'UPSTREAM']] as const){
    const server=await serveTls((_req,res)=>{res.writeHead(status,{'Content-Type':'application/json','Retry-After':status===429?'2':'nonsense'});res.end('{"error":{"message":"synthetic"}}');});
    try{
      if(status===403||status>=500){await assert.rejects(postLiveSse(options(server.endpoint)),{errorClass:classification,attemptOutcome:'unknown'});assert.equal(server.requests.length,1);continue;}
      const result=await postLiveSse(options(server.endpoint));
      assert.equal(result.complete,true);assert.equal(result.error?.class,classification);assert.equal(result.transport_evidence?.http_status,status);
      assert.equal(result.error?.retry_at!==null,status===429);assert.equal(server.requests.length,1);
    }finally{await server.close();}
  }
});

test('bounded HTTPS handles cancellation, total deadline and abrupt response loss', async()=>{
  for(const mode of ['abort','deadline','disconnect'] as const){
    const server=await serveTls((_req,res)=>{sseHeaders(res);res.write(start());if(mode==='disconnect')setTimeout(()=>res.destroy(),5);});
    const controller=new AbortController();const input=options(server.endpoint);
    input.signal=controller.signal;if(mode==='deadline')input.plan.turn_timeout_ms=70;
    try{
      const promise=postLiveSse(input);const rejected=assert.rejects(promise,{errorClass:mode==='abort'?'CANCELLED':mode==='deadline'?'TIMEOUT':'UPSTREAM_CONNECTION'});
      await server.firstRequest;if(mode==='abort')controller.abort();await rejected;assert.equal(server.requests.length,1);
    }finally{await server.close();}
  }
});

test('secret echoed across frames or in an error cannot escape through the result', async()=>{
  for(const error of [false,true]){
    const server=await serveTls((_req,res)=>{
      if(error){res.writeHead(401,{'Content-Type':'application/json'});res.end(JSON.stringify({error:credential}));return;}
      sseHeaders(res);res.write(start()+event('text_delta',{text:credential.slice(0,12)}));res.end(event('text_delta',{text:credential.slice(12)})+end());
    });
    try{await assert.rejects(postLiveSse(options(server.endpoint)),{errorClass:'SECRET_BOUNDARY',exitCode:6});}
    finally{await server.close();}
  }
});

test('response content type, compression, oversized bodies and incomplete streams fail closed', async()=>{
  for(const mode of ['type','gzip','length','body','truncated','invalid-utf8'] as const){
    const server=await serveTls((_req,res)=>{
      res.writeHead(200,{'Content-Type':mode==='type'?'application/json':'text/event-stream',
        ...(mode==='gzip'?{'Content-Encoding':'gzip'}:{}),...(mode==='length'?{'Content-Length':'65537'}:{})});
      res.end(mode==='body'?'x'.repeat(65537):mode==='invalid-utf8'?Buffer.from([255]):mode==='truncated'?start():start()+end());
    });
    try{await assert.rejects(postLiveSse(options(server.endpoint)),{errorClass:mode==='body'||mode==='length'?'RESPONSE_TOO_LARGE':'PROVIDER_FORMAT'});}
    finally{await server.close();}
  }
});

test('real StepFun TLS accepts exactly four MiB independently of usage and rejects the next byte', async()=>{
  const limit=4194304,terminal='data: '+JSON.stringify({id:'bounded-response',model:'step-5',choices:[{index:0,delta:{content:'ok'},finish_reason:'stop'}],
    usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}})+'\n\ndata: [DONE]\n\n';
  for(const mode of ['exact','stream-plus-one','declared-plus-one'] as const){
    const length=limit+(mode==='exact'?0:1),response=':'+ ' '.repeat(length-Buffer.byteLength(terminal)-3)+'\n\n'+terminal;
    assert.equal(Buffer.byteLength(response),length);
    const server=await serveTls((_req,res)=>{
      res.writeHead(200,{'Content-Type':'text/event-stream',...(mode==='declared-plus-one'?{'Content-Length':String(length)}:{})});
      res.write(response.slice(0,limit));res.end(response.slice(limit));
    });
    try{
      let observed=0;const input={...options(server.endpoint),plan:{...sampleLivePlan(server.endpoint),max_response_bytes:limit,max_output_tokens:16384},
        prepared:{...prepared('{"max_tokens":16384}',limit),enforced_output_limit:16384},
        decoder:new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:limit,outputLimitTokens:16384}),
        onObservedResponse(bytes:Uint8Array){observed++;assert.equal(byteDigest(Buffer.from(bytes)),byteDigest(Buffer.from(response)));}};
      if(mode==='exact'){
        const result=await postLiveSse(input);assert.equal(result.complete,true);assert.equal(result.text,'ok');assert.equal(result.usage[0]!.output,1);
        assert.equal(result.transport_evidence!.response_bytes,limit);assert.equal(result.transport_evidence!.protocol_completed,true);assert.equal(observed,1);
      }else{await assert.rejects(postLiveSse(input),{errorClass:'RESPONSE_TOO_LARGE',attemptOutcome:'unknown'});assert.equal(observed,0);}
      assert.equal(server.requests.length,1);
    }finally{await server.close();}
  }
});

test('a failed synchronous dispatch callback cannot be replaced with a successful network send', async()=>{
  const server=await serveTls((_req,res)=>{res.end();});
  try{await assert.rejects(postLiveSse({...options(server.endpoint),onDispatch:()=>{throw new QuizsError('BUDGET_EXPIRED','expired',5);}}),
    {errorClass:'BUDGET_EXPIRED',attemptOutcome:'not_sent'});assert.equal(server.requests.length,0);}
  finally{await server.close();}
});

test('dispatch or decoder error details cannot publish the managed credential', async()=>{
  const server=await serveTls((_req,res)=>{sseHeaders(res);res.end(start()+end());});
  try{
    await assert.rejects(postLiveSse({...options(server.endpoint),onDispatch:()=>{throw new QuizsError('BUDGET_STATE',credential,5);}}),{errorClass:'SECRET_BOUNDARY',exitCode:6});
    await assert.rejects(postLiveSse({...options(server.endpoint),decoder:{feed(){throw new QuizsError('PROVIDER_FORMAT','bad frame',4,{leak:credential});},finish(){throw new Error('unreachable');}}}),{errorClass:'SECRET_BOUNDARY',exitCode:6});
  }finally{await server.close();}
});

test('a complete HTTP gateway-error body does not prove the remote generation has ended', async()=>{
  const server=await serveTls((_req,res)=>{res.writeHead(504,{'Content-Type':'application/json'});res.end('{"error":"gateway timeout"}');});
  try{await assert.rejects(postLiveSse(options(server.endpoint)),{errorClass:'TIMEOUT',attemptOutcome:'unknown'});assert.equal(server.requests.length,1);}
  finally{await server.close();}
});

test('undocumented HTTP statuses retain remote uncertainty and complete transport, code and retry evidence', async()=>{
  const retryAt='2030-01-01T00:00:00.000Z';
  for(const status of [499,418,422,201,403,408,500,503,504]){
    const code=`synthetic_status_${status}`,body=JSON.stringify({error:{code,message:'synthetic completed HTTP body'}});
    const server=await serveTls((_req,res)=>{res.writeHead(status,{'Content-Type':'application/json','Retry-After':new Date(retryAt).toUTCString()});res.end(body);});
    let dispatches=0;const input=options(server.endpoint);input.onDispatch=()=>{dispatches++;};
    try{
      await assert.rejects(postLiveSse(input),(error:unknown)=>{
        assert.ok(error instanceof ProviderFailure);
        assert.equal(error.attemptOutcome,'unknown');assert.equal(error.exitCode,4);
        assert.equal(error.errorClass,status===403?'AUTH':status===408||status===504?'TIMEOUT':'UPSTREAM');
        assert.deepEqual(error.details,{http_status:status,provider_code:code,retry_at:retryAt,retry_at_source:'http_header'});
        assert.deepEqual(error.transportEvidence,{transport:'https_sse',endpoint_digest:digest('endpoint',server.endpoint),
          sent_body_digest:input.prepared.body_digest,response_body_digest:byteDigest(Buffer.from(body)),response_bytes:Buffer.byteLength(body),
          http_status:status,protocol_completed:false});
        assert.ok(!JSON.stringify(error).includes(credential));return true;
      });
      assert.equal(dispatches,1);assert.equal(server.requests.length,1);
    }finally{await server.close();}
  }
});

test('documented StepFun quota identifiers and moderation status are distinct from rate limits', async()=>{
  for(const [status,code,expected] of [[429,'project_credit_limit_exceeded','QUOTA'],[429,'member_project_credit_limit_exceeded','QUOTA'],
    [402,'insufficient_credit','QUOTA'],[429,'unknown_new_identifier','RATE_LIMIT'],[451,'content_rejected','REFUSAL']] as const){
    const server=await serveTls((_req,res)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code,message:'synthetic'}}));});
    try{
      const result=await postLiveSse(options(server.endpoint));assert.equal(result.error?.class,expected);
      assert.equal(result.error?.provider_code,code);assert.equal(result.error?.retry_at,null);assert.equal(result.error?.retry_at_source,'unknown');
    }finally{await server.close();}
  }
});

test('oversized HTTPS response headers are rejected without retry or unbounded buffering', async()=>{
  const server=await serveTls((_req,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream','X-Oversized':'x'.repeat(20000)});res.end(start()+end());});
  try{await assert.rejects(postLiveSse(options(server.endpoint)),{errorClass:'UPSTREAM_CONNECTION',attemptOutcome:'unknown'});assert.equal(server.requests.length,1);}
  finally{await server.close();}
});
