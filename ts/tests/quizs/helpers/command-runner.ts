// Test runner at the native seam: real child processes with no isolation, so it lives only in tests. By default it runs the
// resolved command itself; `select` swaps in a scripted program for behaviors a real pytest or git cannot be made to show.
import {spawn} from 'node:child_process';
import {dirname,join} from 'node:path';
import type {CommandRunner,CommandOutcome} from '@themis/quizs-tools/worktree-tools';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import type {ResolvedCommand} from '@themis/quizs-tools/command-policy';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import {createNativeWorktreeFs} from '@themis/quizs-tools/native-worktree-fs';
import {nativeDirectory} from './native-directory.ts';

const nativeJobLimits={activeProcessLimit:32,memoryLimitBytes:512*1024*1024,basis:'q3-line-a-test-profile'};

export function spawnRunner(select?:(command:ResolvedCommand)=>{file:string;args:string[]},beforeSpawn?:()=>void):CommandRunner&{spawned:number} {
  const runner={spawned:0,run(command:ResolvedCommand,options:Parameters<CommandRunner['run']>[1]):Promise<CommandOutcome> {
    if(options.signal.aborted)return Promise.resolve({started:false,exit_code:null,ended:'cancelled'});
    beforeSpawn?.();
    const {file,args}=select?select(command):{file:command.application,args:command.argv.slice(1)};
    const child=spawn(file,args,{cwd:options.cwd,stdio:['ignore','pipe','pipe'],windowsHide:true,
      env:{SystemRoot:process.env.SystemRoot!,PATH:`${dirname(file)};C:\\Windows\\System32`,...command.environment}});
    runner.spawned++;
    return new Promise(resolve=>{
      let ended:CommandOutcome['ended']='exited';
      const stop=(reason:CommandOutcome['ended'])=>{if(ended==='exited')ended=reason;child.kill();};
      child.stdout.on('data',(chunk:Buffer)=>{if(options.onOutput('stdout',chunk)==='stop')stop('output_limit');});
      child.stderr.on('data',(chunk:Buffer)=>{if(options.onOutput('stderr',chunk)==='stop')stop('output_limit');});
      const timer=setTimeout(()=>stop('deadline'),Math.max(0,options.deadlineMonotonicMs-performance.now()));
      const abort=()=>stop('cancelled');
      options.signal.addEventListener('abort',abort,{once:true});
      const done=(outcome:CommandOutcome)=>{clearTimeout(timer);options.signal.removeEventListener('abort',abort);resolve(outcome);};
      child.on('error',()=>done({started:false,exit_code:null,ended:'exited'}));
      child.on('close',code=>done({started:true,exit_code:code,ended}));
    });
  }};
  return runner;
}

export function nativeSpawnRunner(select?:(command:ResolvedCommand)=>{file:string;args:string[]},beforeSpawn?:()=>void):CommandRunner&{spawned:number} {
  const native=createNativeCommandRunner(join(nativeDirectory,'worktree-runner.exe'),nativeJobLimits);
  const runner={spawned:0,run(command:ResolvedCommand,options:Parameters<CommandRunner['run']>[1]):Promise<CommandOutcome> {
    if(options.signal.aborted)return Promise.resolve({started:false,exit_code:null,ended:'cancelled'});
    beforeSpawn?.();
    const selected=select?.(command);
    const resolved=selected?{...command,application:selected.file,argv:[selected.file,...selected.args],commandLine:windowsCommandLine([selected.file,...selected.args])}:command;
    runner.spawned++;
    return native.run(resolved,options);
  }};
  return runner;
}

export function nativeWorktreeFs(){
  return createNativeWorktreeFs(join(nativeDirectory,'worktree-fs.exe'));
}