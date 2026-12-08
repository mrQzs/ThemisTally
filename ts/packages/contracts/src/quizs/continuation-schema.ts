import {closedObject,digestSchema,idSchema,textSchema} from './schema.ts';
export const nativeToolCallSchema=closedObject({id:idSchema,type:{const:'function'},function:closedObject({name:idSchema,arguments:textSchema})});
export const continuationSchema=closedObject({binding_digest:digestSchema,protocol:{enum:['stepfun.chat.v1','deepseek.chat.v1','minimax.chat.v1','glm.chat.v1']},
  message:closedObject({role:{const:'assistant'},content:textSchema,reasoning_content:textSchema,
    tool_calls:{type:'array',minItems:1,maxItems:128,items:nativeToolCallSchema}},['role','content'])});
