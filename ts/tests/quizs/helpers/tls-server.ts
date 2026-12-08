import {createServer} from 'node:https';
import {readFileSync} from 'node:fs';
import type {ServerResponse} from 'node:http';
import type {AddressInfo} from 'node:net';
import {gate} from './http-server.ts';
import type {CapturedRequest} from './http-server.ts';
export const testCa=readFileSync(new URL('../fixtures/tls/localhost.crt',import.meta.url),'utf8');
export async function serveTls(handler:(request:CapturedRequest,response:ServerResponse)=>void|Promise<void>,wrongName=false){
  const name=wrongName?'wrong-name':'localhost';
  const cert=readFileSync(new URL(`../fixtures/tls/${name}.crt`,import.meta.url),'utf8');
  const key=readFileSync(new URL(`../fixtures/tls/${name}.key`,import.meta.url),'utf8');
  const requests:CapturedRequest[]=[],errors:unknown[]=[],first=gate<CapturedRequest>();
  const server=createServer({cert,key},async(req,res)=>{
    try{
      const chunks:Buffer[]=[];let bytes=0;
      for await(const chunk of req){bytes+=chunk.length;if(bytes>4194304)throw new Error('fixture request too large');chunks.push(Buffer.from(chunk));}
      const captured={body:Buffer.concat(chunks).toString('utf8'),headers:req.headers,method:req.method,path:req.url};
      requests.push(captured);first.resolve(captured);await handler(captured,res);
    }catch(error){errors.push(error);res.destroy();}
  });
  await new Promise<void>((done,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',done);});
  return {endpoint:`https://127.0.0.1:${(server.address() as AddressInfo).port}/turn`,ca:cert,requests,firstRequest:first.promise,
    async close(){const closed=new Promise<void>((done,reject)=>server.close(error=>error?reject(error):done()));server.closeAllConnections();await closed;if(errors.length)throw errors[0];}};
}
