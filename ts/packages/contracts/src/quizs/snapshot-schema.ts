import { QuizsError } from './index.ts';
import type { Snapshot } from './index.ts';
import { closedObject, createSchemaValidator, digestSchema, idSchema, JSON_SCHEMA_DIALECT, textSchema } from './schema.ts';
import { simulatedAuthorizationSchema, readonlyAuthorizationSchema, readOnlyToolContextSchema, worktreeAuthorizationSchema, worktreeToolContextSchema } from './authorization.ts';
import { sourceSchema } from './events-schema.ts';
import {continuationSchema} from './continuation-schema.ts';
// Each variant accepts only the tool names its own permission revision can grant, except that a worktree history also keeps a
// call the turn refused as TOOL_NOT_AUTHORIZED under its denial bound (TT M17), with the name the model sent.
const messages=(name:Record<string,unknown>)=>({type:'array',items:{oneOf:[
  closedObject({role:{const:'user'},content:textSchema}),
  closedObject({role:{const:'assistant'},content:textSchema,tool_calls:{type:'array',minItems:1,maxItems:128,
    items:closedObject({id:idSchema,name,arguments:textSchema})},continuation:continuationSchema},['role','content']),
  closedObject({role:{const:'tool'},content:textSchema,call_id:idSchema}),
]}});
const message=messages({enum:['read','write','ls','grep','find']});
const stableProperties={provider:idSchema,model:idSchema,system:textSchema,
  tools:{type:'array',maxItems:3,items:closedObject({name:{enum:['read','write','ls']},effect:{enum:['read','write']},description:{type:'string',minLength:1,maxLength:1024},schema:{$ref:JSON_SCHEMA_DIALECT}})},
  cwd:{type:'string',minLength:1,maxLength:32767},readonly_root:{type:'string',minLength:1,maxLength:32767},sources:{type:'array',maxItems:256,items:sourceSchema},
  profile_revision:idSchema,provider_binding_digest:digestSchema,authorization:simulatedAuthorizationSchema};
const readonlyStable={...stableProperties,authorization:readonlyAuthorizationSchema,tool_context:readOnlyToolContextSchema,
  tools:{type:'array',maxItems:4,items:closedObject({name:{enum:['read','grep','find','ls']},effect:{const:'read'},description:{type:'string',minLength:1,maxLength:1024},schema:{$ref:JSON_SCHEMA_DIALECT}})}};
const worktreeStable={...stableProperties,authorization:worktreeAuthorizationSchema,tool_context:worktreeToolContextSchema,
  tools:{type:'array',maxItems:7,items:closedObject({name:{enum:['bash','edit','find','grep','ls','read','write']},effect:{enum:['read','write']},description:{type:'string',minLength:1,maxLength:1024},schema:{$ref:JSON_SCHEMA_DIALECT}})}};
export const snapshotSchema={
  $schema:JSON_SCHEMA_DIALECT,$id:'https://quizs.local/schemas/snapshot.v3',
  oneOf:[
    closedObject({stable:closedObject(stableProperties),messages:message,files:{type:'object',propertyNames:{type:'string',minLength:1,maxLength:1024},additionalProperties:textSchema}}),
    closedObject({stable:closedObject(readonlyStable),messages:message,files:{type:'object',maxProperties:0}}),
    closedObject({stable:closedObject(worktreeStable),messages:messages(idSchema),files:{type:'object',maxProperties:0}}),
  ],
};
const validate=createSchemaValidator().compile(snapshotSchema);
export function assertSnapshot(value:unknown):asserts value is Snapshot {
  if(!validate(value))throw new QuizsError('SNAPSHOT_SCHEMA','Snapshot does not match the versioned local contract');
}
