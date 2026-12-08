import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { CredentialVault } from '@themis/quizs-auth/credentials';
import { SecretGuard } from '@themis/quizs-auth/secrets';
const entry = fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
test('explicit StepFun environment import through source stores only the named credential', async () => {
  const ref = 'quizs:provider:q1-import-' + randomUUID(), secret = 'q1-import-synthetic-' + randomUUID(), vault = new CredentialVault();
  const args = [entry, 'auth', 'import-stepfun-env', '--credential-ref', ref];
  try {
    const imported = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 10000, windowsHide: true,
      env: { ...process.env, STEPFUN_API_KEY: secret, OPENAI_API_KEY: 'unrelated-synthetic-must-not-be-read' } });
    assert.equal(imported.error,undefined);assert.equal(imported.status,0,imported.stderr+imported.stdout);
    const result=JSON.parse(imported.stdout);assert.equal(result.credential_ref,ref);assert.equal(result.stored,true);
    assert.equal(result.source,'STEPFUN_API_KEY');assert.match(result.account_partition,/^[a-f0-9]{64}$/);
    assert.ok(!(imported.stdout+imported.stderr).includes(secret));
    let matched=false;await vault.use(ref,new SecretGuard(),value=>{matched=value===secret;});assert.ok(matched);
  }finally{await vault.remove(ref);}
});

test('environment import has no other-variable, file or argv fallback', ()=>{
  const unrelated='unrelated-synthetic-secret';
  const env:NodeJS.ProcessEnv={...process.env,OPENAI_API_KEY:unrelated};delete env.STEPFUN_API_KEY;
  const ref='quizs:provider:q1-import-'+randomUUID();
  const result=spawnSync(process.execPath,[entry,'auth','import-stepfun-env','--credential-ref',ref],{encoding:'utf8',timeout:10000,windowsHide:true,env});
  assert.equal(result.status,2);assert.equal(JSON.parse(result.stdout).error_class,'CREDENTIAL_MISSING');
  assert.ok(!(result.stdout+result.stderr).includes(unrelated));
  const directory=mkdtempSync(join(tmpdir(),'quizs-import-file-'));
  const sentinel='public-plaintext-import-must-be-rejected',file=join(directory,'credential.txt');writeFileSync(file,sentinel);
  try{
    for(const extra of [['--secret',sentinel],['--credential-file',file],[sentinel]]){
      const rejected=spawnSync(process.execPath,[entry,'auth','import-stepfun-env','--credential-ref',ref,...extra],{encoding:'utf8',timeout:10000,windowsHide:true,env});
      assert.equal(rejected.status,2);assert.equal(JSON.parse(rejected.stdout).error_class,'USAGE');assert.ok(!(rejected.stdout+rejected.stderr).includes(sentinel));
    }
  }finally{assert.ok(directory.startsWith(join(tmpdir(),'quizs-import-file-')));rmSync(directory,{recursive:true,force:true});}
});
