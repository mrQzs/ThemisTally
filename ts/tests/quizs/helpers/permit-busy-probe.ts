import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { runTurn } from '@themis/quizs-core/turn';
import { FAKE_PROFILE } from '@themis/quizs-providers/fake';
import { preparePrototypeRequest } from '@themis/quizs-providers/prepared';
import { ProviderFailure } from '@themis/quizs-contracts/provider';
import type { ProviderAdapter } from '@themis/quizs-contracts/provider';
import { QuizsError } from '@themis/quizs-contracts';
const directory=process.argv[2]!,mode=process.argv[3]!;
const store=new SessionStore(join(directory,'session')),permits=new ProviderPermitStore(join(directory,'shared'));
let closed:Promise<unknown>|undefined,eventCount=0,thrown:string|null=null,exit:number|null=null;
const provider:ProviderAdapter={profile:FAKE_PROFILE,provenance:{test:'permit-busy'},prepare:input=>preparePrototypeRequest(input,FAKE_PROFILE),complete:async()=>{
  const locker=spawn(process.execPath,[fileURLToPath(new URL('./store-lock-child.ts',import.meta.url)),join(directory,'shared/provider-permits.sqlite'),'900'],
    {stdio:['ignore','pipe','pipe'],windowsHide:true});
  closed=once(locker,'close');
  const [chunk]=await once(locker.stdout!,'data');if(!String(chunk).includes('LOCKED'))throw new Error('missing lock barrier');
  if(mode==='policy')throw new QuizsError('POLICY_DENIED','Synthetic policy denial',6);
  if(mode!=='success')throw new ProviderFailure('UPSTREAM','Synthetic failure',4,mode==='not_sent'?'not_sent':'unknown');
  return {model:'fake-v1',text:'ok',complete:true,tool_calls:[],usage:[]};
}};
try{
  exit=await runTurn({store,permits,provider,sessionId:'s',prompt:'task',system:'role',cwd:directory,readonlyRoot:join(directory,'base'),tools:[],
    model:'fake-v1',thinking:'off',deadline:Date.now()+5000,testMode:true,budgets:{heartbeat_ms:100},onEvent:async()=>{eventCount++;}});
}catch(error){thrown=String(error);}
const atReturn=eventCount;
await closed;
const events=store.events('s'),session=store.session('s'),scope=(events[0]!.provider_concurrency as {scope:string}).scope;
const occupancy=permits.inspect(scope).occupied;
permits.close();store.close();await setImmediate();
const timers=process.getActiveResourcesInfo().filter(resource=>resource==='Timeout').length;
console.log(JSON.stringify({exit,thrown,atReturn,afterRelease:eventCount,timers,occupancy,active:session.active_turn,state:session.state,
  results:events.filter(event=>event.type==='result').map(event=>({exit:event.exit_code,error:event.error_class}))}));
// A failing old implementation must not strand the test runner. Success still
// requires natural exit and independently asserts that no Timeout is retained.
if(timers>0)process.exit(1);
