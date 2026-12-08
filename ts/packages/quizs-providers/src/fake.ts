import { createSchemaValidator, JSON_SCHEMA_DIALECT } from '@themis/quizs-contracts/schema';
import { LOCAL_PROFILE_METADATA } from '@themis/quizs-contracts/profile-schema';
import { setTimeout as delay } from 'node:timers/promises';
import { canonicalJson, digest, parseJson } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { FakeFixture } from '@themis/quizs-contracts';
import type { ProviderAdapter, ProviderInput, ProviderProfile, ProviderResponse, PreparedRequest } from '@themis/quizs-contracts/provider';
import { freezeJson, preparePrototypeRequest, validatePrototypePrepared } from './prepared.ts';
import { usageSchema } from './usage-schema.ts';

export const FAKE_PROFILE:ProviderProfile = freezeJson({
  ...LOCAL_PROFILE_METADATA,evidence_refs:['ts/tests/quizs/provider.test.ts','ts/tests/quizs/turn.test.ts'],
  id:'fake',revision:'fake-byte-v3',test_only:true,model:'fake-v1',endpoint:null,
  transport:'in_process_fixture',protocol:'quizs.fake.v1',policy_status:'test_only',
  thinking:['off','low','medium','high'],counting:'exact_fixture_utf8_bytes',
  cache:'not_supported',pricing:'no_external_calls',concurrency_scope:'local_fixture',concurrency_limit:1,usage_scope:'attempt_with_zero_baseline',
});
const fixtureSchema={$schema:JSON_SCHEMA_DIALECT,type:'object',additionalProperties:false,required:['schema_version','responses'],properties:{
  schema_version:{const:'quizs.fake.v1'},files:{type:'object',additionalProperties:{type:'string'}},
  responses:{type:'array',minItems:1,maxItems:128,items:{type:'object',additionalProperties:false,required:['model'],properties:{
    model:{type:'string',minLength:1},thinking:{enum:['off','low','medium','high','xhigh','max',null]},
    text:{type:'string'},chunks:{type:'array',items:{type:'string'},maxItems:10000},
    tool_calls:{type:'array',maxItems:128,items:{type:'object',additionalProperties:false,required:['id','name','arguments'],properties:{
      id:{type:'string',minLength:1,maxLength:128},name:{type:'string',minLength:1,maxLength:128},arguments:{type:'string'}
    }}},complete:{type:'boolean'},delay_ms:{type:'integer',minimum:0,maximum:60000},
    usage:{type:'array',maxItems:10000,items:usageSchema},
    error:{type:'object',additionalProperties:false,required:['class'],properties:{class:{enum:['RATE_LIMIT','QUOTA','AUTH','UPSTREAM','TIMEOUT','REFUSAL']},retry_at:{type:['string','null']}}},
  },not:{properties:{text:{},chunks:{}},required:['text','chunks']}}},
}};
const validate=createSchemaValidator().compile(fixtureSchema);

export class FakeProvider implements ProviderAdapter {
  readonly profile=FAKE_PROFILE;
  readonly provenance;
  readonly fixture: FakeFixture;
  private position=0;
  constructor(fixture:FakeFixture) {
    const copy=parseJson(canonicalJson(fixture));
    if (!validate(copy)) throw new QuizsError('USAGE','Invalid fake fixture schema',2);
    this.fixture=freezeJson(copy as unknown as FakeFixture);
    this.provenance=freezeJson({fixture_digest:digest('fixture',this.fixture)});
  }
  prepare(input:ProviderInput):PreparedRequest {return preparePrototypeRequest(input,this.profile);}
  async complete(request:PreparedRequest,signal:AbortSignal): Promise<ProviderResponse> {
    validatePrototypePrepared(request,this.profile);
    signal.throwIfAborted();
    const response=this.fixture.responses[this.position++];
    if (!response) throw new QuizsError('PROVIDER_FORMAT','Fixture responses exhausted',4);
    if (response.delay_ms) await delay(response.delay_ms,undefined,{signal});
    signal.throwIfAborted();
    return {model:response.model,text:response.text ?? response.chunks?.join('') ?? '',
      tool_calls:structuredClone(response.tool_calls ?? []),usage:structuredClone(response.usage ?? []),complete:response.complete!==false,
      ...(response.thinking===undefined?{}:{thinking:response.thinking}),...(response.error?{error:structuredClone(response.error)}:{})};
  }
}
