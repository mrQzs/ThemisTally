import { test } from 'bun:test';
import { dlopen, FFIType, ptr } from 'bun:ffi';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,relative} from 'node:path';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {FakeProvider} from '@themis/quizs-providers/fake';
import {runTurn} from '@themis/quizs-core/turn';
import {preflightWorktree,worktreeToolDefinitions} from '@themis/quizs-tools/worktree-tools';
import {readOnlyToolDefinitions} from '@themis/quizs-tools/readonly-tools';
import {bashCommandContract} from '@themis/quizs-tools/command-policy';
import {assertQuizsEvent} from '@themis/quizs-contracts/events-schema';
import {assertSnapshot} from '@themis/quizs-contracts/snapshot-schema';
import type {FakeFixture,QuizsEvent} from '@themis/quizs-contracts';
import type {CommandRunner} from '@themis/quizs-tools/worktree-tools';
import type {CommandProfile} from '@themis/quizs-tools/command-policy';
import type {WorktreeFsBackend,WorktreeFsRequest,WorktreeFsRunOptions} from '@themis/quizs-tools/native-worktree-fs';
import {createNativeWorktreeFs} from '@themis/quizs-tools/native-worktree-fs';
import type {OutputLimits} from '@themis/quizs-tools/command-output';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {QuizsError,SCHEMA_VERSION} from '@themis/quizs-contracts';
import {nativeSpawnRunner,nativeWorktreeFs,spawnRunner} from './helpers/command-runner.ts';
import {nativeDirectory} from './helpers/native-directory.ts';

const gitExecutable='C:\\Program Files\\Git\\cmd\\git.exe';
const walk=(directory:string,base=directory,out:string[]=[]):string[]=>{for(const item of readdirSync(directory,{withFileTypes:true})){if(item.name===".git"||item.isSymbolicLink())continue;const path=join(directory,item.name);if(item.isDirectory())walk(path,base,out);else out.push(path);}return out;};
const profile:CommandProfile={python:'C:\\Python\\python.exe',git:gitExecutable,gitConfig:{}};
const limits:OutputLimits={raw_bytes:256*1024,summary_bytes:4096,envelope_bytes:8192};
const call=(id:string,argv:unknown)=>({id,name:'bash',arguments:JSON.stringify({argv})});
const toolCall=(id:string,name:string,args:unknown)=>({id,name,arguments:JSON.stringify(args)});
const node=(script:string)=>()=>({file:process.execPath,args:['-e',script]});
const respond=(...calls:ReturnType<typeof call>[]):FakeFixture=>({schema_version:'quizs.fake.v1',
  responses:[{model:'fake-v1',text:'',tool_calls:calls},{model:'fake-v1',text:'done'}]});

const withWritableRoot=(runner:CommandRunner,writableRoot:string):CommandRunner=>({
  ...runner,
  run(command,options){return runner.run(command,{...options,writableRoot:options.writableRoot??writableRoot});},
});

async function run(fixture:FakeFixture,runner:CommandRunner,extra:{signal?:AbortSignal;onEvent?:(event:QuizsEvent,store:SessionStore)=>void;budgets?:Record<string,number>;
  limits?:OutputLimits;resume?:{fixture:FakeFixture;limits:OutputLimits};profile?:CommandProfile;tools?:string[];fs?:WorktreeFsBackend;formatRecoveryLimit?:number;
  commandDenialLimit?:number;inputs?:Record<string,string>;guard?:SecretGuard;files?:Record<string,string>;prepare?:(worktree:string)=>void}={}) {
  const dir=mkdtempSync(join(tmpdir(),'quizs-worktree-')),worktree=join(dir,'worktree'),writable=join(dir,'writable');
  mkdirSync(writable,{recursive:true});
  execFileSync(gitExecutable,['init','-q',worktree],{env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'}});
  writeFileSync(join(worktree,'a.txt'),'a\n');
  for(const [name,text] of Object.entries(extra.files??{}))writeFileSync(join(worktree,name),text);
  extra.prepare?.(worktree);
  if(extra.inputs){
    mkdirSync(join(dir,'base'));
    for(const [name,text] of Object.entries(extra.inputs))writeFileSync(join(dir,'base',name),text);
  }
  const store=new SessionStore(join(dir,'session'),4*1024*1024,extra.guard),permits=new ProviderPermitStore(join(dir,'providers'));
  const events:QuizsEvent[]=[];
  const turn=(fixture:FakeFixture,turnLimits:OutputLimits,resume:boolean)=>runTurn({store,permits,sessionId:'s',prompt:'task',system:'gate role',cwd:worktree,
    readonlyRoot:join(dir,'base'),provider:new FakeProvider(fixture),tools:extra.tools??['bash'],model:'fake-v1',thinking:'high',deadline:Date.now()+20000,testMode:true,resume,
    budgets:{tool_preview_bytes:16384,...extra.budgets},
    worktree:{profile:extra.profile??profile,limits:turnLimits,runner:withWritableRoot(runner,writable),fs:extra.fs??nativeWorktreeFs(),formatRecoveryLimit:extra.formatRecoveryLimit??2,
      ...(extra.commandDenialLimit!==undefined?{commandDenialLimit:extra.commandDenialLimit}:{})},
    ...(extra.signal?{signal:extra.signal}:{}),
    onEvent:async(event:QuizsEvent)=>{assertQuizsEvent(event);events.push(event);extra.onEvent?.(event,store);}});
  const worktreeFiles=()=>Object.fromEntries(walk(worktree).sort().map(path=>[relative(worktree,path).split('\\').join('/'),readFileSync(path,'utf8')]));
  try{
    const started=performance.now(),code=await turn(fixture,extra.limits??limits,false),elapsed=performance.now()-started;
    const first={code,elapsed,events:[...events],actions:store.actions(events[0]!.turn_id),session:store.session('s'),store,worktree,files:worktreeFiles()};
    if(!extra.resume)return {...first,resumed:null};
    const resumed=await turn(extra.resume.fixture,extra.resume.limits,true).catch((error:unknown)=>error);
    return {...first,resumed};
  }finally{permits.close();store.close();rmSync(dir,{recursive:true,force:true});}
}

const isRestrictedSandboxDesktop=():boolean=>{
  if(process.platform!=='win32')return false;
  const k=dlopen('kernel32.dll',{GetCurrentThreadId:{args:[],returns:FFIType.u32}});
  const u=dlopen('user32.dll',{GetThreadDesktop:{args:[FFIType.u32],returns:FFIType.ptr},GetUserObjectInformationW:{args:[FFIType.ptr,FFIType.i32,FFIType.ptr,FFIType.u32,FFIType.ptr],returns:FFIType.i32}});
  try{
    const getTid=k.symbols.GetCurrentThreadId as ()=>number;
    const getDesktop=u.symbols.GetThreadDesktop as (tid:number)=>number|bigint|null;
    const getInfo=u.symbols.GetUserObjectInformationW as (h:number|bigint,idx:number,buf:number,len:number,need:number)=>number;
    const h=getDesktop(getTid());
    if(!h)return false;
    const buf=new Uint16Array(256),needed=new Uint32Array(1);
    const ok=getInfo(h,2,ptr(buf),buf.byteLength,ptr(needed));
    if(!ok||!needed[0])return false;
    const name=Buffer.from(buf.buffer,0,Math.max(0,needed[0]-2)).toString('utf16le');
    return name.startsWith('exebox-');
  }finally{u.close();k.close();}
};

test.skipIf(isRestrictedSandboxDesktop())('a resolved git command runs in the worktree and its result reaches the model as the output envelope',async()=>{
  const out=await run(respond(call('a',['git','status','--short'])),nativeSpawnRunner());
  assert.equal(out.code,0);
  const result=out.events.find(event=>event.type==='tool_result')!;
  const body=JSON.parse(result.preview as string);
  assert.deepEqual([body.schema_version,body.exit_code,result.truncated],['quizs.command-result.v1',0,false]);
  assert.equal(body.output.stdout.head,'?? a.txt\n');
  assert.deepEqual(out.actions.map(action=>action.state),['completed']);
  const init=out.events[0]!;
  assert.equal((init.authorization as {policy_revision:string}).policy_revision,'quizs.worktree-tools.v1');
  assert.equal((init.tool_context as {kind:string}).kind,'worktree');
});

test('heartbeats continue while a command runs',async()=>{
  const out=await run(respond(call('a',['git','status'])),nativeSpawnRunner(node('setTimeout(()=>{},1500)')),{budgets:{heartbeat_ms:100}});
  assert.equal(out.code,0);
  assert.ok(out.events.filter(event=>event.type==='heartbeat'&&event.phase==='tools').length>=5);
});

test('a policy denial starts no process, fails the whole batch and latches exit 6',async()=>{
  const runner=nativeSpawnRunner();
  const out=await run(respond(call('a',['git','status']),call('b',['cmd','/c','dir'])),runner);
  assert.equal(out.code,6);
  assert.equal(runner.spawned,0);
  const result=out.events.at(-1)!;
  assert.equal(result.error_class,'POLICY');
  assert.deepEqual([(result.error_details as Record<string,unknown>).command_denial,(result.error_details as Record<string,unknown>).call_id],['PROGRAM','b']);
  assert.deepEqual(out.actions,[]);
});

test('cancellation before admission leaves zero processes',async()=>{
  const controller=new AbortController(),runner=nativeSpawnRunner();
  const out=await run(respond(call('a',['git','status'])),runner,{signal:controller.signal,onEvent:event=>{if(event.type==='tool_call')controller.abort();}});
  assert.equal(out.code,5);
  assert.equal(runner.spawned,0);
  assert.deepEqual(out.actions,[]);
  assert.deepEqual(out.events.at(-1)!.not_started_tool_calls,[{call_id:'a',name:'bash'}]);
});

test('a command whose process never starts is recorded not_started, not UNKNOWN',async()=>{
  const out=await run(respond(call('a',['git','status'])),nativeSpawnRunner(),{profile:{...profile,git:'C:\\Missing\\git.exe'}});
  assert.equal(out.code,7);
  assert.equal(out.events.at(-1)!.error_class,'COMMAND_NOT_STARTED');
  assert.deepEqual(out.actions.map(action=>action.state),['not_started']);
});

test('the intent is persisted before the process starts',async()=>{
  let intentAtSpawn:string[]|null=null,current:SessionStore|null=null,turnId='';
  const runner=nativeSpawnRunner(undefined,()=>{intentAtSpawn=current!.actions(turnId).map(action=>`${action.call_id}:${action.state}`);});
  const out=await run(respond(call('a',['git','status'])),runner,{onEvent:(event,store)=>{current=store;turnId=event.turn_id as string;}});
  assert.equal(out.code,0);
  assert.deepEqual(intentAtSpawn,['a:intent']);
});

test('cancellation while a command runs ends it and leaves the action UNKNOWN',async()=>{
  const controller=new AbortController(),runner=nativeSpawnRunner(node('setTimeout(()=>{},30000)'));
  const out=await run(respond(call('a',['git','status'])),runner,{signal:controller.signal,
    onEvent:event=>{if(event.type==='tool_call')setTimeout(()=>controller.abort(),300);}});
  assert.equal(out.code,5);
  assert.ok(out.elapsed<10000);
  assert.equal((out.events.at(-1)!.error_details as Record<string,unknown>).isolation_state,'restored');
  assert.deepEqual(out.actions.map(action=>action.state),['UNKNOWN']);
  assert.equal(out.session.state,'BLOCKED');
});

test('endless output stops at the raw limit, keeps the cut output as an object and leaves the action UNKNOWN',async()=>{
  let stored:{stdout:{data:string}}|null=null;
  const out=await run(respond(call('a',['git','status'])),nativeSpawnRunner(node("const b='x'.repeat(65536);for(;;)process.stdout.write(b)")),{onEvent:(event,store)=>{
    if(event.type==='result')stored=JSON.parse(store.getObject((event.error_details as Record<string,string>).output_ref!));
  }});
  assert.equal(out.code,5);
  assert.equal(out.events.at(-1)!.error_class,'OUTPUT_BUDGET_EXCEEDED');
  assert.ok(stored!.stdout.data.length>0);
  assert.deepEqual(out.actions.map(action=>action.state),['UNKNOWN']);
});

test('the output limits are bound into the stable context: a resume under other limits is refused',async()=>{
  const out=await run(respond(call('a',['git','status'])),nativeSpawnRunner(),{resume:{fixture:{schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'again'}]},
    limits:{...limits,summary_bytes:2048}}});
  assert.equal(out.code,0);
  assert.equal((out.resumed as {errorClass?:string}).errorClass,'SESSION_INCOMPATIBLE');
});

test('an unknown worktree tool, and a preview too small for the envelope, are refused at entry',async()=>{
  for(const [tools,budgets,errorClass] of [[['mystery'],{tool_preview_bytes:16384},'UNSUPPORTED_TOOL'],[['bash'],{tool_preview_bytes:4096},'USAGE']] as const){
    const dir=mkdtempSync(join(tmpdir(),'quizs-worktree-')),writable=join(dir,'writable'),store=new SessionStore(join(dir,'session')),permits=new ProviderPermitStore(join(dir,'providers'));
    mkdirSync(writable,{recursive:true});
    try{
      await assert.rejects(runTurn({store,permits,sessionId:'s',prompt:'task',system:'gate role',cwd:dir,readonlyRoot:join(dir,'base'),
        provider:new FakeProvider(respond()),tools:[...tools],model:'fake-v1',thinking:'high',deadline:Date.now()+20000,testMode:true,budgets,
        worktree:{profile,limits,runner:withWritableRoot(nativeSpawnRunner(),writable),fs:nativeWorktreeFs(),formatRecoveryLimit:2}}),{errorClass});
    }finally{permits.close();store.close();rmSync(dir,{recursive:true,force:true});}
  }
});

test('live file tools flow through the native backend and record versions and completed actions (Q3-30)',async()=>{
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('w','write',{path:'new.txt',content:'hello\r\n'}),toolCall('r','read',{path:'new.txt'})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read','write']});
  assert.equal(out.code,0);
  const results=out.events.filter(event=>event.type==='tool_result');
  assert.equal(results.length,2);
  const write=JSON.parse(results[0]!.preview as string) as Record<string,unknown>;
  assert.deepEqual([write['schema_version'],write['created'],write['written_bytes']],['quizs.worktree-write.v1',true,7]);
  const read=JSON.parse(results[1]!.preview as string) as Record<string,unknown>;
  assert.deepEqual([read['schema_version'],read['content'],read['truncated'],read['next_offset']],['quizs.worktree-read.v1','hello\r\n',false,null]);
  assert.match(String(read['version']),/^\d+:\d+:\d+:\d+:\d+:\d+$/u);
  assert.match(String(read['sha256']),/^[0-9a-f]{64}$/u);
  assert.deepEqual(out.actions.map(action=>action.state),['completed','completed']);
  const init=out.events[0]!;
  assert.deepEqual((init.authorization as {granted_tools:string[]}).granted_tools,['bash','read','write']);
});

test.skipIf(process.platform!=='win32'||!existsSync(join(nativeDirectory,'worktree-fs.exe')))('a stale edit publishes nothing on disk and records a failed action, not an UNKNOWN intent (B-04)',async()=>{
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('e','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:'f'.repeat(64)})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','edit']});
  assert.equal(out.code,0);
  assert.deepEqual(out.actions.map(action=>action.state),['failed']);
  assert.equal(out.files['a.txt'],'a'+String.fromCharCode(10));
});

test('a path-escape read denies the whole batch before any backend process starts',async()=>{
  const inner=nativeWorktreeFs();let fsCalls=0;
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('x','read',{path:'../escape.txt'})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read'],fs:{run:(request,options)=>{fsCalls++;return inner.run(request,options);}}});
  assert.equal(out.code,6);
  assert.equal(fsCalls,0);
  assert.deepEqual(out.actions,[]);
  assert.equal(out.events.at(-1)!.error_class,'POLICY');
});

test.skipIf(process.platform!=='win32'||!existsSync(join(nativeDirectory,'test','worktree-fs-fault.exe')))('a write cancelled while the backend is mid-flight leaves the action UNKNOWN (TQ-37)',async()=>{
  const controller=new AbortController();
  const faultFs=createNativeWorktreeFs(join(nativeDirectory,'test','worktree-fs-fault.exe'));
  process.env.QUIZS_TEST_FS_FAULT='slow_publish';
  try{
    const out=await run({schema_version:'quizs.fake.v1',responses:[
      {model:'fake-v1',text:'',tool_calls:[toolCall('w','write',{path:'slow.txt',content:'x'.repeat(100)})]},
      {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),
    {tools:['bash','write'],fs:faultFs,signal:controller.signal,
      onEvent:event=>{if(event.type==='tool_call')setTimeout(()=>controller.abort(),200);}});
    assert.equal(out.code,5);
    assert.deepEqual(out.actions.map(action=>action.state),['UNKNOWN']);
  }finally{delete process.env.QUIZS_TEST_FS_FAULT;}
});

test('fixture and snapshot sessions still reject a bash call in their stored history',()=>{
  const stable={provider:'fake',model:'fake-v1',system:'role',tools:[],cwd:'C:\\w',readonly_root:'C:\\r',sources:[],profile_revision:'r1',
    provider_binding_digest:'a'.repeat(64),authorization:{authority:'local_explicit_inputs',task_id:'s',role_id:'r',policy_revision:'quizs.simulated-tools.v2',granted_tools:[]}};
  const history=(name:string)=>[{role:'user',content:'task'},{role:'assistant',content:'',tool_calls:[{id:'a',name,arguments:'{}'}]}];
  assertSnapshot({stable,messages:history('read'),files:{}});
  assert.throws(()=>assertSnapshot({stable,messages:history('bash'),files:{}}),{errorClass:'SNAPSHOT_SCHEMA'});
});

const untouchedFs:WorktreeFsBackend={run:()=>{throw new Error('the rejected batch must not reach the file backend');}};
type RejectionCall={call_id:string;name:string;reason:string;field:string|null;effect_status:string};
const rejectionCalls=(event:QuizsEvent)=>(event as QuizsEvent&{calls:RejectionCall[]}).calls;
const badArg=(id:string)=>({id,name:'bash',arguments:JSON.stringify({argv:'git status --short'})});
const unparseable=(id:string)=>({id,name:'bash',arguments:'{not json'});

test('a format recovery lets the model replan a schema-invalid batch into a normal completion',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[call('a',['git','status','--short']),badArg('b')]},
    {model:'fake-v1',text:'',tool_calls:[call('c',['git','status','--short'])]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:2,fs:untouchedFs});
  assert.equal(out.code,0);
  assert.deepEqual(out.events.filter(event=>event.type==='tool_call').map(event=>event.call_id),['c']);
  assert.deepEqual(out.events.filter(event=>event.type==='tool_result').map(event=>event.call_id),['c']);
  assert.equal(runner.spawned,1);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['c','completed']]);
  const rejection=out.events.find(event=>event.type==='tool_batch_rejected')!;
  assert.deepEqual(rejectionCalls(rejection).map(item=>[item.call_id,item.reason,item.field]),[['a','BATCH_REJECTED',null],['b','ARGUMENT_SCHEMA','argv']]);
  assert.ok(rejectionCalls(rejection).every(item=>item.effect_status==='not_started'));
  const feedback=out.session!.snapshot.messages.filter(message=>message.role==='tool'&&(message.call_id==='a'||message.call_id==='b'));
  assert.equal(feedback.length,2);
  assert.match(String(feedback[0]!.content),/"reason":"BATCH_REJECTED"/u);
  assert.match(String(feedback[1]!.content),/"reason":"ARGUMENT_SCHEMA"/u);
  assert.match(String(feedback[1]!.content),/"field":"argv"/u);
  assert.match(String(feedback[1]!.content),/"guidance":"Resend this tool call/u);
  assert.equal((out.events[0]!.tool_context as {format_recovery_limit:number}).format_recovery_limit,2);
});

test('a format recovery accepts unparseable argument JSON and the batch still publishes nothing',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[unparseable('a'),call('b',['git','status','--short'])]},
    {model:'fake-v1',text:'',tool_calls:[call('c',['git','status','--short'])]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:2,fs:untouchedFs});
  assert.equal(out.code,0);
  assert.equal(runner.spawned,1);
  const rejection=out.events.find(event=>event.type==='tool_batch_rejected')!;
  assert.deepEqual(rejectionCalls(rejection).map(item=>[item.call_id,item.reason,item.field]),[['a','INVALID_ARGUMENT_JSON',null],['b','BATCH_REJECTED',null]]);
  assert.equal(out.events.at(-1)!.final_text,'done');
});

test('the format recovery bound fails closed with exit 4 after the configured recoveries',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[badArg('a')]},
    {model:'fake-v1',text:'',tool_calls:[badArg('b')]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:1,fs:untouchedFs});
  assert.equal(out.code,4);
  assert.equal(out.events.at(-1)!.error_class,'PROVIDER_FORMAT');
  assert.equal((out.events.at(-1)!.error_details as Record<string,unknown>).call_id,'b');
  assert.equal(out.events.filter(event=>event.type==='tool_batch_rejected').length,1);
  assert.equal(runner.spawned,0);
});

test('a policy denial inside a format-invalid batch is not recoverable and latches exit 6',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[badArg('a'),call('b',['cmd','/c','dir'])]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:2,fs:untouchedFs});
  assert.equal(out.code,6);
  assert.equal(runner.spawned,0);
  assert.equal(out.events.filter(event=>event.type==='tool_batch_rejected').length,0);
  const result=out.events.at(-1)!;
  assert.equal(result.error_class,'POLICY');
  assert.deepEqual([(result.error_details as Record<string,unknown>).command_denial,(result.error_details as Record<string,unknown>).call_id],['PROGRAM','b']);
});

test('an unauthorized tool inside a format-invalid batch is not recoverable',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[badArg('a'),{id:'b',name:'mystery',arguments:'{}'}]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:2,fs:untouchedFs});
  assert.equal(out.code,6);
  assert.equal(out.events.at(-1)!.error_class,'POLICY');
  assert.equal(out.events.filter(event=>event.type==='tool_batch_rejected').length,0);
  assert.equal(runner.spawned,0);
});

test('a duplicate call id inside a format-invalid batch is not recoverable',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[badArg('a'),{...badArg('a')}]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:2,fs:untouchedFs});
  assert.equal(out.code,4);
  assert.equal(out.events.at(-1)!.error_class,'PROVIDER_FORMAT');
  assert.equal(out.events.filter(event=>event.type==='tool_batch_rejected').length,0);
  assert.equal(runner.spawned,0);
});

test.skipIf(process.platform!=='win32'||!existsSync(join(nativeDirectory,'worktree-fs.exe')))('an argument-format rejection before a write leaves the file backend untouched and the retry lands once',async()=>{
  const inner=nativeWorktreeFs();const fsCalls:string[]=[];
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('w','write',{path:'out.txt',content:'first'}),toolCall('bad','write',{path:'x.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('w2','write',{path:'out.txt',content:'first'})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read','write'],
    fs:{run:(request,options)=>{fsCalls.push(request.operation+':'+request.path);return inner.run(request,options);}}});
  assert.equal(out.code,0);
  assert.deepEqual(fsCalls,['write:out.txt']);
  const rejection=out.events.find(event=>event.type==='tool_batch_rejected')!;
  assert.deepEqual(rejectionCalls(rejection).map(item=>[item.call_id,item.reason,item.field]),[['w','BATCH_REJECTED',null],['bad','ARGUMENT_SCHEMA','content']]);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['w2','completed']]);
});

test('the format recovery bound is part of the stable context, so a resume under another bound is a new session',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-worktree-')),worktree=join(dir,'worktree'),writable=join(dir,'writable');
  mkdirSync(writable,{recursive:true});
  execFileSync(gitExecutable,['init','-q',worktree],{env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'}});
  const store=new SessionStore(join(dir,'session')),permits=new ProviderPermitStore(join(dir,'providers'));
  const base={store,permits,sessionId:'s',prompt:'task',system:'gate role',cwd:worktree,readonlyRoot:join(dir,'base'),
    provider:new FakeProvider(respond()),tools:['bash'],model:'fake-v1',thinking:'high' as const,deadline:Date.now()+20000,testMode:true,
    budgets:{tool_preview_bytes:16384}};
  try{
    await runTurn({...base,worktree:{profile,limits,runner:withWritableRoot(nativeSpawnRunner(),writable),fs:nativeWorktreeFs(),formatRecoveryLimit:2}});
    await assert.rejects(runTurn({...base,resume:true,
      worktree:{profile,limits,runner:withWritableRoot(nativeSpawnRunner(),writable),fs:nativeWorktreeFs(),formatRecoveryLimit:1}}),{errorClass:'SESSION_INCOMPATIBLE'});
  }finally{permits.close();store.close();rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(process.platform!=='win32')('a format recovery works while a managed secret is registered, because the admission stays scannable',async()=>{
  const guard=new SecretGuard();guard.register('synthetic-managed-secret-for-format-recovery-scan');
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[badArg('a')]},
    {model:'fake-v1',text:'',tool_calls:[call('b',['git','status','--short'])]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:2,fs:untouchedFs,guard});
  assert.equal(out.code,0);
  assert.equal(out.events.filter(event=>event.type==='tool_batch_rejected').length,1);
  assert.deepEqual(out.events.filter(event=>event.type==='tool_result').map(event=>event.call_id),['b']);
  assert.equal(runner.spawned,1);
});

test.skipIf(process.platform!=='win32'||!existsSync(join(nativeDirectory,'worktree-fs.exe')))('a stale edit is returned as a zero-effect error result and the model re-reads and retries',async()=>{
  const fresh=createHash('sha256').update(Buffer.from('a' + String.fromCharCode(10),'utf8')).digest('hex');
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'}),toolCall('e','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:'0'.repeat(64)})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('r2','read',{path:'a.txt'}),toolCall('e2','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:fresh})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read','edit']});
  assert.equal(out.code,0);
  const errors=out.events.filter(event=>event.type==='tool_error');
  assert.equal(errors.length,1);
  assert.deepEqual([errors[0]!.call_id,errors[0]!.effect_status,errors[0]!.error_class,errors[0]!.reason],['e','failed','TOOL_ERROR','STALE']);
  const body=JSON.parse((errors[0]!.preview as string));
  assert.match(body.guidance,/Read it again and resend the edit/u);
  assert.equal(out.events.filter(event=>event.type==='tool_result').map(event=>event.call_id).join(','),'r,r2,e2');
  assert.equal(out.events.at(-1)!.final_text,'done');
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['r','completed'],['e','failed'],['r2','completed'],['e2','completed']]);
});

test.skipIf(process.platform!=='win32'||!existsSync(join(nativeDirectory,'worktree-fs.exe')))('a business failure stops the rest of the serial batch and marks the remainder not_started',async()=>{
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r1','read',{path:'missing.txt'}),toolCall('r2','read',{path:'a.txt'}),toolCall('r3','read',{path:'a.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('r4','read',{path:'a.txt'})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read']});
  assert.equal(out.code,0);
  const errors=out.events.filter(event=>event.type==='tool_error');
  assert.deepEqual(errors.map(event=>[event.call_id,event.effect_status,event.reason]),[['r1','failed','NOT_FOUND'],['r2','not_started','BATCH_STOPPED'],['r3','not_started','BATCH_STOPPED']]);
  assert.equal(out.events.filter(event=>event.type==='tool_result').map(event=>event.call_id).join(','),'r4');
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['r1','failed'],['r2','not_started'],['r3','not_started'],['r4','completed']]);
  const toolMessages=out.session!.snapshot.messages.filter(message=>message.role==='tool');
  assert.deepEqual(toolMessages.map(message=>message.call_id),['r1','r2','r3','r4']);
});

test.skipIf(process.platform!=='win32')('a policy denial still latches exit 6 and never becomes a business-error result',async()=>{
  const runner=nativeSpawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('x','read',{path:'../escape.txt'})]},
    {model:'fake-v1',text:'done'}]},runner,{tools:['bash','read']});
  assert.equal(out.code,6);
  assert.equal(out.events.filter(event=>event.type==='tool_error').length,0);
  assert.equal(runner.spawned,0);
  assert.deepEqual(out.actions,[]);
});

test.skipIf(process.platform!=='win32'||!existsSync(join(nativeDirectory,'worktree-fs.exe')))('an UNKNOWN-effect backend verdict still ends the turn',async()=>{
  const fs:WorktreeFsBackend={run:()=>Promise.reject(Object.assign(new QuizsError('TOOL_ERROR','Native file backend did not report a verdict',4,{operation:'read',effect_status:'unknown'}),{}))};
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read'],fs});
  assert.equal(out.code,4);
  assert.equal(out.events.filter(event=>event.type==='tool_error').length,0);
  assert.equal(out.events.at(-1)!.error_class,'TOOL_ERROR');
  assert.deepEqual(out.actions.map(action=>action.state),['UNKNOWN']);
});

test.skipIf(process.platform!=='win32')('a business error is fed back to the model and the turn continues without a native backend',async()=>{
  const seeded=createHash('sha256').update(Buffer.from('a'+String.fromCharCode(10),'utf8')).digest('hex');
  let edits=0;
  const fs:WorktreeFsBackend={run(request){
    if(request.operation==='edit'){
      edits++;
      if(edits===1)return Promise.reject(new QuizsError('TOOL_ERROR','Native file operation was rejected',4,{operation:'edit',reason:'STALE',effect_status:'failed'}));
      return Promise.resolve({ok:true,operation:'edit',path:'a.txt',written_bytes:2,sha256:seeded,version:'v2'});
    }
    return Promise.resolve({ok:true,operation:'read',content_base64:Buffer.from('a'+String.fromCharCode(10),'utf8').toString('base64'),version:'v1',sha256:seeded});
  }};
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'}),toolCall('e','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:'0'.repeat(64)}),toolCall('r2','read',{path:'a.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e2','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:seeded})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','read','edit'],fs});
  assert.equal(out.code,0);
  assert.equal(out.events.at(-1)!.final_text,'done');
  const errors=out.events.filter(event=>event.type==='tool_error');
  assert.deepEqual(errors.map(event=>[event.call_id,event.effect_status,event.reason]),[['e','failed','STALE'],['r2','not_started','BATCH_STOPPED']]);
  assert.equal(edits,2);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['r','completed'],['e','failed'],['r2','not_started'],['e2','completed']]);
});

test('the bash tool description never names another tool that a face may not grant',()=>{
  const bash=worktreeToolDefinitions(['bash'])[0]!;
  assert.equal(bash.name,'bash');
  const bounded=worktreeToolDefinitions(['bash'],{profile:{...profile,pythonScripts:true,node:process.execPath},commandDenialLimit:12})[0]!;
  for(const [label,description] of [['default',bash.description],['bounded',bounded.description]] as const){
    const prose=description.replace(/\(([^)]*)\)/gu,'').replace('cannot run ls, cat or other shell commands','').replaceAll('read-only','');
    for(const name of ['read','write','edit','grep','find','ls'])
      assert.equal(new RegExp(String.raw`\b${name}\b`,'u').test(prose),false,`the ${label} bash description names ${name}`);
  }
  assert.match(bash.description,/file tools available in this session/u);
  assert.match(bash.description,/cannot run ls, cat or other shell commands/u);
});

test('the bash description states the enforced policy contract and stays within the snapshot budget',()=>{
  const bash=worktreeToolDefinitions(['bash'])[0]!;
  const contract=bashCommandContract();
  assert.equal(contract,'status, log, diff, show, rev-parse, ls-files');
  assert.ok(bash.description.includes('('+contract+')'),'description must embed the generated subcommand list');
  assert.match(bash.description,/only the closed read-only option set of the enforced policy table/u);
  assert.match(bash.description,/paths outside the worktree root are denied/u);
  assert.match(bash.description,/pytest and each git subcommand accept only the closed read-only option set/u);
  assert.match(bash.description,/ends the whole turn with exit code 6/u);
  assert.doesNotMatch(bash.description,/--no-index/u);
  assert.ok(bash.description.length<=1024,`description is ${bash.description.length} chars`);
});

test('TT M11: with a denial bound a denied command runs nothing, returns feedback and the turn goes on',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[call('a',['git','status']),call('b',['cat','a.txt'])]},
    {model:'fake-v1',text:'',tool_calls:[call('c',['git','status','--short'])]},
    {model:'fake-v1',text:'done'}]},runner,{commandDenialLimit:2,fs:untouchedFs});
  assert.equal(out.code,0);
  assert.equal(runner.spawned,1);
  assert.deepEqual(out.events.filter(event=>event.type==='tool_call').map(event=>event.call_id),['c']);
  const rejection=out.events.find(event=>event.type==='tool_batch_rejected')!;
  assert.deepEqual(rejectionCalls(rejection).map(item=>[item.call_id,item.reason,item.field]),[['a','BATCH_REJECTED',null],['b','COMMAND_DENIED','argv']]);
  const feedback=out.session!.snapshot.messages.find(message=>message.role==='tool'&&message.call_id==='b')!;
  const body=JSON.parse(String(feedback.content));
  assert.deepEqual([body.schema_version,body.error_class,body.reason,body.command_denial,body.argument,body.effect_status],
    ['quizs.worktree-command-denied.v1','POLICY','COMMAND_DENIED','PROGRAM',0,'not_started']);
  assert.match(body.guidance,/Nothing ran: the command was refused at argv\[0\] \(PROGRAM\)/u);
  assert.match(body.guidance,/View files with read, grep, find or ls/u);
  assert.equal((out.events[0]!.tool_context as {command_denial_limit:number}).command_denial_limit,2);
  assert.equal(out.events.at(-1)!.final_text,'done');
});

test('TT M11: past the denial bound the next denied batch latches exit 6 as before',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[call('a',['ls'])]},
    {model:'fake-v1',text:'',tool_calls:[call('b',['python','-m','pytest','-p','evil'])]},
    {model:'fake-v1',text:'done'}]},runner,{commandDenialLimit:1,fs:untouchedFs});
  assert.equal(out.code,6);
  assert.equal(runner.spawned,0);
  assert.equal(out.events.filter(event=>event.type==='tool_batch_rejected').length,1);
  const result=out.events.at(-1)!;
  assert.equal(result.error_class,'POLICY');
  assert.deepEqual([(result.error_details as Record<string,unknown>).command_denial,(result.error_details as Record<string,unknown>).call_id],['OPTION','b']);
});

test('TT M11: a denial and a format defect in one batch count against both bounds',async()=>{
  const runner=spawnRunner();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[badArg('a'),call('b',['cmd','/c','dir'])]},
    {model:'fake-v1',text:'',tool_calls:[badArg('c')]},
    {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit:1,commandDenialLimit:3,fs:untouchedFs});
  assert.equal(out.code,4);
  assert.equal(runner.spawned,0);
  const rejection=out.events.find(event=>event.type==='tool_batch_rejected')!;
  assert.deepEqual(rejectionCalls(rejection).map(item=>[item.call_id,item.reason]),[['a','ARGUMENT_SCHEMA'],['b','COMMAND_DENIED']]);
  assert.equal(out.events.at(-1)!.error_class,'PROVIDER_FORMAT');
});

test('TT M11: an opted-in profile admits node FILE and the description names the opt-ins and the bound',async()=>{
  const opted:CommandProfile={...profile,pythonScripts:true,node:process.execPath};
  const runner=spawnRunner();
  const out=await run(respond(call('a',['node','probe.mjs'])),runner,{profile:opted,commandDenialLimit:2,fs:untouchedFs});
  assert.equal(out.code,0);
  assert.equal(runner.spawned,1);
  const bash=worktreeToolDefinitions(['bash'],{profile:opted,commandDenialLimit:2})[0]!;
  assert.match(bash.description,/`python -c CODE \.\.\.`, `python FILE\.py \.\.\.` \(both under -I -B -X utf8\)/u);
  assert.match(bash.description,/`node FILE\.js\|\.mjs\|\.cjs \.\.\.` \(no node option before the file\)/u);
  assert.match(bash.description,/after 2 such batches the next ends the turn with exit code 6/u);
  assert.ok(bash.description.length<=1024,`description is ${bash.description.length} chars`);
  assert.equal(worktreeToolDefinitions(['bash'],{profile,commandDenialLimit:0})[0]!.description,worktreeToolDefinitions(['bash'])[0]!.description);
});

test('TT M11: read, grep and ls take root "inputs" for the read-only input directory, and write cannot reach it',async()=>{
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('a','read',{root:'inputs',path:'plan.md'}),toolCall('b','grep',{root:'inputs',pattern:'TASK',path:'.'}),
      toolCall('c','ls',{root:'inputs'}),toolCall('d','read',{path:'a.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e','write',{root:'inputs',path:'plan.md',content:'changed'})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','read','grep','ls','write'],inputs:{'plan.md':'# TASK: t\n'},formatRecoveryLimit:2});
  assert.equal(out.code,0);
  const results=Object.fromEntries(out.events.filter(event=>event.type==='tool_result').map(event=>[event.call_id,JSON.parse(event.preview as string)]));
  assert.deepEqual([results.a.root,results.a.content],['inputs','# TASK: t\n']);
  assert.deepEqual([results.b.root,results.b.matches.length],['inputs',1]);
  assert.deepEqual([results.c.root,results.c.entries.map((entry:{name:string})=>entry.name)],['inputs',['plan.md']]);
  assert.deepEqual([results.d.root,results.d.content],[undefined,'a\n']);
  const rejection=out.events.find(event=>event.type==='tool_batch_rejected')!;
  assert.deepEqual(rejectionCalls(rejection).map(item=>[item.call_id,item.reason,item.field]),[['e','ARGUMENT_SCHEMA','root']]);
  assert.deepEqual(Object.keys(out.files),['a.txt']);
});

const skipNative=process.platform!=='win32'||!existsSync(join(nativeDirectory,'worktree-fs.exe'));
const sha256=(text:string)=>createHash('sha256').update(Buffer.from(text,'utf8')).digest('hex');
const recordingFs=(beforeRequest?:(request:WorktreeFsRequest)=>void)=>{
  const inner=nativeWorktreeFs(),requests:WorktreeFsRequest[]=[];
  return {requests,run:(request:WorktreeFsRequest,options:WorktreeFsRunOptions)=>{requests.push(request);beforeRequest?.(request);return inner.run(request,options);}};
};
const editTexts=(request:WorktreeFsRequest)=>request.stdin!.split('\n').slice(0,2).map(line=>Buffer.from(line,'base64').toString('utf8'));
const toolEvents=(events:QuizsEvent[])=>events.filter(event=>event.type.startsWith('tool_')).map(event=>[event.type,event.call_id,event.reason??null]);

test.skipIf(skipNative)('TT M16: an old_text with LF newlines edits a CRLF file in one tool call, writing CRLF and keeping every other byte',async()=>{
  const seeded='first\r\none\r\ntwo\r\nkeep\nlast\r\n',edited='first\r\nuno\r\ndos\r\nkeep\nlast\r\n';
  const fs=recordingFs();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('e','edit',{path:'crlf.txt',old_text:'one\ntwo\n',new_text:'uno\ndos\n',expected_sha256:sha256(seeded)})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','edit'],fs,files:{'crlf.txt':seeded}});
  assert.equal(out.code,0);
  assert.equal(out.files['crlf.txt'],edited);
  assert.deepEqual(toolEvents(out.events),[['tool_call','e',null],['tool_result','e',null]]);
  assert.deepEqual(fs.requests.map(editTexts),[['one\ntwo\n','uno\ndos\n'],['one\r\ntwo\r\n','uno\r\ndos\r\n']]);
  assert.deepEqual(fs.requests.map(request=>[request.path,request.expectedSha256]),[['crlf.txt',sha256(seeded)],['crlf.txt',sha256(seeded)]]);
  const result=JSON.parse(out.events.find(event=>event.type==='tool_result')!.preview as string);
  assert.deepEqual([result.schema_version,result.sha256,result.written_bytes,result.newline_conversion],
    ['quizs.worktree-edit.v1',sha256(edited),Buffer.byteLength(edited),'lf_to_crlf']);
  assert.deepEqual(out.actions.map(action=>action.state),['completed']);
});

test.skipIf(skipNative)('TT M16: an LF file edits as before, and an old_text in neither form still ends OLD_NOT_FOUND with the file untouched',async()=>{
  const fs=recordingFs(),digest=sha256('a\n');
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('e1','edit',{path:'a.txt',old_text:'zz',new_text:'b',expected_sha256:digest})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e2','edit',{path:'a.txt',old_text:'zz\n',new_text:'b\n',expected_sha256:digest})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e3','edit',{path:'a.txt',old_text:'a\n',new_text:'b\n',expected_sha256:digest})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','edit'],fs});
  assert.equal(out.code,0);
  assert.deepEqual(fs.requests.map(editTexts),[['zz','b'],['zz\n','b\n'],['zz\r\n','b\r\n'],['a\n','b\n']]);
  assert.deepEqual(toolEvents(out.events),[['tool_call','e1',null],['tool_error','e1','OLD_NOT_FOUND'],['tool_call','e2',null],['tool_error','e2','OLD_NOT_FOUND'],
    ['tool_call','e3',null],['tool_result','e3',null]]);
  const result=JSON.parse(out.events.find(event=>event.type==='tool_result')!.preview as string);
  assert.equal(Object.hasOwn(result,'newline_conversion'),false);
  assert.equal(out.files['a.txt'],'b\n');
});

test.skipIf(skipNative)('TT M16: a CRLF old_text matches a CRLF file at once, and a resend that meets several matches or a changed file reports that',async()=>{
  const files={'once.txt':'p\r\nq\r\n','dup.txt':'x\r\ny\r\nx\r\ny\r\n','moved.txt':'m\r\nn\r\n'};
  const fs=recordingFs(request=>{
    if(request.operation==='edit'&&request.path==='moved.txt'&&editTexts(request)[0]==='m\r\nn\r\n')writeFileSync(join(request.root,'moved.txt'),'m\r\nn\r\nmore\r\n');
  });
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('e1','edit',{path:'once.txt',old_text:'p\r\nq\r\n',new_text:'P\r\nQ\r\n',expected_sha256:sha256(files['once.txt']!)})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e2','edit',{path:'dup.txt',old_text:'x\ny\n',new_text:'z\n',expected_sha256:sha256(files['dup.txt']!)})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e3','edit',{path:'moved.txt',old_text:'m\nn\n',new_text:'o\n',expected_sha256:sha256(files['moved.txt']!)})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','edit'],fs,files});
  assert.equal(out.code,0);
  assert.deepEqual(fs.requests.map(request=>[request.path,editTexts(request)[0]]),
    [['once.txt','p\r\nq\r\n'],['dup.txt','x\ny\n'],['dup.txt','x\r\ny\r\n'],['moved.txt','m\nn\n'],['moved.txt','m\r\nn\r\n']]);
  assert.deepEqual(toolEvents(out.events).filter(([type])=>type!=='tool_call'),[['tool_result','e1',null],['tool_error','e2','OLD_NOT_UNIQUE'],['tool_error','e3','STALE']]);
  const result=JSON.parse(out.events.find(event=>event.type==='tool_result')!.preview as string);
  assert.equal(Object.hasOwn(result,'newline_conversion'),false);
  assert.deepEqual([out.files['once.txt'],out.files['dup.txt'],out.files['moved.txt']],['P\r\nQ\r\n',files['dup.txt'],'m\r\nn\r\nmore\r\n']);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['e1','completed'],['e2','failed'],['e3','failed']]);
});

test.skipIf(skipNative)('TT M16: an edit without expected_sha256 is bound to the last read, edit or write of the path in the turn',async()=>{
  const fs=recordingFs();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'}),toolCall('e1','edit',{path:'a.txt',old_text:'a',new_text:'b'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e2','edit',{path:'a.txt',old_text:'b',new_text:'c'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('w','write',{path:'new.txt',content:'one\n'}),toolCall('e3','edit',{path:'new.txt',old_text:'one',new_text:'two'})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read','edit','write'],fs});
  assert.equal(out.code,0);
  assert.equal(out.events.filter(event=>event.type==='tool_error').length,0);
  assert.deepEqual([out.files['a.txt'],out.files['new.txt']],['c\n','two\n']);
  assert.deepEqual(fs.requests.filter(request=>request.operation==='edit').map(request=>request.expectedSha256),[sha256('a\n'),sha256('b\n'),sha256('one\n')]);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['r','completed'],['e1','completed'],['e2','completed'],['w','completed'],['e3','completed']]);
});

test.skipIf(skipNative)('TT M16: with no read of the path in the turn a digest-less edit is NOT_READ and reaches no backend; a given digest needs no read',async()=>{
  const fs=recordingFs();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('i','read',{root:'inputs',path:'a.txt'}),toolCall('e1','edit',{path:'a.txt',old_text:'a',new_text:'b'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e2','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:sha256('a\n')})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read','edit'],fs,inputs:{'a.txt':'the inputs copy\n'}});
  assert.equal(out.code,0);
  const error=out.events.find(event=>event.type==='tool_error')!;
  assert.deepEqual([error.call_id,error.error_class,error.reason,error.effect_status],['e1','TOOL_ERROR','NOT_READ','failed']);
  assert.match(JSON.parse(error.preview as string).guidance,/Read the file first, or resend the edit with expected_sha256/u);
  assert.deepEqual(fs.requests.map(request=>request.operation),['read','edit']);
  assert.equal(out.files['a.txt'],'b\n');
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['i','completed'],['e1','failed'],['e2','completed']]);
});

test.skipIf(skipNative)('TT M16: a given expected_sha256 is still the one checked, and a file changed after the read rejects a digest-less edit as STALE',async()=>{
  let rewritten=false;
  const fs=recordingFs(request=>{
    if(!rewritten&&request.operation==='edit'&&request.expectedSha256===sha256('a\n')){rewritten=true;writeFileSync(join(request.root,'a.txt'),'a\nmore\n');}
  });
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'}),toolCall('e1','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:'0'.repeat(64)})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('e2','edit',{path:'a.txt',old_text:'a',new_text:'b'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('r2','read',{path:'a.txt'}),toolCall('e3','edit',{path:'a.txt',old_text:'a',new_text:'b'})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','read','edit'],fs});
  assert.equal(out.code,0);
  assert.deepEqual(toolEvents(out.events).filter(([type])=>type!=='tool_call'),
    [['tool_result','r',null],['tool_error','e1','STALE'],['tool_error','e2','STALE'],['tool_result','r2',null],['tool_result','e3',null]]);
  assert.deepEqual(fs.requests.filter(request=>request.operation==='edit').map(request=>request.expectedSha256),['0'.repeat(64),sha256('a\n'),sha256('a\nmore\n')]);
  assert.match(JSON.parse(out.events.find(event=>event.type==='tool_error')!.preview as string).guidance,/Read it again and resend the edit; without expected_sha256 it is bound to that read/u);
  assert.equal(out.files['a.txt'],'b\nmore\n');
});

test.skipIf(skipNative)('TT M16: a resumed session starts with no digests, so its first digest-less edit is NOT_READ',async()=>{
  const events:QuizsEvent[]=[];
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'})]},{model:'fake-v1',text:'read'}]},nativeSpawnRunner(),
  {tools:['bash','read','edit'],onEvent:event=>{events.push(event);},resume:{limits,fixture:{schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('e','edit',{path:'a.txt',old_text:'a',new_text:'b'})]},{model:'fake-v1',text:'done'}]}}});
  assert.deepEqual([out.code,out.resumed],[0,0]);
  const resumed=events.filter(event=>event.turn_id!==events[0]!.turn_id);
  assert.deepEqual(toolEvents(resumed),[['tool_call','e',null],['tool_error','e','NOT_READ']]);
  assert.equal(resumed.at(-1)!.final_text,'done');
});

const deniedTools=worktreeToolDefinitions(['bash','find','grep','ls','read']).reverse();
const expectPolicyThrow=(action:()=>unknown,message:string,details:Record<string,unknown>)=>assert.throws(action,(error:unknown)=>{
  assert.ok(error instanceof QuizsError);
  assert.deepEqual([error.errorClass,error.message,error.exitCode,error.details],['POLICY',message,6,details]);
  return true;
});
const readRecordingFs=()=>{
  const requests:string[]=[];
  return {requests,run:(request:WorktreeFsRequest)=>{
    requests.push(`${request.operation}:${request.path}`);
    return Promise.resolve({ok:true,operation:'read',content_base64:Buffer.from('a\n').toString('base64'),version:'v1',sha256:sha256('a\n')});
  }};
};
const rejectedBatches=(events:QuizsEvent[])=>events.filter(event=>event.type==='tool_batch_rejected').map(event=>rejectionCalls(event).map(item=>[item.call_id,item.reason,item.field]));

test('TT M17: preflight turns an unknown tool name away as TOOL_NOT_AUTHORIZED with recoverDenials, and throws the old POLICY error without',()=>{
  const calls=[toolCall('r','read',{path:'a.txt'}),toolCall('g','gash',{argv:['git','status']}),toolCall('long','x'.repeat(70),{}),
    toolCall('pair','y'.repeat(63)+'\u{1F600}',{})];
  const admission=preflightWorktree(calls,deniedTools,profile,new Set(),true);
  assert.ok(admission.kind==='format_rejected');
  assert.deepEqual(admission.calls.map(item=>[item.call.id,item.reason,item.field]),
    [['r','BATCH_REJECTED',null],['g','TOOL_NOT_AUTHORIZED','name'],['long','TOOL_NOT_AUTHORIZED','name'],['pair','TOOL_NOT_AUTHORIZED','name']]);
  assert.deepEqual(admission.calls[1]!.failure,{error_class:'POLICY',message:'Tool was not authorized',details:{call_id:'g',tool_name:'gash'}});
  assert.deepEqual(JSON.parse(admission.calls[1]!.feedback),{schema_version:'quizs.worktree-tool-denied.v1',error_class:'POLICY',reason:'TOOL_NOT_AUTHORIZED',
    name:'gash',approved_tools:['bash','find','grep','ls','read'],effect_status:'not_started',guidance:'Nothing in this batch ran; resend it using only the approved tools.'});
  assert.deepEqual(admission.calls.slice(2).map(item=>JSON.parse(item.feedback).name),['x'.repeat(64),'y'.repeat(63)]);
  assert.equal(JSON.parse(admission.calls[0]!.feedback).reason,'BATCH_REJECTED');
  expectPolicyThrow(()=>preflightWorktree(calls,deniedTools,profile,new Set()),'Tool was not authorized',{call_id:'g',tool_name:'gash'});
});

test('TT M17: preflight turns a refused path form away as PATH_FORM_DENIED with recoverDenials, and throws the old POLICY error without',()=>{
  const long='d/'.repeat(150)+'CON';
  for(const [path,message] of [['./a/b','Invalid relative snapshot path'],['a/CON','Unsupported Windows path form'],['a/b.','Unsupported Windows path form'],
    [long,'Unsupported Windows path form']] as const){
    const calls=[toolCall('r','read',{path:'a.txt'}),toolCall('p','read',{path})];
    const admission=preflightWorktree(calls,deniedTools,profile,new Set(),true);
    assert.ok(admission.kind==='format_rejected',path);
    assert.deepEqual(admission.calls.map(item=>[item.call.id,item.reason,item.field]),[['r','BATCH_REJECTED',null],['p','PATH_FORM_DENIED','path']],path);
    assert.deepEqual(admission.calls[1]!.failure,{error_class:'POLICY',message,details:{call_id:'p',path}},path);
    const body=JSON.parse(admission.calls[1]!.feedback);
    assert.deepEqual([body.schema_version,body.error_class,body.reason,body.field,body.path,body.effect_status],
      ['quizs.worktree-path-denied.v1','POLICY','PATH_FORM_DENIED','path',path.slice(0,256),'not_started'],path);
    assert.match(body.guidance,/^Nothing in this batch ran; resend it with the path fixed\. Paths are relative to the root and separated by \/, with no empty, \. or \.\. segments/u);
    assert.match(body.guidance,/none of the characters <>"\|\?\* and no device names such as CON, NUL or COM1, even with an extension\.$/u);
    expectPolicyThrow(()=>preflightWorktree(calls,deniedTools,profile,new Set()),message,{call_id:'p',path});
  }
  for(const [call,field,value] of [[toolCall('f','find',{pattern:'./**/*.py'}),'pattern','./**/*.py'],[toolCall('f','grep',{pattern:'x',glob:'src/'}),'glob','src/']] as const){
    const admission=preflightWorktree([call],deniedTools,profile,new Set(),true);
    assert.ok(admission.kind==='format_rejected',field);
    assert.deepEqual([admission.calls[0]!.reason,admission.calls[0]!.field,admission.calls[0]!.failure],
      ['PATH_FORM_DENIED',field,{error_class:'POLICY',message:'Invalid relative glob',details:{}}]);
    const body=JSON.parse(admission.calls[0]!.feedback);
    assert.deepEqual([body.reason,body.field,body[field],Object.hasOwn(body,'path')],['PATH_FORM_DENIED',field,value,false]);
    assert.match(body.guidance,/^Nothing in this batch ran; resend it with the glob fixed\. Globs are relative and separated by \//u);
    expectPolicyThrow(()=>preflightWorktree([call],deniedTools,profile,new Set()),'Invalid relative glob',{});
  }
});

test('TT M17: with a denial bound an unknown tool name runs nothing in its batch, the next request carries the feedback and the turn completes',async()=>{
  const fs=readRecordingFs(),seen:{body?:{messages:{role:string;content:string;call_id?:string;tool_calls?:{name:string}[]}[]}}={};
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r1','read',{path:'a.txt'}),toolCall('g','gash',{argv:['git','status']})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('r2','read',{path:'a.txt'})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','read'],commandDenialLimit:1,formatRecoveryLimit:0,fs,
    onEvent:(event,store)=>{
      if(event.type==='result')seen.body=JSON.parse((JSON.parse(store.getObject(store.attempts(event.turn_id as string)[1]!.prepared_ref)) as {body:string}).body);
    }});
  assert.equal(out.code,0);
  assert.equal(out.events.at(-1)!.final_text,'done');
  assert.deepEqual(fs.requests,['read:a.txt']);
  assert.deepEqual(out.events.filter(event=>event.type==='tool_call').map(event=>event.call_id),['r2']);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['r2','completed']]);
  const rejection=out.events.find(event=>event.type==='tool_batch_rejected')!;
  assert.deepEqual(rejectionCalls(rejection).map(item=>[item.call_id,item.name,item.reason,item.field,item.effect_status]),
    [['r1','read','BATCH_REJECTED',null,'not_started'],['g','gash','TOOL_NOT_AUTHORIZED','name','not_started']]);
  const messages=seen.body!.messages;
  assert.deepEqual(messages.find(message=>message.role==='assistant')!.tool_calls!.map(item=>item.name),['read','gash']);
  const feedback=Object.fromEntries(messages.filter(message=>message.role==='tool').map(message=>[message.call_id,JSON.parse(message.content)]));
  assert.deepEqual([feedback.r1.reason,feedback.g.reason,feedback.g.name,feedback.g.approved_tools],['BATCH_REJECTED','TOOL_NOT_AUTHORIZED','gash',['bash','read']]);
  assert.equal(out.session.snapshot.messages[1]!.tool_calls![1]!.name,'gash');
});

test('TT M17: past the denial bound the next policy denial ends the turn with POLICY exit 6 and the details of that call',async()=>{
  const fs=readRecordingFs();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('p','read',{path:'./a.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'}),toolCall('g','gash',{})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','read'],commandDenialLimit:1,fs});
  assert.equal(out.code,6);
  assert.deepEqual(fs.requests,[]);
  assert.deepEqual(out.actions,[]);
  assert.deepEqual(rejectedBatches(out.events),[[['p','PATH_FORM_DENIED','path']]]);
  const result=out.events.at(-1)!;
  assert.deepEqual([result.error_class,result.call_id,result.error_details],['POLICY','g',{call_id:'g',tool_name:'gash'}]);
});

test('TT M17: at denial bound 0 the first unknown tool name still ends the turn with exit 6 and nothing runs',async()=>{
  for(const bound of [{},{commandDenialLimit:0}]){
    const fs=readRecordingFs();
    const out=await run({schema_version:'quizs.fake.v1',responses:[
      {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'}),toolCall('g','gash',{})]},
      {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','read'],fs,...bound});
    assert.equal(out.code,6);
    assert.deepEqual(fs.requests,[]);
    assert.deepEqual(rejectedBatches(out.events),[]);
    const result=out.events.at(-1)!;
    assert.deepEqual([result.error_class,result.error_details],['POLICY',{call_id:'g',tool_name:'gash'}]);
  }
});

test('TT M17: a batch with several policy denials counts once against the denial bound, and past it the first denial of the batch decides',async()=>{
  const runner=spawnRunner(),fs=readRecordingFs();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('p','read',{path:'a/CON'}),call('c',['cat','a.txt']),toolCall('f','find',{pattern:'./*.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('g','gash',{})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('p2','read',{path:'./a.txt'}),toolCall('g2','gash',{})]},
    {model:'fake-v1',text:'done'}]},runner,{tools:['bash','find','read'],commandDenialLimit:2,fs});
  assert.equal(out.code,6);
  assert.deepEqual(rejectedBatches(out.events),
    [[['p','PATH_FORM_DENIED','path'],['c','COMMAND_DENIED','argv'],['f','PATH_FORM_DENIED','pattern']],[['g','TOOL_NOT_AUTHORIZED','name']]]);
  assert.deepEqual([out.events.at(-1)!.error_class,out.events.at(-1)!.error_details],['POLICY',{call_id:'p2',path:'./a.txt'}]);
  assert.equal(runner.spawned,0);
  assert.deepEqual(fs.requests,[]);
});

test('TT M17: a policy denial and an argument-schema defect in one batch count against both bounds',async()=>{
  for(const [formatRecoveryLimit,commandDenialLimit,next,code,errorClass] of [[1,3,badArg('b'),4,'PROVIDER_FORMAT'],[3,1,toolCall('g2','gash',{}),6,'POLICY']] as const){
    const runner=spawnRunner();
    const out=await run({schema_version:'quizs.fake.v1',responses:[
      {model:'fake-v1',text:'',tool_calls:[toolCall('g','gash',{}),badArg('a')]},
      {model:'fake-v1',text:'',tool_calls:[next]},
      {model:'fake-v1',text:'done'}]},runner,{formatRecoveryLimit,commandDenialLimit,fs:untouchedFs});
    assert.equal(out.code,code);
    assert.equal(out.events.at(-1)!.error_class,errorClass);
    assert.deepEqual(rejectedBatches(out.events),[[['g','TOOL_NOT_AUTHORIZED','name'],['a','ARGUMENT_SCHEMA','argv']]]);
    assert.equal(runner.spawned,0);
  }
});

test('TT M17: the shared rejection event takes a name outside the tool set only on a TOOL_NOT_AUTHORIZED call, and only worktree history keeps one',()=>{
  const event=(calls:unknown[])=>({schema_version:SCHEMA_VERSION,event_id:randomUUID(),session_id:'s',turn_id:'t',seq:1,at:new Date().toISOString(),
    type:'tool_batch_rejected',logical_request_id:'l',physical_attempt_id:'a',calls});
  const item=(name:string,reason:string,field:string|null)=>({call_id:'c',name,arguments_digest:'a'.repeat(64),reason,effect_status:'not_started',field});
  for(const calls of [[item('gash','TOOL_NOT_AUTHORIZED','name')],[item('write','TOOL_NOT_AUTHORIZED','name'),item('x'.repeat(128),'TOOL_NOT_AUTHORIZED','name')],
    [item('read','PATH_FORM_DENIED','path'),item('find','PATH_FORM_DENIED','pattern'),item('read','BATCH_REJECTED',null)]])
    assert.doesNotThrow(()=>assertQuizsEvent(event(calls)),JSON.stringify(calls));
  for(const calls of [[item('gash','BATCH_REJECTED',null)],[item('gash','PATH_FORM_DENIED','path')],[item('','TOOL_NOT_AUTHORIZED','name')],
    [item('x'.repeat(129),'TOOL_NOT_AUTHORIZED','name')],[{...item('gash','TOOL_NOT_AUTHORIZED','name'),effect_status:'completed'}]])
    assert.throws(()=>assertQuizsEvent(event(calls)),{errorClass:'EVENT_SCHEMA'},JSON.stringify(calls));
  const stable={provider:'fake',model:'fake-v1',system:'role',tools:[],cwd:'C:\\w',readonly_root:'C:\\r',sources:[],profile_revision:'r1',
    provider_binding_digest:'a'.repeat(64),authorization:{authority:'local_explicit_inputs',task_id:'s',role_id:'r',policy_revision:'quizs.simulated-tools.v2',granted_tools:[]}};
  assert.throws(()=>assertSnapshot({stable,messages:[{role:'user',content:'task'},{role:'assistant',content:'',tool_calls:[{id:'a',name:'gash',arguments:'{}'}]}],files:{}}),
    {errorClass:'SNAPSHOT_SCHEMA'});
});

test('TT M18: on the worktree face an extra property name over 64 units comes back cut to 64, never inside a surrogate pair, and the turn goes on',async()=>{
  const long='p'.repeat(70),pair='q'.repeat(63)+'\u{1F600}';
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('long','read',{path:'a.txt',[long]:1}),toolCall('pair','read',{path:'a.txt',[pair]:1})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','read'],fs:untouchedFs});
  assert.equal(out.code,0);
  assert.equal(out.events.at(-1)!.final_text,'done');
  assert.deepEqual(rejectedBatches(out.events),[[['long','ARGUMENT_SCHEMA','p'.repeat(64)],['pair','ARGUMENT_SCHEMA','q'.repeat(63)]]]);
  const feedback=Object.fromEntries(out.session!.snapshot.messages.filter(message=>message.role==='tool').map(message=>[message.call_id,JSON.parse(String(message.content))]));
  assert.deepEqual([feedback.long.field,feedback.pair.field],['p'.repeat(64),'q'.repeat(63)]);
});

test('TT M18: the bounded bash description names the three refusals that share one bound and still fits the description budget',()=>{
  const opted:CommandProfile={...profile,pythonScripts:true,node:process.execPath};
  const bash=worktreeToolDefinitions(['bash'],{profile:opted,commandDenialLimit:12})[0]!.description;
  assert.match(bash,/a batch with a denied command, an unlisted tool or a refused path or glob runs nothing and returns feedback;/u);
  assert.match(bash,/these share one bound: after 12 such batches the next ends the turn with exit code 6\./u);
  assert.doesNotMatch(bash,/such batches in one turn the next denial/u);
  assert.ok(worktreeToolDefinitions(['bash'],{profile:opted,commandDenialLimit:16})[0]!.description.length<=1024);
  assert.match(worktreeToolDefinitions(['bash'],{profile,commandDenialLimit:0})[0]!.description,/, and a denied command ends the whole turn with exit code 6\. /u);
});

test('TT M18: a call sent back beside a refused one does not claim invalid arguments, and the path rule shows ./a/b',()=>{
  for(const refused of [toolCall('g','gash',{}),toolCall('p','read',{path:'./a.txt'}),badArg('b')]){
    const admission=preflightWorktree([toolCall('r','read',{path:'a.txt'}),refused],deniedTools,profile,new Set(),true);
    assert.ok(admission.kind==='format_rejected',refused.id);
    const body=JSON.parse(admission.calls[0]!.feedback);
    assert.deepEqual([admission.calls[0]!.reason,body.schema_version,body.error_class,body.reason,body.effect_status],
      ['BATCH_REJECTED','quizs.worktree-tool-format-error.v1','BATCH_REJECTED','BATCH_REJECTED','not_started'],refused.id);
    assert.doesNotMatch(body.guidance,/had invalid arguments/u,refused.id);
    assert.match(body.guidance,/^Another tool call in this batch was sent back \(invalid arguments or refused by policy; see its own feedback\)/u,refused.id);
  }
  for(const tool of worktreeToolDefinitions(['edit','find','grep','ls','read','write'])){
    const path=(tool.schema.properties as Record<string,{description:string}>).path!.description;
    assert.match(path,/'\.' alone is the root/u,tool.name);
    assert.match(path,/empty or \. segments \(write a\/b, not \.\/a\/b\)/u,tool.name);
  }
});

test('TT M18: read, grep, find and ls on the worktree face say independent lookups can share one batch; other tools and the read-only face do not',()=>{
  const sentence=" Independent lookups can share one batch: every call's arguments are checked before any call runs, the calls then run in order, and each result comes back under its own call id; a call that fails stops the calls after it, which come back not run.";
  for(const tool of worktreeToolDefinitions(['bash','edit','find','grep','ls','read','write'])){
    assert.equal(tool.description.endsWith(sentence),['find','grep','ls','read'].includes(tool.name),tool.name);
    assert.ok(tool.description.length<=1024,tool.name);
  }
  for(const tool of readOnlyToolDefinitions(['find','grep','ls','read']))assert.equal(tool.description.includes('Independent lookups'),false,tool.name);
});

const PACKAGE='{"name":"@themis/base"}\n';
const linkedWorktree=(worktree:string)=>{
  mkdirSync(join(worktree,'packages','base'),{recursive:true});
  writeFileSync(join(worktree,'packages','base','package.json'),PACKAGE);
  mkdirSync(join(worktree,'node_modules','@themis'),{recursive:true});
  execFileSync('cmd.exe',['/d','/c','mklink','/J',join(worktree,'node_modules','@themis','base'),join(worktree,'packages','base')],{windowsHide:true,stdio:'ignore'});
  writeFileSync(join(worktree,'shared.txt'),'shared\n');
  linkSync(join(worktree,'shared.txt'),join(worktree,'shared-link.txt'));
};
const LINK='node_modules/@themis/base';
const toolErrors=(events:QuizsEvent[])=>events.filter(event=>event.type==='tool_error').map(event=>[event.call_id,event.error_class,event.reason,event.effect_status]);
const toolFeedback=(out:{session:{snapshot:{messages:{role:string;call_id?:string;content?:unknown}[]}}|null})=>
  Object.fromEntries(out.session!.snapshot.messages.filter(message=>message.role==='tool').map(message=>[message.call_id,JSON.parse(String(message.content))]));
const refusedDetails=(operation:string,reason:string)=>({operation,reason,effect_status:'failed'});

test.skipIf(skipNative)('TT M21: with a denial bound an ls of a junction comes back naming the path and the reason, the batch stops and the turn goes on',async()=>{
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('l','ls',{path:LINK}),toolCall('r','read',{path:'a.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('p','read',{path:'packages/base/package.json'})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','ls','read'],commandDenialLimit:1,prepare:linkedWorktree});
  assert.equal(out.code,0);
  assert.equal(out.events.at(-1)!.final_text,'done');
  assert.deepEqual(toolErrors(out.events),[['l','POLICY','REPARSE_POINT','failed'],['r','BATCH_STOPPED','BATCH_STOPPED','not_started']]);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['l','failed'],['r','not_started'],['p','completed']]);
  assert.equal(out.events.at(-1)!.tool_calls,2);
  const {guidance,...body}=toolFeedback(out).l;
  assert.deepEqual(body,{schema_version:'quizs.worktree-read-denied.v1',error_class:'POLICY',reason:'REPARSE_POINT',path:LINK,effect_status:'failed'});
  assert.match(guidance,/^The path, or a directory on the way to it, is a reparse point \(a junction or symbolic link, such as a package link under node_modules\)\. The file tools never follow one, so nothing was read\./u);
  assert.equal(JSON.parse(String(out.events.find(event=>event.type==='tool_result')!.preview)).content,PACKAGE);
});

test.skipIf(skipNative)('TT M21: a refused read counts once against the bound the preflight denials share',async()=>{
  for(const [commandDenialLimit,code] of [[1,6],[2,0]] as const){
    const out=await run({schema_version:'quizs.fake.v1',responses:[
      {model:'fake-v1',text:'',tool_calls:[toolCall('h','read',{path:'shared.txt'})]},
      {model:'fake-v1',text:'',tool_calls:[toolCall('g','gash',{})]},
      {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'a.txt'})]},
      {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','read'],commandDenialLimit,prepare:linkedWorktree});
    assert.equal(out.code,code,`bound ${commandDenialLimit}`);
    assert.deepEqual(toolErrors(out.events),[['h','POLICY','HARD_LINK','failed']]);
    assert.equal(toolFeedback(out).h?.path,code===0?'shared.txt':undefined);
    assert.deepEqual(rejectedBatches(out.events),code===0?[[['g','TOOL_NOT_AUTHORIZED','name']]]:[]);
    if(code===6)assert.deepEqual([out.events.at(-1)!.error_class,out.events.at(-1)!.error_details],['POLICY',{call_id:'g',tool_name:'gash'}]);
  }
});

test.skipIf(skipNative)('TT M21: past the bound the next refused read-only call ends the turn with POLICY exit 6 and the backend details, as before',async()=>{
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('f','find',{pattern:'*.json',path:LINK})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('g','grep',{pattern:'name',path:LINK})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['bash','find','grep'],commandDenialLimit:1,prepare:linkedWorktree});
  assert.equal(out.code,6);
  assert.deepEqual(toolErrors(out.events),[['f','POLICY','REPARSE_POINT','failed']]);
  assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['f','failed'],['g','failed']]);
  assert.deepEqual([out.events.at(-1)!.error_class,out.events.at(-1)!.error_details],['POLICY',refusedDetails('grep','REPARSE_POINT')]);
});

test.skipIf(skipNative)('TT M21: a write or an edit refused at a junction still ends the turn with exit 6 and publishes nothing',async()=>{
  for(const call of [toolCall('w','write',{path:`${LINK}/new.txt`,content:'x'}),
    toolCall('w','edit',{path:`${LINK}/package.json`,old_text:'base',new_text:'evil',expected_sha256:sha256(PACKAGE)})]){
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'',tool_calls:[call]},{model:'fake-v1',text:'done'}]},
      spawnRunner(),{tools:['bash','edit','write'],commandDenialLimit:2,prepare:linkedWorktree});
    assert.equal(out.code,6,call.name);
    assert.deepEqual(toolErrors(out.events),[],call.name);
    assert.deepEqual([out.events.at(-1)!.error_class,out.events.at(-1)!.error_details],['POLICY',refusedDetails(call.name,'REPARSE_POINT')],call.name);
    assert.deepEqual(Object.keys(out.files).filter(path=>path.startsWith('packages/')),['packages/base/package.json'],call.name);
    assert.equal(out.files['packages/base/package.json'],PACKAGE,call.name);
  }
});

test.skipIf(skipNative)('TT M21: at denial bound 0 an ls of a junction still ends the turn with exit 6',async()=>{
  for(const bound of [{},{commandDenialLimit:0}]){
    const out=await run({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'',tool_calls:[toolCall('l','ls',{path:LINK})]},{model:'fake-v1',text:'done'}]},
      spawnRunner(),{tools:['bash','ls'],prepare:linkedWorktree,...bound});
    assert.equal(out.code,6);
    assert.deepEqual(toolErrors(out.events),[]);
    assert.deepEqual(out.actions.map(action=>[action.call_id,action.state]),[['l','failed']]);
    assert.deepEqual([out.events.at(-1)!.error_class,out.events.at(-1)!.error_details],['POLICY',refusedDetails('ls','REPARSE_POINT')]);
  }
});

test.skipIf(process.platform!=='win32')('TT M21: each policy reason of the backend comes back with its own guidance, and a refusal in the inputs keeps its root',async()=>{
  const reasons:Record<string,string>={'x/a.txt':'REPARSE_POINT','b.txt':'HARD_LINK','PROGRA~1':'ALIAS',d:'PATH'};
  const fs:WorktreeFsBackend={run:request=>Promise.reject(new QuizsError('POLICY','Native file operation was rejected',6,refusedDetails(request.operation,reasons[request.path!]!)))};
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('r','read',{path:'x/a.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('g','grep',{root:'inputs',pattern:'TASK',path:'b.txt'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('f','find',{pattern:'*.md',path:'PROGRA~1'})]},
    {model:'fake-v1',text:'',tool_calls:[toolCall('l','ls',{path:'d'})]},
    {model:'fake-v1',text:'done'}]},spawnRunner(),{tools:['find','grep','ls','read'],commandDenialLimit:4,inputs:{'b.txt':'TASK\n'},fs});
  assert.equal(out.code,0);
  assert.deepEqual(toolErrors(out.events).map(item=>[item[0],item[2]]),[['r','REPARSE_POINT'],['g','HARD_LINK'],['f','ALIAS'],['l','PATH']]);
  const feedback=toolFeedback(out);
  assert.deepEqual(['r','g','f','l'].map(id=>[feedback[id].path,feedback[id].root??null]),[['x/a.txt',null],['b.txt','inputs'],['PROGRA~1',null],['d',null]]);
  assert.match(feedback.r.guidance,/is a reparse point/u);
  assert.match(feedback.g.guidance,/^The file has more than one hard link, so the same file may also have a name outside the root\./u);
  assert.match(feedback.f.guidance,/an 8\.3 short name like PROGRA~1\. The file tools accept only the full name of every segment/u);
  assert.match(feedback.l.guidance,/^The file backend refused the form of this path, so nothing was read\. Paths are relative to the root/u);
});

const nonEmptyStdinLines=(request:WorktreeFsRequest)=>request.stdin!.split('\n').slice(0,-1).every(line=>line.length>0);
test.skipIf(skipNative)('TT M23: an edit with an empty new_text deletes its one occurrence through the native backend and the turn completes',async()=>{
  const seeded='keep\ndrop me\nkeep too\n',edited='keep\nkeep too\n',fs=recordingFs();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('e','edit',{path:'notes.txt',old_text:'drop me\n',new_text:'',expected_sha256:sha256(seeded)})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','edit'],fs,files:{'notes.txt':seeded}});
  assert.deepEqual([out.code,out.events.at(-1)!.error_class],[0,null]);
  assert.equal(out.files['notes.txt'],edited);
  assert.deepEqual(toolEvents(out.events),[['tool_call','e',null],['tool_result','e',null]]);
  assert.deepEqual(fs.requests.map(editTexts),[['drop me\n','']]);
  assert.ok(fs.requests.every(nonEmptyStdinLines));
  const result=JSON.parse(out.events.find(event=>event.type==='tool_result')!.preview as string);
  assert.deepEqual([result.sha256,result.written_bytes],[sha256(edited),Buffer.byteLength(edited)]);
  assert.deepEqual(out.actions.map(action=>action.state),['completed']);
});

test.skipIf(skipNative)('TT M23: a write with empty content creates an empty file through the native backend and the turn completes',async()=>{
  const fs=recordingFs();
  const out=await run({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[toolCall('w','write',{path:'empty.txt',content:''})]},
    {model:'fake-v1',text:'done'}]},nativeSpawnRunner(),{tools:['bash','write'],fs});
  assert.deepEqual([out.code,out.events.at(-1)!.error_class],[0,null]);
  assert.equal(out.files['empty.txt'],'');
  assert.deepEqual(toolEvents(out.events),[['tool_call','w',null],['tool_result','w',null]]);
  assert.deepEqual(fs.requests.map(request=>Buffer.from(request.stdin!.split('\n')[0]!,'base64').length),[0]);
  assert.ok(fs.requests.every(nonEmptyStdinLines));
  const result=JSON.parse(out.events.find(event=>event.type==='tool_result')!.preview as string);
  assert.deepEqual([result.sha256,result.written_bytes,result.created],[sha256(''),0,true]);
  assert.deepEqual(out.actions.map(action=>action.state),['completed']);
});