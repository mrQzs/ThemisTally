import {parseJson} from '@themis/quizs-base/encoding';
import {QuizsError} from '@themis/quizs-contracts';

export interface NativeJobLimits {
  activeProcessLimit:number;
  memoryLimitBytes:number;
  basis:string;
  diskSoftLimitBytes?:number;
  diskReserveBytes?:number;
}

const positiveInteger=(name:string,value:string|undefined):number=>{
  if(!value || !/^[1-9]\d*$/.test(value))throw new QuizsError('USAGE',name+' must be a positive decimal integer',2);
  const parsed=Number(value);
  if(!Number.isSafeInteger(parsed)||parsed<=0)throw new QuizsError('USAGE',name+' is outside the safe integer range',2);
  return parsed;
};

export function readNativeJobLimits(environment:NodeJS.ProcessEnv=process.env):NativeJobLimits {
  const activeProcessLimit=positiveInteger('QUIZS_JOB_ACTIVE_PROCESS_LIMIT',environment.QUIZS_JOB_ACTIVE_PROCESS_LIMIT);
  const memoryLimitBytes=positiveInteger('QUIZS_JOB_MEMORY_LIMIT_BYTES',environment.QUIZS_JOB_MEMORY_LIMIT_BYTES);
  const basis=environment.QUIZS_JOB_LIMITS_BASIS?.trim();
  if(!basis)throw new QuizsError('USAGE','QUIZS_JOB_LIMITS_BASIS must explain the configured Job limits',2);
  const diskSoftLimitText=environment.QUIZS_JOB_DISK_SOFT_LIMIT_BYTES;
  const diskReserveText=environment.QUIZS_JOB_DISK_RESERVE_BYTES;
  if((diskSoftLimitText===undefined)!==(diskReserveText===undefined))throw new QuizsError('USAGE','QUIZS_JOB_DISK_SOFT_LIMIT_BYTES and QUIZS_JOB_DISK_RESERVE_BYTES must be configured together',2);
  return {activeProcessLimit,memoryLimitBytes,basis,...(diskSoftLimitText!==undefined?{diskSoftLimitBytes:positiveInteger('QUIZS_JOB_DISK_SOFT_LIMIT_BYTES',diskSoftLimitText),diskReserveBytes:positiveInteger('QUIZS_JOB_DISK_RESERVE_BYTES',diskReserveText)}:{})};
}

export function nativeJobLimitArguments(limits:NativeJobLimits):string[] {
  if((limits.diskSoftLimitBytes===undefined)!==(limits.diskReserveBytes===undefined))throw new QuizsError('USAGE','Disk soft limit and reserve must be configured together',2);
  return ['--job-active-process-limit',String(limits.activeProcessLimit),
    '--job-memory-limit-bytes',String(limits.memoryLimitBytes),'--job-limits-basis',limits.basis,
    ...(limits.diskSoftLimitBytes===undefined?[]:['--job-disk-soft-limit-bytes',String(limits.diskSoftLimitBytes),'--job-disk-reserve-bytes',String(limits.diskReserveBytes)])];
}

const positiveIntegerValue=(name:string,value:unknown):number=>{
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<=0)
    throw new QuizsError('USAGE',`${name} must be a positive safe integer`,2);
  return value;
};
// The runner's own basis grammar (native basisText): printable ASCII subset, at most 128 chars.
const BASIS=/^[A-Za-z0-9._:/,=+-]{1,128}$/u;

// Explicit --job-limits FILE input: the production launcher rebuilds the child environment from
// nine fixed variables, so QUIZS_JOB_* can never reach the CLI through the native entry. The file
// is validated once here, at the entry boundary.
export function parseNativeJobLimits(text:string):NativeJobLimits {
  let value:unknown;
  try{value=parseJson(text);}catch{throw new QuizsError('USAGE','--job-limits must be a JSON object',2);}
  if(typeof value!=='object'||value===null||Array.isArray(value))throw new QuizsError('USAGE','--job-limits must be a JSON object',2);
  const record=value as Record<string,unknown>;
  const activeProcessLimit=positiveIntegerValue('activeProcessLimit',record['activeProcessLimit']);
  const memoryLimitBytes=positiveIntegerValue('memoryLimitBytes',record['memoryLimitBytes']);
  const basis=typeof record['basis']==='string'?record['basis'].trim():'';
  if(!basis||!BASIS.test(basis))throw new QuizsError('USAGE','basis must explain the configured Job limits within the native grammar',2);
  const hasSoft=record['diskSoftLimitBytes']!==undefined,hasReserve=record['diskReserveBytes']!==undefined;
  if(hasSoft!==hasReserve)throw new QuizsError('USAGE','diskSoftLimitBytes and diskReserveBytes must be configured together',2);
  return {activeProcessLimit,memoryLimitBytes,basis,
    ...(hasSoft?{diskSoftLimitBytes:positiveIntegerValue('diskSoftLimitBytes',record['diskSoftLimitBytes']),
      diskReserveBytes:positiveIntegerValue('diskReserveBytes',record['diskReserveBytes'])}:{})};
}
