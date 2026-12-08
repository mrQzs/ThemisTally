import type { JsonObject, Snapshot } from '@themis/quizs-contracts';
import { FAKE_PROFILE } from '@themis/quizs-providers/fake';
import { LocalPermissions } from '@themis/quizs-core/permissions';
import { digest } from '@themis/quizs-base/encoding';
export function fixtureSnapshot():Snapshot {
  return {stable:{provider:'fake',model:'fake-v1',system:'role',tools:[],cwd:'stage',readonly_root:'base',sources:[],profile_revision:FAKE_PROFILE.revision,
    provider_binding_digest:digest('profile',FAKE_PROFILE),authorization:new LocalPermissions({taskId:'task',roleId:'role',tools:[]}).snapshot()},messages:[],files:{}};
}
export function fixtureResult(patch:JsonObject={}):JsonObject {
  return {final_text:'ok',exit_code:0,stop_reason:'COMPLETED',error_class:null,actual_model:'fake-v1',
    thinking:{requested:'off',mapped:'off',effective:null,verification_status:'unknown',mapping_rule_ref:'test-v1',degradation:null},
    usage:{total_input:null,cache_read:null,cache_write:null,output:null,reasoning:null,cost_microusd:null,cost_source:'unknown',currency:'USD',unknown_attempts:0},
    physical_attempts:0,tool_calls:0,test_only:true,external_requests:0,external_cost_microusd:'0',local_http_attempts:0,cache:{observed:null,source:'unknown'},elapsed_ms:0,...patch};
}
