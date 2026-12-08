import { test, afterAll } from 'bun:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,realpathSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep} from 'node:path';
import {canonicalJson,digest} from '@themis/quizs-base/encoding';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {StepFunProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import {runTurn} from '@themis/quizs-core/turn';
import type {QuizsEvent,ToolCall} from '@themis/quizs-contracts';
import {serveTls,testCa} from './helpers/tls-server.ts';
import {sampleLivePlan} from './helpers/live-plan.ts';

const explicitEvidence=process.env.QUIZS_REGEX_RED_OUTPUT;
const tempRoot=realpathSync(tmpdir());
const evidenceRoot=explicitEvidence?resolve(explicitEvidence):mkdtempSync(join(tempRoot,'quizs-readonly-regex-recovery-'));
assert.equal(readdirSync(evidenceRoot).length,0,'Audit evidence directory must be fresh');
afterAll(()=>{
  if(explicitEvidence)return;
  const target=realpathSync(evidenceRoot);
  assert.equal(resolve(target,'..'),tempRoot);assert.ok(target.startsWith(join(tempRoot,'quizs-readonly-regex-recovery-')));
  rmSync(target,{recursive:true,force:true});
});
const originalBadArguments=JSON.stringify({pattern:'\\-',path:'docs/guide.txt'});
const originalSiblingArguments=JSON.stringify({path:'docs/guide.txt'});
const bad:ToolCall={id:'invalid-regex-1',name:'grep',arguments:originalBadArguments};
const sibling:ToolCall={id:'unexecuted-read-1',name:'read',arguments:originalSiblingArguments};
const corrected:ToolCall={id:'corrected-grep-2',name:'grep',arguments:JSON.stringify({pattern:'-',path:'docs/guide.txt'})};
const finalText='LOCAL_REGEX_RECOVERY_COMPLETE';

function wire(index:number,calls:ToolCall[]=[],text=finalText):string {
  const delta=calls.length?{role:'assistant',tool_calls:calls.map((c,i)=>({index:i,id:c.id,type:'function',function:{name:c.name,arguments:c.arguments}}))}:{role:'assistant',content:text};
  return 'data: '+JSON.stringify({id:'local-regex-'+index,model:'step-5',choices:[{index:0,delta,finish_reason:calls.length?'tool_calls':'stop'}],
    usage:{prompt_tokens:20,completion_tokens:8,total_tokens:28}})+'\n\ndata: [DONE]\n\n';
}

async function fixture(name:string,cap:number,responses:string[],settings:{maxTools?:number;stagedJson?:boolean}={}){
  const directory=mkdtempSync(join(evidenceRoot,name+'-'));assert.ok(directory.startsWith(evidenceRoot+sep));
  const guard=new SecretGuard(),store=new SessionStore(join(directory,'sessions'),4194304,guard),state=join(directory,'state');
  const permits=new ProviderPermitStore(state),secret='public-isolated-regex-tls-fixture-key';
  const plan={...sampleLivePlan(),plan_id:'regex-'+name,max_requests:cap,max_attempts:cap,max_tool_calls:settings.maxTools??4,window_policy:'observe_qualification' as const,...(settings.stagedJson?{response_format:{type:'json_object' as const},final_response_policy:'json_final_only_v1' as const}:{})};
  plan.account_partition=credentialPartition(plan.credential_ref,plan.endpoint,secret);
  const profile=makeStepFunProfile({accountPartition:plan.account_partition,verifiedAt:'2026-10-25T00:00:00.000Z',validUntil:'2100-01-01T00:00:00.000Z'});
  const vault=new CredentialVault(()=>({getPassword:()=>secret,setPassword(){throw new Error('Fixture vault is read only');},deleteCredential:()=>false}));
  const text='alpha\nbeta-token\ngamma\n';
  const entry={path:'docs/guide.txt',mode:'100644',git_blob_oid:createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex'),byte_length:Buffer.byteLength(text),object_ref:store.putObject(text)};
  const manifest={schema_version:'quizs.git-read-snapshot.v1',source:{object_format:'sha1',commit_oid:null,tree_oid:'b'.repeat(40)},entries:[entry],total_bytes:entry.byte_length};
  const readSnapshot=store.putObject(canonicalJson(manifest)),events:QuizsEvent[]=[],checkpoints:{request:number;actions:number}[]=[];
  let reply=0;
  const server=await serveTls((_request,response)=>{
    const turn=events.find(e=>e.type==='init')?.turn_id;
    checkpoints.push({request:reply+1,actions:turn?store.actions(turn).length:0});
    response.setHeader('Content-Type','text/event-stream');response.end(responses[reply++]??wire(999,[],'UNEXPECTED EXTRA REQUEST'));
  });
  const transport=async(options:LiveTransportOptions)=>{
    assert.ok(server.endpoint.startsWith('https://127.0.0.1:'));
    const response=await postLiveSse({...options,plan:{...options.plan,endpoint:server.endpoint},testCa});
    return {...response,transport_evidence:{...response.transport_evidence!,endpoint_digest:digest('endpoint',options.plan.endpoint)}};
  };
  const provider=await StepFunProvider.open({plan,profile,stateDirectory:state,vault,guard,mode:'qualification',testMode:true,testTransport:transport});
  let resultCode:number|null=null;
  return {directory,store,permits,provider,plan,events,server,checkpoints,
    async run(resume=false){resultCode=await runTurn({store,permits,provider,sessionId:name,prompt:'Inspect the frozen file. If a whole tool batch is rejected, use a new response; never repair the original tool parameters in the executor.',
      system:'Local deterministic readonly recovery contract test.',resume,tools:['read','grep'],readSnapshot,cwd:directory,readonlyRoot:directory,model:plan.model,thinking:'low',
      deadline:Date.now()+20000,testMode:true,qualification:true,budgets:{max_requests:cap,max_tool_calls:settings.maxTools??4,max_response_bytes:262144},onEvent:async e=>{events.push(e);}});return resultCode;},
    actions(){return store.actions(events.find(e=>e.type==='init')!.turn_id!);},
    async close(){
      const turn=events.find(e=>e.type==='init')?.turn_id;
      const observation={schema_version:'quizs.local-regex-recovery-observation.v1',local_tls_only:true,test_transport:true,plan,code:resultCode,
        http_requests:server.requests.length,requests:server.requests.map(r=>({body:r.body})),events,action_checkpoints:checkpoints,
        actions:turn?store.actions(turn):[],attempts:turn?store.attempts(turn):[],spend_snapshot:provider.budgetSnapshot()};
      writeFileSync(join(evidenceRoot,name+'.json'),JSON.stringify(observation,null,2)+'\n',{flag:'wx'});
      provider.close();permits.close();store.close();await server.close();
    }};
}

function noActions(s:Awaited<ReturnType<typeof fixture>>){
  assert.equal(s.actions().length,0,'Rejected whole batch must record zero action intents/effects');
  assert.equal(s.events.filter(e=>e.type==='tool_call').length,0);
  assert.equal(s.events.filter(e=>e.type==='tool_result').length,0);
}
function exactRejectedHistory(s:Awaited<ReturnType<typeof fixture>>,expected:ToolCall[],reasons:Record<string,string>={[bad.id]:'INVALID_REGEX'}){
  const rejected=s.events.filter(e=>e.type==='tool_batch_rejected');
  assert.equal(rejected.length,1);
  const event=rejected[0]!;
  assert.deepEqual(event.calls,expected.map(c=>({call_id:c.id,name:c.name,arguments_digest:digest('tool-args',JSON.parse(c.arguments)),reason:reasons[c.id]??'BATCH_REJECTED',effect_status:'not_started'})));
  assert.equal(event.physical_attempt_id,s.events.find(e=>e.type==='request')!.physical_attempt_id);
  const body=JSON.parse(s.server.requests[1]!.body);
  const native=body.messages.find((m:any)=>m.role==='assistant'&&m.tool_calls?.some((c:any)=>c.id===expected[0]!.id));
  assert.ok(native,'The original rejected assistant response must remain in native history');
  assert.deepEqual(native.tool_calls,expected.map(c=>({id:c.id,type:'function',function:{name:c.name,arguments:c.arguments}})),'Recovery must not repair or rewrite original arguments');
  const results=body.messages.filter((m:any)=>m.role==='tool'&&expected.some(c=>c.id===m.tool_call_id));
  assert.deepEqual(results.map((m:any)=>m.tool_call_id),expected.map(c=>c.id),'Every rejected call needs one ordered result');
  assert.ok(results.every((m:any)=>typeof m.content==='string'&&m.content.length>0&&!m.content.includes('beta-token')),'Rejected calls must not fabricate successful file output');
}

test('local TLS control executes a valid grep then completes with exactly two requests', async()=>{
  const s=await fixture('control-valid',2,[wire(1,[corrected]),wire(2)]);try{
    assert.equal(await s.run(),0);assert.equal(s.server.requests.length,2);assert.equal(s.actions().length,1);
    assert.equal(s.actions()[0]!.call_id,corrected.id);assert.equal(s.actions()[0]!.state,'completed');
    assert.equal(s.events.at(-1)!.final_text,finalText);assert.equal(s.provider.budgetSnapshot().attempts,2);
  }finally{await s.close();}
});

test('rejected regex and sibling can produce a new tool-free final inside two requests with zero effects', async()=>{
  const s=await fixture('recover-final-two',2,[wire(1,[bad,sibling]),wire(2)]);try{
    const code=await s.run();noActions(s);
    assert.equal(code,0,'Recoverable invalid regex must allow a new tool-free response inside the original2 request budget');
    assert.equal(s.server.requests.length,2);assert.equal(s.provider.budgetSnapshot().requests,2);assert.equal(s.provider.budgetSnapshot().attempts,2);
    exactRejectedHistory(s,[bad,sibling]);assert.equal(s.events.at(-1)!.final_text,finalText);
  }finally{await s.close();}
});

test('invalid regex never executes its valid prefix and a new corrected grep plus final completes inside three requests', async()=>{
  const s=await fixture('recover-grep-three',3,[wire(1,[sibling,bad]),wire(2,[corrected]),wire(3)]);try{
    const code=await s.run();
    assert.equal(s.checkpoints[0]!.actions,0);
    assert.equal(code,0,'The new corrected call and subsequent final response must complete inside the original3 request budget');
    assert.deepEqual(s.checkpoints.map(x=>x.actions),[0,0,1],'No prefix action may execute before the corrected response');
    assert.equal(s.server.requests.length,3);assert.equal(s.provider.budgetSnapshot().requests,3);assert.equal(s.provider.budgetSnapshot().attempts,3);
    assert.deepEqual(s.actions().map(a=>({id:a.call_id,state:a.state})),[{id:corrected.id,state:'completed'}]);
    exactRejectedHistory(s,[sibling,bad]);assert.equal(s.events.at(-1)!.final_text,finalText);
    const third=JSON.parse(s.server.requests[2]!.body);assert.ok(third.messages.some((m:any)=>m.role==='tool'&&m.tool_call_id===corrected.id&&m.content.includes('beta-token')));
  }finally{await s.close();}
});

test('two slots may execute a new corrected grep but must not send a third final request', async()=>{
  const s=await fixture('corrected-no-third',2,[wire(1,[bad,sibling]),wire(2,[corrected]),wire(3)]);try{
    const code=await s.run();assert.equal(s.server.requests.length,2,'Recovery may use the remaining slot but never an extra slot');
    assert.equal(code,5);assert.equal(s.events.at(-1)!.error_class,'BUDGET_EXHAUSTED');
    assert.equal(s.provider.budgetSnapshot().requests,2);assert.equal(s.provider.budgetSnapshot().attempts,2);
    assert.deepEqual(s.actions().map(a=>a.call_id),[corrected.id]);exactRejectedHistory(s,[bad,sibling]);
  }finally{await s.close();}
});

test('an exhausted one-slot turn cannot send a recovery response or execute the rejected sibling', async()=>{
  const s=await fixture('no-slot',1,[wire(1,[bad,sibling]),wire(2)]);try{
    assert.notEqual(await s.run(),0);noActions(s);assert.equal(s.server.requests.length,1);
    assert.equal(s.provider.budgetSnapshot().requests,1);assert.equal(s.provider.budgetSnapshot().attempts,1);
  }finally{await s.close();}
});

test('a policy violation after invalid regex remains terminal and cannot be hidden by recovery', async()=>{
  const prohibited:ToolCall={id:'forbidden-write',name:'write',arguments:JSON.stringify({path:'docs/guide.txt',content:'MUST NOT EXECUTE'})};
  const s=await fixture('hidden-policy',2,[wire(1,[bad,prohibited]),wire(2)]);try{
    const code=await s.run();noActions(s);assert.equal(s.server.requests.length,1);
    assert.equal(code,6,'A later policy violation must retain its policy denial, not be hidden by an earlier regex rejection');
  }finally{await s.close();}
});

test('a duplicate call ID after invalid regex remains terminal with zero effects and no followup', async()=>{
  const duplicate:ToolCall={...sibling,id:bad.id};
  const s=await fixture('hidden-duplicate',2,[wire(1,[bad,duplicate]),wire(2)]);try{
    assert.notEqual(await s.run(),0);noActions(s);assert.equal(s.server.requests.length,1);
    assert.equal(s.provider.budgetSnapshot().attempts,1);
  }finally{await s.close();}
});

test('feedback consumes rejected call identities without admitting tool effects', async()=>{
  const reused={...corrected,id:sibling.id};
  const s=await fixture('reuse-rejected-id',3,[wire(1,[bad,sibling]),wire(2,[reused]),wire(3)]);try{
    assert.equal(await s.run(),4);assert.equal(s.server.requests.length,2);noActions(s);
    assert.equal(s.events.filter(e=>e.type==='tool_batch_rejected').length,1);
    assert.equal(s.events.at(-1)!.error_class,'PROVIDER_FORMAT');exactRejectedHistory(s,[bad,sibling]);
  }finally{await s.close();}
});

test('successfully saved rejection history keeps identities consumed on resume', async()=>{
  const reused={...corrected,id:sibling.id};
  const s=await fixture('resume-rejected-id',4,[wire(1,[bad,sibling]),wire(2),wire(3,[reused]),wire(4)]);try{
    assert.equal(await s.run(),0);assert.equal(s.server.requests.length,2);noActions(s);
    assert.equal(await s.run(true),4);assert.equal(s.server.requests.length,3);
    assert.equal(s.events.filter(e=>e.type==='tool_call').length,0);
    assert.equal(s.provider.budgetSnapshot().requests,3);assert.equal(s.events.at(-1)!.error_class,'PROVIDER_FORMAT');
  }finally{await s.close();}
});

test('repeated rejected batches remain zero-effect and stop at the existing request cap', async()=>{
  const nextBad={...bad,id:'invalid-regex-2'},nextSibling={...sibling,id:'unexecuted-read-2'};
  const s=await fixture('repeat-rejected-cap',2,[wire(1,[bad,sibling]),wire(2,[nextBad,nextSibling]),wire(3)]);try{
    assert.equal(await s.run(),5);assert.equal(s.server.requests.length,2);noActions(s);
    assert.equal(s.events.filter(e=>e.type==='tool_batch_rejected').length,2);
    assert.equal(s.provider.budgetSnapshot().requests,2);assert.equal(s.provider.budgetSnapshot().attempts,2);
    assert.equal(s.events.at(-1)!.tool_calls,0);assert.equal(s.events.at(-1)!.error_class,'BUDGET_EXHAUSTED');
  }finally{await s.close();}
});

test('regex rejection cannot hide traversal, malformed JSON or secret-bearing siblings', async()=>{
  const cases:[string,ToolCall,number][]=[
    ['path',{...sibling,id:'hard-path',arguments:JSON.stringify({path:'../guide.txt'})},6],
    ['json',{...sibling,id:'hard-json',arguments:'{'},4],
    ['secret',{...sibling,id:'hard-secret',arguments:JSON.stringify({path:'public-isolated-regex-tls-fixture-key'})},6],
  ];
  for(const [label,hard,code] of cases){
    const s=await fixture('hidden-'+label,2,[wire(1,[bad,hard]),wire(2)]);try{
      assert.equal(await s.run(),code);assert.equal(s.server.requests.length,1);noActions(s);
      assert.equal(s.events.filter(e=>e.type==='tool_batch_rejected').length,0);
    }finally{await s.close();}
  }
});

test('rejected batches still obey the existing per-response available tool bound', async()=>{
  const s=await fixture('rejected-tool-bound',3,[wire(1,[bad,sibling]),wire(2)],{maxTools:1});try{
    assert.equal(await s.run(),5);assert.equal(s.server.requests.length,1);noActions(s);
    assert.equal(s.events.filter(e=>e.type==='tool_batch_rejected').length,0);
    assert.equal(s.events.at(-1)!.error_class,'BUDGET_EXHAUSTED');
  }finally{await s.close();}
});

test('a final-only response with invalid regex calls remains a hard stop before recovery', async()=>{
  const s=await fixture('final-regex-hard',1,[wire(1,[bad,sibling]),wire(2)],{stagedJson:true});try{
    assert.equal(await s.run(),4);assert.equal(s.server.requests.length,1);noActions(s);
    assert.equal(s.events.filter(e=>e.type==='tool_batch_rejected').length,0);
    const body=JSON.parse(s.server.requests[0]!.body);assert.equal(body.tools,undefined);assert.deepEqual(body.response_format,{type:'json_object'});
  }finally{await s.close();}
});

test('three-slot staged JSON keeps recovery in the tool phase and the last request tool-free', async()=>{
  const s=await fixture('staged-regex-three',3,[wire(1,[bad,sibling]),wire(2,[corrected]),wire(3,[],'{"ok":true}')],{stagedJson:true});try{
    assert.equal(await s.run(),0);assert.equal(s.server.requests.length,3);
    assert.deepEqual(s.checkpoints.map(x=>x.actions),[0,0,1]);
    const bodies=s.server.requests.map(r=>JSON.parse(r.body));
    assert.equal(bodies[0].response_format,undefined);assert.equal(bodies[1].response_format,undefined);
    assert.ok(bodies[1].tools.length>0);assert.equal(bodies[2].tools,undefined);assert.deepEqual(bodies[2].response_format,{type:'json_object'});
    assert.equal(s.provider.budgetSnapshot().requests,3);assert.equal(s.events.at(-1)!.tool_calls,1);exactRejectedHistory(s,[bad,sibling]);
  }finally{await s.close();}
});

const absentRead:ToolCall={id:'absent-read-1',name:'read',arguments:JSON.stringify({path:'docs/missing.txt'})};
const absentGrep:ToolCall={id:'absent-grep-1',name:'grep',arguments:JSON.stringify({pattern:'beta',path:'missing-dir'})};
const correctedRead:ToolCall={id:'corrected-read-2',name:'read',arguments:originalSiblingArguments};

test('an absent read and its valid sibling are rejected with PATH_ABSENT, then a new read and final complete', async()=>{
  const s=await fixture('absent-read-three',3,[wire(1,[absentRead,sibling]),wire(2,[correctedRead]),wire(3)]);try{
    assert.equal(await s.run(),0,'An absent path must return feedback to the model instead of ending the turn');
    assert.deepEqual(s.checkpoints.map(x=>x.actions),[0,0,1],'The valid sibling in the rejected batch never executes');
    assert.deepEqual(s.actions().map(a=>({id:a.call_id,state:a.state})),[{id:correctedRead.id,state:'completed'}]);
    exactRejectedHistory(s,[absentRead,sibling],{[absentRead.id]:'PATH_ABSENT'});
    const feedback=JSON.parse(s.server.requests[1]!.body).messages.filter((m:any)=>m.role==='tool').map((m:any)=>[m.tool_call_id,JSON.parse(m.content)]);
    assert.deepEqual(feedback,[[absentRead.id,{effect_status:'not_started',error_class:'TOOL_ERROR',reason:'PATH_ABSENT'}],
      [sibling.id,{effect_status:'not_started',error_class:'BATCH_REJECTED',reason:'BATCH_REJECTED'}]]);
    assert.equal(s.server.requests.length,3);assert.equal(s.provider.budgetSnapshot().requests,3);assert.equal(s.provider.budgetSnapshot().attempts,3);
    assert.equal(s.events.at(-1)!.tool_calls,1);assert.equal(s.events.at(-1)!.final_text,finalText);
  }finally{await s.close();}
});

test('an absent grep search path is rejected and a tool-free final completes inside two requests', async()=>{
  const s=await fixture('absent-grep-final',2,[wire(1,[absentGrep]),wire(2)]);try{
    assert.equal(await s.run(),0);noActions(s);assert.equal(s.server.requests.length,2);
    exactRejectedHistory(s,[absentGrep],{[absentGrep.id]:'PATH_ABSENT'});assert.equal(s.events.at(-1)!.final_text,finalText);
  }finally{await s.close();}
});

test('a read outside its schema is rejected with the failing field, then a corrected call and final complete', async()=>{
  // 2026-11-16: a replayed MiniMax turn failed whole on one grep outside the schema; such a call now recovers like a regex.
  const shape:ToolCall={...sibling,id:'shape',arguments:JSON.stringify({path:'docs/guide.txt',extra:true})};
  const s=await fixture('recover-schema',3,[wire(1,[shape,sibling]),wire(2,[corrected]),wire(3)]);try{
    assert.equal(await s.run(),0);assert.equal(s.server.requests.length,3);
    const rejected=s.events.filter(e=>e.type==='tool_batch_rejected');assert.equal(rejected.length,1);
    assert.deepEqual((rejected[0]!.calls as {call_id:string;reason:string;field?:string|null}[]).map(c=>[c.call_id,c.reason,c.field??null]),
      [['shape','ARGUMENT_SCHEMA','extra'],[sibling.id,'BATCH_REJECTED',null]]);
    assert.deepEqual(s.actions().map(a=>a.call_id),[corrected.id]);assert.equal(s.events.at(-1)!.final_text,finalText);
  }finally{await s.close();}
});

test('TT M18: on the read-only face an extra property name over 64 units comes back cut to 64, never inside a surrogate pair, and the turn goes on', async()=>{
  // A cut inside the pair left a lone high surrogate, which canonical JSON refuses: the turn ended instead of recovering.
  const long:ToolCall={...sibling,id:'long-name',arguments:JSON.stringify({path:'docs/guide.txt',['p'.repeat(70)]:true})};
  const pair:ToolCall={...sibling,id:'pair-name',arguments:JSON.stringify({path:'docs/guide.txt',['q'.repeat(63)+'\u{1F600}']:true})};
  const s=await fixture('recover-long-field',2,[wire(1,[long,pair]),wire(2)]);try{
    assert.equal(await s.run(),0);noActions(s);assert.equal(s.server.requests.length,2);
    const rejected=s.events.filter(e=>e.type==='tool_batch_rejected');assert.equal(rejected.length,1);
    assert.deepEqual((rejected[0]!.calls as {call_id:string;reason:string;field?:string|null}[]).map(c=>[c.call_id,c.reason,c.field??null]),
      [['long-name','ARGUMENT_SCHEMA','p'.repeat(64)],['pair-name','ARGUMENT_SCHEMA','q'.repeat(63)]]);
    const feedback=JSON.parse(s.server.requests[1]!.body).messages.filter((m:any)=>m.role==='tool').map((m:any)=>[m.tool_call_id,JSON.parse(m.content).field]);
    assert.deepEqual(feedback,[['long-name','p'.repeat(64)],['pair-name','q'.repeat(63)]]);
    assert.equal(s.events.at(-1)!.final_text,finalText);
  }finally{await s.close();}
});

test('an absent path never hides a policy or traversal error in the same batch', async()=>{
  const prohibited:ToolCall={id:'forbidden-write',name:'write',arguments:JSON.stringify({path:'docs/guide.txt',content:'MUST NOT EXECUTE'})};
  const traversal:ToolCall={...sibling,id:'hard-path',arguments:JSON.stringify({path:'../guide.txt'})};
  const cases:[string,ToolCall[],number][]=[['policy-after',[absentRead,prohibited],6],['path-after',[absentRead,traversal],6]];
  for(const [label,calls,code] of cases){
    const s=await fixture('absent-hidden-'+label,2,[wire(1,calls),wire(2)]);try{
      assert.equal(await s.run(),code,label);assert.equal(s.server.requests.length,1);noActions(s);
      assert.equal(s.events.filter(e=>e.type==='tool_batch_rejected').length,0);
    }finally{await s.close();}
  }
});

test('a hard format stop names its fixed reason in the terminal result', async()=>{
  const json:ToolCall={...sibling,id:'hard-json',arguments:'{'};
  const reused={...corrected,id:sibling.id};
  const cases:[string,string[],Record<string,unknown>,{stagedJson?:boolean;cap?:number}][]=[
    ['json',[wire(1,[json])],{format_reason:'INVALID_ARGUMENT_JSON',tool_name:'read'},{}],
    ['reused-rejected-id',[wire(1,[bad,sibling]),wire(2,[reused])],{format_reason:'TOOL_CALL_ID'},{cap:3}],
    ['final-tools',[wire(1,[sibling])],{format_reason:'FINAL_RESPONSE_TOOL_CALLS'},{stagedJson:true,cap:1}],
  ];
  for(const [label,responses,details,settings] of cases){
    const s=await fixture('reason-'+label,settings.cap??2,responses,settings.stagedJson!==undefined?{stagedJson:settings.stagedJson}:{});try{
      assert.equal(await s.run(),4,label);assert.equal(s.server.requests.length,responses.length,label);noActions(s);
      const terminal=s.events.at(-1)!;
      assert.equal(terminal.error_class,'PROVIDER_FORMAT',label);assert.deepEqual(terminal.error_details,details,label);
    }finally{await s.close();}
  }
});
