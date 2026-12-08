import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {freezeShadowPlan,scheduledPairs} from '@themis/quizs-shadow/experiment';
import {planInput} from './helpers/shadow-plan.ts';

test('matched shadow arms cannot use different final response policies', ()=>{
  const plan=planInput();
  Object.assign(plan.arms.B,{finalResponsePolicy:'last_request_without_tools'});
  assert.throws(()=>freezeShadowPlan(plan),/matched arm conditions differ/);
});

test('shadow final response policy admits only the supported optional value', ()=>{
  for(const value of [null,'none','more_requests',false,0,{type:'last_request_without_tools'}]){
    const plan=planInput();
    for(const arm of ['A','B'] as const)Object.assign(plan.arms[arm],{finalResponsePolicy:value});
    assert.throws(()=>freezeShadowPlan(plan),/invalid final response policy/);
  }
});

test('fenced final policy freezes both arms and reserves a draft and at most one repair within the unchanged budget', ()=>{
  const input=planInput();
  for(const arm of ['A','B'] as const)Object.assign(input.arms[arm],{finalResponsePolicy:'fenced_json_final_once_v1'});
  const frozen=freezeShadowPlan(input),legacy=freezeShadowPlan(planInput());
  assert.notEqual(frozen.digest,legacy.digest);
  for(const arm of ['A','B'] as const){
    assert.deepEqual(frozen.plan.arms[arm].budget,legacy.plan.arms[arm].budget);
    assert.notEqual(scheduledPairs(frozen)[0]!.bindings[arm],scheduledPairs(legacy)[0]!.bindings[arm]);
  }
  Object.assign(input.arms.A,{finalResponsePolicy:'last_request_without_tools'});
  assert.throws(()=>freezeShadowPlan(input),/matched arm conditions differ/);
  Object.assign(input.arms.A,{finalResponsePolicy:'fenced_json_final_once_v1'});
  for(const arm of ['A','B'] as const)input.arms[arm].budget.maxRequests=1;
  assert.throws(()=>freezeShadowPlan(input),/two requests/);
});

test('final response policy is frozen into both run identities without changing legacy plans', ()=>{
  const legacy=freezeShadowPlan(planInput()),input=planInput();
  for(const arm of ['A','B'] as const)Object.assign(input.arms[arm],{finalResponsePolicy:'last_request_without_tools'});
  const current=freezeShadowPlan(input);
  assert.notEqual(current.digest,legacy.digest);
  for(const arm of ['A','B'] as const){
    assert.notEqual(scheduledPairs(current)[0]!.bindings[arm],scheduledPairs(legacy)[0]!.bindings[arm]);
    assert.ok(Object.isFrozen(current.plan.arms[arm]));
    Object.assign(input.arms[arm],{finalResponsePolicy:'changed_after_freeze'});
    assert.equal(Reflect.get(current.plan.arms[arm],'finalResponsePolicy'),'last_request_without_tools');
    assert.equal(Object.hasOwn(legacy.plan.arms[arm],'finalResponsePolicy'),false);
  }
  assert.equal(freezeShadowPlan(planInput()).digest,legacy.digest);
});

test('shadow time reserves bind both arms without changing request or deadline caps', ()=>{
  const input=planInput();
  for(const arm of ['A','B'] as const)Object.assign(input.arms[arm],{finalResponsePolicy:'fenced_json_final_once_v1',finalResponseReserveMs:100});
  const frozen=freezeShadowPlan(input),legacy=freezeShadowPlan(planInput());
  assert.notEqual(frozen.digest,legacy.digest);
  for(const arm of ['A','B'] as const)assert.deepEqual(frozen.plan.arms[arm].budget,legacy.plan.arms[arm].budget);
  Object.assign(input.arms.B,{finalResponseReserveMs:101});assert.throws(()=>freezeShadowPlan(input),/matched arm conditions differ/);
  for(const value of [0,-1,1.5,input.arms.A.budget.deadlineMs,null]){
    const invalid=structuredClone(input);for(const arm of ['A','B'] as const)Object.assign(invalid.arms[arm],{finalResponseReserveMs:value});
    assert.throws(()=>freezeShadowPlan(invalid));
  }
});
