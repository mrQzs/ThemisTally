import {createHash} from 'node:crypto';
import {canonicalJson} from '@themis/quizs-base/encoding';
import {QuizsError} from '@themis/quizs-contracts';
import type {SessionStore} from '@themis/quizs-base/store';

// E-13 separates the limits: raw bytes kept as the object, the summary returned to the model, and the whole envelope.
// Context admission stays with the turn's max_input_bytes. 32 KiB is the baseline summary still to be bound to the kernel.
export interface OutputLimits {raw_bytes:number;summary_bytes:number;envelope_bytes:number}
export const DEFAULT_OUTPUT_LIMITS:OutputLimits={raw_bytes:2*1024*1024,summary_bytes:32*1024,envelope_bytes:36*1024};
type Stream='stdout'|'stderr';
export interface StreamSummary {
  total_bytes:number;captured_bytes:number;sha256:string;head:string;tail:string;omitted_code_points:number;truncated:boolean;lossy:boolean;
}
export interface OutputEnvelope {
  schema_version:'quizs.command-output.v1';limits:OutputLimits;object_ref:string;raw_truncated:boolean;stdout:StreamSummary;stderr:StreamSummary;
}

export function validateOutputLimits(limits:OutputLimits,maxObjectBytes:number):void {
  for(const key of ['raw_bytes','summary_bytes','envelope_bytes'] as const)
    if(!Number.isSafeInteger(limits[key])||limits[key]<1)throw new QuizsError('USAGE',`Invalid output limit ${key}`,2);
  // The object holds both streams, base64 in the worst case.
  if(Math.ceil(limits.raw_bytes/3)*4+4096>maxObjectBytes)throw new QuizsError('USAGE','Raw output limit does not fit one stored object',2);
  if(limits.summary_bytes+2048>limits.envelope_bytes)throw new QuizsError('USAGE','The envelope must hold the summary and its fields',2);
}

export class OutputCapture {
  readonly #limits:OutputLimits;
  readonly #chunks:Record<Stream,Buffer[]>={stdout:[],stderr:[]};
  readonly #seen:Record<Stream,number>={stdout:0,stderr:0};
  #kept=0;
  constructor(limits:OutputLimits){this.#limits=limits;}
  get overflowed():boolean {return this.#seen.stdout+this.#seen.stderr>this.#limits.raw_bytes;}
  // Returns 'stop' once both streams together pass the raw limit; the caller must then end the process.
  push(stream:Stream,chunk:Buffer):'continue'|'stop' {
    this.#seen[stream]+=chunk.length;
    const room=this.#limits.raw_bytes-this.#kept;
    if(room>0){const kept=chunk.subarray(0,room);this.#chunks[stream].push(kept);this.#kept+=kept.length;}
    return this.overflowed?'stop':'continue';
  }
  // Publishes the captured bytes as one object only after the complete content passed the secret boundary.
  publish(store:SessionStore):OutputEnvelope {
    const bytes={stdout:Buffer.concat(this.#chunks.stdout),stderr:Buffer.concat(this.#chunks.stderr)};
    const text={stdout:lossyText(bytes.stdout),stderr:lossyText(bytes.stderr)};
    store.secrets.assertSafe([text.stdout,text.stderr]);
    const object=canonicalJson({schema_version:'quizs.command-output-object.v1',stdout:encodeStream(bytes.stdout,text.stdout),stderr:encodeStream(bytes.stderr,text.stderr)});
    const objectRef=store.putObject(object);
    const budgets=splitBudget(this.#limits.summary_bytes,escapedSize(text.stdout),escapedSize(text.stderr));
    const envelope:OutputEnvelope={schema_version:'quizs.command-output.v1',limits:{...this.#limits},object_ref:objectRef,raw_truncated:this.overflowed,
      stdout:summarize(bytes.stdout,text.stdout,this.#seen.stdout,budgets[0]),stderr:summarize(bytes.stderr,text.stderr,this.#seen.stderr,budgets[1])};
    if(Buffer.byteLength(canonicalJson(envelope))>this.#limits.envelope_bytes)throw new QuizsError('OUTPUT_ENVELOPE','Output envelope exceeds its limit');
    return envelope;
  }
}

function lossyText(bytes:Buffer):string {return new TextDecoder('utf-8',{fatal:false,ignoreBOM:true}).decode(bytes);}
// Exact bytes survive either way; text is used only when it is the exact UTF-8 and not larger than base64 once escaped.
function encodeStream(bytes:Buffer,text:string):{encoding:'utf8'|'base64';data:string} {
  return Buffer.from(text,'utf8').equals(bytes)&&escapedSize(text)<=Math.ceil(bytes.length/3)*4?{encoding:'utf8',data:text}:{encoding:'base64',data:bytes.toString('base64')};
}
// Half of the budget each; space one stream does not need goes to the other.
function splitBudget(total:number,stdout:number,stderr:number):[number,number] {
  const first=Math.min(stdout,Math.max(Math.floor(total/2),total-stderr));
  return [first,Math.min(stderr,total-first)];
}
function summarize(bytes:Buffer,text:string,seen:number,budget:number):StreamSummary {
  const base={total_bytes:seen,captured_bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),lossy:!Buffer.from(text,'utf8').equals(bytes)};
  if(escapedSize(text)<=budget)return {...base,head:text,tail:'',omitted_code_points:0,truncated:seen>bytes.length};
  // Cuts fall between code points and are measured as escaped JSON, so the envelope bound holds for any content.
  const half=Math.floor(budget/2);
  let head=0,used=0;
  while(head<text.length){
    const point=String.fromCodePoint(text.codePointAt(head)!),size=escapedSize(point);
    if(used+size>half)break;
    used+=size;head+=point.length;
  }
  let tail=text.length;used=0;
  while(tail>head){
    // Decoded text is well formed, so a low surrogate always closes a pair.
    const low=text.charCodeAt(tail-1),start=low>=0xdc00&&low<=0xdfff?tail-2:tail-1,size=escapedSize(text.slice(start,tail));
    if(used+size>budget-half)break;
    used+=size;tail=start;
  }
  let omitted=0;
  for(let at=head;at<tail;at+=text.codePointAt(at)!>0xffff?2:1)omitted++;
  return {...base,head:text.slice(0,head),tail:text.slice(tail),omitted_code_points:omitted,truncated:true};
}
function escapedSize(text:string):number {return Buffer.byteLength(JSON.stringify(text))-2;}
