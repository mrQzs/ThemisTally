import { readBoundedFile as readShared, readObject, publishObject, ObjectStoreError } from '@themis/base/objects';
import { join } from 'node:path';
import { QuizsError } from '@themis/quizs-contracts';
import type { SecretGuard } from '@themis/quizs-auth/secrets';
function translated(error:unknown):never {
  if(error instanceof ObjectStoreError)throw new QuizsError(error.code,error.message,error.code==='OBJECT_BUDGET'?5:7);
  throw error;
}

export function readBoundedFile(path:string,maxBytes:number):Buffer {
  try{return readShared(path,maxBytes);}catch(error){return translated(error);}
}
export function readStoredObject(directory:string,ref:string,maxBytes:number,secrets:SecretGuard):string {
  try{return readObject(join(directory,'objects'),ref,maxBytes,text=>secrets.assertSafe(text));}
  catch(error){return translated(error);}
}
export function publishStoredObject(directory:string,text:string,maxBytes:number,secrets:SecretGuard):string {
  try{return publishObject(join(directory,'objects'),text,maxBytes,value=>secrets.assertSafe(value));}
  catch(error){return translated(error);}
}
