import { request as httpRequest } from 'node:http';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { createHash } from 'node:crypto';
import { digest } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import { ProviderFailure } from '@themis/quizs-contracts/provider';
import type { PreparedRequest, ProviderResponse, TransportEvidence } from '@themis/quizs-contracts/provider';
import { SseResponseDecoder } from './sse-response.ts';

export function loopbackEndpoint(endpoint:string):string {
  let url:URL;
  try{url=new URL(endpoint);}catch{throw new QuizsError('USAGE','Invalid loopback endpoint',2);}
  if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash){
    throw new QuizsError('USAGE','Endpoint must be numeric HTTP loopback without credentials, query or fragment',2);
  }
  return url.href;
}
export function retryAt(value:string|undefined):string|null {
  if(!value)return null;
  if(/^\d+$/.test(value)){
    const seconds=Number(value),at=Date.now()+seconds*1000;
    return Number.isSafeInteger(seconds)&&Number.isSafeInteger(at)&&at<=8640000000000000?new Date(at).toISOString():null;
  }
  if(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)){
    const parsed=new Date(value);return Number.isFinite(parsed.getTime())&&parsed.toUTCString()===value?parsed.toISOString():null;
  }
  return null;
}
export function postSse(endpoint:string,prepared:PreparedRequest,signal:AbortSignal):Promise<ProviderResponse> {
  const target=loopbackEndpoint(endpoint);
  if(signal.aborted)return Promise.reject(new ProviderFailure('CANCELLED','Request cancelled before dispatch',5,'not_sent'));
  return new Promise((resolve,reject)=>{
    let request:ClientRequest|undefined,response:IncomingMessage|undefined,settled=false;
    let bytes=0,status:number|null=null;
    const responseHash=createHash('sha256');
    const body=Buffer.from(prepared.body,'utf8');
    const decoder=new SseResponseDecoder(prepared.response_byte_limit);
    const evidence=(complete=false):TransportEvidence=>({transport:'http_sse',endpoint_digest:digest('endpoint',target),
      sent_body_digest:createHash('sha256').update(body).digest('hex'),response_body_digest:responseHash.copy().digest('hex'),
      response_bytes:bytes,http_status:status,protocol_completed:complete});
    const cleanup=()=>signal.removeEventListener('abort',onAbort);
    const fail=(error:QuizsError)=>{
      if(settled)return;settled=true;cleanup();response?.destroy();request?.destroy();
      reject(new ProviderFailure(error.errorClass,error.message,error.exitCode===0?7:error.exitCode,'unknown',error.details,evidence()));
    };
    const onAbort=()=>fail(new QuizsError('CANCELLED','HTTP request cancelled',5,{cancel_source:'caller'}));
    signal.addEventListener('abort',onAbort,{once:true});
    try{
      request=httpRequest(target,{method:'POST',agent:false,maxHeaderSize:16384,
        headers:{'Content-Type':'application/json; charset=utf-8',Accept:'text/event-stream','Content-Length':body.length}},res=>{
        response=res;status=res.statusCode??null;
        res.on('error',()=>fail(new QuizsError('UPSTREAM_CONNECTION','HTTP response disconnected',4)));
        res.on('aborted',()=>fail(new QuizsError('UPSTREAM_CONNECTION','HTTP response aborted',4)));
        if(status!==200){
          const errorClass=status===401||status===403?'AUTH':status===402?'QUOTA':status===429?'RATE_LIMIT':status===408||status===504?'TIMEOUT':
            status!==null&&status>=300&&status<400?'REDIRECT_REFUSED':status!==null&&status>=500?'UPSTREAM':'PROVIDER_FORMAT';
          const retry=retryAt(res.headers['retry-after']);
          fail(new QuizsError(errorClass,'HTTP provider request failed',errorClass==='QUOTA'||errorClass==='RATE_LIMIT'?3:4,
            {http_status:status,retry_at:retry,retry_at_source:retry===null?'unknown':'http_header'}));return;
        }
        if(!/^text\/event-stream(?:\s*;|\s*$)/i.test(res.headers['content-type']??'') ||
          (res.headers['content-encoding']!==undefined && res.headers['content-encoding']!=='identity')){
          fail(new QuizsError('PROVIDER_FORMAT','Expected an uncompressed text/event-stream response',4));return;
        }
        const declared=res.headers['content-length'];
        if(declared!==undefined&&Number(declared)>prepared.response_byte_limit){fail(new QuizsError('RESPONSE_TOO_LARGE','Declared response exceeds byte limit',4));return;}
        res.on('data',(chunk:Buffer)=>{
          if(settled)return;
          bytes+=chunk.length;responseHash.update(chunk);
          try{decoder.feed(chunk);}catch(error){fail(error instanceof QuizsError?error:new QuizsError('PROVIDER_FORMAT','Invalid SSE response',4));}
        });
        res.on('end',()=>{
          if(settled)return;
          try{
            const normalized=decoder.finish();settled=true;cleanup();
            resolve({...normalized,transport_evidence:evidence(true)});
          }catch(error){fail(error instanceof QuizsError?error:new QuizsError('PROVIDER_FORMAT','Incomplete SSE response',4));}
        });
      });
      request.on('error',()=>fail(new QuizsError('UPSTREAM_CONNECTION','HTTP connection failed',4)));
      if(signal.aborted){onAbort();return;}
      request.end(body);
    }catch{fail(new QuizsError('UPSTREAM_CONNECTION','HTTP transport could not dispatch',4));}
  });
}
