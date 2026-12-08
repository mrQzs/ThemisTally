import {QuizsError} from '@themis/quizs-contracts';
import type {JsonObject} from '@themis/quizs-contracts';
import {closedObject,createSchemaValidator} from '@themis/quizs-contracts/schema';
import {freezeJson} from '@themis/quizs-providers/prepared';
import type {SecretGuard} from './secrets.ts';
const validate=createSchemaValidator().compile<{errorClass:string;message:string;exitCode:2|3|4|5|6|7;details:JsonObject}>(closedObject({
  errorClass:{type:'string',minLength:1,maxLength:128},message:{type:'string'},exitCode:{enum:[2,3,4,5,6,7]},details:{type:'object',additionalProperties:true},
}));
/** Error subclasses are runtime input too; never invoke their accessors or publish unchecked properties. */
export function normalizeFailure(error:QuizsError,secrets:SecretGuard):QuizsError {
  let value:Record<string,unknown>;
  try{
    value=Object.fromEntries(['errorClass','message','exitCode','details'].map(key=>{
      const descriptor=Object.getOwnPropertyDescriptor(error,key);
      if(!descriptor||!Object.hasOwn(descriptor,'value'))throw new Error('Non-data error field');
      return [key,descriptor.value];
    }));
  }catch{return new QuizsError('INTERNAL','Invalid runtime failure metadata');}
  try{secrets.assertSafe(value);}catch{return new QuizsError('SECRET_BOUNDARY','Managed secret reached an error boundary',6);}
  try{const copy=freezeJson(value);if(validate(copy))return new QuizsError(copy.errorClass,copy.message,copy.exitCode,copy.details);}
  catch{/* Malformed runtime data cannot escape the terminal path. */}
  return new QuizsError('INTERNAL','Invalid runtime failure metadata');
}
