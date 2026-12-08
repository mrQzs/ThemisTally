import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {makeStepFunProfile,prepareStepFunRequest,stepFunBinding,validateStepFunPrepared} from '@themis/quizs-providers/stepfun';
import {assertProviderProfile} from '@themis/quizs-contracts/profile-schema';
import type {ProviderInput} from '@themis/quizs-contracts/provider';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {canonicalJson,byteDigest,digest} from '@themis/quizs-base/encoding';
const plan=sampleLivePlan();
const profile=()=>makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
const input=():ProviderInput=>({model:'step-5',system:'Synthetic fixture.',messages:[{role:'user',content:'你好'}],
  tools:[{name:'read',description:'Read a simulated file.',effect:'read',schema:{type:'object',properties:{path:{type:'string'}},required:['path'],additionalProperties:false}}],
  thinking:'low',output_limit_bytes:65536,stable_prefix_digest:'b'.repeat(64)});

test('StepFun profile declares measured boundaries and never claims strict token counting or confirmed thinking', ()=>{
  const value=profile();assertProviderProfile(value);
  assert.equal(value.test_only,false);assert.equal(value.capabilities.strict_window,false);
  assert.equal(value.thinking_confirmation,'unreported');assert.equal(value.output_limit_tokens,64000);
  assert.equal(value.context_limit_tokens,1000000);assert.equal(value.billing,'step_plan_credits');
  assert.throws(()=>assertProviderProfile({...value,endpoint:'https://api.stepfun.ai/step_plan/v1/chat/completions'}),{errorClass:'PROFILE_SCHEMA'});
  assert.throws(()=>assertProviderProfile({...value,valid_until:value.verified_at}),{errorClass:'PROFILE_SCHEMA'});
});

test('StepFun native request freezes exact wire bytes, explicit output limit and native tool schema', ()=>{
  const prepared=prepareStepFunRequest(input(),profile(),plan),body=JSON.parse(prepared.body);
  assert.equal(body.max_tokens,1024);assert.equal(body.reasoning_effort,'low');assert.equal(body.reasoning_format,'deepseek-style');
  assert.deepEqual(body.stream_options,{include_usage:true});assert.equal(body.stream,true);
  assert.deepEqual(body.messages,[{role:'system',content:'Synthetic fixture.'},{role:'user',content:'你好'}]);
  assert.deepEqual(body.tools,[{type:'function',function:{name:'read',description:input().tools[0]!.description,parameters:input().tools[0]!.schema}}]);
  assert.equal(prepared.body_digest,byteDigest(Buffer.from(prepared.body)));assert.equal(prepared.count.value,Buffer.byteLength(prepared.body));
  assert.equal(prepared.enforced_output_limit,1024);assert.equal(prepared.output_limit_unit,'tokens');
  validateStepFunPrepared(prepared,profile(),plan);assert.ok(Object.isFrozen(prepared));
});

test('16384 native output cap reaches final wire and cannot be changed by rehashing a prepared body', ()=>{
  const target={...plan,max_output_tokens:16384,max_response_bytes:4194304};
  const prepared=prepareStepFunRequest({...input(),output_limit_bytes:4194304},profile(),target);
  assert.equal(JSON.parse(prepared.body).max_tokens,16384);assert.equal(prepared.response_byte_limit,4194304);
  validateStepFunPrepared(prepared,profile(),target);
  for(const max_tokens of [8192,16385]){
    const native={...JSON.parse(prepared.body),max_tokens},body=canonicalJson(native),hash=byteDigest(Buffer.from(body));
    const changed={...prepared,body,body_digest:hash,native_digest:digest('native-payload',native),count:{...prepared.count,value:Buffer.byteLength(body),input_digest:hash}};
    assert.throws(()=>validateStepFunPrepared(changed,profile(),target),{errorClass:'PREPARED_MISMATCH'});
  }
});

test('opaque assistant state and tool results survive exact native replay only in their original binding', ()=>{
  const base=input(),p=profile();const native={role:'assistant',content:'',reasoning_content:'保留 reasoning <signature> 合成状态',
    tool_calls:[{id:'c1',type:'function',function:{name:'read',arguments:'{"path":"a.txt"}'}}]};
  const continued={...base,messages:[...base.messages,{role:'assistant' as const,content:'',tool_calls:[{id:'c1',name:'read',arguments:'{"path":"a.txt"}'}],
    continuation:{binding_digest:stepFunBinding(p,plan),protocol:'stepfun.chat.v1' as const,message:native}},
    {role:'tool' as const,content:'file data',call_id:'c1'}]};
  const body=JSON.parse(prepareStepFunRequest(continued,p,plan).body);
  assert.equal(canonicalJson(body.messages[2]),canonicalJson(native));assert.deepEqual(body.messages[3],{role:'tool',tool_call_id:'c1',content:'file data'});
  for(const next of [{...plan,account_partition:'c'.repeat(64)},{...plan,credential_ref:'quizs:provider:other'}]){
    assert.throws(()=>prepareStepFunRequest(continued,p,next),{errorClass:'CONTINUATION_BINDING'});
  }
  const altered=structuredClone(continued);altered.messages[1]!.content='changed';
  assert.throws(()=>prepareStepFunRequest(altered,p,plan),{errorClass:'CONTINUATION_MISMATCH'});
  const dropped=structuredClone(continued);delete dropped.messages[1]!.continuation;
  assert.throws(()=>prepareStepFunRequest(dropped,p,plan),{errorClass:'CONTINUATION_REQUIRED'});
});

test('wrong route, thinking, identity, expired profile and modified prepared limits are rejected', ()=>{
  for(const value of [{...input(),thinking:'off' as const},{...input(),model:'other'},{...input(),output_limit_bytes:0}]){
    assert.throws(()=>prepareStepFunRequest(value,profile(),plan));
  }
  assert.throws(()=>prepareStepFunRequest(input(),profile(),{...plan,endpoint:'https://api.stepfun.com/v1/chat/completions'}),{errorClass:'ROUTE_BINDING'});
  assert.throws(()=>prepareStepFunRequest(input(),{...profile(),valid_until:'2026-10-25T00:00:00.001Z'},plan),{errorClass:'PROFILE_EXPIRED'});
  const p=profile(),request=prepareStepFunRequest(input(),p,plan);
  assert.throws(()=>validateStepFunPrepared({...request,enforced_output_limit:2048},p,plan),{errorClass:'PREPARED_MISMATCH'});
  const {output_limit_unit:_,...withoutUnit}=request;
  assert.throws(()=>validateStepFunPrepared(withoutUnit,p,plan),{errorClass:'PREPARED_MISMATCH'});
  assert.throws(()=>validateStepFunPrepared(request,p,{...plan,max_output_tokens:1}),{errorClass:'PREPARED_MISMATCH'});
});
