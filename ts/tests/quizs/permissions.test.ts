import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { runTurn } from '@themis/quizs-core/turn';
import type { TurnOptions } from '@themis/quizs-core/turn';
import { LocalPermissions } from '@themis/quizs-core/permissions';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { preparePrototypeRequest } from '@themis/quizs-providers/prepared';
import type { ProviderAdapter } from '@themis/quizs-contracts/provider';
import type { FakeFixture, QuizsEvent } from '@themis/quizs-contracts';
const classified=(name:string)=>(error:{errorClass?:string})=>error.errorClass===name;
function setup(tools=['read','write'],responses:FakeFixture['responses']=[{model:'fake-v1',text:'done'}]){
  const directory=mkdtempSync(join(tmpdir(),'quizs-permissions-'));const store=new SessionStore(directory),permits=new ProviderPermitStore(join(directory,'permits'));
  const permissions=new LocalPermissions({taskId:'task',roleId:'role',tools});const events:QuizsEvent[]=[];
  const provider:ProviderAdapter=new FakeProvider({schema_version:'quizs.fake.v1',responses});
  const options:TurnOptions={store,permits,provider,permissions,sessionId:'s',system:'role',prompt:'task',tools,model:'fake-v1',thinking:'off',
    cwd:directory,readonlyRoot:join(directory,'base'),testMode:true,deadline:Date.now()+10000,onEvent:async event=>{events.push(event);}};
  return {store,permits,permissions,events,options,close(){permits.close();store.close();rmSync(directory,{recursive:true,force:true});}};
}
test('a local grant can only narrow explicit tools and a revoked grant cannot admit a session', async()=>{
  for(const revoked of [false,true]){
    const s=setup(['read']);if(revoked)s.permissions.revoke();else s.options.tools=['write'];
    try{await assert.rejects(runTurn(s.options),classified(revoked?'POLICY_REVOKED':'POLICY_AUTHORITY'));assert.equal(s.events.length,0);assert.throws(()=>s.store.session('s'),classified('SESSION_MISSING'));}
    finally{s.close();}
  }
});
test('task and role identity changes reject resume before any provider dispatch', async()=>{
  const s=setup([]);
  try{
    assert.equal(await runTurn(s.options),0);
    for(const [taskId,roleId] of [['another-task','role'],['task','another-role']]){
      let dispatched=0;
      const provider=new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',text:'unused'}]});
      provider.complete=async()=>{dispatched++;throw new Error('must not dispatch');};
      await assert.rejects(runTurn({...s.options,resume:true,provider,permissions:new LocalPermissions({taskId:taskId!,roleId:roleId!,tools:[]})}),classified('SESSION_INCOMPATIBLE'));
      assert.equal(dispatched,0);assert.equal(s.store.session('s').revision,1);
    }
  }finally{s.close();}
});
test('revocation after a prepared request prevents physical admission and preserves a policy result', async()=>{
  const s=setup([]);let dispatches=0;
  s.options.provider.complete=async()=>{dispatches++;throw new Error('must not dispatch');};
  s.options.onEvent=async event=>{s.events.push(event);if(event.type==='request')s.permissions.revoke();};
  try{
    assert.equal(await runTurn(s.options),6);assert.equal(dispatches,0);const result=s.events.at(-1)!;
    assert.equal(result.error_class,'POLICY_REVOKED');assert.equal(result.physical_attempts,0);assert.equal(result.stop_reason,'POLICY_DENIED');
    assert.equal(s.store.attempts(result.turn_id)[0]!.state,'not_sent');
  }finally{s.close();}
});
test('revocation at tool admission prevents the effect even after whole-batch preflight', async()=>{
  const s=setup(['write'],[{model:'fake-v1',tool_calls:[{id:'w',name:'write',arguments:'{"path":"file","content":"not allowed"}'}]}]);
  s.options.onEvent=async event=>{s.events.push(event);if(event.type==='tool_call')s.permissions.revoke();};
  try{
    assert.equal(await runTurn(s.options),6);const result=s.events.at(-1)!;
    assert.equal(result.error_class,'POLICY_REVOKED');assert.equal(s.store.actions(result.turn_id).length,0);assert.deepEqual(s.store.session('s').snapshot.files,{});
    assert.equal(s.events.filter(event=>event.type==='result').length,1);
  }finally{s.close();}
});
test('revocation aborts an in-flight adapter and retains unknown remote occupancy', async()=>{
  const s=setup([]);let abortObserved=false;
  s.options.provider.complete=async(_request,signal)=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>{abortObserved=true;reject(new Error('aborted'));},{once:true});s.permissions.revoke();
  });
  try{
    assert.equal(await runTurn(s.options),6);assert.equal(abortObserved,true);const result=s.events.at(-1)!;
    assert.equal(result.error_class,'POLICY_REVOKED');assert.equal(s.store.attempts(result.turn_id)[0]!.state,'UNKNOWN');assert.equal(s.store.session('s').state,'BLOCKED');
    const scope=(s.events[0]!.provider_concurrency as {scope:string}).scope;assert.equal(s.permits.inspect(scope).counts.unknown_remote,1);
  }finally{s.close();}
});
test('caller aliases cannot enlarge a grant and revocation is irreversible', ()=>{
  const tools=['read'];const grant=new LocalPermissions({taskId:'task',roleId:'role',tools});tools.push('write');
  assert.throws(()=>grant.assertTools(['write']),classified('POLICY_AUTHORITY'));
  assert.throws(()=>(grant.snapshot().granted_tools as string[]).push('write'),TypeError);
  let signals=0;grant.signal.addEventListener('abort',()=>{signals++;});grant.revoke();grant.revoke();
  assert.equal(signals,1);assert.throws(()=>grant.assertTools(['read']),classified('POLICY_REVOKED'));
});
test('a changed fake profile binding rejects resume even when the revision label is unchanged', async()=>{
  const s=setup([]);let prepared=0,dispatched=0;
  try{
    assert.equal(await runTurn(s.options),0);
    const changed:ProviderAdapter={profile:{...s.options.provider.profile,concurrency_scope:'another-account-scope'},provenance:{source:'test'},
      prepare:input=>{prepared++;return preparePrototypeRequest(input,changed.profile);},complete:async()=>{dispatched++;throw new Error('must not dispatch');}};
    await assert.rejects(runTurn({...s.options,resume:true,provider:changed}),classified('SESSION_INCOMPATIBLE'));
    assert.equal(prepared,0);assert.equal(dispatched,0);
  }finally{s.close();}
});
test('late caller input changes cannot widen the recorded readonly boundary', async()=>{
  const s=setup(['write'],[{model:'fake-v1',tool_calls:[{id:'w',name:'write',arguments:'{"path":"base/immutable","content":"changed"}'}]},{model:'fake-v1',text:'done'}]);
  s.options.initialFiles={'base/immutable':'original'};
  const approvedRoot=s.options.readonlyRoot;
  s.options.onEvent=async event=>{s.events.push(event);if(event.type==='init')s.options.readonlyRoot=join(s.options.cwd,'elsewhere');};
  try{
    assert.equal(await runTurn(s.options),6);assert.equal(s.store.session('s').snapshot.stable.readonly_root,approvedRoot);
    assert.equal(s.store.session('s').snapshot.files['base/immutable'],'original');assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
  }finally{s.close();}
});
test('published init objects cannot enlarge internal tool budgets', async()=>{
  const s=setup(['write'],[{model:'fake-v1',tool_calls:[{id:'w',name:'write',arguments:'{"path":"file","content":"changed"}'}]},{model:'fake-v1',text:'done'}]);
  s.options.budgets={max_tool_calls:0};
  s.options.onEvent=async event=>{s.events.push(event);if(event.type==='init')(event.budgets as {max_tool_calls:number}).max_tool_calls=5;};
  try{
    assert.equal(await runTurn(s.options),5);assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
    assert.equal((s.store.events('s')[0]!.budgets as {max_tool_calls:number}).max_tool_calls,0);assert.deepEqual(s.store.session('s').snapshot.files,{});
  }finally{s.close();}
});
test('a profile changed after preparation cannot enter physical dispatch', async()=>{
  const s=setup([]);let dispatches=0;
  const profile={...s.options.provider.profile};
  s.options.provider={profile,provenance:{source:'test'},prepare:input=>preparePrototypeRequest(input,profile),
    complete:async()=>{dispatches++;return {model:'fake-v1',text:'done',complete:true,tool_calls:[],usage:[]};}};
  s.options.onEvent=async event=>{s.events.push(event);if(event.type==='request')profile.concurrency_scope='changed-scope';};
  try{
    assert.equal(await runTurn(s.options),7);assert.equal(dispatches,0);assert.equal(s.events.at(-1)!.error_class,'PROFILE_CHANGED');
    assert.equal(s.store.attempts(s.events[0]!.turn_id)[0]!.state,'not_sent');
  }finally{s.close();}
});

test('revocation explicitly identifies the unstarted suffix without relabeling completed effects', async()=>{
  for(const revokeAfter of ['tool_call','tool_result']){
    const s=setup(['write','read'],[{model:'fake-v1',tool_calls:[{id:'w',name:'write',arguments:'{"path":"file","content":"value"}'},{id:'r',name:'read',arguments:'{"path":"file"}'}]}]);
    s.options.onEvent=async event=>{s.events.push(event);if(event.type===revokeAfter)s.permissions.revoke();};
    try{
      assert.equal(await runTurn(s.options),6);const result=s.events.at(-1)!;
      assert.deepEqual(result.not_started_tool_calls,revokeAfter==='tool_call'?[{call_id:'w',name:'write'},{call_id:'r',name:'read'}]:[{call_id:'r',name:'read'}]);
      const actions=s.store.actions(result.turn_id);assert.equal(actions.length,revokeAfter==='tool_call'?0:1);
      if(actions.length)assert.equal(actions[0]!.state,'completed');assert.equal(result.stop_reason,'POLICY_DENIED');
    }finally{s.close();}
  }
});

test('an intent write that crosses the deadline cannot admit a tool effect', async()=>{
  const s=setup(['write'],[{model:'fake-v1',tool_calls:[{id:'w',name:'write',arguments:'{"path":"file","content":"must not run"}'}]}]);
  s.options.deadline=Date.now()+3000;s.options.budgets={final_reserve_ms:25};s.store.db.pragma('busy_timeout = 5000');
  let child:ReturnType<typeof spawn>|undefined,closed:Promise<void>|undefined;let remainingAtLock=0;
  s.options.onEvent=async event=>{
    s.events.push(event);if(event.type!=='tool_call')return;
    const delay=Math.max(1,s.options.deadline-Date.now()+150);
    child=spawn(process.execPath,[fileURLToPath(new URL('./helpers/store-lock-child.ts',import.meta.url)),join(s.store.directory,'sessions.sqlite'),String(delay)],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    closed=new Promise(resolve=>child!.once('close',()=>resolve()));
    await new Promise<void>((resolve,reject)=>{
      let output='',errors='';const timer=setTimeout(()=>reject(new Error('DB lock barrier timeout')),3000);
      child!.stderr!.on('data',chunk=>{errors+=chunk;});child!.stdout!.on('data',chunk=>{output+=chunk;if(output.includes('LOCKED')){clearTimeout(timer);resolve();}});
      child!.once('error',reject);child!.once('exit',code=>{clearTimeout(timer);if(!output.includes('LOCKED'))reject(new Error(`Lock child failed: ${code} ${errors}`));});
    });
    remainingAtLock=s.options.deadline-Date.now();assert.ok(remainingAtLock>25,'fixture must still have time before the blocking intent write');
  };
  try{
    assert.equal(await runTurn(s.options),5,JSON.stringify({remainingAtLock,result:s.events.at(-1)}));await closed;const result=s.events.at(-1)!;
    assert.equal(result.tool_calls,0);assert.deepEqual(result.not_started_tool_calls,[{call_id:'w',name:'write'}]);
    assert.equal(s.store.actions(result.turn_id)[0]!.state,'not_started');assert.deepEqual(s.store.session('s').snapshot.files,{});
  }finally{if(child&&child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await closed;}s.close();}
});

test('failure to commit an effect receipt leaves explicit UNKNOWN rather than a permanent intent', async()=>{
  const s=setup(['write'],[{model:'fake-v1',tool_calls:[{id:'w',name:'write',arguments:'{"path":"file","content":"changed"}'}]}]);
  try{
    s.store.db.exec("CREATE TEMP TRIGGER fail_receipt AFTER UPDATE ON actions WHEN NEW.state='completed' BEGIN SELECT RAISE(ABORT,'injected receipt failure'); END");
    assert.equal(await runTurn(s.options),7);const result=s.events.at(-1)!;
    assert.equal(result.tool_calls,1);assert.equal(s.store.actions(result.turn_id)[0]!.state,'UNKNOWN');assert.deepEqual(result.not_started_tool_calls,[]);
    assert.equal(s.store.session('s').active_turn,null);assert.equal(s.store.recover('s').state,'BLOCKED');assert.equal(s.store.actions(result.turn_id)[0]!.state,'UNKNOWN');
  }finally{s.close();}
});
