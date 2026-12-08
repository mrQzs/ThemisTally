import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {canonicalJson} from '@themis/quizs-base/encoding';
import {MAX_REPOSITORY_FILES,captureRepositorySnapshot,loadGitSnapshot} from '@themis/quizs-tools/git-snapshot';
import {SessionStore} from '@themis/quizs-base/store';

const gitExecutable='C:/Program Files/Git/cmd/git.exe';
const entry=fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const CRLF=String.fromCharCode(13,10);
function fixture() {
  const base=mkdtempSync(join(tmpdir(),'quizs-repo-view-')),repository=join(base,'repo'),overlay=join(base,'inputs');
  mkdirSync(repository);mkdirSync(join(overlay,'.agent','mailbox'),{recursive:true});
  const git=(args:string[])=>execFileSync(gitExecutable,['-C',repository,...args],{env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'}});
  git(['init','--initial-branch=main']);git(['config','user.name','View Test']);git(['config','user.email','view@example.invalid']);git(['config','core.autocrlf','false']);
  mkdirSync(join(repository,'src'));
  writeFileSync(join(repository,'README.md'),'tracked readme'+CRLF);
  writeFileSync(join(repository,'src','a.ts'),'export const a=1;'+CRLF);
  writeFileSync(join(repository,'logo.png'),Buffer.from([137,80,78,71,0,1,2,3]));
  writeFileSync(join(repository,'big.txt'),'x'.repeat(5000));
  git(['add','.']);git(['commit','-m','tree']);
  const oid=git(['rev-parse','HEAD']).toString().trim();
  writeFileSync(join(overlay,'.agent','mailbox','letter.md'),'copied input'+CRLF);
  writeFileSync(join(overlay,'README.md'),'copied readme wins'+CRLF);
  writeFileSync(join(overlay,'blob.bin'),Buffer.from([0,255,0]));
  const data=new Map<string,string>();
  const objects={putObject(text:string){const ref=createHash('sha256').update(text).digest('hex');data.set(ref,text);return ref;},getObject(ref:string){if(!data.has(ref))throw Error('missing');return data.get(ref)!;}};
  const options={gitExecutable,repository,oid,overlayDirectory:overlay,maxFiles:16,maxFileBytes:4096,maxTotalBytes:65536,maxManifestBytes:65536,maxTreeListingBytes:65536,timeoutMs:20000};
  return {base,repository,overlay,git,oid,data,objects,options,close(){rmSync(base,{recursive:true,force:true});}};
}

test('a repository view freezes every text blob of the commit and lays the copied inputs over it', async()=>{
  const f=fixture();
  try{
    const out=await captureRepositorySnapshot(f.options,f.objects);
    writeFileSync(join(f.repository,'src','a.ts'),'mutable checkout');
    const loaded=loadGitSnapshot(out.manifest_ref,f.objects);
    assert.equal(loaded.manifest.schema_version,'quizs.git-read-snapshot.v2');
    assert.deepEqual(Object.keys(loaded.files).sort(),['.agent/mailbox/letter.md','README.md','src/a.ts']);
    assert.equal(loaded.files['src/a.ts'],'export const a=1;'+CRLF,'The commit, not the checkout');
    assert.equal(loaded.files['README.md'],'copied readme wins'+CRLF);
    assert.deepEqual(loaded.manifest.entries.map(entry=>[entry.path,entry.origin]),[['.agent/mailbox/letter.md','overlay'],['README.md','overlay'],['src/a.ts','tree']]);
    assert.equal(loaded.manifest.source.overlay_files,2);assert.equal(loaded.manifest.source.commit_oid,f.oid);
    assert.equal(loaded.manifest.entries.find(entry=>entry.path==='src/a.ts')!.git_blob_oid,f.git(['rev-parse',`${f.oid}:src/a.ts`]).toString().trim());
    assert.deepEqual(out.skipped,[{path:'big.txt',reason:'too_large'},{path:'blob.bin',reason:'not_text'},{path:'logo.png',reason:'not_text'}]);
  }finally{f.close();}
});

test('a repository view without inputs is the tree alone, and its budgets fail closed', async()=>{
  const f=fixture();
  try{
    const tree=f.git(['rev-parse',`${f.oid}^{tree}`]).toString().trim();
    const plain=await captureRepositorySnapshot({...f.options,oid:tree,overlayDirectory:null},f.objects);
    assert.deepEqual(plain.manifest.entries.map(entry=>entry.path),['README.md','src/a.ts']);
    assert.equal(plain.manifest.source.commit_oid,null);assert.equal(plain.manifest.source.overlay_files,0);
    for(const changed of [{maxFiles:2},{maxTotalBytes:40},{maxFiles:MAX_REPOSITORY_FILES+1},{oid:'HEAD'},{repository:'relative'},{overlayDirectory:'inputs'}]){
      await assert.rejects(captureRepositorySnapshot({...f.options,...changed},f.objects),{errorClass:'SNAPSHOT_INVALID'});
    }
  }finally{f.close();}
});

test('a v2 manifest must keep its overlay count, entry origins and sorted unique paths', async()=>{
  const f=fixture();
  try{
    const out=await captureRepositorySnapshot(f.options,f.objects);
    const forged=(change:(manifest:Record<string,any>)=>void)=>{const copy=JSON.parse(canonicalJson(out.manifest));change(copy);return f.objects.putObject(canonicalJson(copy));};
    for(const change of [(m:Record<string,any>)=>{m.source.overlay_files=1;},(m:Record<string,any>)=>{m.entries[2].origin='checkout';},
      (m:Record<string,any>)=>{delete m.entries[0].origin;},(m:Record<string,any>)=>{m.entries.reverse();},(m:Record<string,any>)=>{delete m.source.overlay_files;}]){
      assert.throws(()=>loadGitSnapshot(forged(change),f.objects),{errorClass:'SNAPSHOT_INVALID'});
    }
  }finally{f.close();}
});

test('snapshot capture --all-files prints the view, its overlay count and what it left out', ()=>{
  const f=fixture();
  try{
    const sessions=join(f.base,'sessions');mkdirSync(sessions);
    const run=spawnSync(process.execPath,[entry,'snapshot','capture','--session-dir',sessions,'--repository',f.repository,
      '--oid',f.oid,'--all-files','--overlay-dir',f.overlay,'--git-executable',gitExecutable],{encoding:'utf8',windowsHide:true,timeout:60000});
    assert.equal(run.status,0,run.stderr);
    const printed=JSON.parse(run.stdout.trim().split(String.fromCharCode(10)).at(-1)!);
    // The command's own file budget is 4 MiB, so big.txt is in this view; only the two binaries are left out.
    assert.deepEqual([printed.files,printed.overlay_files,printed.skipped.map((item:{reason:string})=>item.reason)],[4,2,['not_text','not_text']]);
    const store=new SessionStore(sessions);
    try{assert.equal(loadGitSnapshot(printed.manifest_ref,store).files['.agent/mailbox/letter.md'],'copied input'+CRLF);}finally{store.close();}
    const refused=spawnSync(process.execPath,[entry,'snapshot','capture','--session-dir',sessions,'--repository',f.repository,
      '--oid',f.oid,'--all-files','--paths-file','paths.json','--git-executable',gitExecutable],{encoding:'utf8',windowsHide:true,timeout:60000});
    assert.equal(refused.status,2,'A view takes no explicit path list');
  }finally{f.close();}
});
