import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// TT M7: --final-schema is read and checked before the turn starts. A test provider has no fenced final policy, so even a
// well-formed schema is refused there, as a usage error and before any tool runs.
const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const setup=()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-cli-final-schema-'));mkdirSync(join(dir,'work'));
  writeFileSync(join(dir,'system.txt'),'role');writeFileSync(join(dir,'prompt.txt'),'task');
  writeFileSync(join(dir,'fake.json'),JSON.stringify({schema_version:'quizs.fake.v1',responses:[
    {model:'fake-v1',text:'',tool_calls:[{id:'w',name:'write',arguments:JSON.stringify({path:'out.txt',content:'x'})}]},{model:'fake-v1',text:'done'}]}));
  writeFileSync(join(dir,'schema.json'),JSON.stringify({type:'object',required:['status'],properties:{status:{type:'string'}}}));
  writeFileSync(join(dir,'broken.json'),'{not json');
  return dir;
};
const argv=(dir:string,schema:string)=>['worker','turn','--provider','fake','--model','fake-v1','--thinking','high','--tools','read,write',
  '--system-append',join(dir,'system.txt'),'--prompt',`@${join(dir,'prompt.txt')}`,'--session-dir',join(dir,'sessions'),'--session-id','demo',
  '--cwd',join(dir,'work'),'--readonly-root',join(dir,'work'),'--deadline',String(Date.now()+30000),'--fake-script',join(dir,'fake.json'),
  '--provider-state-dir',join(dir,'provider-state'),'--test-mode','--final-schema',join(dir,schema)];
const cli=(args:string[])=>spawnSync(process.execPath,[entry,...args],{encoding:'utf8',timeout:60000,env:{...process.env,NODE_ENV:'test'}});

test('--final-schema is refused without the fenced final policy and when the file is not JSON, before any tool runs', ()=>{
  const dir=setup();
  try{
    for(const [schema,message] of [['schema.json',/fenced JSON final-response policy/u],['broken.json',/Final-answer schema must be a JSON object/u]] as const){
      const result=cli(argv(dir,schema));
      assert.equal(result.status,2,result.stderr+result.stdout);
      const last=JSON.parse(result.stdout.trimEnd().split('\n').at(-1)!);
      assert.deepEqual([last.type,last.error_class],['result','USAGE']);
      assert.match(result.stderr,message);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
