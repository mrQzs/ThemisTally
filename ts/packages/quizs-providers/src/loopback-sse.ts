import { QuizsError } from '@themis/quizs-contracts';
import { ProviderFailure } from '@themis/quizs-contracts/provider';
import type { PreparedRequest, ProviderAdapter, ProviderInput, ProviderProfile, ProviderResponse } from '@themis/quizs-contracts/provider';
import { digest } from '@themis/quizs-base/encoding';
import { freezeJson, preparePrototypeRequest, validatePrototypePrepared } from './prepared.ts';
import { loopbackEndpoint, postSse } from './http-transport.ts';
import { LOCAL_PROFILE_METADATA } from '@themis/quizs-contracts/profile-schema';

export class LoopbackSseProvider implements ProviderAdapter {
  readonly profile:ProviderProfile;
  readonly provenance;
  constructor(options:{endpoint:string;testMode:boolean}){
    if(!options.testMode||process.env.NODE_ENV==='production')throw new QuizsError('TEST_ONLY','Loopback adapter requires explicit --test-mode outside production',2);
    const endpoint=loopbackEndpoint(options.endpoint);
    this.profile=freezeJson({...LOCAL_PROFILE_METADATA,evidence_refs:['ts/tests/quizs/http-sse.test.ts','ts/tests/quizs/http-core.test.ts'],
      id:'loopback-sse',revision:'loopback-sse-v4',model:'loopback-v1',endpoint,test_only:true,
      transport:'http_sse',protocol:'quizs.provider.sse.v1',policy_status:'test_only',thinking:['off','low','medium','high'],
      counting:'exact_http_body_utf8_bytes',cache:'not_supported',pricing:'no_external_calls',concurrency_scope:'local_loopback',concurrency_limit:1,usage_scope:'attempt_with_zero_baseline'});
    this.provenance=freezeJson({endpoint_digest:digest('endpoint',endpoint),protocol:'quizs.provider.sse.v1'});
  }
  prepare(input:ProviderInput):PreparedRequest{return preparePrototypeRequest(input,this.profile);}
  async complete(prepared:PreparedRequest,signal:AbortSignal):Promise<ProviderResponse>{
    try{validatePrototypePrepared(prepared,this.profile);}catch{throw new ProviderFailure('PREPARED_MISMATCH','Prepared request changed before dispatch',7,'not_sent');}
    return postSse(this.profile.endpoint!,prepared,signal);
  }
}
