import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {SessionStore} from '@themis/quizs-base/store';
import {verifyBackup,restoreBackup} from '@themis/quizs-base/backup';
import {parseJson} from '@themis/quizs-base/encoding';
import {StepFunDecoder} from '@themis/quizs-providers/stepfun-protocol';
import {assertLivePlan} from '@themis/quizs-providers/live-plan';
import {prepareStepFunRequest,validateStepFunPrepared,makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import {issueQualification,assertQualification,qualificationRuntime} from '@themis/quizs-providers/qualification';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {syntheticCertificateEvidence} from './helpers/qualification.ts';
import {fixtureSnapshot} from './helpers/fixture-state.ts';
import {canonicalJson,digest,byteDigest} from '@themis/quizs-base/encoding';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {runTurn} from '@themis/quizs-core/turn';
import {StepFunProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import type {QuizsEvent} from '@themis/quizs-contracts';
import {assertQuizsEvent} from '@themis/quizs-contracts/events-schema';
import {serveTls,testCa} from './helpers/tls-server.ts';

const M4=4*1024*1024,M8=8*1024*1024;

test('explicit 8 MiB JSON parser preserves 4 MiB default and strict duplicate rejection', ()=>{
  const text='"'+'x'.repeat(M8-2)+'"';
  assert.throws(()=>parseJson(text),/4 MiB/);
  assert.equal((parseJson(text,M8) as string).length,M8-2);
  assert.throws(()=>parseJson(text+' ',M8),/8 MiB/);
  const escaped='[\"'+'\\n'.repeat((M8-4)/2)+'\"]';assert.equal((parseJson(escaped,M8) as string[])[0]!.length,(M8-4)/2);
  for(const limit of [0,NaN,M8+1])assert.throws(()=>parseJson('{}',limit),/limit/i);
  assert.throws(()=>parseJson('{"padding":"'+'x'.repeat(M4)+'","a":1,"a":2}',M8),/duplicate/i);
});

test('explicit 8 MiB store preserves default4, exact boundary and oversized rejection', ()=>{
  const root=mkdtempSync(join(tmpdir(),'quizs-output-object-'));let ordinary:SessionStore|undefined,large:SessionStore|undefined;
  try{
    ordinary=new SessionStore(join(root,'ordinary'));assert.equal(ordinary.maxObjectBytes,M4);
    assert.throws(()=>ordinary!.putObject('x'.repeat(M4+1)),{errorClass:'OBJECT_BUDGET'});
    large=new SessionStore(join(root,'large'),M8);const text='x'.repeat(M8),ref=large.putObject(text);assert.equal(large.getObject(ref),text);
    assert.throws(()=>large!.putObject(text+'x'),{errorClass:'OBJECT_BUDGET'});
    assert.throws(()=>new SessionStore(join(root,'invalid'),M8+1),{errorClass:'USAGE'});
  }finally{ordinary?.close();large?.close();rmSync(root,{recursive:true,force:true});}
});

test('8 MiB backup verification and restoration retain large JSON snapshots and referenced objects', async()=>{
  const root=mkdtempSync(join(tmpdir(),'quizs-output-backup-'));let source:SessionStore|undefined,reopened:SessionStore|undefined;
  try{
    source=new SessionStore(join(root,'source'),M8);
    const snapshot={...fixtureSnapshot(),messages:[{role:'assistant' as const,content:'s'.repeat(M4/2+1024)},{role:'user' as const,content:'u'.repeat(M4/2+1024)}]};
    source.createSession('large',snapshot);source.claimTurn('large','t',0,2147483647);
    const text='b'.repeat(M8),objectRef=source.putObject(text);
    source.appendEvent('large','t','tool_result',{call_id:'r',effect_status:'completed',object_ref:objectRef,preview:'b',truncated:true,total_bytes:M8});
    const backup=await source.backupTo(join(root,'backup'));assert.equal(backup.max_object_bytes,M8);
    assert.equal((await verifyBackup(join(root,'backup'))).max_object_bytes,M8);
    const restored=await restoreBackup(join(root,'backup'),join(root,'restored'));assert.equal(restored.max_object_bytes,M8);
    reopened=new SessionStore(join(root,'restored'),restored.max_object_bytes);
    assert.deepEqual(reopened.session('large').snapshot,snapshot);assert.equal(reopened.getObject(objectRef),text);
    reopened.recover('large');assert.equal(reopened.session('large').snapshot.messages[0]!.content,snapshot.messages[0]!.content);
  }finally{source?.close();reopened?.close();rmSync(root,{recursive:true,force:true});}
});

test('StepFun decoder accepts explicitly budgeted >4 MiB SSE and retains hard byte rejection', ()=>{
  const text='r'.repeat(M4+1024),chunk={id:'large-fixture',model:'step-5',choices:[{index:0,delta:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:32768,total_tokens:32769}};
  const wire=Buffer.from('data: '+JSON.stringify(chunk)+'\n\ndata: [DONE]\n\n');assert.ok(wire.length>M4&&wire.length<M8);
  const decoder=new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:M8,outputLimitTokens:32768});decoder.feed(wire);assert.equal(decoder.finish().text,text);
  const old=new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:M4,outputLimitTokens:32768});assert.throws(()=>old.feed(wire),{errorClass:'RESPONSE_TOO_LARGE'});
  assert.throws(()=>new StepFunDecoder({bindingDigest:'a'.repeat(64),byteLimit:M8+1,outputLimitTokens:32768}),{errorClass:'USAGE'});
});

test('32k native wire is plan-bound and old16k certificate cannot authorize it', ()=>{
  const previous={...sampleLivePlan(),max_output_tokens:16384,max_response_bytes:M4},target={...previous,max_output_tokens:32768,max_response_bytes:M8,max_object_bytes:M8};
  assertLivePlan(target);assert.throws(()=>assertLivePlan({...target,max_response_bytes:M8+1}),{errorClass:'LIVE_PLAN'});
  const profile=makeStepFunProfile({accountPartition:target.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  const prepared=prepareStepFunRequest({model:target.model,system:'Fixture',messages:[{role:'user',content:'hi'}],tools:[],thinking:'medium',output_limit_bytes:M8,stable_prefix_digest:'b'.repeat(64)},profile,target);
  assert.equal(JSON.parse(prepared.body).max_tokens,32768);assert.equal(prepared.response_byte_limit,M8);validateStepFunPrepared(prepared,profile,target);
  const secret='public-output-cap-certificate-fixture',requirements={strict_window:false,confirmed_thinking:false,runtime:'bun@1.4.2'};
  const old=issueQualification(profile,previous,syntheticCertificateEvidence(),secret);assert.throws(()=>assertQualification(old,profile,target,secret,requirements),{errorClass:'QUALIFICATION_CAPABILITY'});
  const current=issueQualification(profile,target,syntheticCertificateEvidence(),secret);assertQualification(current,profile,target,secret,requirements);
});

test('iterative JSON token scanning retains grammar escapes duplicates and depth semantics', ()=>{
  for(const text of ['{"a\\\"b":"x\\\\y","\\u0061":[true,false,null,-1,1.25e2]}','["\\uD834\\uDD1E","\\t\\r\\n\\b\\f\\/",{"{}[]:,":""}]']){
    assert.deepEqual(parseJson(text,M8),JSON.parse(text));
  }
  for(const text of ['{"a":1,"\\u0061":2}','{"outer":{"a\\\"b":1,"a\\\"b":2}}'])assert.throws(()=>parseJson(text,M8),/Duplicate/);
  for(const text of ['{"a":1,}','[01]','"\\x20"','"unfinished','[true false]'])assert.throws(()=>parseJson(text,M8));
  assert.throws(()=>parseJson('"\\ud800"',M8),/Unicode/);
  assert.deepEqual(parseJson('['.repeat(64)+'0'+']'.repeat(64),M8),JSON.parse('['.repeat(64)+'0'+']'.repeat(64)));
  assert.throws(()=>parseJson('['.repeat(65)+'0'+']'.repeat(65),M8),/64 levels/);
});

for(const finish of ['stop','length'] as const)test(`quizs real local TLS pipeline sends32k and retains >4MiB ${finish} response evidence`, async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-output-wire-')),secret='public-output-budget-local-tls-fixture',guard=new SecretGuard();
  let store:SessionStore|undefined=new SessionStore(join(directory,'sessions'),M8,guard),reopened:SessionStore|undefined,provider:StepFunProvider|undefined;
  const state=join(directory,'state'),permits=new ProviderPermitStore(state),events:QuizsEvent[]=[],finalText='local TLS output-budget verified';
  const sse=(': '+ 'p'.repeat(65536)+'\n\n').repeat(64)+'data: '+JSON.stringify({id:'output-cap-local',model:'step-5',
    choices:[{index:0,delta:{role:'assistant',content:finalText},finish_reason:finish}],usage:{prompt_tokens:20,completion_tokens:finish==='length'?32768:5,total_tokens:finish==='length'?32788:25}})+'\n\ndata: [DONE]\n\n';
  const rawBytes=Buffer.byteLength(sse),rawDigest=byteDigest(Buffer.from(sse));assert.ok(rawBytes>M4&&rawBytes<M8);
  const server=await serveTls((_request,response)=>{response.setHeader('Content-Type','text/event-stream');response.end(sse);});
  try{
    const plan={...sampleLivePlan(),purpose:'qualified' as const,window_policy:'accept_unverified_window' as const,max_requests:1,max_attempts:1,
      max_output_tokens:32768,max_response_bytes:M8,max_object_bytes:M8,turn_timeout_ms:45000};
    plan.account_partition=credentialPartition(plan.credential_ref,plan.endpoint,secret);
    const profile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
    const certificate=issueQualification(profile,{...plan,purpose:'qualification',window_policy:'observe_qualification'},syntheticCertificateEvidence(qualificationRuntime()),secret);
    const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('fixture read only');},deleteCredential:()=>false}));
    const fileText='hello\n',manifestRef=store.putObject(canonicalJson({schema_version:'quizs.git-read-snapshot.v1',source:{object_format:'sha1',commit_oid:'1'.repeat(40),tree_oid:'2'.repeat(40)},
      entries:[{path:'a.txt',mode:'100644',git_blob_oid:createHash('sha1').update('blob 6\0'+fileText).digest('hex'),byte_length:6,object_ref:store.putObject(fileText)}],total_bytes:6}));
    const transport=async(input:LiveTransportOptions)=>{
      const result=await postLiveSse({...input,plan:{...input.plan,endpoint:server.endpoint},testCa});
      return {...result,transport_evidence:{...result.transport_evidence!,endpoint_digest:digest('endpoint',input.plan.endpoint)}};
    };
    provider=await StepFunProvider.open({plan,profile,stateDirectory:state,vault,guard,mode:'worker',certificate,testMode:true,testTransport:transport});
    const code=await runTurn({store,permits,provider,sessionId:'s',prompt:'Return the verification phrase.',system:'Read only fixture.',tools:[],cwd:directory,
      readonlyRoot:directory,readSnapshot:manifestRef,model:plan.model,thinking:'low',deadline:Date.now()+45000,testMode:true,
      budgets:{max_requests:1,max_response_bytes:M8,max_object_bytes:M8},onEvent:async event=>{events.push(event);}});
    assert.equal(code,finish==='stop'?0:4,JSON.stringify(events.at(-1)));assert.equal(events.at(-1)!.final_text,finish==='stop'?finalText:'');
    if(finish==='length'){
      assert.equal(events.at(-1)!.error_class,'UPSTREAM');assert.equal((events.at(-1)!.error_details as Record<string,unknown>).provider_code,'OUTPUT_TOKEN_LIMIT');
      assert.equal(events.filter(event=>event.type==='request').length,1);assert.equal(provider.budgetSnapshot().attempts,1);
    }
    const init=events.find(event=>event.type==='init')!,request=events.find(event=>event.type==='request')!;
    const initBudgets=init.budgets as Record<string,unknown>,prepared=request.prepared as Record<string,unknown>;
    assert.equal(initBudgets.max_object_bytes,M8);assert.equal(prepared.response_byte_limit,M8);
    assert.throws(()=>assertQuizsEvent({...init,budgets:{...initBudgets,max_object_bytes:M8+1}}),{errorClass:'EVENT_SCHEMA'});
    assert.throws(()=>assertQuizsEvent({...request,prepared:{...prepared,response_byte_limit:M8+1}}),{errorClass:'EVENT_SCHEMA'});
    const observed=events.find(event=>event.type==='transport')!;assert.equal(observed.response_bytes,rawBytes);assert.equal(observed.response_body_digest,rawDigest);assert.equal(observed.protocol_completed,true);
    await store.backupTo(join(directory,'backup'));const restored=await restoreBackup(join(directory,'backup'),join(directory,'restored'));
    reopened=new SessionStore(join(directory,'restored'),restored.max_object_bytes);
    assert.equal(reopened.session('s').snapshot.messages.some(message=>message.content===finalText),finish==='stop');
    const retained=reopened.events('s').find(event=>event.type==='transport')!;assert.equal(retained.response_body_digest,rawDigest);
    assert.equal(server.requests.length,1);assert.equal(JSON.parse(server.requests[0]!.body).max_tokens,32768);
    assert.equal(server.requests[0]!.headers.authorization,'Bearer '+secret);
  }finally{provider?.close();permits.close();store?.close();reopened?.close();await server.close();rmSync(directory,{recursive:true,force:true});}
}, 60000);
