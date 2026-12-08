import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { runTurn } from '@themis/quizs-core/turn';
import { FakeProvider, FAKE_PROFILE } from '@themis/quizs-providers/fake';
import { preparePrototypeRequest, freezeJson } from '@themis/quizs-providers/prepared';
import { digest } from '@themis/quizs-base/encoding';
import type { ProviderAdapter, ProviderInput } from '@themis/quizs-contracts/provider';
import type { QuizsEvent } from '@themis/quizs-contracts';

test('core accepts an injected adapter and its model/think profile instead of constructing FakeProvider', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-provider-'));
  const store=new SessionStore(directory);const permits=new ProviderPermitStore(join(directory,'providers'));const events:QuizsEvent[]=[];
  const adapter:ProviderAdapter={
    profile:{...FAKE_PROFILE,id:'custom-test',model:'adapter-model',thinking:['off']},
    provenance:{source:'injected-adapter'},
    prepare:(input:ProviderInput)=>preparePrototypeRequest(input,adapter.profile),
    complete:async()=>({model:'adapter-model',text:'adapter output',tool_calls:[],usage:[],complete:true}),
  };
  try{
    const code=await runTurn({store,permits,sessionId:'adapter',prompt:'task',system:'role',cwd:join(directory,'stage'),readonlyRoot:join(directory,'base'),
      provider:adapter,initialFiles:{},tools:[],model:'adapter-model',thinking:'max',onUnsupported:'cap',testMode:true,deadline:Date.now()+10000,
      onEvent:async(e:QuizsEvent)=>{events.push(e);}} as any);
    assert.equal(code,0);assert.equal(events[0]!.provider,'custom-test');
    assert.equal((events[0]!.thinking as any).mapped,'off');
    assert.equal(events.at(-1)!.final_text,'adapter output');
    assert.equal(store.session('adapter').snapshot.stable.provider,'custom-test');
  }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
});

test('FakeProvider prepares immutable exact bytes and returns normalized responses', async()=>{
  const provider=new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',chunks:['hello','\r\n世界  '],delay_ms:0}]});
  assert.equal(typeof (provider as any).prepare,'function');
  const input={model:'fake-v1',system:'role',tools:[],messages:[{role:'user',content:'question'}],thinking:'off',output_limit_bytes:1000,stable_prefix_digest:'prefix'};
  const prepared=(provider as any).prepare(input);
  input.messages[0]!.content='mutated';
  assert.equal(prepared.count.value,Buffer.byteLength(prepared.body));
  assert.equal(prepared.body_digest,createHash('sha256').update(prepared.body).digest('hex'));
  assert.ok(!prepared.body.includes('mutated'));assert.ok(Object.isFrozen(prepared));assert.ok(Object.isFrozen(prepared.count));
  const response=await provider.complete(prepared,new AbortController().signal);
  assert.equal(response.text,'hello\r\n世界  ');assert.deepEqual(response.tool_calls,[]);
  assert.equal(response.complete,true);assert.ok(!Object.hasOwn(response,'delay_ms'));assert.ok(!Object.hasOwn(response,'chunks'));
});

test('core admits adapter-native request bodies without assuming synthetic protocol fields', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-provider-native-'));const store=new SessionStore(directory);const permits=new ProviderPermitStore(join(directory,'providers'));
  const adapter:ProviderAdapter={profile:{...FAKE_PROFILE,id:'native-test',model:'native-model',protocol:'native-test.v1'},provenance:{source:'native-test'},
    prepare:input=>{
      const native={native_model:input.model,prompt_history:input.messages,role:input.system};
      const body=JSON.stringify(native),hash=createHash('sha256').update(body).digest('hex');
      return freezeJson({body,body_digest:hash,ir_digest:digest('native-ir',input),native_digest:digest('native',native),profile_digest:digest('profile',adapter.profile),
        stable_prefix_digest:input.stable_prefix_digest,count:{kind:'exact',unit:'fixture_utf8_bytes',value:Buffer.byteLength(body),input_digest:hash},
        response_byte_limit:input.output_limit_bytes,enforced_output_limit:null,wire_observability:'simulated'});
    },
    complete:async prepared=>{
      assert.equal(JSON.parse(prepared.body).native_model,'native-model');
      assert.ok(!Object.hasOwn(JSON.parse(prepared.body),'max_response_bytes'));
      return {model:'native-model',text:'native response',tool_calls:[],usage:[],complete:true};
    },
  };
  try{
    assert.equal(await runTurn({store,permits,sessionId:'native',provider:adapter,prompt:'task',system:'role',tools:[],
      cwd:join(directory,'stage'),readonlyRoot:join(directory,'base'),model:'native-model',thinking:'off',testMode:true,deadline:Date.now()+10000}),0);
  }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
});
