import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {BUILD_ID} from '@themis/quizs-base/build-identity';
import {makeStepFunProfile} from '@themis/quizs-providers/stepfun';
import {issueQualification} from '@themis/quizs-providers/qualification';
import {liveStatus} from '@themis/quizs-providers/live-status';
import {providerPermitScope} from '@themis/quizs-base/permit-scope';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {syntheticCertificateEvidence} from './helpers/qualification.ts';

const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const cli=(...argv:string[])=>spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:15000});
const HOUR=3600000;
const parent={...sampleLivePlan(),window_policy:'observe_qualification' as const};
const worker={...parent,plan_id:'host-worker',purpose:'qualified' as const,window_policy:'accept_unverified_window' as const};
const profileAt=(verifiedAt:string)=>makeStepFunProfile({accountPartition:parent.account_partition,verifiedAt,validUntil:'2100-01-01T00:00:00.000Z'});
const profile=profileAt('2026-10-25T00:00:00.000Z');
const issued=(at=Date.now()-HOUR)=>issueQualification(profile,parent,syntheticCertificateEvidence(),'public-host-status-certificate-fixture',at);
const ready=():Record<string,unknown>=>({'profile.json':profile,'plan.json':worker,'qualification.json':issued()});
function live(files:Record<string,unknown>){
  const directory=mkdtempSync(join(tmpdir(),'quizs-host-status-'));
  for(const [name,value] of Object.entries(files))writeFileSync(join(directory,name),typeof value==='string'?value:JSON.stringify(value));
  return {directory,close(){rmSync(directory,{recursive:true,force:true});}};
}

test('providers list prints the approved routes with what a host shows before any credential exists', ()=>{
  const result=cli('providers','list');
  assert.equal(result.status,0,result.stderr);
  const listed=JSON.parse(result.stdout);
  assert.deepEqual([listed.schema_version,listed.build_id],['quizs.providers.v1',BUILD_ID]);
  assert.deepEqual(listed.providers.map((route:Record<string,unknown>)=>[route.provider,route.id,route.model,route.thinking,route.credential_import]),[
    ['stepfun','stepfun-cn-step-plan','step-5',['low','medium','high'],'import-stepfun-env'],
    ['deepseek','deepseek-api','deepseek-flash',['low','high'],'import-deepseek-env'],
    ['minimax','minimax-m-plan','MiniMax-M3.1-Flash',['high','max'],'import-minimax-env'],
    ['glm','glm-coding-plan','glm-5.4',['high'],'import-glm-env']]);
  const deepseek=listed.providers[1];
  assert.deepEqual([deepseek.endpoint,deepseek.protocol,deepseek.policy_status,deepseek.output_limit_tokens,deepseek.context_limit_tokens,deepseek.billing,deepseek.concurrency_limit],
    ['https://api.deepseek.com/chat/completions','deepseek.chat.v1','official_api',393216,null,'deepseek_prepaid_balance',1]);
  const minimax=listed.providers[2];
  assert.deepEqual([minimax.endpoint,minimax.protocol,minimax.policy_status,minimax.output_limit_tokens,minimax.context_limit_tokens,minimax.billing,minimax.concurrency_limit],
    ['https://api.minimax.cn/v1/chat/completions','minimax.chat.v1','official_api',524288,1000000,'minimax_m_plan',1]);
  const glm=listed.providers[3];
  assert.deepEqual([glm.endpoint,glm.protocol,glm.policy_status,glm.output_limit_tokens,glm.context_limit_tokens,glm.billing,glm.concurrency_limit],
    ['https://open.bigmodel.cn/api/coding/paas/v4/chat/completions','glm.chat.v1','official_api',131072,null,'glm_coding_plan',1]);
  // What belongs to one credential is not a registry fact.
  for(const route of listed.providers)for(const key of ['verified_at','valid_until','account_partition'])assert.equal(Object.hasOwn(route,key),false,key);
  assert.equal(cli('providers','list','--model','deepseek-flash').status,2);
});

test('live status reports a usable set of live files and the limits a turn would run under', ()=>{
  const fixture=live(ready());
  try{
    const result=cli('live','status','--live-dir',fixture.directory);
    assert.equal(result.status,0,result.stderr);
    const status=JSON.parse(result.stdout);
    assert.deepEqual([status.schema_version,status.state,status.problem,status.missing,status.live_dir,status.build_id],
      ['quizs.live-status.v1','ready',null,[],realpathSync(fixture.directory),BUILD_ID]);
    assert.deepEqual(status.profile,{id:'stepfun-cn-step-plan',revision:profile.revision,model:'step-5',thinking:['low','medium','high'],
      valid_until:'2100-01-01T00:00:00.000Z'});
    assert.deepEqual(status.plan,{plan_id:'host-worker',purpose:'qualified',credential_ref:'quizs:provider:stepfun-test',expires_at_ms:worker.expires_at_ms,
      max_requests:4,max_tool_calls:8,max_input_bytes:65536,max_output_tokens:1024,turn_timeout_ms:10000,queue_timeout_ms:1000,final_response_policy:null});
    assert.deepEqual([status.certificate.implementation_digest,status.certificate.expires_at_ms-status.certificate.issued_at_ms,status.certificate.capabilities],
      [BUILD_ID,24*HOUR,{strict_window:false,confirmed_thinking:false,cache_observed:false,max_output_tokens:1024,max_input_bytes:65536}]);
    assert.ok(status.now_ms>=status.certificate.issued_at_ms&&status.now_ms<status.certificate.expires_at_ms);
    // Without the provider state directory the output keeps its shape.
    assert.equal(Object.hasOwn(status,'permits'),false);
  }finally{fixture.close();}
});

test('live status tells an expired certificate, another build, a changed binding and a broken file apart', ()=>{
  const cases:[string,Record<string,unknown>,string,string,boolean][]=[
    ['certificate past its day',{'qualification.json':issued(Date.now()-25*HOUR)},'expired','QUALIFICATION_EXPIRED',true],
    ['certificate issued for another build',{'qualification.json':{...issued(),implementation_digest:'f'.repeat(64)}},'build_mismatch','QUALIFICATION_BUILD',true],
    ['another build wins over an expired certificate',{'qualification.json':{...issued(Date.now()-25*HOUR),implementation_digest:'f'.repeat(64)}},'build_mismatch','QUALIFICATION_BUILD',true],
    ['profile re-verified after the certificate',{'profile.json':profileAt('2026-10-26T00:00:00.000Z')},'invalid','QUALIFICATION_BINDING',true],
    ['plan bound to another credential',{'plan.json':{...worker,credential_ref:'quizs:provider:other'}},'invalid','QUALIFICATION_BINDING',true],
    ['plan past its expiry',{'plan.json':{...worker,expires_at_ms:Date.now()-HOUR}},'expired','LIVE_PLAN_EXPIRED',true],
    ['plan outside its schema',{'plan.json':{...worker,max_requests:0}},'invalid','LIVE_PLAN',false],
    ['plan for another route',{'plan.json':{...worker,endpoint:'https://api.deepseek.com/chat/completions'}},'invalid','ROUTE_BINDING',false],
    ['certificate outside its schema',{'qualification.json':{expires_at_ms:Date.now()+HOUR,implementation_digest:BUILD_ID}},'invalid','QUALIFICATION_SCHEMA',true],
  ];
  for(const [name,changed,state,problem,summarized] of cases){
    const fixture=live({...ready(),...changed});
    try{
      const status=liveStatus(fixture.directory);
      assert.deepEqual([status.state,status.problem,status.missing,status.plan!==null,status.profile!==null],[state,problem,[],summarized,summarized],name);
      assert.equal(status.certificate!==null,summarized&&problem!=='QUALIFICATION_SCHEMA',name);
    }finally{fixture.close();}
  }
});

test('live status names the files that are absent or not JSON and refuses a directory that does not exist', ()=>{
  const fixture=live({'profile.json':profile,'plan.json':'{not json'});
  try{
    const status=liveStatus(fixture.directory);
    assert.deepEqual([status.state,status.problem,status.missing,status.profile,status.plan,status.certificate],
      ['missing',null,['plan.json','qualification.json'],null,null,null]);
    assert.equal(cli('live','status','--live-dir',join(fixture.directory,'absent')).status,2);
    assert.equal(cli('live','status').status,2);
    assert.equal(cli('live','status','--live-dir',fixture.directory,'--model','step-5').status,2);
  }finally{fixture.close();}
});

function permitState(){
  const directory=mkdtempSync(join(tmpdir(),'quizs-host-permits-'));
  return {directory,close(){rmSync(directory,{recursive:true,force:true});}};
}
// A worker that sent its request and closed without an outcome leaves an unknown_remote permit; done in a child process that
// then exits, the permit belongs to a worker that is gone.
function occupyFromGoneWorker(directory:string,attemptId:string){
  const code=`import {ProviderPermitStore} from ${JSON.stringify(import.meta.resolve('@themis/quizs-base/permits'))};
    const store=new ProviderPermitStore(${JSON.stringify(directory)});
    const permit=await store.acquire({scope:${JSON.stringify(providerPermitScope(profile))},capacity:${profile.concurrency_limit},
      attemptId:${JSON.stringify(attemptId)},signal:new AbortController().signal});
    permit.dispatch();store.close();`;
  const child=spawnSync(process.execPath,['--input-type=module','--eval',code],{encoding:'utf8',timeout:15000,windowsHide:true});
  assert.equal(child.status,0,child.stderr);
}

test('live status with the provider state directory reports the capacity of the route, what holds it and what gone workers hold', ()=>{
  const fixture=live(ready()),state=permitState();
  try{
    occupyFromGoneWorker(state.directory,'gone-attempt');
    const result=cli('live','status','--live-dir',fixture.directory,'--provider-state-dir',state.directory);
    assert.equal(result.status,0,result.stderr);
    const status=JSON.parse(result.stdout);
    assert.equal(status.state,'ready');
    assert.deepEqual(status.permits,{scope:providerPermitScope(profile),capacity:1,registered:true,
      counts:{queued:0,held:0,dispatched:0,unknown_remote:1},occupied:1,orphaned:1});
    // Reporting does not reconcile: the permit is still there for permits release.
    const operator=new ProviderPermitStore(state.directory);
    try{assert.deepEqual(operator.listOpen().map(p=>[p.attempt_id,p.state,p.owner_alive]),[['gone-attempt','unknown_remote',false]]);}
    finally{operator.close();}
  }finally{fixture.close();state.close();}
});

test('live status counts a live worker as occupying but not gone, and an unregistered scope as free at the frozen capacity', async()=>{
  const fixture=live(ready()),state=permitState();
  const store=new ProviderPermitStore(state.directory);
  try{
    const free=liveStatus(fixture.directory,state.directory);
    assert.deepEqual('permits' in free&&free.permits,{scope:providerPermitScope(profile),capacity:1,registered:false,
      counts:{queued:0,held:0,dispatched:0,unknown_remote:0},occupied:0,orphaned:0});
    const permit=await store.acquire({scope:providerPermitScope(profile),capacity:1,attemptId:'live-attempt',signal:new AbortController().signal});
    permit.dispatch();
    const taken=JSON.parse(cli('live','status','--live-dir',fixture.directory,'--provider-state-dir',state.directory).stdout);
    assert.deepEqual([taken.permits.registered,taken.permits.counts,taken.permits.occupied,taken.permits.orphaned],
      [true,{queued:0,held:0,dispatched:1,unknown_remote:0},1,0]);
    permit.finish('complete');permit.close();
  }finally{store.close();fixture.close();state.close();}
});

test('live status gives null permits when the live files cannot name a route and refuses a directory without a permit store', ()=>{
  const fixture=live({'profile.json':profile}),state=permitState();
  try{
    new ProviderPermitStore(state.directory).close();
    const status=liveStatus(fixture.directory,state.directory);
    assert.deepEqual([status.state,'permits' in status&&status.permits],['missing',null]);
    const empty=permitState();
    try{
      const refused=cli('live','status','--live-dir',fixture.directory,'--provider-state-dir',empty.directory);
      assert.equal(refused.status,2);
      assert.deepEqual([JSON.parse(refused.stdout).error_class,JSON.parse(refused.stdout).exit_code],['USAGE',2]);
      assert.deepEqual(readdirSync(empty.directory),[],'refusing must not create a store');
    }finally{empty.close();}
  }finally{fixture.close();state.close();}
});
