import type {ToolDefinition} from './index.ts';
import {JSON_SCHEMA_DIALECT} from './schema.ts';
const pathProperty = {type: 'string', minLength: 1, maxLength: 1024};
const definitions: ToolDefinition[] = [
  {name:'read',effect:'read',description:'Read an explicitly supplied in-memory fixture file; no host filesystem access.',
    schema:{$schema:JSON_SCHEMA_DIALECT,type:'object',properties:{path:pathProperty},required:['path'],additionalProperties:false}},
  {name:'write',effect:'write',description:'Write an in-memory fixture file within the simulated work directory.',
    schema:{$schema:JSON_SCHEMA_DIALECT,type:'object',properties:{path:pathProperty,content:{type:'string',maxLength:1048576}},required:['path','content'],additionalProperties:false}},
  {name:'ls',effect:'read',description:'List in-memory fixture paths under the simulated directory.',
    schema:{$schema:JSON_SCHEMA_DIALECT,type:'object',properties:{path:pathProperty},additionalProperties:false}},
];
/** Callers receive independent data; their edits cannot mutate the parameter contract. */
export function simulatedToolDefinitions(): ToolDefinition[] { return structuredClone(definitions); }
export const simulatedToolsSchema = {$schema:JSON_SCHEMA_DIALECT,$id:'https://quizs.local/schemas/tools.v2',
  $defs:Object.fromEntries(simulatedToolDefinitions().map(tool=>[tool.name,tool.schema]))};
