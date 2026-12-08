import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
test('live CLI requires explicit qualification plan and named credential before any network attempt', ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-cli-live-'));
  try{
    mkdirSync(join(directory,'stage'));mkdirSync(join(directory,'base'));writeFileSync(join(directory,'system.txt'),'Synthetic role');writeFileSync(join(directory,'prompt.txt'),'Synthetic task');
    const plan={...sampleLivePlan(),credential_ref:'quizs:provider:q1-missing-'+randomUUID(),window_policy:'observe_qualification' as const};
    const profile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
    writeFileSync(join(directory,'plan.json'),JSON.stringify(plan));writeFileSync(join(directory,'profile.json'),JSON.stringify(profile));
    const args=['qualify','turn','--provider','stepfun','--model','step-5','--thinking','low','--tools','none',
      '--system-append',join(directory,'system.txt'),'--prompt','@'+join(directory,'prompt.txt'),'--session-dir',join(directory,'sessions'),
      '--session-id','probe','--provider-state-dir',join(directory,'providers'),'--cwd',join(directory,'stage'),'--readonly-root',join(directory,'base'),
      '--deadline',String(Date.now()+10000),'--live-plan',join(directory,'plan.json'),'--provider-profile',join(directory,'profile.json')];
    const run=(argv:string[])=>spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:10000,windowsHide:true,env:{...process.env,STEPFUN_API_KEY:'synthetic-env-must-not-be-used-by-worker'}});
    const result=run(args);assert.equal(result.status,2,result.stderr+result.stdout);assert.equal(JSON.parse(result.stdout).error_class,'CREDENTIAL_MISSING');
    const ordinary=run(['worker',...args.slice(1)]);assert.equal(ordinary.status,2);assert.equal(JSON.parse(ordinary.stdout).error_class,'UNQUALIFIED_PROVIDER');
    const testFlag=run([...args,'--test-mode']);assert.equal(testFlag.status,2);assert.equal(JSON.parse(testFlag.stdout).error_class,'TEST_ONLY');
  }finally{assert.ok(directory.startsWith(join(tmpdir(),'quizs-cli-live-')));rmSync(directory,{recursive:true,force:true});}
});
