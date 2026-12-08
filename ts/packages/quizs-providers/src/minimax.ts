import type {ProviderProfile} from '@themis/quizs-contracts/provider';
import {QuizsError} from '@themis/quizs-contracts';
import {assertProviderProfile} from '@themis/quizs-contracts/profile-schema';
import {freezeJson} from './prepared.ts';
import type {HttpErrorPolicy} from './live-transport.ts';
import type {ChatRoute} from './stepfun.ts';

// The mainland host that ThemisTally's pi carrier already reaches with the same M Plan key (its Anthropic route lives
// under /anthropic on this host). The OpenAI-compatible route takes the same key (M Plan "other tools" guide).
export const MINIMAX_ENDPOINT='https://api.minimax.cn/v1/chat/completions';
// The route returns no account identity, so all MiniMax credentials share one local permit scope.
export const MINIMAX_CONCURRENCY_SCOPE='minimax-m-plan:local-authority';
// Observed 2026-11-13 over real TLS: a missing or wrong key gets HTTP 401 with {"type":"error","error":{"type":"authorized_error",
// "message":"... (1004)"}}. The reference names HTTP 400 for rejected parameters; 401, 403 and 429 also reject before any
// generation. Observed 2026-11-16: an overloaded MiniMax answers HTTP 529 {"type":"error","error":{"type":"overloaded_error"}}
// within 2 s and before any stream; it refused the request, so it holds like a 429 instead of keeping its permit occupied.
// Everything else, including other 5xx and an unknown status, leaves the remote outcome unknown.
const MINIMAX_HTTP_ERRORS:HttpErrorPolicy={confirmedRejections:new Set([400,401,403,429,529]),
  classify:status=>status===401||status===403?'AUTH':status===429||status===529?'RATE_LIMIT':status===408||status===504?'TIMEOUT':'UPSTREAM'};
// MiniMax-M3.1-Flash always thinks; reasoning_effort carries the mapped Quizs level and reasoning_split keeps the
// thinking in reasoning_content (the model refuses false). The profile admits only the two levels ThemisTally's roster
// uses (contract high, audit max); the other documented levels are not qualified here.
export const MINIMAX_ROUTE:ChatRoute=Object.freeze({profileId:'minimax-m-plan',endpoint:MINIMAX_ENDPOINT,concurrencyScope:MINIMAX_CONCURRENCY_SCOPE,
  reasoning:Object.freeze({reasoning_split:true}),dialect:'minimax',httpErrors:MINIMAX_HTTP_ERRORS});

export function makeMiniMaxProfile(options:{verifiedAt:string;validUntil:string;capacity?:4}):ProviderProfile {
  if(options.capacity!==undefined&&options.capacity!==4)throw new QuizsError('PROFILE_SCHEMA','MiniMax capacity opt-in must be exactly 4',2);
  const profile:ProviderProfile={id:'minimax-m-plan',revision:'minimax-chat-v1-20261113',model:'MiniMax-M3.1-Flash',endpoint:MINIMAX_ENDPOINT,
    test_only:false,transport:'https_sse',protocol:'minimax.chat.v1',policy_status:'official_api',thinking:['high','max'],
    counting:'exact_http_body_bytes_tokens_unverified',cache:'automatic_prefix_best_effort',pricing:'m_plan_quota_unknown',
    // The qualification runner binds this limit to the approved capacity: 1 by default; 4 when the qualification approval
    // records the user's opt-in (2026-11-16): ThemisTally runs up to four tasks at once and its contract and audit posts
    // share this account, as they did through pi without any limit.
    concurrency_scope:MINIMAX_CONCURRENCY_SCOPE,concurrency_limit:options.capacity??1,usage_scope:'attempt_with_zero_baseline',
    registry_version:'quizs.provider-registry.v3',verified_at:options.verifiedAt,valid_until:options.validUntil,
    context_limit_tokens:1000000,output_limit_tokens:524288,image_input:false,thinking_confirmation:'unreported',
    capabilities:{text:true,tool_calls:true,streaming:'complete_response_only',host_filesystem:false,shell:false,remote_cache:true,compaction:false,strict_window:false},
    usage_mapping:{total_input:'includes_cache',cache_read:'input_subset',cache_write:'input_subset',reasoning:'output_subset',source:'provider_reported'},
    billing:'minimax_m_plan',risk_acceptance:{accepted:false,source:null},evidence_refs:[
      'https://platform.minimax.io/docs/api-reference/text-chat-openai','https://platform.minimax.io/docs/api-reference/text-openai-api',
      'https://platform.minimax.io/docs/m-plan/other-tools']};
  assertProviderProfile(profile);return freezeJson(profile);
}
