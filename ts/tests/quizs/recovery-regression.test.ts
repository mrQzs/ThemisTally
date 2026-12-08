import { test, afterAll } from 'bun:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SessionStore} from '@themis/quizs-base/store';
import {ProviderPermitStore} from '@themis/quizs-base/permits';
import {FakeProvider} from '@themis/quizs-providers/fake';
import {runTurn} from '@themis/quizs-core/turn';
import {createNativeWorktreeFs} from '@themis/quizs-tools/native-worktree-fs';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import type {FakeFixture,QuizsEvent} from '@themis/quizs-contracts';
import {nativeDirectory} from './helpers/native-directory.ts';
import {removeTree} from './helpers/remove-tree.ts';
import {fixtureSnapshot} from './helpers/fixture-state.ts';

const observations:unknown[]=[];
const call=(id:string,name:string,args:unknown)=>({id,name,arguments:JSON.stringify(args)});
const seed='a\n';
const fresh=createHash('sha256').update(seed).digest('hex');
afterAll(()=>{if(process.env.QUIZS_REVIEW_EVIDENCE)writeFileSync(join(process.env.QUIZS_REVIEW_EVIDENCE,'recovery-observations.json'),JSON.stringify(observations,null,2)+'\n');});

// The first two cases are the independent review's counterexamples, with ledger/event/terminal checks added.
for(const scenario of ['failed-id','not-started-id','format-rejected-id','format-batch-id','completed-id'] as const){
  test('business recovery must reject reuse of '+scenario+' before another write',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'quizs-review-recovery-'));
    const worktree=join(dir,'worktree');mkdirSync(worktree);writeFileSync(join(worktree,'a.txt'),seed);
    const store=new SessionStore(join(dir,'session')),permits=new ProviderPermitStore(join(dir,'permits'));
    const events:QuizsEvent[]=[];
    const initial=scenario==='failed-id'?
      [call('reused','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:'0'.repeat(64)})]:
      scenario==='not-started-id'?[call('missing','read',{path:'absent.txt'}),call('reused','write',{path:'a.txt',content:'b\n'})]:
      scenario==='format-rejected-id'?[call('reused','write',{path:'a.txt'})]:
      scenario==='format-batch-id'?[call('invalid','write',{path:'a.txt'}),call('reused','write',{path:'a.txt',content:'b\n'})]:
      [call('reused','write',{path:'a.txt',content:'b\n'})];
    const retry=scenario==='failed-id'?
      call('reused','edit',{path:'a.txt',old_text:'a',new_text:'b',expected_sha256:fresh}):
      call('reused','write',{path:'a.txt',content:'c\n'});
    const fixture:FakeFixture={schema_version:'quizs.fake.v1',responses:[
      {model:'fake-v1',text:'',tool_calls:initial},{model:'fake-v1',text:'',tool_calls:[retry]},{model:'fake-v1',text:'done'}]};
    try{
      const code=await runTurn({store,permits,sessionId:'review',prompt:'synthetic local review',system:'review',cwd:worktree,
        readonlyRoot:dir,provider:new FakeProvider(fixture),tools:['read','edit','write'],model:'fake-v1',thinking:'high',
        deadline:Date.now()+20000,testMode:true,budgets:{tool_preview_bytes:16384},
        worktree:{profile:{python:'C:\\Python\\python.exe',git:'C:\\Program Files\\Git\\cmd\\git.exe',gitConfig:{}},
          limits:{raw_bytes:262144,summary_bytes:4096,envelope_bytes:8192},formatRecoveryLimit:2,
          runner:createNativeCommandRunner(join(nativeDirectory,'worktree-runner.exe'),{activeProcessLimit:16,memoryLimitBytes:268435456,basis:'independent-review'}),
          fs:createNativeWorktreeFs(join(nativeDirectory,'worktree-fs.exe'))},
        onEvent:async event=>{events.push(event);}});
      const actual=readFileSync(join(worktree,'a.txt'),'utf8');
      const actions=store.actions(events[0]!.turn_id);
      const expected=scenario==='completed-id'?'b\n':seed;
      observations.push({scenario,code,expected_file:expected,actual_file:actual,actions,
        events:events.filter(e=>['tool_call','tool_error','tool_result','tool_batch_rejected','result'].includes(e.type)).map(e=>({
          type:e.type,call_id:e.call_id,effect_status:e.effect_status,error_class:e.error_class,reason:e.reason,
          exit_code:e.exit_code,preview:e.preview}))});
      assert.equal(actual,expected,'a repeated call id must be refused before it can publish');
      assert.equal(code,4,'reused call identity must terminate as PROVIDER_FORMAT');
      assert.equal(events.filter(e=>e.type==='tool_call'&&e.call_id==='reused').length,
        scenario==='failed-id'||scenario==='completed-id'?1:0,'duplicate identity must fail at admission, not after another tool_call/intent');
      assert.equal(events.filter(e=>e.type==='tool_result'&&e.call_id==='reused').length,scenario==='completed-id'?1:0);
      const state=actions.find(a=>a.call_id==='reused')?.state;
      assert.equal(state,scenario==='failed-id'?'failed':scenario==='not-started-id'?'not_started':scenario==='completed-id'?'completed':undefined);
      const terminal=events.filter(e=>e.type==='result');
      assert.equal(terminal.length,1);
      assert.equal(terminal[0]!.error_class,'PROVIDER_FORMAT');
      assert.equal(terminal[0]!.exit_code,4);
      assert.equal(store.session('review').active_turn,null);
      assert.deepEqual(store.integrity(),{integrity:'ok',foreign_keys:0});
    }finally{permits.close();store.close();removeTree(dir);}
  });
}

test('store refuses a new intent or replacement result on every terminal call identity', ()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-action-identity-')),store=new SessionStore(dir);
  try{
    store.createSession('s',fixtureSnapshot());
    store.claimTurn('s','t',0);
    for(const state of ['failed','not_started','completed','UNKNOWN']){
      store.recordAction('t',state,state,{original:state});
      const before=store.actions('t');
      assert.throws(()=>store.recordAction('t',state,'intent',null),{errorClass:'PROVIDER_FORMAT'},state);
      assert.throws(()=>store.recordAction('t',state,'completed',{replacement:true}),{errorClass:'PROVIDER_FORMAT'},state);
      assert.deepEqual(store.actions('t'),before,'terminal ledger facts must not be overwritten');
    }
    store.recordAction('t','pending','intent',null);
    assert.throws(()=>store.recordAction('t','pending','intent',null),{errorClass:'PROVIDER_FORMAT'});
    store.recordAction('t','pending','completed',{original:true});
    assert.equal(store.actions('t').find(a=>a.call_id==='pending')!.state,'completed');
  }finally{store.close();removeTree(dir);}
});
