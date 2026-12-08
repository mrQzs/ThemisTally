import { test } from 'bun:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SseResponseDecoder } from '@themis/quizs-providers/sse-response';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { canonicalJson, digest } from '@themis/quizs-base/encoding';
import { LocalPermissions } from '@themis/quizs-core/permissions';
import { runTurn } from '@themis/quizs-core/turn';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { fixtureSnapshot, fixtureResult } from './helpers/fixture-state.ts';
import type { Message } from '@themis/quizs-contracts';

const scalar=fc.oneof(fc.integer({min:0,max:0xd7ff}),fc.integer({min:0xe000,max:0x10ffff}));
const unicode=fc.array(scalar,{maxLength:30}).map(points=>String.fromCodePoint(...points));

test('generated SSE partitions preserve Unicode and tool arguments and reject incomplete tails', ()=>{
  fc.assert(fc.property(fc.array(unicode,{minLength:1,maxLength:6}),fc.array(fc.integer({min:1,max:31}),{minLength:1,maxLength:15}),
    fc.constantFrom('\n','\r\n','\r'),fc.nat(10000),(texts,widths,newline,split)=>{
      const event=(name:string,data:unknown)=>`event: ${name}${newline}data: ${JSON.stringify(data)}${newline}${newline}`;
      const args=JSON.stringify({path:'file',content:texts.join('')}),points=Array.from(args),at=split%(points.length+1);
      const prefix='\ufeff'+event('start',{model:'loopback-v1'})+texts.map(text=>event('text_delta',{text})).join('')+
        event('tool_call_delta',{index:0,id:'call',name:'write',arguments:points.slice(0,at).join('')})+
        event('tool_call_delta',{index:0,arguments:points.slice(at).join('')});
      const wire=prefix+event('end',{finish_reason:'tool_calls'}),bytes=Buffer.from(wire);
      const decode=(body:Buffer)=>{
        const decoder=new SseResponseDecoder(bytes.length+4096);
        for(let offset=0,index=0;offset<body.length;index++){
          const end=Math.min(body.length,offset+widths[index%widths.length]!);decoder.feed(body.subarray(offset,end));offset=end;
        }
        return decoder.finish();
      };
      const response=decode(bytes);
      assert.equal(response.text,texts.join(''));assert.equal(response.complete,true);
      assert.deepEqual(response.tool_calls,[{id:'call',name:'write',arguments:args}]);
      assert.throws(()=>decode(Buffer.from(prefix)),/incomplete|invalid/i);
      assert.throws(()=>decode(Buffer.from(wire+event('text_delta',{text:'late'}))),/incomplete|invalid/i);
    }),{seed:20261025,numRuns:200});
});

test('generated persisted tail appends preserve every earlier canonical message after reopen', ()=>{
  fc.assert(fc.property(fc.array(unicode,{minLength:1,maxLength:4}),fc.array(unicode,{minLength:1,maxLength:4}),(oldTexts,newTexts)=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-prefix-property-'));
    let store=new SessionStore(directory);
    try{
      const original=oldTexts.map(content=>({role:'user' as const,content})),snapshot={...fixtureSnapshot(),messages:original};
      store.createSession('s',snapshot);
      const stable=digest('stable-prefix',snapshot.stable),expected:Message[]=[...original];
      for(const [index,content] of newTexts.entries()){
        const before=store.session('s').snapshot,oldCanonical=before.messages.map(canonicalJson);
        store.claimTurn('s',`turn-${index}`,index);
        expected.push({role:'assistant',content});
        store.finishTurn('s',`turn-${index}`,index,{...before,messages:[...expected]},fixtureResult({final_text:content}));
        const actual=store.session('s');
        assert.deepEqual(actual.snapshot.messages.map(canonicalJson),expected.map(canonicalJson));
        assert.deepEqual(actual.snapshot.messages.slice(0,oldCanonical.length).map(canonicalJson),oldCanonical);
        assert.equal(digest('stable-prefix',actual.snapshot.stable),stable);assert.equal(actual.revision,index+1);
      }
      store.close();store=new SessionStore(directory);
      assert.deepEqual(store.session('s').snapshot.messages,expected);
      assert.equal(store.events('s').filter(event=>event.type==='result').length,newTexts.length);
    }finally{store.close();rmSync(directory,{recursive:true,force:true});}
  }),{seed:20261025,numRuns:40});
});

test('generated tool subsets enforce the intersection of explicit tools and local authority', async()=>{
  const names=['read','ls','write'] as const;
  await fc.assert(fc.asyncProperty(fc.integer({min:0,max:7}),fc.integer({min:0,max:7}),fc.constantFrom(...names),unicode,
    async(grantMask,requestMask,name,content)=>{
      const directory=mkdtempSync(join(tmpdir(),'quizs-tools-property-')),store=new SessionStore(directory),permits=new ProviderPermitStore(join(directory,'permits'));
      const granted=names.filter((_,i)=>(grantMask&(1<<i))!==0),requested=names.filter((_,i)=>(requestMask&(1<<i))!==0);
      const call={id:'call',name,arguments:JSON.stringify(name==='write'?{path:'file',content}:name==='ls'?{path:'.'}:{path:'file'})};
      const provider=new FakeProvider({schema_version:'quizs.fake.v1',responses:[{model:'fake-v1',tool_calls:[call]},{model:'fake-v1',text:'done'}]});
      let dispatched=0;const complete=provider.complete.bind(provider);
      provider.complete=async(...args)=>{dispatched++;return complete(...args);};
      const permissions=new LocalPermissions({taskId:'task',roleId:'role',tools:granted});
      try{
        const run=()=>runTurn({store,permits,provider,permissions,sessionId:'s',system:'role',prompt:'task',tools:requested,initialFiles:{file:'original'},
          model:'fake-v1',thinking:'off',cwd:directory,readonlyRoot:join(directory,'base'),deadline:Date.now()+10000,testMode:true});
        if(requested.some(tool=>!granted.includes(tool))){
          await assert.rejects(run,(error:{errorClass?:string})=>error.errorClass==='POLICY_AUTHORITY');
          assert.equal(dispatched,0);assert.throws(()=>store.session('s'),(error:{errorClass?:string})=>error.errorClass==='SESSION_MISSING');return;
        }
        const exit=await run();
        const allowed=requested.includes(name),events=store.events('s'),result=events.at(-1)!;
        assert.equal(exit,allowed?0:6);assert.equal(events.filter(event=>event.type==='result').length,1);
        assert.equal(store.actions(result.turn_id).length,allowed?1:0);assert.equal(store.session('s').revision,allowed?1:0);
        assert.equal(store.session('s').snapshot.files.file,allowed&&name==='write'?content:'original');
      }finally{permits.close();store.close();rmSync(directory,{recursive:true,force:true});}
    }),{seed:20261025,numRuns:60});
});
