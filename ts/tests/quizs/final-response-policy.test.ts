import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {assertLivePlan,livePlanDigest} from '@themis/quizs-providers/live-plan';
import {makeStepFunProfile,prepareStepFunRequest,stepFunBinding} from '@themis/quizs-providers/stepfun';
import {assertQualification,issueQualification} from '@themis/quizs-providers/qualification';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {syntheticCertificateEvidence} from './helpers/qualification.ts';
import {FINAL_RESPONSE_MESSAGE,isFinalResponseRequest,FENCED_JSON_FINAL_POLICY,fencedFinalPhase,fencedFinalDecision,validateFencedJsonFinal,
  FENCED_FINAL_MESSAGE,FENCED_REPAIR_MESSAGE,fencedFinalControlMessage,assertFinalResponsePayload} from '@themis/quizs-providers/final-response';

const parent={...sampleLivePlan(),window_policy:'observe_qualification' as const};
const worker={...parent,purpose:'qualified' as const,window_policy:'accept_unverified_window' as const};
const policy={...worker,final_response_policy:'last_request_without_tools' as const};
const profile=makeStepFunProfile({accountPartition:parent.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
const secret='public-final-response-certificate-fixture';

test('fenced JSON final policy is an explicit bounded text contract', ()=>{
  const fenced={...worker,final_response_policy:'fenced_json_final_once_v1',max_requests:2,max_attempts:2};
  assert.doesNotThrow(()=>assertLivePlan(fenced));
  for(const invalid of [{...fenced,max_requests:1},{...fenced,response_format:{type:'json_object'}},
    {...fenced,purpose:'qualification',window_policy:'observe_qualification'}])assert.throws(()=>assertLivePlan(invalid),{errorClass:'LIVE_PLAN'});
});

test('fenced JSON validates the whole output and keeps inline backticks inside JSON strings', ()=>{
  for(const value of ['```json\n{"ok":true}\n```',' \r\n```json\r\n{"quote":"inline ``` is content","text":"中文"}\r\n```\t',
    '```json\n[1,null,"x"]\n```'])assert.equal(validateFencedJsonFinal(value),true,value);
  for(const value of ['{"ok":true}','prefix\n```json\n{}\n```','```json\n{}\n```\npostscript','```json\n{}\n```\n```json\n{}\n```',
    '```json\n{"incomplete":\n```','```json\n\n```','```JSON\n{}\n```','```json {} ```','\u00a0```json\n{}\n```'])assert.equal(validateFencedJsonFinal(value),false,value);
});

test('fenced JSON reserves a draft and at most one repair without expanding any finite cap through forty-eight', ()=>{
  for(let maximum=2;maximum<=48;maximum++){
    const phases=Array.from({length:maximum-1},(_,index)=>fencedFinalPhase(index+1,maximum,false));
    assert.equal(phases.filter(phase=>phase==='draft').length,1);assert.equal(phases.at(-1),'draft');
    assert.equal(phases.filter(phase=>phase==='tools').length,maximum-2);
    for(let draft=1;draft<maximum;draft++)assert.equal(fencedFinalPhase(draft+1,maximum,true),'repair');
  }
  assert.equal(fencedFinalControlMessage('draft'),FENCED_FINAL_MESSAGE);assert.equal(fencedFinalControlMessage('repair'),FENCED_REPAIR_MESSAGE);
  assert.doesNotThrow(()=>assertFinalResponsePayload({messages:[FENCED_REPAIR_MESSAGE],tools:[]},'CHECK',FENCED_REPAIR_MESSAGE));
  assert.throws(()=>assertFinalResponsePayload({messages:[FENCED_FINAL_MESSAGE],tools:[]},'CHECK',FENCED_REPAIR_MESSAGE),{errorClass:'CHECK'});
  assert.throws(()=>assertFinalResponsePayload({messages:[FENCED_REPAIR_MESSAGE],tools:[{}]},'CHECK',FENCED_REPAIR_MESSAGE),{errorClass:'CHECK'});
});

test('fenced JSON text route keeps the qualified capability while binding a different plan and continuation', ()=>{
  const fenced={...worker,final_response_policy:FENCED_JSON_FINAL_POLICY,max_requests:2,max_attempts:2};
  const certificate=issueQualification(profile,parent,syntheticCertificateEvidence('node@24.22.1'),secret);
  assert.notEqual(livePlanDigest(policy),livePlanDigest(fenced));assert.notEqual(stepFunBinding(profile,policy),stepFunBinding(profile,fenced));
  assert.doesNotThrow(()=>assertQualification(certificate,profile,fenced,secret,{strict_window:false,confirmed_thinking:false,runtime:'node@24.22.1'}));
});

test('last-response policy is optional and closed, qualified-only, and freezes a different worker plan', ()=>{
  assert.doesNotThrow(()=>assertLivePlan(policy));assert.notEqual(livePlanDigest(worker),livePlanDigest(policy));
  assert.throws(()=>assertLivePlan({...parent,final_response_policy:policy.final_response_policy}),{errorClass:'LIVE_PLAN'});
  for(const value of [null,true,{},'none','last_request_without_tools_extra'])assert.throws(()=>assertLivePlan({...worker,final_response_policy:value}),{errorClass:'LIVE_PLAN'});
});

test('local final-response strategy changes continuation identity while the text-route certificate stays valid', ()=>{
  const certificate=issueQualification(profile,parent,syntheticCertificateEvidence('node@24.22.1'),secret);
  assert.notEqual(stepFunBinding(profile,worker),stepFunBinding(profile,policy));
  assert.doesNotThrow(()=>assertQualification(certificate,profile,policy,secret,{strict_window:false,confirmed_thinking:false,runtime:'node@24.22.1'}));
});

test('local final-response policy is never passed to the provider as an unknown API field', ()=>{
  const request=prepareStepFunRequest({model:policy.model,system:'Preserve the requested output format.',messages:[{role:'user',content:'Inspect sources.'}],
    tools:[],thinking:'low',output_limit_bytes:65536,stable_prefix_digest:'a'.repeat(64)},profile,policy);
  assert.equal(Object.hasOwn(JSON.parse(request.body),'final_response_policy'),false);
});

test('actual shared predicate selects exactly one last request for each frozen finite limit through forty-eight', ()=>{
  assert.equal(FINAL_RESPONSE_MESSAGE.content.includes('unknown'),false);
  for(let maximum=1;maximum<=48;maximum++){
    const enabled={...policy,max_requests:maximum,max_attempts:maximum};
    for(let ordinal=1;ordinal<=maximum+1;ordinal++){
      assert.equal(isFinalResponseRequest(enabled,ordinal),ordinal===maximum);
      const {final_response_policy:_,...withoutPolicy}=enabled;
      assert.equal(isFinalResponseRequest(withoutPolicy,ordinal),false);
    }
  }
});

test('native assistant continuation from a different local policy is rejected before serialization', ()=>{
  assert.throws(()=>prepareStepFunRequest({model:policy.model,system:'Role',messages:[{role:'user',content:'Task'},
    {role:'assistant',content:'prior',continuation:{binding_digest:stepFunBinding(profile,worker),protocol:'stepfun.chat.v1',message:{role:'assistant',content:'prior'}}}],
    tools:[],thinking:'low',output_limit_bytes:65536,stable_prefix_digest:'a'.repeat(64)},profile,policy),{errorClass:'CONTINUATION_BINDING'});
});

test('fenced time reserve is qualified-only, finite, plan-bound and never a provider API field', ()=>{
  const timed={...worker,final_response_policy:FENCED_JSON_FINAL_POLICY,final_response_reserve_ms:3000};
  assert.doesNotThrow(()=>assertLivePlan(timed));
  assert.notEqual(stepFunBinding(profile,timed),stepFunBinding(profile,{...timed,final_response_reserve_ms:3001}));
  assert.notEqual(livePlanDigest(timed),livePlanDigest({...timed,final_response_reserve_ms:3001}));
  const certificate=issueQualification(profile,parent,syntheticCertificateEvidence('node@24.22.1'),secret);
  assert.doesNotThrow(()=>assertQualification(certificate,profile,timed,secret,{strict_window:false,confirmed_thinking:false,runtime:'node@24.22.1'}));
  for(const value of [0,-1,1.5,timed.turn_timeout_ms,timed.turn_timeout_ms+1,null])assert.throws(()=>assertLivePlan({...timed,final_response_reserve_ms:value}),{errorClass:'LIVE_PLAN'});
  assert.throws(()=>assertLivePlan({...timed,final_response_policy:undefined}),{errorClass:'LIVE_PLAN'});
  const request=prepareStepFunRequest({model:timed.model,system:'Role',messages:[{role:'user',content:'Task'}],tools:[],thinking:'low',output_limit_bytes:65536,stable_prefix_digest:'a'.repeat(64)},profile,timed);
  assert.equal(Object.hasOwn(JSON.parse(request.body),'final_response_reserve_ms'),false);
});
test('shared final-response decision uses inclusive time boundary and repair then count priority', ()=>{
  assert.deepEqual(fencedFinalDecision(2,48,false,300001,300000),{phase:'tools',trigger:'tools',remaining_ms:300001,reserve_ms:300000});
  assert.equal(fencedFinalDecision(2,48,false,300000,300000).trigger,'time_reserve');
  assert.equal(fencedFinalDecision(2,48,false,299999,300000).phase,'draft');
  assert.equal(fencedFinalDecision(47,48,false,300000,300000).trigger,'request_limit');
  assert.equal(fencedFinalDecision(47,48,true,300000,300000).trigger,'repair');
  assert.ok(Object.isFrozen(fencedFinalDecision(2,48,false,300000,300000)));
  for(const remaining of [-1,NaN,Infinity,0.5])assert.throws(()=>fencedFinalDecision(1,48,false,remaining,300000),{errorClass:'FINAL_RESPONSE_TIME'});
});
