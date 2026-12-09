import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {DEEPSEEK_ENDPOINT,makeDeepSeekProfile} from '@themis/quizs-providers/deepseek';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import {credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {sampleLivePlan} from './helpers/live-plan.ts';
const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
// Synthetic values replace any host key for the child, so no real credential is read or sent.
const run=(argv:string[],env:NodeJS.ProcessEnv)=>spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:10000,windowsHide:true,env});

test('DeepSeek CLI route requires its own profile, an approved plan and a named credential before any network attempt', ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-deepseek-cli-'));
  try{
    mkdirSync(join(directory,'stage'));mkdirSync(join(directory,'base'));writeFileSync(join(directory,'system.txt'),'Synthetic role');writeFileSync(join(directory,'prompt.txt'),'Synthetic task');
    const plan={...sampleLivePlan(DEEPSEEK_ENDPOINT),model:'deepseek-flash',credential_ref:'quizs:provider:deepseek-missing-'+randomUUID(),window_policy:'observe_qualification' as const};
    const stepPlan=sampleLivePlan();
    writeFileSync(join(directory,'plan.json'),JSON.stringify(plan));
    writeFileSync(join(directory,'stepfun-plan.json'),JSON.stringify({...stepPlan,window_policy:'observe_qualification'}));
    writeFileSync(join(directory,'profile.json'),JSON.stringify(makeDeepSeekProfile({verifiedAt:'2026-11-07T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'})));
    writeFileSync(join(directory,'stepfun-profile.json'),JSON.stringify(makeStepFunProfile({accountPartition:stepPlan.account_partition,
      verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'})));
    const args=(profile:string,approved='plan.json')=>['qualify','turn','--provider','deepseek','--model','deepseek-flash','--thinking','high','--tools','none',
      '--system-append',join(directory,'system.txt'),'--prompt','@'+join(directory,'prompt.txt'),'--session-dir',join(directory,'sessions'),
      '--session-id','probe','--provider-state-dir',join(directory,'providers'),'--cwd',join(directory,'stage'),'--readonly-root',join(directory,'base'),
      '--deadline',String(Date.now()+10000),'--live-plan',join(directory,approved),'--provider-profile',join(directory,profile)];
    const env={...process.env,DEEPSEEK_API_KEY:'synthetic-env-must-not-be-used-by-worker'};
    const missing=run(args('profile.json'),env);
    assert.equal(missing.status,2,missing.stderr+missing.stdout);assert.equal(JSON.parse(missing.stdout).error_class,'CREDENTIAL_MISSING');
    // A complete StepFun plan and profile would open the StepFun route; the --provider flag must refuse it first.
    const foreign=run(args('stepfun-profile.json','stepfun-plan.json'),env);
    assert.equal(foreign.status,2);assert.equal(JSON.parse(foreign.stdout).error_class,'ROUTE_BINDING');
    const ordinary=run(['worker',...args('profile.json').slice(1)],env);
    assert.equal(ordinary.status,2);assert.equal(JSON.parse(ordinary.stdout).error_class,'UNQUALIFIED_PROVIDER');
    const pi=run(['worker',...args('profile.json').slice(1),'--carrier','pi'],env);
    assert.equal(pi.status,2);assert.equal(JSON.parse(pi.stdout).error_class,'USAGE');
  }finally{assert.ok(directory.startsWith(join(tmpdir(),'quizs-deepseek-cli-')));rmSync(directory,{recursive:true,force:true});}
}, 30_000);

test('explicit DeepSeek environment import stores only the named credential with its route partition', async()=>{
  const ref='quizs:provider:deepseek-import-'+randomUUID(),secret='deepseek-import-synthetic-'+randomUUID(),vault=new CredentialVault();
  try{
    const imported=run(['auth','import-deepseek-env','--credential-ref',ref],{...process.env,DEEPSEEK_API_KEY:secret,STEPFUN_API_KEY:'unrelated-synthetic-must-not-be-read'});
    assert.equal(imported.status,0,imported.stderr+imported.stdout);
    const result=JSON.parse(imported.stdout);
    assert.deepEqual(result,{credential_ref:ref,stored:true,source:'DEEPSEEK_API_KEY',account_partition:credentialPartition(ref,DEEPSEEK_ENDPOINT,secret)});
    assert.ok(!(imported.stdout+imported.stderr).includes(secret));
    let matched=false;await vault.use(ref,new SecretGuard(),value=>{matched=value===secret;});assert.ok(matched);
  }finally{await vault.remove(ref);}
});

test('DeepSeek environment import has no StepFun or other-variable fallback', ()=>{
  const unrelated='unrelated-synthetic-secret-for-deepseek';
  const env:NodeJS.ProcessEnv={...process.env,STEPFUN_API_KEY:unrelated};delete env.DEEPSEEK_API_KEY;
  const result=run(['auth','import-deepseek-env','--credential-ref','quizs:provider:deepseek-import-'+randomUUID()],env);
  assert.equal(result.status,2);assert.equal(JSON.parse(result.stdout).error_class,'CREDENTIAL_MISSING');
  assert.ok(!(result.stdout+result.stderr).includes(unrelated));
});
