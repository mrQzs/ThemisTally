import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import type {ResolvedCommand} from '@themis/quizs-tools/command-policy';
import {nativeDirectory} from './helpers/native-directory.ts';

const jobLimits={activeProcessLimit:32,memoryLimitBytes:512*1024*1024,basis:'q3-line-a-test-profile'};
const runnerExe=join(nativeDirectory,'worktree-runner.exe');
const skip=process.platform!=='win32';

test.skipIf(skip)('a pre-aborted native run does not create the helper or its child',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-native-runner-')),marker=join(dir,'started.txt');
  try{
    const argv=[process.execPath,'-e',`require('node:fs').writeFileSync(${JSON.stringify(marker)},'started')`];
    const command={program:'git',application:process.execPath,argv,commandLine:windowsCommandLine(argv),environment:{}} as ResolvedCommand;
    const controller=new AbortController();controller.abort();
    const runner=createNativeCommandRunner(runnerExe,jobLimits);
    const outcome=await runner.run(command,{cwd:dir,deadlineMonotonicMs:performance.now()+5000,signal:controller.signal,onOutput:()=> 'continue'});
    assert.deepEqual(outcome,{started:false,exit_code:null,ended:'cancelled'});
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(existsSync(marker),false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('the whitelist environment keeps controlled keys, appends a requested PATH once and passes extra keys through',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-native-runner-env-'));
  try{
    const argv=[process.execPath,'-e',"console.log(JSON.stringify({path:process.env.PATH,temp:process.env.TEMP,home:process.env.HOME,localAppData:process.env.LOCALAPPDATA,appData:process.env.APPDATA,systemDrive:process.env.SystemDrive,foo:process.env.FOO}))"];
    const command={program:'git',application:process.execPath,argv,commandLine:windowsCommandLine(argv),
      environment:{PATH:'C:\\extra-tools',TEMP:'C:\\evil-temp',HOME:'C:\\evil-home',LOCALAPPDATA:'C:\\evil-lad',FOO:'bar'}} as ResolvedCommand;
    const runner=createNativeCommandRunner(runnerExe,jobLimits);
    let stdout='';
    const outcome=await runner.run(command,{cwd:dir,deadlineMonotonicMs:performance.now()+10000,signal:new AbortController().signal,
      onOutput:(stream,chunk)=>{if(stream==='stdout')stdout+=chunk.toString('utf8');return 'continue';}});
    assert.equal(outcome.ended,'exited');
    const observed=JSON.parse(stdout.trim().split(/\r?\n/).find(line=>line.startsWith('{'))!) as Record<string,string>;
    const segments=String(observed['path']).split(';').filter(Boolean);
    assert.equal(segments[0],join(process.execPath,'..'));
    assert.equal(segments.filter(segment=>segment==='C:\\extra-tools').length,1);
    assert.equal(segments[1],'C:\\extra-tools');
    assert.match(String(segments[segments.length-1]),/\\System32$/iu);
    assert.match(String(observed['temp']),/Quizs[\\/]controlled-runtime[\\/]worktree[\\/][^\\/]+[\\/]tmp$/ui);
    assert.match(String(observed['home']),/Quizs[\\/]controlled-runtime[\\/]worktree[\\/][^\\/]+[\\/]home$/ui);
    assert.equal(observed['localAppData'],join(String(observed['home']),'AppData','Local'));
    assert.equal(observed['appData'],join(String(observed['home']),'AppData','Roaming'));
    assert.match(observed['systemDrive']??'',/^[A-Za-z]:$/u);
    assert.equal(observed['foo'],'bar');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('the Low IL child can write into its controlled TEMP root',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-native-runner-temp-'));
  try{
    const argv=[process.execPath,'-e',
      "const fs=require('node:fs'),path=require('node:path');const target=path.join(process.env.TEMP,'probe.txt');fs.writeFileSync(target,'x');console.log(JSON.stringify({wrote:fs.readFileSync(target,'utf8'),temp:process.env.TEMP}))"];
    const command={program:'git',application:process.execPath,argv,commandLine:windowsCommandLine(argv),environment:{}} as ResolvedCommand;
    const runner=createNativeCommandRunner(runnerExe,jobLimits);
    let stdout='';
    const outcome=await runner.run(command,{cwd:dir,deadlineMonotonicMs:performance.now()+10000,signal:new AbortController().signal,
      onOutput:(stream,chunk)=>{if(stream==='stdout')stdout+=chunk.toString('utf8');return 'continue';}});
    assert.equal(outcome.ended,'exited');
    const observed=JSON.parse(stdout.trim().split(/\r?\n/).find(line=>line.startsWith('{'))!) as {wrote:string;temp:string};
    assert.equal(observed.wrote,'x');
    assert.match(observed.temp,/Quizs[\\/]controlled-runtime[\\/]worktree/ui);
    assert.ok(!observed.temp.startsWith(dir),'TEMP must stay outside the work root');
  }finally{rmSync(dir,{recursive:true,force:true});}
});