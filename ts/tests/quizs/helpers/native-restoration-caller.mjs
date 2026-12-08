import fs from 'node:fs';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';

const [executable,cwd,mode]=process.argv.slice(2);
const runner=createNativeCommandRunner(executable,{activeProcessLimit:16,memoryLimitBytes:268435456,basis:'caller-restoration-boundary-test'});
const unlink=fs.unlinkSync;
let text='',runnerPid=null;
fs.unlinkSync=path=>{
  if(typeof path!=='string'||!path.endsWith('.snapshot'))return unlink(path);
  fs.writeSync(1,JSON.stringify({type:'before_marker_delete',path,marker_present:fs.existsSync(path),runner_pid:runnerPid})+'\n');
  if(mode==='crash')process.exit(73);
  throw Object.assign(new Error('injected marker deletion failure'),{code:'EACCES'});
};
const argv=[process.execPath,...(process.versions.bun?['--no-env-file']:[]),'-e',"require('node:fs').writeFileSync('effect.txt','done');console.log(JSON.stringify({runner:process.ppid}))"];
const outcome=await runner.run({program:'git',application:process.execPath,argv,commandLine:windowsCommandLine(argv),environment:{}},
  {cwd,deadlineMonotonicMs:performance.now()+10000,signal:new AbortController().signal,onOutput(_stream,chunk){
    text+=chunk.toString('utf8');if(text.includes('\n'))runnerPid=JSON.parse(text.trim()).runner;return 'continue';
  }});
fs.writeSync(1,JSON.stringify({type:'outcome',outcome})+'\n');