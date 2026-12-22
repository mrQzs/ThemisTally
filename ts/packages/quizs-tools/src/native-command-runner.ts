import {spawn,execFile} from 'node:child_process';
import fs,{existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {QuizsError} from '@themis/quizs-contracts';
import type {CommandRunner,CommandRunOptions,CommandOutcome} from './worktree-tools.ts';
import type {ResolvedCommand} from './command-policy.ts';
import {nativeJobLimitArguments,readNativeJobLimits} from './native-job-limits.ts';
import type {NativeJobLimits} from './native-job-limits.ts';

export const NATIVE_RESTORE_GRACE_MS=5000;
type RunnerEvent={type:'started'}|{type:'output';stream:'stdout'|'stderr';data:string}|
  {type:'exit';code:number|null;ended:CommandOutcome['ended']}|{type:'error';reason:string;started:boolean}|
  {type:'domain';state:string}|{type:'isolation';state:'restored'|'isolation_unrestored';snapshot_path_base64?:string};

function acceptRestoration(event:Extract<RunnerEvent,{type:'isolation'}>):'restored'|'isolation_unrestored' {
  if(event.state!=='restored')return 'isolation_unrestored';
  if(event.snapshot_path_base64){
    try{fs.unlinkSync(Buffer.from(event.snapshot_path_base64,'base64').toString('utf8'));}
    catch{return 'isolation_unrestored';}
  }
  return 'restored';
}

// This is also the handoff gate: inspection never clears a marker. Repair uses the same caller-
// observed restoration/deletion boundary as a command; neither reads workspace files or credentials.
export function nativeWorktreeIsolation(executable:string,cwd:string,repair=false,timeoutMs=NATIVE_RESTORE_GRACE_MS):Promise<{state:'restored'|'isolation_unrestored';snapshot_path:string|null}> {
  return new Promise((resolve,reject)=>{
    execFile(executable,[repair?'--repair-isolation':'--isolation-status','--cwd',cwd],
      {windowsHide:true,encoding:'utf8',timeout:timeoutMs,maxBuffer:65536},(error,stdout)=>{
        let event:Extract<RunnerEvent,{type:'isolation'}>|undefined;
        try{for(const line of stdout.split(/\r?\n/).filter(Boolean)){
          const value=JSON.parse(line) as RunnerEvent;if(value.type==='isolation')event=value;
        }}catch{/* A missing/unreadable verdict is not evidence of restored isolation. */}
        if(!event||!['restored','isolation_unrestored'].includes(event.state)){
          reject(new QuizsError('ISOLATION_UNRESTORED','Worktree isolation could not be confirmed',7,
            {isolation_state:'isolation_unrestored',worktree_handoff_allowed:false,effect_status:'not_started'}));return;
        }
        resolve({state:error?'isolation_unrestored':repair?acceptRestoration(event):event.state,
          snapshot_path:event.snapshot_path_base64?Buffer.from(event.snapshot_path_base64,'base64').toString('utf8'):null});
      });
  });
}

function hasGitSegment(targetPath:string):boolean {
  const parts=resolve(targetPath).split(/[\\/]+/u).filter(Boolean);
  return parts.some(part=>(process.platform==='win32'?part.toLowerCase()==='.git':part==='.git'));
}

function hasGitEntry(rootPath:string):boolean {
  try{
    fs.lstatSync(join(rootPath,'.git'));
    return true;
  }catch(error){
    const code=(error as NodeJS.ErrnoException|undefined)?.code;
    return code!=='ENOENT'&&code!=='ENOTDIR';
  }
}

export function createNativeCommandRunner(executable:string,limits:NativeJobLimits=readNativeJobLimits(),restoreGraceMs=NATIVE_RESTORE_GRACE_MS):CommandRunner {
  if(!/^[A-Za-z]:\\[^\u0000-\u001f"]+\.exe$/iu.test(executable)||!existsSync(executable))throw new QuizsError('USAGE','Native worktree runner is unavailable',2);
  const restoreGrace=Math.max(NATIVE_RESTORE_GRACE_MS,restoreGraceMs);
  return {
    async assertRestored(cwd:string):Promise<void>{
      const status=await nativeWorktreeIsolation(executable,cwd);
      if(status.state!=='restored')throw new QuizsError('ISOLATION_UNRESTORED','Worktree requires isolation repair before reuse or handoff',7,
        {isolation_state:'isolation_unrestored',worktree_handoff_allowed:false,effect_status:'not_started'});
    },
    run(command:ResolvedCommand,options:CommandRunOptions):Promise<CommandOutcome>{
      if(options.writableRoot!==undefined){
        if(typeof options.writableRoot!=='string'||!options.writableRoot.trim()){
          return Promise.reject(new QuizsError('POLICY','Command writableRoot must be a non-empty path',6,
            {cwd:options.cwd,writableRoot:options.writableRoot,effect_status:'not_started'}));
        }
        const resolvedWritableRoot=resolve(options.writableRoot);
        let realWritableRoot:string;
        try{
          const stat=fs.lstatSync(resolvedWritableRoot);
          if(stat.isSymbolicLink()||!stat.isDirectory()){
            return Promise.reject(new QuizsError('POLICY','Command writableRoot must be a non-reparse directory',6,
              {cwd:options.cwd,writableRoot:options.writableRoot,effect_status:'not_started'}));
          }
          realWritableRoot=fs.realpathSync(resolvedWritableRoot);
          const realStat=fs.lstatSync(realWritableRoot);
          if(realStat.isSymbolicLink()||!realStat.isDirectory()){
            return Promise.reject(new QuizsError('POLICY','Command writableRoot must be a non-reparse directory',6,
              {cwd:options.cwd,writableRoot:options.writableRoot,effect_status:'not_started'}));
          }
        }catch{
          return Promise.reject(new QuizsError('POLICY','Command writableRoot could not be resolved',6,
            {cwd:options.cwd,writableRoot:options.writableRoot,effect_status:'not_started'}));
        }
        if(hasGitSegment(resolvedWritableRoot)||hasGitSegment(realWritableRoot)||hasGitEntry(realWritableRoot)){
          return Promise.reject(new QuizsError('POLICY','Command writableRoot cannot be or contain a .git directory',6,
            {cwd:options.cwd,writableRoot:options.writableRoot,effect_status:'not_started'}));
        }
      }
      if(options.signal.aborted)return Promise.resolve({started:false,exit_code:null,ended:'cancelled'});
      const remaining=Math.max(0,Math.floor(options.deadlineMonotonicMs-performance.now()));
      if(remaining===0)return Promise.resolve({started:false,exit_code:null,ended:'deadline'});
      const args=['--control-stdin','--application',command.application,'--cwd',options.cwd,
        ...(options.writableRoot!==undefined?['--writable-root',options.writableRoot]:[]),
        '--command-line',command.commandLine,'--deadline-ms',String(remaining),
        ...nativeJobLimitArguments(limits),...Object.entries(command.environment).flatMap(([key,value])=>['--env',`${key}=${value}`])];
      const child=spawn(executable,args,{cwd:options.cwd,stdio:['pipe','pipe','ignore'],windowsHide:true});
      return new Promise(resolve=>{
        let started=false,ended:CommandOutcome['ended']='exited',exitCode:number|null=null,settled=false,buffer='',exitSeen=false;
        let isolation:CommandOutcome['isolation_state']='isolation_unrestored';
        let requested:CommandOutcome['ended']|undefined,grace:NodeJS.Timeout|undefined;
        let restoreUntil=options.deadlineMonotonicMs+restoreGrace;
        const finish=()=>{
          if(settled)return;settled=true;
          clearTimeout(timer);if(grace)clearTimeout(grace);options.signal.removeEventListener('abort',abort);
          resolve({started,exit_code:exitCode,ended:requested??(started&&!exitSeen&&isolation!=='isolation_unrestored'?'cancelled':ended),...(isolation!==undefined?{isolation_state:isolation}:{})});
        };
        const stop=(reason:CommandOutcome['ended'])=>{
          if(settled||requested)return;
          requested=reason;
          restoreUntil=Math.min(restoreUntil,performance.now()+restoreGrace);
          child.stdin.write(reason+'\n');
          // Hard termination is only the backstop. Without an observed restoration the native
          // journal remains outside the Low root and every later ingress refuses that identity.
          grace=setTimeout(()=>child.kill(),restoreGrace);
        };
        const abort=()=>stop('cancelled');
        const timer=setTimeout(()=>stop('deadline'),remaining);
        child.stdin.on('error',()=>{}); // Broken control pipe is settled by close, never interpreted as restoration.
        child.stdout.on('data',(chunk:Buffer)=>{
          buffer+=chunk.toString('utf8');
          for(;;){
            const newline=buffer.indexOf('\n');if(newline<0)return;
            const line=buffer.slice(0,newline);buffer=buffer.slice(newline+1);if(!line)continue;
            let event:RunnerEvent;try{event=JSON.parse(line) as RunnerEvent;}catch{stop('cancelled');continue;}
            if(event.type==='started'){started=true;continue;}
            if(event.type==='output'){
              if(requested)continue;
              try{if(options.onOutput(event.stream,Buffer.from(event.data,'base64'))==='stop')stop('output_limit');}catch{stop('cancelled');}
              continue;
            }
            if(event.type==='isolation'){
              isolation=performance.now()<=restoreUntil?acceptRestoration(event):'isolation_unrestored';continue;
            }
            if(event.type==='exit'){exitSeen=true;exitCode=event.code;ended=event.ended;continue;}
            if(event.type==='error'&&event.started)started=true;
          }
        });
        child.on('error',()=>{if(!child.pid)isolation='not_entered';finish();});
        child.on('close',finish);
        options.signal.addEventListener('abort',abort,{once:true});
        if(options.signal.aborted)abort();
      });
    }
  };
}
