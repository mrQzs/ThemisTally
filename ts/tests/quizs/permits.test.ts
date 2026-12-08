import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gate } from './helpers/http-server.ts';

const moduleUrl=new URL(import.meta.resolve('@themis/quizs-base/permits'));
test('shared provider permits are implemented', ()=>assert.ok(existsSync(moduleUrl),'shared permit implementation missing'));
if(existsSync(moduleUrl)){
  const { ProviderPermitStore }=await import(moduleUrl.href);
  const setup=()=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-permits-'));
    const a=new ProviderPermitStore(directory),b=new ProviderPermitStore(directory);
    return {directory,a,b,close(){a.close();b.close();rmSync(directory,{recursive:true,force:true});}};
  };
  const options=(attemptId:string,capacity=1,signal=new AbortController().signal)=>({scope:'provider/account/plan',capacity,attemptId,signal});

  test('two SQLite connections share capacity and FIFO handoff', async()=>{
    const s=setup();const queued2=gate(),queued3=gate();const order:string[]=[];
    try{
      const first=await s.a.acquire(options('first'));first.dispatch();
      const second=s.b.acquire({...options('second'),onQueued:async()=>{queued2.resolve();}}).then((permit:any)=>{order.push('second');return permit;});
      await queued2.promise;
      const third=s.a.acquire({...options('third'),onQueued:async()=>{queued3.resolve();}}).then((permit:any)=>{order.push('third');return permit;});
      await queued3.promise;
      assert.deepEqual(s.a.inspect('provider/account/plan').counts,{queued:2,held:0,dispatched:1,unknown_remote:0});
      first.finish('complete');const next=await second;assert.deepEqual(order,['second']);
      next.dispatch();next.finish('complete');const last=await third;assert.deepEqual(order,['second','third']);
      last.finish('not_sent');assert.equal(s.a.inspect('provider/account/plan').occupied,0);
    }finally{s.close();}
  });
  test('queued cancellation removes only the waiter and never frees an active permit', async()=>{
    const s=setup();const queued=gate();const controller=new AbortController();
    try{
      const first=await s.a.acquire(options('first'));first.dispatch();
      const waiting=s.b.acquire({...options('cancelled',1,controller.signal),onQueued:async()=>{queued.resolve();}});
      const rejection=assert.rejects(waiting,(error:any)=>error.errorClass==='CANCELLED');
      await queued.promise;controller.abort();await rejection;
      assert.deepEqual(s.a.inspect('provider/account/plan').counts,{queued:0,held:0,dispatched:1,unknown_remote:0});
      first.finish('complete');
    }finally{s.close();}
  });
  test('cancel between reservation and dispatch prevents dispatch', async()=>{
    const s=setup();const controller=new AbortController();
    try{
      const permit=await s.a.acquire(options('never-sent',1,controller.signal));controller.abort();
      assert.throws(()=>permit.dispatch(),(error:any)=>error.errorClass==='CANCELLED'&&error.attemptOutcome==='not_sent');
      assert.equal(s.a.inspect('provider/account/plan').occupied,0);
    }finally{s.close();}
  });
  test('unknown remote outcomes retain capacity across reopen and repeated recovery', async()=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-unknown-permit-'));let store=new ProviderPermitStore(directory);
    try{
      const permit=await store.acquire(options('unknown'));permit.dispatch();permit.finish('unknown_remote');store.close();
      store=new ProviderPermitStore(directory);store.recover();store.recover();
      assert.equal(store.inspect('provider/account/plan').occupied,1);
      const queued=gate(),controller=new AbortController();
      const waiting=store.acquire({...options('later',1,controller.signal),onQueued:async()=>{queued.resolve();}});
      const rejected=assert.rejects(waiting,/cancel/i);await queued.promise;controller.abort();await rejected;
      assert.equal(store.inspect('provider/account/plan').counts.unknown_remote,1);
    }finally{store.close();rmSync(directory,{recursive:true,force:true});}
  });
  test('closing a live store releases unsent reservations but preserves dispatched uncertainty', async()=>{
    const s=setup();
    try{
      const unsent=await s.a.acquire(options('held',2));
      const sent=await s.a.acquire(options('sent',2));sent.dispatch();s.a.close();
      assert.equal(s.b.inspect('provider/account/plan').occupied,1);
      assert.equal(s.b.inspect('provider/account/plan').counts.unknown_remote,1);
      assert.throws(()=>unsent.dispatch(),/closed/i);
    }finally{s.close();}
  });
  test('capacity changes, duplicate attempt identity and invalid limits cannot bypass admission', async()=>{
    const s=setup();
    try{
      const first=await s.a.acquire(options('first',2));
      await assert.rejects(()=>s.b.acquire(options('raised',3)),(error:any)=>error.errorClass==='PROVIDER_CAPACITY_MISMATCH');
      await assert.rejects(()=>s.b.acquire(options('first',2)),(error:any)=>error.errorClass==='PERMIT_DUPLICATE');
      for(const capacity of [0,-1,1.5,1025,NaN])await assert.rejects(()=>s.b.acquire(options('invalid',capacity)),(error:any)=>error.exitCode===2);
      assert.equal(s.a.inspect('provider/account/plan').occupied,1);first.finish('not_sent');
    }finally{s.close();}
  });
  test('confirmed completion is idempotent and cannot resurrect a terminal permit', async()=>{
    const s=setup();
    try{
      const permit=await s.a.acquire(options('done'));permit.dispatch();permit.finish('complete');permit.finish('complete');permit.close();
      assert.throws(()=>permit.dispatch(),(error:any)=>error.errorClass==='PERMIT_STATE');
      assert.equal(s.a.inspect('provider/account/plan').occupied,0);
    }finally{s.close();}
  });
  for(const state of ['held','dispatched'] as const)test(`real process death in ${state} has conservative recovery`, async()=>{
    const s=setup();let child:ReturnType<typeof spawn>|undefined;
    try{
      const entry=fileURLToPath(new URL('./helpers/permit-child.ts',import.meta.url));
      child=spawn(process.execPath,[entry,s.directory,state],{stdio:['ignore','pipe','pipe']});
      let output='',errors='';child.stderr!.on('data',chunk=>{errors+=chunk;});
      const ready=new Promise<void>((done,reject)=>{
        child!.stdout!.on('data',chunk=>{output+=chunk;if(output.includes('READY'))done();});
        child!.once('error',reject);child!.once('exit',code=>{if(!output.includes('READY'))reject(new Error(`child failed: ${code} ${errors}`));});
      });
      const closed=new Promise<void>(done=>child!.once('close',()=>done()));
      await ready;assert.equal(s.a.inspect('provider/account/plan').occupied,1);
      child.kill('SIGKILL');await closed;s.a.recover();
      assert.equal(s.a.inspect('provider/account/plan').occupied,state==='held'?0:1);
      assert.equal(s.a.inspect('provider/account/plan').counts.unknown_remote,state==='held'?0:1);
    }finally{
      if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise<void>(done=>child!.once('close',()=>done()));}
      s.close();
    }
  });
}
