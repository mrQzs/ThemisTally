import { ProviderPermitStore } from '@themis/quizs-base/permits';
import type { Permit } from '@themis/quizs-base/permits';
const store=new ProviderPermitStore(process.argv[2]!);
const leases=new Map<string,Permit>(),controllers=new Map<string,AbortController>();
type Command={request:string;op:'acquire'|'dispatch'|'finish'|'close'|'cancel';attempt:string;capacity:number};
process.on('message',(raw:Command)=>{
  const reply=(status:string)=>process.send?.({request:raw.request,status});
  void (async()=>{
    if(raw.op==='acquire'){
      const controller=new AbortController();controllers.set(raw.attempt,controller);
      try{
        const permit=await store.acquire({scope:'generated/schedule',capacity:raw.capacity,attemptId:raw.attempt,signal:controller.signal,
          onQueued:async()=>{reply('queued');}});
        leases.set(raw.attempt,permit);reply('held');
      }catch(error){
        if((error as {errorClass?:string}).errorClass==='CANCELLED')reply('cancelled');
        else throw error;
      }
    }else{
      if(raw.op==='cancel')controllers.get(raw.attempt)!.abort();
      else if(raw.op==='dispatch')leases.get(raw.attempt)!.dispatch();
      else if(raw.op==='finish')leases.get(raw.attempt)!.finish('complete');
      else leases.get(raw.attempt)!.close();
      reply('done');
    }
  })().catch(error=>process.send?.({request:raw.request,status:'error',error:String(error)}));
});
process.on('disconnect',()=>{store.close();process.exitCode=0;});
process.send?.({request:'ready',status:'ready'});
