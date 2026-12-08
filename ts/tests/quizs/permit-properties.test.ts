import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import type { Permit } from '@themis/quizs-base/permits';

test('generated permit histories match an independent set model and never over-admit', async()=>{
  await fc.assert(fc.asyncProperty(fc.integer({min:1,max:4}),fc.array(fc.record({
    action:fc.constantFrom('acquire','dispatch','complete','cancel','close','recover'),pick:fc.nat(1000),
  }),{minLength:1,maxLength:60}),async(capacity,commands)=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-permit-property-'));
    const store=new ProviderPermitStore(directory);
    const active=new Set<string>();const uncertain=new Set<string>();
    const leases:{id:string;permit:Permit;state:'held'|'sent'|'unknown'|'done'}[]=[];
    try{
      for(const [index,command] of commands.entries()){
        if(command.action==='acquire'||leases.length===0){
          const id=`p-${index}`,controller=new AbortController();const full=active.size===capacity;
          const result=store.acquire({scope:'property-scope',capacity,attemptId:id,signal:controller.signal,onQueued:async()=>{controller.abort();}});
          if(full)await assert.rejects(result,(e:any)=>e.errorClass==='CANCELLED');
          else{const permit=await result;leases.push({id,permit,state:'held'});active.add(id);}
        }else if(command.action==='recover')store.recover();
        else{
          const selected=leases[command.pick%leases.length]!;
          if(command.action==='dispatch'&&selected.state==='held'){selected.permit.dispatch();selected.state='sent';}
          else if(command.action==='complete'&&(selected.state==='sent'||selected.state==='unknown')){
            selected.permit.finish('complete');selected.state='done';active.delete(selected.id);uncertain.delete(selected.id);
          }else if(command.action==='cancel'||command.action==='close'){
            selected.permit.close();
            if(selected.state==='held'){selected.state='done';active.delete(selected.id);}
            else if(selected.state==='sent'){selected.state='unknown';uncertain.add(selected.id);}
          }
        }
        const observed=store.inspect('property-scope');
        assert.equal(observed.occupied,active.size);assert.equal(observed.counts.unknown_remote,uncertain.size);
        assert.equal(observed.counts.queued,0);assert.ok(observed.occupied<=capacity);
      }
    }finally{store.close();rmSync(directory,{recursive:true,force:true});}
  }),{seed:20261024,numRuns:120});
});
