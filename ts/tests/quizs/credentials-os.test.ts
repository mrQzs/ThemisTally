import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CredentialVault } from '@themis/quizs-auth/credentials';
import { SecretGuard } from '@themis/quizs-auth/secrets';
test.skipIf(process.platform!=='win32')('Windows credential store: named random entry survives a second process and is removed', async()=>{
  const vault=new CredentialVault();const ref='quizs:provider:q0-test-'+randomUUID();const value='quizs-sentinel-'+randomUUID();
  const guard=new SecretGuard();let created=false;
  try{
    await assert.rejects(()=>vault.use(ref,guard,()=>{}),{errorClass:'CREDENTIAL_MISSING'});
    await vault.set(ref,value);created=true;
    const child=spawnSync(process.execPath,[fileURLToPath(new URL('./helpers/credential-probe.ts',import.meta.url)),ref],{encoding:'utf8',timeout:10000,windowsHide:true});
    assert.equal(child.status,0);assert.deepEqual(JSON.parse(child.stdout),{available:true,guard_rejects:true});
    assert.ok(!(child.stdout+child.stderr).includes(value));
    await vault.use(ref,guard,actual=>{assert.equal(actual,value);});
  }finally{
    if(created)assert.equal(await vault.remove(ref),true);
  }
  await assert.rejects(()=>vault.use(ref,new SecretGuard(),()=>{}),{errorClass:'CREDENTIAL_MISSING'});
});
