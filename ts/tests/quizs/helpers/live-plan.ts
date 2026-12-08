import type {LivePlan} from '@themis/quizs-providers/live-plan';
export function sampleLivePlan(endpoint='https://api.stepfun.com/step_plan/v1/chat/completions'):LivePlan {
  return {schema_version:'quizs.live-plan.v1',plan_id:'test-plan',purpose:'qualification',endpoint,model:'step-5',
    credential_ref:'quizs:provider:stepfun-test',account_partition:'a'.repeat(64),authorization_digest:'b'.repeat(64),
    expires_at_ms:4102444800000,max_requests:4,max_attempts:4,cost_policy:'user_unbounded',max_cost_microusd:null,
    max_tool_calls:8,max_input_bytes:65536,max_response_bytes:1048576,max_object_bytes:4194304,max_output_tokens:1024,
    context_limit_tokens:1000000,window_policy:'require_verified_bound',queue_timeout_ms:1000,turn_timeout_ms:10000,
    cache:{mode:'automatic_prefix',max_ttl_seconds:null,max_storage_microusd:'0'}};
}
