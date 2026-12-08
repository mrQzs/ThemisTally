import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import fc from 'fast-check';
import {canonicalJson} from '@themis/quizs-base/encoding';
import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {issueQualification,assertQualification,qualificationRuntime} from '@themis/quizs-providers/qualification';
import type {QualificationCertificate} from '@themis/quizs-providers/qualification';
import {makeStepFunProfile,prepareStepFunRequest,stepFunBinding} from '@themis/quizs-providers/stepfun';
import {StepFunProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {assertLivePlan} from '@themis/quizs-providers/live-plan';
import type {ProviderInput} from '@themis/quizs-contracts/provider';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {syntheticCertificateEvidence} from './helpers/qualification.ts';

// These are public synthetic sentinels, never environment credentials or live evidence.
const secret='public-q1-proof-certificate-key-123456789';
const runtime=qualificationRuntime();
const requirements={strict_window:false,confirmed_thinking:false,runtime};
const now=Date.parse('2030-01-01T00:00:00.000Z');
function fixtures(){
  const plan={...sampleLivePlan(),window_policy:'observe_qualification' as const};
  plan.account_partition=credentialPartition(plan.credential_ref,plan.endpoint,secret);
  const profile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  return {plan,profile};
}
function resign(certificate:QualificationCertificate):QualificationCertificate {
  const {mac:_,...body}=certificate;
  return {...body,mac:createHmac('sha256',secret).update('Quizs qualification v1\0').update(canonicalJson(body)).digest('hex')};
}
function cleanup(directory:string,prefix:string):void {
  const root=resolve(tmpdir()),target=resolve(directory);
  assert.ok(target.startsWith(join(root,prefix))&&target!==root);
  rmSync(target,{recursive:true,force:true});
}

test('Q1 certificate validity is a half-open interval with a 24-hour maximum', ()=>{
  const {plan,profile}=fixtures();
  const certificate=issueQualification(profile,plan,syntheticCertificateEvidence(runtime),secret,now);
  assertQualification(certificate,profile,plan,secret,requirements,certificate.issued_at_ms);
  assertQualification(certificate,profile,plan,secret,requirements,certificate.expires_at_ms-1);
  for(const instant of [certificate.issued_at_ms-1,certificate.expires_at_ms,certificate.expires_at_ms+1]){
    assert.throws(()=>assertQualification(certificate,profile,plan,secret,requirements,instant),{errorClass:'QUALIFICATION_EXPIRED'});
  }
  const tooLong=resign({...certificate,expires_at_ms:certificate.issued_at_ms+86400001});
  assert.throws(()=>assertQualification(tooLong,profile,plan,secret,requirements,now),{errorClass:'QUALIFICATION_EXPIRED'});
});

test('Q1 certificate output and input ceilings independently constrain the next plan', ()=>{
  const {plan,profile}=fixtures();
  const certificate=issueQualification(profile,plan,syntheticCertificateEvidence(runtime),secret,now);
  assertQualification(certificate,profile,{...plan,max_output_tokens:1,max_input_bytes:1},secret,requirements,now);
  for(const changed of [{...plan,max_output_tokens:plan.max_output_tokens+1},{...plan,max_input_bytes:plan.max_input_bytes+1}]){
    assert.throws(()=>assertQualification(certificate,profile,changed,secret,requirements,now),{errorClass:'QUALIFICATION_CAPABILITY'});
  }
});

test('Q1 certificate integrity binds evidence and credential reference even with valid syntax', ()=>{
  const {plan,profile}=fixtures();
  const certificate=issueQualification(profile,plan,syntheticCertificateEvidence(runtime),secret,now);
  const modified=structuredClone(certificate);modified.evidence.checks.cache.status='pass';
  assert.throws(()=>assertQualification(modified,profile,plan,secret,requirements,now),{errorClass:'QUALIFICATION_INTEGRITY'});
  assert.throws(()=>assertQualification(certificate,profile,{...plan,credential_ref:'quizs:provider:other'},secret,requirements,now),{errorClass:'QUALIFICATION_BINDING'});
  const manifestMismatch=resign({...certificate,manifest_digest:'c'.repeat(64)});
  assert.throws(()=>assertQualification(manifestMismatch,profile,plan,secret,requirements,now),{errorClass:'QUALIFICATION_BINDING'});
  // Keep the independently bound route unchanged: changing the current profile
  // would exercise both guards and could hide a missing profile-field check.
  const profileMismatch=resign({...certificate,profile_digest:'c'.repeat(64)});
  assert.throws(()=>assertQualification(profileMismatch,profile,plan,secret,requirements,now),{errorClass:'QUALIFICATION_BINDING'});
});

test('Q1 certificate authority is rechecked after time passes before dispatch', async()=>{
  const {plan,profile}=fixtures(),directory=mkdtempSync(join(tmpdir(),'quizs-q1-authority-'));
  const certificate=issueQualification(profile,plan,syntheticCertificateEvidence(runtime),secret);
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('read only');},deleteCredential:()=>false}));
  let provider:StepFunProvider|undefined,transportCalls=0;
  const realNow=Date.now;
  try{
    provider=await StepFunProvider.open({plan:{...plan,purpose:'qualified',window_policy:'accept_unverified_window'},profile,
      stateDirectory:directory,vault,guard:new SecretGuard(),mode:'worker',certificate,testMode:true,
      testTransport:async()=>{transportCalls++;throw new Error('must not invoke transport');}});
    provider.assertAuthority(false,true,directory);
    Date.now=()=>certificate.expires_at_ms;
    assert.throws(()=>provider!.assertAuthority(false,true,directory),{errorClass:'QUALIFICATION_EXPIRED'});
    assert.equal(transportCalls,0);
  }finally{Date.now=realNow;provider?.close();cleanup(directory,'quizs-q1-authority-');}
});

test('Q1 ordinary workers require explicit context risk acceptance and qualification cannot borrow it', async()=>{
  const {plan,profile}=fixtures(),directory=mkdtempSync(join(tmpdir(),'quizs-q1-window-'));
  const certificate=issueQualification(profile,plan,syntheticCertificateEvidence(runtime),secret);
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('read only');},deleteCredential:()=>false}));
  let mistakenlyOpened:StepFunProvider|undefined;
  try{
    assert.throws(()=>assertLivePlan({...plan,window_policy:'accept_unverified_window'}),{errorClass:'LIVE_PLAN'});
    await assert.rejects(async()=>{
      mistakenlyOpened=await StepFunProvider.open({plan:{...plan,purpose:'qualified',window_policy:'require_verified_bound'},profile,
        stateDirectory:directory,vault,guard:new SecretGuard(),mode:'worker',certificate,testMode:true,
        testTransport:async()=>{throw new Error('must not invoke transport');}});
    },{errorClass:'QUALIFICATION_CAPABILITY'});
  }finally{mistakenlyOpened?.close();cleanup(directory,'quizs-q1-window-');}
});

test('Q1 unbounded money retains independent logical-request and physical-attempt ceilings', ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-q1-counts-'));
  const limits={plan_id:'logical-cap',binding_digest:'a'.repeat(64),max_requests:1,max_attempts:3,
    max_cost_microusd:null,cost_policy:'user_unbounded' as const,expires_at_ms:Date.now()+60000};
  const logical=new SpendBudgetStore(directory,limits);
  const physical=new SpendBudgetStore(directory,{...limits,plan_id:'attempt-cap',max_requests:3,max_attempts:2});
  try{
    logical.reserve('r1','a1',null,'b'.repeat(64));logical.notSent('a1');
    assert.throws(()=>logical.reserve('r2','a2',null,'b'.repeat(64)),{errorClass:'BUDGET_EXHAUSTED'});
    logical.reserve('r1','a2',null,'b'.repeat(64));
    assert.deepEqual([logical.snapshot().requests,logical.snapshot().attempts],[1,2]);
    physical.reserve('r1','a1',null,'b'.repeat(64));physical.notSent('a1');
    physical.reserve('r1','a2',null,'b'.repeat(64));physical.dispatch('a2');physical.unknown('a2');
    assert.throws(()=>physical.reserve('r1','a3',null,'b'.repeat(64)),{errorClass:'BUDGET_EXHAUSTED'});
    assert.deepEqual([physical.snapshot().requests,physical.snapshot().attempts],[1,2]);
    assert.equal(physical.snapshot().spent_microusd,null);assert.equal(physical.snapshot().held_microusd,null);
  }finally{logical.close();physical.close();cleanup(directory,'quizs-q1-counts-');}
});

test('Q1 opaque continuation is bound to the profile revision as well as account and credential', ()=>{
  const {plan,profile}=fixtures();
  const input:ProviderInput={model:plan.model,system:'Synthetic origin test',thinking:'low',tools:[],output_limit_bytes:65536,stable_prefix_digest:'b'.repeat(64),
    messages:[{role:'assistant',content:'safe',continuation:{binding_digest:stepFunBinding(profile,plan),protocol:'stepfun.chat.v1',
      message:{role:'assistant',content:'safe',reasoning_content:'public opaque fixture'}}}]};
  assert.equal(JSON.parse(prepareStepFunRequest(input,profile,plan).body).messages[1].reasoning_content,'public opaque fixture');
  assert.throws(()=>prepareStepFunRequest(input,{...profile,revision:'different-profile-revision'},plan),{errorClass:'CONTINUATION_BINDING'});
});

test('Q1 generated unbounded histories preserve counts, state guards and null money across reopen', ()=>{
  type Entry={logical:string;state:string;cost:string|null;evidence:string|null};
  const operation=fc.record({kind:fc.constantFrom('reserve','dispatch','not_sent','unknown','complete','reconcile','reopen'),
    slot:fc.integer({min:0,max:6}),logical:fc.integer({min:0,max:3}),wire:fc.integer({min:0,max:1}),cost:fc.integer({min:0,max:100})});
  fc.assert(fc.property(fc.array(operation,{minLength:10,maxLength:60}),operations=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-q1-sequences-'));
    const limits={plan_id:'generated',binding_digest:'a'.repeat(64),max_requests:3,max_attempts:5,
      max_cost_microusd:null,cost_policy:'user_unbounded' as const,expires_at_ms:Date.now()+60000};
    let store=new SpendBudgetStore(directory,limits);
    const requests=new Map<string,string>(),attempts=new Map<string,Entry>();
    try{
      for(const op of operations){
        const id=`a${op.slot}`,logical=`r${op.logical}`,wire=String(op.wire).repeat(64),cost=String(op.cost),receipt='c'.repeat(64);
        let expected:string|null=null;
        if(op.kind==='reopen'){store.close();store=new SpendBudgetStore(directory,limits);}
        else{
          const entry=attempts.get(id);
          // Oracle uses per-identity evidence, not the production aggregate columns.
          if(op.kind==='reserve'){
            if(entry)expected='BUDGET_CONFLICT';
            else if(requests.has(logical)&&requests.get(logical)!==wire)expected='BUDGET_BINDING';
            else if((!requests.has(logical)&&requests.size===limits.max_requests)||attempts.size===limits.max_attempts)expected='BUDGET_EXHAUSTED';
            else{requests.set(logical,wire);attempts.set(id,{logical,state:'reserved',cost:null,evidence:null});}
          }else if(!entry)expected='BUDGET_STATE';
          else if(op.kind==='dispatch'){
            if(entry.state!=='reserved')expected='BUDGET_STATE';else entry.state='sent';
          }else if(op.kind==='not_sent'){
            if(!['reserved','not_sent'].includes(entry.state))expected='BUDGET_STATE';else entry.state='not_sent';
          }else if(op.kind==='unknown'){
            if(!['sent','unknown'].includes(entry.state))expected='BUDGET_STATE';else entry.state='unknown';
          }else if(op.kind==='complete'){
            if(entry.state==='complete')expected='BUDGET_CONFLICT';
            else if(!['sent','complete_unknown_cost'].includes(entry.state))expected='BUDGET_STATE';else entry.state='complete_unknown_cost';
          }else{
            if(entry.state==='complete'){
              if(entry.cost!==cost||entry.evidence!==receipt)expected='BUDGET_CONFLICT';
            }else if(!['unknown','complete_unknown_cost'].includes(entry.state))expected='BUDGET_STATE';
            else{entry.state='complete';entry.cost=cost;entry.evidence=receipt;}
          }
          const invoke=()=>{
            if(op.kind==='reserve')store.reserve(logical,id,null,wire);
            else if(op.kind==='dispatch')store.dispatch(id);
            else if(op.kind==='not_sent')store.notSent(id);
            else if(op.kind==='unknown')store.unknown(id);
            else if(op.kind==='complete')store.complete(id,null);
            else store.reconcile(id,cost,receipt);
          };
          if(expected)assert.throws(invoke,{errorClass:expected});else invoke();
        }
        const snapshot=store.snapshot();
        assert.deepEqual([snapshot.requests,snapshot.attempts],[requests.size,attempts.size]);
        assert.equal(snapshot.spent_microusd,null);assert.equal(snapshot.held_microusd,null);assert.equal(snapshot.blocked_reason,null);
        for(const [id,entry] of attempts){
          const actual=store.attempt(id);
          assert.deepEqual([actual.logical_id,actual.state,actual.ceiling_microusd,actual.cost_microusd,actual.evidence_digest],
            [entry.logical,entry.state,null,entry.cost,entry.evidence]);
        }
      }
    }finally{store.close();cleanup(directory,'quizs-q1-sequences-');}
  }),{numRuns:40,seed:20261025});
});
