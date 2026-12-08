import { PassThrough } from 'node:stream';
import { readHiddenSecret } from '@themis/quizs-auth/input';
const input=Object.assign(process.stdin,{isTTY:true,isRaw:false,setRawMode(value:boolean){this.isRaw=value;return this;}});
const output=Object.assign(new PassThrough(),{isTTY:true});output.resume();
const before=input.readableFlowing;
await readHiddenSecret(input,output);
process.stdout.write(JSON.stringify({before,after:input.readableFlowing})+'\n');
