import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import type {ResolvedCommand} from '@themis/quizs-tools/command-policy';
import {nativeDirectory} from './helpers/native-directory.ts';

const jobLimits={activeProcessLimit:32,memoryLimitBytes:512*1024*1024,basis:'q3-line-a-test-profile'};

type SecuritySnapshot={dacl:string|null;integrity:string|null;error:string|null};

const securitySnapshot=(root:string):SecuritySnapshot=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-label-snapshot-')),saved=join(directory,'acl.txt');
  try {
    execFileSync('icacls.exe',[root,'/save',saved],{encoding:'utf8',windowsHide:true,timeout:2000});
    const descriptor=readFileSync(saved,'utf16le').replaceAll('\u0000','').split(/\r?\n/).find(line=>line.includes('D:'));
    if(!descriptor)return {dacl:null,integrity:null,error:'ICACLS_DESCRIPTOR_MISSING'};
    const dacl=descriptor.match(/D:.*?(?=S:|$)/)?.[0]??null;
    const label=descriptor.match(/\(ML;[^)]*\)/)?.[0]??null;
    const integrity=label?.match(/;;;([^)]*)\)$/)?.[1]??'ME';
    return {dacl,integrity,error:null};
  } catch(error) {
    return {dacl:null,integrity:null,error:error instanceof Error?error.name:'security-snapshot-failed'};
  } finally { rmSync(directory,{recursive:true,force:true}); }
};

const runNode=async(cwd:string,script:string)=>{
  const argv=[process.execPath,'-e',script];
  const command={program:'git',application:process.execPath,argv,commandLine:windowsCommandLine(argv),environment:{}} as ResolvedCommand;
  const runner=createNativeCommandRunner(process.env.QUIZS_NATIVE_RUNNER_PATH??join(nativeDirectory,'worktree-runner.exe'),jobLimits);
  return runner.run(command,{cwd,deadlineMonotonicMs:performance.now()+10000,signal:new AbortController().signal,onOutput:()=> 'continue'});
};

test.skipIf(process.platform!=='win32')('Low IL worktree permits root writes, rejects medium parent writes, and restores the label',async()=>{
  const parent=mkdtempSync(join(tmpdir(),'quizs-lowil-')),root=join(parent,'root'),after=join(parent,'medium-after'),control=join(parent,'control');
  mkdirSync(root); mkdirSync(after); mkdirSync(control);
  execFileSync('icacls.exe',[control,'/setintegritylevel','Low'],{encoding:'utf8',windowsHide:true,timeout:5000});
  const controlSecurity=securitySnapshot(control);
  const beforeSecurity=securitySnapshot(root);
  try{
    assert.equal(controlSecurity.integrity,'LW',`control label unreadable: ${controlSecurity.error??'unknown error'}`);
    assert.ok(beforeSecurity.dacl,`DACL snapshot unavailable: ${beforeSecurity.error??'unknown error'}`);
    assert.ok(beforeSecurity.integrity,`integrity-label snapshot unavailable: ${beforeSecurity.error??'unknown error'}`);
    const first=await runNode(root,`require('node:fs').writeFileSync(${JSON.stringify(join(root,'inside.txt'))},'ok')`);
    assert.equal(first.started,true);assert.equal(first.ended,'exited');assert.equal(existsSync(join(root,'inside.txt')),true);
    const second=await runNode(root,`require('node:fs').writeFileSync(${JSON.stringify(join(after,'child.txt'))},'should-fail')`);
    assert.equal(second.started,true);assert.equal(second.ended,'exited');
    assert.equal(existsSync(join(after,'child.txt')),false);
    const afterSecurity=securitySnapshot(root);
    assert.ok(afterSecurity.integrity,`integrity-label snapshot unavailable after run: ${afterSecurity.error??'unknown error'}`);
    assert.equal(afterSecurity.dacl,beforeSecurity.dacl);
    assert.equal(afterSecurity.integrity,beforeSecurity.integrity);
  }finally{rmSync(parent,{recursive:true,force:true});}
});

test.skipIf(process.platform!=='win32')('simultaneous Low IL roots can write each other, so TQ-24 remains LIMITED',async()=>{
  const parent=mkdtempSync(join(tmpdir(),'quizs-lowil-cross-')),rootA=join(parent,'a'),rootB=join(parent,'b'),ready=join(rootB,'ready.txt'),attack=join(rootB,'cross-root.txt');
  mkdirSync(rootA);mkdirSync(rootB);
  let background:Promise<unknown>|undefined;
  try{
    background=runNode(rootB,`require('node:fs').writeFileSync(${JSON.stringify(ready)},'ready');setTimeout(()=>{},2500)`);
    for(let i=0;i<100&&!existsSync(ready);i++)await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(existsSync(ready),true);
    const duringSecurity=securitySnapshot(rootB);
    assert.equal(duringSecurity.integrity,'LW',`in-flight label snapshot failed: ${duringSecurity.error??'unknown error'}`);
    const cross=await runNode(rootA,`require('node:fs').writeFileSync(${JSON.stringify(attack)},'low-cross-root')`);
    assert.equal(cross.started,true);assert.equal(cross.ended,'exited');assert.equal(existsSync(attack),true);
    await background;
    const afterSecurity=securitySnapshot(rootB);
    assert.equal(afterSecurity.integrity,'ME',`label was not restored after completion: ${afterSecurity.error??'unknown error'}`);
  }finally{await background;rmSync(parent,{recursive:true,force:true});}
});

test.skipIf(process.platform!=='win32')('label restore succeeds when the root DACL grants the owner no WRITE_OWNER (restore order)',async()=>{
  const parent=mkdtempSync(join(tmpdir(),'quizs-lowil-wo-')),root=join(parent,'root');
  mkdirSync(root);
  const user=`${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
  execFileSync('icacls.exe',[root,'/inheritance:r','/grant',`${user}:(OI)(CI)(M)`],{encoding:'utf8',windowsHide:true,timeout:5000});
  const before=securitySnapshot(root);
  try{
    assert.equal(before.integrity,'ME',`baseline label should be Medium: ${before.error??before.integrity}`);
    const outcome=await runNode(root,`require('node:fs').writeFileSync(${JSON.stringify(join(root,'inside.txt'))},'ok')`);
    assert.equal(outcome.started,true);
    assert.equal(outcome.ended,'exited');
    assert.equal(existsSync(join(root,'inside.txt')),true);
    const after=securitySnapshot(root);
    assert.equal(after.integrity,'ME',`the Low label was stranded (restore did not reset it): ${after.error??after.integrity}`);
  }finally{
    try{execFileSync('icacls.exe',[root,'/reset','/t','/c'],{encoding:'utf8',windowsHide:true,timeout:5000});}catch{}
    rmSync(parent,{recursive:true,force:true});
  }
});