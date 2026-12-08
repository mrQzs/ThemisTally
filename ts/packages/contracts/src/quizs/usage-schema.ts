import { closedObject, nullableCountSchema, idSchema } from './schema.ts';
export const moneySchema={anyOf:[{type:'null'},{type:'string',pattern:'^(0|[1-9][0-9]{0,29})$'}]};
export const usageSchema=closedObject({
  observation_id:idSchema,counter_epoch:idSchema,mode:{enum:['delta','cumulative','final']},
  total_input:nullableCountSchema,cache_read:nullableCountSchema,cache_write:nullableCountSchema,output:nullableCountSchema,reasoning:nullableCountSchema,cost_microusd:moneySchema,
},['observation_id','counter_epoch','mode']);
