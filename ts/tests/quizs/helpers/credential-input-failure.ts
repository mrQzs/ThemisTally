import { PassThrough, Writable } from 'node:stream';
import { readHiddenSecret } from '@themis/quizs-auth/input';
const input=Object.assign(new PassThrough(),{isTTY:true,isRaw:false,setRawMode(value:boolean){this.isRaw=value;return this;}});
let writes=0,uncaught=false,resolved=false;
const inputFailure=process.argv[2]==='input';
const output=Object.assign(new Writable({write(_chunk,_encoding,callback){callback(++writes===2&&!inputFailure?new Error('synthetic terminal write failure'):null);}}),{isTTY:true});
process.once('uncaughtException',()=>{uncaught=true;});
const read=readHiddenSecret(input,output);input.write('synthetic-secret\r');
if(inputFailure)process.nextTick(()=>input.destroy(new Error('synthetic terminal input failure')));
try{await read;resolved=true;}catch{/* Expected controlled input rejection. */}
setTimeout(()=>{process.stdout.write(JSON.stringify({resolved,uncaught,raw:input.isRaw}));},20);
