import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {assertLivePlan,livePlanDigest} from '@themis/quizs-providers/live-plan';
import {makeStepFunProfile,prepareStepFunRequest,validateStepFunPrepared,stepFunBinding} from '@themis/quizs-providers/stepfun';
import {issueQualification,assertQualification} from '@themis/quizs-providers/qualification';
import {canonicalJson,byteDigest,digest} from '@themis/quizs-base/encoding';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {syntheticCertificateEvidence} from './helpers/qualification.ts';
import type {ProviderInput} from '@themis/quizs-contracts/provider';

const text=sampleLivePlan(),json={...text,response_format:{type:'json_object' as const}};
const profile=makeStepFunProfile({accountPartition:text.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
const input:ProviderInput={model:text.model,system:'Return only the requested JSON object.',messages:[{role:'user',content:'Return {"ok":true}.'}],
  tools:[],thinking:'low',output_limit_bytes:65536,stable_prefix_digest:'a'.repeat(64)};
const requirements={strict_window:false,confirmed_thinking:false,runtime:'node@24.22.1'};
const secret='public-json-qualification-fixture-key';

test('optional frozen JSON mode is closed and changes the approved plan digest', ()=>{
  assert.doesNotThrow(()=>assertLivePlan(json));
  assert.notEqual(livePlanDigest(text),livePlanDigest(json));
  for(const response_format of [null,'json_object',{}, {type:'text'},{type:'json_schema'}, {type:'json_object',strict:true}]){
    assert.throws(()=>assertLivePlan({...text,response_format}),{errorClass:'LIVE_PLAN'});
  }
});

test('JSON mode enters actual native bytes; text requests retain their original contract', ()=>{
  const original=prepareStepFunRequest(input,profile,text),prepared=prepareStepFunRequest(input,profile,json);
  assert.equal(Object.hasOwn(JSON.parse(original.body),'response_format'),false);
  assert.deepEqual(JSON.parse(prepared.body).response_format,{type:'json_object'});
  assert.notEqual(prepared.body_digest,original.body_digest);
  assert.equal(prepared.count.value,Buffer.byteLength(prepared.body));
  assert.doesNotThrow(()=>validateStepFunPrepared(prepared,profile,json));
  assert.throws(()=>validateStepFunPrepared(prepared,profile,text),{errorClass:'PREPARED_MISMATCH'});
});

test('rehashed mode removal, nested unknown field and top-level injection cannot bypass the prepared gate', ()=>{
  const prepared=prepareStepFunRequest(input,profile,json);
  for(const alter of [(body:Record<string,unknown>)=>{delete body.response_format;},
    (body:Record<string,unknown>)=>{body.response_format={type:'json_object',unexpected:true};},
    (body:Record<string,unknown>)=>{body.unapproved_option=true;}]){
    const native=JSON.parse(prepared.body);alter(native);const body=canonicalJson(native),hash=byteDigest(Buffer.from(body));
    const changed={...prepared,body,body_digest:hash,native_digest:digest('native-payload',native),count:{...prepared.count,value:Buffer.byteLength(body),input_digest:hash}};
    assert.throws(()=>validateStepFunPrepared(changed,profile,json),{errorClass:'PREPARED_MISMATCH'});
  }
});

test('existing locally sealed text qualification cannot enable JSON mode', ()=>{
  const certificate=issueQualification(profile,text,syntheticCertificateEvidence('node@24.22.1'),secret);
  assert.doesNotThrow(()=>assertQualification(certificate,profile,text,secret,requirements));
  assert.throws(()=>assertQualification(certificate,profile,json,secret,requirements),{errorClass:'QUALIFICATION_CAPABILITY'});
});

test('native continuations cannot switch frozen output modes', ()=>{
  assert.notEqual(stepFunBinding(profile,text),stepFunBinding(profile,json));
  const history={...input,messages:[...input.messages,{role:'assistant' as const,content:'{}',
    continuation:{binding_digest:stepFunBinding(profile,text),protocol:'stepfun.chat.v1' as const,message:{role:'assistant',content:'{}'}}}]};
  assert.throws(()=>prepareStepFunRequest(history,profile,json),{errorClass:'CONTINUATION_BINDING'});
});
