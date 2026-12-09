import {canonicalJson,parseJson} from '@themis/quizs-base/encoding';
import type {SessionStore} from '@themis/quizs-base/store';
import {performance} from 'node:perf_hooks';
import {createSchemaValidator} from '@themis/quizs-contracts/schema';
import {QuizsError} from '@themis/quizs-contracts';
import type {JsonObject,ToolCall,ToolDefinition} from '@themis/quizs-contracts';
import {authorizeCommand,bashCommandContract} from './command-policy.ts';
import type {CommandProfile,ResolvedCommand} from './command-policy.ts';
import {OutputCapture} from './command-output.ts';
import type {OutputLimits} from './command-output.ts';
import {paginateRead,validatePath} from './readonly-tools.ts';
import {validateWorktreePath} from './windows-path.ts';
import {sideEffectFree} from './native-worktree-fs.ts';
import type {WorktreeFsBackend,WorktreeFsRequest,WorktreeFsResponse,WorktreeFsRunOptions} from './native-worktree-fs.ts';

// The seam the native execution domain fills. A runner must create the process only inside the domain and never fall back
// to a plain spawn (E-18), end the whole tree on cancel, deadline or an output stop (TQ-37), and report started=false only
// when no process was ever created: everything after creation is treated as possibly having had effects.
export interface CommandRunOptions {
  cwd:string;readonly writableRoot?:string;deadlineMonotonicMs:number;signal:AbortSignal;
  onOutput:(stream:'stdout'|'stderr',chunk:Buffer)=>'continue'|'stop';
}
export interface CommandOutcome {started:boolean;exit_code:number|null;ended:'exited'|'cancelled'|'deadline'|'output_limit';isolation_state?:'restored'|'isolation_unrestored'|'not_entered'}
export interface CommandRunner {run(command:ResolvedCommand,options:CommandRunOptions):Promise<CommandOutcome>;assertRestored?(cwd:string):Promise<void>}
// fs is the handle-level live-worktree file backend (design §3.2, E-14/E-15): path identity is
// decided on opened handles, never on strings, and every rejected write publishes nothing.
// commandDenialLimit (TT M11, opt-in, default 0): how many batches with a policy denial a turn may re-plan after: a denied
// command and, since TT M17, a tool name outside the approved set or a path form the path rules refuse. At 0 a denial latches
// exit 6 at once, as before; above 0 it runs nothing, returns feedback, and the next denial past the bound latches exit 6.
// Since TT M21 a read-only file call the native backend refuses while it runs (isWorktreeReadDenial) counts against the same
// bound, once per batch. Like the format bound it is part of the stable context.
export interface WorktreeTools {profile:CommandProfile;limits:OutputLimits;runner:CommandRunner;fs:WorktreeFsBackend;formatRecoveryLimit:number;commandDenialLimit?:number}

export interface WorktreeFsArguments {
  root?:'worktree'|'inputs';
  path?:string;offset?:number;limit?:number;pattern?:string;glob?:string;
  ignoreCase?:boolean;literal?:boolean;context?:number;
  content?:string;old_text?:string;new_text?:string;expected_sha256?:string;
}
export type WorktreeValidatedCall=
  |{kind:'bash';call:ToolCall;definition:ToolDefinition;args:{argv:string[]};command:ResolvedCommand}
  |{kind:'fs';call:ToolCall;definition:ToolDefinition;args:WorktreeFsArguments;path:string};
// Q3 bounded format recovery (E-12): a provider tool-call argument defect rejects the whole batch with zero
// effect and lets the model replan. Nothing is corrected or rewritten on the way back (TQ-22).
export type WorktreeFormatReason='INVALID_ARGUMENT_JSON'|'ARGUMENT_SCHEMA'|'ARGUMENTS_TOO_LARGE'|'INVALID_REGEX'|'NOT_A_FILE_PATH'|'COMMAND_DENIED'|
  'TOOL_NOT_AUTHORIZED'|'PATH_FORM_DENIED';
export type WorktreeRejectionReason=WorktreeFormatReason|'BATCH_REJECTED';
// Plain data only: the admission is scanned by the SecretGuard before anything runs, and a V8 Error
// instance carries an own accessor (stack) that the scan refuses to walk.
export interface WorktreeFormatFailure {error_class:string;message:string;details:Record<string,unknown>}
export interface WorktreeRejectedCall {call:ToolCall;reason:WorktreeRejectionReason;field:string|null;feedback:string;failure:WorktreeFormatFailure}
export type WorktreeAdmission=
  |{kind:'admitted';calls:WorktreeValidatedCall[]}
  |{kind:'format_rejected';calls:WorktreeRejectedCall[]};
export type WorktreeBashCall=Extract<WorktreeValidatedCall,{kind:'bash'}>;
export type WorktreeFsCall=Extract<WorktreeValidatedCall,{kind:'fs'}>;

const livePath={type:'string',minLength:1,maxLength:1024,description:"Relative POSIX path within the live worktree root; '.' alone is the root for ls, grep and find. No absolute paths, drive letters, backslashes, empty or . segments (write a/b, not ./a/b), parent traversal, device names, or trailing dots and spaces."};
const limitProperty={type:'integer',minimum:1,maximum:2000};
// TT M11: the read-only tools may also look in the turn's read-only root, where the caller copies what the role must read but
// may not change (the gate author's contract, brief and execution evidence). edit and write never take it.
const rootProperty={type:'string',enum:['worktree','inputs'],description:"'inputs' reads the read-only input directory the caller prepared (the turn's readonly root) instead of the worktree; default 'worktree'. Paths are relative to the chosen root."};
// TT M18: in the phase F replays the executor sent 1.15 to 1.22 tool calls per request, one lookup at a time. What this says is
// what preflightWorktree and the turn do: the whole batch is admitted before anything runs, the calls run serially, and the
// first business failure stops the rest. It names no tool, since a turn may not grant all four.
const BATCHING=" Independent lookups can share one batch: every call's arguments are checked before any call runs, the calls then run in order, and each result comes back under its own call id; a call that fails stops the calls after it, which come back not run.";
const definitions:ToolDefinition[]=[
  {name:'bash',effect:'write',description:'Run `python -m pytest ...` or a read-only git subcommand ('+bashCommandContract()+') as an argv array in the worktree root. There is no shell: pipes, redirection, &&, cd and variables are unavailable, and bash cannot run ls, cat or other shell commands. pytest and each git subcommand accept only the closed read-only option set of the enforced policy table: any other option, any option value outside the listed forms, and any other subcommand is denied before anything runs, and a denied command ends the whole turn with exit code 6. Positional arguments are limited to revisions and paths inside the worktree root; paths outside the worktree root are denied. To view files, use the file tools available in this session.',
    schema:{type:'object',properties:{argv:{type:'array',minItems:1,maxItems:64,items:{type:'string',minLength:1,maxLength:4096}}},required:['argv'],additionalProperties:false}},
  {name:'read',effect:'read',description:'Read a text file from the live worktree with 1-based line offset and line limit (default 2000). Original newlines are preserved. Output is bounded to 64 KiB on whole lines; next_offset is the line to continue from, or null at the end. A single over-bound line is clipped and marked line_clipped. The result records the exact version this read observed; no cross-read consistency is claimed.'+BATCHING,
    schema:{type:'object',properties:{root:rootProperty,path:livePath,offset:{type:'integer',minimum:1,maximum:4194305},limit:limitProperty},required:['path'],additionalProperties:false}},
  {name:'grep',effect:'read',description:'Search live worktree text files using native ECMAScript regex or literal matching, with optional case folding, a relative glob filter and bounded context lines. Matches carry path, 1-based line, text and the observed file version. Binary, oversized, hard-linked and unreadable files are skipped and counted, never followed.'+BATCHING,
    schema:{type:'object',properties:{root:rootProperty,pattern:{type:'string',minLength:1,maxLength:4096},path:livePath,glob:{type:'string',minLength:1,maxLength:1024},ignoreCase:{type:'boolean'},literal:{type:'boolean'},context:{type:'integer',minimum:0,maximum:20},limit:limitProperty},required:['pattern'],additionalProperties:false}},
  {name:'find',effect:'read',description:'Find live worktree file paths matching a relative POSIX glob (* and ? within one segment, ** across segments), sorted by path. Reparse points are never traversed or listed.'+BATCHING,
    schema:{type:'object',properties:{root:rootProperty,pattern:{type:'string',minLength:1,maxLength:1024},path:livePath,limit:limitProperty},required:['pattern'],additionalProperties:false}},
  {name:'ls',effect:'read',description:'List the immediate entries of a live worktree directory sorted by name, each typed file, directory or reparse_point.'+BATCHING,
    schema:{type:'object',properties:{root:rootProperty,path:livePath,limit:limitProperty},additionalProperties:false}},
  {name:'edit',effect:'write',description:'Replace exactly one occurrence of old_text in a text file. The edit is bound to the file digest: expected_sha256 if given, otherwise the sha256 from the last read, edit or write of the path in this turn; with neither it is rejected (NOT_READ). A digest mismatch (STALE), zero matches or multiple matches reject with zero publication. An old_text with only LF newlines also matches a CRLF file, and the replacement is then written with CRLF newlines. Remaining bytes, newlines and encoding are preserved byte-for-byte.',
    schema:{type:'object',properties:{path:livePath,old_text:{type:'string',minLength:1,maxLength:65536},new_text:{type:'string',maxLength:65536},expected_sha256:{type:'string',pattern:'^[0-9a-f]{64}$'}},required:['path','old_text','new_text'],additionalProperties:false}},
  {name:'write',effect:'write',description:'Write a whole UTF-8 text file into the live worktree, creating missing parent directories inside the root. Published atomically: an exclusive temp file in the same directory is written, flush- and digest-verified, then renamed over the target; any failed step publishes nothing.',
    schema:{type:'object',properties:{path:livePath,content:{type:'string',maxLength:65536}},required:['path','content'],additionalProperties:false}},
];
const validators=new Map(definitions.map(d=>[d.name,createSchemaValidator().compile(d.schema)]));

// The bash description names exactly what this profile lets through and what a denial does, rendered from the same switches
// authorizeCommand and the turn read. With no opt-in it is the original text byte for byte.
function bashDescription(profile:CommandProfile,commandDenialLimit:number):string {
  const scripts=(profile.pythonScripts===true?', `python -c CODE ...`, `python FILE.py ...` (both under -I -B -X utf8)':'')+
    (profile.node!==undefined?', `node FILE.js|.mjs|.cjs ...` (no node option before the file)':'');
  // Since TT M17 the bound covers three kinds of refused batch, each batch counted once (turn.ts). The opted-in profile at a
  // two-digit bound leaves this text a few characters inside the 1024-character description budget.
  const denial=commandDenialLimit>0?`a batch with a denied command, an unlisted tool or a refused path or glob runs nothing and returns feedback; these share one bound: after ${commandDenialLimit} such batches the next ends the turn with exit code 6.`:
    'a denied command ends the whole turn with exit code 6.';
  return 'Run `python -m pytest ...`'+scripts+' or a read-only git subcommand ('+bashCommandContract()+') as an argv array in the worktree root. There is no shell: pipes, redirection, &&, cd and variables are unavailable, and bash cannot run ls, cat or other shell commands. pytest and each git subcommand accept only the closed read-only option set of the enforced policy table: any other option, any option value outside the listed forms, and any other subcommand is denied before anything runs, and '+denial+' Positional arguments are limited to revisions and paths inside the worktree root; paths outside the worktree root are denied. To view files, use the file tools available in this session.';
}

export function worktreeToolDefinitions(names:string[],context?:{profile:CommandProfile;commandDenialLimit:number}):ToolDefinition[] {
  if(!Array.isArray(names)||new Set(names).size!==names.length)throw new QuizsError('USAGE','Invalid worktree tool selection',2);
  return [...names].sort().map(name=>{
    const definition=definitions.find(d=>d.name===name);
    if(!definition)throw new QuizsError('UNSUPPORTED_TOOL','Unknown worktree tool',2);
    const copy=structuredClone(definition);
    if(name==='bash'&&context)copy.description=bashDescription(context.profile,context.commandDenialLimit);
    return copy;
  });
}

// A denial's feedback says what ran (nothing), which argument was refused and what this profile does accept.
function commandDeniedFeedback(profile:CommandProfile,reason:string,argument:number|null):string {
  const accepted=['`python -m pytest ...` with report-only options',...(profile.pythonScripts===true?['`python -c CODE ...`','`python FILE.py ...`']:[]),
    ...(profile.node!==undefined?['`node FILE.js|.mjs|.cjs ...`']:[]),'read-only git ('+bashCommandContract()+')'].join(', ');
  return canonicalJson({schema_version:'quizs.worktree-command-denied.v1',error_class:'POLICY',reason:'COMMAND_DENIED',command_denial:reason,
    argument,effect_status:'not_started',
    guidance:`Nothing ran: the command was refused at ${argument===null?'its form as a whole':`argv[${argument}]`} (${reason}). This bash takes an argv array with no shell and accepts only ${accepted}, each with its closed option table. View files with read, grep, find or ls and change them with edit or write.`});
}
// Cut to a UTF-16 length without splitting a surrogate pair: canonical JSON refuses a lone surrogate.
const clip=(text:string,units:number)=>text.slice(0,units).replace(/[\uD800-\uDBFF]$/u,'');
function toolDeniedFeedback(name:string,approved:ToolDefinition[]):string {
  return canonicalJson({schema_version:'quizs.worktree-tool-denied.v1',error_class:'POLICY',reason:'TOOL_NOT_AUTHORIZED',name:clip(name,64),
    approved_tools:approved.map(d=>d.name).sort(),effect_status:'not_started',guidance:'Nothing in this batch ran; resend it using only the approved tools.'});
}
// The rules of validateWorktreePath and validatePath, one sentence each. find's pattern and grep's glob are globs: they may hold
// ? and *, and the Windows forms are not checked on them.
const PATH_RULE='Paths are relative to the root and separated by /, with no empty, . or .. segments, no drive letters, colons, backslashes or leading /, no segment ending in a dot or space, none of the characters <>"|?* and no device names such as CON, NUL or COM1, even with an extension.';
const GLOB_RULE='Globs are relative and separated by /, with no empty, . or .. segments and no colons, backslashes or leading /.';
function pathDeniedFeedback(field:'path'|'pattern'|'glob',value:string):string {
  const [kind,rule]=field==='path'?['path',PATH_RULE]:['glob',GLOB_RULE];
  return canonicalJson({schema_version:'quizs.worktree-path-denied.v1',error_class:'POLICY',reason:'PATH_FORM_DENIED',field,[field]:clip(value,256),
    effect_status:'not_started',guidance:`Nothing in this batch ran; resend it with the ${kind} fixed. ${rule}`});
}

// The whole batch is admitted before anything runs: one provider argument-format defect rejects the whole batch with zero
// effect for bounded re-planning. A policy denial (a denied command, a tool name outside the approved set, a path or glob form
// the path rules refuse) throws POLICY and leaves every call in the batch not started, unless recoverDenials (the turn's
// denial bound is above 0): then it rejects the batch the same way, with its own feedback, and the turn counts it against
// that bound. Duplicate ids and an oversized batch still throw.
export function preflightWorktree(calls:ToolCall[],approved:ToolDefinition[],profile:CommandProfile,usedIds:Set<string>,recoverDenials=false):WorktreeAdmission {
  if(!Array.isArray(calls)||calls.length>256)throw new QuizsError('PROVIDER_FORMAT','Tool batch is too large',4);
  const ids=new Set<string>(),formatErrors=new Map<string,{reason:WorktreeFormatReason;field:string|null;failure:WorktreeFormatFailure;feedback?:string}>();
  const record=(call:ToolCall,reason:WorktreeFormatReason,field:string|null,message:string)=>{
    if(formatErrors.has(call.id))return;
    formatErrors.set(call.id,{reason,field,failure:{error_class:'PROVIDER_FORMAT',message,details:{call_id:call.id,...(field!==null?{field}:{})}}});
  };
  // Without recoverDenials a denial throws exactly what it threw before the bound existed.
  const deny=(call:ToolCall,reason:WorktreeFormatReason,field:string,message:string,details:Record<string,unknown>,feedback:()=>string)=>{
    if(!recoverDenials)throw new QuizsError('POLICY',message,6,details);
    formatErrors.set(call.id,{reason,field,failure:{error_class:'POLICY',message,details},feedback:feedback()});
  };
  // A refused glob threw its POLICY error without details; its recorded failure carries none either.
  const globDenied=(call:ToolCall,field:'pattern'|'glob',glob:string):boolean=>{
    try{validatePath(glob,true);return false;}
    catch(error){
      if(!(error instanceof QuizsError&&error.errorClass==='POLICY'))throw error;
      deny(call,'PATH_FORM_DENIED',field,error.message,{},()=>pathDeniedFeedback(field,glob));return true;
    }
  };
  const validated=new Map<string,WorktreeValidatedCall>();
  for(const call of calls){
    if(!call.id||ids.has(call.id)||usedIds.has(call.id))throw new QuizsError('PROVIDER_FORMAT','Duplicate tool call id',4);
    ids.add(call.id);
    const definition=approved.find(d=>d.name===call.name);
    if(!definition){
      deny(call,'TOOL_NOT_AUTHORIZED','name','Tool was not authorized',{call_id:call.id,tool_name:call.name},()=>toolDeniedFeedback(call.name,approved));
      continue;
    }
    let args:unknown;
    try{args=parseJson(call.arguments);}catch{record(call,'INVALID_ARGUMENT_JSON',null,'Invalid tool argument JSON');continue;}
    const validator=validators.get(call.name)!;
    if(!validator(args)){record(call,'ARGUMENT_SCHEMA',argumentField(validator),'Tool arguments do not match schema');continue;}
    if(call.name==='bash'){
      const typed=args as {argv:string[]},decision=authorizeCommand(typed.argv,profile);
      if(decision.kind==='denied'){
        deny(call,'COMMAND_DENIED','argv','Command denied by the argv policy',{call_id:call.id,command_denial:decision.reason,argument:decision.argument,command_argv:typed.argv},
          ()=>commandDeniedFeedback(profile,decision.reason,decision.argument));
        continue;
      }
      validated.set(call.id,{kind:'bash',call,args:typed,definition:structuredClone(definition),command:decision.command});
      continue;
    }
    if(Buffer.byteLength(call.arguments)>65536){record(call,'ARGUMENTS_TOO_LARGE',null,'Tool arguments exceed input limit');continue;}
    const typed=args as WorktreeFsArguments;
    const path=typed.path??'.';
    try{validateWorktreePath(path);}
    catch(error){
      // A path-form denial is a POLICY rejection: record the offending path so the audit trail names it.
      if(!(error instanceof QuizsError&&error.errorClass==='POLICY'))throw error;
      deny(call,'PATH_FORM_DENIED','path',error.message,{call_id:call.id,path},()=>pathDeniedFeedback('path',path));
      continue;
    }
    if((call.name==='read'||call.name==='edit'||call.name==='write')&&path==='.'){
      record(call,'NOT_A_FILE_PATH','path','Target must be a file path');continue;
    }
    if(call.name==='find'&&globDenied(call,'pattern',typed.pattern!))continue;
    if(call.name==='grep'){
      if(typed.glob!==undefined&&globDenied(call,'glob',typed.glob))continue;
      // The frozen read-only face rejects an invalid regex for the whole batch before anything runs.
      if(!typed.literal)try{new RegExp(typed.pattern!,typed.ignoreCase?'iu':'u');}catch{record(call,'INVALID_REGEX','pattern','Invalid ECMAScript regex');continue;}
    }
    validated.set(call.id,{kind:'fs',call,args:typed,definition:structuredClone(definition),path});
  }
  if(formatErrors.size===0)return {kind:'admitted',calls:calls.map(call=>validated.get(call.id)!)};
  return {kind:'format_rejected',calls:calls.map(call=>{
    const failure=formatErrors.get(call.id);
    if(failure?.feedback!==undefined)return {call,reason:failure.reason,field:failure.field,failure:failure.failure,feedback:failure.feedback};
    if(failure)return {call,reason:failure.reason,field:failure.field,failure:failure.failure,
      feedback:canonicalJson({schema_version:'quizs.worktree-tool-format-error.v1',error_class:'PROVIDER_FORMAT',reason:failure.reason,
        ...(failure.field!==null?{field:failure.field}:{}),effect_status:'not_started',
        guidance:'Resend this tool call with arguments that satisfy its schema. Nothing was executed and no argument was corrected.'})};
    return {call,reason:'BATCH_REJECTED' as const,field:null,
      failure:{error_class:'PROVIDER_FORMAT',message:'Tool batch rejected',details:{call_id:call.id}},
      feedback:canonicalJson({schema_version:'quizs.worktree-tool-format-error.v1',error_class:'BATCH_REJECTED',reason:'BATCH_REJECTED',
        effect_status:'not_started',
        guidance:'Another tool call in this batch was sent back (invalid arguments or refused by policy; see its own feedback), so the whole batch was rejected with zero effect. Resend the batch with every call valid.'})};
  })};
}
// The first failing schema location names the field the provider got wrong: a property path for a wrong
// type or shape, and the missing property name for a required-field omission. Null when ajv reports neither.
function argumentField(validator:(value:unknown)=>boolean):string|null {
  const errors=(validator as {errors?:{instancePath?:string;params?:{missingProperty?:string;additionalProperty?:string}}[]}).errors ?? [];
  for(const error of errors){
    const missing=error.params?.missingProperty;
    if(typeof missing==='string'&&missing)return missing;
    // TT M11, as the read-only face does since M5c: an extra property is named too (root on write, say). The model writes
    // that name at any length, and the rejection event's field holds 64 units (TT M18).
    const extra=error.params?.additionalProperty;
    if(typeof extra==='string'&&extra)return clip(extra,64);
    const field=(error.instancePath??'').replace(/^\//u,'').split('/')[0];
    if(field)return field;
  }
  return null;
}

// The caller's last admission check must come right before this call: the process starts before the first await (Q3-20).
export async function executeCommand(item:WorktreeBashCall,tools:WorktreeTools,store:SessionStore,cwd:string,deadlineMonotonicMs:number,signal:AbortSignal):Promise<string> {
  const capture=new OutputCapture(tools.limits);
  const outcome=await tools.runner.run(item.command,{cwd,deadlineMonotonicMs,signal,onOutput:(stream,chunk)=>capture.push(stream,chunk)});
  const isolation=outcome.isolation_state?{isolation_state:outcome.isolation_state,
    ...(outcome.isolation_state==='isolation_unrestored'?{worktree_handoff_allowed:false}:{})}:{};
  if(!outcome.started){
    if(outcome.isolation_state==='isolation_unrestored')throw new QuizsError('ISOLATION_UNRESTORED','Worktree requires isolation repair before reuse or handoff',7,
      {call_id:item.call.id,effect_status:'not_started',...isolation});
    throw new QuizsError('COMMAND_NOT_STARTED','The command did not start',signal.aborted?5:7,{call_id:item.call.id,effect_status:'not_started',...isolation});
  }
  // Output of a command stopped early is kept as evidence before the turn ends.
  const output=capture.publish(store);
  if(outcome.ended==='output_limit')throw new QuizsError('OUTPUT_BUDGET_EXCEEDED','Command output exceeded its raw limit',5,
    {cancel_source:'budget_controller',cancel_reason:'OUTPUT_BUDGET_EXCEEDED',call_id:item.call.id,output_ref:output.object_ref,...isolation});
  if(outcome.ended!=='exited')throw new QuizsError('CANCELLED','Command stopped before it exited',5,
    {cancel_source:outcome.ended==='deadline'?'deadline':'signal',call_id:item.call.id,output_ref:output.object_ref,...isolation});
  if(outcome.isolation_state==='isolation_unrestored')throw new QuizsError('ISOLATION_UNRESTORED','Worktree isolation was not restored',7,
    {call_id:item.call.id,output_ref:output.object_ref,...isolation});
  return canonicalJson({schema_version:'quizs.command-result.v1',exit_code:outcome.exit_code,output});
}

// One base64 line per text for the native backend's stdin. It drops trailing empty lines before counting them, so an empty text
// (a write of an empty file, an edit that deletes) is sent as "=", which its decoder, like Buffer, reads as zero bytes (TT M23).
const stdinLine=(text:string):string=>(Buffer.from(text,'utf8').toString('base64')||'=')+'\n';

const fsRequest=(item:Extract<WorktreeValidatedCall,{kind:'fs'}>,cwd:string,readonlyRoot:string|undefined):WorktreeFsRequest=>{
  const {args,path}=item;
  // Only the read-only operations take a root (the write schemas have none); the native backend resolves handles under it.
  const root=args.root==='inputs'?readonlyRoot:cwd;
  if(root===undefined)throw new QuizsError('USAGE','This turn has no read-only root for inputs',2,{call_id:item.call.id});
  switch(item.call.name){
    case 'read':return {operation:'read',root,path};
    case 'ls':return {operation:'ls',root,path,...(args.limit!==undefined?{limit:args.limit}:{})};
    case 'find':return {operation:'find',root,path,...(args.pattern!==undefined?{pattern:args.pattern}:{}),...(args.limit!==undefined?{limit:args.limit}:{})};
    case 'grep':return {operation:'grep',root,path,...(args.pattern!==undefined?{pattern:args.pattern}:{}),
      ...(args.glob!==undefined?{glob:args.glob}:{}),...(args.literal!==undefined?{literal:args.literal}:{}),
      ...(args.ignoreCase!==undefined?{ignoreCase:args.ignoreCase}:{}),...(args.context!==undefined?{context:args.context}:{}),
      ...(args.limit!==undefined?{limit:args.limit}:{})};
    case 'write':return {operation:'write',root:cwd,path,stdin:stdinLine(args.content!)};
    default:throw new QuizsError('POLICY','Tool was not authorized',6,{call_id:item.call.id,tool_name:item.call.name});
  }
};

// TT M16. An edit is bound to the caller's expected_sha256, or else to seenDigests: the sha256 from the path's last successful
// read, edit or write in this turn (every turn, resumed or not, starts with none). The native backend compares it with the
// file's bytes either way, so any change since is STALE as before. A CRLF checkout (core.autocrlf=true) never holds an
// old_text written with bare LF newlines: that miss is sent once more with both texts in CRLF under the same digest, the
// native digest check and byte match decide again, and the rest of the file stays byte for byte. What the resend reports
// (OLD_NOT_FOUND for a file with neither form, OLD_NOT_UNIQUE, STALE) is the result.
async function runEdit(item:Extract<WorktreeValidatedCall,{kind:'fs'}>,fs:WorktreeFsBackend,cwd:string,seenDigests:Map<string,string>,
  options:WorktreeFsRunOptions):Promise<{response:WorktreeFsResponse;converted:boolean}> {
  const oldText=item.args.old_text!,newText=item.args.new_text!,expectedSha256=item.args.expected_sha256??seenDigests.get(item.path);
  if(expectedSha256===undefined)throw new QuizsError('TOOL_ERROR','No digest binds the edit',4,{operation:'edit',reason:'NOT_READ',effect_status:'failed'});
  const request=(from:string,to:string):WorktreeFsRequest=>({operation:'edit',root:cwd,path:item.path,expectedSha256,
    stdin:stdinLine(from)+stdinLine(to)});
  try{return {response:await fs.run(request(oldText,newText),options),converted:false};}
  catch(error){
    if(!(isWorktreeBusinessFailure(error)&&(error as QuizsError).details.reason==='OLD_NOT_FOUND'&&oldText.includes('\n')&&!oldText.includes('\r')))throw error;
  }
  return {response:await fs.run(request(oldText.replaceAll('\n','\r\n'),newText.replace(/\r?\n/gu,'\r\n')),options),converted:true};
}

const field=(response:WorktreeFsResponse,name:string,callId:string):unknown=>{
  const value=response[name];
  if(value===undefined)throw new QuizsError('INTERNAL','Native file backend returned an unexpected response',7,
    {call_id:callId,missing_field:name,effect_status:'unknown'});
  return value;
};

const fsEnvelope=(item:Extract<WorktreeValidatedCall,{kind:'fs'}>,response:WorktreeFsResponse,converted:boolean):string=>{
  const callId=item.call.id,{args,path}=item;
  switch(item.call.name){
    case 'read': {
      let text:string;
      try{text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(String(field(response,'content_base64',callId)),'base64'));}
      catch{throw new QuizsError('TOOL_ERROR','File is not valid UTF-8 text',4,{call_id:callId,reason:'INVALID_UTF8',effect_status:'failed'});}
      // Q3-30: the version identifies exactly what this read observed, nothing more.
      return canonicalJson({schema_version:'quizs.worktree-read.v1',
        ...(paginateRead(text,path,args.offset,args.limit) as JsonObject),
        version:field(response,'version',callId),sha256:field(response,'sha256',callId)});
    }
    case 'grep':return canonicalJson({schema_version:'quizs.worktree-grep.v1',matches:field(response,'matches',callId),
      scanned:field(response,'scanned',callId),skipped:field(response,'skipped',callId),truncated:field(response,'truncated',callId)});
    case 'find':return canonicalJson({schema_version:'quizs.worktree-find.v1',paths:field(response,'paths',callId),
      total:field(response,'total',callId),truncated:field(response,'truncated',callId)});
    case 'ls':return canonicalJson({schema_version:'quizs.worktree-ls.v1',entries:field(response,'entries',callId),
      total:field(response,'total',callId),truncated:field(response,'truncated',callId)});
    // newline_conversion only when the CRLF resend matched (TT M16): every other edit result keeps its exact bytes.
    case 'edit':return canonicalJson({schema_version:'quizs.worktree-edit.v1',path:field(response,'path',callId),
      written_bytes:field(response,'written_bytes',callId),sha256:field(response,'sha256',callId),version:field(response,'version',callId),
      ...(converted?{newline_conversion:'lf_to_crlf'}:{})});
    case 'write':return canonicalJson({schema_version:'quizs.worktree-write.v1',path:field(response,'path',callId),
      written_bytes:field(response,'written_bytes',callId),sha256:field(response,'sha256',callId),
      version:field(response,'version',callId),created:field(response,'created',callId)});
    default:throw new QuizsError('POLICY','Tool was not authorized',6,{call_id:callId,tool_name:item.call.name});
  }
};

// Q3 E-12 business-error feedback. A native rejection that proves zero publication is evidence for the
// model, not a turn ending: the failed call and every call the stopped batch never executed each get one
// structured result. POLICY stays latched at exit 6 (since TT M21 except a read-only call's refusal under the
// denial bound, isWorktreeReadDenial), UNKNOWN effects and provider-format defects still end the turn, and the
// format-recovery bound is untouched.
export function isWorktreeBusinessFailure(error:unknown):boolean {
  return error instanceof QuizsError&&error.errorClass==='TOOL_ERROR'&&error.details.effect_status==='failed';
}
const BUSINESS_GUIDANCE:Record<string,string>={
  STALE:'The file changed since your last read, so the edit published nothing. Read it again and resend the edit; without expected_sha256 it is bound to that read.',
  NOT_READ:'This turn has not read, edited or written the file, so the edit has no digest to be bound to and published nothing. Read the file first, or resend the edit with expected_sha256.',
  OLD_NOT_FOUND:'The old_text you asked to replace is not present, so the edit published nothing. Read the file and resend with the exact current text.',
  OLD_NOT_UNIQUE:'The old_text you asked to replace occurs more than once, so the edit published nothing. Read the file and resend with text that occurs exactly once.',
  NOT_FOUND:'The file does not exist, so nothing was published. Check the path, or write the file first.',
  IS_DIRECTORY:'The target is a directory, not a file, so nothing was published.',
  BINARY_FILE:'The file is not valid UTF-8 text, so it cannot be read as text. Nothing was published.',
  SIZE:'The file exceeds the backend size bound, so it cannot be processed. Nothing was published.',
  VERSION:'The file version changed during the operation, so nothing was published. Read it again and retry.',
  INVALID_UTF8:'The file is not valid UTF-8 text. Nothing was published.',
};
export function worktreeBusinessFeedback(error:QuizsError):string {
  const reason=typeof error.details.reason==='string'?error.details.reason:null;
  return canonicalJson({schema_version:'quizs.worktree-tool-error.v1',error_class:'TOOL_ERROR',reason,effect_status:'failed',
    guidance:reason!==null&&BUSINESS_GUIDANCE[reason]?BUSINESS_GUIDANCE[reason]:'The operation was rejected before publishing anything. Adjust the call from the current file state and retry.'});
}
export function worktreeBatchStoppedFeedback():string {
  return canonicalJson({schema_version:'quizs.worktree-tool-error.v1',error_class:'BATCH_STOPPED',reason:'BATCH_STOPPED',effect_status:'not_started',
    guidance:'An earlier tool call in this batch failed with zero effect, so this call never executed. Nothing was published for it.'});
}
// TT M21: what the native backend refuses on the handles it opens (native-worktree-fs.ts POLICY_REASONS), told for a read-only call.
// PATH is a path form the backend caught after preflight let it through.
const READ_DENIAL_GUIDANCE:Record<string,string>={
  REPARSE_POINT:'The path, or a directory on the way to it, is a reparse point (a junction or symbolic link, such as a package link under node_modules). The file tools never follow one, so nothing was read. Use another path; if the link points inside the root, use the path of its target.',
  HARD_LINK:'The file has more than one hard link, so the same file may also have a name outside the root. The file tools never read through a hard link, so nothing was read. Use another path.',
  ALIAS:"The path reaches its target under a name other than the target's full name, such as an 8.3 short name like PROGRA~1. The file tools accept only the full name of every segment, so nothing was read. Resend the path with full names.",
  PATH:'The file backend refused the form of this path, so nothing was read. '+PATH_RULE,
};
// A read-only call the native backend refused by policy published nothing and read nothing; under the turn's denial bound it
// comes back to the model instead of ending the turn (turn.ts). A write or an edit refused the same way still ends it.
export function isWorktreeReadDenial(error:unknown):boolean {
  return error instanceof QuizsError&&error.errorClass==='POLICY'&&error.details.effect_status==='failed'&&
    typeof error.details.operation==='string'&&sideEffectFree(error.details.operation as WorktreeFsRequest['operation'])&&
    Object.hasOwn(READ_DENIAL_GUIDANCE,String(error.details.reason));
}
export function worktreeReadDeniedFeedback(error:QuizsError,item:WorktreeFsCall):string {
  const reason=String(error.details.reason);
  return canonicalJson({schema_version:'quizs.worktree-read-denied.v1',error_class:'POLICY',reason,path:clip(item.path,256),
    ...(item.args.root==='inputs'?{root:'inputs'}:{}),effect_status:'failed',guidance:READ_DENIAL_GUIDANCE[reason]!});
}

// seenDigests belongs to one turn: see runEdit.
export async function executeWorktreeTool(item:WorktreeValidatedCall,tools:WorktreeTools,store:SessionStore,cwd:string,deadlineMonotonicMs:number,signal:AbortSignal,
  seenDigests:Map<string,string>,readonlyRoot?:string):Promise<string> {
  if(item.kind==='bash')return executeCommand(item,tools,store,cwd,deadlineMonotonicMs,signal);
  if(signal.aborted||performance.now()>=deadlineMonotonicMs)
    throw new QuizsError('CANCELLED','Tool stopped before it started',5,
      {cancel_source:signal.aborted?'signal':'deadline',call_id:item.call.id,effect_status:'not_started'});
  // TQ-37/Q3-20: the backend process is bound to the same signal and monotonic deadline as a
  // command; a killed write or edit keeps its action UNKNOWN because it may have published.
  const options={signal,deadlineMonotonicMs};
  const {response,converted}=item.call.name==='edit'?await runEdit(item,tools.fs,cwd,seenDigests,options):
    {response:await tools.fs.run(fsRequest(item,cwd,readonlyRoot),options),converted:false};
  const envelope=fsEnvelope(item,response,converted);
  if(item.args.root!=='inputs'&&(item.call.name==='read'||item.call.name==='edit'||item.call.name==='write'))seenDigests.set(item.path,String(response.sha256));
  // A result read from the inputs root says so, so the model never confuses it with a worktree file of the same path.
  return item.args.root==='inputs'?canonicalJson({...(parseJson(envelope) as JsonObject),root:'inputs'}):envelope;
}
