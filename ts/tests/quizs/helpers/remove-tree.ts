import {rmSync} from 'node:fs';

// Windows note: after a Job hard-kill the kernel releases process cwd/handle locks
// asynchronously, so an immediate rmSync can hit EBUSY/EPERM for a short window.
// Node's rmSync maxRetries covers this, but Bun's rmSync ignores maxRetries/retryDelay
// (throws immediately), so the retry loop lives here for both runtimes. Atomics.wait is
// the portable synchronous sleep usable in sync test teardown.
export function removeTree(dir:string,{timeoutMs=10_000,intervalMs=100}={}):void{
  const deadline=Date.now()+timeoutMs;
  for(;;){
    try{rmSync(dir,{recursive:true,force:true});return;}
    catch(error){
      const code=(error as {code?:string}).code;
      if(code!=='EBUSY'&&code!=='EPERM'&&code!=='EACCES'&&code!=='ENOTEMPTY')throw error;
      if(Date.now()>=deadline)throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,intervalMs);
    }
  }
}
