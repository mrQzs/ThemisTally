import { randomUUID } from 'node:crypto';
import { canonicalJson, digest, parseJson } from '@themis/quizs-base/encoding';
import { SessionStore } from '@themis/quizs-base/store';
import { providerPermitScope } from '@themis/quizs-base/permit-scope';
import type { ProviderPermitStore, Permit } from '@themis/quizs-base/permits';
import { DEFAULT_BUDGETS, QuizsError, stopReason } from '@themis/quizs-contracts';
import type { Budgets, ExitCode, JsonObject, QuizsEvent, Snapshot, Source, Thinking, UsageSummary } from '@themis/quizs-contracts';
import { ProviderFailure } from '@themis/quizs-contracts/provider';
import type { ProviderAdapter, ProviderResponse, TransportEvidence } from '@themis/quizs-contracts/provider';
import { assertProviderProfile } from '@themis/quizs-contracts/profile-schema';
import { assertTurnResult, reportErrorDetails } from '@themis/quizs-contracts/events-schema';
import { assertProviderFailureState, assertProviderResponse } from '@themis/quizs-contracts/response-schema';
import type { ProviderFailureState } from '@themis/quizs-contracts/response-schema';
import { freezeJson } from '@themis/quizs-providers/prepared';
import { executeSimulated, preflight, previewText, toolDefinitions, validateFiles } from '@themis/quizs-tools';
import type {ValidatedCall} from '@themis/quizs-tools';
import {loadGitSnapshot} from '@themis/quizs-tools/git-snapshot';
import {readOnlyToolDefinitions,classifyReadOnlyBatch,executeReadOnly} from '@themis/quizs-tools/readonly-tools';
import type {ReadOnlyValidatedCall} from '@themis/quizs-tools/readonly-tools';
import {READONLY_PERMISSION_REVISION,WORKTREE_PERMISSION_REVISION} from '@themis/quizs-contracts/authorization';
import {worktreeToolDefinitions,preflightWorktree,executeWorktreeTool,isWorktreeBusinessFailure,worktreeBusinessFeedback,worktreeBatchStoppedFeedback,
  isWorktreeReadDenial,worktreeReadDeniedFeedback} from '@themis/quizs-tools/worktree-tools';
import type {WorktreeFsCall,WorktreeTools,WorktreeValidatedCall} from '@themis/quizs-tools/worktree-tools';
import {validateCommandProfile} from '@themis/quizs-tools/command-policy';
import {validateOutputLimits} from '@themis/quizs-tools/command-output';
import { mapThinking, prepareRequest } from './prepare.ts';
import { UsageLedger } from './usage.ts';
import { LocalPermissions } from './permissions.ts';
import { normalizeFailure } from './failure.ts';
import {LiveProvider} from '@themis/quizs-providers/stepfun-provider';
// LEGACY (v1 test-only compat): runTurn and its fenced_json_final_once_v1 / json_final_only_v1 delivery
// policies are retained solely for v1 unit/contract test coverage (including ts/tests/quizs/final-response-policy.test.ts).
// Production TT v2 workers run via worker-run.ts (`runWorkerV2`) and terminate only via Broker `mail_send`.
import {assertFreshFinalResponseTurn,isFinalResponseRequest,JSON_FINAL_RESPONSE_POLICY,jsonFinalTurnLimit,isJsonFinalResponseRequest,assertJsonFinalResponsePayload,
  FENCED_JSON_FINAL_POLICY,fencedFinalPhase,fencedFinalDecision,fencedFinalControlMessage,validateFencedJsonFinal,assertFinalResponsePayload,
  compileFinalSchema,fencedSchemaRepairMessage,describeUnparsedFinal,fencedFormatRepairMessage} from '@themis/quizs-providers/final-response';

export interface TurnOptions {
  store:SessionStore;permits:ProviderPermitStore;sessionId:string;prompt:string;system:string;cwd:string;readonlyRoot:string;
  provider:ProviderAdapter;initialFiles?:Record<string,string>;tools:string[];model:string;thinking:Thinking;deadline:number;testMode:boolean;
  resume?:boolean;onUnsupported?:'reject'|'cap';sources?:Source[];budgets?:Partial<Budgets>;
  signal?:AbortSignal;onEvent?:(event:QuizsEvent)=>Promise<void>;
  permissions?:LocalPermissions;
  qualification?:boolean;
  readSnapshot?:string;
  worktree?:WorktreeTools;
  /** LEGACY (v1 test-only compat): JSON Schema for fenced JSON final answer (retained for tests/quizs/final-response-policy.test.ts). */
  finalSchema?:JsonObject;
  /** TT M9: the waits before resending a request an overloaded provider refused (tests shorten them); since TT M19 also one a
   * gateway or an unsent connection failed. */
  overloadRetry?:OverloadRetryPolicy;
}
// TT M9: MiniMax answers an overloaded cluster with HTTP 529 overloaded_error before any generation: a confirmed rejection,
// nothing ran. Ending the turn there threw away every request before it (2026-11-16, T047's first review: 30 requests).
// TT M18: GLM answers its own overload with HTTP 429 and error code 1305, also before any generation. On 2026-11-24 fifteen
// GLM renewals in a row failed on 1305, and a hub gate turn that met one stopped at QUOTA_HELD. This keeps such worker turns
// going; a renewal batch still fails on a 1305, since its runner accepts only attempts that completed a 200 stream. A spent
// GLM plan quota is a 429 too, but with code 1308 and the time the quota resets: no wait of seconds helps there, so 1308, any
// other 429 and a 429 without a code still hold at once.
// The same request goes out again after each listed wait while the turn keeps time for a request after it (and, since TT
// M18b, a slot for it: see runTurn); then the turn holds with exit 3 as before. Both codes go out as retry reason
// overloaded_error, the one value TT counts.
// TT M19: a thrown gateway failure (UPSTREAM with HTTP 502 or 503) and a connection failure before anything went out
// (UPSTREAM_CONNECTION, outcome not_sent) are resent the same way, under the same logical request, with the same waits, time
// rule, slot rule and resend count, as retry reason upstream_unavailable. On 2026-11-24 one StepFun 502 ended ThemisTally's
// exec attempt for T072 after 25 requests and 160 s; about one request in 160 met one, so most 200-request exec turns would,
// and pi, the post's carrier before Quizs, retried them itself. A 502 or 503 outcome stays unknown (the gateway may have passed
// the request on), but its whole answer was an HTTP error: no output reached the turn and no tool ran from it. The price is a
// possible duplicate generation, bounded by the waits and the plan's attempts, against losing the whole turn. The resent
// attempt keeps its unknown spend in the plan's ledger and its unknown_remote permit until an operator releases it, so the
// resend needs a provider slot of its own and, since TT M19b, leaves one more free (see runTurn). Everything else ends the turn
// as before: other statuses (500; 504 is TIMEOUT), a connection lost after dispatch, stream and decoder failures, every other
// class. DeepSeek's documented 503 is a confirmed rejection, a provider response rather than a thrown failure, and still ends
// the turn.
export type OverloadRetryPolicy=Readonly<{waitsMs:readonly number[];minRequestMs:number}>;
export const OVERLOAD_RETRY:OverloadRetryPolicy=Object.freeze({waitsMs:Object.freeze([10000,30000,60000]),minRequestMs:120000});
function resendWait(resends:number,remainingMs:number,policy:OverloadRetryPolicy):number|null {
  if(resends>=policy.waitsMs.length)return null;
  const wait=policy.waitsMs[resends]!;
  return remainingMs>=wait+policy.minRequestMs?wait:null;
}
export function overloadRetryWait(error:NonNullable<ProviderResponse['error']>,resends:number,remainingMs:number,policy:OverloadRetryPolicy=OVERLOAD_RETRY):number|null {
  if(error.class!=='RATE_LIMIT'||(error.provider_code!=='overloaded_error'&&error.provider_code!=='1305'))return null;
  return resendWait(resends,remainingMs,policy);
}
export function upstreamRetryWait(failure:QuizsError,outcome:'not_sent'|'complete'|'unknown',resends:number,remainingMs:number,policy:OverloadRetryPolicy=OVERLOAD_RETRY):number|null {
  const status=failure.details.http_status;
  if(failure.errorClass==='UPSTREAM'?status!==502&&status!==503:failure.errorClass!=='UPSTREAM_CONNECTION'||outcome!=='not_sent')return null;
  return resendWait(resends,remainingMs,policy);
}
export async function runTurn(options:TurnOptions):Promise<ExitCode> {
  const start=performance.now();
  const initialWall=Date.now();
  const provider=options.provider;
  const live=provider instanceof LiveProvider?provider:null;
  // LEGACY (v1 test-only compat): v1 staged/fenced final-response delivery policies (not used by v2 Broker workers).
  const stagedJson=live?.plan.final_response_policy===JSON_FINAL_RESPONSE_POLICY;
  const fencedJson=live?.plan.final_response_policy===FENCED_JSON_FINAL_POLICY;
  const externalBefore=live?.externalRequests??0;
  const secrets=options.store.secrets;
  const input={sessionId:options.sessionId,prompt:options.prompt,system:options.system,cwd:options.cwd,readonlyRoot:options.readonlyRoot,
    tools:options.tools,model:options.model,thinking:options.thinking,deadline:options.deadline,testMode:options.testMode,
    initialFiles:options.initialFiles??{},sources:options.sources??[],budgets:options.budgets??{},resume:options.resume??false,
    onUnsupported:options.onUnsupported??'reject',qualification:options.qualification??false,
    ...(options.readSnapshot!==undefined?{readSnapshot:options.readSnapshot}:{}),
    ...(options.finalSchema!==undefined?{finalSchema:options.finalSchema}:{})};
  secrets.assertSafe({profile:provider.profile,provenance:provider.provenance,input});
  options=Object.freeze({...options,...freezeJson(input)});
  const profile=freezeJson(provider.profile);
  const provenance=freezeJson(provider.provenance);
  assertProviderProfile(profile);
  const profileDigest=digest('profile',profile);
  if(!options.permits||!Number.isSafeInteger(profile.concurrency_limit)||profile.concurrency_limit<1||profile.concurrency_limit>1024){
    throw new QuizsError('USAGE','A shared provider permit store and valid profile capacity are required',2);
  }
  const permitScope=providerPermitScope(profile);
  if(!profile.test_only){
    if(!live)throw new QuizsError('UNQUALIFIED_PROVIDER','Live providers require separate qualification',2);
    live.assertAuthority(options.qualification===true,options.testMode,options.permits.directory);
  }else if (!options.testMode || process.env.NODE_ENV==='production') throw new QuizsError('TEST_ONLY','Test provider requires explicit --test-mode outside production',2);
  if (options.model!==profile.model) throw new QuizsError('USAGE','Model is not supported by the provider profile',2);
  const budget={...DEFAULT_BUDGETS,...options.budgets};
  if(live)for(const key of ['max_requests','max_tool_calls','max_input_bytes','max_response_bytes','max_object_bytes'] as const)budget[key]=Math.min(budget[key],live.plan[key]);
  budget.max_object_bytes=Math.min(budget.max_object_bytes,options.store.maxObjectBytes);
  if(live?.plan.final_response_policy)assertFreshFinalResponseTurn(live.plan,live.budgetSnapshot(),options.resume===true);
  for (const [name,value] of Object.entries(budget)) {
    if (!Number.isSafeInteger(value) || value < (name==='max_tool_calls'?0:1)) throw new QuizsError('USAGE','Budgets must be finite positive integers',2);
  }
  // LEGACY (v1 test-only compat): v1 fenced-json/staged-json slot and schema validation (retained for final-response-policy.test.ts).
  if(stagedJson)budget.max_requests=jsonFinalTurnLimit(live.plan,live.budgetSnapshot(),budget.max_requests);
  if(fencedJson&&budget.max_requests<2)throw new QuizsError('USAGE','Fenced JSON final policy requires at least two request slots',2);
  if(options.finalSchema!==undefined&&!fencedJson)throw new QuizsError('USAGE','A final-answer schema requires the fenced JSON final-response policy',2);
  const finalSchema=options.finalSchema!==undefined?compileFinalSchema(options.finalSchema):null;
  if (budget.tool_preview_bytes>budget.max_object_bytes || budget.max_response_bytes>budget.max_object_bytes) throw new QuizsError('USAGE','Output budgets must fit the object budget',2);
  if(budget.max_object_bytes<4096)throw new QuizsError('USAGE','Object budget requires at least 4096 bytes for audit records',2);
  const remaining=Math.min(options.deadline,live?Math.min(live.plan.expires_at_ms,initialWall+live.plan.turn_timeout_ms):options.deadline)-initialWall;
  const deadlineMono=start+remaining;
  if (!Number.isSafeInteger(options.deadline) || remaining<=budget.final_reserve_ms || remaining>86400000) throw new QuizsError('USAGE','Deadline must be in the next 24 hours with finalization reserve',2);
  const heartbeatLimit=Math.min(60000,remaining-budget.final_reserve_ms);
  if(options.budgets?.heartbeat_ms!==undefined && budget.heartbeat_ms>heartbeatLimit)throw new QuizsError('USAGE','Heartbeat must fit remaining duration and be at most 60000 ms',2);
  budget.heartbeat_ms=Math.min(budget.heartbeat_ms,heartbeatLimit);
  const readonlySnapshot=options.readSnapshot!==undefined?loadGitSnapshot(options.readSnapshot,options.store):null;
  if(readonlySnapshot&&Object.keys(options.initialFiles??{}).length)throw new QuizsError('USAGE','Read-only snapshots cannot be combined with memory fixtures',2);
  const worktree=options.worktree??null;
  if(worktree){
    if(readonlySnapshot||Object.keys(options.initialFiles??{}).length)throw new QuizsError('USAGE','Worktree tools cannot be combined with snapshots or memory fixtures',2);
    validateCommandProfile(worktree.profile);validateOutputLimits(worktree.limits,budget.max_object_bytes);
    // The command result reaches the model through the preview, so the whole envelope must fit it.
    if(budget.tool_preview_bytes<worktree.limits.envelope_bytes+512)throw new QuizsError('USAGE','tool_preview_bytes must hold the command output envelope',2);
    if(worktree.commandDenialLimit!==undefined&&!(Number.isSafeInteger(worktree.commandDenialLimit)&&worktree.commandDenialLimit>=0&&worktree.commandDenialLimit<=16))
      throw new QuizsError('USAGE','Command denial bound is an integer from 0 to 16 per turn',2);
  }
  const denialLimit=worktree?.commandDenialLimit??0;
  const definitions=readonlySnapshot?readOnlyToolDefinitions(options.tools):
    worktree?worktreeToolDefinitions(options.tools,{profile:worktree.profile,commandDenialLimit:denialLimit}):toolDefinitions(options.tools);
  if(options.permissions!==undefined&&!(options.permissions instanceof LocalPermissions))throw new QuizsError('USAGE','Expected a local permission authority',2);
  const permissions=options.permissions??new LocalPermissions({taskId:options.sessionId,roleId:digest('local-role',options.system),tools:options.tools,
    ...(readonlySnapshot?{policyRevision:READONLY_PERMISSION_REVISION}:worktree?{policyRevision:WORKTREE_PERMISSION_REVISION}:{})});
  permissions.assertTools(definitions.map(tool=>tool.name));
  const authorization=permissions.snapshot();secrets.assertSafe(authorization);
  if((authorization.policy_revision===READONLY_PERMISSION_REVISION)!==!!readonlySnapshot)throw new QuizsError('POLICY_AUTHORITY','Read-only permission grants require a matching immutable snapshot',6);
  if((authorization.policy_revision===WORKTREE_PERMISSION_REVISION)!==!!worktree)throw new QuizsError('POLICY_AUTHORITY','Worktree permission grants require the worktree tool context',6);
  const thinking=mapThinking(options.thinking,profile,options.onUnsupported);
  const stable={provider:profile.id,model:options.model,system:options.system,tools:definitions,cwd:options.cwd,
    readonly_root:options.readonlyRoot,sources:options.sources?.filter(s=>s.layer!=='L4') ?? [],profile_revision:profile.revision,
    provider_binding_digest:digest('profile',profile),authorization,
    ...(readonlySnapshot?{tool_context:{kind:'git_snapshot' as const,manifest_ref:readonlySnapshot.manifest_ref}}:{}),
    ...(worktree?{tool_context:{kind:'worktree' as const,command_profile_digest:digest('command-profile',worktree.profile),output_limits:{...worktree.limits},format_recovery_limit:worktree.formatRecoveryLimit,
      ...(denialLimit>0?{command_denial_limit:denialLimit}:{})}}:{})};
  const initial:Snapshot={stable,messages:[],files:readonlySnapshot||worktree?{}:validateFiles(options.initialFiles ?? {},options.cwd,options.readonlyRoot)};
  if(Buffer.byteLength(canonicalJson(initial))>budget.max_object_bytes)throw new QuizsError('OBJECT_BUDGET','Initial snapshot exceeds object budget',2);
  const previous=options.resume ? options.store.session(options.sessionId) : null;
  if (previous && canonicalJson(previous.snapshot.stable)!==canonicalJson(stable)) throw new QuizsError('SESSION_INCOMPATIBLE','Stable context changed; create a new session',2);
  const snapshot=structuredClone(previous?.snapshot ?? initial);
  snapshot.messages.push({role:'user',content:options.prompt});
  // LEGACY (v1 test-only compat): v1 fenced-json/staged-json initial prompt delivery decision.
  const initialFinalDecision=fencedJson&&live.plan.final_response_reserve_ms!==undefined?
    fencedFinalDecision(1,budget.max_requests,false,Math.max(0,Math.floor(deadlineMono-budget.final_reserve_ms-performance.now())),live.plan.final_response_reserve_ms):undefined;
  const initialFinal=fencedJson?(initialFinalDecision?.phase??fencedFinalPhase(1,budget.max_requests,false))!=='tools':stagedJson&&isJsonFinalResponseRequest(0,budget.max_requests,false,budget.max_tool_calls>0?definitions.length:0);
  const initialPrepared=prepareRequest(provider,profile,snapshot,thinking.mapped,budget.max_response_bytes,initialFinal,fencedJson?fencedFinalControlMessage('draft'):undefined);
  if(stagedJson)assertJsonFinalResponsePayload(parseJson(initialPrepared.body) as JsonObject,initialFinal,definitions);
  if (initialPrepared.count.value>budget.max_input_bytes) throw new QuizsError('CONTEXT_BUDGET_EXCEEDED','Initial context exceeds byte budget',2);
  permissions.assertActive();
  if(performance.now()>=deadlineMono-budget.final_reserve_ms)throw new QuizsError('USAGE','Deadline elapsed during initialization',2);
  if (!previous) options.store.createSession(options.sessionId,initial);
  const revision=previous?.revision ?? 0;
  const turnId=randomUUID();
  options.store.claimTurn(options.sessionId,turnId,revision);
  const ledger=new UsageLedger();
  const usedIds=new Set<string>(readonlySnapshot||worktree?snapshot.messages.flatMap(message=>message.tool_calls?.map(call=>call.id)??[]):[]);
  // TT M16: what this turn last saw of each worktree file (worktree-tools.ts runEdit); a resumed session starts it empty.
  const seenDigests=new Map<string,string>();
  let requests=0,toolCalls=0,finalText='',actualModel:string|null=null,phase='initializing';
  let pendingEarlyFinal=false;
  let pendingFormatRepair=false;
  let schemaRepair:string[]|null=null,formatRepair:string[]|null=null;
  let admittedBatch:{call_id:string;name:string}[]=[];
  let formatRecoveries=0,commandDenials=0;
  let retryLogicalId:string|null=null,resends=0;
  let failure:QuizsError|null=null;
  let isolationUnrestored=false;
  let activeAttempt:string|null=null;
  let activeLogicalId:string|null=null;
  let pendingAttempt:string|null=null;
  let activePermit:Permit|null=null;
  let permitUnsettled=false;
  let transportInvoked=false;
  let streamError:unknown=null;
  let sink=Promise.resolve();
  const controller=new AbortController();
  const cancel=()=>controller.abort('signal');
  const revoke=()=>controller.abort('permissions');
  permissions.signal.addEventListener('abort',revoke,{once:true});
  if(permissions.signal.aborted)revoke();
  options.signal?.addEventListener('abort',cancel,{once:true});
  if (options.signal?.aborted) cancel();
  const deadlineTimer=setTimeout(()=>controller.abort('deadline'),Math.max(0,deadlineMono-performance.now()-budget.final_reserve_ms));
  const check=()=>{
    permissions.assertActive();
    live?.assertAuthority(options.qualification===true,options.testMode,options.permits.directory);
    secrets.assertSafe(provider.profile);
    if(digest('profile',provider.profile)!==profileDigest)throw new QuizsError('PROFILE_CHANGED','Provider profile changed during the turn');
    if (streamError) throw new QuizsError('TRANSPORT','Event output failed',7);
    if (controller.signal.aborted || options.signal?.aborted || performance.now()>=deadlineMono-budget.final_reserve_ms) {
      throw new QuizsError('CANCELLED','Turn cancelled',5,{cancel_source:controller.signal.reason==='signal'?'signal':'deadline'});
    }
  };
  const emit=async(type:string,payload:JsonObject)=>{
    const event=options.store.appendEvent(options.sessionId,turnId,type,payload);
    sink=sink.then(()=>options.onEvent?.(event));
    await sink;
  };
  // A business-error or batch-stopped result is stored like a tool output, so backup and verification
  // must be able to walk its object reference.
  const publishToolError=async(requestIds:{logical_request_id:string;physical_attempt_id:string},item:WorktreeValidatedCall,feedback:string,effect:'failed'|'not_started',error:QuizsError|null)=>{
    const ref=options.store.putObject(feedback);
    const payload={...requestIds,
      call_id:item.call.id,name:item.call.name,arguments_digest:digest('tool-args',item.args),effect_status:effect,
      error_class:error?error.errorClass:'BATCH_STOPPED',
      ...(error&&typeof error.details.reason==='string'?{reason:error.details.reason}:{reason:'BATCH_STOPPED'}),
      object_ref:ref,...previewText(feedback,budget.tool_preview_bytes)};
    await emit('tool_error',payload);
    snapshot.messages.push({role:'tool',call_id:item.call.id,content:feedback});
  };
  let heartbeatPending=false;
  const heartbeat=setInterval(()=>{
    if(heartbeatPending)return;
    heartbeatPending=true;
    void emit('heartbeat',{phase,elapsed_ms:Math.floor(performance.now()-start),remaining_ms:Math.max(0,Math.floor(deadlineMono-performance.now()))})
      .catch(error=>{streamError=error;controller.abort('transport');}).finally(()=>{heartbeatPending=false;});
  },budget.heartbeat_ms);
  const budgetExceeded=(reason:string):never=>{throw new QuizsError(reason,'Turn budget exhausted',5,{cancel_source:'budget_controller',cancel_reason:reason});};
  const permitFailure=()=>{
    permitUnsettled=true;
    if(failure?.exitCode!==6)failure=new QuizsError('PERMIT_STORE','Provider permit settlement could not be recorded',7);
  };
  // A provider failure's own outcome and evidence are trusted only after this check (the terminal path; TT M19).
  const failureState=(error:ProviderFailure):ProviderFailureState=>{
    const raw={attemptOutcome:error.attemptOutcome,transportEvidence:error.transportEvidence};
    secrets.assertSafe(raw);
    const state=freezeJson(raw);assertProviderFailureState(state,profile.transport);
    return state;
  };
  // TT M18b: wait only for a resend that can go out. It takes one of the turn's request slots and one more attempt in the live
  // plan's ledger, which keeps it under the same logical request, so the plan's request count cannot stop it.
  const resendFits=()=>requests<budget.max_requests&&(!live||live.budgetSnapshot().attempts<live.plan.max_attempts);
  const resend=async(logicalId:string,attemptId:string,wait:number,cause:JsonObject)=>{
    resends++;retryLogicalId=logicalId;phase='queued';
    await emit('retry',{logical_request_id:logicalId,previous_attempt_id:attemptId,next_attempt_no:resends+1,...cause,wait_ms:wait});
    if(!controller.signal.aborted)await new Promise<void>(resolve=>{
      const done=()=>{clearTimeout(timer);controller.signal.removeEventListener('abort',done);resolve();};
      const timer=setTimeout(done,wait);controller.signal.addEventListener('abort',done,{once:true});
    });
  };
  // TT M19: what resending a thrown provider failure takes, or null to end the turn with it as before. An unknown outcome keeps
  // the attempt's permit unknown_remote until an operator releases it, so the resend needs a slot of the provider scope that no
  // unknown_remote permit holds; without one (always at capacity 1) it would wait and then queue behind them until QUEUE_TIMEOUT.
  // TT M19b: after an unknown outcome the resend's slot must also leave one more free for the scope's other turns. A burst of
  // 502s could otherwise turn every slot into unknown_remote and block all the scope's turns (one exec turn on StepFun at capacity
  // 4 could leave four); now two resends go out at capacity 4, and a third 502 ends the turn with one slot still free. A
  // connection failure that sent nothing freed its permit, so it needs just a free slot and keeps none back.
  const upstreamResend=(error:unknown)=>{
    if(!(error instanceof QuizsError))return null;
    let state:ProviderFailureState={attemptOutcome:'unknown',transportEvidence:null};
    if(error instanceof ProviderFailure){try{state=failureState(error);}catch{return null;}}
    const failure=normalizeFailure(error,secrets);
    const wait=upstreamRetryWait(failure,state.attemptOutcome,resends,Math.floor(deadlineMono-budget.final_reserve_ms-performance.now()),options.overloadRetry);
    if(wait===null||!resendFits())return null;
    const unknown=state.attemptOutcome==='unknown'?1:0;
    if(options.permits.inspect(permitScope).counts.unknown_remote+unknown>=profile.concurrency_limit-unknown)return null;
    return {wait,...state,cause:failure.errorClass==='UPSTREAM'?{reason:'upstream_unavailable',http_status:failure.details.http_status as number}:
      {reason:'upstream_unavailable',attempt_outcome:'not_sent'}};
  };
  try {
    await emit('init',{
      test_only:profile.test_only,provider:profile.id,model:options.model,tools:definitions.map(d=>({name:d.name,schema_digest:digest('tool-schema',d.schema)})),
      tools_digest:digest('tools',definitions),context_manifest:options.sources ?? [],mcp_servers:[],rules:[],memory_files:[],skills:[],extensions:[],
      thinking,registry_version:profile.registry_version,profile,profile_digest:digest('profile',profile),policy_status:profile.policy_status,
      budgets:budget,session_revision:revision,stable_prefix_digest:digest('stable-prefix',stable),provider_provenance:provenance,
      authorization,authorization_digest:digest('authorization',authorization),
      ...(stable.tool_context?{tool_context:stable.tool_context}:{}),
      provider_concurrency:{scope:permitScope,capacity:profile.concurrency_limit,state_directory_digest:digest('provider-state',options.permits.directory)},
    });
    if(worktree?.runner.assertRestored)await worktree.runner.assertRestored(options.cwd);
    while(true) {
      check();
      if (requests>=budget.max_requests) budgetExceeded('BUDGET_EXHAUSTED');
      // LEGACY (v1 test-only compat): v1 fenced-json/staged-json per-request final-response control injection.
      const finalDecision=requests===0?initialFinalDecision:fencedJson&&live.plan.final_response_reserve_ms!==undefined?
        fencedFinalDecision(requests+1,budget.max_requests,pendingFormatRepair,Math.max(0,Math.floor(deadlineMono-budget.final_reserve_ms-performance.now())),live.plan.final_response_reserve_ms):undefined;
      const fencedPhase=finalDecision?.phase??fencedFinalPhase(requests+1,budget.max_requests,pendingFormatRepair);
      const finalResponse=fencedJson?fencedPhase!=='tools':stagedJson?isJsonFinalResponseRequest(requests,budget.max_requests,pendingEarlyFinal,toolCalls<budget.max_tool_calls?definitions.length:0):
        live?.plan.final_response_policy?isFinalResponseRequest(live.plan,live.budgetSnapshot().requests+1,budget.max_requests):false;
      const control=fencedJson&&fencedPhase!=='tools'?
        (fencedPhase==='repair'&&schemaRepair!==null?fencedSchemaRepairMessage(schemaRepair):
          fencedPhase==='repair'&&formatRepair!==null?fencedFormatRepairMessage(formatRepair):fencedFinalControlMessage(fencedPhase)):undefined;
      const prepared=prepareRequest(provider,profile,snapshot,thinking.mapped,budget.max_response_bytes,finalResponse,control);
      if(stagedJson)assertJsonFinalResponsePayload(parseJson(prepared.body) as JsonObject,finalResponse,definitions);
      if(fencedJson&&finalResponse)assertFinalResponsePayload(parseJson(prepared.body) as JsonObject,'PREPARED_MISMATCH',control);
      secrets.assertSafe(prepared);
      if (prepared.count.value>budget.max_input_bytes) budgetExceeded('CONTEXT_BUDGET_EXCEEDED');
      const logicalId:string=retryLogicalId??randomUUID();
      if(retryLogicalId===null)resends=0;
      retryLogicalId=null;
      const attemptId=randomUUID();
      options.store.recordAttempt(turnId,attemptId,'prepared',prepared);
      pendingAttempt=attemptId;transportInvoked=false;
      const {body: _body,...preparedMetadata}=prepared;
      await emit('request',{logical_request_id:logicalId,physical_attempt_id:attemptId,prepared:preparedMetadata,...(finalDecision?{final_response_decision:finalDecision}:{})});
      phase='queued';
      const queueController=new AbortController();
      const queueTimer=live?setTimeout(()=>queueController.abort(),live.plan.queue_timeout_ms):null;
      try{
        activePermit=await options.permits.acquire({scope:permitScope,capacity:profile.concurrency_limit,attemptId,
          signal:live?AbortSignal.any([controller.signal,queueController.signal]):controller.signal,
          onQueued:async info=>emit('queued',{logical_request_id:logicalId,physical_attempt_id:attemptId,scope:permitScope,...info})});
      }catch(error){
        if(queueController.signal.aborted&&!controller.signal.aborted)throw new QuizsError('QUEUE_TIMEOUT','Approved provider queue limit reached',5,{cancel_source:'budget_controller',cancel_reason:'QUEUE_TIMEOUT'});
        throw error;
      }finally{if(queueTimer!==null)clearTimeout(queueTimer);}
      check();
      options.store.attemptState(attemptId,'dispatched');
      activeAttempt=attemptId;
      activeLogicalId=logicalId;
      activePermit.dispatch();
      // SQLite admission may consume time. Recheck the monotonic deadline after it; no async gap before invocation.
      check();
      requests++;
      ledger.startAttempt(attemptId,profile.usage_scope==='attempt_with_zero_baseline'?'zero':undefined);
      phase='provider';
      transportInvoked=true;
      let candidate:ProviderResponse;
      try{
        candidate=await provider.complete(prepared,controller.signal,Object.freeze({logical_request_id:logicalId,physical_attempt_id:attemptId,
          deadline_monotonic_ms:deadlineMono-budget.final_reserve_ms}));
      }catch(error){
        const again=upstreamResend(error);
        if(!again)throw error;
        // TT M19: settle the failed attempt as the terminal path would (the provider already settled its ledger row), then resend.
        activePermit.finish(again.attemptOutcome==='unknown'?'unknown_remote':again.attemptOutcome);activePermit=null;
        options.store.attemptState(attemptId,again.attemptOutcome==='unknown'?'UNKNOWN':again.attemptOutcome);
        activeAttempt=null;pendingAttempt=null;
        if(again.transportEvidence)await emit('transport',{logical_request_id:logicalId,physical_attempt_id:attemptId,...again.transportEvidence});
        await resend(logicalId,attemptId,again.wait,again.cause);
        continue;
      }
      secrets.assertSafe(candidate);
      let response:ProviderResponse;
      try{response=freezeJson(candidate);assertProviderResponse(response);}
      catch(error){if(error instanceof ProviderFailure)throw error;throw new ProviderFailure('PROVIDER_FORMAT','Invalid normalized provider response',4,'unknown',{format_reason:'NORMALIZED_RESPONSE'});}
      if(response.complete===false)throw new ProviderFailure('PROVIDER_FORMAT','Provider response did not complete',4,'unknown',{format_reason:'RESPONSE_INCOMPLETE'});
      activePermit.finish('complete');activePermit=null;
      options.store.attemptState(attemptId,'complete');
      activeAttempt=null;pendingAttempt=null;
      // Inspect the complete response, including metadata and all tool arguments, before the first publication or effect.
      // The tool consumes decoded JSON. Mixed ordinary escapes must not hide a secret from the whole-response fence.
      for(const call of response.tool_calls ?? []){
        let decoded:unknown;
        try{decoded=parseJson(call.arguments);}catch{continue;} // Full preflight below rejects malformed JSON before any message/action.
        secrets.assertSafe(decoded);
      }
      if(response.transport_evidence)await emit('transport',{logical_request_id:logicalId,physical_attempt_id:attemptId,...response.transport_evidence});
      if(response.native_evidence)await emit('provider_response',{logical_request_id:logicalId,physical_attempt_id:attemptId,evidence:response.native_evidence});
      if (Buffer.byteLength(canonicalJson(response))>budget.max_response_bytes) throw new QuizsError('PROVIDER_FORMAT','Response exceeds byte limit',4,{format_reason:'RESPONSE_BYTE_LIMIT'});
      for (const observation of response.usage ?? []) {
        ledger.observe(attemptId,observation);
        await emit('usage',{logical_request_id:logicalId,physical_attempt_id:attemptId,observation});
      }
      check();
      if (response.error) {
        const wait=overloadRetryWait(response.error,resends,Math.floor(deadlineMono-budget.final_reserve_ms-performance.now()),options.overloadRetry);
        // Without a resend that fits (TT M18b: resendFits) the overload holds with exit 3 at once, as before M9: TT's hub hands
        // a QUOTA_HELD post to its stand-in, which it does not do after a budget stop (exit 5).
        if(wait!==null&&resendFits()){await resend(logicalId,attemptId,wait,{reason:'overloaded_error'});continue;}
        const code=response.error.class==='RATE_LIMIT'||response.error.class==='QUOTA'?3:4;
        throw new QuizsError(response.error.class,'Provider error',code,{retry_at:response.error.retry_at ?? null,
          ...(response.error.provider_code!==undefined?{provider_code:response.error.provider_code}:{}),
          ...(response.error.retry_at_source!==undefined?{retry_at_source:response.error.retry_at_source}:{})});
      }
      actualModel=response.model;
      if(response.model===null)throw new QuizsError('MODEL_UNVERIFIED','Provider did not report a model',4);
      if (response.model!==options.model) throw new QuizsError('MODEL_MISMATCH','Reported model does not match requested model',4);
      if(live&&!response.continuation)throw new QuizsError('PROVIDER_FORMAT','Native continuation is missing from the completed live response',4,{format_reason:'CONTINUATION_MISSING'});
      if (response.thinking!==undefined && response.thinking!==null) {
        if (response.thinking!==thinking.mapped) throw new QuizsError('THINKING_MISMATCH','Reported thinking does not match mapping',4);
        thinking.effective=response.thinking;thinking.verification_status=profile.test_only?'simulated_confirmed':'provider_reported';
      } else {thinking.effective=null;thinking.verification_status='unknown';}
      const text=response.text;
      const calls=response.tool_calls ?? [];
      if(finalResponse&&calls.length!==0)throw new QuizsError('PROVIDER_FORMAT','Final-response request returned tool calls',4,{format_reason:'FINAL_RESPONSE_TOOL_CALLS'});
      const admission=readonlySnapshot?classifyReadOnlyBatch(calls,definitions,readonlySnapshot,usedIds):
        worktree?preflightWorktree(calls,definitions,worktree.profile,usedIds,denialLimit>0):
        {kind:'admitted' as const,calls:preflight(calls,definitions,options.cwd,options.readonlyRoot,usedIds)};
      secrets.assertSafe(admission); // Also checks normalized paths and the exact values that execution will consume.
      // Admission consumes identities, not execution success: failed and unstarted calls cannot be retried under the same id.
      for(const item of admission.calls)usedIds.add(item.call.id);
      const batch=admission.kind==='admitted'?admission.calls:[];
      admittedBatch=batch.map(item=>({call_id:item.call.id,name:item.call.name}));
      if (toolCalls+admission.calls.length>budget.max_tool_calls) budgetExceeded('BUDGET_EXHAUSTED');
      await emit('message_start',{role:'assistant',logical_request_id:logicalId,physical_attempt_id:attemptId});
      if (text) await emit('message_delta',{text});
      await emit('message_end',{model:response.model,complete:true,tool_calls:calls.length});
      if (calls.length===0) {
        check();snapshot.messages.push({role:'assistant',content:text,...(response.continuation?{continuation:response.continuation}:{})});
        // LEGACY (v1 test-only compat): v1 fenced-json / staged-json final delivery & schema repair loop.
        if(stagedJson&&!finalResponse){pendingEarlyFinal=true;continue;}
        if(fencedJson&&!validateFencedJsonFinal(text)){
          if(pendingFormatRepair||requests>=budget.max_requests)throw new QuizsError('FINAL_OUTPUT_FORMAT','Final answer does not satisfy the frozen fenced JSON contract',4);
          pendingFormatRepair=true;
          // TT M8: a caller that verifies the final itself (it gave a final schema) gets a correction that names what is wrong.
          if(finalSchema!==null){
            formatRepair=describeUnparsedFinal(text);
            await emit('final_format_rejected',{logical_request_id:logicalId,physical_attempt_id:attemptId,errors:formatRepair});
          }
          continue;
        }
        const schemaErrors=finalSchema!==null?finalSchema(text):[];
        if(schemaErrors.length!==0){
          // The one correction only while a request slot and the plan's final-response reserve remain; otherwise, and after
          // the correction, the parsed answer goes to the caller unchanged and the caller's own verification decides.
          const repair=!pendingFormatRepair&&requests<budget.max_requests&&
            deadlineMono-budget.final_reserve_ms-performance.now()>(live?.plan.final_response_reserve_ms??0);
          await emit('final_schema_rejected',{logical_request_id:logicalId,physical_attempt_id:attemptId,errors:schemaErrors,action:repair?'repair':'deliver'});
          if(repair){pendingFormatRepair=true;schemaRepair=schemaErrors;continue;}
        }
        finalText=text;break;
      }
      snapshot.messages.push({role:'assistant',content:text,tool_calls:calls,...(response.continuation?{continuation:response.continuation}:{})});
      phase='tools';
      if(admission.kind==='rejected') {
        check();
        await emit('tool_batch_rejected',{logical_request_id:logicalId,physical_attempt_id:attemptId,
          calls:admission.calls.map(item=>({call_id:item.call.id,name:item.call.name,arguments_digest:digest('tool-args',item.args),reason:item.reason,effect_status:'not_started',
            ...(item.field!==undefined?{field:item.field}:{})}))});
        for(const item of admission.calls) {
          snapshot.messages.push({role:'tool',call_id:item.call.id,content:item.feedback});
        }
        continue;
      }
      // Only the worktree face produces this admission kind; the fixture and snapshot faces throw or
      // return their own rejected kind, so the worktree context is present by construction.
      if(worktree&&admission.kind==='format_rejected') {
        check();
        // E-12 bounded re-planning: a provider argument-format defect publishes nothing and the model may
        // replan within the configured per-turn bound. The bound is part of the stable context, so a resume
        // under another bound is a new session. Past the bound the turn still fails closed (exit 4).
        // A policy denial (only with a denial bound above 0: a denied command, a tool name outside the approved set, a refused
        // path form) counts once per batch against its own bound and latches POLICY exit 6 past it, with the batch's first
        // denial; a batch holding both kinds counts against both.
        const denial=admission.calls.find(item=>item.failure.error_class==='POLICY');
        const malformed=admission.calls.some(item=>item.failure.error_class!=='POLICY'&&item.reason!=='BATCH_REJECTED');
        if(denial&&commandDenials>=denialLimit)throw new QuizsError('POLICY',denial.failure.message,6,denial.failure.details);
        if(malformed&&formatRecoveries>=worktree.formatRecoveryLimit){
          const failure=admission.calls.find(item=>item.failure.error_class==='PROVIDER_FORMAT'&&item.reason!=='BATCH_REJECTED')?.failure ?? admission.calls[0]!.failure;
          throw new QuizsError(failure.error_class,failure.message,4,failure.details);
        }
        if(denial)commandDenials++;
        if(malformed)formatRecoveries++;
        await emit('tool_batch_rejected',{logical_request_id:logicalId,physical_attempt_id:attemptId,
          calls:admission.calls.map(item=>({call_id:item.call.id,name:item.call.name,arguments_digest:digest('tool-args',item.call.arguments),
            reason:item.reason,effect_status:'not_started',field:item.field}))});
        for(const item of admission.calls) {
          snapshot.messages.push({role:'tool',call_id:item.call.id,content:item.feedback});
        }
        continue;
      }
      // Serial execution is the conservative baseline, including pure reads.
      for (const [position,item] of batch.entries()) {
        check();
        await emit('tool_call',{call_id:item.call.id,name:item.call.name,arguments_digest:digest('tool-args',item.args),authorized:true});
        check();
        options.store.recordAction(turnId,item.call.id,'intent',null);
        try{check();}
        catch(error){
          options.store.recordAction(turnId,item.call.id,'not_started',{effect_status:'not_started'});
          throw error;
        }
        // Fixture and snapshot tools run synchronously after the entire batch passes admission. A command starts before
        // executeWorktreeTool's first await, so nothing separates it from the check above; heartbeats continue while it runs.
        let output:string;
        try {output=readonlySnapshot?executeReadOnly(item as ReadOnlyValidatedCall,readonlySnapshot):
          worktree?await executeWorktreeTool(item as WorktreeValidatedCall,worktree,options.store,options.cwd,deadlineMono-budget.final_reserve_ms,controller.signal,seenDigests,options.readonlyRoot):
          executeSimulated(item as ValidatedCall,snapshot.files);}
        catch(error) {
          // A command that started keeps its intent, so the turn ends with the action UNKNOWN rather than failed.
          // A rejected file-backend operation proves zero publication (B-04), so it records failed like the synchronous tool faces.
          if(!worktree||(error instanceof QuizsError&&error.details.effect_status==='failed'))
            options.store.recordAction(turnId,item.call.id,'failed',{error_class:error instanceof QuizsError?normalizeFailure(error,secrets).errorClass:'INTERNAL'});
          else if(error instanceof QuizsError&&error.details.effect_status==='not_started')options.store.recordAction(turnId,item.call.id,'not_started',{effect_status:'not_started'});
          // E-12: a worktree business error that proves zero publication is returned to the model as
          // evidence and the turn continues. The failed call consumed its tool-call slot; the rest of the
          // serial batch never executes and each gets a not_started result.
          // TT M21: a read-only call the native backend refused by policy (a reparse point, hard link, 8.3 alias or path form; it
          // follows none) comes back the same way under the denial bound and counts against it like a preflight denial, once per
          // batch since the batch stops there; past the bound, and at bound 0, it ends the turn with exit 6 as before. From
          // 2026-11-23 to 11-28 ThemisTally's gate post lost 10 turns to an ls or read of a Bun package link under node_modules.
          const readDenial=isWorktreeReadDenial(error);
          if(readDenial&&commandDenials>=denialLimit)throw error;
          if(worktree&&(readDenial||isWorktreeBusinessFailure(error))){
            toolCalls++;
            if(readDenial)commandDenials++;
            const requestIds={logical_request_id:logicalId,physical_attempt_id:attemptId};
            await publishToolError(requestIds,item as WorktreeValidatedCall,readDenial?worktreeReadDeniedFeedback(error as QuizsError,item as WorktreeFsCall):
              worktreeBusinessFeedback(error as QuizsError),'failed',error as QuizsError);
            for(const rest of batch.slice(position+1)){
              options.store.recordAction(turnId,rest.call.id,'not_started',{effect_status:'not_started'});
              await publishToolError(requestIds,rest as WorktreeValidatedCall,worktreeBatchStoppedFeedback(),'not_started',null);
            }
            break;
          }
          throw error;
        }
        toolCalls++;
        if (Buffer.byteLength(output)>budget.max_object_bytes) budgetExceeded('OBJECT_BUDGET_EXCEEDED');
        const ref=options.store.putObject(output);
        const result={call_id:item.call.id,effect_status:'completed',object_ref:ref,...previewText(output,budget.tool_preview_bytes)};
        options.store.recordAction(turnId,item.call.id,'completed',result);
        await emit('tool_result',result);
        snapshot.messages.push({role:'tool',call_id:item.call.id,content:result.truncated?canonicalJson(result):output});
      }
    }
  } catch(error) {
    failure=error instanceof QuizsError?normalizeFailure(error,secrets):
      controller.signal.aborted?new QuizsError('CANCELLED','Turn cancelled',5,{cancel_source:controller.signal.reason==='signal'?'signal':'deadline'}):
        new QuizsError('INTERNAL','Internal error; inspect the local ledger',7);
    isolationUnrestored=failure.details.isolation_state==='isolation_unrestored';
    if(permissions.signal.aborted){
      failure=new QuizsError('POLICY_REVOKED','Local permission grant was revoked',6);
    }else if(failure.errorClass==='CANCELLED'&&controller.signal.aborted){
      failure=new QuizsError('CANCELLED','Turn cancelled',5,{...failure.details,cancel_source:controller.signal.reason==='signal'?'signal':'deadline'});
    }
    if (activeAttempt) {
      let outcome:'not_sent'|'complete'|'unknown'=transportInvoked?'unknown':'not_sent';
      let evidence:TransportEvidence|null=null;
      if(transportInvoked&&error instanceof ProviderFailure){
        try{
          const state=failureState(error);
          outcome=state.attemptOutcome;evidence=state.transportEvidence;
        }catch(boundaryError){
          const reason=boundaryError instanceof QuizsError?normalizeFailure(boundaryError,secrets):null;
          if(failure.exitCode!==6)failure=reason?.errorClass.startsWith('SECRET_')?
            new QuizsError('SECRET_BOUNDARY','Managed secret reached a transport boundary',6):new QuizsError('PROVIDER_FORMAT','Invalid provider failure outcome',4,{format_reason:'FAILURE_OUTCOME'});
        }
      }
      try{activePermit?.finish(outcome==='unknown'?'unknown_remote':outcome);}
      catch{permitFailure();}
      finally{activePermit=null;}
      options.store.attemptState(activeAttempt,outcome==='unknown'?'UNKNOWN':outcome);
      if(evidence){
        try{await emit('transport',{logical_request_id:activeLogicalId,physical_attempt_id:activeAttempt,...evidence});}
        catch(outputError){
          const reason=outputError instanceof QuizsError?normalizeFailure(outputError,secrets):null;
          if(reason?.errorClass.startsWith('SECRET_'))failure=new QuizsError('SECRET_BOUNDARY','Managed secret reached a transport boundary',6);
          else streamError=outputError;
        }
      }
      if(outcome!=='unknown')activeAttempt=null;
    }else if(pendingAttempt){
      options.store.attemptState(pendingAttempt,'not_sent');
    }
  } finally {
    clearInterval(heartbeat);clearTimeout(deadlineTimer);options.signal?.removeEventListener('abort',cancel);permissions.signal.removeEventListener('abort',revoke);
    try{activePermit?.close();}catch{permitFailure();}
  }
  await sink.catch(()=>{if((failure as QuizsError|null)?.exitCode!==6)failure=new QuizsError('TRANSPORT','Event output failed',7);});
  if(permissions.signal.aborted)failure=new QuizsError('POLICY_REVOKED','Local permission grant was revoked',6);
  let failed=failure as QuizsError|null;
  const unknownUsage=():UsageSummary=>({total_input:null,cache_read:null,cache_write:null,output:null,reasoning:null,cost_microusd:null,cost_source:'unknown',currency:'USD',unknown_attempts:requests});
  let usage:UsageSummary;
  try{usage=ledger.snapshot();}
  catch(error){
    failed??=error instanceof QuizsError?normalizeFailure(error,secrets):new QuizsError('USAGE_ERROR','Usage aggregation failed');
    usage=unknownUsage();
  }
  if(!failed){
    try{
      check();
      secrets.assertSafe(snapshot);
      if(Buffer.byteLength(canonicalJson(snapshot))>budget.max_object_bytes)budgetExceeded('OBJECT_BUDGET_EXCEEDED');
    }catch(error){failed=error instanceof QuizsError?normalizeFailure(error,secrets):new QuizsError('INTERNAL','Snapshot preparation failed');}
  }
  if(failed?.errorClass==='OBJECT_BUDGET')failed=new QuizsError('OBJECT_BUDGET_EXCEEDED','Object budget exhausted',5,{cancel_source:'budget_controller',cancel_reason:'OBJECT_BUDGET_EXCEEDED'});
  const actions=options.store.actions(turnId),started=new Set(actions.filter(action=>action.state!=='not_started').map(action=>action.call_id));
  let unstarted:typeof admittedBatch|null=admittedBatch.filter(call=>!started.has(call.call_id));
  const unstartedCount=unstarted.length;
  const makeResult=()=>{
    const exitCode:ExitCode=failed?.exitCode ?? 0;
    return {...reportErrorDetails({...failed?.details,...(isolationUnrestored?{isolation_state:'isolation_unrestored',worktree_handoff_allowed:false}:{})}),stop_reason:stopReason(exitCode),
    final_text:failed?'':finalText,exit_code:exitCode,error_class:failed?.errorClass ?? null,
    thinking,actual_model:actualModel,usage,physical_attempts:requests,tool_calls:toolCalls,
    not_started_tool_calls:unstarted,not_started_tool_calls_count:unstartedCount,
    test_only:profile.test_only,external_requests:live?live.externalRequests-externalBefore:0,external_cost_microusd:live?null:'0',
    local_http_attempts:profile.transport==='http_sse'?requests:0,
    cache:live&&usage.cache_read!==null?{observed:usage.cache_read>0,source:'provider_reported'}:{observed:null,source:'unknown'},
    elapsed_ms:Math.floor(performance.now()-start)};
  };
  let result:JsonObject;
  try{
    result=makeResult();secrets.assertSafe(result);assertTurnResult(result);
    options.store.validateEventPayload(options.sessionId,turnId,'result',result,budget.max_object_bytes);
  }catch(error){
    const reason=error instanceof QuizsError?normalizeFailure(error,secrets):null;
    failed=failed?.exitCode===6?new QuizsError('POLICY_DENIED','Policy denied',6):
      reason?.errorClass.startsWith('SECRET_')?new QuizsError('SECRET_BOUNDARY','Managed secret reached a result boundary',6):
      reason?.errorClass==='OBJECT_BUDGET'?new QuizsError('OBJECT_BUDGET_EXCEEDED','Result exceeds object budget',5,{cancel_source:'budget_controller',cancel_reason:'OBJECT_BUDGET_EXCEEDED'}):
      new QuizsError('INTERNAL','Invalid terminal result');
    // Derived values can form a secret even when every observation was individually safe.
    usage=unknownUsage();
    unstarted=unstartedCount===0?[]:null;
    result=makeResult();assertTurnResult(result);
    options.store.validateEventPayload(options.sessionId,turnId,'result',result,budget.max_object_bytes);
  }
  const blocked=failed!==null&&(actions.length>0 || activeAttempt!==null || permitUnsettled || isolationUnrestored);
  const terminal=options.store.finishTurn(options.sessionId,turnId,revision,failed?null:snapshot,result,blocked);
  try {await options.onEvent?.(terminal);} catch {return failed?.exitCode===6?6:7;}
  return failed?.exitCode ?? 0;
}
