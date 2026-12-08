import type {ProviderProfile} from '@themis/quizs-contracts/provider';
import {assertProviderProfile} from '@themis/quizs-contracts/profile-schema';
import {freezeJson} from './prepared.ts';
import type {HttpErrorPolicy} from './live-transport.ts';
import type {ChatRoute} from './stepfun.ts';

export const DEEPSEEK_ENDPOINT='https://api.deepseek.com/chat/completions';
// The route returns no account identity, so all DeepSeek credentials share one local permit scope.
export const DEEPSEEK_CONCURRENCY_SCOPE='deepseek-api:local-authority';
// Official error codes (verified 2026-11-07): 400, 401, 402, 422, 429 and 503 ("server busy, retry later") reject
// the request; 500 and undocumented statuses leave the remote outcome unknown. 429 carries no documented reset time.
// 402 means the prepaid balance is exhausted, which no retry can fix, so it is not a QUOTA hold.
const DEEPSEEK_HTTP_ERRORS:HttpErrorPolicy={confirmedRejections:new Set([400,401,402,422,429,503]),
  classify:status=>status===401||status===403?'AUTH':status===402?'BILLING':status===429?'RATE_LIMIT':status===408||status===504?'TIMEOUT':'UPSTREAM'};
// Thinking is switched on explicitly. reasoning_effort carries the mapped Quizs level. The profile admits low and high:
// DeepSeek accepts medium but silently maps it to high (verified 2026-11-10), which would hide the effective level.
export const DEEPSEEK_ROUTE:ChatRoute=Object.freeze({profileId:'deepseek-api',endpoint:DEEPSEEK_ENDPOINT,concurrencyScope:DEEPSEEK_CONCURRENCY_SCOPE,
  reasoning:Object.freeze({thinking:Object.freeze({type:'enabled'})}),dialect:'deepseek',httpErrors:DEEPSEEK_HTTP_ERRORS});

export function makeDeepSeekProfile(options:{verifiedAt:string;validUntil:string}):ProviderProfile {
  const profile:ProviderProfile={id:'deepseek-api',revision:'deepseek-chat-v2-20261110',model:'deepseek-flash',endpoint:DEEPSEEK_ENDPOINT,
    test_only:false,transport:'https_sse',protocol:'deepseek.chat.v1',policy_status:'official_api',thinking:['low','high'],
    counting:'exact_http_body_bytes_tokens_unverified',cache:'automatic_prefix_best_effort',pricing:'per_token_price_unbound',
    concurrency_scope:DEEPSEEK_CONCURRENCY_SCOPE,concurrency_limit:1,usage_scope:'attempt_with_zero_baseline',
    registry_version:'quizs.provider-registry.v3',verified_at:options.verifiedAt,valid_until:options.validUntil,
    context_limit_tokens:null,output_limit_tokens:393216,image_input:false,thinking_confirmation:'unreported',
    capabilities:{text:true,tool_calls:true,streaming:'complete_response_only',host_filesystem:false,shell:false,remote_cache:true,compaction:false,strict_window:false},
    usage_mapping:{total_input:'includes_cache',cache_read:'input_subset',cache_write:'input_subset',reasoning:'output_subset',source:'provider_reported'},
    billing:'deepseek_prepaid_balance',risk_acceptance:{accepted:false,source:null},evidence_refs:[
      'https://api-docs.deepseek.com/api/create-chat-completion','https://api-docs.deepseek.com/guides/thinking_mode',
      'https://api-docs.deepseek.com/quick_start/error_codes','https://api-docs.deepseek.com/quick_start/pricing']};
  assertProviderProfile(profile);return freezeJson(profile);
}
