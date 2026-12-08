import { canonicalJson, digest, byteDigest, parseJson } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { ProviderInput, ProviderProfile, PreparedRequest } from '@themis/quizs-contracts/provider';

export function freezeJson<T>(value:T):T {
  canonicalJson(value);
  const copy=structuredClone(value);
  function freeze(item:unknown):void {
    if(item!==null && typeof item==='object'){
      for(const child of Object.values(item))freeze(child);
      Object.freeze(item);
    }
  }
  freeze(copy);return copy;
}
export function preparePrototypeRequest(input:ProviderInput,profile:ProviderProfile):PreparedRequest {
  if(!Number.isSafeInteger(input.output_limit_bytes)||input.output_limit_bytes<1||input.output_limit_bytes>4*1024*1024){
    throw new QuizsError('USAGE','Response byte limit must be an integer between 1 and 4 MiB',2);
  }
  const ir={system:input.system,tools:input.tools,messages:input.messages};
  const native={model:input.model,thinking:input.thinking,...ir,max_response_bytes:input.output_limit_bytes,profile_revision:profile.revision};
  const body=canonicalJson(native);
  const bodyDigest=byteDigest(Buffer.from(body,'utf8'));
  const http=profile.transport==='http_sse';
  return freezeJson({body,body_digest:bodyDigest,ir_digest:digest('semantic-ir',ir),native_digest:digest('native-payload',native),
    profile_digest:digest('profile',profile),stable_prefix_digest:input.stable_prefix_digest,
    count:{kind:'exact',unit:http?'http_body_bytes':'fixture_utf8_bytes',value:Buffer.byteLength(body),input_digest:bodyDigest},
    response_byte_limit:input.output_limit_bytes,enforced_output_limit:http?null:input.output_limit_bytes,
    wire_observability:http?'captured':'simulated'});
}
export function validatePrepared(request:PreparedRequest,profile:ProviderProfile):void {
  const actualDigest=byteDigest(Buffer.from(request.body,'utf8'));
  if(request.body_digest!==actualDigest || request.count.input_digest!==actualDigest || request.count.value!==Buffer.byteLength(request.body) ||
    request.profile_digest!==digest('profile',profile))throw new QuizsError('PREPARED_MISMATCH','Prepared body, count or profile changed');
  if(!Number.isSafeInteger(request.response_byte_limit)||request.response_byte_limit<1||request.response_byte_limit>8*1024*1024){
    throw new QuizsError('PREPARED_MISMATCH','Invalid prepared response byte limit');
  }
}
export function validatePrototypePrepared(request:PreparedRequest,profile:ProviderProfile):void {
  validatePrepared(request,profile);
  const native=parseJson(request.body) as Record<string,unknown>;
  if(native.max_response_bytes!==request.response_byte_limit)throw new QuizsError('PREPARED_MISMATCH','Prepared response byte limit changed');
}
