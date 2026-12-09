import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve, event, start, end, sseHeaders, gate } from './helpers/http-server.ts';
const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
test('worker CLI is available', ()=>assert.ok(existsSync(entry),'CLI implementation missing'));
if(existsSync(entry)) {
  const setup=()=>{
    const dir=mkdtempSync(join(tmpdir(),'quizs-cli-'));
    mkdirSync(join(dir,'stage'));mkdirSync(join(dir,'base'));
    writeFileSync(join(dir,'system.txt'),'role');writeFileSync(join(dir,'prompt.txt'),'task');
    writeFileSync(join(dir,'AGENTS.md'),'DO NOT LOAD THIS SENTINEL');
    writeFileSync(join(dir,'fake.json'),JSON.stringify({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'你好😀\r\n```json\n{}\n```\u2028  \n'}]}));
    return dir;
  };
  const args=(dir:string)=>['worker','turn','--provider','fake','--model','fake-v1','--thinking','high','--tools','read,ls',
    '--system-append',join(dir,'system.txt'),'--prompt',`@${join(dir,'prompt.txt')}`,'--session-dir',join(dir,'sessions'),
    '--session-id','demo','--cwd',join(dir,'stage'),'--readonly-root',join(dir,'base'),
    '--deadline',String(Date.now()+10000),'--fake-script',join(dir,'fake.json'),'--provider-state-dir',join(dir,'provider-state'),'--test-mode'];
  const cli=(argv:string[])=>spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:15000,env:{...process.env,NODE_ENV:'test'}});
  const cliAsync=(argv:string[])=>new Promise<{status:number|null;stdout:string;stderr:string}>((done,reject)=>{
    const child=spawn(process.execPath,[entry,...argv],{stdio:['ignore','pipe','pipe'],timeout:15000,env:{...process.env,NODE_ENV:'test'}});
    let stdout='',stderr='';child.stdout.on('data',chunk=>{stdout+=chunk;});child.stderr.on('data',chunk=>{stderr+=chunk;});
    child.once('error',reject);child.once('close',status=>done({status,stdout,stderr}));
  });
  const httpArgs=(dir:string,endpoint:string)=>{
    const argv=args(dir);argv[argv.indexOf('--provider')+1]='loopback-sse';argv[argv.indexOf('--model')+1]='loopback-v1';
    argv.splice(argv.indexOf('--fake-script'),2);argv.push('--endpoint',endpoint);return argv;
  };
  const events=(stdout:string)=>stdout.trimEnd().split('\n').map(line=>JSON.parse(line));
  test('CLI delivers one LF framed result and persists resumable exact history', ()=>{
    const dir=setup();
    try {
      const first=cli(args(dir));assert.equal(first.status,0,first.stderr+first.stdout);
      assert.doesNotMatch(first.stdout,/[\u0085\u2028\u2029]/);
      const firstEvents=events(first.stdout);
      assert.equal(firstEvents.at(-1).final_text,'你好😀\r\n```json\n{}\n```\u2028  \n');
      assert.ok(!first.stdout.includes('DO NOT LOAD'));
      const inspectArgs=['session','inspect','--session-dir',join(dir,'sessions'),'--session-id','demo'];
      const before=JSON.parse(cli(inspectArgs).stdout);
      writeFileSync(join(dir,'prompt.txt'),'next task');
      const second=cli([...args(dir),'--resume']);assert.equal(second.status,0,second.stderr+second.stdout);
      const after=JSON.parse(cli(inspectArgs).stdout);
      assert.equal(after.revision,2);
      assert.equal(after.stable_prefix_digest,before.stable_prefix_digest);
      assert.deepEqual(after.snapshot.messages.slice(0,2),before.snapshot.messages);
      const replay=events(cli(['session','events','--session-dir',join(dir,'sessions'),'--session-id','demo']).stdout);
      assert.deepEqual(replay.slice(0,firstEvents.length),firstEvents);
    }finally{rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('resume refuses changed role contents and invalid invocation never dispatches', ()=>{
    const dir=setup();
    try{
      assert.equal(cli(args(dir)).status,0);
      writeFileSync(join(dir,'system.txt'),'changed role');
      const changed=cli([...args(dir),'--resume']);assert.equal(changed.status,2);
      assert.equal(events(changed.stdout).at(-1).error_class,'SESSION_INCOMPATIBLE');
      const invalid=cli(['worker','turn']);assert.equal(invalid.status,2);
      assert.equal(events(invalid.stdout).filter(e=>e.type==='request').length,0);
      assert.equal(cli([...args(dir),'--unknown','x']).status,2);
    }finally{rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('production rejects fake and doctor reports observed SQLite version and qualification gaps', ()=>{
    const dir=setup();
    try{
      const denied=spawnSync(process.execPath,[entry,...args(dir)],{encoding:'utf8',env:{...process.env,NODE_ENV:'production'}});
      assert.equal(denied.status,2);
      const doctor=cli(['doctor']);assert.equal(doctor.status,0,doctor.stderr);
      const report=JSON.parse(doctor.stdout);assert.match(report.sqlite,/^3\.(5[1-9]|[6-9][0-9])\./);
      assert.equal(report.real_provider,'STEPFUN_REQUIRES_CERTIFICATE');assert.equal(report.tt_integration,'SHARED_BOUND_WITH_VERSIONED_DELTA');
      assert.equal(report.live_qualification,'NOT_CHECKED');assert.match(report.implementation_digest,/^[a-f0-9]{64}$/);
      assert.equal(report.qualification_evidence,'docs/prototype/q1-matrix.json');
    }finally{rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('unsupported compaction cache and broker commands are refused before session creation', ()=>{
    const dir=setup();
    try{
      for(const argv of [[...args(dir),'--compact'],[...args(dir),'--cache-ttl','300'],['worker','broker',...args(dir).slice(2)]]){
        const result=cli(argv);assert.equal(result.status,2);
        assert.equal(events(result.stdout).filter(event=>event.type==='request').length,0);
        assert.equal(existsSync(join(dir,'sessions')),false);assert.equal(existsSync(join(dir,'provider-state')),false);
      }
      const extraFlagResult=cli(['worker','run',...args(dir).slice(2)]);
      assert.equal(extraFlagResult.status,18);
      assert.equal(extraFlagResult.stdout.trim(),'');
      assert.equal(existsSync(join(dir,'sessions')),false);assert.equal(existsSync(join(dir,'provider-state')),false);
      const missingFdResult=cli(['worker','run']);
      assert.equal(missingFdResult.status,10);
      assert.equal(missingFdResult.stdout.trim(),'');
      assert.equal(existsSync(join(dir,'sessions')),false);assert.equal(existsSync(join(dir,'provider-state')),false);
    }finally{rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('duplicate fixture keys are usage errors with no requests', ()=>{
    const dir=setup();
    try{
      writeFileSync(join(dir,'fake.json'),'{"schema_version":"quizs.fake.v1","responses":[],"responses":[]}');
      const out=cli(args(dir));assert.equal(out.status,2,out.stderr+out.stdout);
      assert.equal(events(out.stdout).filter(e=>e.type==='request').length,0);
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
  test('deadline and SIGTERM yield cancellation without tool effects', async()=>{
    const dir=setup();
    try{
      writeFileSync(join(dir,'fake.json'),JSON.stringify({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',delay_ms:8000,text:'too late'}]}));
      // The wall-clock deadline includes child startup; leave room for a loaded parallel matrix to reach the cancellation path.
      const argv=args(dir);argv[argv.indexOf('--deadline')+1]=String(Date.now()+3000);argv.push('--heartbeat-ms','50');
      const expired=cli(argv);assert.equal(expired.status,5,expired.stderr+expired.stdout);
      assert.equal(events(expired.stdout).at(-1).stop_reason,'CANCELLED');
      assert.ok(events(expired.stdout).some(e=>e.type==='heartbeat'));
      assert.equal(events(expired.stdout).some(e=>e.type==='tool_call'||e.type==='tool_result'),false);
      assert.equal(events(expired.stdout).at(-1).final_text,'');
      // Real SIGTERM behavior on Windows is force termination, so graceful signal qualification is POSIX-only.
      if(process.platform!=='win32') {
        const second=args(dir);second[second.indexOf('--session-id')+1]='signals';
        const child=spawn(process.execPath,[entry,...second],{stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test'}});
        let output='';child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('"type":"request"'))child.kill('SIGTERM');});
        const status=await new Promise(resolve=>child.on('exit',resolve));assert.equal(status,5);
      }
    }finally{rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('a killed worker is recovered as unknown without replaying its request', async()=>{
    const dir=setup();
    try{
      writeFileSync(join(dir,'fake.json'),JSON.stringify({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',delay_ms:4000,text:'never accepted'}]}));
      const child=spawn(process.execPath,[entry,...args(dir)],{stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test'}});
      let output='';let killed=false;
      child.stdout.on('data',chunk=>{output+=chunk;if(!killed&&output.includes('"type":"request"')){killed=true;child.kill('SIGKILL');}});
      await new Promise<void>((done,reject)=>{child.once('error',reject);child.once('exit',()=>done());});
      assert.equal(killed,true);
      const recovery=cli(['session','recover','--session-dir',join(dir,'sessions'),'--session-id','demo']);
      assert.equal(recovery.status,0,recovery.stderr+recovery.stdout);assert.equal(JSON.parse(recovery.stdout).state,'UNKNOWN');
      const replay=events(cli(['session','events','--session-dir',join(dir,'sessions'),'--session-id','demo']).stdout);
      assert.equal(replay.filter(e=>e.type==='request').length,1);
      assert.equal(replay.filter(e=>e.type==='result').length,1);
      assert.equal(replay.at(-1).error_class,'RECOVERY_UNKNOWN');
      assert.equal(cli([...args(dir),'--resume']).status,2);
    }finally{rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('HTTP CLI performs tools, resumes in a new process and replays identical durable events', async()=>{
    const dir=setup();const server=await serve((_,res,index)=>{
      sseHeaders(res);
      if(index===1)res.end(start()+event('tool_call_delta',{index:0,id:'write',name:'write',arguments:'{"path":"a","content":"你好😀"}'})+
        event('tool_call_delta',{index:1,id:'read',name:'read',arguments:'{"path":"a"}'})+end('tool_calls'));
      else res.end(start()+event('text_delta',{text:'done\r\n  '})+end());
    });
    try{
      const argv=httpArgs(dir,server.endpoint);argv[argv.indexOf('--tools')+1]='read,write';
      const first=await cliAsync(argv);assert.equal(first.status,0,first.stderr+first.stdout);
      assert.equal(events(first.stdout).at(-1).local_http_attempts,2);
      assert.equal(events(first.stdout).at(-1).external_requests,0);
      assert.equal(events(first.stdout).filter(e=>e.type==='tool_result').at(-1).preview,'你好😀');
      assert.equal(existsSync(join(dir,'stage','a')),false);
      assert.ok(!server.requests[0]!.body.includes('DO NOT LOAD'));
      const second=await cliAsync([...argv,'--resume']);assert.equal(second.status,0,second.stderr+second.stdout);
      assert.equal(events(second.stdout).at(-1).final_text,'done\r\n  ');
      const inspection=JSON.parse(cli(['session','inspect','--session-dir',join(dir,'sessions'),'--session-id','demo']).stdout);
      assert.equal(inspection.revision,2);assert.equal(inspection.snapshot.files.a,'你好😀');
      const replay=events(cli(['session','events','--session-dir',join(dir,'sessions'),'--session-id','demo']).stdout);
      assert.deepEqual(replay,[...events(first.stdout),...events(second.stdout)]);assert.equal(server.requests.length,3);
    }finally{await server.close();rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('HTTP CLI rejects mixed parameters, remote endpoints and production before any request', async()=>{
    const dir=setup();const server=await serve((_,res)=>{res.end();});
    try{
      const base=httpArgs(dir,server.endpoint);
      const missing=base.slice(0,-2);
      const remote=[...base];remote[remote.indexOf('--endpoint')+1]='http://example.com/turn';
      for(const argv of [[...base,'--fake-script',join(dir,'fake.json')],[...args(dir),'--endpoint',server.endpoint],missing,remote,
        base.filter(x=>x!=='--test-mode')]){
        const result=cli(argv);assert.equal(result.status,2,result.stderr+result.stdout);
        assert.equal(events(result.stdout).filter(e=>e.type==='request').length,0);
      }
      const production=spawnSync(process.execPath,[entry,...base],{encoding:'utf8',timeout:15000,env:{...process.env,NODE_ENV:'production'}});
      assert.equal(production.status,2);assert.equal(server.requests.length,0);
      assert.equal(existsSync(join(dir,'sessions')),false);
    }finally{await server.close();rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('HTTP CLI deadline closes a stalled socket and leaves a recoverable blocked session', async()=>{
    const dir=setup();const server=await serve((_,res)=>{sseHeaders(res);res.write(start());});
    try{
      // Leave room for child process startup under parallel test load so deadline cancellation runs on the stalled socket.
      const argv=httpArgs(dir,server.endpoint);argv[argv.indexOf('--deadline')+1]=String(Date.now()+3000);argv.push('--heartbeat-ms','100');
      const result=await cliAsync(argv);assert.equal(result.status,5,result.stderr+result.stdout);
      assert.equal(events(result.stdout).at(-1).cancel_source,'deadline');
      assert.equal(events(result.stdout).filter(e=>e.type==='result').length,1);
      const recover=cli(['session','recover','--session-dir',join(dir,'sessions'),'--session-id','demo']);
      assert.equal(JSON.parse(recover.stdout).state,'BLOCKED');assert.equal(server.requests.length,1);
    }finally{await server.close();rmSync(dir,{recursive:true,force:true});}
  }, 30_000);
  test('killing a worker after the HTTP request preserves UNKNOWN without resending', async()=>{
    const dir=setup();const server=await serve((_,res)=>{sseHeaders(res);res.write(start());});
    let child:ReturnType<typeof spawn>|undefined;
    try{
      child=spawn(process.execPath,[entry,...httpArgs(dir,server.endpoint)],{stdio:['ignore','ignore','pipe'],timeout:15000,env:{...process.env,NODE_ENV:'test'}});
      child.stderr?.resume();
      const closed=new Promise<void>((done,reject)=>{child!.once('error',reject);child!.once('close',()=>done());});
      await Promise.race([server.firstRequest,closed.then(()=>{throw new Error('worker exited before dispatch');})]);
      child.kill('SIGKILL');await closed;
      const recovery=cli(['session','recover','--session-dir',join(dir,'sessions'),'--session-id','demo']);
      assert.equal(recovery.status,0,recovery.stderr+recovery.stdout);assert.equal(JSON.parse(recovery.stdout).state,'UNKNOWN');
      const replay=events(cli(['session','events','--session-dir',join(dir,'sessions'),'--session-id','demo']).stdout);
      assert.equal(replay.filter(e=>e.type==='request').length,1);assert.equal(replay.filter(e=>e.type==='result').length,1);
      assert.equal(replay.at(-1).error_class,'RECOVERY_UNKNOWN');
      assert.equal(cli([...httpArgs(dir,server.endpoint),'--resume']).status,2);assert.equal(server.requests.length,1);
    }finally{
      if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise<void>(done=>child!.once('close',()=>done()));}
      await server.close();rmSync(dir,{recursive:true,force:true});
    }
  }, 30_000);
  for(const expireWaiter of [false,true])test(`separate CLI session directories share one provider cap; waiting deadline=${expireWaiter}`, async()=>{
    const firstDir=setup(),secondDir=setup(),release=gate();
    const server=await serve(async(_,res,index)=>{sseHeaders(res);res.write(start());if(index===1)await release.promise;res.end(event('text_delta',{text:'ok'})+end());});
    const launch=(argv:string[])=>{
      const queued=gate();const child=spawn(process.execPath,[entry,...argv],{stdio:['ignore','pipe','pipe'],timeout:15000,windowsHide:true,env:{...process.env,NODE_ENV:'test'}});
      let stdout='',stderr='',buffer='',queuedAt=0;child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
      child.stdout.on('data',chunk=>{stdout+=chunk;buffer+=chunk;let at:number;while((at=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,at);buffer=buffer.slice(at+1);if(JSON.parse(line).type==='queued'){if(queuedAt===0)queuedAt=Date.now();queued.resolve();}
      }});child.stderr.on('data',chunk=>{stderr+=chunk;});
      const done=new Promise<{status:number|null;stdout:string;stderr:string}>((resolve,reject)=>{child.once('error',reject);child.once('close',status=>resolve({status,stdout,stderr}));});
      return {child,queued:queued.promise.then(()=>queuedAt),done};
    };
    const children:ReturnType<typeof launch>[]=[];
    try{
      const first=launch(httpArgs(firstDir,server.endpoint));children.push(first);
      await Promise.race([server.firstRequest,first.done.then(result=>{throw new Error(result.stderr+result.stdout);})]);
      const argv=httpArgs(secondDir,server.endpoint);argv[argv.indexOf('--provider-state-dir')+1]=join(firstDir,'provider-state');
      // Leave startup time so the waiting deadline is tested after the queue is entered.
      if(expireWaiter){argv[argv.indexOf('--deadline')+1]=String(Date.now()+5000);argv.push('--heartbeat-ms','100');}
      const waiterDeadline=Number(argv[argv.indexOf('--deadline')+1]);
      const second=launch(argv);children.push(second);
      const state=await Promise.race([second.queued.then(at=>({kind:'queued' as const,at})),second.done.then(result=>({kind:'completed' as const,result}))]);
      assert.ok(state.kind==='queued',state.kind==='completed'?JSON.stringify(state.result):'Expected a queued event');
      assert.ok(state.at>0&&state.at<waiterDeadline,'Waiter must enter the queue before its original test deadline');
      assert.equal(server.requests.length,1);
      if(expireWaiter){const result=await second.done;assert.equal(result.status,5,result.stderr+result.stdout);assert.equal(events(result.stdout).at(-1).physical_attempts,0);}
      release.resolve();assert.equal((await first.done).status,0);
      if(!expireWaiter)assert.equal((await second.done).status,0);
      assert.equal(server.requests.length,expireWaiter?1:2);
    }finally{
      release.resolve();for(const item of children){if(item.child.exitCode===null&&item.child.signalCode===null)item.child.kill('SIGKILL');}
      await Promise.allSettled(children.map(item=>item.done));await server.close();
      rmSync(firstDir,{recursive:true,force:true});rmSync(secondDir,{recursive:true,force:true});
    }
  }, 30_000);
}
