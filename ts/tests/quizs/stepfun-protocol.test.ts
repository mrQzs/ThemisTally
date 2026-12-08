import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {StepFunDecoder} from '@themis/quizs-providers/stepfun-protocol';
import {assertProviderResponse} from '@themis/quizs-contracts/response-schema';
import {UsageLedger} from '@themis/quizs-core/usage';
import {QuizsError} from '@themis/quizs-contracts';
const binding='a'.repeat(64);
const usage={prompt_tokens:42,completion_tokens:6,total_tokens:48,prompt_tokens_details:{cached_tokens:32},completion_tokens_details:{reasoning_tokens:2}};
const frame=(delta:Record<string,unknown>,finish:string|null=null,extra:Record<string,unknown>={})=>`data: ${JSON.stringify({id:'response-1',model:'step-5',object:'chat.completion.chunk',choices:[{index:0,delta,...(finish===null?{}:{finish_reason:finish})}],...extra})}\n\n`;
const done='data: [DONE]\n\n';
function decoder(limit=65536,output=1024){return new StepFunDecoder({bindingDigest:binding,byteLimit:limit,outputLimitTokens:output});}
function decode(wire:string){const parsed=decoder();parsed.feed(Buffer.from(wire));return parsed.finish();}

test('recorded Step Plan usage resets are placeholders and final duplicated usage is counted once', ()=>{
  const wire=readFileSync(new URL('./fixtures/stepfun/recon.sse',import.meta.url));
  const parsed=decoder();for(const byte of wire)parsed.feed(Uint8Array.of(byte));
  const response=parsed.finish();assertProviderResponse(response);
  assert.equal(response.text,'QUIZS_OK');assert.equal(response.model,'step-5-preview');assert.equal(response.thinking,null);
  assert.equal(response.usage.length,1);assert.equal(response.usage[0]!.total_input,42);assert.equal(response.usage[0]!.output,6);
  assert.equal(response.usage[0]!.cost_microusd,null);assert.equal(response.usage[0]!.cache_write,null);
  const ledger=new UsageLedger();ledger.startAttempt('a','zero');for(const row of response.usage)ledger.observe('a',row);
  assert.equal(ledger.snapshot().output,6);assert.equal(ledger.snapshot().cost_microusd,null);
});

test('tool arguments and reasoning are assembled without repair and preserved for origin-bound continuation', ()=>{
  const wire=frame({role:'assistant',content:'',reasoning_content:'private state界'})+
    frame({tool_calls:[{index:0,id:'call-1',type:'function',function:{name:'read',arguments:'{"pa'}}]})+
    frame({tool_calls:[{index:0,function:{arguments:'th":"a.txt"}'}}],reasoning_content:'続'})+
    frame({},'tool_calls',{usage})+done;
  const bytes=Buffer.from(wire);
  for(const chunk of [1,2,7,128,bytes.length]){
    const parsed=decoder();for(let i=0;i<bytes.length;i+=chunk)parsed.feed(bytes.subarray(i,i+chunk));
    const result=parsed.finish();assertProviderResponse(result);
    assert.deepEqual(result.tool_calls,[{id:'call-1',name:'read',arguments:'{"path":"a.txt"}'}]);
    assert.equal(result.continuation?.binding_digest,binding);
    assert.equal(result.continuation?.message.reasoning_content,'private state界続');
    assert.equal(result.native_evidence?.finish_reason,'tool_calls');
    assert.equal(result.usage[0]!.cache_read,32);assert.equal(result.usage[0]!.reasoning,2);assert.equal(result.usage[0]!.total_input,42);
  }
});

test('missing usage and model remain unknown; effective thinking is never inferred', ()=>{
  const result=decode(frame({content:'hello'},'stop',{model:null})+done);
  assert.equal(result.model,null);assert.equal(result.thinking,null);assert.equal(result.usage.length,0);
  assert.equal(result.continuation?.message.content,'hello');
});

test('documented StepFun empty role and empty finish reason are nonterminal stream placeholders', ()=>{
  // Official Chat API also names the Step Plan endpoint and shows these empty strings in its SSE examples.
  for(const [role,finish] of [['',null],['assistant',''],['','']] as const){
    const wire=frame({role,content:'你'},finish)+frame({role:'',content:'好'},'stop',{usage})+done;
    for(const chunkSize of [1,7,Buffer.byteLength(wire)]){
      const parsed=decoder(),bytes=Buffer.from(wire);
      for(let index=0;index<bytes.length;index+=chunkSize)parsed.feed(bytes.subarray(index,index+chunkSize));
      const response=parsed.finish();assertProviderResponse(response);
      assert.equal(response.text,'你好');assert.equal(response.native_evidence?.finish_reason,'stop');
      assert.equal(response.usage.length,1);
    }
  }
});

test('documented identical reasoning aliases preserve one exact deepseek-style continuation', ()=>{
  const wire=frame({role:'assistant',reasoning:'第一段界',reasoning_content:'第一段界'})+
    frame({reasoning:'続',reasoning_content:'続'})+frame({content:'done'},'stop',{usage})+done;
  const parsed=decoder();for(const byte of Buffer.from(wire))parsed.feed(Uint8Array.of(byte));
  const response=parsed.finish();assertProviderResponse(response);
  assert.equal(response.text,'done');assert.equal(response.continuation?.message.reasoning_content,'第一段界続');
  assert.equal(response.usage[0]!.reasoning,2,'Aliases are not extra generated reasoning tokens');
});

test('reasoning aliases with mismatched, missing or invalid counterpart never release continuation', ()=>{
  for(const delta of [{reasoning:'one',reasoning_content:'different'},{reasoning:'one'},
    {reasoning:'one',reasoning_content:null},{reasoning:42,reasoning_content:'one'},
    {reasoning:null,reasoning_content:'one'},{reasoning:'',reasoning_content:'one'}]){
    assert.throws(()=>decode(frame(delta,'stop',{usage})+done),{errorClass:'PROVIDER_FORMAT'});
  }
});

test('length and refusal finishes cannot release partial tools for execution', ()=>{
  const limited=decode(frame({tool_calls:[{index:0,id:'c',type:'function',function:{name:'write',arguments:'{"path":'}}]},'length',{usage})+done);
  assert.equal(limited.error?.class,'UPSTREAM');assert.deepEqual(limited.tool_calls,[]);assert.equal(limited.continuation,undefined);
  assert.equal(limited.error?.provider_code,'OUTPUT_TOKEN_LIMIT');assert.equal(limited.complete,true);assertProviderResponse(limited);
  assert.equal(limited.native_evidence?.model,'step-5');
  const refusal=decode(frame({refusal:'cannot comply'},'content_filter',{usage})+done);
  assert.equal(refusal.error?.class,'REFUSAL');assert.deepEqual(refusal.tool_calls,[]);assertProviderResponse(refusal);
});

test('terminal usage must be consistent, safe and within the actual requested output cap', ()=>{
  for(const bad of [{...usage,prompt_tokens:-1},{...usage,total_tokens:49},
    {...usage,completion_tokens:6.5},{...usage,prompt_tokens_details:{cached_tokens:43}},
    {...usage,completion_tokens_details:{reasoning_tokens:7}},{...usage,prompt_tokens:Number.MAX_SAFE_INTEGER}]){
    assert.throws(()=>decode(frame({},'stop',{usage:bad})+done),{errorClass:'PROVIDER_FORMAT'});
  }
  const parsed=decoder(65536,5);assert.throws(()=>{parsed.feed(Buffer.from(frame({},'stop',{usage})+done));parsed.finish();},{errorClass:'OUTPUT_BOUND_VIOLATION'});
  const authoritative=`data: ${JSON.stringify({id:'response-1',model:'step-5',choices:[],usage})}\n\n`;
  const conflict=`data: ${JSON.stringify({id:'response-1',model:'step-5',choices:[],usage:{...usage,completion_tokens:7,total_tokens:49}})}\n\n`;
  assert.throws(()=>decode(frame({},'stop',{usage})+authoritative+conflict+done),{errorClass:'PROVIDER_FORMAT'});
});

test('16384 usage is accepted independently of wire bytes while 16385 is rejected and length stays complete', ()=>{
  const bounded={prompt_tokens:2,completion_tokens:16384,total_tokens:16386,completion_tokens_details:{reasoning_tokens:0}};
  const short=frame({content:'ok'},'stop',{usage:bounded})+done,parsed=decoder(4194304,16384);
  assert.ok(Buffer.byteLength(short)<1024);parsed.feed(Buffer.from(short));assert.equal(parsed.finish().usage[0]!.output,16384);
  const tooMany=decoder(4194304,16384);
  assert.throws(()=>tooMany.feed(Buffer.from(frame({content:'ok'},'stop',{usage:{...bounded,completion_tokens:16385,total_tokens:16387}})+done)),{errorClass:'OUTPUT_BOUND_VIOLATION'});
  const limited=decoder(4194304,16384);limited.feed(Buffer.from(frame({reasoning:'fixture',reasoning_content:'fixture',tool_calls:[{index:0,id:'partial',type:'function',function:{name:'read',arguments:'{"path":'}}]},'length',{usage:bounded})+done));
  const result=limited.finish();assert.equal(result.complete,true);assert.equal(result.error?.class,'UPSTREAM');
  assert.equal(result.usage[0]!.reasoning,0);assert.equal(result.native_evidence?.finish_reason,'length');assert.deepEqual(result.tool_calls,[]);assert.equal(result.continuation,undefined);
});

test('truncated, contradictory, reordered or extended semantic frames fail closed', ()=>{
  for(const wire of [frame({content:'partial'}),frame({},'stop'),done,frame({},'stop')+done+done,
    frame({content:'x'},'stop')+frame({content:'y'})+done,
    frame({})+frame({},'stop',{model:'other'})+done,
    frame({reasoning_details:[{signature:'unrecognized'}]},'stop')+done,
    frame({tool_calls:[{index:1,id:'x',function:{name:'read',arguments:'{}'}}]},'tool_calls')+done,
    frame({tool_calls:[{index:0,id:'x',type:'function',function:{name:'read',arguments:'{}'}}]},'stop')+done,
    frame({},'tool_calls')+done,frame({},'future_finish')+done,
    frame({},'stop')+done.trimEnd(),
    'data: {"id":"x","id":"y"}\n\n'+done]){
    assert.throws(()=>decode(wire),{errorClass:'PROVIDER_FORMAT'});
  }
});

test('SSE decoder bounds bytes and rejects invalid UTF-8', ()=>{
  const small=decoder(10);assert.throws(()=>small.feed(Buffer.from('x'.repeat(11))),{errorClass:'RESPONSE_TOO_LARGE'});
  assert.throws(()=>decoder().feed(Uint8Array.of(255)),{errorClass:'PROVIDER_FORMAT'});
});

const sentinel='private-response-sentinel-8d921';
const envelope=(value:unknown)=>'data: '+JSON.stringify(value)+'\n\n';
const chunk=(choice:unknown,extra:Record<string,unknown>={})=>envelope({id:'response-1',model:'step-5',choices:[choice],...extra});
function diagnostic(wire:string,reason:string,expectedFrame?:number):void {
  assert.throws(()=>decode(wire),(error:unknown)=>{
    assert.ok(error instanceof QuizsError);assert.equal(error.errorClass,'PROVIDER_FORMAT');assert.equal(error.exitCode,4);
    assert.equal(error.details.decoder_reason,reason);
    assert.deepEqual(Object.keys(error.details).sort(),['decoder_bytes','decoder_frame','decoder_reason',
      ...(reason==='USAGE_CHANGED'?['decoder_usage_current','decoder_usage_phase','decoder_usage_previous']:[])]);
    assert.ok(Number.isSafeInteger(error.details.decoder_frame));assert.equal(error.details.decoder_bytes,Buffer.byteLength(wire));
    if(expectedFrame!==undefined)assert.equal(error.details.decoder_frame,expectedFrame);
    assert.ok(!JSON.stringify({message:error.message,details:error.details,stack:error.stack}).includes(sentinel),'Response material must not escape through diagnostics');
    return true;
  });
}

test('StepFun fixed diagnostics distinguish SSE, JSON, envelope, choice and delta failures without response content', ()=>{
  const cases:[string,string,number?][]=[
    [sentinel+': value\n\n','SSE_SYNTAX',0],
    ['event: '+sentinel+'\n'+frame({}),'SSE_EVENT_TYPE',1],
    ['data: {"id":"'+sentinel+'"\n\n','JSON_SYNTAX',1],
    ['data: {"id":"x","id":"'+sentinel+'"}\n\n','JSON_SYNTAX',1],
    [envelope([sentinel]),'ENVELOPE_TYPE',1],
    [envelope({id:sentinel.repeat(6),choices:[]}),'RESPONSE_ID',1],
    [envelope({id:'response-1',model:{[sentinel]:true},choices:[]}),'MODEL_ID',1],
    [frame({})+frame({},'stop',{id:sentinel}),'IDENTITY_CHANGED',2],
    [frame({})+frame({},'stop',{model:sentinel}),'IDENTITY_CHANGED',2],
    [envelope({id:'response-1',choices:{[sentinel]:true}}),'CHOICES_TYPE',1],
    [envelope({id:'response-1',choices:[{},{}]}),'CHOICES_COUNT',1],
    [envelope({id:'response-1',choices:[],usage}),'USAGE_BEFORE_FINISH',1],
    [frame({},'stop')+envelope({id:'response-1',model:'step-5',choices:[]}), 'USAGE_MISSING',2],
    [chunk(sentinel),'CHOICE_TYPE',1],
    [chunk({index:sentinel,delta:{}}),'CHOICE_INDEX',1],
    [chunk({index:0,delta:sentinel}),'DELTA_TYPE',1],
    [frame({[sentinel]:true}),'DELTA_EXTRA_FIELD',1],
    [frame({role:sentinel}),'DELTA_ROLE',1],
    [frame({content:{[sentinel]:true}}),'CONTENT_TYPE',1],
    [frame({reasoning_content:[sentinel]}),'REASONING_TYPE',1],
    [frame({refusal:{[sentinel]:true}}),'REFUSAL_TYPE',1],
  ];
  for(const [wire,reason,index] of cases)diagnostic(wire,reason,index);
});

test('StepFun fixed diagnostics distinguish tool fragment and finish failures without unknown names or values', ()=>{
  const first={index:0,id:'call-1',type:'function',function:{name:'read',arguments:'{}'}};
  const tools=(value:unknown)=>frame({tool_calls:value});
  const cases:[string,string][]=[
    [tools(sentinel),'TOOLS_TYPE'],[tools(Array.from({length:129},()=>({}))),'TOOLS_COUNT'],
    [tools([sentinel]),'TOOL_PART_TYPE'],[tools([{...first,[sentinel]:true}]),'TOOL_PART_EXTRA_FIELD'],
    [tools([{...first,index:sentinel}]),'TOOL_INDEX'],[tools([{...first,index:1}]),'TOOL_INDEX_ORDER'],
    [tools([{...first,function:sentinel}]),'TOOL_FUNCTION_TYPE'],
    [tools([{...first,function:{[sentinel]:true}}]),'TOOL_FUNCTION_EXTRA_FIELD'],
    [tools([{...first,type:sentinel}]),'TOOL_FIRST_TYPE'],[tools([{...first,id:sentinel.repeat(6)}]),'TOOL_ID'],
    [tools([first])+tools([{index:0,id:sentinel,function:{}}]),'TOOL_ID_CHANGED'],
    [tools([first])+tools([{index:0,type:sentinel,function:{}}]),'TOOL_TYPE_CHANGED'],
    [tools([{...first,function:{name:{[sentinel]:true}}}]),'TOOL_NAME_TYPE'],
    [tools([{...first,function:{name:sentinel.repeat(6)}}]),'TOOL_NAME_LIMIT'],
    [tools([{...first,function:{arguments:{[sentinel]:true}}}]),'TOOL_ARGUMENTS_TYPE'],
    [frame({},sentinel),'FINISH_REASON'],[frame({},'stop')+frame({content:sentinel}),'CHOICE_AFTER_FINISH'],
    [frame({},'tool_calls')+done,'TOOL_FINISH_MISMATCH'],[tools([first])+frame({},'stop')+done,'TOOL_FINISH_MISMATCH'],
    [tools([first,{...first,index:1}])+frame({},'tool_calls')+done,'TOOL_DUPLICATE_ID'],
    [tools([{...first,function:{arguments:sentinel}}])+frame({},'tool_calls')+done,'TOOL_NAME'],
  ];
  for(const [wire,reason] of cases)diagnostic(wire,reason);
});

test('StepFun fixed diagnostics distinguish usage conflicts and incomplete stream boundaries without payload leakage', ()=>{
  const terminal=(value:unknown)=>frame({},'stop',{usage:value})+done;
  const cases:[string,string][]=[
    [terminal(sentinel),'USAGE_TYPE'],[terminal({...usage,prompt_tokens:sentinel}),'USAGE_INPUT_COUNT'],
    [terminal({...usage,completion_tokens:sentinel}),'USAGE_OUTPUT_COUNT'],[terminal({...usage,total_tokens:sentinel}),'USAGE_TOTAL_COUNT'],
    [terminal({...usage,total_tokens:49}),'USAGE_TOTAL_CONFLICT'],
    [terminal({...usage,prompt_tokens_details:sentinel}),'USAGE_INPUT_DETAILS_TYPE'],
    [terminal({...usage,completion_tokens_details:sentinel}),'USAGE_OUTPUT_DETAILS_TYPE'],
    [terminal({...usage,prompt_tokens_details:{cached_tokens:sentinel}}),'USAGE_CACHE_COUNT'],
    [terminal({...usage,prompt_tokens_details:{cached_tokens:43}}),'USAGE_CACHE_EXCEEDS_INPUT'],
    [terminal({...usage,cached_tokens:31}),'USAGE_CACHE_CONFLICT'],
    [terminal({...usage,completion_tokens_details:{reasoning_tokens:sentinel}}),'USAGE_REASONING_COUNT'],
    [terminal({...usage,completion_tokens_details:{reasoning_tokens:7}}),'USAGE_REASONING_EXCEEDS_OUTPUT'],
    [frame({},'stop',{usage})+envelope({id:'response-1',model:'step-5',choices:[],usage})+
      envelope({id:'response-1',model:'step-5',choices:[],usage:{...usage,total_tokens:49,completion_tokens:7}}),'USAGE_CHANGED'],
    [done,'DONE_BEFORE_FINISH'],[frame({content:sentinel}),'MISSING_DONE'],[frame({},'stop'),'MISSING_DONE'],
    [frame({},'stop')+done+frame({content:sentinel}),'SSE_AFTER_DONE'],
    [frame({},'stop')+done+'data: '+sentinel,'INCOMPLETE_SSE_TAIL'],
  ];
  for(const [wire,reason] of cases)diagnostic(wire,reason);
  assert.throws(()=>decoder().feed(Uint8Array.of(255)),(error:unknown)=>{
    assert.ok(error instanceof QuizsError);assert.deepEqual(error.details,{decoder_reason:'UTF8',decoder_frame:0,decoder_bytes:1});return true;
  });
});

const toolHead={index:0,id:'call-1',type:'function',function:{name:'write',arguments:'{"path":"a","content":"你'}};
const toolTail={index:0,function:{name:'',arguments:'好"}'}};
const toolStream=(parts:Record<string,unknown>[])=>parts.map(part=>frame({tool_calls:[part]})).join('')+frame({},'tool_calls',{usage})+done;
function exactToolAssembly(parts:Record<string,unknown>[]):void {
  const bytes=Buffer.from(toolStream(parts));
  for(const size of [1,2,11,512,bytes.length]){
    let response:ReturnType<StepFunDecoder['finish']>|undefined;
    assert.doesNotThrow(()=>{
      const parsed=decoder();for(let offset=0;offset<bytes.length;offset+=size)parsed.feed(bytes.subarray(offset,offset+size));
      response=parsed.finish();
    },'Established tool metadata placeholders must yield a complete decoded response');
    assert.ok(response);assertProviderResponse(response);
    assert.deepEqual(response.tool_calls,[{id:'call-1',name:'write',arguments:'{"path":"a","content":"你好"}'}]);
    assert.deepEqual(response.continuation?.message.tool_calls,[{id:'call-1',type:'function',function:{name:'write',arguments:'{"path":"a","content":"你好"}'}}]);
  }
}

test('StepFun established tool ids accept empty placeholders and repeated identity without changing calls', ()=>{
  // The pinned official Step-Code consumer associates later deltas by index and only uses truthy metadata.
  for(const id of ['', 'call-1', undefined])exactToolAssembly([toolHead,{index:0,id,function:{name:'',arguments:''}},toolTail]);
});

test('StepFun established tool types accept empty placeholders without weakening initial type validation', ()=>{
  for(const type of ['', 'function', undefined])exactToolAssembly([toolHead,{index:0,type,function:{name:'',arguments:''}},toolTail]);
});

test('StepFun established tools accept omitted function metadata while preserving exact name and argument fragments', ()=>{
  const head={...toolHead,function:{...toolHead.function,name:'wr'}},tail={...toolTail,function:{...toolTail.function,name:'ite'}};
  exactToolAssembly([head,{index:0,id:'call-1',type:'function'},tail]);
  exactToolAssembly([head,{index:0,id:'',type:''},tail]);
});

test('StepFun tool placeholders never create missing identities or conceal changed metadata', ()=>{
  for(const id of ['',null,0,false,undefined])diagnostic(toolStream([{...toolHead,id}]),'TOOL_ID',1);
  for(const type of ['',null,0,'custom',undefined])diagnostic(toolStream([{...toolHead,type}]),'TOOL_FIRST_TYPE',1);
  for(const value of [undefined,null,[],0,''])diagnostic(toolStream([{...toolHead,function:value}]),'TOOL_FUNCTION_TYPE',1);
  for(const id of ['different-call',null,0,false,{}])diagnostic(toolStream([toolHead,{index:0,id,function:{}}]),'TOOL_ID_CHANGED',2);
  for(const type of ['custom',null,0,false,{}])diagnostic(toolStream([toolHead,{index:0,type,function:{}}]),'TOOL_TYPE_CHANGED',2);
  for(const value of [null,[],0,''])diagnostic(toolStream([toolHead,{index:0,function:value}]),'TOOL_FUNCTION_TYPE',2);
  diagnostic(toolStream([toolHead,{index:1,id:'',type:'function',function:{}}]),'TOOL_ID',2);
  diagnostic(toolStream([toolHead,{index:1,id:'call-2',type:'',function:{}}]),'TOOL_FIRST_TYPE',2);
  diagnostic(toolStream([toolHead,{index:1,id:'call-2',type:'function'}]),'TOOL_FUNCTION_TYPE',2);
  diagnostic(toolStream([toolHead,{index:2,id:'',type:''}]),'TOOL_INDEX_ORDER',2);
  diagnostic(toolStream([{...toolHead,function:{name:'',arguments:'{}'}},{index:0,id:'',type:''}]),'TOOL_NAME',4);
});

const dedicatedUsage=(value:unknown)=>envelope({id:'response-1',model:'step-5',choices:[],usage:value});
const zeroUsage={prompt_tokens:0,completion_tokens:0,total_tokens:0,prompt_tokens_details:{cached_tokens:0},completion_tokens_details:{reasoning_tokens:0}};

test('StepFun dedicated usage replaces terminal choice estimates with exactly one final observation', ()=>{
  const candidates=[zeroUsage,{...usage,completion_tokens:8,total_tokens:50},{...usage,prompt_tokens:40,total_tokens:46},undefined,{...usage,annotation:sentinel}];
  for(const candidate of candidates){
    const bytes=Buffer.from(frame({content:'answer'},'stop',{usage:candidate})+dedicatedUsage(usage)+done);
    for(const size of [1,17,bytes.length]){
      let response:ReturnType<StepFunDecoder['finish']>|undefined;
      assert.doesNotThrow(()=>{const parsed=decoder();for(let offset=0;offset<bytes.length;offset+=size)parsed.feed(bytes.subarray(offset,offset+size));response=parsed.finish();});
      assert.ok(response);assertProviderResponse(response);assert.equal(response.usage.length,1);
      assert.equal(response.usage[0]!.total_input,42);assert.equal(response.usage[0]!.output,6);
      assert.equal(response.usage[0]!.cache_read,32);assert.equal(response.usage[0]!.reasoning,2);
      assert.deepEqual(response.native_evidence?.usage,usage);
      const ledger=new UsageLedger();ledger.startAttempt('summary','zero');ledger.observe('summary',response.usage[0]!);
      assert.equal(ledger.snapshot().total_input,42);assert.equal(ledger.snapshot().output,6);assert.equal(ledger.snapshot().cost_microusd,null);
    }
  }
});

test('StepFun streams without dedicated usage retain terminal fallback and unknown optional counters', ()=>{
  const fallback=decode(frame({},'stop',{usage})+done);assert.equal(fallback.usage.length,1);assert.equal(fallback.usage[0]!.output,6);
  const unknown=decode(frame({},'stop',{usage:{prompt_tokens:42,completion_tokens:6,total_tokens:48}})+done);
  assert.equal(unknown.usage[0]!.cache_read,null);assert.equal(unknown.usage[0]!.reasoning,null);
  assert.deepEqual(decode(frame({},'stop')+done).usage,[]);
});

test('StepFun equal authoritative usage accepts cache aliases and metadata changes without double counting', ()=>{
  const alternate={prompt_tokens:42,completion_tokens:6,total_tokens:48,cached_tokens:32,completion_tokens_details:{reasoning_tokens:2},[sentinel]:sentinel};
  for(const summaries of [[usage,usage],[usage,alternate],[alternate,usage,alternate]]){
    let response:ReturnType<StepFunDecoder['finish']>|undefined;
    assert.doesNotThrow(()=>{response=decode(frame({},'stop')+summaries.map(dedicatedUsage).join('')+done);});
    assert.ok(response);assertProviderResponse(response);assert.equal(response.usage.length,1);
    assert.equal(response.usage[0]!.cache_read,32);assert.deepEqual(response.native_evidence?.usage,summaries.at(-1));
    assert.ok(!JSON.stringify(response.usage).includes(sentinel),'Normalized accounting must not carry provider metadata');
  }
});

test('StepFun conflicting authoritative usage exposes only fixed safe numeric diagnostics', ()=>{
  const numbers={input:42,output:6,total:48,cache_read:32,reasoning:2};
  const unknown={prompt_tokens:42,completion_tokens:6,total_tokens:48};
  const knownZero={...unknown,prompt_tokens_details:{cached_tokens:0},completion_tokens_details:{reasoning_tokens:0}};
  const unknownCache={...unknown,completion_tokens_details:{reasoning_tokens:2}},cacheZero={...unknownCache,cached_tokens:0};
  const unknownReasoning={...unknown,prompt_tokens_details:{cached_tokens:32}},reasoningZero={...unknownReasoning,completion_tokens_details:{reasoning_tokens:0}};
  const cases:[Record<string,unknown>,Record<string,unknown>,Record<string,number|null>,Record<string,number|null>][]=[
    [usage,{...usage,completion_tokens:7,total_tokens:49},numbers,{...numbers,output:7,total:49}],
    [usage,{...usage,prompt_tokens:43,total_tokens:49},numbers,{...numbers,input:43,total:49}],
    [usage,{...usage,prompt_tokens_details:{cached_tokens:31}},numbers,{...numbers,cache_read:31}],
    [usage,{...usage,completion_tokens_details:{reasoning_tokens:3}},numbers,{...numbers,reasoning:3}],
    [unknown,knownZero,{...numbers,cache_read:null,reasoning:null},{...numbers,cache_read:0,reasoning:0}],
    [knownZero,unknown,{...numbers,cache_read:0,reasoning:0},{...numbers,cache_read:null,reasoning:null}],
    [unknownCache,cacheZero,{...numbers,cache_read:null},{...numbers,cache_read:0}],
    [cacheZero,unknownCache,{...numbers,cache_read:0},{...numbers,cache_read:null}],
    [unknownReasoning,reasoningZero,{...numbers,reasoning:null},{...numbers,reasoning:0}],
    [reasoningZero,unknownReasoning,{...numbers,reasoning:0},{...numbers,reasoning:null}],
  ];
  for(const [previous,current,previousNumbers,currentNumbers] of cases){
    const wire=frame({},'stop')+dedicatedUsage({...previous,[sentinel]:sentinel})+dedicatedUsage({...current,annotation:sentinel})+done;
    assert.throws(()=>decode(wire),(error:unknown)=>{
      assert.ok(error instanceof QuizsError);assert.equal(error.errorClass,'PROVIDER_FORMAT');
      assert.deepEqual(error.details,{decoder_reason:'USAGE_CHANGED',decoder_frame:3,decoder_bytes:Buffer.byteLength(wire),
        decoder_usage_phase:'dedicated',decoder_usage_previous:previousNumbers,decoder_usage_current:currentNumbers});
      assert.ok(!JSON.stringify({message:error.message,details:error.details,stack:error.stack}).includes(sentinel));return true;
    });
  }
});

test('StepFun validates each candidate and authoritative usage before replacement or release', ()=>{
  const invalid=[{...usage,prompt_tokens:-1},{...usage,completion_tokens:6.5},{...usage,total_tokens:49},
    {...usage,prompt_tokens_details:{cached_tokens:43}},{...usage,cached_tokens:31},
    {...usage,completion_tokens_details:{reasoning_tokens:7}},{...usage,completion_tokens:1025,total_tokens:1067}];
  for(const [index,bad] of invalid.entries())for(const candidate of [true,false]){
    const wire=frame({},'stop',{usage:candidate?bad:usage})+dedicatedUsage(candidate?usage:bad)+done;
    assert.throws(()=>decode(wire),{errorClass:index===invalid.length-1?'OUTPUT_BOUND_VIOLATION':'PROVIDER_FORMAT'});
  }
});
