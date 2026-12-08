import {createHmac,timingSafeEqual} from 'node:crypto';
import {BUILD_ID} from '@themis/quizs-base/build-identity';
import {canonicalJson,digest,parseJson} from '@themis/quizs-base/encoding';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {QuizsError} from '@themis/quizs-contracts';
import type {ProviderProfile} from '@themis/quizs-contracts/provider';
import {closedObject,createSchemaValidator,digestSchema,idSchema} from '@themis/quizs-contracts/schema';
import {freezeJson} from './prepared.ts';
import {stepFunBinding} from './stepfun.ts';
import {liveRoute} from './live-route.ts';
import {assertLivePlan,livePlanDigest,livePlanSchema} from './live-plan.ts';
import type {LivePlan} from './live-plan.ts';
import {JSON_FINAL_RESPONSE_POLICY} from './final-response.ts';
type Check={status:'pass'|'gap'|'not_applicable';source:'live'|'local_tls'|'official_docs';attempt_ids:string[]};
const names=['identity','output_cap','tool_continuation','cross_process_resume','stream_completion','cache','cache_lease','errors'] as const;
export interface QualificationEvidence {
  manifest_digest:string;attempt_ids:string[];runtimes:string[];test_transport:boolean;checks:Record<typeof names[number],Check>;
  json_object?:{status:'pass';source:'live';carrier:'quizs';runtimes:string[];parent_plan:LivePlan;parent_manifest_digest:string;plan:LivePlan;attempt_ids:string[]};
}
export interface QualificationCertificate {
  schema_version:'quizs.qualification.v1';status:'qualified_with_limits';profile_digest:string;route_digest:string;
  implementation_digest:string;qualification_plan_digest:string;manifest_digest:string;issued_at_ms:number;expires_at_ms:number;
  capabilities:{strict_window:false;confirmed_thinking:false;cache_observed:boolean;max_output_tokens:number;max_input_bytes:number;json_object?:true};
  evidence:QualificationEvidence;mac:string;
}
const array={type:'array',maxItems:1000000,uniqueItems:true,items:idSchema};
const checkSchema=closedObject({status:{enum:['pass','gap','not_applicable']},source:{enum:['live','local_tls','official_docs']},attempt_ids:array});
const evidenceProperties={manifest_digest:digestSchema,attempt_ids:{...array,minItems:1},test_transport:{const:false},
  runtimes:{type:'array',minItems:1,maxItems:2,uniqueItems:true,items:{enum:['bun@1.4.2','node@24.22.1']}},
  checks:closedObject(Object.fromEntries(names.map(name=>[name,checkSchema]))),
  json_object:closedObject({status:{const:'pass'},source:{const:'live'},carrier:{const:'quizs'},
    runtimes:{type:'array',minItems:1,maxItems:1,items:{enum:['bun@1.4.2','node@24.22.1']}},parent_plan:livePlanSchema,parent_manifest_digest:digestSchema,
    plan:livePlanSchema,attempt_ids:{...array,minItems:3,maxItems:3}})};
const evidenceSchema=closedObject(evidenceProperties,Object.keys(evidenceProperties).filter(key=>key!=='json_object'));
const date={type:'integer',minimum:1,maximum:8640000000000000};
const certificateSchema=closedObject({schema_version:{const:'quizs.qualification.v1'},status:{const:'qualified_with_limits'},
  profile_digest:digestSchema,route_digest:digestSchema,implementation_digest:digestSchema,qualification_plan_digest:digestSchema,
  manifest_digest:digestSchema,issued_at_ms:date,expires_at_ms:date,mac:digestSchema,evidence:evidenceSchema,
  capabilities:closedObject({strict_window:{const:false},confirmed_thinking:{const:false},cache_observed:{type:'boolean'},
    max_output_tokens:{type:'integer',minimum:1,maximum:64000},max_input_bytes:{type:'integer',minimum:1,maximum:4194304},json_object:{const:true}},
    ['strict_window','confirmed_thinking','cache_observed','max_output_tokens','max_input_bytes'])});
const validateEvidence=createSchemaValidator().compile<QualificationEvidence>(evidenceSchema);
const validateCertificate=createSchemaValidator().compile<QualificationCertificate>(certificateSchema);
function validatedEvidence(value:unknown):QualificationEvidence {
  let copy:unknown;try{copy=parseJson(canonicalJson(value));}catch{throw new QuizsError('QUALIFICATION_EVIDENCE','Invalid qualification evidence',2);}
  if(!validateEvidence(copy))throw new QuizsError('QUALIFICATION_EVIDENCE','Missing or simulated qualification evidence',2);
  const all=new Set(copy.attempt_ids);
  for(const name of names){
    const check=copy.checks[name],live=!['errors','cache_lease'].includes(name);
    if(check.attempt_ids.some(id=>!all.has(id))||(live&&(check.source!=='live'||check.attempt_ids.length===0))||
      (live&&name!=='cache'&&check.status!=='pass')||
      (name==='cache'&&!['pass','gap'].includes(check.status))||
      (name==='errors'&&(check.status!=='pass'||check.source!=='local_tls'))||
      (name==='cache_lease'&&(check.status!=='not_applicable'||check.source!=='official_docs'))){
      throw new QuizsError('QUALIFICATION_EVIDENCE','Mandatory check is missing, ungrounded or not live',2);
    }
  }
  if(copy.json_object){
    const json=copy.json_object;
    try{
      const expected=makeJsonObjectQualificationPlan(json.parent_plan,json.plan.plan_id);
      if(canonicalJson(expected)!==canonicalJson(json.plan)||json.attempt_ids.some(id=>all.has(id))||
        json.runtimes.some(runtime=>!copy.runtimes.includes(runtime)))throw 0;
    }catch{throw new QuizsError('QUALIFICATION_EVIDENCE','JSON subplan scope or independent attempt binding changed',2);}
  }
  return copy;
}
export function makeJsonObjectQualificationPlan(parent:LivePlan,planId:string):LivePlan {
  assertLivePlan(parent);
  if(parent.purpose!=='qualification'||parent.response_format!==undefined||planId===parent.plan_id){
    throw new QuizsError('QUALIFICATION_EVIDENCE','JSON qualification requires an independent child of the text probe plan',2);
  }
  const scope={parent_plan_digest:livePlanDigest(parent),plan_id:planId,max_requests:3,max_attempts:3,max_tool_calls:2,response_format:{type:'json_object' as const},final_response_policy:JSON_FINAL_RESPONSE_POLICY};
  const child={...parent,plan_id:planId,max_requests:3,max_attempts:3,max_tool_calls:2,window_policy:'observe_qualification' as const,
    response_format:scope.response_format,final_response_policy:scope.final_response_policy,authorization_digest:digest('json-object-qualification-authorization',scope)};
  assertLivePlan(child);return freezeJson(child);
}
function mac(body:unknown,credential:string):string {
  return createHmac('sha256',credential).update('Quizs qualification v1\0').update(canonicalJson(body)).digest('hex');
}
export function qualificationRuntime():string {return process.versions.bun?`bun@${process.versions.bun}`:`node@${process.versions.node}`;}
/** A local integrity seal bound to the authorized credential; this is not third-party attestation. */
export function issueQualification(profile:ProviderProfile,plan:LivePlan,evidence:QualificationEvidence,credential:string,now=Date.now()):QualificationCertificate {
  liveRoute(profile,plan);
  const guard=new SecretGuard();guard.register(credential);guard.assertSafe({profile,plan,evidence});
  const verified=validatedEvidence(evidence);
  if(plan.response_format!==undefined||(verified.json_object&&livePlanDigest(verified.json_object.parent_plan)!==livePlanDigest(plan))){
    throw new QuizsError('QUALIFICATION_EVIDENCE','Issuance must use the bound text parent plan',2);
  }
  if(plan.purpose!=='qualification'||!Number.isSafeInteger(now)||now<Date.parse(profile.verified_at))throw new QuizsError('QUALIFICATION_EVIDENCE','Invalid qualification issuance context',2);
  const expires=Math.min(now+86400000,plan.expires_at_ms,Date.parse(profile.valid_until!));
  if(expires<=now)throw new QuizsError('QUALIFICATION_EXPIRED','Qualification evidence has expired',2);
  const body={schema_version:'quizs.qualification.v1' as const,status:'qualified_with_limits' as const,
    profile_digest:digest('profile',profile),route_digest:stepFunBinding(profile,plan),implementation_digest:BUILD_ID,
    qualification_plan_digest:livePlanDigest(plan),manifest_digest:verified.manifest_digest,issued_at_ms:now,expires_at_ms:expires,
    capabilities:{strict_window:false as const,confirmed_thinking:false as const,cache_observed:verified.checks.cache.status==='pass',
      max_output_tokens:plan.max_output_tokens,max_input_bytes:plan.max_input_bytes,...(verified.json_object?{json_object:true as const}:{})},evidence:verified};
  const certificate={...body,mac:mac(body,credential)};guard.assertSafe(certificate);return freezeJson(certificate);
}
export function assertQualification(value:unknown,profile:ProviderProfile,plan:LivePlan,credential:string,
  requirements:{strict_window:boolean;confirmed_thinking:boolean;runtime:string},now=Date.now()):asserts value is QualificationCertificate {
  liveRoute(profile,plan);
  let copy:unknown;try{copy=parseJson(canonicalJson(value));}catch{throw new QuizsError('QUALIFICATION_SCHEMA','Invalid qualification certificate',2);}
  if(!validateCertificate(copy))throw new QuizsError('QUALIFICATION_SCHEMA','Invalid qualification certificate',2);
  const {mac:seal,...body}=copy;
  if(!timingSafeEqual(Buffer.from(seal,'hex'),Buffer.from(mac(body,credential),'hex')))throw new QuizsError('QUALIFICATION_INTEGRITY','Qualification integrity seal does not match',2);
  validatedEvidence(copy.evidence);
  if((copy.capabilities.json_object===true)!==(copy.evidence.json_object!==undefined)||
    (copy.evidence.json_object&&livePlanDigest(copy.evidence.json_object.parent_plan)!==copy.qualification_plan_digest)){
    throw new QuizsError('QUALIFICATION_BINDING','JSON capability differs from its independent evidence',2);
  }
  if(!Number.isSafeInteger(now)||now<copy.issued_at_ms||now>=copy.expires_at_ms||copy.expires_at_ms-copy.issued_at_ms>86400000){
    throw new QuizsError('QUALIFICATION_EXPIRED','Qualification is expired or outside its validity interval',2);
  }
  const {response_format:outputMode,final_response_policy:localStrategy,final_response_reserve_ms:localReserve,...routePlan}=plan;
  if(copy.profile_digest!==digest('profile',profile)||copy.route_digest!==stepFunBinding(profile,routePlan)||copy.implementation_digest!==BUILD_ID||
    copy.manifest_digest!==copy.evidence.manifest_digest||copy.expires_at_ms>Date.parse(profile.valid_until??'')){
    throw new QuizsError('QUALIFICATION_BINDING','Qualification profile, route or implementation changed',2);
  }
  if(typeof requirements.strict_window!=='boolean'||typeof requirements.confirmed_thinking!=='boolean'||
    (plan.response_format!==undefined&&(copy.capabilities.json_object!==true||!copy.evidence.json_object?.runtimes.includes(requirements.runtime)||
      copy.evidence.json_object?.plan.final_response_policy!==plan.final_response_policy))||
    (requirements.strict_window&&!copy.capabilities.strict_window)||(requirements.confirmed_thinking&&!copy.capabilities.confirmed_thinking)||
    !copy.evidence.runtimes.includes(requirements.runtime)||plan.max_output_tokens>copy.capabilities.max_output_tokens||plan.max_input_bytes>copy.capabilities.max_input_bytes){
    throw new QuizsError('QUALIFICATION_CAPABILITY','Required capability is outside the qualified scope',2);
  }
}
/** Why an ordinary worker turn would already refuse a stored certificate, as far as a host can tell without the
 * credential. The seal, the evidence and the capability scope are checked only where a turn opens the certificate. */
export function unsealedQualificationProblem(value:unknown,profile:ProviderProfile,plan:LivePlan,now:number):
  null|'QUALIFICATION_SCHEMA'|'QUALIFICATION_BINDING'|'QUALIFICATION_BUILD'|'QUALIFICATION_EXPIRED' {
  if(!validateCertificate(value))return 'QUALIFICATION_SCHEMA';
  const {response_format:outputMode,final_response_policy:localStrategy,final_response_reserve_ms:localReserve,...routePlan}=plan;
  if(value.profile_digest!==digest('profile',profile)||value.route_digest!==stepFunBinding(profile,routePlan))return 'QUALIFICATION_BINDING';
  if(value.implementation_digest!==BUILD_ID)return 'QUALIFICATION_BUILD';
  return now<value.issued_at_ms||now>=value.expires_at_ms?'QUALIFICATION_EXPIRED':null;
}
