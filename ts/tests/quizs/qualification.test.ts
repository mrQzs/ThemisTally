import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {issueQualification,assertQualification} from '@themis/quizs-providers/qualification';
import type {QualificationEvidence} from '@themis/quizs-providers/qualification';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import {canonicalJson} from '@themis/quizs-base/encoding';
const secret='public-certificate-test-key-123456789';
const plan=sampleLivePlan();
const profile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
function evidence():QualificationEvidence{
  return {manifest_digest:'b'.repeat(64),attempt_ids:['a','b','c','d'],runtimes:['bun@1.4.2'],test_transport:false,
    checks:{identity:{status:'pass',source:'live',attempt_ids:['a']},output_cap:{status:'pass',source:'live',attempt_ids:['b']},
      tool_continuation:{status:'pass',source:'live',attempt_ids:['c']},cross_process_resume:{status:'pass',source:'live',attempt_ids:['d']},
      stream_completion:{status:'pass',source:'live',attempt_ids:['a','b','c','d']},cache:{status:'gap',source:'live',attempt_ids:['a']},
      cache_lease:{status:'not_applicable',source:'official_docs',attempt_ids:[]},errors:{status:'pass',source:'local_tls',attempt_ids:[]}}};
}

test('qualification certificate binds exact profile, implementation, route, account, credential and bounded lifetime', ()=>{
  const certificate=issueQualification(profile,plan,evidence(),secret);
  assertQualification(certificate,profile,plan,secret,{strict_window:false,confirmed_thinking:false,runtime:'bun@1.4.2'});
  assert.equal(certificate.capabilities.strict_window,false);assert.equal(certificate.capabilities.confirmed_thinking,false);
  assert.equal(certificate.capabilities.cache_observed,false);assert.equal(certificate.status,'qualified_with_limits');
  assert.match(certificate.implementation_digest,/^[a-f0-9]{64}$/);assert.ok(certificate.expires_at_ms-certificate.issued_at_ms<=86400000);
  assert.ok(!JSON.stringify(certificate).includes(secret));assert.ok(Object.isFrozen(certificate));
});

test('tampered, expired, wrong-key, wrong-build or differently routed certificates cannot authorize workers', ()=>{
  const certificate=issueQualification(profile,plan,evidence(),secret);
  const requirements={strict_window:false,confirmed_thinking:false,runtime:'bun@1.4.2'};
  for(const value of [{...certificate,manifest_digest:'c'.repeat(64)},{...certificate,capabilities:{...certificate.capabilities,strict_window:true}},
    {...certificate,extra:true},null,[]])assert.throws(()=>assertQualification(value,profile,plan,secret,requirements));
  assert.throws(()=>assertQualification(certificate,profile,plan,secret+'wrong',requirements),{errorClass:'QUALIFICATION_INTEGRITY'});
  assert.throws(()=>assertQualification(certificate,profile,{...plan,account_partition:'c'.repeat(64)},secret,requirements),{errorClass:'QUALIFICATION_BINDING'});
  assert.throws(()=>assertQualification(certificate,{...profile,revision:'other'},plan,secret,requirements),{errorClass:'QUALIFICATION_BINDING'});
  assert.throws(()=>assertQualification(certificate,profile,plan,secret,requirements,certificate.expires_at_ms),{errorClass:'QUALIFICATION_EXPIRED'});
  const changed=structuredClone(certificate);changed.implementation_digest='d'.repeat(64);
  const {mac:_,...body}=changed;
  changed.mac=createHmac('sha256',secret).update('Quizs qualification v1\0').update(canonicalJson(body)).digest('hex');
  assert.throws(()=>assertQualification(changed,profile,plan,secret,requirements),{errorClass:'QUALIFICATION_BINDING'});
});

test('capability gaps remain gates even when the certificate MAC is valid', ()=>{
  const certificate=issueQualification(profile,plan,evidence(),secret);
  for(const needs of [{strict_window:true,confirmed_thinking:false,runtime:'bun@1.4.2'},
    {strict_window:false,confirmed_thinking:true,runtime:'bun@1.4.2'},
    {strict_window:false,confirmed_thinking:false,runtime:'node@24.22.1'}]){
    assert.throws(()=>assertQualification(certificate,profile,plan,secret,needs),{errorClass:'QUALIFICATION_CAPABILITY'});
  }
});

test('a sealed 8192 certificate rejects the new 16384 envelope while a fresh target certificate covers it', ()=>{
  const previous={...plan,max_output_tokens:8192,max_response_bytes:2097152},target={...plan,max_output_tokens:16384,max_response_bytes:4194304};
  const requirements={strict_window:false,confirmed_thinking:false,runtime:'bun@1.4.2'};
  const old=issueQualification(profile,previous,evidence(),secret);
  assert.throws(()=>assertQualification(old,profile,target,secret,requirements),{errorClass:'QUALIFICATION_CAPABILITY'});
  const current=issueQualification(profile,target,evidence(),secret);
  assertQualification(current,profile,target,secret,requirements);
  assert.throws(()=>assertQualification(current,profile,{...target,max_output_tokens:16385},secret,requirements),{errorClass:'QUALIFICATION_CAPABILITY'});
  assert.throws(()=>assertQualification(current,profile,target,secret,requirements,current.expires_at_ms),{errorClass:'QUALIFICATION_EXPIRED'});
});

test('missing, simulated or ungrounded mandatory evidence cannot issue a live certificate', ()=>{
  for(const change of [(e:QualificationEvidence)=>{e.test_transport=true;},(e:QualificationEvidence)=>{e.checks.identity.source='local_tls';},
    (e:QualificationEvidence)=>{e.checks.tool_continuation.status='gap';},(e:QualificationEvidence)=>{e.checks.output_cap.attempt_ids=['not-in-ledger'];},
    (e:QualificationEvidence)=>{e.attempt_ids=[];},(e:QualificationEvidence)=>{delete (e.checks as unknown as Record<string,unknown>).errors;}]){
    const value=evidence();change(value);assert.throws(()=>issueQualification(profile,plan,value,secret),{errorClass:'QUALIFICATION_EVIDENCE'});
  }
});
