import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setImmediate } from 'node:timers/promises';

export interface CapturedRequest {body:string;headers:IncomingMessage['headers'];method:string|undefined;path:string|undefined}
export function gate<T=void>(){
  let resolve!:(value:T)=>void;
  const promise=new Promise<T>(done=>{resolve=done;});
  return {promise,resolve};
}
export async function serve(handler:(request:CapturedRequest,response:ServerResponse,index:number)=>void|Promise<void>){
  const requests:CapturedRequest[]=[];const first=gate<CapturedRequest>();const errors:unknown[]=[];
  const server=createServer(async(req,res)=>{
    try{
      const chunks:Buffer[]=[];let bytes=0;
      for await(const chunk of req){bytes+=chunk.length;if(bytes>4*1024*1024)throw new Error('test request too large');chunks.push(Buffer.from(chunk));}
      const captured={body:Buffer.concat(chunks).toString('utf8'),headers:req.headers,method:req.method,path:req.url};
      requests.push(captured);first.resolve(captured);
      await handler(captured,res,requests.length);
    }catch(error){errors.push(error);res.destroy();}
  });
  await new Promise<void>((done,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',done);});
  return {endpoint:`http://127.0.0.1:${(server.address() as AddressInfo).port}/turn`,requests,firstRequest:first.promise,
    async close(){const closed=new Promise<void>((done,reject)=>server.close(error=>error?reject(error):done()));
      server.closeAllConnections();await closed;
      if(errors.length)throw errors[0];}};
}
export function event(name:string,data:unknown):string{return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;}
export const start=()=>event('start',{model:'loopback-v1'});
export const end=(reason:'stop'|'tool_calls'='stop')=>event('end',{finish_reason:reason});
export function sseHeaders(response:ServerResponse){response.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8'});}
export async function fragmented(response:ServerResponse,text:string){
  sseHeaders(response);
  for(const byte of Buffer.from(text)){if(response.destroyed)return;response.write(Buffer.from([byte]));await setImmediate();}
  response.end();
}
