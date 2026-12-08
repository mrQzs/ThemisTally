import {posix} from 'node:path';
import {createSchemaValidator} from '@themis/quizs-contracts/schema';
import {canonicalJson,parseJson} from '@themis/quizs-base/encoding';
import {QuizsError} from '@themis/quizs-contracts';
import type {ToolCall,ToolDefinition} from '@themis/quizs-contracts';
import type {LoadedGitSnapshot} from './git-snapshot.ts';

export interface ReadOnlyArguments {path?:string;offset?:number;limit?:number;pattern?:string;glob?:string;ignoreCase?:boolean;literal?:boolean;context?:number}
export interface ReadOnlyValidatedCall {call:ToolCall;args:ReadOnlyArguments;definition:ToolDefinition;path:string}
export type ReadOnlyRecoverableReason='INVALID_REGEX'|'PATH_ABSENT'|'ARGUMENT_SCHEMA';
export interface ReadOnlyRejectedCall {call:ToolCall;args:ReadOnlyArguments;path:string;reason:ReadOnlyRecoverableReason|'BATCH_REJECTED';feedback:string;field?:string|null}
export type ReadOnlyBatch = {kind:'admitted';calls:ReadOnlyValidatedCall[]} | {kind:'rejected';calls:ReadOnlyRejectedCall[]};
const OUTPUT_BYTES=65536;
const pathProperty={type:'string',minLength:1,maxLength:1024,description:"Relative POSIX path within the frozen Git snapshot. Use '.' for its root. Do not prepend the process cwd or use an absolute path, drive letter, backslash, or parent traversal."};
const limitProperty={type:'integer',minimum:1,maximum:2000};
const definitions:ToolDefinition[]=[
  {name:'read',effect:'read',description:'Read frozen Git text with 1-based line offset and line limit (default 2000). Original newlines are preserved. Output is bounded to 64 KiB on whole lines; next_offset is the line to continue from, or null at the end. A single line longer than the bound is clipped and marked line_clipped.',schema:{type:'object',properties:{path:pathProperty,offset:{type:'integer',minimum:1,maximum:4194305},limit:limitProperty},required:['path'],additionalProperties:false}},
  {name:'grep',effect:'read',description:'Search frozen Git text using ECMAScript regex or literal matching, optional case folding and relative glob. Return sorted paths and 1-based line numbers with bounded context.',schema:{type:'object',properties:{pattern:{type:'string',minLength:1,maxLength:4096},path:pathProperty,glob:{type:'string',minLength:1,maxLength:1024},ignoreCase:{type:'boolean'},literal:{type:'boolean'},context:{type:'integer',minimum:0,maximum:20},limit:limitProperty},required:['pattern'],additionalProperties:false}},
  {name:'find',effect:'read',description:'Find selected frozen Git file paths using a relative POSIX glob, sorted by path. Glob semantics use Node path.posix.matchesGlob.',schema:{type:'object',properties:{pattern:{type:'string',minLength:1,maxLength:1024},path:pathProperty,limit:limitProperty},required:['pattern'],additionalProperties:false}},
  {name:'ls',effect:'read',description:'List immediate selected frozen Git files and directories, sorted by name.',schema:{type:'object',properties:{path:pathProperty,limit:limitProperty},additionalProperties:false}},
];
const ajv=createSchemaValidator();
const validators=new Map(definitions.map(d=>[d.name,ajv.compile(d.schema)]));

export function readOnlyToolDefinitions(names:string[]):ToolDefinition[] {
  if(!Array.isArray(names)||names.length>4||new Set(names).size!==names.length)throw new QuizsError('USAGE','Invalid read-only tool selection',2);
  return [...names].sort().map(name=>{
    const definition=definitions.find(d=>d.name===name);
    if(!definition)throw new QuizsError('UNSUPPORTED_TOOL','Only read, grep, find and ls are supported',2);
    return structuredClone(definition);
  });
}

export function preflightReadOnly(calls:ToolCall[],approved:ToolDefinition[],snapshot:LoadedGitSnapshot,usedIds:Set<string>):ReadOnlyValidatedCall[] {
  const batch=classifyReadOnlyBatch(calls,approved,snapshot,usedIds);
  if(batch.kind==='admitted')return batch.calls;
  const first=batch.calls.find(item=>item.reason!=='BATCH_REJECTED')!;
  if(first.reason==='PATH_ABSENT')throw new QuizsError('TOOL_ERROR','Selected path is absent',4);
  if(first.reason==='ARGUMENT_SCHEMA')formatError('Tool arguments do not match schema','ARGUMENT_SCHEMA',first.call.name);
  formatError('Invalid ECMAScript regex','INVALID_REGEX');
}

export function classifyReadOnlyBatch(calls:ToolCall[],approved:ToolDefinition[],snapshot:LoadedGitSnapshot,usedIds:Set<string>):ReadOnlyBatch {
  if(!Array.isArray(calls)||calls.length>256)formatError('Tool batch is too large','TOOL_BATCH_LIMIT');
  const ids=new Set<string>(),recoverable=new Map<string,ReadOnlyRecoverableReason>(),fields=new Map<string,string|null>();
  const checked=calls.map(call=>{
    if(!call||typeof call.id!=='string'||!call.id||call.id.length>256||ids.has(call.id)||usedIds.has(call.id))formatError('Invalid or duplicate tool call id','TOOL_CALL_ID');
    ids.add(call.id);
    const definition=definitions.find(d=>d.name===call.name);
    if(!definition||!approved.some(d=>d.name===call.name&&d.effect==='read'))throw new QuizsError('POLICY','Tool was not authorized',6,{call_id:call.id,tool_name:call.name});
    if(typeof call.arguments!=='string'||Buffer.byteLength(call.arguments)>65536)formatError('Tool arguments exceed input limit','ARGUMENTS_TOO_LARGE',call.name);
    let args:unknown;
    try{args=parseJson(call.arguments);}catch{formatError('Invalid tool argument JSON','INVALID_ARGUMENT_JSON',call.name);}
    const validator=validators.get(call.name)!;
    if(!validator(args)){
      // A provider's argument-shape defect recovers like an invalid regex: nothing runs and the model sees the failing field
      // (the first ajv error: a missing or an extra property by name, otherwise the top-level property of the bad value).
      const error=(validator as {errors?:{instancePath?:string;params?:{missingProperty?:string;additionalProperty?:string}}[]}).errors?.[0];
      const field=error?.params?.missingProperty??error?.params?.additionalProperty??((error?.instancePath??'').replace(/^\//u,'').split('/')[0]||null);
      // Cut to 64 UTF-16 units without splitting a surrogate pair: canonical JSON refuses a lone surrogate (TT M18).
      recoverable.set(call.id,'ARGUMENT_SCHEMA');fields.set(call.id,typeof field==='string'?field.slice(0,64).replace(/[\uD800-\uDBFF]$/u,''):null);
      return {call:{...call},args:args as ReadOnlyArguments,definition:structuredClone(definition),path:'.'};
    }
    const typed=args as ReadOnlyArguments;
    const path=typed.path??'.';validatePath(path,false);
    if(typed.glob!==undefined)validatePath(typed.glob,true);
    if(call.name==='find')validatePath(typed.pattern!,true);
    if(call.name==='read') {
      if(!Object.hasOwn(snapshot.files,path))recoverable.set(call.id,'PATH_ABSENT');
    } else if(call.name==='ls'||call.name==='find') {
      if(path!=='.'&&!Object.keys(snapshot.files).some(p=>p.startsWith(`${path}/`)))recoverable.set(call.id,'PATH_ABSENT');
    } else if(path!=='.'&&!Object.hasOwn(snapshot.files,path)&&!Object.keys(snapshot.files).some(p=>p.startsWith(`${path}/`))) {
      recoverable.set(call.id,'PATH_ABSENT');
    } else if(!typed.literal)try{new RegExp(typed.pattern!,typed.ignoreCase?'iu':'u');}catch{recoverable.set(call.id,'INVALID_REGEX');}
    return {call:{...call},args:typed,definition:structuredClone(definition),path};
  });
  // A regex, argument-shape or absent-path error may recover only after every other call has passed the hard admission checks.
  if(recoverable.size===0)return {kind:'admitted',calls:checked};
  return {kind:'rejected',calls:checked.map(({call,args,path})=>{
    const reason=recoverable.get(call.id)??'BATCH_REJECTED';
    const errorClass=reason==='INVALID_REGEX'||reason==='ARGUMENT_SCHEMA'?'PROVIDER_FORMAT':reason==='PATH_ABSENT'?'TOOL_ERROR':'BATCH_REJECTED';
    if(reason!=='ARGUMENT_SCHEMA')return {call,args,path,reason,feedback:canonicalJson({error_class:errorClass,reason,effect_status:'not_started'})};
    const field=fields.get(call.id)??null;
    return {call,args,path,reason,field,feedback:canonicalJson({error_class:errorClass,reason,...(field!==null?{field}:{}),effect_status:'not_started',
      guidance:'Resend this tool call with arguments that satisfy its schema. Nothing was executed and no argument was corrected.'})};
  })};
}

export function executeReadOnly(call:ReadOnlyValidatedCall,snapshot:LoadedGitSnapshot):string {
  const {args,path}=call;
  const limit=args.limit??200;
  switch(call.call.name) {
    case 'read': {
      const text=snapshot.files[path];
      if(text===undefined)throw new QuizsError('TOOL_ERROR','Selected file is absent',4);
      return canonicalJson(paginateRead(text,path,args.offset,args.limit));
    }
    case 'grep':return grep(call,snapshot,limit);
    case 'find': {
      const paths=Object.keys(snapshot.files).filter(p=>within(path,p)&&posix.matchesGlob(path==='.'?p:p.slice(path.length+1),args.pattern!)).sort();
      return boundedList('paths',paths,limit,{total:paths.length});
    }
    case 'ls': {
      const entries=new Map<string,'file'|'directory'>();
      for(const p of Object.keys(snapshot.files))if(within(path,p)) {
        const relative=path==='.'?p:p.slice(path.length+1),slash=relative.indexOf('/');
        entries.set(slash<0?relative:relative.slice(0,slash),slash<0?'file':'directory');
      }
      const result=[...entries].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,type])=>({name,type}));
      return boundedList('entries',result,limit,{total:result.length});
    }
    default:throw new QuizsError('POLICY','Tool was not authorized',6);
  }
}

function grep(call:ReadOnlyValidatedCall,snapshot:LoadedGitSnapshot,limit:number):string {
  const {args,path}=call;
  const regex=args.literal?null:new RegExp(args.pattern!,args.ignoreCase?'iu':'u');
  const needle=args.ignoreCase?args.pattern!.toLocaleLowerCase('und'):args.pattern!;
  const matches:unknown[]=[];
  const paths=Object.keys(snapshot.files).filter(p=>(p===path||within(path,p))&&(!args.glob||posix.matchesGlob(path==='.'||p===path?p:p.slice(path.length+1),args.glob))).sort();
  const source_bytes=paths.reduce((sum,p)=>sum+Buffer.byteLength(snapshot.files[p]!),0);
  let truncated=false;
  outer:for(const p of paths) {
    const lines=rawLines(snapshot.files[p]!).map(s=>s.replace(/\r?\n$/u,''));
    for(let i=0;i<lines.length;i++) {
      const text=lines[i]!;
      const matched=regex?regex.test(text):(args.ignoreCase?text.toLocaleLowerCase('und'):text).includes(needle);
      if(!matched)continue;
      if(matches.length>=limit){truncated=true;break outer;}
      const context=args.context??0;
      const before=lines.slice(Math.max(0,i-context),i).map((text,j)=>({line:Math.max(0,i-context)+j+1,text:clip(text,2048)}));
      const after=lines.slice(i+1,i+1+context).map((text,j)=>({line:i+j+2,text:clip(text,2048)}));
      const clipped=clip(text,8192);
      if(clipped!==text||before.some((x,j)=>x.text!==lines[Math.max(0,i-context)+j])||after.some((x,j)=>x.text!==lines[i+j+1]))truncated=true;
      matches.push({path:p,line:i+1,text:clipped,before,after});
      if(Buffer.byteLength(canonicalJson({matches,source_bytes,truncated}))>OUTPUT_BYTES){matches.pop();truncated=true;break outer;}
    }
  }
  return canonicalJson({matches,source_bytes,truncated});
}
// Shared read pagination (Pi's native read page): the 2000-line default, the 64 KiB whole-line
// bound, and the marked clip for a single over-bound line. The live worktree read adds its
// observed version on top of exactly this page shape.
export function paginateRead(text:string,path:string,offsetArg?:number,limitArg?:number):Record<string,unknown> {
  const lines=rawLines(text),offset=offsetArg??1,selected=lines.slice(offset-1,offset-1+(limitArg??2000));
  const page=(count:number,content=selected.slice(0,count).join(''),lineClipped=false):Record<string,unknown>=>{const next=offset+count;
    return {path,offset,content,total_lines:lines.length,total_bytes:Buffer.byteLength(text),
      truncated:lineClipped||offset>1||next<=lines.length,next_offset:next<=lines.length?next:null,line_clipped:lineClipped};};
  const sized=(candidate:Record<string,unknown>)=>Buffer.byteLength(canonicalJson(candidate));
  const output=page(selected.length);
  if(sized(output)<=OUTPUT_BYTES)return output;
  // Pages end on whole lines so following next_offset never skips bytes.
  let low=0,high=selected.length-1;
  while(low<high){const mid=Math.ceil((low+high)/2);if(sized(page(mid))<=OUTPUT_BYTES)low=mid;else high=mid-1;}
  if(low>0)return page(low);
  // Only a single line larger than the bound is clipped; it is marked and reading continues at the next line.
  const line=selected[0]!,prefix=(size:number)=>line.slice(0,size).replace(/[\uD800-\uDBFF]$/u,'');
  let from=0,to=line.length;
  while(from<to){const mid=Math.ceil((from+to)/2);if(sized(page(1,prefix(mid),true))<=OUTPUT_BYTES)from=mid;else to=mid-1;}
  return page(1,prefix(from),true);
}
function boundedList(key:string,items:unknown[],limit:number,extra:Record<string,number>):string {
  const selected:unknown[]=[];
  let truncated=items.length>limit;
  for(const item of items.slice(0,limit)) {
    selected.push(item);
    if(Buffer.byteLength(canonicalJson({[key]:selected,...extra,truncated}))>OUTPUT_BYTES){selected.pop();truncated=true;break;}
  }
  return canonicalJson({[key]:selected,...extra,truncated});
}
function rawLines(text:string):string[] {return text.match(/[^\n]*\n|[^\n]+$/gu)??[];}
function within(path:string,file:string):boolean{return path==='.'||file.startsWith(`${path}/`);}
function clip(text:string,bytes:number):string {const data=Buffer.from(text);return data.length<=bytes?text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data.subarray(0,bytes),{stream:true});}
export function validatePath(path:string,glob:boolean):void {
  if(path==='.'&&!glob)return;
  if(Buffer.byteLength(path)>1024||/[\\:\u0000-\u001f\u007f]/u.test(path)||path.split('/').some(p=>p===''||p==='.'||p==='..')||Buffer.from(path).toString('utf8')!==path)throw new QuizsError('POLICY',glob?'Invalid relative glob':'Invalid relative snapshot path',6);
}
// The terminal result names why the response was refused. Reasons are compile-time literals and tool_name is
// one of the approved tool names, so no response text reaches the result.
type FormatReason='INVALID_REGEX'|'TOOL_BATCH_LIMIT'|'TOOL_CALL_ID'|'ARGUMENTS_TOO_LARGE'|'INVALID_ARGUMENT_JSON'|'ARGUMENT_SCHEMA';
function formatError(message:string,reason:FormatReason,toolName?:string):never {
  throw new QuizsError('PROVIDER_FORMAT',message,4,{format_reason:reason,...(toolName!==undefined?{tool_name:toolName}:{})});
}
