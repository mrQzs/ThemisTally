import { digest } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { Snapshot, Thinking } from '@themis/quizs-contracts';
import type { ProviderAdapter, ProviderProfile, PreparedRequest } from '@themis/quizs-contracts/provider';
import { freezeJson, validatePrepared } from '@themis/quizs-providers/prepared';
import {FINAL_RESPONSE_MESSAGE} from '@themis/quizs-providers/final-response';
import type {FinalControlMessage} from '@themis/quizs-providers/final-response';

export function prepareRequest(provider:ProviderAdapter,profile:ProviderProfile,snapshot:Snapshot,thinking:Thinking,outputLimit:number,finalResponse=false,controlMessage:FinalControlMessage=FINAL_RESPONSE_MESSAGE):PreparedRequest {
  if(digest('profile',provider.profile)!==digest('profile',profile))throw new QuizsError('PROFILE_CHANGED','Provider profile changed during turn');
  const effectiveStable=finalResponse?{...snapshot.stable,tools:[]}:snapshot.stable;
  const messages=finalResponse?[...snapshot.messages,controlMessage]:snapshot.messages;
  const request=freezeJson(provider.prepare(freezeJson({model:effectiveStable.model,system:effectiveStable.system,
    tools:effectiveStable.tools,messages,thinking,output_limit_bytes:outputLimit,stable_prefix_digest:digest('stable-prefix',effectiveStable)})));
  validatePrepared(request,profile);
  if(request.response_byte_limit!==outputLimit)throw new QuizsError('PREPARED_MISMATCH','Provider changed the response byte limit');
  return request;
}
export function mapThinking(requested:Thinking,profile:ProviderProfile,onUnsupported:'reject'|'cap'='reject') {
  const levels:Thinking[]=['off','low','medium','high','xhigh','max'];
  const capped=!profile.thinking.includes(requested);
  const available=levels.filter(level=>profile.thinking.includes(level)&&levels.indexOf(level)<=levels.indexOf(requested));
  if(capped&&(onUnsupported!=='cap'||available.length===0))throw new QuizsError('UNSUPPORTED_THINKING','Unsupported thinking level; explicit cap is required',2);
  return {requested,mapped:capped?available.at(-1)!:requested,effective:null as Thinking|null,
    verification_status:'mapped_only',mapping_rule_ref:profile.revision,degradation:capped?{reason:'requested level exceeds supported mapping',policy:'cap'}:null};
}
