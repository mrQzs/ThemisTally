import {Ajv2020} from 'ajv/dist/2020.js';
import type {ErrorObject,ValidateFunction} from 'ajv/dist/2020.js';
import {canonicalJson} from '@themis/quizs-base/encoding';
import type {BudgetSnapshot} from '@themis/quizs-base/spend-budget';
import {QuizsError} from '@themis/quizs-contracts';
import type {JsonObject} from '@themis/quizs-contracts';
import type {ProviderInput} from '@themis/quizs-contracts/provider';
import type {LivePlan} from './live-plan.ts';

export const FINAL_RESPONSE_POLICY='last_request_without_tools' as const;
export const JSON_FINAL_RESPONSE_POLICY='json_final_only_v1' as const;
export const FENCED_JSON_FINAL_POLICY='fenced_json_final_once_v1' as const;
export type FencedFinalPhase='tools'|'draft'|'repair';
export type FencedFinalDecision=Readonly<{phase:FencedFinalPhase;trigger:'tools'|'request_limit'|'time_reserve'|'repair';remaining_ms:number;reserve_ms:number}>;
export function fencedFinalDecision(requestOrdinal:number,maxRequests:number,repairPending:boolean,remainingMs:number,reserveMs:number):FencedFinalDecision {
  if(!Number.isSafeInteger(remainingMs)||remainingMs<0||!Number.isSafeInteger(reserveMs)||reserveMs<=0)throw new QuizsError('FINAL_RESPONSE_TIME','Invalid final-response clock observation',2);
  const trigger=repairPending?'repair':requestOrdinal>=maxRequests-1?'request_limit':remainingMs<=reserveMs?'time_reserve':'tools';
  return Object.freeze({phase:trigger==='repair'?'repair':trigger==='tools'?'tools':'draft',trigger,remaining_ms:remainingMs,reserve_ms:reserveMs});
}
export type FinalControlMessage=Readonly<{role:'user';content:string}>;
export const FINAL_RESPONSE_MESSAGE=Object.freeze({role:'user' as const,content:
  'This is the final request in the current task budget. Tools are unavailable for this request. Complete the task requested by the most recent user task message before this budget notice. Use earlier conversation as context and only the evidence already obtained. Preserve the output contract that applies to that current task, including its format and allowed status values. Express missing evidence as that contract requires. Do not claim actions that were not performed.'});
export const FENCED_FINAL_MESSAGE:FinalControlMessage=Object.freeze({role:'user',content:
  'Tools are unavailable for this request. Finish the original task using only the evidence already obtained. Return exactly one json code block containing valid JSON, with no text outside the block. Preserve the original task fields, allowed status values, conclusions justified by the evidence, and required citations. Express missing evidence as the original task requires. Do not claim actions that were not performed. The first line must be exactly ```json and the last line must be exactly ```. Put the valid JSON between those two lines. Bare JSON without these literal delimiters is invalid. Do not add a preface or afterword.'});
export const FENCED_REPAIR_MESSAGE:FinalControlMessage=Object.freeze({role:'user',content:
  'The previous answer did not satisfy the required output format. This is the only format correction request, and tools are unavailable. Return the complete answer as exactly one json code block containing valid JSON, with no text outside the block. Preserve the previous conclusions and supporting evidence, the original task fields, and allowed status values. Do not add new factual claims or claim actions that were not performed. The first line must be exactly ```json and the last line must be exactly ```. Put the valid JSON between those two lines. Bare JSON without these literal delimiters is invalid. Do not add a preface or afterword.'});

export function fencedFinalPhase(requestOrdinal:number,maxRequests:number,repairPending:boolean):FencedFinalPhase {
  return repairPending?'repair':requestOrdinal>=maxRequests-1?'draft':'tools';
}
export function fencedFinalControlMessage(phase:'draft'|'repair'):FinalControlMessage {
  return phase==='repair'?FENCED_REPAIR_MESSAGE:FENCED_FINAL_MESSAGE;
}
export function validateFencedJsonFinal(text:string):boolean {
  return fencedJsonBody(text)!==null;
}
function fencedJsonBody(text:string):{value:unknown}|null {
  const whole=text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,''),match=/^```json\r?\n([\s\S]*)\r?\n```$/.exec(whole);
  if(!match)return null;
  try{return {value:JSON.parse(match[1]!)};}catch{return null;}
}

// TT M7: the caller's JSON Schema for the fenced final answer. A parsed answer that misses it may spend the one correction
// request; the message names each failing path (paths and schema names only, never the answer's values).
export const FINAL_SCHEMA_MAX_ERRORS=8;
export const FINAL_SCHEMA_ERROR_CHARS=300;
export const FINAL_SCHEMA_MAX_BYTES=65536;
export type FinalSchemaCheck=(text:string)=>string[];
export function compileFinalSchema(schema:unknown):FinalSchemaCheck {
  if(schema===null||typeof schema!=='object'||Array.isArray(schema)||Buffer.byteLength(canonicalJson(schema))>FINAL_SCHEMA_MAX_BYTES){
    throw new QuizsError('USAGE','Final-answer schema must be a JSON object of at most 64 KiB',2);
  }
  // Not strict and silent: the schema is the caller's aid, and a stricter reading than the caller's own verifier must not
  // keep a turn from starting. A schema that is not valid JSON Schema still fails here, before any request.
  let validate:ValidateFunction;
  try{validate=new Ajv2020({strict:false,logger:false,allErrors:true,coerceTypes:false,useDefaults:false,removeAdditional:false,ownProperties:true}).compile(schema);}
  catch{throw new QuizsError('USAGE','Final-answer schema is not a supported JSON Schema',2);}
  return text=>{
    const body=fencedJsonBody(text);
    if(body===null||validate(body.value))return [];
    return [...new Set((validate.errors??[]).map(describeSchemaError))].slice(0,FINAL_SCHEMA_MAX_ERRORS);
  };
}
function describeSchemaError(error:ErrorObject):string {
  const at=error.instancePath===''?'the answer':error.instancePath,params=error.params as Record<string,unknown>;
  const line=error.keyword==='required'?`${at} is missing required property ${JSON.stringify(params.missingProperty)}`:
    error.keyword==='additionalProperties'?`${at} has property ${JSON.stringify(params.additionalProperty)} that the schema does not allow`:
    error.keyword==='enum'?`${at} must be one of ${JSON.stringify(params.allowedValues)}`:
    error.keyword==='const'?`${at} must be ${JSON.stringify(params.allowedValue)}`:`${at} ${error.message??'does not match the schema'}`;
  return line.length>FINAL_SCHEMA_ERROR_CHARS?line.slice(0,FINAL_SCHEMA_ERROR_CHARS-3)+'...':line;
}
// TT M8: what is wrong with a fenced final that does not parse, for the correction message when the caller gave a final schema.
// Only paths into the answer's own text: the position, a reason, and a short excerpt around it.
export function describeUnparsedFinal(text:string):string[] {
  const lines=text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g,'').split(/\r?\n/);
  const fences=lines.flatMap((line,index)=>line.trimStart().startsWith('```')?[index]:[]);
  const open=lines.findIndex(line=>line.trim()==='```json');
  const problems:string[]=[];
  if(open<0)problems.push('There is no line that is exactly ```json to open the code block.');
  else if(open>0)problems.push('There is text before the ```json line; the answer must begin with that line.');
  if(fences.length>2)problems.push(`The answer has ${fences.length} lines starting with \`\`\`; exactly two are allowed: the opening \`\`\`json and the closing \`\`\`.`);
  const close=open<0?-1:fences.find(index=>index>open)??-1;
  if(close>=0&&close<lines.length-1)problems.push('There is text after the closing ``` line; the answer must end with that line.');
  if(open>=0&&close<0)problems.push('The ```json block is never closed by a line that is exactly ```.');
  if(open>=0&&close>open){
    const body=lines.slice(open+1,close).join('\n');
    let parsed=true;try{JSON.parse(body);}catch{parsed=false;}
    if(!parsed){
      const failure=jsonFailure(body);
      problems.push(failure===null?'The JSON in the block does not parse.':
        `The JSON in the block stops parsing at character ${failure.at}: ${failure.reason}. Around it: ${excerpt(body,failure.at)}`);
    }
  }
  if(problems.length===0)problems.push('The answer is not exactly one ```json code block containing valid JSON.');
  return problems.slice(0,FINAL_SCHEMA_MAX_ERRORS).map(line=>line.length>FINAL_SCHEMA_ERROR_CHARS?line.slice(0,FINAL_SCHEMA_ERROR_CHARS-3)+'...':line);
}
function excerpt(body:string,at:number):string {
  const before=body.slice(Math.max(0,at-40),at),after=body.slice(at,at+40);
  return JSON.stringify((at>40?'...':'')+before+'<<HERE>>'+after+(at+40<body.length?'...':''));
}
const JSON_LITERAL=/true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
// Where a JSON text that JSON.parse refused stops being JSON, with a plain reason; null when this small scanner finds nothing.
function jsonFailure(source:string):{at:number;reason:string}|null {
  let at=0;
  const stop=(reason:string):never=>{throw new JsonStop(at,reason);};
  const space=()=>{while(at<source.length&&' \t\r\n'.includes(source[at]!))at++;};
  const string=()=>{
    at++;
    while(at<source.length){
      const char=source[at]!;
      if(char==='"'){at++;return;}
      if(char==='\\'){at+=2;continue;}
      if(char<' ')stop('a raw control character (for example a line break) inside a string; write it as \\n');
      at++;
    }
    stop('a string that is never closed');
  };
  const value=(depth:number):void=>{
    if(depth>256)stop('nesting deeper than 256 levels');
    space();
    const char=source[at];
    if(char==='{'||char==='['){
      const end=char==='{'?'}':']';at++;space();
      if(source[at]===end){at++;return;}
      for(;;){
        if(end==='}'){
          space();if(source[at]!=='"')stop('expected a property name in double quotes');
          string();space();if(source[at]!==':')stop('expected : after the property name');at++;
        }
        value(depth+1);space();
        if(source[at]===','){at++;continue;}
        if(source[at]===end){at++;return;}
        stop(`expected , or ${end} here`);
      }
    }
    if(char==='"'){string();return;}
    JSON_LITERAL.lastIndex=at;
    const literal=JSON_LITERAL.exec(source);
    if(literal===null)stop(at>=source.length?'the JSON ends too early':'a character that cannot start a JSON value');
    at+=literal![0].length;
  };
  try{
    value(0);space();
    if(at<source.length)stop('more text after the complete top-level value (often a closing brace written too early)');
    return null;
  }catch(error){if(error instanceof JsonStop)return {at:error.at,reason:error.reason};throw error;}
}
class JsonStop {
  readonly at:number;readonly reason:string;
  constructor(at:number,reason:string){this.at=at;this.reason=reason;}
}
export function fencedFormatRepairMessage(problems:readonly string[]):FinalControlMessage {
  return Object.freeze({role:'user',content:'The previous answer did not satisfy the required output format:\n'+
    problems.map(problem=>'- '+problem).join('\n')+'\n'+
    'This is the only format correction request, and tools are unavailable. Return the complete answer as exactly one json code block containing valid JSON, with no text outside the block. Keep the previous conclusions and supporting evidence, the original task fields, and allowed status values; fix only the problems listed above. Do not add new factual claims or claim actions that were not performed. The first line must be exactly ```json and the last line must be exactly ```. Put the valid JSON between those two lines. Do not add a preface or afterword.'});
}
export function fencedSchemaRepairMessage(errors:readonly string[]):FinalControlMessage {
  return Object.freeze({role:'user',content:'The previous answer is valid JSON but does not match the required output schema:\n'+
    errors.map(error=>'- '+error).join('\n')+'\n'+
    'This is the only format correction request, and tools are unavailable. Return the complete answer again as exactly one json code block containing valid JSON that satisfies the schema, with no text outside the block. Keep the previous conclusions, supporting evidence and every field that was already correct; fix only the problems listed above, filling a missing field from the original task instructions and the evidence already obtained. Do not add new factual claims or claim actions that were not performed. The first line must be exactly ```json and the last line must be exactly ```. Put the valid JSON between those two lines. Do not add a preface or afterword.'});
}

export function isFinalResponseRequest(plan:LivePlan|undefined,requestOrdinal:number,maxRequests=plan?.max_requests):boolean {
  return plan?.final_response_policy===FINAL_RESPONSE_POLICY&&requestOrdinal===maxRequests;
}
export function assertFreshFinalResponseTurn(plan:LivePlan,budget:BudgetSnapshot,resume:boolean):void {
  if((plan.final_response_policy===FINAL_RESPONSE_POLICY||plan.final_response_policy===FENCED_JSON_FINAL_POLICY)&&(resume||budget.requests!==0||budget.attempts!==0)){
    throw new QuizsError('USAGE','Final-response policy requires a fresh single-turn worker plan',2);
  }
}
export function assertFinalResponsePayload(native:JsonObject,errorClass='PREPARED_MISMATCH',controlMessage:FinalControlMessage=FINAL_RESPONSE_MESSAGE):void {
  if((native.tools!==undefined&&(!Array.isArray(native.tools)||native.tools.length!==0))||
    !Array.isArray(native.messages)||native.messages.length===0||canonicalJson(native.messages.at(-1))!==canonicalJson(controlMessage)){
    throw new QuizsError(errorClass,'Final response must disable tools and preserve the fixed budget-control message',2);
  }
}
export function jsonFinalTurnLimit(plan:LivePlan,budget:BudgetSnapshot,requested:number):number {
  const limit=Math.min(requested,plan.max_requests-budget.requests,plan.max_attempts-budget.attempts);
  if(limit<=0)throw new QuizsError('BUDGET_EXHAUSTED','The approved plan has no remaining JSON final-response slot',5);
  return limit;
}
export function isJsonFinalResponseRequest(requests:number,limit:number,pendingEarlyFinal:boolean,usableTools:number):boolean {
  return pendingEarlyFinal||requests+1===limit||usableTools===0;
}
export function assertJsonFinalResponsePayload(native:JsonObject,finalResponse:boolean,expectedTools:ProviderInput['tools'],errorClass='PREPARED_MISMATCH'):void {
  if(Object.hasOwn(native,'tool_choice'))throw new QuizsError(errorClass,'JSON phases do not authorize a tool-choice override',2);
  if(finalResponse){
    assertFinalResponsePayload(native,errorClass);
    if(canonicalJson(native.response_format??null)!==canonicalJson({type:'json_object'})){
      throw new QuizsError(errorClass,'Final JSON request must retain its frozen output format',2);
    }
  }else{
    const tools=expectedTools.map(tool=>({type:'function',function:{name:tool.name,description:tool.description,parameters:tool.schema}}));
    if(tools.length===0||Object.hasOwn(native,'response_format')||canonicalJson(native.tools??null)!==canonicalJson(tools)){
      throw new QuizsError(errorClass,'Tool phase must retain its authorized tools without JSON output mode',2);
    }
  }
}
