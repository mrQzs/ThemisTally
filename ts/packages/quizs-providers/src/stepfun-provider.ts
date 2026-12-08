import {resolve,join} from 'node:path';
import {digest} from '@themis/quizs-base/encoding';
import {BUILD_ID} from '@themis/quizs-base/build-identity';
import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import {CredentialVault} from '@themis/quizs-auth/credentials';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {normalizeFailure} from '@themis/quizs-auth/failure';
import {QuizsError} from '@themis/quizs-contracts';
import {ProviderFailure} from '@themis/quizs-contracts/provider';
import type {ProviderAdapter,ProviderProfile,ProviderInput,PreparedRequest,ProviderResponse,ProviderAttemptContext} from '@themis/quizs-contracts/provider';
import {assertProviderResponse} from '@themis/quizs-contracts/response-schema';
import {freezeLivePlan,budgetLimitsForPlan,livePlanDigest} from './live-plan.ts';
import type {LivePlan} from './live-plan.ts';
import {freezeJson} from './prepared.ts';
import {postLiveSse} from './live-transport.ts';
import {StepFunDecoder} from './stepfun-protocol.ts';
import {assertChatRoute,prepareChatRequest,validateChatPrepared,stepFunBinding} from './stepfun.ts';
import type {ChatRoute} from './stepfun.ts';
import {liveRoute} from './live-route.ts';
import {assertQualification,qualificationRuntime} from './qualification.ts';

export function credentialPartition(ref:string,endpoint:string,value:string):string {
  return digest('quizs-credential-partition',{ref,endpoint,value});
}
interface Options {
  plan:LivePlan;profile:ProviderProfile;stateDirectory:string;vault:CredentialVault;guard:SecretGuard;
  mode:'qualification'|'worker';testMode?:boolean;testTransport?:typeof postLiveSse;
  certificate?:unknown;
}
/** One adapter for every approved live route; the approved profile selects the route and it never changes afterwards. */
export class LiveProvider implements ProviderAdapter {
  readonly profile:ProviderProfile;readonly plan:LivePlan;readonly provenance;readonly stateDirectory:string;
  readonly mode:'qualification'|'worker';readonly isTestTransport:boolean;
  #secret:string;#guard:SecretGuard;#budget:SpendBudgetStore;#post:typeof postLiveSse;#external=0;#closed=false;
  #certificate:unknown;#route:ChatRoute;
  private constructor(options:Options,secret:string,route:ChatRoute){
    this.#route=route;this.profile=freezeJson(options.profile);this.plan=freezeLivePlan(options.plan);this.stateDirectory=resolve(options.stateDirectory);
    this.mode=options.mode;this.isTestTransport=options.testTransport!==undefined;this.#post=options.testTransport??postLiveSse;
    this.#guard=options.guard;this.#secret=secret;
    this.#certificate=options.certificate===undefined?undefined:freezeJson(options.certificate);
    this.#budget=new SpendBudgetStore(join(this.stateDirectory,'live-budgets'),budgetLimitsForPlan(this.plan));
    this.provenance=freezeJson({protocol:this.profile.protocol,approved_plan:this.plan,plan_digest:livePlanDigest(this.plan),
      credential_ref:this.plan.credential_ref,account_partition:this.plan.account_partition,test_transport:this.isTestTransport,
      implementation_digest:BUILD_ID,runtime:qualificationRuntime()});
    Object.freeze(this);
  }
  static async open(options:Options):Promise<LiveProvider>{
    const plan=freezeLivePlan(options.plan),profile=freezeJson(options.profile),route=liveRoute(profile,plan);
    if(options.mode==='qualification'){
      if(plan.purpose!=='qualification')throw new QuizsError('UNQUALIFIED_PROVIDER','Qualification requires an approved probe plan',2);
      if(plan.window_policy!=='observe_qualification')throw new QuizsError('COUNT_UNVERIFIED','This route has no verified token input bound',2);
    }else if(plan.purpose!=='qualified'||options.certificate===undefined)throw new QuizsError('UNQUALIFIED_PROVIDER','Ordinary live workers require a valid capability certificate',2);
    if(plan.cost_policy!=='user_unbounded')throw new QuizsError('PRICE_UNVERIFIED','No authoritative USD reservation price is bound for this route',2);
    if(options.testTransport&&(!options.testMode||process.env.NODE_ENV==='production'))throw new QuizsError('TEST_ONLY','Injected transport is restricted to explicit local tests',2);
    let credential:string|undefined;
    await options.vault.use(plan.credential_ref,options.guard,value=>{credential=value;});
    if(credential===undefined||credentialPartition(plan.credential_ref,plan.endpoint,credential)!==plan.account_partition){
      throw new QuizsError('CREDENTIAL_BINDING','Credential does not match the approved account partition',6);
    }
    options.guard.assertSafe({plan,profile,stateDirectory:options.stateDirectory});
    if(options.mode==='worker')assertQualification(options.certificate,profile,plan,credential,
      {strict_window:plan.window_policy!=='accept_unverified_window',confirmed_thinking:false,runtime:qualificationRuntime()});
    return new LiveProvider({...options,plan,profile},credential,route);
  }
  assertAuthority(qualification:boolean,testMode:boolean,stateDirectory:string):void {
    if(this.#closed)throw new QuizsError('PROVIDER_CLOSED','Live provider has closed');
    if(qualification!==(this.mode==='qualification'))throw new QuizsError('UNQUALIFIED_PROVIDER','Qualification authority cannot be used as an ordinary worker',2);
    if(this.isTestTransport&&!testMode)throw new QuizsError('TEST_ONLY','Injected transport requires explicit test mode',2);
    if(resolve(stateDirectory)!==this.stateDirectory)throw new QuizsError('STATE_AUTHORITY','Spend and concurrency authorities must share their configured state directory',2);
    assertChatRoute(this.#route,this.profile,this.plan);
    if(this.mode==='worker')assertQualification(this.#certificate,this.profile,this.plan,this.#secret,
      {strict_window:this.plan.window_policy!=='accept_unverified_window',confirmed_thinking:false,runtime:qualificationRuntime()});
  }
  prepare(input:ProviderInput):PreparedRequest{return prepareChatRequest(this.#route,input,this.profile,this.plan);}
  get externalRequests():number{return this.#external;}
  budgetSnapshot(){return this.#budget.snapshot();}
  budgetAttempt(id:string){return this.#budget.attempt(id);}
  async complete(request:PreparedRequest,signal:AbortSignal,attempt?:ProviderAttemptContext,
    onAcceptedResponse?:(body:Uint8Array,status:number)=>void,onObservedResponse?:(body:Uint8Array,status:number)=>void):Promise<ProviderResponse>{
    let reserved=false;
    try{
      this.assertAuthority(this.mode==='qualification',this.isTestTransport,this.stateDirectory);validateChatPrepared(this.#route,request,this.profile,this.plan);
      if(!attempt)throw new QuizsError('ATTEMPT_REQUIRED','Live sends require core request and attempt identities',2);
      this.#guard.assertSafe({request,attempt});
      if(!Number.isFinite(attempt.deadline_monotonic_ms)||attempt.deadline_monotonic_ms<=0){
        throw new QuizsError('ATTEMPT_REQUIRED','Live sends require the immutable caller cutoff',2);
      }
      const assertExecution=()=>{
        this.assertAuthority(this.mode==='qualification',this.isTestTransport,this.stateDirectory);
        if(signal.aborted||performance.now()>=attempt.deadline_monotonic_ms){
          throw new QuizsError('CANCELLED','Turn cancelled before live dispatch',5,{cancel_source:signal.reason==='signal'?'signal':'deadline'});
        }
      };
      assertExecution();
      this.#budget.reserve(attempt.logical_request_id,attempt.physical_attempt_id,null,request.body_digest);reserved=true;
      assertExecution();
      const result=await this.#post({plan:this.plan,prepared:request,credential:this.#secret,guard:this.#guard,signal,
        ...(onAcceptedResponse===undefined?{}:{onAcceptedResponse}),
        ...(onObservedResponse===undefined?{}:{onObservedResponse}),
        decoder:new StepFunDecoder({bindingDigest:stepFunBinding(this.profile,this.plan),byteLimit:request.response_byte_limit,outputLimitTokens:this.plan.max_output_tokens,
          dialect:this.#route.dialect}),httpErrors:this.#route.httpErrors,
        onDispatch:()=>{
          assertExecution();
          this.#budget.dispatch(attempt.physical_attempt_id);assertExecution();
          if(!this.isTestTransport)this.#external++;
        }});
      this.#guard.assertSafe(result);assertProviderResponse(result);
      if(!result.complete)throw new QuizsError('PROVIDER_FORMAT','Live response did not finish',4);
      const wire=result.transport_evidence;
      if(!wire||wire.transport!=='https_sse'||wire.endpoint_digest!==digest('endpoint',this.plan.endpoint)||
        wire.sent_body_digest!==request.body_digest||wire.response_bytes<1||wire.response_bytes>request.response_byte_limit){
        throw new QuizsError('TRANSPORT_BINDING','Live response evidence does not match the authorized request',4);
      }
      this.#budget.complete(attempt.physical_attempt_id,null);
      return result;
    }catch(error){
      let outcome:'not_sent'|'unknown'=reserved?'unknown':'not_sent';
      try{
        if(reserved&&attempt){const state=this.#budget.attempt(attempt.physical_attempt_id).state;
          if(state==='reserved'){this.#budget.notSent(attempt.physical_attempt_id);outcome='not_sent';}
          else if(state==='sent')this.#budget.unknown(attempt.physical_attempt_id);
        }
      }catch{throw new ProviderFailure('BUDGET_STORE','Live budget outcome could not be persisted',7,'unknown');}
      const safe=error instanceof QuizsError?normalizeFailure(error,this.#guard):new QuizsError('UPSTREAM','Live transport failed',4);
      const evidence=error instanceof ProviderFailure?error.transportEvidence:null;
      this.#guard.assertSafe(evidence);
      throw new ProviderFailure(safe.errorClass,safe.message,safe.exitCode===0?7:safe.exitCode,outcome,safe.details,evidence);
    }
  }
  close():void {if(!this.#closed){this.#closed=true;this.#budget.close();this.#secret='';}}
}
/** StepFun-only call sites (the Pi carrier, Q1/Q2 tests and runners) predate the shared live adapter. */
export {LiveProvider as StepFunProvider};
