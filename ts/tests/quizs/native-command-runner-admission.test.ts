import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import {nativeWorktreeIsolation} from '@themis/quizs-tools/native-command-runner';
import {nativeDirectory} from './helpers/native-directory.ts';
import {removeTree} from './helpers/remove-tree.ts';

const here=dirname(fileURLToPath(import.meta.url));
const runnerExe=join(nativeDirectory,'worktree-runner.exe');
const barrierExe=join(nativeDirectory,'test','worktree-runner-barrier.exe');
const limitArgs=['--job-active-process-limit','16','--job-memory-limit-bytes',String(512*1024*1024),'--job-limits-basis','q3-b03-admission'];
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}};
const waitFor=async(predicate:()=>boolean,timeoutMs:number)=>{const until=Date.now()+timeoutMs;for(;;){if(predicate())return true;if(Date.now()>until)return false;await new Promise(resolve=>setTimeout(resolve,50));}};

interface BarrierEvent {type:string;stage?:string;pid?:number;child_pid?:number}
const runBarrier=(stage:'pre_create'|'post_create',cwd:string,childScript:string)=>new Promise<{event:BarrierEvent;childAliveBeforeKill:boolean}>(resolve=>{
  const command=['--application',process.execPath,'--cwd',cwd,'--command-line',windowsCommandLine([process.execPath,'-e',childScript]),'--deadline-ms','60000',...limitArgs,'--test-barrier',stage];
  const runner=spawn(barrierExe,command,{cwd,stdio:['ignore','pipe','ignore'],windowsHide:true});
  let buffer='';let event:BarrierEvent|undefined;let childAliveBeforeKill=false;let killed=false;
  const kill=()=>{if(killed)return;killed=true;
    if(event?.child_pid!==undefined)childAliveBeforeKill=alive(event.child_pid);
    runner.kill();};
  runner.stdout.on('data',(chunk:Buffer)=>{
    buffer+=chunk.toString('utf8');
    for(;;){const newline=buffer.indexOf('\n');if(newline<0)break;const line=buffer.slice(0,newline);buffer=buffer.slice(newline+1);
      if(!line)continue;const parsed=JSON.parse(line) as BarrierEvent;
      if(parsed.type==='test_barrier'&&parsed.stage===stage){event=parsed;kill();return;}}
  });
  const timer=setTimeout(kill,20000);
  runner.on('close',()=>{clearTimeout(timer);resolve({event:event??{type:'missing'},childAliveBeforeKill});});
});

test.skipIf(process.platform!=='win32'||!existsSync(runnerExe))('B-03 nested Job: a deadline still ends the whole tree when the runner itself is inside an outer Job',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-b03-nested-'));
  try{
    const host=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',join(here,'helpers','b03-nested-host.ps1'),
      '-Runner',runnerExe,'-Node',process.execPath,'-ChildScript',join(here,'helpers','b03-nested-child.cjs'),'-Cwd',dir],
      {encoding:'utf8',windowsHide:true,timeout:60000});
    const jsonLine=(host.stdout??'').split(/\r?\n/).filter(line=>line.startsWith('{')).at(-1);
    assert.ok(jsonLine,`nested host produced no JSON verdict (exit ${host.status}): ${(host.stderr??'').slice(0,500)}`);
    const result=JSON.parse(jsonLine) as Record<string,unknown>;
    assert.deepEqual([result['assigned'],result['resumed'],result['control_child_alive'],result['control_grandchild_alive']],[true,true,true,true]);
    assert.equal(result['child_dead_after_deadline'],true);
    assert.equal(result['grandchild_dead_after_deadline'],true);
    assert.equal(result['wait_result'],0);
    assert.equal(result['verdict'],'PASS');
  }finally{await nativeWorktreeIsolation(runnerExe,dir,true);removeTree(dir);}
},60000);

test.skipIf(process.platform!=='win32'||!existsSync(barrierExe))('B-03 parent death after creation but before resume reclaims the suspended admitted child',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-b03-postcreate-'));
  try{
    const childScript='setTimeout(()=>{},60000);';
    const {event,childAliveBeforeKill}=await runBarrier('post_create',dir,childScript);
    assert.equal(event.type,'test_barrier');
    const childPid=event.child_pid;
    assert.ok(Number.isSafeInteger(childPid)&&childPid!>0,`barrier did not report a child pid: ${JSON.stringify(event)}`);
    assert.equal(childAliveBeforeKill,true,'the admitted child was not alive while the runner was still alive');
    assert.equal(await waitFor(()=>!alive(childPid!),5000),true,'suspended child survived the death of the runner before resume');
  }finally{await nativeWorktreeIsolation(runnerExe,dir,true);removeTree(dir);}
});

test.skipIf(process.platform!=='win32'||!existsSync(barrierExe))('B-03 parent death before process creation never creates the child',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-b03-precreate-')),marker=join(dir,'child.pid');
  try{
    const childScript=`require('node:fs').writeFileSync(${JSON.stringify(marker)},String(process.pid));setTimeout(()=>{},60000);`;
    const {event}=await runBarrier('pre_create',dir,childScript);
    assert.equal(event.type,'test_barrier');
    assert.equal(await waitFor(()=>existsSync(marker),1500),false,'a child process ran although the runner was killed before creation');
  }finally{await nativeWorktreeIsolation(runnerExe,dir,true);removeTree(dir);}
});