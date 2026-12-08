import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { freezeShadowPlan, scheduledPairs } from '@themis/quizs-shadow/experiment';
import { planInput } from './helpers/shadow-plan.ts';

const first={role:'readonly-auditor',promptDigest:'1'.repeat(64),snapshotDigest:'2'.repeat(64),oracleDigest:'3'.repeat(64)};
const second={role:'readonly-auditor',promptDigest:'4'.repeat(64),snapshotDigest:'5'.repeat(64),oracleDigest:'6'.repeat(64)};
function taskPlan(){
  return {...planInput(),cases:[
    {id:'plugins-1',taskCluster:'plugins',taskDigest:'7'.repeat(64),inputs:{...first}},
    {id:'logs-1',taskCluster:'logs',taskDigest:'8'.repeat(64),inputs:{...second}},
  ]};
}

test('task-specific bindings reject incomplete or malformed frozen task inputs', ()=>{
  for(const field of ['role','promptDigest','snapshotDigest','oracleDigest'] as const){
    const input=taskPlan();delete (input.cases[1]!.inputs as Partial<typeof first>)[field];
    assert.throws(()=>freezeShadowPlan(input),/task inputs/);
  }
  const invalid=taskPlan();invalid.cases[1]!.inputs.snapshotDigest='not-a-digest';
  assert.throws(()=>freezeShadowPlan(invalid),/snapshotDigest/);
  const unknown=taskPlan();Object.assign(unknown.cases[1]!.inputs,{snapshot:'mutable-head'});
  assert.throws(()=>freezeShadowPlan(unknown),/task inputs/);
});

test('repeated task identity cannot silently change its prompt, snapshot or oracle', ()=>{
  for(const field of ['role','promptDigest','snapshotDigest','oracleDigest'] as const){
    const input=taskPlan();input.cases.push({...input.cases[0]!,id:'plugins-2',inputs:{...first}});
    input.cases[2]!.inputs[field]=field==='role'?'different-role':'9'.repeat(64);
    assert.throws(()=>freezeShadowPlan(input),/task inputs changed/);
  }
});

test('identical explicitly frozen task inputs cannot be renamed into independent clusters', ()=>{
  const input=taskPlan();input.cases[1]!.inputs={...first};
  assert.throws(()=>freezeShadowPlan(input),/same task inputs/);
});

test('a multi-task plan cannot mix explicit identities with an unbound common fallback', ()=>{
  const input=taskPlan();delete (input.cases[1] as {inputs?:typeof first}).inputs;
  assert.throws(()=>freezeShadowPlan(input),/all cases/);
});

test('different real task inputs remain paired, immutable and part of every run binding', ()=>{
  const input=taskPlan(),frozen=freezeShadowPlan(input),pairs=scheduledPairs(frozen);
  assert.deepEqual(pairs.map(pair=>pair.caseId),['plugins-1','logs-1']);
  input.cases[0]!.inputs.snapshotDigest='9'.repeat(64);
  assert.equal(frozen.plan.cases[0]!.inputs!.snapshotDigest,'2'.repeat(64));
  const altered=scheduledPairs(freezeShadowPlan(input));
  for(let i=0;i<2;i++)for(const arm of ['A','B'] as const)assert.notEqual(pairs[i]!.bindings[arm],altered[i]!.bindings[arm]);
  assert.equal(Object.isFrozen(frozen.plan.cases[0]!.inputs),true);
});
