import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {windowsCommandLine} from '@themis/quizs-tools/command-policy';
import {createNativeCommandRunner} from '@themis/quizs-tools/native-command-runner';
import type {ResolvedCommand} from '@themis/quizs-tools/command-policy';
import {nativeDirectory} from './helpers/native-directory.ts';
import {removeTree} from './helpers/remove-tree.ts';

test.skipIf(process.platform!=='win32')('disk soft limit terminates the Job and leaves the work root recoverable',async()=>{
  const root=mkdtempSync(join(tmpdir(),'quizs-disk-limit-'));
  try {
    const marker=join(root,'marker.txt');
    const argv=[process.execPath,'-e',`require('node:fs').writeFileSync(${JSON.stringify(marker)},'started');setTimeout(()=>{},30000)`];
    const command={program:'git',application:process.execPath,argv,commandLine:windowsCommandLine(argv),environment:{}} as ResolvedCommand;
    const runner=createNativeCommandRunner(join(nativeDirectory,'worktree-runner.exe'),{
      activeProcessLimit:32,memoryLimitBytes:512*1024*1024,basis:'q3-line-a-disk-soft-limit',
      diskSoftLimitBytes:1,diskReserveBytes:1_000_000_000_000_000,
    });
    const outcome=await runner.run(command,{cwd:root,deadlineMonotonicMs:performance.now()+5000,signal:new AbortController().signal,onOutput:()=> 'continue'});
    assert.equal(outcome.started,true);
    assert.equal(outcome.ended,'exited');
    assert.equal(outcome.exit_code,6);
    writeFileSync(join(root,'recovery.txt'),'parent can recover after soft limit');
    assert.equal(readFileSync(join(root,'recovery.txt'),'utf8'),'parent can recover after soft limit');
  } finally { removeTree(root); }
});