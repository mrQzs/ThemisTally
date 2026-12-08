import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as qualification from '@themis/quizs-providers/qualification';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {syntheticCertificateEvidence} from './helpers/qualification.ts';
import {livePlanDigest,budgetLimitsForPlan} from '@themis/quizs-providers/live-plan';
import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const parent={...sampleLivePlan(),window_policy:'observe_qualification' as const};
const profile=makeStepFunProfile({accountPartition:parent.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
const secret='public-json-object-certificate-key';
const requirements={strict_window:false,confirmed_thinking:false,runtime:'node@24.22.1'};
function fixture(){
  assert.equal(typeof qualification.makeJsonObjectQualificationPlan,'function','independent JSON child plan factory must exist');
  const plan=qualification.makeJsonObjectQualificationPlan(parent,'json-child');
  const evidence={...syntheticCertificateEvidence('node@24.22.1'),json_object:{status:'pass' as const,source:'live' as const,carrier:'quizs' as const,
    runtimes:['node@24.22.1'],parent_plan:parent,parent_manifest_digest:'c'.repeat(64),plan,attempt_ids:['json-a','json-b','json-c']}};
  return {plan,evidence};
}

test('independent JSON subplan binds the text parent and has its own finite ledger identity', ()=>{
  const {plan}=fixture();assert.equal(Object.hasOwn(parent,'response_format'),false);
  assert.deepEqual(plan.response_format,{type:'json_object'});
  assert.equal(plan.final_response_policy,'json_final_only_v1');
  assert.equal(plan.max_requests,3);assert.equal(plan.max_attempts,3);assert.equal(plan.max_tool_calls,2);
  assert.notEqual(plan.plan_id,parent.plan_id);assert.notEqual(plan.authorization_digest,parent.authorization_digest);
  assert.notEqual(livePlanDigest(plan),livePlanDigest(parent));
  const directory=mkdtempSync(join(tmpdir(),'quizs-json-budget-'));
  const store=new SpendBudgetStore(directory,budgetLimitsForPlan(parent)),child=new SpendBudgetStore(directory,budgetLimitsForPlan(plan));
  try{
    assert.notEqual(store.snapshot().plan_id,child.snapshot().plan_id);
    child.reserve('child-logical','child-physical',null,'e'.repeat(64));
    assert.equal(child.snapshot().attempts,1);assert.equal(store.snapshot().attempts,0);
    assert.throws(()=>new SpendBudgetStore(directory,budgetLimitsForPlan({...plan,max_requests:4,max_attempts:4})),{errorClass:'BUDGET_BINDING'});
  }finally{store.close();child.close();rmSync(directory,{recursive:true,force:true});}
});

test('new local integrity seal grants JSON only for the independently evidenced runtime', ()=>{
  const {evidence}=fixture(),certificate=qualification.issueQualification(profile,parent,evidence,secret);
  assert.equal(certificate.capabilities.json_object,true);
  assert.doesNotThrow(()=>qualification.assertQualification(certificate,profile,{...parent,response_format:{type:'json_object'},final_response_policy:'json_final_only_v1'},secret,requirements));
  assert.throws(()=>qualification.assertQualification(certificate,profile,{...parent,response_format:{type:'json_object'}},secret,requirements),{errorClass:'QUALIFICATION_CAPABILITY'});
  assert.doesNotThrow(()=>qualification.assertQualification(certificate,profile,parent,secret,requirements));
  assert.throws(()=>qualification.assertQualification(certificate,profile,{...parent,response_format:{type:'json_object'},final_response_policy:'json_final_only_v1'},secret,
    {...requirements,runtime:'bun@1.4.2'}),{errorClass:'QUALIFICATION_CAPABILITY'});
});

test('JSON evidence rejects repeated parent attempts, changed child authority, and overstated scope', ()=>{
  for(const alter of [(e:ReturnType<typeof fixture>['evidence'])=>{e.json_object.attempt_ids.pop();},
    (e:ReturnType<typeof fixture>['evidence'])=>{e.json_object.attempt_ids[0]=e.attempt_ids[0]!;},
    (e:ReturnType<typeof fixture>['evidence'])=>{e.json_object.plan.max_requests=4;},
    (e:ReturnType<typeof fixture>['evidence'])=>{e.json_object.plan.authorization_digest='d'.repeat(64);},
    (e:ReturnType<typeof fixture>['evidence'])=>{e.json_object.parent_plan.max_input_bytes++;},
    (e:ReturnType<typeof fixture>['evidence'])=>{e.json_object.runtimes=['bun@1.4.2'];},
    (e:ReturnType<typeof fixture>['evidence'])=>{(e.json_object as unknown as Record<string,unknown>).carrier='pi';}]){
    const evidence=structuredClone(fixture().evidence);alter(evidence);
    assert.throws(()=>qualification.issueQualification(profile,parent,evidence,secret),{errorClass:'QUALIFICATION_EVIDENCE'});
  }
});
