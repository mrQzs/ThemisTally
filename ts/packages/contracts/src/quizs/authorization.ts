import { closedObject, digestSchema } from './schema.ts';
export const LOCAL_PERMISSION_REVISION='quizs.simulated-tools.v2';
export const READONLY_PERMISSION_REVISION='quizs.git-readonly.v1';
// Q3 gate role: tools on the live worktree, commands under the D7 argv policy inside the OS execution domain.
export const WORKTREE_PERMISSION_REVISION='quizs.worktree-tools.v1';
export interface LocalAuthorization {
  readonly authority:'local_explicit_inputs';readonly task_id:string;readonly role_id:string;
  readonly policy_revision:typeof LOCAL_PERMISSION_REVISION|typeof READONLY_PERMISSION_REVISION|typeof WORKTREE_PERMISSION_REVISION;readonly granted_tools:readonly string[];
}
const identity={type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'};
export const simulatedAuthorizationSchema=closedObject({authority:{const:'local_explicit_inputs'},task_id:identity,role_id:identity,
  policy_revision:{const:LOCAL_PERMISSION_REVISION},granted_tools:{type:'array',maxItems:3,uniqueItems:true,items:{enum:['read','write','ls']}}});
export const readonlyAuthorizationSchema=closedObject({authority:{const:'local_explicit_inputs'},task_id:identity,role_id:identity,
  policy_revision:{const:READONLY_PERMISSION_REVISION},granted_tools:{type:'array',maxItems:4,uniqueItems:true,items:{enum:['read','grep','find','ls']}}});
export const worktreeAuthorizationSchema=closedObject({authority:{const:'local_explicit_inputs'},task_id:identity,role_id:identity,
  policy_revision:{const:WORKTREE_PERMISSION_REVISION},granted_tools:{type:'array',maxItems:7,uniqueItems:true,items:{enum:['bash','edit','find','grep','ls','read','write']}}});
export const localAuthorizationSchema={oneOf:[simulatedAuthorizationSchema,readonlyAuthorizationSchema,worktreeAuthorizationSchema]};
export const readOnlyToolContextSchema=closedObject({kind:{const:'git_snapshot'},manifest_ref:digestSchema});
const outputLimit={type:'integer',minimum:1,maximum:8*1024*1024};
// Q3 bounded tool-argument format recovery (E-12 re-planning): how many provider format defects one turn may
// recover from before it fails closed.
const formatRecoveryLimit={type:'integer',minimum:0,maximum:16};
// The command profile, output limits and the format-recovery bound are part of the stable context: a resume
// under other limits or another recovery bound is a new session.
// TT M11: command_denial_limit, present only when above 0, is how many batches with a policy denial (a denied command; since
// TT M17 also a tool name outside the approved set or a refused path form) the turn may re-plan after; absent, a denial
// latches exit 6 at once.
export const worktreeToolContextSchema=closedObject({kind:{const:'worktree'},command_profile_digest:digestSchema,
  output_limits:closedObject({raw_bytes:outputLimit,summary_bytes:outputLimit,envelope_bytes:outputLimit}),
  format_recovery_limit:formatRecoveryLimit,command_denial_limit:{type:'integer',minimum:1,maximum:16}},
  ['kind','command_profile_digest','output_limits','format_recovery_limit']);
