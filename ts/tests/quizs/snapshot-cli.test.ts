import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {SessionStore} from '@themis/quizs-base/store';
import {loadGitSnapshot} from '@themis/quizs-tools/git-snapshot';
import {classifyReadOnlyBatch,executeReadOnly,readOnlyToolDefinitions} from '@themis/quizs-tools/readonly-tools';

const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const gitExecutable='C:/Program Files/Git/cmd/git.exe';
const LF=String.fromCharCode(10);

test('snapshot capture freezes the listed Git paths into the session store that a read-only turn reads', ()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-snapshot-cli-'));
  try{
    const repository=join(dir,'repo');
    const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'};
    execFileSync(gitExecutable,['init','--initial-branch=main',repository],{env});
    const git=(...args:string[])=>execFileSync(gitExecutable,['-C',repository,...args],{env}).toString().trim();
    git('config','user.name','Snapshot CLI');git('config','user.email','snapshot@example.invalid');git('config','core.autocrlf','false');
    const letter=`type: 开工${LF}正文${LF}`;
    writeFileSync(join(repository,'letter.md'),letter);writeFileSync(join(repository,'other.md'),`不选${LF}`);
    git('add','letter.md','other.md');git('commit','-m','inputs');
    const tree=git('rev-parse','HEAD^{tree}');
    writeFileSync(join(dir,'paths.json'),JSON.stringify(['letter.md']));
    const sessions=join(dir,'sessions');
    mkdirSync(sessions); // like session inspect, the store directory must already exist
    const cli=(...argv:string[])=>spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:15000,env:{...process.env,NODE_ENV:'test'}});
    const base=['snapshot','capture','--session-dir',sessions,'--repository',repository,'--oid',tree,'--git-executable',gitExecutable];
    const done=cli(...base,'--paths-file',join(dir,'paths.json'));
    assert.equal(done.status,0,done.stderr);
    const out=JSON.parse(done.stdout);
    assert.equal(out.files,1);
    assert.equal(out.bytes,Buffer.byteLength(letter));
    const store=new SessionStore(sessions);
    try{
      const loaded=loadGitSnapshot(out.manifest_ref,store);
      assert.deepEqual(Object.keys(loaded.files),['letter.md']);
      assert.equal(loaded.files['letter.md'],letter);
      assert.equal(loaded.manifest.source.tree_oid,tree);
    }finally{store.close();}
    writeFileSync(join(dir,'bad.json'),JSON.stringify({paths:['letter.md']}));
    assert.equal(cli(...base,'--paths-file',join(dir,'bad.json')).status,2);
    assert.equal(cli(...base,'--paths-file',join(dir,'paths.json'),'--model','m').status,2);
    writeFileSync(join(dir,'absent.json'),JSON.stringify(['missing.md']));
    assert.notEqual(cli(...base,'--paths-file',join(dir,'absent.json')).status,0);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('snapshot capture --dir freezes a directory outside Git verbatim and lists the files the read-only tools cannot read', ()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-snapshot-dir-'));
  try{
    const inputs=join(dir,'inputs');
    mkdirSync(join(inputs,'mail','new'),{recursive:true});
    const CR=String.fromCharCode(13);
    const letter=`type: 开工${CR}${LF}正文${CR}${LF}`;
    writeFileSync(join(inputs,'mail','new','a.md'),letter);
    writeFileSync(join(inputs,'state.md'),`state${LF}`);
    writeFileSync(join(inputs,'shot.bin'),Buffer.from([0,255,1,2]));
    const sessions=join(dir,'sessions');
    mkdirSync(sessions);
    const cli=(...argv:string[])=>spawnSync(process.execPath,[entry,...argv],{encoding:'utf8',timeout:30000,env:{...process.env,NODE_ENV:'test'}});
    const done=cli('snapshot','capture','--session-dir',sessions,'--dir',inputs,'--git-executable',gitExecutable);
    assert.equal(done.status,0,done.stderr);
    const out=JSON.parse(done.stdout);
    assert.deepEqual([out.files,out.skipped],[2,['shot.bin']]);
    const store=new SessionStore(sessions);
    try{
      const loaded=loadGitSnapshot(out.manifest_ref,store);
      assert.deepEqual(Object.keys(loaded.files).sort(),['mail/new/a.md','state.md']);
      assert.equal(loaded.files['mail/new/a.md'],letter); // CRLF kept: no autocrlf on the way in
    }finally{store.close();}
    assert.equal(cli('snapshot','capture','--session-dir',sessions,'--dir',inputs,'--git-executable',gitExecutable,'--oid','x').status,2);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

// TT M20: a directory capture and an explicit path selection hold up to MAX_SELECTION_FILES (2048) files; it was 256, and
// ThemisTally's coordinator inputs for T072 came to 498 on 2026-11-24.
const capture=(...argv:string[])=>spawnSync(process.execPath,[entry,'snapshot','capture',...argv],{encoding:'utf8',timeout:240000,env:{...process.env,NODE_ENV:'test'}});
const named=(count:number,prefix:string)=>Array.from({length:count},(_,index)=>`${prefix}-${String(index).padStart(4,'0')}.md`);

test('TT M20: snapshot capture --dir freezes 600 small text files, and the read-only tools load and list them', ()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-snapshot-many-'));
  try{
    const inputs=join(dir,'inputs');
    named(600,'file').forEach((name,index)=>{
      const folder=join(inputs,`attempt-${String(index%20).padStart(2,'0')}`);mkdirSync(folder,{recursive:true});
      writeFileSync(join(folder,name),`line ${index}${LF}`);
    });
    const sessions=join(dir,'sessions');mkdirSync(sessions);
    const done=capture('--session-dir',sessions,'--dir',inputs,'--git-executable',gitExecutable);
    assert.equal(done.status,0,done.stderr);
    const out=JSON.parse(done.stdout);
    assert.deepEqual([out.files,out.skipped],[600,[]]);
    const store=new SessionStore(sessions);
    try{
      const loaded=loadGitSnapshot(out.manifest_ref,store);
      assert.equal(loaded.manifest.schema_version,'quizs.git-read-snapshot.v1');
      assert.equal(Object.keys(loaded.files).length,600);assert.equal(loaded.files['attempt-07/file-0587.md'],`line 587${LF}`);
      const batch=classifyReadOnlyBatch([{id:'find-1',name:'find',arguments:JSON.stringify({path:'.',pattern:'**/file-05*.md'})}],
        readOnlyToolDefinitions(['find']),loaded,new Set());
      assert.ok(batch.kind==='admitted');
      const found=JSON.parse(executeReadOnly(batch.calls[0]!,loaded));
      assert.equal(found.total,100);assert.equal(found.paths.length,100);assert.ok(found.paths.includes('attempt-07/file-0587.md'));
    }finally{store.close();}
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('TT M20: snapshot capture --dir of 2049 text files fails closed with the file-budget error before Git runs', ()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-snapshot-over-'));
  try{
    const inputs=join(dir,'inputs');mkdirSync(inputs);
    for(const name of named(2049,'file'))writeFileSync(join(inputs,name),`${name}${LF}`);
    const sessions=join(dir,'sessions');mkdirSync(sessions);
    const done=capture('--session-dir',sessions,'--dir',inputs,'--git-executable',gitExecutable);
    assert.equal(done.status,2,done.stderr);
    assert.ok(done.stderr.includes('Directory text files must number between one and the file budget'),done.stderr);
    assert.equal(JSON.parse(done.stdout).error_class,'SNAPSHOT_INVALID');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('TT M20: snapshot capture --paths-file takes 2048 paths and refuses 2049 before it reads the tree', ()=>{
  const dir=mkdtempSync(join(tmpdir(),'quizs-snapshot-paths-'));
  try{
    const repository=join(dir,'repo');
    const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'};
    execFileSync(gitExecutable,['init','--initial-branch=main',repository],{env});
    const git=(...args:string[])=>execFileSync(gitExecutable,['-C',repository,...args],{env}).toString().trim();
    git('config','user.name','Snapshot CLI');git('config','user.email','snapshot@example.invalid');
    writeFileSync(join(repository,'letter.md'),`letter${LF}`);git('add','letter.md');git('commit','-m','inputs');
    const tree=git('rev-parse','HEAD^{tree}');
    const sessions=join(dir,'sessions');mkdirSync(sessions);
    const base=['--session-dir',sessions,'--repository',repository,'--oid',tree,'--git-executable',gitExecutable];
    for(const count of [2048,2049])writeFileSync(join(dir,`${count}.json`),JSON.stringify(named(count,'path')));
    // 2048 names pass the selection bound and are then looked up in the tree, where none of them is.
    const taken=capture(...base,'--paths-file',join(dir,'2048.json'));
    assert.equal(taken.status,2,taken.stderr);assert.ok(taken.stderr.includes('Selected Git path is absent'),taken.stderr);
    const refused=capture(...base,'--paths-file',join(dir,'2049.json'));
    assert.equal(refused.status,2,refused.stderr);assert.ok(refused.stderr.includes('Explicit bounded path selection is required'),refused.stderr);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
