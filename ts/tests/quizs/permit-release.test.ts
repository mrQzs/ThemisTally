import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ProviderPermitStore} from '@themis/quizs-base/permits';

const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const scope='provider/account/plan';
const options=(attemptId:string)=>({scope,capacity:1,attemptId,signal:new AbortController().signal});
const cli=(...argv:string[])=>spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:15000});
function setup(){
  const directory=mkdtempSync(join(tmpdir(),'quizs-permit-release-'));
  return {directory,close(){assert.ok(directory.startsWith(join(tmpdir(),'quizs-permit-release-')));rmSync(directory,{recursive:true,force:true});}};
}
// A dispatched permit whose worker closed without an outcome is the unknown_remote occupation an operator reconciles.
async function unknownRemote(directory:string,attemptId:string){
  const worker=new ProviderPermitStore(directory);
  const permit=await worker.acquire(options(attemptId));permit.dispatch();worker.close();
}

test('release turns only the named unknown_remote permit complete, writes an immutable receipt and frees capacity', async()=>{
  const s=setup();
  try{
    await unknownRemote(s.directory,'stuck-attempt');
    const operator=new ProviderPermitStore(s.directory);
    try{
      assert.deepEqual(operator.listOpen().map(p=>[p.attempt_id,p.state,p.scope,p.owner_pid,p.owner_alive]),[['stuck-attempt','unknown_remote',scope,process.pid,true]]);
      const blocked=new AbortController();setTimeout(()=>blocked.abort(),100);
      await assert.rejects(operator.acquire({...options('blocked'),signal:blocked.signal}),{errorClass:'CANCELLED'});
      const receipt=operator.releaseUnknownRemote('stuck-attempt',new Date('2026-11-07T01:02:03.000Z'));
      assert.deepEqual(receipt,{schema_version:'quizs.permit-reconciliation.v1',attempt_id:'stuck-attempt',scope,from:'unknown_remote',to:'complete',
        released_at:'2026-11-07T01:02:03.000Z',operator_confirmed:true});
      assert.deepEqual(JSON.parse(readFileSync(join(s.directory,'permit-reconciliations','stuck-attempt.json'),'utf8')),receipt);
      assert.deepEqual(operator.inspect(scope).counts,{queued:0,held:0,dispatched:0,unknown_remote:0});
      assert.deepEqual(operator.listOpen(),[]);
      const next=await operator.acquire(options('next'));next.dispatch();next.finish('complete');next.close();
      assert.throws(()=>operator.releaseUnknownRemote('stuck-attempt'),{errorClass:'PERMIT_STATE',exitCode:2});
    }finally{operator.close();}
  }finally{s.close();}
});

test('release refuses held, dispatched, complete, not_sent and missing permits without writing a receipt', async()=>{
  const s=setup();
  const worker=new ProviderPermitStore(s.directory),operator=new ProviderPermitStore(s.directory);
  try{
    const held=await worker.acquire({...options('held'),scope:'scope/held'});
    const dispatched=await worker.acquire({...options('dispatched'),scope:'scope/dispatched'});dispatched.dispatch();
    const complete=await worker.acquire({...options('complete'),scope:'scope/complete'});complete.dispatch();complete.finish('complete');
    const notSent=await worker.acquire({...options('not-sent'),scope:'scope/not-sent'});notSent.finish('not_sent');
    assert.deepEqual(operator.listOpen().map(p=>[p.attempt_id,p.state]),[['held','held'],['dispatched','dispatched']]);
    for(const id of ['held','dispatched','complete','not-sent'])assert.throws(()=>operator.releaseUnknownRemote(id),{errorClass:'PERMIT_STATE',exitCode:2},id);
    assert.throws(()=>operator.releaseUnknownRemote('absent'),{errorClass:'PERMIT_NOT_FOUND',exitCode:2});
    assert.throws(()=>operator.releaseUnknownRemote('bad:id'),{errorClass:'USAGE',exitCode:2});
    assert.deepEqual(operator.listOpen().map(p=>[p.attempt_id,p.state]),[['held','held'],['dispatched','dispatched']]);
    assert.equal(existsSync(join(s.directory,'permit-reconciliations'))&&readdirSync(join(s.directory,'permit-reconciliations')).length>0,false);
    held.close();dispatched.close();
  }finally{worker.close();operator.close();s.close();}
});

test('permits CLI lists open permits read-only and releases only with --confirm-terminal', async()=>{
  const s=setup();
  try{
    await unknownRemote(s.directory,'cli-attempt');
    const listed=cli('permits','list','--provider-state-dir',s.directory);
    assert.equal(listed.status,0,listed.stderr);
    assert.deepEqual(JSON.parse(listed.stdout).map((p:any)=>[p.attempt_id,p.state,p.scope,p.owner_alive]),[['cli-attempt','unknown_remote',scope,true]]);
    const unconfirmed=cli('permits','release','--provider-state-dir',s.directory,'--attempt-id','cli-attempt');
    assert.equal(unconfirmed.status,2);assert.equal(JSON.parse(unconfirmed.stdout).error_class,'USAGE');
    assert.equal(JSON.parse(cli('permits','list','--provider-state-dir',s.directory).stdout).length,1,'An unconfirmed release changes nothing');
    assert.equal(cli('permits','list','--provider-state-dir',s.directory,'--attempt-id','cli-attempt').status,2);
    const released=cli('permits','release','--provider-state-dir',s.directory,'--attempt-id','cli-attempt','--confirm-terminal');
    assert.equal(released.status,0,released.stderr);
    const receipt=JSON.parse(released.stdout);
    assert.equal(receipt.attempt_id,'cli-attempt');assert.equal(receipt.from,'unknown_remote');assert.equal(receipt.to,'complete');assert.equal(receipt.operator_confirmed,true);
    assert.deepEqual(JSON.parse(readFileSync(join(s.directory,'permit-reconciliations','cli-attempt.json'),'utf8')),receipt);
    assert.deepEqual(JSON.parse(cli('permits','list','--provider-state-dir',s.directory).stdout),[]);
    const again=cli('permits','release','--provider-state-dir',s.directory,'--attempt-id','cli-attempt','--confirm-terminal');
    assert.equal(again.status,2);assert.equal(JSON.parse(again.stdout).error_class,'PERMIT_STATE');
    const missing=cli('permits','list','--provider-state-dir',join(s.directory,'permit-reconciliations'));
    assert.equal(missing.status,2,'A directory without a permit store is refused, not initialized');
    assert.equal(existsSync(join(s.directory,'permit-reconciliations','provider-permits.sqlite')),false);
  }finally{s.close();}
}, 15000);
