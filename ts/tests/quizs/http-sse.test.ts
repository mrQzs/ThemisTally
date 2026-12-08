import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { runTurn } from '@themis/quizs-core/turn';
import type { QuizsEvent } from '@themis/quizs-contracts';
import type { ProviderInput } from '@themis/quizs-contracts/provider';
import { serve, gate, event, start, end, fragmented, sseHeaders } from './helpers/http-server.ts';
const moduleUrl=new URL(import.meta.resolve('@themis/quizs-providers/loopback-sse'));
test('loopback HTTP/SSE adapter is available', ()=>assert.ok(existsSync(moduleUrl),'HTTP/SSE implementation missing'));
if(existsSync(moduleUrl)){
  const { LoopbackSseProvider }=await import(moduleUrl.href);
  const input=(limit=8192):ProviderInput=>({model:'loopback-v1',system:'role',tools:[],messages:[{role:'user',content:'task'}],thinking:'off',output_limit_bytes:limit,stable_prefix_digest:'stable'});
  const adapter=(endpoint:string)=>new LoopbackSseProvider({endpoint,testMode:true});
  const sha=(text:string)=>createHash('sha256').update(text).digest('hex');

  test('actual POST bytes match the frozen count and Unicode survives single-byte TCP writes', async()=>{
    const wire='\ufeff: keepalive\r\n'+start().replaceAll('\n','\r\n')+event('text_delta',{text:'你好😀\r\nfinal  '})+
      event('usage',{observation_id:'u',counter_epoch:'e',mode:'final',total_input:12,output:8,cost_microusd:'0'})+end();
    const server=await serve(async(_,res)=>fragmented(res,wire));
    try{
      const provider=adapter(server.endpoint);const prepared=provider.prepare(input());
      const response=await provider.complete(prepared,new AbortController().signal);
      assert.equal(response.text,'你好😀\r\nfinal  ');assert.equal(response.complete,true);assert.equal(response.usage[0].output,8);
      assert.equal(server.requests.length,1);assert.equal(server.requests[0]!.body,prepared.body);
      assert.equal(server.requests[0]!.method,'POST');assert.equal(Number(server.requests[0]!.headers['content-length']),Buffer.byteLength(prepared.body));
      assert.equal(response.transport_evidence.sent_body_digest,sha(server.requests[0]!.body));
      assert.equal(response.transport_evidence.response_body_digest,sha(wire));
      assert.equal(response.transport_evidence.response_bytes,Buffer.byteLength(wire));
      assert.equal(prepared.enforced_output_limit,null,'local receive cap is not a provider token guarantee');
    }finally{await server.close();}
  });
  test('multiline SSE data and fragmented tool arguments form one normalized response', async()=>{
    const wire=start()+'event: text_delta\ndata: {"text":\ndata: "checking"}\n\n'+
      event('tool_call_delta',{index:0,id:'call-1',name:'read',arguments:'{"path":'})+
      event('tool_call_delta',{index:0,arguments:'"a.txt"}'})+end('tool_calls');
    const server=await serve((_,res)=>{sseHeaders(res);res.end(wire);});
    try{const provider=adapter(server.endpoint);const response=await provider.complete(provider.prepare(input()),new AbortController().signal);
      assert.equal(response.text,'checking');assert.deepEqual(response.tool_calls,[{id:'call-1',name:'read',arguments:'{"path":"a.txt"}'}]);
    }finally{await server.close();}
  });
  test('invalid local byte limits and tampered prepared requests cannot dispatch', async()=>{
    const server=await serve((_,res)=>{sseHeaders(res);res.end(start()+end());});
    try{
      const provider=adapter(server.endpoint);
      for(const limit of [0,-1,1.5,NaN,Infinity,4*1024*1024+1])assert.throws(()=>provider.prepare(input(limit)),/limit|budget/i);
      const prepared=provider.prepare(input());
      for(const change of [{body:prepared.body+' '},{response_byte_limit:Infinity},{response_byte_limit:16384}]){
        await assert.rejects(()=>provider.complete({...prepared,...change},new AbortController().signal),
          (error:any)=>error.errorClass==='PREPARED_MISMATCH'&&error.attemptOutcome==='not_sent');
      }
      assert.equal(server.requests.length,0);
    }finally{await server.close();}
  });
  for(const [label,wire] of [
    ['missing end',start()+event('text_delta',{text:'draft'})],
    ['unterminated end frame',start()+end().trimEnd()],
    ['duplicate end',start()+end()+end()],
    ['text before start',event('text_delta',{text:'draft'})+start()+end()],
    ['duplicate JSON key',start()+'event: text_delta\ndata: {"text":"a","text":"b"}\n\n'+end()],
    ['unknown event',start()+event('made_up',{})+end()],
    ['missing tool identity',start()+event('tool_call_delta',{index:0,arguments:'{}'})+end('tool_calls')],
    ['mismatched finish',start()+event('tool_call_delta',{index:0,id:'x',name:'read',arguments:'{}'})+end()],
    ['duplicate start',start()+start()+end()],
    ['changed tool identity',start()+event('tool_call_delta',{index:0,id:'x',name:'read',arguments:'{'} )+event('tool_call_delta',{index:0,id:'y',arguments:'}'})+end('tool_calls')],
    ['noncontiguous tool index',start()+event('tool_call_delta',{index:1,id:'x',name:'read',arguments:'{}'})+end('tool_calls')],
    ['unsafe usage integer',start()+event('usage',{observation_id:'u',counter_epoch:'e',mode:'final',total_input:9007199254740992})+end()],
    ['unknown schema property',start()+event('text_delta',{text:'draft',extra:true})+end()],
    ['non-frame trailing text',start()+end()+'unfinished'],
  ])test(`${label} fails instead of accepting a partial response`, async()=>{
    const server=await serve((_,res)=>{sseHeaders(res);res.end(wire);});
    try{const provider=adapter(server.endpoint);await assert.rejects(()=>provider.complete(provider.prepare(input()),new AbortController().signal),
      (error:any)=>error.errorClass==='PROVIDER_FORMAT'&&error.attemptOutcome==='unknown');
    }finally{await server.close();}
  });
  for(const [status,errorClass,code] of [[401,'AUTH',4],[403,'AUTH',4],[402,'QUOTA',3],[429,'RATE_LIMIT',3],[408,'TIMEOUT',4],[504,'TIMEOUT',4],[500,'UPSTREAM',4],[400,'PROVIDER_FORMAT',4]]){
    test(`HTTP ${status} is classified without retries or error-body leakage`, async()=>{
      const server=await serve((_,res)=>{res.writeHead(status as number,{'Retry-After':'2'});res.end('SENTINEL_BODY_SECRET');});
      try{const provider=adapter(server.endpoint);const before=Date.now();await assert.rejects(()=>provider.complete(provider.prepare(input()),new AbortController().signal),(error:any)=>{
        assert.equal(error.errorClass,errorClass);assert.equal(error.exitCode,code);assert.equal(error.attemptOutcome,'unknown');
        assert.ok(!JSON.stringify(error).includes('SENTINEL_BODY_SECRET'));
        if(status===429)assert.ok(Date.parse(error.details.retry_at)>=before+1900);
        return true;
      });assert.equal(server.requests.length,1);}finally{await server.close();}
    });
  }
  test('redirects, non-SSE content and compression are rejected', async()=>{
    for(const [status,headers] of [[302,{location:'http://example.com/escape'}],[200,{'content-type':'application/json'}],[200,{'content-type':'text/event-stream','content-encoding':'gzip'}]] as const){
      const server=await serve((_,res)=>{res.writeHead(status,headers);res.end('{}');});
      try{const provider=adapter(server.endpoint);await assert.rejects(()=>provider.complete(provider.prepare(input()),new AbortController().signal),(error:any)=>error.exitCode===4);assert.equal(server.requests.length,1);}
      finally{await server.close();}
    }
  });
  test('only explicit numeric loopback endpoints are admitted', ()=>{
    for(const endpoint of ['https://example.com/turn','http://localhost/turn','http://127.0.0.1.evil/turn','http://user:password@127.0.0.1/turn',
      'http://127.0.0.1/turn?key=secret','http://127.0.0.1/turn#fragment','file:///tmp/a'])assert.throws(()=>adapter(endpoint),/loopback|endpoint/i);
    assert.throws(()=>new LoopbackSseProvider({endpoint:'http://127.0.0.1:9999/turn',testMode:false}),/test.mode/i);
  });
  test('Retry-After accepts strict HTTP date and leaves invalid values unknown', async()=>{
    for(const value of ['Sun, 25 Oct 2026 01:02:03 GMT','tomorrow','-1','999999999999999999999999']){
      const server=await serve((_,res)=>{res.writeHead(429,{'Retry-After':value});res.end();});
      try{const provider=adapter(server.endpoint);await assert.rejects(()=>provider.complete(provider.prepare(input()),new AbortController().signal),(error:any)=>{
        assert.equal(error.details.retry_at,value.startsWith('Sun')?'2026-10-25T01:02:03.000Z':null);return true;
      });assert.equal(server.requests.length,1);}finally{await server.close();}
    }
  });
  test('declared response length and event/usage flood are bounded', async()=>{
    for(const kind of ['length','events','usage']){
      const server=await serve((_,res)=>{
        if(kind==='length'){res.writeHead(200,{'Content-Type':'text/event-stream','Content-Length':'4194305'});res.flushHeaders();return;}
        sseHeaders(res);res.end(start()+(kind==='events'?event('text_delta',{text:''}).repeat(4096):
          event('usage',{observation_id:'u',counter_epoch:'e',mode:'final',output:1}).repeat(1025))+end());
      });
      try{const provider=adapter(server.endpoint);await assert.rejects(()=>provider.complete(provider.prepare(input(4*1024*1024)),new AbortController().signal),
        (error:any)=>error.errorClass==='RESPONSE_TOO_LARGE');}finally{await server.close();}
    }
  });
  test('oversized endless event data and invalid UTF8 abort the connection', async()=>{
    for(const bytes of [Buffer.from('data: '+'x'.repeat(10000)),Buffer.from([0xc3,0x28]),Buffer.from([0xc3])]){
      const server=await serve((_,res)=>{sseHeaders(res);res.end(bytes);});
      try{const provider=adapter(server.endpoint);await assert.rejects(()=>provider.complete(provider.prepare(input(512)),new AbortController().signal),
        (error:any)=>['RESPONSE_TOO_LARGE','PROVIDER_FORMAT'].includes(error.errorClass));}
      finally{await server.close();}
    }
  });
  test('cancel after dispatch destroys a stalled response and retains an unknown attempt', async()=>{
    const closed=gate();const server=await serve((_,res)=>{sseHeaders(res);res.write(start());res.once('close',()=>closed.resolve());});
    try{const provider=adapter(server.endpoint);const controller=new AbortController();
      const completion=provider.complete(provider.prepare(input()),controller.signal);
      const rejection=assert.rejects(completion,(error:any)=>error.errorClass==='CANCELLED'&&error.attemptOutcome==='unknown');
      await server.firstRequest;controller.abort();await rejection;await closed.promise;assert.equal(server.requests.length,1);
      const preAborted=new AbortController();preAborted.abort();
      await assert.rejects(()=>provider.complete(provider.prepare(input()),preAborted.signal),(error:any)=>error.attemptOutcome==='not_sent');
      assert.equal(server.requests.length,1);
    }finally{await server.close();}
  });
  test('HTTP tool calls stay behind the complete-response fence and audit exact transport', async()=>{
    const finish=gate();const draft=gate();
    const server=await serve(async(_,res,index)=>{
      sseHeaders(res);
      if(index===1){res.write(start()+event('tool_call_delta',{index:0,id:'read-a',name:'read',arguments:'{"path":"a"}'}));draft.resolve();await finish.promise;res.end(end('tool_calls'));}
      else res.end(start()+event('text_delta',{text:'delivered\n'})+end());
    });
    const directory=mkdtempSync(join(tmpdir(),'quizs-http-core-'));const store=new SessionStore(directory);const permits=new ProviderPermitStore(join(directory,'providers'));const events:QuizsEvent[]=[];
    try{
      const pending=runTurn({store,permits,sessionId:'http',provider:adapter(server.endpoint),initialFiles:{a:'source'},prompt:'read',system:'role',tools:['read'],
        cwd:join(directory,'stage'),readonlyRoot:join(directory,'base'),model:'loopback-v1',thinking:'off',deadline:Date.now()+10000,testMode:true,
        onEvent:async e=>{events.push(e);}});
      await draft.promise;
      assert.equal(store.actions(events[0]!.turn_id).length,0);assert.equal(events.filter(e=>e.type==='message_delta'||e.type==='tool_call').length,0);
      finish.resolve();assert.equal(await pending,0);
      assert.equal(events.at(-1)!.final_text,'delivered\n');assert.equal(events.at(-1)!.local_http_attempts,2);assert.equal(events.at(-1)!.external_requests,0);
      assert.equal(events.filter(e=>e.type==='transport').length,2);
      assert.equal(store.actions(events[0]!.turn_id)[0]!.state,'completed');
      assert.equal(JSON.parse(server.requests[1]!.body).messages.at(-1).content,'source');
    }finally{finish.resolve();permits.close();store.close();rmSync(directory,{recursive:true,force:true});await server.close();}
  });
}
