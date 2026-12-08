import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CredentialVault } from '@themis/quizs-auth/credentials';
const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const cli=(args:string[],input?:string)=>spawnSync(process.execPath,[entry,...args],{encoding:'utf8',input,timeout:10000,windowsHide:true});

test('auth output scans the actual serialized line before writing stdout', ()=>{
  const synthetic='\":true}';
  const injected=`import assert from 'node:assert/strict';
    import { CredentialVault } from ${JSON.stringify(import.meta.resolve('@themis/quizs-auth/credentials'))};
    let invoked=0;
    CredentialVault.prototype.use=async function(_ref,guard,authenticate){invoked++;guard.register(${JSON.stringify(synthetic)});await authenticate(${JSON.stringify(synthetic)});};
    process.argv=[process.execPath,'quizs-synthetic','auth','check','--credential-ref','quizs:provider:synthetic-serialization'];
    await import(${JSON.stringify(import.meta.resolve('@themis/quizs-cli/main'))});
    assert.equal(invoked,1);`;
  const result=spawnSync(process.execPath,['--input-type=module','--eval',injected],{encoding:'utf8',timeout:10000,windowsHide:true});
  assert.equal(result.error,undefined);
  assert.ok(!(result.stdout+result.stderr).includes(synthetic),'JSON structure must not reconstruct a registered secret');
  assert.equal(result.status,6);assert.equal(JSON.parse(result.stdout).error_class,'SECRET_BOUNDARY');
});
test('auth CLI refuses plaintext argv and piped credential input without echo', ()=>{
  const sentinel='q0-secret-argv-must-not-echo';const ref='quizs:provider:q0-test-'+randomUUID();
  for(const args of [['auth','set','--credential-ref',ref,'--secret',sentinel],['auth','set','--credential-ref',ref],['auth','set','--credential-ref',ref,sentinel]]){
    const result=cli(args,sentinel+'\n');assert.equal(result.status,2);assert.ok(!(result.stdout+result.stderr).includes(sentinel));
    if(args.length===4)assert.equal(JSON.parse(result.stdout).error_class,'CREDENTIAL_INPUT');
  }
});
test.skipIf(process.platform!=='win32')('auth CLI checks and deletes only a named Quizs credential', async()=>{
  const ref='quizs:provider:q0-test-'+randomUUID();const value='q0-credential-'+randomUUID();const vault=new CredentialVault();
  await vault.set(ref,value);
  try{
    const check=cli(['auth','check','--credential-ref',ref]);assert.equal(check.status,0,check.stderr);
    assert.deepEqual(JSON.parse(check.stdout),{credential_ref:ref,available:true});assert.ok(!(check.stdout+check.stderr).includes(value));
    const remove=cli(['auth','remove','--credential-ref',ref]);assert.equal(remove.status,0);assert.equal(JSON.parse(remove.stdout).removed,true);
    const missing=cli(['auth','check','--credential-ref',ref]);assert.equal(missing.status,2);assert.equal(JSON.parse(missing.stdout).error_class,'CREDENTIAL_MISSING');
  }finally{await vault.remove(ref);}
});
test.skipIf(process.platform!=='win32')('credential errors cannot echo a managed secret that overlaps a diagnostic word', async()=>{
  const ref='quizs:provider:q0-'+randomUUID()+'-forbidden';const value='forbidden';const vault=new CredentialVault();
  await vault.set(ref,value);
  try{
    const result=cli(['auth','check','--credential-ref',ref]);assert.equal(result.status,6);
    assert.ok(!(result.stdout+result.stderr).includes(value));assert.equal(JSON.parse(result.stdout).error_class,'SECRET_BOUNDARY');
  }finally{await vault.remove(ref);}
});
