import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeWorktreeIsolation} from '@themis/quizs-tools/native-command-runner';
import {nativeJobLimitArguments} from '@themis/quizs-tools/native-job-limits';
import {nativeDirectory} from './helpers/native-directory.ts';
import {removeTree} from './helpers/remove-tree.ts';

const runner=join(nativeDirectory,'worktree-runner.exe');
type Event={type:string;state?:string;ended?:string;code?:number|null;stream?:string;data?:string;snapshot_path_base64?:string;
  active_processes?:number;total_processes?:number;pids?:number[]};

test.skipIf(process.platform!=='win32'||!existsSync(runner))('B-03 runner publishes private Job accounting naming the live tree at drain time',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'quizs-job-accounting-')),cwd=join(temp,'root');mkdirSync(cwd);
  const fixture=join(temp,'fixture.cjs');
  writeFileSync(fixture,['const {spawn}=require("node:child_process");',
    'const one=spawn(process.env.SYSTEMROOT+"\\\\System32\\\\cmd.exe",["/d","/c","ping -n 60 127.0.0.1 > nul"],{stdio:"ignore",windowsHide:true});',
    'const two=spawn(process.execPath,["-e","setTimeout(()=>{},60000)"],{stdio:"ignore"});',
    'console.log(JSON.stringify({pid:process.pid,one:one.pid,two:two.pid}));',
    'setTimeout(()=>{},60000);'].join('\n'));
  try{
    const {events,childLine}=await new Promise<{events:Event[];childLine:string}>((resolve,reject)=>{
      const child=spawn(runner,['--application',process.execPath,'--cwd',cwd,'--command-line',
        `"${process.execPath}" "${fixture}"`,'--deadline-ms','6000',...nativeJobLimitArguments({activeProcessLimit:16,memoryLimitBytes:512*1024*1024,basis:'b03-job-accounting'})],
        {cwd,windowsHide:true,stdio:['ignore','pipe','pipe']});
      const lines:Event[]=[];let buffer='',decoded='';
      const take=()=>{for(;;){const end=buffer.indexOf('\n');if(end<0)return;
        const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!line)continue;
        const event=JSON.parse(line) as Event;lines.push(event);
        if(event.type==='output'&&event.stream==='stdout')decoded+=Buffer.from(event.data!,'base64').toString('utf8');
      }};
      child.stdout.on('data',(chunk:Buffer)=>{buffer+=chunk.toString('utf8');take();});
      child.on('error',reject);
      child.on('close',()=>decoded.includes('"pid"')
        ?resolve({events:lines,childLine:decoded.slice(0,decoded.indexOf('\n'))})
        :reject(new Error('fixture pid line never arrived: '+decoded)));
    });
    const tree=JSON.parse(childLine) as {pid:number;one:number;two:number};
    const accounting=events.find(event=>event.type==='job_accounting');
    assert.ok(accounting,'runner must publish a job_accounting event');
    assert.equal(accounting.state,'ok');
    for(const pid of [tree.pid,tree.one,tree.two])assert.ok(accounting.pids?.includes(pid),`accounting pids must contain ${pid}: ${JSON.stringify(accounting)}`);
    assert.ok((accounting.active_processes??0)>=3);
    assert.ok((accounting.total_processes??0)>=(accounting.active_processes??0));
    assert.ok(events.some(event=>event.type==='exit'&&event.ended==='deadline'),'run must end at the deadline');
    const isolation=events.find(event=>event.type==='isolation'&&event.state==='restored');
    assert.ok(isolation?.snapshot_path_base64,'restored isolation must name its snapshot');
    rmSync(Buffer.from(isolation.snapshot_path_base64!,'base64').toString('utf8'),{force:true});
    assert.equal((await nativeWorktreeIsolation(runner,cwd)).state,'restored');
  }finally{
    await nativeWorktreeIsolation(runner,cwd,true);
    removeTree(temp);
  }
},30000);