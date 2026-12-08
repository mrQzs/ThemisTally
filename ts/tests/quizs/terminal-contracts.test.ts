import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { runTurn } from '@themis/quizs-core/turn';
import type { TurnOptions } from '@themis/quizs-core/turn';
import { LocalPermissions } from '@themis/quizs-core/permissions';
import { UsageLedger } from '@themis/quizs-core/usage';
import { FAKE_PROFILE } from '@themis/quizs-providers/fake';
import { preparePrototypeRequest } from '@themis/quizs-providers/prepared';
import { ProviderFailure } from '@themis/quizs-contracts/provider';
import type { ProviderAdapter, TransportEvidence } from '@themis/quizs-contracts/provider';
import { QuizsError } from '@themis/quizs-contracts';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import type { JsonObject, UsageSummary } from '@themis/quizs-contracts';

function setup(complete:ProviderAdapter['complete'],maxBytes=4*1024*1024,secrets=new SecretGuard()){
  const directory=mkdtempSync(join(tmpdir(),'quizs-terminal-contract-'));
  const store=new SessionStore(directory,maxBytes,secrets),permits=new ProviderPermitStore(join(directory,'permits'));
  const permissions=new LocalPermissions({taskId:'task',roleId:'role',tools:[]});
  const provider:ProviderAdapter={profile:FAKE_PROFILE,provenance:{source:'test'},prepare:input=>preparePrototypeRequest(input,FAKE_PROFILE),complete};
  const options:TurnOptions={store,permits,provider,permissions,sessionId:'s',system:'role',prompt:'task',tools:[],model:'fake-v1',thinking:'off',
    cwd:directory,readonlyRoot:join(directory,'base'),testMode:true,deadline:Date.now()+10000};
  return {store,permits,permissions,options,result(){
    const events=store.events('s');assert.equal(events.filter(event=>event.type==='result').length,1);assert.equal(store.session('s').active_turn,null);
    return events.at(-1)!;
  },occupancy(){const scope=(store.events('s')[0]!.provider_concurrency as {scope:string}).scope;return permits.inspect(scope).counts;},
  close(){permits.close();store.close();rmSync(directory,{recursive:true,force:true});}};
}
const evidence=(http_status:number|null=504,protocol_completed=false):TransportEvidence=>({transport:'http_sse',endpoint_digest:'a'.repeat(64),
  sent_body_digest:'b'.repeat(64),response_body_digest:'c'.repeat(64),response_bytes:0,http_status,protocol_completed});

test('valid 30-digit cost observations aggregate exactly into a 31-digit terminal value', async()=>{
  const cost='999999999999999999999999999999';
  const s=setup(async()=>({model:'fake-v1',text:'done',complete:true,tool_calls:[],usage:['a','b'].map(observation_id=>({observation_id,counter_epoch:'e',mode:'delta',cost_microusd:cost}))}));
  try{assert.equal(await runTurn(s.options),0);assert.equal((s.result().usage as UsageSummary).cost_microusd,(BigInt(cost)*2n).toString());}
  finally{s.close();}
});

test('unknown usage profile preserves an ungrounded prefix in the committed result', async()=>{
  const s=setup(async()=>({model:'fake-v1',text:'done',complete:true,tool_calls:[],usage:[
    {observation_id:'d0',counter_epoch:'e',mode:'delta',output:1},
    {observation_id:'c1',counter_epoch:'e',mode:'cumulative',cost_microusd:'100'},
    {observation_id:'d2',counter_epoch:'e',mode:'delta',cost_microusd:'5'},
  ]}));
  const profile={...FAKE_PROFILE,usage_scope:'unknown' as const};
  s.options.provider={...s.options.provider,profile,prepare:input=>preparePrototypeRequest(input,profile)};
  try{
    assert.equal(await runTurn(s.options),0);
    const usage=s.result().usage as UsageSummary;
    assert.equal(usage.cost_microusd,null);assert.equal(usage.unknown_attempts,1);assert.equal(usage.cost_source,'unknown');
  }finally{s.close();}
});

test('ordinary error details with more than 64 keys retain their classification and terminate', async()=>{
  const details=Object.fromEntries(Array.from({length:65},(_,i)=>[`key${i}`,i]));
  const s=setup(async()=>{throw new QuizsError('UPSTREAM','Synthetic error',4,details);});
  try{assert.equal(await runTurn(s.options),4);assert.deepEqual(s.result().error_details,details);assert.equal(s.result().error_class,'UPSTREAM');}
  finally{s.close();}
});

test('malformed runtime error fields cannot prevent a terminal record', async()=>{
  for(const [errorClass,exitCode,details] of [['x'.repeat(129),4,{}],['UPSTREAM',99,{}],['UPSTREAM',0,{}],['UPSTREAM',4,['not an object']]] as const){
    const s=setup(async()=>{throw new QuizsError(errorClass,'Malformed adapter failure',exitCode as 4,details as unknown as JsonObject);});
    try{assert.equal(await runTurn(s.options),7);assert.equal(s.result().error_class,'INTERNAL');assert.equal(s.result().final_text,'');}
    finally{s.close();}
  }
});

test('contradictory or invalid failure outcomes retain unknown capacity and still terminate', async()=>{
  for(const failure of [new ProviderFailure('UPSTREAM','gateway failure',4,'complete',{},evidence()),
    new ProviderFailure('UPSTREAM','invalid outcome',4,'invented' as 'unknown'),
    new ProviderFailure('UPSTREAM','sent response cannot be not_sent',4,'not_sent',{},evidence(200,true)),
    new ProviderFailure('UPSTREAM','invalid evidence',4,'unknown',{}, {...evidence(),response_bytes:-1})]){
    const s=setup(async()=>{throw failure;});
    try{assert.equal(await runTurn(s.options),4);assert.equal(s.result().error_class,'PROVIDER_FORMAT');assert.equal(s.occupancy().unknown_remote,1);
      assert.equal(s.store.attempts(s.result().turn_id)[0]!.state,'UNKNOWN');assert.equal(s.store.session('s').state,'BLOCKED');}
    finally{s.close();}
  }
});

test('revocation during failure transport publication is latched into the terminal result', async()=>{
  const s=setup(async()=>{throw new ProviderFailure('UPSTREAM','gateway failure',4,'unknown',{},evidence());});
  s.options.onEvent=async event=>{if(event.type==='transport')s.permissions.revoke();};
  try{assert.equal(await runTurn(s.options),6);assert.equal(s.result().error_class,'POLICY_REVOKED');assert.equal(s.occupancy().unknown_remote,1);}
  finally{s.close();}
});

test('terminal output failure preserves an already persisted policy denial exit code', async()=>{
  const s=setup(async()=>{throw new Error('must not dispatch');});
  s.options.onEvent=async event=>{if(event.type==='request')s.permissions.revoke();if(event.type==='result')throw new Error('sink failed');};
  try{assert.equal(await runTurn(s.options),6);assert.equal(s.result().exit_code,6);assert.equal(s.result().stop_reason,'POLICY_DENIED');}
  finally{s.close();}
});

test('cache write is an input subset and rejected observations cannot alter the ledger', ()=>{
  const ledger=new UsageLedger();ledger.startAttempt('a','zero');
  ledger.observe('a',{observation_id:'good',counter_epoch:'e',mode:'delta',total_input:1,cache_write:1});
  const before=ledger.snapshot();
  assert.throws(()=>ledger.observe('a',{observation_id:'bad',counter_epoch:'e',mode:'delta',total_input:0,cache_write:1}),
    (error:{errorClass?:string})=>error.errorClass==='USAGE_FORMAT');
  assert.deepEqual(ledger.snapshot(),before);
  ledger.observe('a',{observation_id:'bad',counter_epoch:'e',mode:'delta',total_input:1,cache_write:1});
  assert.equal(ledger.snapshot().cache_write,2);assert.equal(ledger.snapshot().total_input,2);
});

test('accessors on thrown error metadata are never invoked and cannot escape finalization', async()=>{
  for(const field of ['errorClass','exitCode','details','message']){
    let invoked=0;
    const error=new QuizsError('UPSTREAM','failure',4);Object.defineProperty(error,field,{get(){invoked++;throw new Error('accessor must not run');}});
    const s=setup(async()=>{throw error;});
    try{assert.equal(await runTurn(s.options),7);assert.equal(s.result().error_class,'INTERNAL');assert.equal(invoked,0);}
    finally{s.close();}
  }
});

test('aggregated secret values are replaced by unknown usage before terminal publication', async()=>{
  for(const field of ['cost_microusd','output'] as const){
    const value=field==='cost_microusd'?'123456789012345678901234567890':617283945061728;
    const secret=(BigInt(value)*2n).toString();
    const secrets=new SecretGuard();secrets.register(secret);
    const s=setup(async()=>({model:'fake-v1',text:'done',complete:true,tool_calls:[],usage:['a','b'].map(observation_id=>({observation_id,counter_epoch:'e',mode:'delta',[field]:value}))}),
      4*1024*1024,secrets);
    try{assert.equal(await runTurn(s.options),6);const result=s.result();assert.equal(result.error_class,'SECRET_BOUNDARY');assert.equal((result.usage as UsageSummary)[field],null);
      assert.equal(JSON.stringify(s.store.events('s')).includes(secret),false);assert.equal(s.store.session('s').revision,0);}
    finally{s.close();}
  }
});

test('deep error details cannot cross inconsistent JSON container limits at terminal commit', async()=>{
  let details:JsonObject={};for(let i=0;i<63;i++)details={n:details};
  const s=setup(async()=>{throw new QuizsError('UPSTREAM','deep metadata',4,details);});
  try{assert.equal(await runTurn(s.options),7);assert.equal(s.result().error_class,'INTERNAL');}
  finally{s.close();}
});

test('throwing accessors from failure transport callbacks cannot escape finalization', async()=>{
  let invoked=0;const failure=new QuizsError('TRANSPORT','sink failure');
  Object.defineProperty(failure,'errorClass',{get(){invoked++;throw new Error('must not invoke');}});
  const s=setup(async()=>{throw new ProviderFailure('UPSTREAM','gateway failure',4,'unknown',{},evidence());});
  s.options.onEvent=async event=>{if(event.type==='transport')throw failure;};
  try{assert.equal(await runTurn(s.options),7);assert.equal(s.result().error_class,'TRANSPORT');assert.equal(invoked,0);}
  finally{s.close();}
});

test('result byte budgets include the full event envelope', async()=>{
  for(const length of [3300,3400,3500]){
    const s=setup(async()=>{throw new QuizsError('UPSTREAM','failure',4,{padding:'x'.repeat(length)});},4096);
    s.options.budgets={max_object_bytes:4096,max_response_bytes:2048,tool_preview_bytes:512};
    try{assert.equal(await runTurn(s.options),5);assert.equal(s.result().error_class,'OBJECT_BUDGET_EXCEEDED');}
    finally{s.close();}
  }
});

test('payloads beyond the JSON reader ceiling retain the object-budget exit classification', async()=>{
  const s=setup(async()=>{throw new QuizsError('UPSTREAM','large details',4,{padding:'x'.repeat(4*1024*1024)});});
  try{assert.equal(await runTurn(s.options),5);assert.equal(s.result().error_class,'OBJECT_BUDGET_EXCEEDED');}
  finally{s.close();}
});

test('turn-level format stops name their fixed reason in the terminal result', async()=>{
  const cases:[string,ProviderAdapter['complete']][]=[
    ['NORMALIZED_RESPONSE',async()=>({model:'fake-v1',text:7,complete:true,tool_calls:[]}) as never],
    ['RESPONSE_INCOMPLETE',async()=>({model:'fake-v1',text:'partial',complete:false,tool_calls:[],usage:[]})],
    ['RESPONSE_BYTE_LIMIT',async()=>({model:'fake-v1',text:'x'.repeat(4096),complete:true,tool_calls:[],usage:[]})],
    ['FAILURE_OUTCOME',async()=>{throw new ProviderFailure('UPSTREAM','invalid outcome',4,'invented' as 'unknown');}],
  ];
  for(const [reason,complete] of cases){
    const s=setup(complete);
    s.options.budgets={max_response_bytes:2048};
    try{assert.equal(await runTurn(s.options),4,reason);assert.equal(s.result().error_class,'PROVIDER_FORMAT',reason);
      assert.deepEqual(s.result().error_details,{format_reason:reason});}
    finally{s.close();}
  }
});
