import {createParser} from 'eventsource-parser';
import type {EventSourceMessage,EventSourceParser} from 'eventsource-parser';
import {canonicalJson,digest,parseJson} from '@themis/quizs-base/encoding';
import {QuizsError} from '@themis/quizs-contracts';
import type {JsonObject,UsageObservation} from '@themis/quizs-contracts';
import type {ProviderResponse} from '@themis/quizs-contracts/provider';

type DecoderReason='SSE_SYNTAX'|'SSE_EVENT_TYPE'|'SSE_AFTER_DONE'|'SSE_BUFFER_LIMIT'|'EVENT_COUNT_LIMIT'|'RESPONSE_BYTE_LIMIT'|
  'JSON_SYNTAX'|'ENVELOPE_TYPE'|'RESPONSE_ID'|'MODEL_ID'|'IDENTITY_CHANGED'|'STREAM_ERROR'|
  'CHOICES_TYPE'|'CHOICES_COUNT'|'USAGE_BEFORE_FINISH'|'USAGE_MISSING'|'CHOICE_AFTER_FINISH'|'CHOICE_TYPE'|'CHOICE_INDEX'|
  'DELTA_TYPE'|'DELTA_EXTRA_FIELD'|'DELTA_ROLE'|'DELTA_NAME_TYPE'|'AUDIO_CONTENT'|'CONTENT_TYPE'|'REASONING_TYPE'|'REASONING_ALIAS_MISMATCH'|'REFUSAL_TYPE'|
  'TOOLS_TYPE'|'TOOLS_COUNT'|'TOOL_PART_TYPE'|'TOOL_PART_EXTRA_FIELD'|'TOOL_INDEX'|'TOOL_INDEX_ORDER'|
  'TOOL_FUNCTION_TYPE'|'TOOL_FUNCTION_EXTRA_FIELD'|'TOOL_FIRST_TYPE'|'TOOL_ID'|'TOOL_ID_CHANGED'|'TOOL_TYPE_CHANGED'|
  'TOOL_NAME_TYPE'|'TOOL_NAME_LIMIT'|'TOOL_ARGUMENTS_TYPE'|'FINISH_REASON'|'TOOL_FINISH_MISMATCH'|'TOOL_DUPLICATE_ID'|'TOOL_NAME'|
  'USAGE_TYPE'|'USAGE_INPUT_COUNT'|'USAGE_OUTPUT_COUNT'|'USAGE_TOTAL_COUNT'|'USAGE_TOTAL_CONFLICT'|
  'USAGE_INPUT_DETAILS_TYPE'|'USAGE_OUTPUT_DETAILS_TYPE'|'USAGE_CACHE_COUNT'|'USAGE_CACHE_EXCEEDS_INPUT'|'USAGE_CACHE_CONFLICT'|'USAGE_CACHE_SPLIT'|'FINISH_INTERRUPTED'|
  'USAGE_REASONING_COUNT'|'USAGE_REASONING_EXCEEDS_OUTPUT'|'OUTPUT_USAGE_LIMIT'|'USAGE_CHANGED'|
  'DONE_BEFORE_FINISH'|'MISSING_DONE'|'MISSING_FINISH'|'MISSING_ID'|'INCOMPLETE_SSE_TAIL'|'UTF8'|'DECODER_INTERNAL';
// Reasons are compile-time literals. Never interpolate response values, unknown keys or parser errors.
const failure=(errorClass:string,message:string,reason:DecoderReason)=>new QuizsError(errorClass,message,4,{decoder_reason:reason});
const format=(reason:DecoderReason)=>failure('PROVIDER_FORMAT','Invalid or incomplete Chat Completions stream',reason);
function object(value:unknown,reason:DecoderReason):JsonObject {if(!value||typeof value!=='object'||Array.isArray(value))throw format(reason);return value as JsonObject;}
function count(value:unknown,reason:DecoderReason):number {if(!Number.isSafeInteger(value)||(value as number)<0)throw format(reason);return value as number;}
function id(value:unknown,reason:DecoderReason):string {if(typeof value!=='string'||value.length<1||value.length>128)throw format(reason);return value;}
function only(value:JsonObject,keys:string[],reason:DecoderReason):void {if(Object.keys(value).some(key=>!keys.includes(key)))throw format(reason);}
type UsageCounts={input:number;output:number;total:number;cache_read:number|null;reasoning:number|null};
type DecoderOptions={bindingDigest:string;byteLimit:number;outputLimitTokens:number;dialect?:'stepfun'|'deepseek'|'minimax'|'glm'};
const PROTOCOLS={stepfun:'stepfun.chat.v1',deepseek:'deepseek.chat.v1',minimax:'minimax.chat.v1',glm:'glm.chat.v1'} as const;

/** Qualified for Step Plan and, with dialect 'deepseek', 'minimax' or 'glm', those providers' documented streams; not a general "OpenAI-compatible" protocol claim. */
export class StepFunDecoder {
  private readonly utf8=new TextDecoder('utf-8',{fatal:true});
  private readonly parser:EventSourceParser;
  private readonly options:DecoderOptions;
  private bytes=0;private events=0;private breaks=0;private cr=false;private done=false;
  private responseId:string|null=null;private model:string|null=null;private finishReason:string|null=null;
  private texts:string[]=[];private reasoning:string[]=[];private hasReasoning=false;private refusal=false;
  private calls:{id:string;name:string;parts:string[]}[]=[];
  private finalUsage:JsonObject|null=null;
  private finalUsageCounts:UsageCounts|null=null;private usageIsAuthoritative=false;
  constructor(options:DecoderOptions){
    if(!/^[a-f0-9]{64}$/.test(options.bindingDigest)||!Number.isSafeInteger(options.byteLimit)||options.byteLimit<1||options.byteLimit>8388608||
      !Number.isSafeInteger(options.outputLimitTokens)||options.outputLimitTokens<1||options.outputLimitTokens>64000)throw new QuizsError('USAGE','Invalid stream decoder limits',2);
    this.options={...options};
    this.parser=createParser({maxBufferSize:options.byteLimit,onEvent:event=>this.event(event),onError:error=>{
      if(error.type==='max-buffer-size-exceeded')throw failure('RESPONSE_TOO_LARGE','Stream frame buffer exceeded','SSE_BUFFER_LIMIT');throw format('SSE_SYNTAX');
    }});
  }
  private final(value:unknown,authoritative:boolean):void {
    const raw=object(value,'USAGE_TYPE'),input=count(raw.prompt_tokens,'USAGE_INPUT_COUNT'),output=count(raw.completion_tokens,'USAGE_OUTPUT_COUNT'),total=count(raw.total_tokens,'USAGE_TOTAL_COUNT');
    if(!Number.isSafeInteger(input+output)||input+output!==total)throw format('USAGE_TOTAL_CONFLICT');
    const details=raw.prompt_tokens_details==null?null:object(raw.prompt_tokens_details,'USAGE_INPUT_DETAILS_TYPE');
    const outputDetails=raw.completion_tokens_details==null?null:object(raw.completion_tokens_details,'USAGE_OUTPUT_DETAILS_TYPE');
    const cached=details?.cached_tokens??raw.cached_tokens;
    let cacheRead=cached==null?null:count(cached,'USAGE_CACHE_COUNT');
    if(this.options.dialect==='deepseek'){
      // DeepSeek documents prompt_tokens as exactly hit + miss, and cached_tokens as the same count as the hits.
      const hit=count(raw.prompt_cache_hit_tokens,'USAGE_CACHE_COUNT'),miss=count(raw.prompt_cache_miss_tokens,'USAGE_CACHE_COUNT');
      if(hit+miss!==input)throw format('USAGE_CACHE_SPLIT');
      if(cacheRead!==null&&cacheRead!==hit)throw format('USAGE_CACHE_CONFLICT');
      cacheRead=hit;
    }
    if(cacheRead!==null&&cacheRead>input)throw format('USAGE_CACHE_EXCEEDS_INPUT');
    if(details?.cached_tokens!=null&&raw.cached_tokens!=null&&details.cached_tokens!==raw.cached_tokens)throw format('USAGE_CACHE_CONFLICT');
    const reasoning=outputDetails?.reasoning_tokens==null?null:count(outputDetails.reasoning_tokens,'USAGE_REASONING_COUNT');
    if(reasoning!==null&&reasoning>output)throw format('USAGE_REASONING_EXCEEDS_OUTPUT');
    if(output>this.options.outputLimitTokens)throw failure('OUTPUT_BOUND_VIOLATION','Provider usage exceeds requested output token limit','OUTPUT_USAGE_LIMIT');
    const counts:UsageCounts={input,output,total,cache_read:cacheRead,reasoning};
    // Step-Code takes the latest usage snapshot. We apply OpenAI's include_usage
    // distinction: the dedicated empty-choice summary outranks the terminal candidate.
    // This compatibility rule is not a new formal StepFun protocol guarantee.
    // Duplicate dedicated snapshots must agree on interpreted counts, not opaque metadata.
    if(authoritative&&this.usageIsAuthoritative&&this.finalUsageCounts!==null&&canonicalJson(this.finalUsageCounts)!==canonicalJson(counts)){
      const error=format('USAGE_CHANGED');
      error.details.decoder_usage_previous=this.finalUsageCounts;error.details.decoder_usage_current=counts;
      throw error;
    }
    this.finalUsage=raw;this.finalUsageCounts=counts;this.usageIsAuthoritative=authoritative;
  }
  private event(event:EventSourceMessage):void {
    if(++this.events>65536)throw failure('RESPONSE_TOO_LARGE','Stream event count exceeded','EVENT_COUNT_LIMIT');
    if(this.done)throw format('SSE_AFTER_DONE');
    if(event.event&&event.event!=='message')throw format('SSE_EVENT_TYPE');
    if(event.data==='[DONE]'){
      if(this.finishReason===null)throw format('DONE_BEFORE_FINISH');this.done=true;return;
    }
    let decoded:unknown;try{decoded=parseJson(event.data,this.options.byteLimit);}catch{throw format('JSON_SYNTAX');}
    const raw=object(decoded,'ENVELOPE_TYPE');
    if(raw.error!==undefined)throw failure('UPSTREAM','Provider returned a stream error','STREAM_ERROR');
    // MiniMax reports body-level failures in base_resp; status_code 0 is success.
    if(this.options.dialect==='minimax'&&raw.base_resp!=null&&object(raw.base_resp,'STREAM_ERROR').status_code!==0)throw failure('UPSTREAM','Provider returned a stream error','STREAM_ERROR');
    const responseId=id(raw.id,'RESPONSE_ID'),model=raw.model==null?null:id(raw.model,'MODEL_ID');
    if(this.responseId!==null&&(this.responseId!==responseId||this.model!==model))throw format('IDENTITY_CHANGED');
    this.responseId=responseId;this.model=model;
    if(!Array.isArray(raw.choices))throw format('CHOICES_TYPE');
    if(raw.choices.length>1)throw format('CHOICES_COUNT');
    if(raw.choices.length===0){
      if(this.finishReason===null)throw format('USAGE_BEFORE_FINISH');
      if(raw.usage==null)throw format('USAGE_MISSING');this.final(raw.usage,true);return;
    }
    if(this.finishReason!==null)throw format('CHOICE_AFTER_FINISH');
    const choice=object(raw.choices[0],'CHOICE_TYPE');if(choice.index!==0)throw format('CHOICE_INDEX');
    const delta=object(choice.delta,'DELTA_TYPE');
    only(delta,['role','content','reasoning','reasoning_content','tool_calls','refusal',...(this.options.dialect==='minimax'?['name','audio_content']:[])],'DELTA_EXTRA_FIELD');
    // MiniMax's documented chunks carry a speaker name and an always-empty audio field; non-empty audio would be content this decoder drops.
    if(delta.name!=null&&typeof delta.name!=='string')throw format('DELTA_NAME_TYPE');
    if(delta.audio_content!=null&&delta.audio_content!=='')throw format('AUDIO_CONTENT');
    if(delta.role!==undefined&&delta.role!==''&&delta.role!=='assistant')throw format('DELTA_ROLE');
    if(delta.content!=null){if(typeof delta.content!=='string')throw format('CONTENT_TYPE');this.texts.push(delta.content);}
    // The official StepFun stream returns identical aliases. Preserve the requested
    // deepseek-style state once; contradictory aliases cannot be silently discarded.
    if(delta.reasoning!==undefined){
      if(typeof delta.reasoning!=='string')throw format('REASONING_TYPE');
      if(delta.reasoning!==delta.reasoning_content)throw format('REASONING_ALIAS_MISMATCH');
    }
    if(delta.reasoning_content!=null){if(typeof delta.reasoning_content!=='string')throw format('REASONING_TYPE');this.hasReasoning=true;this.reasoning.push(delta.reasoning_content);}
    if(delta.refusal!=null){if(typeof delta.refusal!=='string')throw format('REFUSAL_TYPE');if(delta.refusal)this.refusal=true;}
    if(delta.tool_calls!==undefined){
      if(!Array.isArray(delta.tool_calls))throw format('TOOLS_TYPE');
      if(delta.tool_calls.length>128)throw format('TOOLS_COUNT');
      for(const value of delta.tool_calls){
        const part=object(value,'TOOL_PART_TYPE');only(part,['index','id','type','function'],'TOOL_PART_EXTRA_FIELD');
        const index=count(part.index,'TOOL_INDEX');if(index>this.calls.length||index>=128)throw format('TOOL_INDEX_ORDER');
        // The official Step-Code consumer keeps established calls by index and treats
        // empty metadata as placeholders. A new call still needs its complete identity.
        const fn:JsonObject=part.function===undefined&&index<this.calls.length?{}:object(part.function,'TOOL_FUNCTION_TYPE');
        only(fn,['name','arguments'],'TOOL_FUNCTION_EXTRA_FIELD');
        if(index===this.calls.length){
          if(part.type!=='function')throw format('TOOL_FIRST_TYPE');this.calls.push({id:id(part.id,'TOOL_ID'),name:'',parts:[]});
        }
        const call=this.calls[index]!;
        if(part.id!==undefined&&part.id!==''&&part.id!==call.id)throw format('TOOL_ID_CHANGED');
        if(part.type!==undefined&&part.type!==''&&part.type!=='function')throw format('TOOL_TYPE_CHANGED');
        if(fn.name!==undefined){if(typeof fn.name!=='string')throw format('TOOL_NAME_TYPE');call.name+=fn.name;if(call.name.length>128)throw format('TOOL_NAME_LIMIT');}
        if(fn.arguments!==undefined){if(typeof fn.arguments!=='string')throw format('TOOL_ARGUMENTS_TYPE');call.parts.push(fn.arguments);}
      }
    }
    if(choice.finish_reason!=null&&choice.finish_reason!==''){
      if(this.options.dialect==='deepseek'&&['insufficient_system_resource','aborted'].includes(choice.finish_reason as string)){
        throw failure('UPSTREAM','Provider interrupted the response','FINISH_INTERRUPTED');
      }
      // GLM documents network_error as an interrupted generation, sensitive as filtered content and model_context_window_exceeded as
      // a stop at the context bound.
      if(this.options.dialect==='glm'&&choice.finish_reason==='network_error')throw failure('UPSTREAM','Provider interrupted the response','FINISH_INTERRUPTED');
      if(!['stop','tool_calls','length','content_filter',...(this.options.dialect==='glm'?['sensitive','model_context_window_exceeded']:[])]
        .includes(choice.finish_reason as string))throw format('FINISH_REASON');
      this.finishReason=choice.finish_reason as string;
      if(raw.usage!=null)this.final(raw.usage,false);
    }
    // Intermediate usage may contain a zero placeholder. It is not an independently billable delta or a final total.
  }
  private text(value:string):void {
    for(const char of value){if(char==='\r'){this.breaks++;this.cr=true;}else if(char==='\n'){if(!this.cr)this.breaks++;this.cr=false;}else{this.breaks=0;this.cr=false;}}
    this.parser.feed(value);
  }
  private decodeUtf8(chunk?:Uint8Array,stream=false):string {
    try{return this.utf8.decode(chunk,{stream});}catch{throw format('UTF8');}
  }
  private diagnostic(error:unknown):QuizsError {
    const known=error instanceof QuizsError?error:format('DECODER_INTERNAL');
    if(typeof known.details.decoder_reason!=='string')return known;
    const details:JsonObject={decoder_reason:known.details.decoder_reason,decoder_frame:this.events,decoder_bytes:this.bytes};
    if(known.details.decoder_reason==='USAGE_CHANGED'){
      // These projections are constructed only after complete safe-integer validation.
      // No provider metadata, unknown key or text is copied into the public diagnostic.
      details.decoder_usage_phase='dedicated';details.decoder_usage_previous=known.details.decoder_usage_previous;
      details.decoder_usage_current=known.details.decoder_usage_current;
    }
    return new QuizsError(known.errorClass,known.message,known.exitCode,details);
  }
  feed(chunk:Uint8Array):void {
    this.bytes+=chunk.byteLength;
    try{
      if(this.bytes>this.options.byteLimit)throw failure('RESPONSE_TOO_LARGE','Stream response exceeds byte limit','RESPONSE_BYTE_LIMIT');
      this.text(this.decodeUtf8(chunk,true));
    }catch(error){throw this.diagnostic(error);}
  }
  finish():ProviderResponse {
    try{this.text(this.decodeUtf8());return this.response();}catch(error){throw this.diagnostic(error);}
  }
  private response():ProviderResponse {
    if(!this.done)throw format('MISSING_DONE');
    if(this.finishReason===null)throw format('MISSING_FINISH');
    if(this.responseId===null)throw format('MISSING_ID');
    if(this.breaks<2)throw format('INCOMPLETE_SSE_TAIL');
    const usage:UsageObservation[]=[],raw=this.finalUsage,counts=this.finalUsageCounts;
    // DeepSeek documents usage on the last chunk of every stream; its absence is a truncated or foreign stream.
    if((this.options.dialect==='deepseek'||this.options.dialect==='minimax'||this.options.dialect==='glm')&&!counts)throw format('USAGE_MISSING');
    if(raw&&counts){
      usage.push({observation_id:digest('stepfun-final-usage',{id:this.responseId,raw}),counter_epoch:this.responseId,mode:'final',
        total_input:counts.input,output:counts.output,cache_read:counts.cache_read,cache_write:null,reasoning:counts.reasoning,cost_microusd:null});
    }
    const base={model:this.model,thinking:null,text:this.texts.join(''),complete:true,usage,
      native_evidence:{response_id:this.responseId,model:this.model,finish_reason:this.finishReason,usage:raw}};
    if(this.refusal||this.finishReason==='content_filter'||this.finishReason==='sensitive')return {...base,tool_calls:[],error:{class:'REFUSAL'}};
    if(this.finishReason==='length')return {...base,tool_calls:[],error:{class:'UPSTREAM',provider_code:'OUTPUT_TOKEN_LIMIT'}};
    if(this.finishReason==='model_context_window_exceeded')return {...base,tool_calls:[],error:{class:'UPSTREAM',provider_code:'CONTEXT_WINDOW_LIMIT'}};
    if((this.finishReason==='tool_calls')!==(this.calls.length>0))throw format('TOOL_FINISH_MISMATCH');
    if(new Set(this.calls.map(call=>call.id)).size!==this.calls.length)throw format('TOOL_DUPLICATE_ID');
    const calls=this.calls.map(call=>({id:call.id,name:id(call.name,'TOOL_NAME'),arguments:call.parts.join('')}));
    const message={role:'assistant',content:base.text,...(this.hasReasoning?{reasoning_content:this.reasoning.join('')}:{}),
      ...(calls.length?{tool_calls:calls.map(call=>({id:call.id,type:'function',function:{name:call.name,arguments:call.arguments}}))}:{})};
    return {...base,tool_calls:calls,continuation:{binding_digest:this.options.bindingDigest,
      protocol:PROTOCOLS[this.options.dialect??'stepfun'],message}};
  }
}
