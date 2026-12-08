import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import type {ResolvedCommand} from '@themis/quizs-tools/command-policy';
import {nativeDirectory} from './helpers/native-directory.ts';
import {removeTree} from './helpers/remove-tree.ts';

const jobLimits={activeProcessLimit:32,memoryLimitBytes:512*1024*1024,basis:'q3-line-a-test-profile'};

test.skipIf(process.platform!=='win32')('a normal root exit drains descendants that retain output handles',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-native-runner-tree-')),marker=join(dir,'child.pid');
  try{
    const childScript="require('node:fs').writeFileSync("+JSON.stringify(marker)+",String(process.pid));setTimeout(()=>{},30000);";
    const rootScript="const fs=require('node:fs');const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e',"+JSON.stringify(childScript)+"],{stdio:'inherit',windowsHide:true,detached:true});child.unref();const until=Date.now()+2000;while(!fs.existsSync("+JSON.stringify(marker)+")&&Date.now()<until){};if(!fs.existsSync("+JSON.stringify(marker)+"))process.exitCode=2;";
    const argv=[process.execPath,'-e',rootScript];
    const command={program:'git',application:process.execPath,argv,commandLine:windowsCommandLine(argv),environment:{}} as ResolvedCommand;
    const runner=createNativeCommandRunner(process.env.QUIZS_NATIVE_RUNNER_PATH??join(nativeDirectory,'worktree-runner.exe'),jobLimits);
    const startedAt=performance.now();
    const outcome=await runner.run(command,{cwd:dir,deadlineMonotonicMs:performance.now()+10000,signal:new AbortController().signal,onOutput:()=> 'continue'});
    assert.equal(outcome.started,true);assert.equal(outcome.ended,'exited');assert.ok(performance.now()-startedAt<5000);
    let pid=0;
    for(let i=0;i<80&&!pid;i++){try{pid=Number(readFileSync(marker,'utf8'));}catch{}if(!pid)await new Promise(resolve=>setTimeout(resolve,25));}
    assert.ok(Number.isSafeInteger(pid)&&pid>0);
    let ended=false;
    for(let i=0;i<80&&!ended;i++){try{process.kill(pid,0);}catch{ended=true;}if(!ended)await new Promise(resolve=>setTimeout(resolve,25));}
    assert.equal(ended,true);
  }finally{removeTree(dir);}
});