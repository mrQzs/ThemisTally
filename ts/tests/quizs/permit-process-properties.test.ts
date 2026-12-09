import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
const helper=fileURLToPath(new URL('./helpers/permit-schedule-child.ts',import.meta.url));
type Reply={request:string;status:string;error?:string};

function worker(directory:string){
  const child=fork(helper,[directory],{execArgv:[],stdio:['ignore','ignore','pipe','ipc'],windowsHide:true});
  const messages:Reply[]=[],listeners=new Set<()=>void>();let failure:Error|undefined,sequence=0,stderr='';
  const completed=new Promise<void>(done=>child.once('close',()=>{failure??=new Error(`worker exited: ${stderr}`);for(const listener of listeners)listener();done();}));
  child.stderr!.on('data',chunk=>{stderr+=chunk;});
  child.on('error',error=>{failure=error;for(const listener of listeners)listener();});
  child.on('message',(message:Reply)=>{messages.push(message);for(const listener of listeners)listener();});
  const wait=(request:string,status:string)=>new Promise<void>((done,reject)=>{
    let timer:ReturnType<typeof setTimeout>;
    const check=()=>{
      const error=messages.find(item=>item.request===request&&item.status==='error');
      if(error||failure){clearTimeout(timer);listeners.delete(check);reject(error?new Error(error.error):failure);}
      else if(messages.some(item=>item.request===request&&item.status===status)){clearTimeout(timer);listeners.delete(check);done();}
    };
    timer=setTimeout(()=>{listeners.delete(check);reject(new Error(`IPC barrier timed out: ${request}/${status} ${stderr}`));},10000);
    listeners.add(check);check();
  });
  return {wait,
    async command(op:string,attempt:string,capacity:number,status='done'){
      const request=String(++sequence);child.send({request,op,attempt,capacity});await wait(request,status);return request;
    },
    async stop(){if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await completed;},
  };
}

for(const lost of ['held','dispatched'] as const)test(`generated multiprocess schedules retain correct occupancy after ${lost} owner death`, async()=>{
  await fc.assert(fc.asyncProperty(fc.integer({min:1,max:3}),fc.nat(1000),fc.nat(7),async(capacity,pick,dispatchMask)=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-schedule-property-')),audit=new ProviderPermitStore(directory);
    const workers:ReturnType<typeof worker>[]=[],states=new Map<number,'held'|'dispatched'|'unknown'>();
    const victim=pick%capacity;
    const inspect=()=>{
      const observed=audit.inspect('generated/schedule');
      assert.equal(observed.occupied,states.size);assert.ok(observed.occupied<=capacity);
      assert.equal(observed.counts.unknown_remote,[...states.values()].filter(state=>state==='unknown').length);
      assert.equal(observed.counts.held,[...states.values()].filter(state=>state==='held').length);
      assert.equal(observed.counts.dispatched,[...states.values()].filter(state=>state==='dispatched').length);
      return observed;
    };
    try{
      for(let index=0;index<=capacity;index++){const child=worker(directory);workers.push(child);await child.wait('ready','ready');}
      for(let index=0;index<capacity;index++){
        await workers[index]!.command('acquire',`attempt-${index}`,capacity,'held');states.set(index,'held');
        if(index===victim?lost==='dispatched':(dispatchMask&(1<<index))!==0){
          await workers[index]!.command('dispatch',`attempt-${index}`,capacity);states.set(index,'dispatched');
        }
        inspect();
      }
      const queued=await workers[capacity]!.command('acquire','waiting',capacity,'queued');
      assert.equal(inspect().counts.queued,1);
      await workers[victim]!.stop();audit.recover();
      if(lost==='held'){
        states.delete(victim);
        await workers[capacity]!.wait(queued,'held');states.set(capacity,'held');
        assert.equal(inspect().counts.queued,0);
        await workers[capacity]!.command('dispatch','waiting',capacity);states.set(capacity,'dispatched');inspect();
        await workers[capacity]!.command('finish','waiting',capacity);states.delete(capacity);inspect();
      }else{
        states.set(victim,'unknown');assert.equal(inspect().counts.queued,1);
        await workers[capacity]!.command('cancel','waiting',capacity);await workers[capacity]!.wait(queued,'cancelled');
        assert.equal(inspect().counts.queued,0);
      }
      // Rotate release order using generated data; acknowledgements make every
      // inspected state a real cross-process barrier, not a timing assumption.
      for(let offset=0;offset<capacity;offset++){
        const index=(pick+offset)%capacity;if(index===victim)continue;
        await workers[index]!.command(states.get(index)==='dispatched'?'finish':'close',`attempt-${index}`,capacity);
        states.delete(index);inspect();
      }
      assert.equal(inspect().occupied,lost==='dispatched'?1:0);
    }finally{
      await Promise.all(workers.map(child=>child.stop()));audit.close();rmSync(directory,{recursive:true,force:true});
    }
  }),{seed:20261025,numRuns:8});
},30_000);
