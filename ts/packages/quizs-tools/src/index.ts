import { createSchemaValidator } from '@themis/quizs-contracts/schema';
import { simulatedToolDefinitions } from '@themis/contracts/quizs/tools-schema';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parseJson, canonicalJson } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { ToolDefinition, ToolCall } from '@themis/quizs-contracts';

const ajv = createSchemaValidator();
const definitions = simulatedToolDefinitions();
const validators = new Map(definitions.map(d=>[d.name,ajv.compile(d.schema)]));
export interface ValidatedCall { call: ToolCall; args: {path?:string;content?:string}; definition: ToolDefinition; path: string }

export function toolDefinitions(names: string[]): ToolDefinition[] {
  if (new Set(names).size !== names.length) throw new QuizsError('USAGE','Duplicate tool name',2);
  return [...names].sort().map(name=>{
    const definition=definitions.find(d=>d.name===name);
    if (!definition) throw new QuizsError('UNSUPPORTED_TOOL','Only simulated read, write and ls are supported',2);
    return structuredClone(definition);
  });
}
function contained(root:string,path:string): boolean {
  const rel=relative(resolve(root),resolve(path));
  return rel==='' || (!rel.startsWith(`..${sep}`) && rel!=='..' && !isAbsolute(rel));
}
function virtualPath(path:string,cwd:string,readonlyRoot:string,write:boolean): string {
  if (isAbsolute(path) || /[:\u0000-\u001f]/.test(path) || path.includes('\\')) throw new QuizsError('POLICY','Only relative fixture paths are allowed',6);
  const target=resolve(cwd,path);
  if (!contained(cwd,target) || (write && contained(readonlyRoot,target))) throw new QuizsError('POLICY','Path is outside the authorized write domain',6);
  return relative(cwd,target).split(sep).join('/') || '.';
}
export function preflight(calls: ToolCall[], approved: ToolDefinition[], cwd:string, readonlyRoot:string, usedIds:Set<string>): ValidatedCall[] {
  const localIds=new Set<string>();
  return calls.map(call=>{
    if (!call.id || localIds.has(call.id) || usedIds.has(call.id)) throw new QuizsError('PROVIDER_FORMAT','Duplicate tool call id',4);
    localIds.add(call.id);
    const definition=approved.find(d=>d.name===call.name);
    if (!definition) throw new QuizsError('POLICY','Tool was not authorized',6,{call_id:call.id});
    let args: unknown;
    try { args=parseJson(call.arguments); } catch { throw new QuizsError('PROVIDER_FORMAT','Invalid tool argument JSON',4); }
    if (!validators.get(call.name)!(args)) throw new QuizsError('PROVIDER_FORMAT','Tool arguments do not match schema',4,{call_id:call.id});
    const typed=args as {path?:string;content?:string};
    const path=virtualPath(typed.path ?? '.',cwd,readonlyRoot,definition.effect==='write');
    if(definition.effect==='write' && path==='.')throw new QuizsError('PROVIDER_FORMAT','Write target must be a file',4);
    return {call,args:typed,definition,path};
  });
}
export function validateFiles(files: Record<string,string>,cwd:string,readonlyRoot:string): Record<string,string> {
  const snapshot: Record<string,string>=Object.create(null);
  for (const [key,value] of Object.entries(files)) {
    const normalized=virtualPath(key,cwd,readonlyRoot,false);
    if (normalized!==key || key==='.' || Object.hasOwn(snapshot,key)) throw new QuizsError('USAGE','Fixture paths must be normalized relative file paths',2);
    snapshot[key]=value;
  }
  return snapshot;
}
export function executeSimulated(call:ValidatedCall,files:Record<string,string>): string {
  switch(call.call.name) {
    case 'read':
      if (!Object.hasOwn(files,call.path)) throw new QuizsError('TOOL_ERROR','Fixture file not found',4,{call_id:call.call.id});
      return files[call.path]!;
    case 'write':
      if (call.path==='.') throw new QuizsError('TOOL_ERROR','Cannot write a directory',4);
      Object.defineProperty(files,call.path,{value:call.args.content!,enumerable:true,writable:true,configurable:true});
      return canonicalJson({written_bytes:Buffer.byteLength(call.args.content!)});
    case 'ls':
      return canonicalJson(Object.keys(files).filter(p=>call.path==='.' || p.startsWith(`${call.path}/`)).sort());
    default: throw new QuizsError('POLICY','Unsupported tool',6);
  }
}
export function previewText(text:string,limit:number): {preview:string;truncated:boolean;total_bytes:number} {
  const bytes=Buffer.from(text,'utf8');
  return {preview:bytes.length<=limit ? text : new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,limit),{stream:true}),
    truncated:bytes.length>limit,total_bytes:bytes.length};
}
