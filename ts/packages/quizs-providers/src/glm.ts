import type {ProviderProfile} from '@themis/quizs-contracts/provider';
import {QuizsError} from '@themis/quizs-contracts';
import {assertProviderProfile} from '@themis/quizs-contracts/profile-schema';
import {freezeJson} from './prepared.ts';
import type {HttpErrorPolicy} from './live-transport.ts';
import type {ChatRoute} from './stepfun.ts';

// ThemisTally's gate post runs GLM-5.4 on Zhipu's GLM Coding Plan (the user, 2026-11-23: "glm5.4 出了 使用5.4"; the plan's
// model list served glm-5.4 that day and a six-request reconnaissance saw the same stream shape as GLM-5.3). The user chose on
// 2026-11-16 to keep that plan through Quizs, knowing the plan names the tools it supports and Quizs is not among them. This is
// the plan's OpenAI-compatible route, the same host and path pi reaches with the same key (checked 2026-10-24); the plan's
// quota, not the account's balance, pays for it.
export const GLM_ENDPOINT='https://open.bigmodel.cn/api/coding/paas/v4/chat/completions';
// The route returns no account identity, so all GLM credentials share one local permit scope.
export const GLM_CONCURRENCY_SCOPE='glm-coding-plan:local-authority';
// Zhipu documents a failed request as {"error":{"code","message"}} without listing statuses: 400 rejects parameters, 401 and
// 403 the key, 429 a rate, concurrency or plan-window limit, all before any generation. Everything else, including 5xx and an
// unknown status, leaves the remote outcome unknown.
const GLM_HTTP_ERRORS:HttpErrorPolicy={confirmedRejections:new Set([400,401,403,429]),
  classify:status=>status===401||status===403?'AUTH':status===429?'RATE_LIMIT':status===408||status===504?'TIMEOUT':'UPSTREAM'};
// GLM-5.4 always thinks: thinking stays enabled and reasoning_effort carries the mapped Quizs level. The plan maps an unsupported
// level silently (minimal answered on 2026-11-16 with GLM-5.3 and on 2026-11-23 with GLM-5.4), so the profile admits only the
// gate post's high.
export const GLM_ROUTE:ChatRoute=Object.freeze({profileId:'glm-coding-plan',endpoint:GLM_ENDPOINT,concurrencyScope:GLM_CONCURRENCY_SCOPE,
  reasoning:Object.freeze({thinking:Object.freeze({type:'enabled'})}),dialect:'glm',httpErrors:GLM_HTTP_ERRORS});

export function makeGlmProfile(options:{verifiedAt:string;validUntil:string;capacity?:4}):ProviderProfile {
  if(options.capacity!==undefined&&options.capacity!==4)throw new QuizsError('PROFILE_SCHEMA','GLM capacity opt-in must be exactly 4',2);
  const profile:ProviderProfile={id:'glm-coding-plan',revision:'glm-chat-v1-20261123',model:'glm-5.4',endpoint:GLM_ENDPOINT,
    test_only:false,transport:'https_sse',protocol:'glm.chat.v1',policy_status:'official_api',thinking:['high'],
    counting:'exact_http_body_bytes_tokens_unverified',cache:'automatic_prefix_best_effort',pricing:'glm_coding_plan_quota_unknown',
    // The qualification runner binds this limit to the approved capacity: 1 by default, 4 when the qualification approval records
    // the user's opt-in (2026-11-16): ThemisTally runs up to four tasks at once, as its gate post did through pi without any limit.
    concurrency_scope:GLM_CONCURRENCY_SCOPE,concurrency_limit:options.capacity??1,usage_scope:'attempt_with_zero_baseline',
    registry_version:'quizs.provider-registry.v3',verified_at:options.verifiedAt,valid_until:options.validUntil,
    context_limit_tokens:null,output_limit_tokens:131072,image_input:false,thinking_confirmation:'unreported',
    capabilities:{text:true,tool_calls:true,streaming:'complete_response_only',host_filesystem:false,shell:false,remote_cache:true,compaction:false,strict_window:false},
    usage_mapping:{total_input:'includes_cache',cache_read:'input_subset',cache_write:'input_subset',reasoning:'output_subset',source:'provider_reported'},
    billing:'glm_coding_plan',risk_acceptance:{accepted:false,source:null},evidence_refs:[
      'https://docs.bigmodel.cn/api-reference/模型-api/对话补全','https://docs.bigmodel.cn/cn/coding-plan/overview']};
  assertProviderProfile(profile);return freezeJson(profile);
}
