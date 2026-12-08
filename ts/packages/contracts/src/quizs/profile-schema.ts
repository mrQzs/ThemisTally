import { QuizsError } from './index.ts';
import type { ProviderProfile } from './provider.ts';
import { closedObject, createSchemaValidator, idSchema, JSON_SCHEMA_DIALECT, utcSchema } from './schema.ts';

// Fixed qualification facts for local synthetic routes; never claims a live account's capabilities.
export const LOCAL_PROFILE_METADATA={
  registry_version:'quizs.local-registry.v2',verified_at:'2026-10-24T15:01:39.000Z',valid_until:null,
  context_limit_tokens:null,output_limit_tokens:null,image_input:false,thinking_confirmation:'synthetic_report',
  capabilities:{text:true,tool_calls:true,streaming:'complete_response_only',host_filesystem:false,shell:false,remote_cache:false,compaction:false},
  usage_mapping:{total_input:'includes_cache',cache_read:'input_subset',cache_write:'input_subset',reasoning:'output_subset',source:'synthetic'},
  billing:'none_test_only',risk_acceptance:{accepted:false,source:null},
} as const;
const localProfileSchema={
  ...closedObject({
    id:idSchema,revision:idSchema,model:idSchema,endpoint:{type:['string','null'],maxLength:2048},
    test_only:{const:true},transport:{enum:['in_process_fixture','http_sse']},protocol:idSchema,policy_status:{const:'test_only'},
    thinking:{type:'array',minItems:1,maxItems:6,uniqueItems:true,items:{enum:['off','low','medium','high','xhigh','max']}},
    counting:{enum:['exact_fixture_utf8_bytes','exact_http_body_utf8_bytes']},cache:{const:'not_supported'},pricing:{const:'no_external_calls'},
    concurrency_scope:{type:'string',minLength:1,maxLength:1024},concurrency_limit:{type:'integer',minimum:1,maximum:1024},usage_scope:{enum:['attempt_with_zero_baseline','unknown']},
    registry_version:{const:'quizs.local-registry.v2'},verified_at:utcSchema,valid_until:{type:'null'},
    context_limit_tokens:{type:'null'},output_limit_tokens:{type:'null'},image_input:{const:false},thinking_confirmation:{const:'synthetic_report'},
    capabilities:closedObject({text:{const:true},tool_calls:{const:true},streaming:{const:'complete_response_only'},host_filesystem:{const:false},shell:{const:false},remote_cache:{const:false},compaction:{const:false}}),
    usage_mapping:closedObject({total_input:{const:'includes_cache'},cache_read:{const:'input_subset'},cache_write:{const:'input_subset'},reasoning:{const:'output_subset'},source:{const:'synthetic'}}),
    billing:{const:'none_test_only'},risk_acceptance:closedObject({accepted:{const:false},source:{type:'null'}}),
    evidence_refs:{type:'array',minItems:1,maxItems:32,uniqueItems:true,items:{type:'string',minLength:1,maxLength:1024}},
  }),
};
const liveProfileSchema={...closedObject({...localProfileSchema.properties,
  id:{const:'stepfun-cn-step-plan'},model:{const:'step-5'},endpoint:{const:'https://api.stepfun.com/step_plan/v1/chat/completions'},
  test_only:{const:false},transport:{const:'https_sse'},protocol:{const:'stepfun.chat.v1'},policy_status:{const:'official_api'},
  thinking:{type:'array',minItems:3,maxItems:3,uniqueItems:true,items:{enum:['low','medium','high']}},
  counting:{const:'exact_http_body_bytes_tokens_unverified'},cache:{const:'automatic_prefix_lru'},pricing:{const:'step_plan_credits_unknown'},
  concurrency_limit:{enum:[1,2,4]},usage_scope:{const:'attempt_with_zero_baseline'},
  registry_version:{const:'quizs.provider-registry.v3'},valid_until:utcSchema,
  context_limit_tokens:{const:1000000},output_limit_tokens:{const:64000},thinking_confirmation:{const:'unreported'},
  capabilities:closedObject({text:{const:true},tool_calls:{const:true},streaming:{const:'complete_response_only'},host_filesystem:{const:false},shell:{const:false},remote_cache:{const:true},compaction:{const:false},strict_window:{const:false}}),
  usage_mapping:closedObject({total_input:{const:'includes_cache'},cache_read:{const:'input_subset'},cache_write:{const:'input_subset'},reasoning:{const:'output_subset'},source:{const:'provider_reported'}}),
  billing:{const:'step_plan_credits'},
})};
// DeepSeek documents no context length for deepseek-flash, so the profile leaves it unverified.
// Its reasoning_effort takes low and high (and max); medium is accepted upstream but silently mapped to high, so it is not admitted.
const deepseekProfileSchema={...closedObject({...liveProfileSchema.properties,
  id:{const:'deepseek-api'},model:{const:'deepseek-flash'},endpoint:{const:'https://api.deepseek.com/chat/completions'},protocol:{const:'deepseek.chat.v1'},
  thinking:{const:['low','high']},cache:{const:'automatic_prefix_best_effort'},pricing:{const:'per_token_price_unbound'},
  concurrency_limit:{const:1},context_limit_tokens:{type:'null'},output_limit_tokens:{const:393216},billing:{const:'deepseek_prepaid_balance'},
})};
// MiniMax-M3.1-Flash on the M Plan, OpenAI-compatible route. Its reasoning_effort takes low through max; only the two levels
// ThemisTally's roster uses are admitted. Context 1M and output 512K tokens are the documented limits.
const minimaxProfileSchema={...closedObject({...liveProfileSchema.properties,
  id:{const:'minimax-m-plan'},model:{const:'MiniMax-M3.1-Flash'},endpoint:{const:'https://api.minimax.cn/v1/chat/completions'},protocol:{const:'minimax.chat.v1'},
  thinking:{const:['high','max']},cache:{const:'automatic_prefix_best_effort'},pricing:{const:'m_plan_quota_unknown'},
  concurrency_limit:{enum:[1,4]},context_limit_tokens:{const:1000000},output_limit_tokens:{const:524288},billing:{const:'minimax_m_plan'},
})};
// GLM-5.3 on Zhipu's GLM Coding Plan, OpenAI-compatible route. Its reasoning_effort takes low, high and max and maps any other
// level silently; only the gate post's high is admitted. Zhipu documents up to 128K output tokens and no context length.
const glmProfileSchema={...closedObject({...liveProfileSchema.properties,
  id:{const:'glm-coding-plan'},model:{const:'glm-5.4'},endpoint:{const:'https://open.bigmodel.cn/api/coding/paas/v4/chat/completions'},protocol:{const:'glm.chat.v1'},
  thinking:{const:['high']},cache:{const:'automatic_prefix_best_effort'},pricing:{const:'glm_coding_plan_quota_unknown'},
  concurrency_limit:{enum:[1,4]},context_limit_tokens:{type:'null'},output_limit_tokens:{const:131072},billing:{const:'glm_coding_plan'},
})};
export const providerProfileSchema={
  $schema:JSON_SCHEMA_DIALECT,$id:'https://quizs.local/schemas/provider-profile.v3',oneOf:[localProfileSchema,liveProfileSchema,deepseekProfileSchema,minimaxProfileSchema,glmProfileSchema],
};
const validate=createSchemaValidator().compile<ProviderProfile>(providerProfileSchema);
export function assertProviderProfile(value:unknown):asserts value is ProviderProfile {
  if(!validate(value))throw new QuizsError('PROFILE_SCHEMA','Invalid or unsupported provider profile',2);
  if(value.valid_until!==null&&Date.parse(value.verified_at)>=Date.parse(value.valid_until))throw new QuizsError('PROFILE_SCHEMA','Provider verification interval is invalid',2);
}
