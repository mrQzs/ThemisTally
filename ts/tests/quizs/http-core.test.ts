import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate } from 'node:timers/promises';
import type { ServerResponse } from 'node:http';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { runTurn } from '@themis/quizs-core/turn';
import type { TurnOptions } from '@themis/quizs-core/turn';
import type { QuizsEvent } from '@themis/quizs-contracts';
import { LoopbackSseProvider } from '@themis/quizs-providers/loopback-sse';
import { serve, gate, event, start, end, sseHeaders } from './helpers/http-server.ts';

const call=(index:number,id:string,name='write',args='{"path":"a","content":"changed"}')=>event('tool_call_delta',{index,id,name,arguments:args});
async function scenario(handler:(res:ServerResponse,index:number)=>void|Promise<void>){
  const server=await serve((_,res,index)=>handler(res,index));
  const directory=mkdtempSync(join(tmpdir(),'quizs-http-state-'));
  const store=new SessionStore(directory),events:QuizsEvent[]=[];
  const permits=new ProviderPermitStore(join(directory,'providers'));
  const options:TurnOptions={store,permits,sessionId:'http',provider:new LoopbackSseProvider({endpoint:server.endpoint,testMode:true}),initialFiles:{a:'original'},
    prompt:'task',system:'role',tools:['read','write'],cwd:join(directory,'stage'),readonlyRoot:join(directory,'base'),
    model:'loopback-v1',thinking:'off',deadline:Date.now()+10000,testMode:true,onEvent:async e=>{events.push(e);}};
  return {server,store,events,options,async close(){await server.close();permits.close();store.close();rmSync(directory,{recursive:true,force:true});}};
}
function zeroEffects(s:Awaited<ReturnType<typeof scenario>>){
  assert.equal(s.events.filter(e=>e.type==='result').length,1);
  assert.equal(s.events.at(-1)!.final_text,'');
  assert.equal(s.store.actions(s.events[0]!.turn_id).length,0);
  assert.equal(s.events.filter(e=>e.type==='tool_call'||e.type==='tool_result'||e.type==='message_delta').length,0);
  assert.equal(s.store.session('http').snapshot.files.a,'original');
  assert.equal(s.store.session('http').revision,0);
  assert.equal(s.server.requests.length,1);
}
test('HTTP 504 does not release capacity while upstream work may continue', async()=>{
  const remoteDone=gate();let active=0,maxActive=0;
  const s=await scenario(async(res,index)=>{
    active++;maxActive=Math.max(maxActive,active);
    if(index===1){res.writeHead(504);res.flushHeaders();await remoteDone.promise;if(!res.destroyed)res.end();}
    else{sseHeaders(res);res.end(start()+event('text_delta',{text:'second'})+end());}
    active--;
  });
  const second=new SessionStore(join(s.store.directory,'second'));const controller=new AbortController();
  try{
    assert.equal(await runTurn(s.options),4);assert.equal(active,1);
    const code=await runTurn({...s.options,store:second,sessionId:'second',signal:controller.signal,
      onEvent:async e=>{if(e.type==='queued')controller.abort();}});
    assert.equal(maxActive,1,'Gateway failure must not admit a concurrent remote attempt');
    assert.equal(code,5);assert.equal(s.server.requests.length,1);
    assert.equal(s.store.attempts(s.events[0]!.turn_id)[0]!.state,'UNKNOWN');assert.equal(s.store.session('http').state,'BLOCKED');
  }finally{remoteDone.resolve();second.close();await s.close();}
});

for(const mode of ['split_sse_text','tool_arguments','http_error'] as const)test(`managed secret on real HTTP: ${mode} publishes no secret or effects`, async()=>{
  const secret='q0-http-secret-'+mode;
  const s=await scenario(res=>{
    if(mode==='http_error'){res.writeHead(401,{'Content-Type':'text/plain'});res.end(secret);return;}
    sseHeaders(res);
    if(mode==='split_sse_text')res.end(start()+event('text_delta',{text:secret.slice(0,10)})+event('text_delta',{text:secret.slice(10)})+end());
    else res.end(start()+call(0,'safe')+call(1,'leak','write',JSON.stringify({path:'b',content:secret}))+end('tool_calls'));
  });
  s.store.secrets.register(secret);
  try{
    assert.equal(await runTurn(s.options),mode==='http_error'?4:6);zeroEffects(s);
    assert.ok(!JSON.stringify(s.events).includes(secret));
    for(const file of readdirSync(join(s.store.directory,'objects')))assert.equal(readFileSync(join(s.store.directory,'objects',file)).includes(Buffer.from(secret)),false);
    assert.ok(!s.server.requests[0]!.body.includes(secret));assert.equal(s.server.requests[0]!.headers.authorization,undefined);
  }finally{await s.close();}
});

for(const [label,wire,errorClass,exit] of [
  ['wrong model',event('start',{model:'wrong'})+call(0,'x')+end('tool_calls'),'MODEL_MISMATCH',4],
  ['unreported model',event('start',{model:null})+call(0,'x')+end('tool_calls'),'MODEL_UNVERIFIED',4],
  ['unclosed tool JSON',start()+call(0,'valid')+call(1,'bad','read','{"path":')+end('tool_calls'),'PROVIDER_FORMAT',4],
  ['unauthorized second tool',start()+call(0,'valid')+call(1,'bad','shell','{}')+end('tool_calls'),'POLICY',6],
  ['duplicate call id',start()+call(0,'same')+call(1,'same')+end('tool_calls'),'PROVIDER_FORMAT',4],
  ['escaping second path',start()+call(0,'valid')+call(1,'bad','write','{"path":"../escape","content":"x"}')+end('tool_calls'),'POLICY',6],
  ['invalid second schema',start()+call(0,'valid')+call(1,'bad','read','{"path":7}')+end('tool_calls'),'PROVIDER_FORMAT',4],
] as const)test(`HTTP full-batch preflight: ${label} leaves zero effects`, async()=>{
  const s=await scenario(res=>{sseHeaders(res);res.end(wire);});
  try{
    assert.equal(await runTurn(s.options),exit);zeroEffects(s);
    assert.equal(s.events.at(-1)!.error_class,errorClass);
    assert.equal(s.store.attempts(s.events[0]!.turn_id)[0]!.state,'complete');
    assert.equal(s.store.session('http').state,'READY');
  }finally{await s.close();}
});

for(const kind of ['reset','eof','no-eof'] as const)test(`HTTP ${kind} never releases a tool before a complete response`, async()=>{
  const s=await scenario(async res=>{
    sseHeaders(res);res.write(start()+call(0,'x'));
    if(kind==='reset'){await setImmediate();res.destroy();}
    else if(kind==='eof')res.end();
    else res.write(end('tool_calls')); // end event alone must not release the fence.
  });
  try{
    if(kind==='no-eof'){s.options.deadline=Date.now()+250;s.options.budgets={heartbeat_ms:30};}
    assert.equal(await runTurn(s.options),kind==='no-eof'?5:4);zeroEffects(s);
    assert.equal(s.store.attempts(s.events[0]!.turn_id)[0]!.state,'UNKNOWN');
    assert.equal(s.store.session('http').state,'BLOCKED');
    assert.equal(s.store.recover('http').state,'BLOCKED');
    await assert.rejects(()=>runTurn({...s.options,resume:true,deadline:Date.now()+10000}),/blocked/i);
    assert.equal(s.server.requests.length,1);
    if(kind==='no-eof')assert.equal(s.events.at(-1)!.cancel_source,'deadline');
  }finally{await s.close();}
});

test('caller cancellation preserves its source and closes the active HTTP response', async()=>{
  const closed=gate();const s=await scenario(res=>{res.once('close',()=>closed.resolve());sseHeaders(res);res.write(start()+call(0,'x'));});
  try{
    const controller=new AbortController();const pending=runTurn({...s.options,signal:controller.signal});
    await s.server.firstRequest;controller.abort();assert.equal(await pending,5);await closed.promise;zeroEffects(s);
    assert.equal(s.events.at(-1)!.cancel_source,'signal');
    assert.equal(s.store.session('http').state,'BLOCKED');
  }finally{await s.close();}
});

test('an HTTP 429 commits one failure with unknown remote outcome, unknown usage and no retry', async()=>{
  const s=await scenario(res=>{res.writeHead(429,{'Retry-After':'2'});res.end('DO_NOT_LOG_SECRET');});
  try{
    assert.equal(await runTurn(s.options),3);zeroEffects(s);
    assert.equal(s.store.session('http').state,'BLOCKED');
    assert.equal(s.store.attempts(s.events[0]!.turn_id)[0]!.state,'UNKNOWN');
    assert.equal((s.events.at(-1)!.usage as any).total_input,null);
    assert.equal((s.events.at(-1)!.usage as any).cost_microusd,null);
    assert.equal(s.events.at(-1)!.retry_at_source,'http_header');
    assert.ok(!JSON.stringify(s.store.events('http')).includes('DO_NOT_LOG_SECRET'));
  }finally{await s.close();}
});

test('request budget prevents another HTTP dispatch after a tool batch', async()=>{
  const s=await scenario(res=>{sseHeaders(res);res.end(start()+call(0,'read','read','{"path":"a"}')+end('tool_calls'));});
  try{
    assert.equal(await runTurn({...s.options,budgets:{max_requests:1}}),5);
    assert.equal(s.server.requests.length,1);assert.equal(s.events.at(-1)!.error_class,'BUDGET_EXHAUSTED');
    assert.equal(s.events.filter(e=>e.type==='result').length,1);assert.equal(s.store.session('http').state,'BLOCKED');
  }finally{await s.close();}
});

test('resume preserves the exact prefix and rejects a changed HTTP endpoint before dispatch', async()=>{
  const s=await scenario(res=>{sseHeaders(res);res.end(start()+event('text_delta',{text:'answer\r\n  '})+end());});
  const other=await serve((_,res)=>{sseHeaders(res);res.end(start()+end());});
  try{
    assert.equal(await runTurn(s.options),0);
    const before=s.store.session('http').snapshot.messages;
    assert.equal(await runTurn({...s.options,resume:true,prompt:'followup'}),0);
    assert.deepEqual(s.store.session('http').snapshot.messages.slice(0,before.length),before);
    const init=s.events.filter(e=>e.type==='init');assert.equal(init[0]!.stable_prefix_digest,init[1]!.stable_prefix_digest);
    await assert.rejects(()=>runTurn({...s.options,resume:true,provider:new LoopbackSseProvider({endpoint:other.endpoint,testMode:true})}),/Stable context changed/);
    assert.equal(other.requests.length,0);assert.equal(s.server.requests.length,2);
  }finally{await other.close();await s.close();}
});
