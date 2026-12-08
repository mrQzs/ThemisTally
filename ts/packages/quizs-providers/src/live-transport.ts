import {request as httpsRequest} from 'node:https';
import type {ClientRequest,IncomingMessage} from 'node:http';
import {createHash} from 'node:crypto';
import {byteDigest,digest,parseJson,decodeUtf8} from '@themis/quizs-base/encoding';
import {SecretGuard,validateSecret} from '@themis/quizs-auth/secrets';
import {QuizsError} from '@themis/quizs-contracts';
import {ProviderFailure} from '@themis/quizs-contracts/provider';
import type {PreparedRequest,ProviderResponse,TransportEvidence} from '@themis/quizs-contracts/provider';
import {freezeLivePlan} from './live-plan.ts';
import type {LivePlan} from './live-plan.ts';
import {freezeJson} from './prepared.ts';
import {retryAt} from './http-transport.ts';

type ErrorClass=NonNullable<ProviderResponse['error']>['class'];
export interface HttpErrorPolicy {
  /** Statuses the provider documents as explicit rejections, so the remote work did not run. */
  confirmedRejections:ReadonlySet<number>;
  classify(status:number|null,providerCode:string|null):ErrorClass;
}
// Frozen StepFun error-codes-cn evidence documents these explicit request/content
// rejections. An HTTP body ending for any other status does not prove remote work
// ended (including 403, undocumented 4xx, 408 and server/gateway failures).
export const STEPFUN_HTTP_ERRORS:HttpErrorPolicy={confirmedRejections:new Set([400,401,402,404,429,451]),classify:(status,providerCode)=>{
  const quotaCode=providerCode!==null&&['project_credit_limit_exceeded','member_project_credit_limit_exceeded'].includes(providerCode);
  return status===401||status===403?'AUTH':status===402||(status===429&&quotaCode)?'QUOTA':status===429?'RATE_LIMIT':
    status===451?'REFUSAL':status===408||status===504?'TIMEOUT':'UPSTREAM';
}};

export interface LiveDecoder {feed(chunk:Uint8Array):void;finish():ProviderResponse}
export interface LiveTransportOptions {
  plan:LivePlan;prepared:PreparedRequest;credential:string;guard:SecretGuard;signal:AbortSignal;
  onDispatch:()=>void;decoder:LiveDecoder;
  /** The route's documented status semantics; StepFun's when omitted. */
  httpErrors?:HttpErrorPolicy;
  onAcceptedResponse?:(body:Uint8Array,status:number)=>void;
  onObservedResponse?:(body:Uint8Array,status:number)=>void;
  /** Public self-signed fixtures only. This override cannot target an external endpoint. */
  testCa?:string;
}
const failure=(error:unknown,outcome:'not_sent'|'unknown',guard:SecretGuard,evidence:TransportEvidence|null=null):ProviderFailure=>{
  let safe=new QuizsError('UPSTREAM_CONNECTION','HTTPS transport failed',4);
  if(error instanceof QuizsError){
    try{
      const fields:Record<string,unknown>={};
      for(const key of ['errorClass','message','exitCode','details']){
        const descriptor=Object.getOwnPropertyDescriptor(error,key);
        if(!descriptor||!('value' in descriptor))throw 0;fields[key]=descriptor.value;
      }
      guard.assertSafe(fields);
      if(typeof fields.errorClass!=='string'||typeof fields.message!=='string'||![2,3,4,5,6,7].includes(fields.exitCode as number))throw 0;
      safe=new QuizsError(fields.errorClass,fields.message,fields.exitCode as 2|3|4|5|6|7,fields.details as Record<string,unknown>);
    }catch{safe=new QuizsError('SECRET_BOUNDARY','Managed secret or unsafe error reached a transport boundary',6);}
  }
  return new ProviderFailure(safe.errorClass,safe.message,safe.exitCode===0?7:safe.exitCode,outcome,safe.details,evidence);
};

/** One call means at most one physical request: no SDK, redirects, retry, proxy discovery or implicit credentials. */
export async function postLiveSse(input:LiveTransportOptions):Promise<ProviderResponse> {
  const started=performance.now();
  let plan:LivePlan,prepared:PreparedRequest,body:Buffer;
  try{
    plan=freezeLivePlan(input.plan);prepared=freezeJson(input.prepared);body=Buffer.from(prepared.body,'utf8');
    validateSecret(input.credential);
    if(/[^\x21-\x7e]/.test(input.credential))throw new QuizsError('CREDENTIAL_INPUT','Bearer credential must use printable ASCII',2);
    input.guard.register(input.credential);input.guard.assertSafe(plan);input.guard.assertSafe(prepared);
    if(prepared.body_digest!==byteDigest(body)||prepared.count.input_digest!==prepared.body_digest||prepared.count.value!==body.length){
      throw new QuizsError('PREPARED_MISMATCH','Frozen HTTPS request bytes changed');
    }
    if(body.length>plan.max_input_bytes||!Number.isSafeInteger(prepared.response_byte_limit)||prepared.response_byte_limit<1||
      prepared.response_byte_limit>plan.max_response_bytes)throw new QuizsError('LIVE_INPUT_LIMIT','Prepared request exceeds approved byte limits',2);
    if(input.testCa!==undefined&&!['127.0.0.1','[::1]'].includes(new URL(plan.endpoint).hostname)){
      throw new QuizsError('TLS_TEST_ONLY','Custom trust is restricted to numeric loopback fixtures',2);
    }
    if(input.signal.aborted)throw new QuizsError('CANCELLED','Request cancelled before dispatch',5);
  }catch(error){throw failure(error,'not_sent',input.guard);}
  return new Promise((resolve,reject)=>{
    let request:ClientRequest|undefined,response:IncomingMessage|undefined,settled=false,dispatched=false;
    let bytes=0,status:number|null=null;const chunks:Buffer[]=[];
    const responseHash=createHash('sha256');
    const remaining=()=>Math.min(plan.expires_at_ms-Date.now(),plan.turn_timeout_ms-(performance.now()-started));
    const evidence=(complete=false):TransportEvidence=>({transport:'https_sse',endpoint_digest:digest('endpoint',plan.endpoint),
      sent_body_digest:prepared.body_digest,response_body_digest:responseHash.copy().digest('hex'),response_bytes:bytes,
      http_status:status,protocol_completed:complete});
    const cleanup=()=>{clearTimeout(timer);input.signal.removeEventListener('abort',onAbort);};
    const fail=(error:unknown)=>{
      if(settled)return;settled=true;cleanup();response?.destroy();request?.destroy();
      reject(failure(error,dispatched?'unknown':'not_sent',input.guard,dispatched?evidence():null));
    };
    const onAbort=()=>fail(new QuizsError('CANCELLED','HTTPS request cancelled',5,{cancel_source:'caller'}));
    const timer=setTimeout(()=>fail(new QuizsError('TIMEOUT','Approved HTTPS deadline reached',4)),Math.max(1,remaining()));
    input.signal.addEventListener('abort',onAbort,{once:true});
    try{
      if(input.signal.aborted){onAbort();return;}
      if(remaining()<=0)throw new QuizsError('LIVE_PLAN_EXPIRED','Approved HTTPS deadline reached before dispatch',5);
      // The persistent transaction must commit before construction of a socket or transmission of headers.
      const returned:unknown=input.onDispatch();
      if(returned!==undefined)throw new QuizsError('DISPATCH_BOUNDARY','Dispatch gate must complete synchronously without a return value');
      dispatched=true;
      if(input.signal.aborted){onAbort();return;}
      if(remaining()<=0)throw new QuizsError('LIVE_PLAN_EXPIRED','Approved HTTPS deadline reached after dispatch gate',5);
      request=httpsRequest(plan.endpoint,{method:'POST',agent:false,rejectUnauthorized:true,minVersion:'TLSv1.2',maxHeaderSize:16384,
        ...(input.testCa===undefined?{}:{ca:input.testCa}),
        headers:{Authorization:`Bearer ${input.credential}`,'Content-Type':'application/json; charset=utf-8',Accept:'text/event-stream',
          'Accept-Encoding':'identity','Content-Length':body.length,Connection:'close'}},res=>{
        response=res;status=res.statusCode??null;
        res.on('error',()=>fail(new QuizsError('UPSTREAM_CONNECTION','HTTPS response disconnected',4)));
        res.on('aborted',()=>fail(new QuizsError('UPSTREAM_CONNECTION','HTTPS response aborted',4)));
        if(status!==null&&status>=300&&status<400){fail(new QuizsError('REDIRECT_REFUSED','HTTPS redirect refused',4));return;}
        if((res.headers['content-encoding']!==undefined&&res.headers['content-encoding']!=='identity')||
          (status===200&&!/^text\/event-stream(?:\s*;|\s*$)/i.test(res.headers['content-type']??''))){
          fail(new QuizsError('PROVIDER_FORMAT','Expected an uncompressed SSE response',4));return;
        }
        const declared=res.headers['content-length'];
        if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>prepared.response_byte_limit)){
          fail(new QuizsError('RESPONSE_TOO_LARGE','Declared HTTPS response exceeds byte limit',4));return;
        }
        res.on('data',(chunk:Buffer)=>{
          if(settled)return;bytes+=chunk.length;responseHash.update(chunk);
          if(bytes>prepared.response_byte_limit){fail(new QuizsError('RESPONSE_TOO_LARGE','HTTPS response exceeds byte limit',4));return;}
          chunks.push(Buffer.from(chunk));
          if(status===200)try{input.decoder.feed(chunk);}catch(error){fail(error instanceof QuizsError?error:new QuizsError('PROVIDER_FORMAT','Invalid SSE response',4));}
        });
        res.on('end',()=>{
          if(settled)return;
          try{
            // Check both raw bytes and assembled semantic values; secrets can straddle SSE frames.
            const completeBody=Buffer.concat(chunks);
            input.guard.assertSafe(completeBody);
            input.onObservedResponse?.(completeBody,status!);
            let result:ProviderResponse;
            if(status===200)result=input.decoder.finish();
            else{
              let providerCode:string|null=null;
              try{
                const raw=parseJson(decodeUtf8(completeBody)) as {error?:{code?:unknown;type?:unknown}};
                const code=raw?.error?.code??raw?.error?.type;
                if(typeof code==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(code))providerCode=code;
              }catch{/* HTTP status remains authoritative; an unreadable body has no fabricated identifier. */}
              const {confirmedRejections,classify}=input.httpErrors??STEPFUN_HTTP_ERRORS;
              const errorClass=classify(status,providerCode);
              const retry=retryAt(res.headers['retry-after']);
              if(status===null||!confirmedRejections.has(status))throw new QuizsError(errorClass,'HTTPS upstream execution outcome is unknown',4,
                {http_status:status,provider_code:providerCode,retry_at:retry,retry_at_source:retry===null?'unknown':'http_header'});
              result={model:null,text:'',tool_calls:[],usage:[],complete:true,error:{class:errorClass,retry_at:retry,
                provider_code:providerCode,retry_at_source:retry===null?'unknown':'http_header'}};
            }
            input.guard.assertSafe(result);
            const full={...result,transport_evidence:evidence(status===200&&result.complete)};
            input.onAcceptedResponse?.(completeBody,status!);
            settled=true;cleanup();resolve(full);
          }catch(error){fail(error instanceof QuizsError?error:new QuizsError('PROVIDER_FORMAT','Incomplete HTTPS response',4));}
        });
      });
      request.on('error',(error:NodeJS.ErrnoException)=>{
        const tls=/CERT|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/.test(error.code??'');
        fail(new QuizsError(tls?'UPSTREAM_TLS':'UPSTREAM_CONNECTION',tls?'HTTPS certificate or hostname verification failed':'HTTPS connection failed',4));
      });
      if(input.signal.aborted){onAbort();return;}request.end(body);
    }catch(error){fail(error);}
  });
}
