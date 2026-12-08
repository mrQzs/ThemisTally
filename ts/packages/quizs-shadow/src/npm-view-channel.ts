import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {QuizsError} from '@themis/quizs-contracts';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import {OutputCapture} from '@themis/quizs-tools/command-output';
import type {OutputEnvelope,OutputLimits} from '@themis/quizs-tools/command-output';
import type {NativeJobLimits} from '@themis/quizs-tools/native-job-limits';

// The Line B planner's controlled npm view channel (design: .quizs/q3-design/line-b-command/design.md).
// A hand-written minimal streamable-HTTP MCP server (reviewer decision 4: no SDK; claude 2.1.308 is
// the only client and is pinned) exposing exactly one tool, executed in the Line A Low IL + Job
// domain via the existing native runner. Every request must carry the per-turn bearer token;
// unauthenticated or Origin-bearing requests are refused before any ledger entry or effect.

export const NPM_VIEW_TOOL='mcp__quizs__npm_view';
const PACKAGE=/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u;
const FIELD=/^[a-z0-9][a-z0-9.-]*$/u;
export const NPM_VIEW_INPUT_SCHEMA={type:'object',
  properties:{package:{type:'string',minLength:1,maxLength:214},fields:{type:'array',minItems:0,maxItems:4,
    items:{type:'string',minLength:1,maxLength:64}}},
  required:['package'],additionalProperties:false} as const;

export interface NpmViewLedger {
  record(callId:string,state:'intent'|'completed'|'failed',result:unknown):void;
  publish(capture:OutputCapture):OutputEnvelope;
}
export interface NpmViewViolation {callId:string|null;exitCode:4|6;errorClass:'PROVIDER_FORMAT'|'POLICY';reason:string;detail:unknown}
export interface NpmViewExecution {
  runnerExecutable:string;jobLimits:NativeJobLimits;
  node:string;npmCli:string;
  runRoot:string;                    // empty controlled directory; ancestors verified by the caller
  registry:string;                   // reviewer decision D
  limits:OutputLimits;
  deadlineMonotonicMs:number;signal:AbortSignal;
}
export interface NpmViewChannelOptions extends NpmViewExecution {
  ledger:NpmViewLedger;
  onViolation:(violation:NpmViewViolation)=>void;
}
interface CallRecord {toolUseId:string;state:'intent'|'completed'|'failed';exitCode:number|null;ended:string}

export interface NpmViewChannel {
  port:number;
  token:string;
  mcpConfigJson():string;           // --mcp-config body carrying only the ${QUIZS_MCP_TOKEN} placeholder
  calls():CallRecord[];
  attemptedIds():string[];          // every toolUseId accepted for processing (R1 correlation)
  rejections():unknown[];
  stop():Promise<void>;
}

export function validateNpmViewArguments(value:unknown):{package:string;fields:string[]} {
  if(typeof value!=='object'||value===null||Array.isArray(value))
    throw new QuizsError('POLICY','npm_view arguments must be an object',6,{arguments:value});
  const typed=value as {package?:unknown;fields?:unknown};
  if(typeof typed.package!=='string'||typed.package.length<1||typed.package.length>214||
    !PACKAGE.test(typed.package)||typed.package.includes('..'))
    throw new QuizsError('POLICY','npm_view package does not match the closed argv contract',6,{field:'package'});
  const fields=typed.fields??[];
  if(!Array.isArray(fields)||fields.length>4||fields.some(item=>typeof item!=='string'||
    item.length<1||item.length>64||!FIELD.test(item)))
    throw new QuizsError('POLICY','npm_view fields do not match the closed argv contract',6,{field:'fields'});
  return {package:typed.package,fields};
}

export async function startNpmViewChannel(options:NpmViewChannelOptions):Promise<NpmViewChannel> {
  const token=randomBytes(16).toString('hex');               // 128 bits, per turn, never written to disk
  const expected=`Bearer ${token}`;
  const calls:CallRecord[]=[],rejections:unknown[]=[],seenIds=new Set<string>();
  let queue:Promise<unknown>=Promise.resolve();              // command tools are serialized like Line A
  const runner=createNativeCommandRunner(options.runnerExecutable,options.jobLimits);
  mkdirSync(join(options.runRoot,'cache'),{recursive:true});
  // npm's local-prefix walk stops at the first package.json going up, so an owned minimal
  // package.json pins the project prefix (and therefore the project .npmrc location) to the run
  // root no matter what any ancestor directory contains (run-035 npm-prefix evidence).
  const npmViewRunManifest='{"name":"quizs-npm-view-run","private":true}';
  writeFileSync(join(options.runRoot,'package.json'),npmViewRunManifest+String.fromCharCode(10));
  // Both config knobs point at Quizs-owned empty files: pointing user and global config at the same
  // NUL device makes npm refuse with "double-loading config" (run-035 npmrc-protection evidence).
  const userConfig=join(options.runRoot,'npmrc-user'),globalConfig=join(options.runRoot,'npmrc-global');
  writeFileSync(userConfig,'');writeFileSync(globalConfig,'');
  const executionEnvironment={npm_config_registry:options.registry,npm_config_userconfig:userConfig,
    npm_config_globalconfig:globalConfig,npm_config_cache:join(options.runRoot,'cache'),
    npm_config_update_notifier:'false',npm_config_audit:'false',npm_config_fund:'false',npm_config_progress:'false'};

  const server=createServer((request,response)=>{
    const origin=request.headers.origin;
    if(origin!==undefined){
      rejections.push({kind:'origin',origin:String(origin).slice(0,64),at_ms:performance.now()});
      response.writeHead(403,{'Content-Type':'application/json'});
      response.end(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32600,message:'origin forbidden'}}));
      return;
    }
    const authorization=request.headers.authorization;
    const single=Array.isArray(authorization)?authorization[0]:authorization;
    // Byte-level comparison (run-035 fix 3): Node decodes request headers as latin1, so a header
    // with high bytes yields Buffer lengths that disagree with the UTF-8 length pre-check and
    // timingSafeEqual would throw into the request handler. Compare encoded bytes on both sides.
    const presented=typeof single==='string'?Buffer.from(single,'latin1'):null;
    const secret=Buffer.from(expected,'latin1');
    const authorized=presented!==null&&presented.length===secret.length&&
      (presented.length===0||timingSafeEqual(presented,secret));
    if(!authorized){
      rejections.push({kind:'token',present:single!==undefined,at_ms:performance.now()});
      response.writeHead(401,{'Content-Type':'application/json'});
      response.end(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32000,message:'unauthorized'}}));
      return;
    }
    const chunks:Buffer[]=[];
    request.on('data',(chunk:Buffer)=>chunks.push(chunk));
    request.on('end',()=>{
      let message:{jsonrpc:'2.0';id?:number|string|null;method?:string;params?:Record<string,unknown>};
      try{message=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
      catch{response.writeHead(400,{'Content-Type':'application/json'});response.end('{"error":"bad json"}');return;}
      const method=message.method??'',id=message.id??null;
      const reply=(result:unknown)=>{response.writeHead(200,{'Content-Type':'application/json'});
        response.end(JSON.stringify({jsonrpc:'2.0',id,result}));};
      const failure=(code:number,text:string)=>{response.writeHead(200,{'Content-Type':'application/json'});
        response.end(JSON.stringify({jsonrpc:'2.0',id,error:{code,message:text}}));};
      if(method==='initialize')return reply({protocolVersion:(message.params?.protocolVersion as string)??'2025-06-18',
        capabilities:{tools:{}},serverInfo:{name:'quizs-npm-view',version:'1'}});
      if(method==='notifications/initialized'){response.writeHead(204);response.end();return;}
      if(method==='ping')return reply({});
      if(method==='tools/list')return reply({tools:[{name:'npm_view',
        description:'View registry metadata for one package. package is a package name; fields are optional dotted metadata paths.',
        inputSchema:NPM_VIEW_INPUT_SCHEMA}]});
      if(method==='tools/call'){
        const params=message.params??{},name=String(params.name??'');
        const meta=(params._meta??{}) as Record<string,unknown>,callId=meta['claudecode/toolUseId'];
        if(name!=='npm_view'){
          options.onViolation({callId:typeof callId==='string'?callId:null,exitCode:6,errorClass:'POLICY',
            reason:'channel tool name outside the exposed face',detail:{name}});
          return failure(-32602,'unknown tool');
        }
        if(typeof callId!=='string'||callId.length===0||callId.length>256){
          options.onViolation({callId:null,exitCode:4,errorClass:'PROVIDER_FORMAT',
            reason:'tools/call lacks a usable claudecode/toolUseId',detail:{meta}});
          return failure(-32602,'missing tool use identity');
        }
        if(seenIds.has(callId)){
          options.onViolation({callId,exitCode:4,errorClass:'PROVIDER_FORMAT',reason:'duplicate channel toolUseId',detail:{callId}});
          return failure(-32602,'duplicate tool use identity');
        }
        let parsed:{package:string;fields:string[]};
        try{parsed=validateNpmViewArguments(params.arguments);}
        catch(error){
          options.onViolation({callId,exitCode:6,errorClass:'POLICY',
            reason:'npm_view arguments outside the closed argv contract',
            detail:error instanceof QuizsError?error.details:params.arguments});
          return failure(-32602,'arguments rejected by the closed argv contract');
        }
        seenIds.add(callId);
        const running=queue.then(async()=>{
          options.ledger.record(callId,'intent',{tool:'npm_view',argv:['view',parsed.package,...parsed.fields]});
          const capture=new OutputCapture(options.limits);
          const argv=[options.node,options.npmCli,'view',parsed.package,...parsed.fields];
          const outcome=await runner.run({program:'npm',application:options.node,argv,
            commandLine:windowsCommandLine(argv),environment:executionEnvironment},
            {cwd:options.runRoot,deadlineMonotonicMs:options.deadlineMonotonicMs,signal:options.signal,
              onOutput:(stream,chunk)=>capture.push(stream,chunk)});
          const envelope=options.ledger.publish(capture);
          const state=outcome.exit_code===0?'completed':'failed';
          calls.push({toolUseId:callId,state,exitCode:outcome.exit_code,ended:outcome.ended});
          options.ledger.record(callId,state,{exit_code:outcome.exit_code,ended:outcome.ended,output:envelope});
          return {content:[{type:'text',text:JSON.stringify({exit_code:outcome.exit_code,ended:outcome.ended,
            stdout:envelope.stdout,stderr:envelope.stderr})}]};
        });
        queue=running.catch(()=>undefined);
        running.then(result=>reply(result),()=>failure(-32603,'internal'));
        return;
      }
      return failure(-32601,`method not found: ${method}`);
    });
  });
  // listen() assigns the ephemeral port asynchronously; wait for it before reporting the channel.
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());});
  const address=server.address();
  if(address===null||typeof address==='string')throw new QuizsError('INTERNAL','channel port allocation failed',7);
  return {
    port:address.port,
    token,
    mcpConfigJson:()=>JSON.stringify({mcpServers:{quizs:{type:'http',url:`http://127.0.0.1:${address.port}/mcp`,
      headers:{Authorization:'Bearer ${QUIZS_MCP_TOKEN}'}}}}),
    calls:()=>[...calls],
    attemptedIds:()=>[...seenIds],
    rejections:()=>[...rejections],
    stop:()=>new Promise(resolve=>{server.closeAllConnections?.();server.close(()=>resolve(undefined));}),
  };
}
