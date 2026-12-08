import { ProviderPermitStore } from '@themis/quizs-base/permits';
const store=new ProviderPermitStore(process.argv[2]!);
const permit=await store.acquire({scope:'provider/account/plan',capacity:1,attemptId:`child-${process.pid}`,signal:new AbortController().signal});
if(process.argv[3]==='dispatched')permit.dispatch();
process.stdout.write('READY\n');
setInterval(()=>{},1000);
