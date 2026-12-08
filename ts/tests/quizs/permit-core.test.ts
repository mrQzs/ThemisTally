import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runTurn } from '@themis/quizs-core/turn';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { FAKE_PROFILE } from '@themis/quizs-providers/fake';
import { preparePrototypeRequest } from '@themis/quizs-providers/prepared';
import type { ProviderAdapter } from '@themis/quizs-contracts/provider';
import type { QuizsEvent } from '@themis/quizs-contracts';
import { gate } from './helpers/http-server.ts';

for(const cancelWaiter of [false,true])test(`core shares permits across separate session directories; queued cancellation=${cancelWaiter}`, async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-shared-core-'));
  const firstStore=new SessionStore(join(directory,'one')),secondStore=new SessionStore(join(directory,'two'));
  const a=new ProviderPermitStore(join(directory,'shared')),b=new ProviderPermitStore(join(directory,'shared'));
  const started=gate(),release=gate(),queued=gate(),controller=new AbortController();
  const events:QuizsEvent[]=[];let dispatches=0;
  const provider:ProviderAdapter={profile:{...FAKE_PROFILE},provenance:{test:'shared'},prepare:input=>preparePrototypeRequest(input,provider.profile),
    complete:async()=>{dispatches++;if(dispatches===1){started.resolve();await release.promise;}return {model:'fake-v1',text:'ok',complete:true,tool_calls:[],usage:[]};}};
  const options={sessionId:'s',provider,prompt:'task',system:'role',cwd:join(directory,'stage'),readonlyRoot:join(directory,'base'),
    tools:[],model:'fake-v1',thinking:'off' as const,deadline:Date.now()+10000,testMode:true};
  let first:Promise<number>|undefined,second:Promise<number>|undefined;
  try{
    first=runTurn({...options,store:firstStore,permits:a} as any);await started.promise;
    second=runTurn({...options,store:secondStore,permits:b,signal:controller.signal,onEvent:async(e:QuizsEvent)=>{events.push(e);if(e.type==='queued')queued.resolve();}} as any);
    assert.equal(await Promise.race([queued.promise.then(()=>'queued'),second!.then(()=>'completed')]),'queued','second provider dispatched before admission');
    assert.equal(dispatches,1);
    if(cancelWaiter){controller.abort();assert.equal(await second,5);assert.equal(events.at(-1)!.physical_attempts,0);
      assert.equal(secondStore.attempts(events[0]!.turn_id)[0]!.state,'not_sent');assert.equal(secondStore.session('s').state,'READY');}
    release.resolve();assert.equal(await first,0);
    if(!cancelWaiter){assert.equal(await second,0);assert.equal(dispatches,2);}
    else assert.equal(dispatches,1);
  }finally{
    release.resolve();controller.abort();await Promise.allSettled([first,second].filter(Boolean) as Promise<number>[]);
    a.close();b.close();firstStore.close();secondStore.close();rmSync(directory,{recursive:true,force:true});
  }
});
