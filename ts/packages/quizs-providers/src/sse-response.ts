import { createParser } from 'eventsource-parser';
import type { EventSourceMessage, EventSourceParser } from 'eventsource-parser';
import { createSchemaValidator } from '@themis/quizs-contracts/schema';
import { parseJson } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { Thinking, UsageObservation } from '@themis/quizs-contracts';
import type { ProviderResponse } from '@themis/quizs-contracts/provider';
import { usageSchema } from './usage-schema.ts';

const ajv=createSchemaValidator();
const schemas={
  start:{type:'object',additionalProperties:false,required:['model'],properties:{model:{type:['string','null'],minLength:1,maxLength:256},thinking:{enum:['off','low','medium','high','xhigh','max',null]}}},
  text_delta:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string'}}},
  tool_call_delta:{type:'object',additionalProperties:false,required:['index','arguments'],properties:{index:{type:'integer',minimum:0,maximum:127},id:{type:'string',minLength:1,maxLength:128},name:{type:'string',minLength:1,maxLength:128},arguments:{type:'string'}}},
  usage:usageSchema,
  end:{type:'object',additionalProperties:false,required:['finish_reason'],properties:{finish_reason:{enum:['stop','tool_calls']}}},
};
const validators=new Map(Object.entries(schemas).map(([name,schema])=>[name,ajv.compile(schema)]));
const format=()=>new QuizsError('PROVIDER_FORMAT','Invalid or incomplete SSE response',4);

/** Parses only quizs.provider.sse.v1, a local synthetic protocol, not a vendor SDK format. */
export class SseResponseDecoder {
  private readonly decoder=new TextDecoder('utf-8',{fatal:true});
  private readonly parser:EventSourceParser;
  private readonly byteLimit:number;
  private bytes=0;
  private events=0;
  private started=false;
  private ended=false;
  private model:string|null=null;
  private thinking:Thinking|null=null;
  private texts:string[]=[];
  private usage:UsageObservation[]=[];
  private calls:{id:string;name:string;parts:string[]}[]=[];
  private trailingBreaks=0;
  private previousCR=false;
  constructor(byteLimit:number){
    this.byteLimit=byteLimit;
    this.parser=createParser({maxBufferSize:byteLimit,onEvent:event=>this.event(event),onError:error=>{
      if(error.type==='max-buffer-size-exceeded')throw new QuizsError('RESPONSE_TOO_LARGE','SSE buffer limit exceeded',4);
      throw format();
    }});
  }
  private event(event:EventSourceMessage):void {
    if(++this.events>4096)throw new QuizsError('RESPONSE_TOO_LARGE','SSE event count exceeded',4);
    if(this.ended)throw format();
    const name=event.event ?? '';
    const validate=validators.get(name);
    let data:unknown;
    try{data=parseJson(event.data);}catch{throw format();}
    if(!validate || !validate(data))throw format();
    const item=data as Record<string,unknown>;
    if(name==='start'){
      if(this.started)throw format();
      this.started=true;this.model=item.model as string|null;this.thinking=(item.thinking??null) as Thinking|null;return;
    }
    if(!this.started)throw format();
    if(name==='text_delta')this.texts.push(item.text as string);
    else if(name==='usage'){
      if(this.usage.length>=1024)throw new QuizsError('RESPONSE_TOO_LARGE','Usage observation count exceeded',4);
      this.usage.push(data as unknown as UsageObservation);
    }else if(name==='tool_call_delta'){
      const index=item.index as number;
      if(index>this.calls.length)throw format();
      if(index===this.calls.length){
        if(typeof item.id!=='string'||typeof item.name!=='string')throw format();
        this.calls.push({id:item.id,name:item.name,parts:[]});
      }
      const call=this.calls[index]!;
      if((item.id!==undefined && item.id!==call.id)||(item.name!==undefined && item.name!==call.name))throw format();
      call.parts.push(item.arguments as string);
    }else if(name==='end'){
      if((item.finish_reason==='tool_calls')!==(this.calls.length>0))throw format();
      this.ended=true;
    }
  }
  private feedText(text:string):void {
    for(const char of text){
      if(char==='\r'){this.trailingBreaks++;this.previousCR=true;}
      else if(char==='\n'){if(!this.previousCR)this.trailingBreaks++;this.previousCR=false;}
      else{this.trailingBreaks=0;this.previousCR=false;}
    }
    this.parser.feed(text);
  }
  feed(chunk:Uint8Array):void {
    this.bytes+=chunk.byteLength;
    if(this.bytes>this.byteLimit)throw new QuizsError('RESPONSE_TOO_LARGE','SSE response byte limit exceeded',4);
    try{this.feedText(this.decoder.decode(chunk,{stream:true}));}
    catch(error){if(error instanceof QuizsError)throw error;throw format();}
  }
  finish():ProviderResponse {
    try{this.feedText(this.decoder.decode());}catch(error){if(error instanceof QuizsError)throw error;throw format();}
    // Never flush a partial final frame as if a blank line had arrived.
    if(!this.started||!this.ended||this.trailingBreaks<2)throw format();
    return {model:this.model,thinking:this.thinking,text:this.texts.join(''),usage:this.usage,complete:true,
      tool_calls:this.calls.map(call=>({id:call.id,name:call.name,arguments:call.parts.join('')}))};
  }
}
