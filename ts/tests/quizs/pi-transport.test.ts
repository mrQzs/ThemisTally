import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {postLiveSse} from '@themis/quizs-providers/live-transport';
import type {LiveTransportOptions} from '@themis/quizs-providers/live-transport';
import {StepFunDecoder} from '@themis/quizs-providers/stepfun-protocol';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {byteDigest} from '@themis/quizs-base/encoding';
import {sampleLivePlan} from './helpers/live-plan.ts';
import {serveTls,testCa} from './helpers/tls-server.ts';

const sse='data: '+JSON.stringify({id:'fixture',model:'step-5',choices:[{index:0,delta:{role:'assistant',content:'done'},finish_reason:'stop'}],usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}})+'\n\ndata: [DONE]\n\n';
test('accepted raw bytes become available only after the actual HTTPS response finishes validation', async()=>{
  const server=await serveTls((_req,res)=>{res.setHeader('Content-Type','text/event-stream');res.end(sse);});
  let observed='';
  try{
    const body='{}',hash=byteDigest(Buffer.from(body));
    const input:LiveTransportOptions & {onAcceptedResponse:(body:Uint8Array,status:number)=>void}={plan:sampleLivePlan(server.endpoint),
      prepared:{body,body_digest:hash,ir_digest:hash,native_digest:hash,profile_digest:hash,stable_prefix_digest:hash,
        count:{kind:'exact',unit:'http_body_bytes',value:2,input_digest:hash},response_byte_limit:65536,enforced_output_limit:1024,wire_observability:'captured'},
      credential:'public-fixture-secret-123456',guard:new SecretGuard(),signal:new AbortController().signal,onDispatch(){},testCa,
      decoder:new StepFunDecoder({bindingDigest:hash,byteLimit:65536,outputLimitTokens:1024}),
      onAcceptedResponse(bytes,status){assert.equal(status,200);observed=Buffer.from(bytes).toString();}};
    await postLiveSse(input);assert.equal(observed,sse);assert.equal(server.requests.length,1);
    observed='';input.decoder=new StepFunDecoder({bindingDigest:hash,byteLimit:65536,outputLimitTokens:1024});
    input.prepared={...input.prepared,response_byte_limit:10};
    await assert.rejects(postLiveSse(input));assert.equal(observed,'');
  }finally{await server.close();}
});
