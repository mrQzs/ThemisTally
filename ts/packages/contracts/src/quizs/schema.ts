import { Ajv2020 } from 'ajv/dist/2020.js';
export const JSON_SCHEMA_DIALECT='https://json-schema.org/draft/2020-12/schema';
/** All validators are strict and observational: never coerce, fill defaults or remove fields. */
export function createSchemaValidator():Ajv2020 {
  const ajv=new Ajv2020({strict:true,coerceTypes:false,useDefaults:false,removeAdditional:false,ownProperties:true});
  return registerQuizsFormats(ajv);
}
/** Also used by TT's strict schema consumer; preserves exact UTC millisecond semantics. */
export function registerQuizsFormats(ajv:Ajv2020):Ajv2020 {
  ajv.addFormat('date-time',value=>{
    if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return false;
    const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;
  });
  return ajv;
}
export const countSchema={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
export const nullableCountSchema={type:['integer','null'],minimum:0,maximum:Number.MAX_SAFE_INTEGER};
export const digestSchema={type:'string',pattern:'^[a-f0-9]{64}$'};
export const utcSchema={type:'string',format:'date-time',pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$'};
export const textSchema={type:'string',maxLength:4*1024*1024};
export const idSchema={type:'string',minLength:1,maxLength:128};
export function closedObject(properties:Record<string,unknown>,required=Object.keys(properties)) {
  return {type:'object',properties,required,additionalProperties:false};
}
