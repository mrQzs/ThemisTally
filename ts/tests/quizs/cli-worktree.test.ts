import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {nativeDirectory} from './helpers/native-directory.ts';

// CLI wiring for the live worktree domain: the worker turn must run through the production
// native runner and file backend, and every native component is fail-closed (E-18): an
// unavailable component is a usage error, never a plain-spawn fallback.
const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const runnerExe=join(nativeDirectory,'worktree-runner.exe');
const fsExe=join(nativeDirectory,'worktree-fs.exe');
const skip=process.platform!=='win32'||!existsSync(runnerExe)||!existsSync(fsExe);
const jobLimitsFile=(dir:string)=>{
  const file=join(dir,'job-limits.json');
  writeFileSync(file,JSON.stringify({activeProcessLimit:16,memoryLimitBytes:512*1024*1024,basis:'q3-cli-worktree-test'}));
  return file;
};

const setup=()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-cli-worktree-'));
  mkdirSync(join(dir,'stage'));mkdirSync(join(dir,'base'));
  writeFileSync(join(dir,'system.txt'),'role');
  writeFileSync(join(dir,'prompt.txt'),'task');
  writeFileSync(join(dir,'profile.json'),JSON.stringify({python:'C:\\Python\\python.exe',git:'C:\\Program Files\\Git\\cmd\\git.exe',gitConfig:{}}));
  writeFileSync(join(dir,'limits.json'),JSON.stringify({raw_bytes:262144,summary_bytes:4096,envelope_bytes:8192}));
  writeFileSync(join(dir,'fake.json'),JSON.stringify({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[{id:'w',name:'write',arguments:JSON.stringify({path:'out.txt',content:'cli-wired'})},
      {id:'r',name:'read',arguments:JSON.stringify({path:'out.txt'})}]},
    {model:'fake-v1',text:'done'}]}));
  return dir;
};
const base=(dir:string)=>['worker','turn','--provider','fake','--model','fake-v1','--thinking','high','--tools','read,write',
  '--system-append',join(dir,'system.txt'),'--prompt',`@${join(dir,'prompt.txt')}`,'--session-dir',join(dir,'sessions'),
  '--session-id','demo','--cwd',join(dir,'stage'),'--readonly-root',join(dir,'base'),
  '--deadline',String(Date.now()+30000),'--fake-script',join(dir,'fake.json'),'--provider-state-dir',join(dir,'provider-state'),'--test-mode',
  '--tool-preview-bytes','16384',
  '--worktree','--worktree-runner',runnerExe,'--worktree-fs',fsExe,
  '--command-profile',join(dir,'profile.json'),'--output-limits',join(dir,'limits.json'),'--job-limits',jobLimitsFile(dir),'--max-format-recoveries','2'];
const cli=(argv:string[],env:Record<string,string>)=>
  spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:60000,env:{...env,NODE_ENV:'test'}});
const withEnv=(extra:Record<string,string>={})=>{
  const env:Record<string,string>={};
  for(const [key,value] of Object.entries(process.env))if(value!==undefined)env[key]=value;
  return {...env,...extra};
};
const events=(stdout:string)=>stdout.trimEnd().split('\n').filter(Boolean).map(line=>JSON.parse(line)) as {type:string;preview?:string;error_class?:string}[];

test.skipIf(skip)('the CLI worker turn runs write/read through the native worktree domain', ()=>{
  const dir=setup();
  try{
    const result=cli(base(dir),withEnv());
    assert.equal(result.status,0,result.stderr+result.stdout);
    const toolResults=events(result.stdout).filter(event=>event.type==='tool_result');
    assert.equal(toolResults.length,2);
    const write=JSON.parse(toolResults[0]!.preview!) as Record<string,unknown>;
    assert.deepEqual([write['schema_version'],write['created']],['quizs.worktree-write.v1',true]);
    const read=JSON.parse(toolResults[1]!.preview!) as Record<string,unknown>;
    assert.deepEqual([read['schema_version'],read['content']],['quizs.worktree-read.v1','cli-wired']);
    assert.match(String(read['version']),/^\d+:\d+:\d+:\d+:\d+:\d+$/u);
    assert.equal(readFileSync(join(dir,'stage','out.txt'),'utf8'),'cli-wired');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(process.platform!=='win32')('a missing native runner fails closed as a usage error, with no fallback execution', ()=>{
  const dir=setup();
  try{
    const argv=base(dir);argv[argv.indexOf('--worktree-runner')+1]=join(dir,'missing-runner.exe');
    const result=cli(argv,withEnv());
    assert.equal(result.status,2);
    const fatal=events(result.stdout).at(-1)!;
    assert.deepEqual([fatal.type,fatal.error_class],['result','USAGE']);
    assert.match(result.stderr,/Native worktree runner is unavailable/u);
    assert.equal(existsSync(join(dir,'stage','out.txt')),false,'no tool may execute without the native domain');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('the Job limits are an explicit validated file: missing, malformed or zero values fail closed', ()=>{
  const dir=setup();
  try{
    const missing=base(dir).filter((_,index,all)=>index!==all.indexOf('--job-limits'));
    assert.equal(cli(missing,withEnv()).status,2);
    const malformed=[...base(dir)];malformed[malformed.indexOf('--job-limits')+1]=join(dir,'profile.json');
    const malformedResult=cli(malformed,withEnv());
    assert.equal(malformedResult.status,2);
    assert.equal(events(malformedResult.stdout).at(-1)!.error_class,'USAGE');
    const zero=join(dir,'zero-limits.json');
    writeFileSync(zero,JSON.stringify({activeProcessLimit:0,memoryLimitBytes:512*1024*1024,basis:'q3-cli-worktree-test'}));
    const zeroArgs=[...base(dir)];zeroArgs[zeroArgs.indexOf('--job-limits')+1]=zero;
    assert.equal(cli(zeroArgs,withEnv()).status,2);
    assert.equal(existsSync(join(dir,'stage','out.txt')),false);
    // The format-recovery bound is explicit too: missing or out of range fails closed.
    const noBound=base(dir).filter((_,index,all)=>index!==all.indexOf('--max-format-recoveries'));
    assert.equal(cli(noBound,withEnv()).status,2);
    const tooLarge=[...base(dir)];tooLarge[tooLarge.indexOf('--max-format-recoveries')+1]='17';
    assert.equal(cli(tooLarge,withEnv()).status,2);
    const negative=[...base(dir)];negative[negative.indexOf('--max-format-recoveries')+1]='-1';
    assert.equal(cli(negative,withEnv()).status,2);
    assert.equal(existsSync(join(dir,'stage','out.txt')),false);
  }finally{rmSync(dir,{recursive:true,force:true});}
}, 30_000);

test.skipIf(skip)('a max-prefixed non-budget option is never folded into the turn budgets', ()=>{
  // Regression: --max-format-recoveries starts with max-, so a prefix-based budget filter would push
  // max_format_recoveries into the init event budgets and the closed schema would reject the turn.
  const dir=setup();
  try{
    const result=cli(base(dir),withEnv());
    assert.equal(result.status,0,result.stderr);
    const stream=events(result.stdout);
    const init=stream.find(event=>event.type==='init')! as unknown as {type:string;budgets:Record<string,unknown>;tool_context:{format_recovery_limit:number}};
    const budgets=init.budgets;
    assert.equal(Object.hasOwn(budgets,'max_format_recoveries'),false);
    assert.deepEqual(Object.keys(budgets).sort(),['final_reserve_ms','heartbeat_ms','max_input_bytes','max_object_bytes','max_requests','max_response_bytes','max_tool_calls','tool_preview_bytes']);
    assert.equal((init.tool_context as {format_recovery_limit:number}).format_recovery_limit,2);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(process.platform!=='win32')('worktree mode refuses snapshots, memory fixtures and worktree options without --worktree', ()=>{
  const dir=setup();
  try{
    const withSnapshot=[...base(dir),'--read-snapshot','does-not-matter'];
    assert.equal(cli(withSnapshot,withEnv()).status,2);
    const orphanOption=base(dir).filter((_,index,all)=>index!==all.indexOf('--worktree'));
    assert.equal(cli(orphanOption,withEnv()).status,2);
    assert.equal(existsSync(join(dir,'stage','out.txt')),false);
  }finally{rmSync(dir,{recursive:true,force:true});}
}, 30_000);
