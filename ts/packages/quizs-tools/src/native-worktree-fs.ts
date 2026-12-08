import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {QuizsError} from '@themis/quizs-contracts';

// Handle-level live-worktree file backend (design §3.2, E-14/E-15, B-04, Q3-30). The native
// binary resolves every path component relative to verified directory handles, rejects reparse
// points, hard links, 8.3 aliases and the E-14 string forms, and publishes writes atomically.
// A clean native error response means zero publication (B-04), so it is recorded as a failed
// action; when the backend dies without a verdict the effect of a write cannot be known and the
// caller must treat it as UNKNOWN.
//
// Native output bounds (backstop: the wrapper kills the backend above MAX_BACKEND_STDOUT_BYTES):
// read: file content is capped at 4 MiB (SIZE error above), so content_base64 stays under ~5.4 MiB.
// grep: match serialization stops at GREP_MAX_OUTPUT_BYTES (1 MiB) and at --limit, marking truncated.
// find/ls: bounded by --limit (<=2000 entries); entries with relative paths over 1024 bytes are
// skipped and counted (they could not be addressed by any tool call anyway).
export interface WorktreeFsRequest {
  operation:'read'|'write'|'edit'|'find'|'ls'|'grep';
  root:string;
  path?:string;pattern?:string;glob?:string;literal?:boolean;ignoreCase?:boolean;
  context?:number;limit?:number;expectedSha256?:string;
  stdin?:string;
}
export interface WorktreeFsRunOptions {signal:AbortSignal;deadlineMonotonicMs:number}
export type WorktreeFsResponse=Record<string,unknown>&{ok:boolean};
export interface WorktreeFsBackend {run(request:WorktreeFsRequest,options:WorktreeFsRunOptions):Promise<WorktreeFsResponse>}

const POLICY_REASONS=new Set(['PATH','REPARSE_POINT','HARD_LINK','ALIAS']);
const PROVIDER_REASONS=new Set(['INVALID_REGEX','STDIN','DECODE']);
// Hard backstop well above every documented native bound (largest: a 4 MiB read as ~5.4 MiB base64).
const MAX_BACKEND_STDOUT_BYTES=16*1024*1024;
// Only write and edit can have effects; when they end without a verdict the effect is unknown. Since TT M21 the turn also lets a
// POLICY refusal of the other four come back to the model under its denial bound (worktree-tools.ts isWorktreeReadDenial).
export const sideEffectFree=(operation:WorktreeFsRequest['operation']):boolean=>operation==='read'||operation==='grep'||operation==='find'||operation==='ls';

export function createNativeWorktreeFs(executable:string):WorktreeFsBackend {
  if(!/^[A-Za-z]:\\[^\u0000-\u001f"]+\.exe$/iu.test(executable)||!existsSync(executable))
    throw new QuizsError('USAGE','Native worktree file backend is unavailable',2);
  return {run(request:WorktreeFsRequest,options:WorktreeFsRunOptions):Promise<WorktreeFsResponse> {
    const cancelled=(source:'signal'|'deadline'|'output_limit',started:boolean):QuizsError=>{
      const effect=started?(sideEffectFree(request.operation)?'not_started':'unknown'):'not_started';
      return new QuizsError('CANCELLED','Native file operation stopped before it reported',5,
        {operation:request.operation,cancel_source:source,effect_status:effect});
    };
    // Nothing was created yet, so both effects and processes are provably absent.
    if(options.signal.aborted)return Promise.reject(cancelled('signal',false));
    const remaining=options.deadlineMonotonicMs-performance.now();
    if(remaining<=0)return Promise.reject(cancelled('deadline',false));
    return new Promise((resolve,reject)=>{
      const args=['--operation',request.operation,'--root',request.root];
      if(request.path!==undefined)args.push('--path',request.path);
      if(request.pattern!==undefined)args.push('--pattern',request.pattern);
      if(request.glob!==undefined)args.push('--glob',request.glob);
      if(request.literal)args.push('--literal');
      if(request.ignoreCase)args.push('--ignore-case');
      if(request.context!==undefined)args.push('--context',String(request.context));
      if(request.limit!==undefined)args.push('--limit',String(request.limit));
      if(request.expectedSha256!==undefined)args.push('--expected-sha256',request.expectedSha256);
      const child=spawn(executable,args,{stdio:['pipe','pipe','ignore'],windowsHide:true});
      let stdout='';let stdoutBytes=0;let settled=false;
      let timer:NodeJS.Timeout|undefined;
      const abort=()=>stop('signal');
      const cleanup=()=>{if(timer)clearTimeout(timer);options.signal.removeEventListener('abort',abort);};
      const stop=(source:'signal'|'deadline'|'output_limit')=>{
        if(settled)return;settled=true;cleanup();
        child.kill();
        reject(cancelled(source,true));
      };
      child.on('error',()=>{
        if(settled)return;settled=true;cleanup();
        reject(new QuizsError('TOOL_ERROR','Native file backend did not start',4,
          {operation:request.operation,effect_status:'not_started'}));
      });
      child.stdout.on('data',(chunk:Buffer)=>{
        stdoutBytes+=chunk.length;
        // A backend beyond every documented bound is not trusted to terminate; end it. A write
        // killed here may have published, so the effect stays unknown.
        if(stdoutBytes>MAX_BACKEND_STDOUT_BYTES){stop('output_limit');return;}
        stdout+=chunk.toString('utf8');
      });
      child.on('close',code=>{
        if(settled)return;settled=true;cleanup();
        const line=stdout.split(/\r?\n/).find(candidate=>candidate.startsWith('{'));
        let response:WorktreeFsResponse|undefined;
        if(line){try{response=JSON.parse(line) as WorktreeFsResponse;}catch{response=undefined;}}
        if(response&&response.ok===true){resolve(response);return;}
        if(response&&response.ok===false&&typeof response.reason==='string'){
          const reason=response.reason;
          if(reason==='ISOLATION_UNRESTORED'||reason==='ISOLATION_STATE'){
            reject(new QuizsError('ISOLATION_UNRESTORED','Worktree requires isolation repair before reuse or handoff',7,
              {operation:request.operation,reason,effect_status:'not_started',isolation_state:'isolation_unrestored',worktree_handoff_allowed:false}));return;
          }
          const errorClass=POLICY_REASONS.has(reason)?'POLICY':PROVIDER_REASONS.has(reason)?'PROVIDER_FORMAT':
            reason==='ARGUMENTS'?'USAGE':'TOOL_ERROR';
          const exitCode=errorClass==='POLICY'?6:errorClass==='USAGE'?2:4;
          // The backend reports every rejection before publishing anything: zero publication.
          reject(new QuizsError(errorClass,'Native file operation was rejected',exitCode,
            {operation:request.operation,reason,effect_status:'failed'}));
          return;
        }
        reject(new QuizsError('TOOL_ERROR','Native file backend did not report a verdict',4,
          {operation:request.operation,effect_status:'unknown',exit_code:code}));
      });
      child.stdin.on('error',()=>{/* a failed spawn is reported through the child error event */});
      child.stdin.end(request.stdin??'');
      options.signal.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>stop('deadline'),remaining);
    });
  }};
}
