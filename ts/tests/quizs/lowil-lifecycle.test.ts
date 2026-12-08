import { afterAll, test } from 'bun:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn,spawnSync} from 'node:child_process';
import {existsSync,mkdtempSync,mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createNativeCommandRunner,nativeWorktreeIsolation,NATIVE_RESTORE_GRACE_MS} from '@themis/quizs-tools/native-command-runner';
import {createNativeWorktreeFs} from '@themis/quizs-tools/native-worktree-fs';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import {nativeJobLimitArguments} from '@themis/quizs-tools/native-job-limits';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {FakeProvider} from '@themis/quizs-providers/fake';
import {runTurn} from '@themis/quizs-core/turn';
import {LocalPermissions} from '@themis/quizs-core/permissions';
import {WORKTREE_PERMISSION_REVISION} from '@themis/quizs-contracts/authorization';
import type {QuizsEvent} from '@themis/quizs-contracts';
import {nativeDirectory} from './helpers/native-directory.ts';
import {removeTree} from './helpers/remove-tree.ts';

const executable=process.env.QUIZS_NATIVE_RUNNER_PATH??join(nativeDirectory,'worktree-runner.exe');
const stallRestoreExe=join(nativeDirectory,'test','worktree-runner-stall-restore.exe');
const restoreMismatchExe=process.env.QUIZS_NATIVE_RESTORE_MISMATCH_PATH??join(nativeDirectory,'test','worktree-runner-restore-mismatch.exe');
const jobLimits={activeProcessLimit:16,memoryLimitBytes:268435456,basis:'independent-label-review'};
const observations:unknown[]=[];
afterAll(()=>{if(process.env.QUIZS_REVIEW_EVIDENCE)writeFileSync(join(process.env.QUIZS_REVIEW_EVIDENCE,'lowil-observations.json'),JSON.stringify(observations,null,2)+'\n');});

function securitySnapshot(root:string){
  const directory=mkdtempSync(join(tmpdir(),'quizs-review-acl-')),path=join(directory,'acl.txt');
  try{
    execFileSync('icacls.exe',[root,'/save',path],{encoding:'utf8',windowsHide:true,timeout:5000});
    const raw=readFileSync(path,'utf16le').replaceAll('\u0000','');
    const line=raw.split(/\r?\n/).find(line=>line.includes('D:'));
    assert.ok(line,'the security observer must actually return a descriptor');
    const dacl=line.match(/D:.*?(?=S:|$)/)?.[0];assert.ok(dacl);
    return {dacl,integrity:line.match(/\(ML;[^)]*;;;([^)]*)\)/)?.[1]??'ME'};
  }finally{removeTree(directory);}
}
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}};
const command=(script:string)=>{
  const argv=[process.execPath,'-e',script];
  return {program:'git' as const,application:process.execPath,argv,commandLine:windowsCommandLine(argv),environment:{}};
};
const treeScript="const fs=require('node:fs'),cp=require('node:child_process');fs.writeFileSync('effect.txt','partial');"+
  "const child=cp.spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{detached:true,stdio:'ignore'});"+
  "process.stdout.write(JSON.stringify({tmp:process.env.TEMP,pid:process.pid,runner:process.ppid,grand:child.pid})+'\\n');setTimeout(()=>{},60000)";
type Tree={tmp:string;pid:number;runner:number;grand:number};

for(const mode of ['cancel','output-stop','deadline'] as const){
  test.skipIf(process.platform!=='win32')('Low IL label and DACL must be restored after '+mode,async()=>{
    const temp=mkdtempSync(join(tmpdir(),'quizs-review-label-')),cwd=join(temp,'root'),control=join(temp,'control');
    mkdirSync(cwd);mkdirSync(control);
    execFileSync('icacls.exe',[control,'/setintegritylevel','Low'],{windowsHide:true,timeout:5000});
    assert.equal(securitySnapshot(control).integrity,'LW','positive label control');
    execFileSync('icacls.exe',[cwd,'/inheritance:r','/grant',`${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)(M)`],{windowsHide:true,timeout:5000});
    mkdirSync(join(cwd,'nested'));writeFileSync(join(cwd,'nested','existing.txt'),'before');
    const entries=[cwd,join(cwd,'nested'),join(cwd,'nested','existing.txt')];
    const before=entries.map(securitySnapshot);
    const controller=new AbortController(),deadline=performance.now()+(mode==='deadline'?1500:10000);
    let output='',tree:Tree|undefined,during:ReturnType<typeof securitySnapshot>|undefined,stoppedAt=deadline;
    const runner=createNativeCommandRunner(executable,jobLimits);
    try{
      const outcome=await runner.run(command(treeScript),{cwd,deadlineMonotonicMs:deadline,signal:controller.signal,onOutput(_stream,chunk){
        output+=chunk.toString('utf8');
        if(!tree&&output.includes('\n')){
          tree=JSON.parse(output.trim()) as Tree;during=securitySnapshot(cwd);
          if(mode==='cancel'){stoppedAt=performance.now();controller.abort();}
          else if(mode==='output-stop'){stoppedAt=performance.now();return 'stop';}
        }
        return 'continue';
      }});
      const restoreMs=performance.now()-stoppedAt,afterState=entries.map(securitySnapshot);
      observations.push({mode,outcome,before,during,after:afterState,tree,stop_to_close_ms:restoreMs});
      assert.equal(outcome.started,true);
      assert.equal(outcome.ended,mode==='cancel'?'cancelled':mode==='output-stop'?'output_limit':'deadline');
      assert.equal(during?.integrity,'LW','observer must see the actual running Low root');
      assert.deepEqual(afterState,before,'ordinary stop must not leave a reusable worktree at Low integrity');
      assert.equal(outcome.isolation_state,'restored');
      assert.ok(tree);assert.equal(alive(tree.pid),false);assert.equal(alive(tree.grand),false);
      assert.equal(securitySnapshot(join(cwd,'effect.txt')).integrity,'ME','new child objects must not stay Low after restoration');
      const status=await nativeWorktreeIsolation(executable,cwd);
      assert.equal(status.state,'restored');assert.ok(status.snapshot_path);assert.equal(existsSync(status.snapshot_path),false);
      assert.ok(restoreMs<NATIVE_RESTORE_GRACE_MS+1000,`observed stop/restore took ${restoreMs} ms`);
    }finally{
      await nativeWorktreeIsolation(join(nativeDirectory,'worktree-runner.exe'),cwd,true);
      removeTree(temp);if(tree)removeTree(dirname(tree.tmp));
    }
  },30000);
}

for(const mode of ['external-kill','restore-grace'] as const){
  const target=mode==='restore-grace'?stallRestoreExe:executable;
  test.skipIf(process.platform!=='win32'||!existsSync(target))('Low IL '+mode+' leaves a durable refusal until snapshot repair',async()=>{
    const temp=mkdtempSync(join(tmpdir(),'quizs-review-isolation-')),cwd=join(temp,'root');mkdirSync(cwd);
    const before=securitySnapshot(cwd),controller=new AbortController();
    const runner=createNativeCommandRunner(target,jobLimits);
    let output='',ready!:(tree:Tree)=>void,tree:Tree|undefined,watchdog:ReturnType<typeof setTimeout>|undefined;
    const seen=new Promise<Tree>(resolve=>{ready=resolve;});
    const running=runner.run(command(treeScript),{cwd,deadlineMonotonicMs:performance.now()+30000,signal:controller.signal,onOutput(_stream,chunk){
      output+=chunk.toString('utf8');if(!tree&&output.includes('\n')){tree=JSON.parse(output.trim()) as Tree;ready(tree);}return 'continue';
    }});
    try{
      tree=await Promise.race([seen,running.then(()=>{throw new Error('runner ended before the live-tree marker');})]);
      assert.equal(alive(tree.pid),true);assert.equal(alive(tree.grand),true,'positive live descendant control');
      const inFlight=await nativeWorktreeIsolation(executable,cwd);
      assert.equal(inFlight.state,'isolation_unrestored');assert.ok(inFlight.snapshot_path);
      assert.ok(!inFlight.snapshot_path.startsWith(cwd+sep),'snapshot must be outside the work root');
      assert.ok(statSync(inFlight.snapshot_path).size>12,'snapshot must already contain the security descriptor');
      assert.equal(securitySnapshot(dirname(inFlight.snapshot_path)).integrity,'ME');
      assert.equal(securitySnapshot(cwd).integrity,'LW');
      assert.equal((await nativeWorktreeIsolation(executable,cwd,true)).state,'isolation_unrestored','repair cannot race a live journal owner');
      const stopAt=performance.now();
      if(mode==='external-kill')process.kill(tree.runner);else controller.abort();
      const outcome=await Promise.race([running,new Promise<null>(done=>{watchdog=setTimeout(()=>done(null),NATIVE_RESTORE_GRACE_MS+2000);})]);
      if(watchdog)clearTimeout(watchdog);
      assert.ok(outcome,'bounded restoration grace did not terminate the unresponsive runner');
      const elapsed=performance.now()-stopAt;
      const stranded=await nativeWorktreeIsolation(executable,cwd);
      observations.push({mode,outcome,before,stranded,tree,stop_to_close_ms:elapsed});
      assert.equal(outcome.started,true);assert.equal(outcome.isolation_state,'isolation_unrestored');
      assert.equal(stranded.state,'isolation_unrestored');assert.equal(existsSync(inFlight.snapshot_path),true);
      if(mode==='restore-grace'){
        assert.equal(outcome.ended,'cancelled');assert.ok(elapsed>=NATIVE_RESTORE_GRACE_MS-100);
        assert.ok(elapsed<NATIVE_RESTORE_GRACE_MS+3000);
      }
      const normal=createNativeCommandRunner(executable,jobLimits);
      await assert.rejects(normal.assertRestored!(cwd),{errorClass:'ISOLATION_UNRESTORED'});
      const denied=await normal.run(command("require('node:fs').writeFileSync('must-not-run','x')"),{
        cwd,deadlineMonotonicMs:performance.now()+5000,signal:new AbortController().signal,onOutput:()=> 'continue'});
      assert.equal(denied.started,false);assert.equal(denied.isolation_state,'isolation_unrestored');
      const fs=createNativeWorktreeFs(join(nativeDirectory,'worktree-fs.exe'));
      await assert.rejects(fs.run({operation:'write',root:cwd,path:'must-not-write',stdin:Buffer.from('x').toString('base64')+'\n'},
        {signal:new AbortController().signal,deadlineMonotonicMs:performance.now()+5000}),{errorClass:'ISOLATION_UNRESTORED'});
      const delegated=spawnSync(executable,['--job-only','--application',process.execPath,'--cwd',cwd,
        '--command-line',command("require('node:fs').writeFileSync('must-not-delegate','x')").commandLine,'--deadline-ms','5000',
        ...nativeJobLimitArguments(jobLimits),'--env',`SystemRoot=${process.env.SystemRoot}`,'--env',`PATH=${dirname(process.execPath)}`],{encoding:'utf8',windowsHide:true,timeout:10000});
      assert.equal(delegated.status,7);assert.match(delegated.stdout,/ISOLATION_UNRESTORED/);assert.doesNotMatch(delegated.stdout,/"type":"started"/);
      const store=new SessionStore(join(temp,'session')),permits=new ProviderPermitStore(join(temp,'permits')),events:QuizsEvent[]=[];
      try{
        const code=await runTurn({store,permits,sessionId:'blocked',prompt:'local only',system:'review',cwd,readonlyRoot:temp,
          provider:new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'done'}]}),tools:['read'],
          model:'fake-v1',thinking:'high',deadline:Date.now()+20000,testMode:true,budgets:{tool_preview_bytes:16384},
          worktree:{profile:{python:'C:\\Python\\python.exe',git:'C:\\Program Files\\Git\\cmd\\git.exe',gitConfig:{}},
            limits:{raw_bytes:262144,summary_bytes:4096,envelope_bytes:8192},formatRecoveryLimit:2,runner:normal,fs},
          onEvent:async e=>{events.push(e);}});
        assert.equal(code,7);assert.equal(events.filter(e=>e.type==='request').length,0,'blocked roots must fail before a provider request');
        assert.equal(events.at(-1)!.error_class,'ISOLATION_UNRESTORED');
        assert.deepEqual(events.at(-1)!.error_details,{isolation_state:'isolation_unrestored',worktree_handoff_allowed:false,effect_status:'not_started'});
        assert.equal(store.session('blocked').state,'BLOCKED');
        observations.push({mode,terminal:events.at(-1)});
      }finally{permits.close();store.close();}
      for(const file of ['must-not-run','must-not-write','must-not-delegate'])assert.equal(existsSync(join(cwd,file)),false);
      const repaired=await nativeWorktreeIsolation(executable,cwd,true);
      assert.equal(repaired.state,'restored');assert.equal(existsSync(inFlight.snapshot_path),false);
      assert.deepEqual(securitySnapshot(cwd),before);
      assert.equal(alive(tree.pid),false);assert.equal(alive(tree.grand),false);
      await normal.assertRestored!(cwd);
      const retry=await normal.run(command("require('node:fs').writeFileSync('repaired.txt','ok')"),{
        cwd,deadlineMonotonicMs:performance.now()+5000,signal:new AbortController().signal,onOutput:()=> 'continue'});
      assert.equal(retry.started,true);assert.equal(retry.exit_code,0);assert.equal(retry.isolation_state,'restored');
      assert.equal(readFileSync(join(cwd,'repaired.txt'),'utf8'),'ok');
    }finally{
      if(watchdog)clearTimeout(watchdog);
      controller.abort();if(tree&&alive(tree.runner))process.kill(tree.runner);await running;
      await nativeWorktreeIsolation(join(nativeDirectory,'worktree-runner.exe'),cwd,true);
      removeTree(temp);if(tree)removeTree(dirname(tree.tmp));
    }
  },45000);
}

test.skipIf(process.platform!=='win32'||!existsSync(restoreMismatchExe))('a restoration read-back mismatch keeps the snapshot and denies handoff until repair',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'quizs-review-restore-mismatch-')),cwd=join(temp,'root');mkdirSync(cwd);
  const before=securitySnapshot(cwd);
  try{
    const outcome=await createNativeCommandRunner(restoreMismatchExe,jobLimits).run(command('process.exitCode=0'),{
      cwd,deadlineMonotonicMs:performance.now()+5000,signal:new AbortController().signal,onOutput:()=> 'continue'});
    assert.equal(outcome.started,true);assert.equal(outcome.isolation_state,'isolation_unrestored');
    assert.equal(securitySnapshot(cwd).integrity,'LW','fault injection must actually perturb the restored descriptor');
    const status=await nativeWorktreeIsolation(executable,cwd);
    assert.equal(status.state,'isolation_unrestored');assert.ok(status.snapshot_path);assert.equal(existsSync(status.snapshot_path),true);
    assert.equal((await nativeWorktreeIsolation(executable,cwd,true)).state,'restored');
    assert.deepEqual(securitySnapshot(cwd),before);
  }finally{await nativeWorktreeIsolation(join(nativeDirectory,'worktree-runner.exe'),cwd,true);removeTree(temp);}
});

for(const cause of ['cancel','revoke'] as const)test.skipIf(process.platform!=='win32')('a '+cause+' turn reports unrestored isolation without renaming its error or completing its action',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'quizs-review-turn-isolation-')),cwd=join(temp,'root');mkdirSync(cwd);
  const store=new SessionStore(join(temp,'session')),permits=new ProviderPermitStore(join(temp,'permits'));
  const controller=new AbortController(),normal=createNativeCommandRunner(executable,jobLimits),events:QuizsEvent[]=[];
  let text='',tree:Tree|undefined;
  const permissions=new LocalPermissions({taskId:'killed',roleId:'review',tools:['bash'],policyRevision:WORKTREE_PERMISSION_REVISION});
  try{
    const code=await runTurn({store,permits,sessionId:'killed',prompt:'local only',system:'review',cwd,readonlyRoot:temp,
      provider:new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'',
        tool_calls:[{id:'effect',name:'bash',arguments:JSON.stringify({argv:['git','status']})}]}]}),tools:['bash'],
      model:'fake-v1',thinking:'high',deadline:Date.now()+20000,testMode:true,signal:controller.signal,permissions,budgets:{tool_preview_bytes:16384},
      worktree:{profile:{python:'C:\\Python\\python.exe',git:'C:\\Program Files\\Git\\cmd\\git.exe',gitConfig:{}},
        limits:{raw_bytes:262144,summary_bytes:4096,envelope_bytes:8192},formatRecoveryLimit:2,
        fs:createNativeWorktreeFs(join(nativeDirectory,'worktree-fs.exe')),
        runner:{...(normal.assertRestored?{assertRestored:normal.assertRestored}:{}),run:(_resolved,options)=>normal.run(command(treeScript),{...options,onOutput:(stream,chunk)=>{
          const decision=options.onOutput(stream,chunk);text+=chunk.toString('utf8');
          if(!tree&&text.includes('\n')){tree=JSON.parse(text.trim()) as Tree;if(cause==='cancel')controller.abort();else permissions.revoke();process.kill(tree.runner);}
          return decision;
        }})}},onEvent:async e=>{events.push(e);}});
    const terminal=events.at(-1)!;observations.push({mode:'turn-'+cause+'-and-kill',terminal,actions:store.actions(terminal.turn_id)});
    assert.equal(code,cause==='cancel'?5:6);assert.equal(terminal.error_class,cause==='cancel'?'CANCELLED':'POLICY_REVOKED');
    if(cause==='cancel')assert.equal(terminal.cancel_source,'signal');
    assert.ok(terminal.error_details,'the terminal event must retain isolation restoration evidence');
    assert.equal((terminal.error_details as Record<string,unknown>).isolation_state,'isolation_unrestored');
    assert.equal((terminal.error_details as Record<string,unknown>).worktree_handoff_allowed,false);
    assert.equal(events.filter(e=>e.type==='result').length,1);assert.equal(events.filter(e=>e.type==='tool_result').length,0);
    assert.deepEqual(store.actions(terminal.turn_id).map(a=>a.state),['UNKNOWN']);assert.equal(store.session('killed').state,'BLOCKED');
    assert.equal(readFileSync(join(cwd,'effect.txt'),'utf8'),'partial');
    assert.equal((await nativeWorktreeIsolation(executable,cwd)).state,'isolation_unrestored');
  }finally{
    permits.close();store.close();await nativeWorktreeIsolation(join(nativeDirectory,'worktree-runner.exe'),cwd,true);
    removeTree(temp);if(tree)removeTree(dirname(tree.tmp));
  }
},30000);

for(const mode of ['crash','delete-failure'] as const)test.skipIf(process.platform!=='win32')('TS '+mode+' before marker deletion leaves a verified root blocked until idempotent repair',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'quizs-review-caller-')),cwd=join(temp,'root');mkdirSync(cwd);
  execFileSync('icacls.exe',[cwd,'/inheritance:r','/grant',`${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)(M)`],{windowsHide:true,timeout:5000});
  const before=securitySnapshot(cwd),normal=createNativeCommandRunner(executable,jobLimits);
  try{
    const runtimeArgs=process.versions.bun?['--no-env-file','--config='+fileURLToPath(new URL('../../bunfig.toml',import.meta.url))]:[];
    const caller=spawnSync(process.execPath,[...runtimeArgs,fileURLToPath(new URL('./helpers/native-restoration-caller.mjs',import.meta.url)),executable,cwd,mode],
      {cwd,encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:65536});
    assert.equal(caller.error,undefined);assert.equal(caller.status,mode==='crash'?73:0,caller.stderr);
    const receipts=caller.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
    const boundary=receipts.find(row=>row.type==='before_marker_delete');
    assert.ok(boundary,'the real TS implementation must reach the marker deletion boundary');
    assert.equal(boundary.marker_present,true,'native must not delete the marker on behalf of its caller');
    if(mode==='crash')assert.equal(receipts.some(row=>row.type==='outcome'),false);
    else assert.equal(receipts.find(row=>row.type==='outcome')?.outcome.isolation_state,'isolation_unrestored');
    const after=securitySnapshot(cwd),pending=await nativeWorktreeIsolation(executable,cwd);
    assert.deepEqual(after,before,'restoration must already be complete before the caller observes restored');
    assert.equal(readFileSync(join(cwd,'effect.txt'),'utf8'),'done');
    assert.equal(pending.state,'isolation_unrestored');assert.equal(pending.snapshot_path,boundary.path);
    assert.equal(existsSync(boundary.path),true);assert.ok(!boundary.path.startsWith(cwd+sep));
    assert.equal(securitySnapshot(dirname(boundary.path)).integrity,'ME');
    await assert.rejects(normal.assertRestored!(cwd),{errorClass:'ISOLATION_UNRESTORED'});
    const denied=await normal.run(command("require('node:fs').writeFileSync('must-not-run','x')"),{
      cwd,deadlineMonotonicMs:performance.now()+5000,signal:new AbortController().signal,onOutput:()=> 'continue'});
    assert.equal(denied.started,false);assert.equal(denied.isolation_state,'isolation_unrestored');assert.equal(existsSync(join(cwd,'must-not-run')),false);
    const fs=createNativeWorktreeFs(join(nativeDirectory,'worktree-fs.exe'));
    await assert.rejects(fs.run({operation:'write',root:cwd,path:'must-not-write',stdin:Buffer.from('x').toString('base64')+'\n'},
      {signal:new AbortController().signal,deadlineMonotonicMs:performance.now()+5000}),{errorClass:'ISOLATION_UNRESTORED'});
    assert.equal(existsSync(join(cwd,'must-not-write')),false);
    observations.push({mode:'caller-'+mode,caller_exit:caller.status,receipts,before,after,pending,denied});
    assert.equal((await nativeWorktreeIsolation(executable,cwd,true)).state,'restored');
    assert.equal(existsSync(boundary.path),false);assert.deepEqual(securitySnapshot(cwd),before);
    assert.equal((await nativeWorktreeIsolation(executable,cwd,true)).state,'restored','repair of an already released root remains idempotent');
    await normal.assertRestored!(cwd);
    const retry=await normal.run(command("require('node:fs').writeFileSync('repaired.txt','ok')"),{
      cwd,deadlineMonotonicMs:performance.now()+5000,signal:new AbortController().signal,onOutput:()=> 'continue'});
    assert.equal(retry.exit_code,0);assert.equal(retry.isolation_state,'restored');assert.equal(readFileSync(join(cwd,'repaired.txt'),'utf8'),'ok');
  }finally{await nativeWorktreeIsolation(join(nativeDirectory,'worktree-runner.exe'),cwd,true);removeTree(temp);}
},30000);

test.skipIf(process.platform!=='win32')('a restored receipt observed after the grace window cannot release the marker',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'quizs-review-late-receipt-')),cwd=join(temp,'root');mkdirSync(cwd);
  const controller=new AbortController(),normal=createNativeCommandRunner(executable,jobLimits),before=securitySnapshot(cwd);
  let paused=false;
  try{
    const outcome=await normal.run(command("console.log('ready')"),{cwd,deadlineMonotonicMs:performance.now()+15000,signal:controller.signal,onOutput(){
      if(!paused){paused=true;controller.abort();Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,NATIVE_RESTORE_GRACE_MS+150);}
      return 'continue';
    }});
    assert.equal(paused,true);assert.equal(outcome.started,true);assert.equal(outcome.ended,'cancelled');
    assert.equal(outcome.isolation_state,'isolation_unrestored');assert.deepEqual(securitySnapshot(cwd),before);
    const status=await nativeWorktreeIsolation(executable,cwd);
    assert.equal(status.state,'isolation_unrestored');assert.ok(status.snapshot_path);assert.equal(existsSync(status.snapshot_path),true);
    observations.push({mode:'late-observer',outcome,before,after:securitySnapshot(cwd),status});
    assert.equal((await nativeWorktreeIsolation(executable,cwd,true)).state,'restored');assert.equal(existsSync(status.snapshot_path),false);
  }finally{await nativeWorktreeIsolation(join(nativeDirectory,'worktree-runner.exe'),cwd,true);removeTree(temp);}
},30000);

test.skipIf(process.platform!=='win32')('a restored runner exits without waiting for caller deletion and keeps the root blocked until repair',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'quizs-review-ack-')),cwd=join(temp,'root');mkdirSync(cwd);
  execFileSync('icacls.exe',[cwd,'/inheritance:r','/grant',`${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)(M)`],{windowsHide:true,timeout:5000});
  const before=securitySnapshot(cwd),resolved=command('process.exitCode=0');
  const child=spawn(executable,['--control-stdin','--application',process.execPath,'--cwd',cwd,'--command-line',resolved.commandLine,
    '--deadline-ms','5000',...nativeJobLimitArguments(jobLimits)],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  let stdout='';child.stdout.on('data',chunk=>{stdout+=chunk;});
  try{
    const exit=await new Promise<number|null>(done=>child.on('close',done));
    assert.equal(exit,0,'restoration success must not wait for a caller ACK');assert.match(stdout,/"state":"restored"/);assert.doesNotMatch(stdout,/"state":"isolation_unrestored"/);
    assert.deepEqual(securitySnapshot(cwd),before,'the filesystem was restored, but no caller deleted the marker');
    const pending=await nativeWorktreeIsolation(executable,cwd);
    assert.equal(pending.state,'isolation_unrestored');assert.ok(pending.snapshot_path);assert.equal(existsSync(pending.snapshot_path),true);
    observations.push({mode:'no-caller-delete',native_exit:exit,pending,before,after:securitySnapshot(cwd)});
    assert.equal((await nativeWorktreeIsolation(executable,cwd,true)).state,'restored');assert.equal(existsSync(pending.snapshot_path),false);
    assert.equal((await nativeWorktreeIsolation(executable,cwd,true)).state,'restored');
    assert.deepEqual(securitySnapshot(cwd),before);
  }finally{child.stdin.destroy();await nativeWorktreeIsolation(join(nativeDirectory,'worktree-runner.exe'),cwd,true);removeTree(temp);}
});