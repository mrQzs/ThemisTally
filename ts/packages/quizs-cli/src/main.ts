#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { existsSync, openSync, closeSync, readSync, fstatSync, realpathSync, statSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { encodeEvent, decodeUtf8, parseJson, digest } from '@themis/quizs-base/encoding';
import { SessionStore } from '@themis/quizs-base/store';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { QuizsError, SCHEMA_VERSION, stopReason } from '@themis/quizs-contracts';
import { assertQuizsEvent } from '@themis/quizs-contracts/events-schema';
import type { ExitCode, FakeFixture, JsonObject, Source, Thinking, Budgets } from '@themis/quizs-contracts';
import { runTurn } from '@themis/quizs-core/turn';
import { FakeProvider } from '@themis/quizs-providers/fake';
import { LoopbackSseProvider } from '@themis/quizs-providers/loopback-sse';
import type { ProviderAdapter,ProviderProfile } from '@themis/quizs-contracts/provider';
import { CredentialVault, validateCredentialReference } from '@themis/quizs-auth/credentials';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { readHiddenSecret } from '@themis/quizs-auth/input';
import { isApiWireFormat, listAccountProviders, listProviderPresets, resolveAccountProvider } from '@themis/quizs-auth/account-registry';
import { AccountStore, resolveConfigHome, type AccountSummary } from '@themis/quizs-auth/accounts';
import { fetchAccountUsage, loginAccount, logoutAccount, refreshAccount, updateAccount } from '@themis/quizs-auth/oauth';
import { probeProviderEndpoint } from '@themis/quizs-providers/subscription-routes';
import { runtimeReport } from './runtime.ts';
import { runWorkerRunArgv, runWorkerRunCommand } from './worker-run-cmd.ts';
import {LiveProvider,credentialPartition} from '@themis/quizs-providers/stepfun-provider';
import {STEPFUN_ENDPOINT,STEPFUN_ROUTE} from '@themis/quizs-providers/stepfun';
import {DEEPSEEK_ENDPOINT,DEEPSEEK_ROUTE} from '@themis/quizs-providers/deepseek';
import {MINIMAX_ENDPOINT,MINIMAX_ROUTE} from '@themis/quizs-providers/minimax';
import {GLM_ENDPOINT,GLM_ROUTE} from '@themis/quizs-providers/glm';
import type {LivePlan} from '@themis/quizs-providers/live-plan';
import {BUILD_ID} from '@themis/quizs-base/build-identity';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import {createNativeWorktreeFs} from '@themis/quizs-tools/native-worktree-fs';
import {parseNativeJobLimits} from '@themis/quizs-tools/native-job-limits';
import type {CommandProfile} from '@themis/quizs-tools/command-policy';
import type {OutputLimits} from '@themis/quizs-tools/command-output';
import type {WorktreeTools} from '@themis/quizs-tools/worktree-tools';
import {MAX_REPOSITORY_FILES,MAX_SELECTION_FILES,captureDirectorySnapshot,captureGitSnapshot,captureRepositorySnapshot} from '@themis/quizs-tools/git-snapshot';
import {listProviders} from '@themis/quizs-providers/registry';
import {liveStatus} from '@themis/quizs-providers/live-status';
const CREDENTIAL_IMPORTS:Record<string,[string,string]>={'import-stepfun-env':['STEPFUN_API_KEY',STEPFUN_ENDPOINT],
  'import-deepseek-env':['DEEPSEEK_API_KEY',DEEPSEEK_ENDPOINT],'import-minimax-env':['MINIMAX_API_KEY',MINIMAX_ENDPOINT],
  'import-glm-env':['GLM_API_KEY',GLM_ENDPOINT]};
const LIVE_ROUTES:Record<string,{profileId:string}>={stepfun:STEPFUN_ROUTE,deepseek:DEEPSEEK_ROUTE,minimax:MINIMAX_ROUTE,glm:GLM_ROUTE};

const stringFlags=['provider','model','thinking','on-unsupported','tools','system-append','session-dir','session-id','provider-state-dir','cwd','readonly-root',
  'deadline','prompt','fake-script','endpoint','max-requests','max-tool-calls','max-input-bytes','max-response-bytes','max-object-bytes',
  'tool-preview-bytes','heartbeat-ms','final-reserve-ms','credential-ref','live-plan','provider-profile','memory-files','qualification','read-snapshot',
  'worktree-runner','worktree-fs','command-profile','output-limits','job-limits','job-runner','max-format-recoveries','max-command-denials',
  'repository','oid','paths-file','git-executable','dir','attempt-id','live-dir','overlay-dir','final-schema','launch-fd',
  'account','mode','token','api-key','label','code','base-url','api-format','notes','website-url'];
const booleanFlags=['test-mode','resume','help','version','worktree','confirm-terminal','all-files','no-browser','json'];
let outputDeadline=Date.now()+5000;
let outputBroken=false;
const secrets=new SecretGuard();
process.stdout.on('error',()=>{outputBroken=true;});
async function write(value:unknown):Promise<void> {
  return writeJson(value,true);
}
async function writeJson(value:unknown,quizs:boolean):Promise<void> {
  secrets.assertSafe(value);
  if(outputBroken)throw new QuizsError('TRANSPORT','stdout is closed');
  const line=encodeEvent(value);
  secrets.assertSafe(line);
  if(quizs&&value!==null&&typeof value==='object'&&Object.hasOwn(value,'type'))assertQuizsEvent(value);
  await new Promise<void>((done,reject)=>{
    const timer=setTimeout(()=>{
      outputBroken=true;
      process.stdout.destroy();
      reject(new QuizsError('TRANSPORT','stdout backpressure exceeded deadline'));
    },Math.max(1,Math.min(5000,outputDeadline-Date.now())));
    process.stdout.write(line,'utf8',error=>{
      clearTimeout(timer);
      if(error){outputBroken=true;reject(error);}else done();
    });
  });
}
function readExplicit(path:string):{path:string;text:string} {
  const absolute=resolve(path);
  const fd=openSync(absolute,'r');
  try {
    const info=fstatSync(fd);
    if(!info.isFile() || info.size>4*1024*1024)throw new QuizsError('USAGE','Explicit input must be a regular file of at most 4 MiB',2);
    const buffer=Buffer.alloc(Math.min(info.size+1,4*1024*1024+1));
    let offset=0;
    while(offset<buffer.length){const size=readSync(fd,buffer,offset,buffer.length-offset,null);if(size===0)break;offset+=size;}
    if(offset>info.size)throw new QuizsError('USAGE','Input changed during read; retry with a stable snapshot',2);
    return {path:absolute,text:decodeUtf8(buffer.subarray(0,offset))};
  }finally{closeSync(fd);}
}
function directory(path:string):string {
  const absolute=realpathSync(resolve(path));
  if(!statSync(absolute).isDirectory())throw new QuizsError('USAGE','Expected an existing directory',2);
  return absolute;
}
async function doctor():Promise<ExitCode> {
  const runtime=runtimeReport();
  const temporary=mkdtempSync(join(tmpdir(),'quizs-doctor-'));
  const store=new SessionStore(temporary);
  try {
    await write({schema_version:SCHEMA_VERSION,node:process.version,platform:process.platform,architecture:process.arch,sqlite:store.sqliteVersion,
      sqlite_journal:store.db.pragma('journal_mode',{simple:true}),sqlite_synchronous:store.db.pragma('synchronous',{simple:true}),
      database:store.integrity(),runtime,runtime_supported:runtime.supported,test_only:true,
      test_providers:['fake','loopback-sse'],real_provider:'STEPFUN_REQUIRES_CERTIFICATE',live_qualification:'NOT_CHECKED',implementation_digest:BUILD_ID,
      tt_integration:'SHARED_BOUND_WITH_VERSIONED_DELTA',bun_qualification:'SEE_BUILD_EVIDENCE',qualification_evidence:'docs/prototype/q1-matrix.json',os_sandbox:'NOT_SUPPORTED',
      power_loss_durability:process.platform==='win32'?'NOT_QUALIFIED_DIRECTORY_FSYNC':'NOT_QUALIFIED_POWER_LOSS',
      startup_environment:'NOT_ATTESTED_BY_JAVASCRIPT',external_model_requests:0});
  }finally{store.close();rmSync(temporary,{recursive:true,force:true});}
  return runtime.supported?0:2;
}
async function main():Promise<ExitCode> {
  const rawArgs=process.argv.slice(2);
  if(rawArgs[0]==='worker'&&rawArgs[1]==='run'&&!rawArgs.includes('--help')&&!rawArgs.includes('--version')){
    return (await runWorkerRunArgv(rawArgs.slice(2))) as ExitCode;
  }
  const parsed=parseArgs({args:rawArgs,strict:true,allowPositionals:true,tokens:true,
    options:Object.fromEntries([...stringFlags.map(k=>[k,{type:'string' as const}]),...booleanFlags.map(k=>[k,{type:'boolean' as const}])])});
  const seen=new Set<string>();
  for(const token of parsed.tokens){if(token.kind==='option'){if(seen.has(token.name))throw new QuizsError('USAGE','Repeated option',2);seen.add(token.name);}}
  const values=parsed.values as Record<string,string|boolean|undefined>;
  const required=(key:string):string=>{const value=values[key];if(typeof value!=='string'||value==='')throw new QuizsError('USAGE',`Missing --${key}`,2);return value;};
  const integer=(text:string):number=>{if(!/^(0|[1-9][0-9]*)$/.test(text)||!Number.isSafeInteger(Number(text)))throw new QuizsError('USAGE','Expected a non-negative integer',2);return Number(text);};
  if(values.version){process.stdout.write(`quizs 3.0.0 (${BUILD_ID.slice(0,12)})\n`);return 0;}
  if(values.help){
    process.stderr.write([
      'Quizs prototype',
      '  worker run --launch-fd HANDLE',
      '  worker turn --provider fake|loopback-sse ... --test-mode',
      '  qualify turn --provider stepfun|deepseek|minimax|glm --live-plan PLAN.json --provider-profile PROFILE.json ...',
      '  worker turn --provider stepfun|deepseek|minimax|glm --live-plan PLAN.json --provider-profile PROFILE.json --qualification CERT.json ...',
      '  Turn inputs: --model MODEL --thinking LEVEL --tools read,write,ls|none --system-append FILE --prompt @FILE',
      '    --session-dir DIR --session-id ID --cwd DIR --readonly-root DIR --deadline UNIX_MS [--resume]',
      '  StepFun memory fixtures: --memory-files FILE.json; simulated files only.',
      '  Frozen read-only source: --read-snapshot MANIFEST_REF; tools read,grep,find,ls.',
      '  Final-answer schema: --final-schema FILE (JSON Schema, fenced JSON final policy only); a parsed final that misses it',
      '    spends the one format correction, which names the failing paths; otherwise it is delivered unchanged.',
      '  Live worktree domain: worker turn ... --worktree --worktree-runner EXE --worktree-fs EXE --command-profile FILE --output-limits FILE --job-limits FILE --max-format-recoveries N',
      '    [--max-command-denials N] (default 0: a denied command, unknown tool name or refused path form ends the turn;',
      '    above 0 the batch runs nothing and returns feedback, until the bound)',
      '    --job-limits FILE; tools bash,read,grep,find,ls,edit,write. Job limits are an explicit file because the native',
      '    launcher rebuilds the environment from fixed variables. Unavailable native components fail closed; no plain-spawn fallback.',
      '  session inspect|events|recover --session-dir DIR --session-id ID',
      '  snapshot capture --session-dir DIR --repository ABS_DIR --oid TREE_OR_COMMIT --paths-file PATHS.json --git-executable ABS_GIT',
      '    Freezes the listed Git paths into the session store for a later --read-snapshot.',
      '  snapshot capture --session-dir DIR --dir ABS_DIR --git-executable ABS_GIT',
      '    Freezes the UTF-8 files under a directory that is not in Git; prints the files it skipped.',
      '  permits list --provider-state-dir DIR',
      '    Prints the permits that still wait for or occupy a provider slot.',
      '  permits release --provider-state-dir DIR --attempt-id ID --confirm-terminal',
      '    After the provider console shows that request ended: unknown_remote -> complete, receipt under DIR/permit-reconciliations.',
      '  providers list',
      '    Prints the approved live routes: profile id, model, thinking levels, limits and billing. No credential, no request.',
      '  live status --live-dir DIR [--provider-state-dir DIR]',
      '    Judges DIR/profile.json, plan.json and qualification.json without the credential: ready, expired, build_mismatch,',
      '    invalid or missing, with the limits a worker turn would run under. The seal is checked only by a worker turn.',
      '    With the provider state directory it adds permits: the capacity of the route, what holds it, and how much of that belongs',
      '    to workers that are gone (null when the live files cannot name a route).',
      '  auth set|check|remove|import-stepfun-env|import-deepseek-env|import-minimax-env|import-glm-env --credential-ref quizs:provider:NAME',
      '  auth providers [--json]',
      '    Lists all 14 account providers: claude-sub|codex-sub|gemini-oauth|copilot-oauth|qwen-oauth|cursor-sub|windsurf-sub|antigravity-oauth|openai-api|anthropic-api|deepseek-api|stepfun-api|minimax-api|glm-api',
      '  auth login --provider <ID> [--account ID] [--mode pkce|device_code|token|api_key] [--token TOKEN | --api-key KEY] [--label LABEL] [--no-browser] [--code CODE] [--json]',
      '  auth list [--json]',
      '  auth usage [--account ID] [--json]',
      '  auth refresh --account ID [--json]',
      '  auth logout --account ID [--json]',
      '  doctor',
      '  runtime',
      'Native launchers require command words first and supply shared provider-state-dir.',
      'Direct source/compiled execution requires --provider-state-dir SHARED_DIR.',
      'auth set reads hidden terminal input; import-stepfun-env reads only STEPFUN_API_KEY, import-deepseek-env only DEEPSEEK_API_KEY, import-minimax-env only MINIMAX_API_KEY, import-glm-env only GLM_API_KEY.',
      'Ordinary live workers require a current capability certificate and an explicitly approved plan.',
      'See README.md and docs/prototype/q1-status.html for limits and qualification evidence.',
      '',
    ].join('\n'));return 0;
  }
  const [command,subcommand,...rest]=parsed.positionals;
  if(rest.length)throw new QuizsError('USAGE','Unexpected positional arguments',2);
  if(command==='doctor' && !subcommand && seen.size===0)return doctor();
  if(command==='runtime' && !subcommand && seen.size===0){const rt=runtimeReport();await write({ok:true,runtime:rt.name,version:'3.0.0',bun_version:rt.name==='bun'?rt.version:null,build_id:BUILD_ID});return 0;}
  if(command==='auth'&&['set','check','remove',...Object.keys(CREDENTIAL_IMPORTS)].includes(subcommand??'')){
    if([...seen].some(k=>k!=='credential-ref'))throw new QuizsError('USAGE','Unsupported credential option',2);
    const ref=required('credential-ref');validateCredentialReference(ref);const vault=new CredentialVault();
    if(subcommand==='set'){
      const value=await readHiddenSecret();secrets.register(value);secrets.assertSafe(ref);await vault.set(ref,value);
      outputDeadline=Date.now()+5000;await write({credential_ref:ref,stored:true});
    }else if(subcommand!==undefined&&Object.hasOwn(CREDENTIAL_IMPORTS,subcommand)){
      const [source,endpoint]=CREDENTIAL_IMPORTS[subcommand]!;
      const value=process.env[source];delete process.env[source];
      if(value===undefined||value==='')throw new QuizsError('CREDENTIAL_MISSING',`Explicit ${source} source is missing`,2);
      secrets.register(value);secrets.assertSafe(ref);await vault.set(ref,value);
      await write({credential_ref:ref,stored:true,source,account_partition:credentialPartition(ref,endpoint,value)});
    }else if(subcommand==='remove')await write({credential_ref:ref,removed:await vault.remove(ref)});
    else {await vault.use(ref,secrets,()=>{});await write({credential_ref:ref,available:true});}
    return 0;
  }
  if(command==='auth'&&subcommand==='providers'){
    if([...seen].some(k=>k!=='json'))throw new QuizsError('USAGE','Unsupported auth providers option',2);
    await write({ok:true,config_home:resolveConfigHome(),providers:listAccountProviders(),presets:listProviderPresets()});
    return 0;
  }
  if(command==='auth'&&subcommand==='login'){
    const allowed=['provider','account','mode','token','api-key','label','code','base-url','api-format','model','notes','website-url','no-browser','json'];
    if([...seen].some(k=>!allowed.includes(k)))throw new QuizsError('USAGE','Unsupported auth login option',2);
    const providerId=required('provider');
    const descriptor=resolveAccountProvider(providerId);
    const accountId=typeof values.account==='string'&&values.account.length>0?values.account:`${descriptor?.id ?? providerId}-default`;
    const explicitToken=typeof values.token==='string'?values.token:undefined;
    const explicitApiKey=typeof values['api-key']==='string'?values['api-key']:undefined;
    const explicitMode=typeof values.mode==='string'?values.mode:undefined;
    const rawMode=
      explicitMode ??
      (descriptor?.category==='api_key'
        ?'api_key'
        :explicitApiKey!==undefined
          ?'api_key'
          :explicitToken!==undefined
            ?'token'
            :descriptor?.authModes[0]==='device_code'
              ?'device_code'
              :'pkce');
    if(rawMode!=='pkce'&&rawMode!=='device_code'&&rawMode!=='token'&&rawMode!=='api_key'){
      throw new QuizsError('USAGE','--mode must be pkce, device_code, token, or api_key',2);
    }
    let tokenValue:string|undefined;
    let apiKeyValue:string|undefined;
    if(rawMode==='api_key'){
      const given=explicitApiKey ?? explicitToken;
      apiKeyValue=given!==undefined&&given.length>0?given:await readHiddenSecret();
      secrets.register(apiKeyValue);
    }else if(rawMode==='token'){
      tokenValue=explicitToken!==undefined&&explicitToken.length>0?explicitToken:await readHiddenSecret();
      secrets.register(tokenValue);
    }
    const noBrowser=values['no-browser']===true;
    const codeValue=typeof values.code==='string'?values.code:undefined;
    if(rawMode==='pkce'&&noBrowser&&!codeValue){
      throw new QuizsError('USAGE','Provide --code <authorization-code> when using --no-browser',2);
    }
    const rawApiFormat=typeof values['api-format']==='string'?values['api-format']:undefined;
    if(rawApiFormat!==undefined&&!isApiWireFormat(rawApiFormat)){
      throw new QuizsError('USAGE',`Unsupported --api-format: ${rawApiFormat}`,2);
    }
    const asJson=values.json===true;
    const account=await loginAccount({
      provider:providerId,
      accountId,
      mode:rawMode,
      ...(tokenValue!==undefined?{token:tokenValue}:{}),
      ...(apiKeyValue!==undefined?{apiKey:apiKeyValue}:{}),
      ...(codeValue!==undefined?{code:codeValue}:{}),
      ...(typeof values.label==='string'&&values.label.length>0?{label:values.label}:{}),
      ...(typeof values['base-url']==='string'&&values['base-url'].length>0?{baseUrl:values['base-url']}:{}),
      ...(rawApiFormat!==undefined?{apiFormat:rawApiFormat}:{}),
      ...(typeof values.model==='string'&&values.model.length>0?{defaultModel:values.model}:{}),
      ...(typeof values.notes==='string'&&values.notes.length>0?{notes:values.notes}:{}),
      ...(typeof values['website-url']==='string'&&values['website-url'].length>0?{websiteUrl:values['website-url']}:{}),
      noBrowser,
      guard:secrets,
      ...(asJson?{}:{
        onAuthorizeUrl:(url:string)=>{process.stderr.write(`请在浏览器打开授权链接：${url}\n`);},
        onDeviceCode:(info:{user_code:string;verification_uri:string;verification_uri_complete?:string|undefined})=>{
          process.stderr.write(`请在浏览器打开设备授权页面：${info.verification_uri}\n`);
          if(info.verification_uri_complete){
            process.stderr.write(`快捷授权链接：${info.verification_uri_complete}\n`);
          }
          process.stderr.write(`并输入设备验证码：${info.user_code}\n`);
        },
        onRiskWarning:(warning:string)=>{process.stderr.write(`${warning}\n`);},
      }),
    });
    outputDeadline=Date.now()+5000;
    await write({ok:true,account});
    return 0;
  }
  if(command==='auth'&&(subcommand==='update'||subcommand==='edit')){
    const allowed=['account','label','base-url','api-format','model','notes','website-url','api-key','token','json'];
    if([...seen].some(k=>!allowed.includes(k)))throw new QuizsError('USAGE','Unsupported auth update option',2);
    const rawApiFormat=typeof values['api-format']==='string'?values['api-format']:undefined;
    if(rawApiFormat!==undefined&&rawApiFormat!==''&&!isApiWireFormat(rawApiFormat)){
      throw new QuizsError('USAGE',`Unsupported --api-format: ${rawApiFormat}`,2);
    }
    const apiKey=typeof values['api-key']==='string'&&values['api-key'].length>0?values['api-key']:undefined;
    const token=typeof values.token==='string'&&values.token.length>0?values.token:undefined;
    if(apiKey)secrets.register(apiKey);
    if(token)secrets.register(token);
    const account=await updateAccount({
      accountId:required('account'),
      ...(typeof values.label==='string'?{label:values.label}:{}),
      ...(typeof values['base-url']==='string'?{baseUrl:values['base-url']}:{}),
      ...(rawApiFormat!==undefined?{apiFormat:rawApiFormat===''?null:rawApiFormat}:{}),
      ...(typeof values.model==='string'?{defaultModel:values.model}:{}),
      ...(typeof values.notes==='string'?{notes:values.notes}:{}),
      ...(typeof values['website-url']==='string'?{websiteUrl:values['website-url']}:{}),
      ...(apiKey!==undefined?{apiKey}:{}),
      ...(token!==undefined?{token}:{}),
      guard:secrets,
    });
    outputDeadline=Date.now()+5000;
    await write({ok:true,account});
    return 0;
  }
  if(command==='auth'&&subcommand==='test'){
    const allowed=['account','provider','base-url','api-format','api-key','token','model','json'];
    if([...seen].some(k=>!allowed.includes(k)))throw new QuizsError('USAGE','Unsupported auth test option',2);
    const rawApiFormat=typeof values['api-format']==='string'?values['api-format']:undefined;
    if(rawApiFormat!==undefined&&!isApiWireFormat(rawApiFormat)){
      throw new QuizsError('USAGE',`Unsupported --api-format: ${rawApiFormat}`,2);
    }
    const result=await probeProviderEndpoint({
      ...(typeof values.account==='string'&&values.account.length>0?{accountId:values.account}:{}),
      ...(typeof values.provider==='string'&&values.provider.length>0?{provider:values.provider}:{}),
      ...(typeof values['base-url']==='string'&&values['base-url'].length>0?{baseUrl:values['base-url']}:{}),
      ...(rawApiFormat!==undefined?{apiFormat:rawApiFormat}:{}),
      ...(typeof values['api-key']==='string'&&values['api-key'].length>0?{apiKey:values['api-key']}:{}),
      ...(typeof values.token==='string'&&values.token.length>0?{token:values.token}:{}),
      ...(typeof values.model==='string'&&values.model.length>0?{model:values.model}:{}),
      guard:secrets,
    });
    outputDeadline=Date.now()+5000;
    await write({ok:true,...result});
    return result.reachable&&result.auth_ok!==false?0:result.auth_ok===false?2:4;
  }
  if(command==='auth'&&subcommand==='list'){
    if([...seen].some(k=>k!=='json'))throw new QuizsError('USAGE','Unsupported auth list option',2);
    const store=new AccountStore();
    const accounts=await store.list();
    await write({ok:true,config_home:store.configHome,accounts});
    return 0;
  }
  if(command==='auth'&&subcommand==='usage'){
    if([...seen].some(k=>k!=='account'&&k!=='json'))throw new QuizsError('USAGE','Unsupported auth usage option',2);
    if(typeof values.account==='string'&&values.account.length>0){
      const account=await fetchAccountUsage({accountId:values.account,guard:secrets});
      await write({ok:true,account});
      return 0;
    }
    const store=new AccountStore();
    const existing=await store.list();
    const accounts:AccountSummary[]=[];
    for(const entry of existing){
      accounts.push(await fetchAccountUsage({accountId:entry.account_id,store,guard:secrets}));
    }
    await write({ok:true,accounts});
    return 0;
  }
  if(command==='auth'&&subcommand==='refresh'){
    if([...seen].some(k=>k!=='account'&&k!=='json'))throw new QuizsError('USAGE','Unsupported auth refresh option',2);
    const account=await refreshAccount({accountId:required('account'),guard:secrets});
    await write({ok:true,account});
    return 0;
  }
  if(command==='auth'&&subcommand==='logout'){
    if([...seen].some(k=>k!=='account'&&k!=='json'))throw new QuizsError('USAGE','Unsupported auth logout option',2);
    const result=await logoutAccount({accountId:required('account')});
    await write({ok:true,...result});
    return 0;
  }
  if(command==='session' && ['inspect','events','recover'].includes(subcommand ?? '')){
    if([...seen].some(k=>!['session-dir','session-id'].includes(k)))throw new QuizsError('USAGE','Unsupported session option',2);
    const id=required('session-id');
    const store=new SessionStore(directory(required('session-dir')));
    try {
      if(subcommand==='events'){for(const event of store.iterateEvents(id))await write(event);}
      else if(subcommand==='recover')await write(store.recover(id));
      else {const session=store.session(id);await write({...session,stable_prefix_digest:digest('stable-prefix',session.snapshot.stable),integrity:store.integrity()});}
    }finally{store.close();}
    return 0;
  }
  if(command==='snapshot'&&subcommand==='capture'){
    // A TT host freezes each turn's inputs here, then hands the manifest to worker turn --read-snapshot in the same store.
    const fromDirectory=seen.has('dir'),wholeTree=values['all-files']===true;
    const allowed=['session-dir','git-executable',...(fromDirectory?['dir']:wholeTree?['repository','oid','all-files','overlay-dir']:['repository','oid','paths-file'])];
    if([...seen].some(k=>!allowed.includes(k)))throw new QuizsError('USAGE','Unsupported snapshot option',2);
    const budgets={maxFiles:MAX_SELECTION_FILES,maxFileBytes:4*1024*1024,maxTotalBytes:64*1024*1024,maxManifestBytes:4*1024*1024,maxTreeListingBytes:64*1024*1024,timeoutMs:120000};
    if(wholeTree){
      // A repository view: every text blob of the tree, the turn's copied inputs laid over it. Its file budget is the view's own.
      const store=new SessionStore(directory(required('session-dir')));
      try{
        const captured=await captureRepositorySnapshot({gitExecutable:required('git-executable'),repository:directory(required('repository')),oid:required('oid'),
          overlayDirectory:values['overlay-dir']===undefined?null:directory(values['overlay-dir'] as string),...budgets,maxFiles:MAX_REPOSITORY_FILES},store);
        await write({manifest_ref:captured.manifest_ref,files:captured.manifest.entries.length,bytes:captured.manifest.total_bytes,
          overlay_files:captured.manifest.source.overlay_files,skipped:captured.skipped});
      }finally{store.close();}
      return 0;
    }
    const paths=fromDirectory?null:parseJson(readFileSync(required('paths-file'),'utf8'));
    if(paths!==null&&(!Array.isArray(paths)||!paths.every(path=>typeof path==='string')))throw new QuizsError('USAGE','The paths file must hold a JSON array of relative paths',2);
    const store=new SessionStore(directory(required('session-dir')));
    try{
      const captured=paths===null
        ?await captureDirectorySnapshot({gitExecutable:required('git-executable'),directory:directory(required('dir')),...budgets},store)
        :{...await captureGitSnapshot({gitExecutable:required('git-executable'),repository:required('repository'),oid:required('oid'),paths,...budgets},store),skipped:[]};
      await write({manifest_ref:captured.manifest_ref,files:captured.manifest.entries.length,bytes:captured.manifest.total_bytes,skipped:captured.skipped});
    }finally{store.close();}
    return 0;
  }
  if(command==='permits'&&['list','release'].includes(subcommand??'')){
    const allowed=['provider-state-dir',...(subcommand==='release'?['attempt-id','confirm-terminal']:[])];
    if([...seen].some(k=>!allowed.includes(k)))throw new QuizsError('USAGE','Unsupported permits option',2);
    const state=directory(required('provider-state-dir'));
    // Opening a store creates one; a mistyped directory must not look like an empty queue.
    if(!existsSync(join(state,'provider-permits.sqlite')))throw new QuizsError('USAGE','No provider permit store in this directory',2);
    if(subcommand==='release'&&values['confirm-terminal']!==true)throw new QuizsError('USAGE','permits release requires --confirm-terminal after the provider console shows the request ended',2);
    const permits=new ProviderPermitStore(state);
    try{
      if(subcommand==='list')await write(permits.listOpen());
      else await write(permits.releaseUnknownRemote(required('attempt-id')));
    }finally{permits.close();}
    return 0;
  }
  // Read-only facts for a host that lets a user choose a route and shows whether its live files are usable.
  if(command==='providers'&&subcommand==='list'){
    if(seen.size)throw new QuizsError('USAGE','providers list takes no options',2);
    await write({schema_version:'quizs.providers.v1',build_id:BUILD_ID,providers:listProviders()});
    return 0;
  }
  if(command==='live'&&subcommand==='status'){
    if([...seen].some(k=>k!=='live-dir'&&k!=='provider-state-dir'))throw new QuizsError('USAGE','Unsupported live option',2);
    const state=seen.has('provider-state-dir')?directory(required('provider-state-dir')):undefined;
    // Same rule as permits list: opening a store creates one, and a mistyped directory must not look like free capacity.
    if(state!==undefined&&!existsSync(join(state,'provider-permits.sqlite')))throw new QuizsError('USAGE','No provider permit store in this directory',2);
    await write(liveStatus(directory(required('live-dir')),state));
    return 0;
  }
  if(command==='worker'&&subcommand==='run'){
    return (await runWorkerRunCommand(values,seen)) as ExitCode;
  }
  const qualification=command==='qualify'&&subcommand==='turn';
  if((command!=='worker'||subcommand!=='turn')&&!qualification)throw new QuizsError('USAGE','Expected worker run, worker turn, qualify turn, session inspect|events|recover, snapshot capture, permits list|release, providers list, live status, or doctor',2);
  if(seen.has('credential-ref'))throw new QuizsError('USAGE','Worker credentials must be bound inside an approved live plan',2);
  if(!runtimeReport().supported)throw new QuizsError('RUNTIME_UNSUPPORTED','Requires Bun 1.4.2 or Node 24.19.0 through 24.x',2);
  const providerId=required('provider');
  if(!['fake','loopback-sse',...Object.keys(LIVE_ROUTES)].includes(providerId))throw new QuizsError('UNSUPPORTED_PROVIDER','Supported providers: fake, loopback-sse, stepfun, deepseek, minimax, glm',2);
  const isLive=Object.hasOwn(LIVE_ROUTES,providerId);
  if(qualification&&!isLive)throw new QuizsError('USAGE','Qualification commands require a real provider',2);
  if(isLive&&values['test-mode'])throw new QuizsError('TEST_ONLY','Real qualification does not accept test-mode transport injection',2);
  if(!isLive&&(!values['test-mode'] || process.env.NODE_ENV==='production'))throw new QuizsError('TEST_ONLY','Test providers require --test-mode outside production',2);
  if(!isLive&&['live-plan','provider-profile','qualification','memory-files'].some(key=>seen.has(key)))throw new QuizsError('USAGE','Live options are not supported by test providers',2);
  if(isLive&&(seen.has('fake-script')||seen.has('endpoint')))throw new QuizsError('USAGE','Live route and memory fixtures require their explicit approved inputs',2);
  if(qualification&&seen.has('qualification'))throw new QuizsError('USAGE','Probe commands issue evidence rather than consume ordinary-worker certificates',2);
  if(providerId==='fake'&&values.endpoint!==undefined)throw new QuizsError('USAGE','Fake provider does not accept --endpoint',2);
  if(providerId==='loopback-sse'&&values['fake-script']!==undefined)throw new QuizsError('USAGE','Loopback provider does not accept --fake-script',2);
  const model=required('model');
  const thinking=required('thinking');
  if(!['off','low','medium','high','xhigh','max'].includes(thinking))throw new QuizsError('USAGE','Invalid thinking level',2);
  const onUnsupported=values['on-unsupported'] ?? 'reject';
  if(onUnsupported!=='reject'&&onUnsupported!=='cap')throw new QuizsError('USAGE','Invalid unsupported-thinking policy',2);
  const toolList=required('tools');
  const tools=toolList==='none'?[]:toolList.split(',');
  if(values['read-snapshot']!==undefined&&values['memory-files']!==undefined)throw new QuizsError('USAGE','Read-only snapshots cannot be combined with memory fixtures',2);
  const cwd=directory(required('cwd')),readonlyRoot=directory(required('readonly-root'));
  const system=readExplicit(required('system-append'));
  const promptPath=required('prompt');
  if(!promptPath.startsWith('@')||promptPath.length===1)throw new QuizsError('USAGE','Prompt must use @FILE',2);
  const prompt=readExplicit(promptPath.slice(1));
  let provider:ProviderAdapter|undefined,initialFiles:Record<string,string>|undefined;
  let memorySource:ReturnType<typeof readExplicit>|undefined;
  if(providerId==='fake'){
    const script=readExplicit(required('fake-script'));
    let fixture:FakeFixture;
    try{fixture=parseJson(script.text) as FakeFixture;}
    catch{throw new QuizsError('USAGE','Invalid fixture JSON',2);}
    provider=new FakeProvider(fixture);initialFiles=fixture.files;
  }else if(providerId==='loopback-sse')provider=new LoopbackSseProvider({endpoint:required('endpoint'),testMode:true});
  else if(values['memory-files']!==undefined){memorySource=readExplicit(required('memory-files'));initialFiles=parseJson(memorySource.text) as Record<string,string>;}
  const deadline=integer(required('deadline'));
  outputDeadline=deadline+1000;
  const budgets:Partial<Budgets>={};
  // An explicit budget list, not a max-* prefix: a non-budget option that happens to start with max-
  // (for example --max-format-recoveries) would otherwise be folded into the turn budgets and rejected
  // by the closed init-event budgets schema.
  for(const flag of ['max-requests','max-tool-calls','max-input-bytes','max-response-bytes','max-object-bytes','tool-preview-bytes','heartbeat-ms','final-reserve-ms'])
    if(values[flag]!==undefined)budgets[flag.replaceAll('-','_') as keyof Budgets]=integer(values[flag] as string);
  const sources:Source[]=[{source_id:'role',kind:'explicit_file',path:system.path,digest:digest('source',system.text),layer:'L1'},
    {source_id:'prompt',kind:'explicit_file',path:prompt.path,digest:digest('source',prompt.text),layer:'L4'}];
  if(memorySource)sources.push({source_id:'memory_fixture',kind:'explicit_file',path:memorySource.path,digest:digest('source',memorySource.text),layer:'L1'});
  let finalSchema:JsonObject|undefined;
  if(values['final-schema']!==undefined){
    const source=readExplicit(required('final-schema'));
    try{finalSchema=parseJson(source.text) as JsonObject;}catch{throw new QuizsError('USAGE','Final-answer schema must be a JSON object of at most 64 KiB',2);}
    sources.push({source_id:'final_schema',kind:'explicit_file',path:source.path,digest:digest('source',source.text),layer:'L1'});
  }
  // Worktree mode binds the production native execution domain. Every component is required and
  // validated at construction; an unavailable runner or file backend fails closed with a usage
  // error and never falls back to a plain spawn (E-18).
  let worktree:WorktreeTools|undefined;
  if(values.worktree){
    if(values['read-snapshot']!==undefined||values['memory-files']!==undefined)
      throw new QuizsError('USAGE','Worktree mode cannot be combined with snapshots or memory fixtures',2);
    const jobLimits=parseNativeJobLimits(readExplicit(required('job-limits')).text);
    // Bounded provider argument-format recovery (E-12): an explicit per-turn bound, part of the stable
    // context. The bound is finite so a broken provider cannot keep a turn open indefinitely.
    const formatRecoveryLimit=integer(required('max-format-recoveries'));
    if(formatRecoveryLimit>16)throw new QuizsError('USAGE','Format recovery bound is at most 16 per turn',2);
    // TT M11/M17: batches with a policy denial (a denied command, an unknown tool name, a refused path form) the turn may
    // re-plan after (default 0 keeps the latch at the first denial).
    const denials=values['max-command-denials'],commandDenialLimit=typeof denials==='string'?integer(denials):0;
    if(commandDenialLimit>16)throw new QuizsError('USAGE','Command denial bound is at most 16 per turn',2);
    worktree={profile:parseJson(readExplicit(required('command-profile')).text) as unknown as CommandProfile,
      limits:parseJson(readExplicit(required('output-limits')).text) as unknown as OutputLimits,
      runner:createNativeCommandRunner(resolve(required('worktree-runner')),jobLimits),
      fs:createNativeWorktreeFs(resolve(required('worktree-fs'))),formatRecoveryLimit,commandDenialLimit};
  }else if(['worktree-runner','worktree-fs','command-profile','output-limits','job-limits','job-runner','max-format-recoveries','max-command-denials'].some(key=>seen.has(key)))
    throw new QuizsError('USAGE','Worktree options require --worktree',2);
  const sessionId=required('session-id');
  const providerStateDirectory=resolve(required('provider-state-dir'));
  const sessionDirectory=resolve(required('session-dir'));
  let store:SessionStore|undefined;
  let permits:ProviderPermitStore|undefined;
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  process.on('SIGINT',cancel);process.on('SIGTERM',cancel);process.on('SIGBREAK',cancel);
  let exitCode:ExitCode=7,cleanupFailed=false;
  try {
    if(isLive){
      const plan=parseJson(readExplicit(required('live-plan')).text) as unknown as LivePlan;
      const profile=parseJson(readExplicit(required('provider-profile')).text) as unknown as ProviderProfile;
      if(profile?.id!==LIVE_ROUTES[providerId]!.profileId)throw new QuizsError('ROUTE_BINDING','The provider profile belongs to another --provider route',2);
      provider=await LiveProvider.open({plan,profile,
        stateDirectory:providerStateDirectory,vault:new CredentialVault(),guard:secrets,mode:qualification?'qualification':'worker',
        ...(values.qualification!==undefined?{certificate:parseJson(readExplicit(required('qualification')).text)}:{})});
    }
    secrets.assertSafe({sessionDirectory,cwd,readonlyRoot});
    store=new SessionStore(sessionDirectory,budgets.max_object_bytes,secrets);
    permits=new ProviderPermitStore(providerStateDirectory);
    exitCode=await runTurn({store,permits,sessionId,prompt:prompt.text,system:system.text,cwd,readonlyRoot,provider:provider!,tools,model,
      thinking:thinking as Thinking,deadline,testMode:values['test-mode']===true,qualification,resume:values.resume===true,onUnsupported,sources,budgets,signal:controller.signal,onEvent:write,
      ...(initialFiles!==undefined?{initialFiles}:{}),...(worktree?{worktree}:{}),...(finalSchema!==undefined?{finalSchema}:{}),
      ...(values['read-snapshot']!==undefined?{readSnapshot:required('read-snapshot')}:{})});
  }finally{
    try{permits?.close();}catch{cleanupFailed=true;}
    finally{process.off('SIGINT',cancel);process.off('SIGTERM',cancel);process.off('SIGBREAK',cancel);store?.close();if(provider instanceof LiveProvider)provider.close();}
  }
  // A terminal event is already authoritative. A process-cleanup failure must
  // not be represented as another startup result or erase a policy denial.
  if(cleanupFailed){
    try{const message='Provider permit cleanup failed; inspect shared state\n';secrets.assertSafe(message);process.stderr.write(message);}catch{process.stderr.write('\n');}
    if(exitCode!==6)return 7;
  }
  return exitCode;
}

try{process.exitCode=await main();}
catch(error){
  const known=error instanceof QuizsError;
  const runtimeCode=(error as NodeJS.ErrnoException).code;
  const usage=!known && (error instanceof SyntaxError||error instanceof TypeError||runtimeCode?.startsWith('ERR_PARSE_ARGS')||['ENOENT','ENOTDIR','EACCES'].includes(runtimeCode ?? ''));
  const code=known?error.exitCode:usage?2:7;
  const safeMessage=known?error.message:usage?'Invalid arguments or explicit input file':'Internal failure; inspect session state';
  try{secrets.assertSafe(safeMessage);process.stderr.write(`${safeMessage}\n`);}
  catch{process.stderr.write('\n');} // Even fixed diagnostic words may overlap a registered low-entropy credential.
  const fatal={schema_version:SCHEMA_VERSION,event_id:randomUUID(),session_id:null,turn_id:null,seq:1,type:'result',at:new Date().toISOString(),
    stop_reason:stopReason(code),exit_code:code,error_class:known?error.errorClass:usage?'USAGE':'INTERNAL',final_text:''};
  try{await write(fatal);}catch{/* The authoritative outbox remains available if a turn was admitted. */}
  process.exitCode=code;
}
