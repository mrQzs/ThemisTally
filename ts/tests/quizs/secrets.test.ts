import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { inspect } from 'node:util';
import { PassThrough } from 'node:stream';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
const secretsUrl=new URL(import.meta.resolve('@themis/quizs-auth/secrets'));
const credentialsUrl=new URL(import.meta.resolve('@themis/quizs-auth/credentials'));
const inputUrl=new URL(import.meta.resolve('@themis/quizs-auth/input'));
test('managed secret and named credential boundaries exist', ()=>{
  assert.ok(existsSync(secretsUrl),'managed secret boundary missing');
  assert.ok(existsSync(credentialsUrl),'named credential boundary missing');
  assert.ok(existsSync(inputUrl),'hidden input boundary missing');
});
if(existsSync(secretsUrl)&&existsSync(credentialsUrl)&&existsSync(inputUrl)){
  const {SecretGuard}=await import(secretsUrl.href);
  const {CredentialVault}=await import(credentialsUrl.href);
  const {readHiddenSecret}=await import(inputUrl.href);
  const sentinel='q0-SENTINEL-é-🔑-"-\\-unique';
  test('secret boundary checks keys, nested values, Unicode and common reversible encodings', ()=>{
    const guard=new SecretGuard();guard.register(sentinel);
    const variants=[sentinel,sentinel.normalize('NFD'),JSON.stringify(sentinel).slice(1,-1),encodeURIComponent(sentinel),Buffer.from(sentinel).toString('base64')];
    for(const value of variants){
      assert.throws(()=>guard.assertSafe({safe:[{[value]:'key'}]}),{errorClass:'SECRET_BOUNDARY'});
      assert.throws(()=>guard.assertSafe({safe:[{value}]}),{errorClass:'SECRET_BOUNDARY'});
    }
    const error=new Error('outer',{cause:new Error(sentinel)});
    assert.throws(()=>guard.assertSafe(error),{errorClass:'SECRET_BOUNDARY'});
    assert.doesNotThrow(()=>guard.assertSafe({text:'正常原样文本\r\n  ',n:1}));
    assert.equal(JSON.stringify(guard),'{}');assert.ok(!inspect(guard,{showHidden:true}).includes(sentinel));
  });
  test('secret scanner does not execute getters and limits cycles and depth', ()=>{
    const guard=new SecretGuard();guard.register(sentinel);let invoked=0;
    const value={get unsafe(){invoked++;return sentinel;}};
    assert.throws(()=>guard.assertSafe(value),{errorClass:'SECRET_SCAN_INPUT'});assert.equal(invoked,0);
    const cycle:Record<string,unknown>={};cycle.self=cycle;
    assert.throws(()=>guard.assertSafe(cycle),{errorClass:'SECRET_SCAN_INPUT'});
    let deep:unknown='x';for(let i=0;i<70;i++)deep={deep};
    assert.throws(()=>guard.assertSafe(deep),{errorClass:'SECRET_SCAN_INPUT'});
  });
  test('credential references are restricted before any backend access; no enumeration API', async()=>{
    let calls=0;const vault=new CredentialVault(()=>{calls++;throw new Error('unreachable');});
    for(const ref of ['other:provider:key','quizs:../key','quizs:provider:','quizs:provider:key/other','quizs:provider:key\n']){
      await assert.rejects(()=>vault.use(ref,new SecretGuard(),()=>{}),{errorClass:'CREDENTIAL_REF'});
    }
    assert.equal(calls,0);assert.equal('list' in vault,false);assert.equal('findCredentials' in vault,false);
  });
  test('named credential is registered before authentication and cannot be returned through the boundary', async()=>{
    const requested:string[][]=[];
    const vault=new CredentialVault((service:string,name:string)=>{requested.push([service,name]);return {getPassword:()=>sentinel,setPassword:()=>{},deleteCredential:()=>true};});
    const guard=new SecretGuard();let seen=false;
    await vault.use('quizs:provider:test',guard,(value:string)=>{seen=value===sentinel;assert.throws(()=>guard.assertSafe(value),{errorClass:'SECRET_BOUNDARY'});});
    assert.equal(seen,true);assert.deepEqual(requested,[['Quizs.provider.v1','test']]);
    await assert.rejects(()=>vault.use('quizs:provider:test',guard,()=>sentinel),{errorClass:'CREDENTIAL_BOUNDARY'});
    assert.ok(!inspect(vault,{showHidden:true}).includes(sentinel));
  });
  test('missing and locked credentials fail closed with sanitized errors and no fallback', async()=>{
    for(const kind of ['missing','locked']){
      const vault=new CredentialVault(()=>({getPassword:()=>{if(kind==='locked')throw new Error(sentinel);return null;},setPassword:()=>{},deleteCredential:()=>false}));
      let called=false;
      await assert.rejects(()=>vault.use('quizs:provider:test',new SecretGuard(),()=>{called=true;}),(error:any)=>{
        assert.equal(error.errorClass,kind==='missing'?'CREDENTIAL_MISSING':'CREDENTIAL_UNAVAILABLE');
        assert.ok(!inspect(error,{showHidden:true}).includes(sentinel));return true;
      });assert.equal(called,false);
    }
  });
  test('hidden input restores terminal mode, supports backspace and never echoes content', async()=>{
    const input=Object.assign(new PassThrough(),{isTTY:true,isRaw:false,setRawMode(value:boolean){this.isRaw=value;return this;}});
    const output=Object.assign(new PassThrough(),{isTTY:true});let printed='';output.on('data',chunk=>{printed+=chunk;});
    const reading=readHiddenSecret(input,output);input.write('abc\x7fd\r');
    assert.equal(await reading,'abd');assert.equal(input.isRaw,false);assert.ok(!printed.includes('abc'));assert.ok(!printed.includes('abd'));
    assert.equal(input.listenerCount('data'),0);assert.equal(input.listenerCount('end'),0);
  });
  test('hidden input refuses pipes, cancellation, control characters and oversized paste', async()=>{
    await assert.rejects(()=>readHiddenSecret(new PassThrough(),new PassThrough()),{errorClass:'CREDENTIAL_INPUT'});
    for(const value of ['\x03','\x1b[A','x'.repeat(1025),'\r',Buffer.from([0xff,0x0d]),Buffer.from([0x61,0x0d,0xe2])]){
      const input=Object.assign(new PassThrough(),{isTTY:true,isRaw:false,setRawMode(value:boolean){this.isRaw=value;return this;}});
      const output=Object.assign(new PassThrough(),{isTTY:true});output.resume();
      const reading=readHiddenSecret(input,output);input.write(value);
      await assert.rejects(()=>reading,{errorClass:'CREDENTIAL_INPUT'});assert.equal(input.isRaw,false);assert.equal(input.listenerCount('data'),0);
    }
  });
  test('hidden input preserves valid Unicode split across byte boundaries', async()=>{
    const input=Object.assign(new PassThrough(),{isTTY:true,isRaw:false,setRawMode(value:boolean){this.isRaw=value;return this;}});
    const output=Object.assign(new PassThrough(),{isTTY:true});output.resume();
    const text='é🔑边界';const bytes=Buffer.from(text+'\r');const reading=readHiddenSecret(input,output);
    for(const byte of bytes)input.write(Buffer.from([byte]));
    assert.equal(await reading,text);
  });
  test('hidden input rejects final terminal write failure without an uncaught error', ()=>{
    const run=spawnSync(process.execPath,[fileURLToPath(new URL('./helpers/credential-input-failure.ts',import.meta.url))],{encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(run.status,0,run.stderr);assert.deepEqual(JSON.parse(run.stdout),{resolved:false,uncaught:false,raw:false});
  });
  test('hidden input retains input error handling until asynchronous restoration finishes', ()=>{
    const run=spawnSync(process.execPath,[fileURLToPath(new URL('./helpers/credential-input-failure.ts',import.meta.url)),'input'],{encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(run.status,0,run.stderr);assert.deepEqual(JSON.parse(run.stdout),{resolved:false,uncaught:false,raw:false});
  });
  test('hidden input returns an initially non-flowing real stdin handle to an inactive state', async()=>{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./helpers/credential-input-flow.ts',import.meta.url))],{stdio:['pipe','pipe','pipe'],windowsHide:true});
    const exit=once(child,'exit');let timer:NodeJS.Timeout|undefined;
    try{
      const data=once(child.stdout,'data');child.stdin.write('synthetic-secret\r');
      const [chunk]=await data;assert.deepEqual(JSON.parse(chunk.toString()),{before:null,after:false});
      const exited=await Promise.race([exit.then(()=>true),new Promise<boolean>(done=>{timer=setTimeout(()=>done(false),500);})]);
      assert.equal(exited,true,'stdin must not keep the credential command alive after successful input');
    }finally{if(timer)clearTimeout(timer);child.stdin.destroy();child.kill();}
  }, 5000);
}
