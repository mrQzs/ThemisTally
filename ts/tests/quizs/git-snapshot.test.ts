import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

const moduleUrl=new URL(import.meta.resolve('@themis/quizs-tools/git-snapshot'));
test('Git snapshot implementation is available', ()=>assert.ok(existsSync(moduleUrl),'immutable Git capture is missing'));
if(existsSync(moduleUrl)) {
  const {captureDirectorySnapshot,captureGitSnapshot,loadGitSnapshot,MAX_SELECTION_FILES}=await import(moduleUrl.href);
  const gitExecutable='C:/Program Files/Git/cmd/git.exe';
  function fixture(format='sha1') {
    const repository=mkdtempSync(join(tmpdir(),'quizs-git-'));
    const git=(args:string[],input?:Buffer|string)=>execFileSync(gitExecutable,['-C',repository,...args],{input,env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL'}});
    git(['init','--initial-branch=main',`--object-format=${format}`]);
    git(['config','user.name','Snapshot Test']);git(['config','user.email','snapshot@example.invalid']);
    git(['config','core.autocrlf','false']);
    const original='\ufeffone\r\ntwo 中文\r\n';
    writeFileSync(join(repository,'a.txt'),original);git(['add','a.txt']);git(['commit','-m','frozen']);
    const oid=git(['rev-parse','HEAD']).toString().trim();
    const data=new Map<string,string>();
    const objects={putObject(text:string){const ref=createHash('sha256').update(text).digest('hex');data.set(ref,text);return ref;},getObject(ref:string){if(!data.has(ref))throw Error('missing');return data.get(ref)!;}};
    const options={gitExecutable,repository,oid,paths:['a.txt'],maxFiles:16,maxFileBytes:4096,maxTotalBytes:8192,maxManifestBytes:8192,maxTreeListingBytes:16384,timeoutMs:5000};
    return {repository,git,original,data,objects,options,close(){rmSync(repository,{recursive:true,force:true});}};
  }
  test('fixed SHA1 and SHA256 Git objects retain BOM CRLF bytes despite changed checkout', async()=>{
    for(const format of ['sha1','sha256']) {
      const f=fixture(format);
      try {
        const out=await captureGitSnapshot(f.options,f.objects);
        writeFileSync(join(f.repository,'a.txt'),'mutable checkout');
        const loaded=loadGitSnapshot(out.manifest_ref,f.objects);
        assert.equal(loaded.files['a.txt'],f.original);
        assert.equal(loaded.manifest.source.object_format,format);
        assert.equal(loaded.manifest.entries[0].byte_length,20);
        assert.equal(loaded.manifest.entries[0].git_blob_oid,f.git(['rev-parse',`${f.options.oid}:a.txt`]).toString().trim());
        assert.ok(Object.isFrozen(loaded.files));
        const tree=f.git(['rev-parse',`${f.options.oid}^{tree}`]).toString().trim();
        const treeOut=await captureGitSnapshot({...f.options,oid:tree},f.objects);
        assert.equal(treeOut.manifest.source.commit_oid,null);
      } finally {f.close();}
    }
  });
  test('capture refuses mutable revisions, unsafe selections, absent paths and byte budgets', async()=>{
    const f=fixture();
    try {
      for(const change of [{oid:'HEAD'},{oid:f.options.oid.slice(0,12)},{paths:['../a.txt']},{paths:['a.txt','a.txt']},{paths:['missing']},{maxFileBytes:1},{maxTotalBytes:1},{maxTreeListingBytes:1},{maxManifestBytes:1}])
        await assert.rejects(captureGitSnapshot({...f.options,...change},f.objects));
    } finally {f.close();}
  });
  test('capture rejects actual symlink and gitlink entries without following them', async()=>{
    const f=fixture();
    try {
      const link=f.git(['hash-object','-w','--stdin'],'../../outside').toString().trim();
      f.git(['update-index','--add','--cacheinfo',`120000,${link},link`]);
      f.git(['update-index','--add','--cacheinfo',`160000,${f.options.oid},submodule`]);
      const oid=f.git(['write-tree']).toString().trim();
      for(const path of ['link','submodule'])await assert.rejects(captureGitSnapshot({...f.options,oid,paths:[path]},f.objects));
    } finally {f.close();}
  });
  test('capture rejects invalid UTF8 and NUL binary blobs', async()=>{
    const f=fixture();
    try {
      for(const bytes of [Buffer.from([0xff]),Buffer.from('a\0b')]) {
        const blob=f.git(['hash-object','-w','--stdin'],bytes).toString().trim();
        f.git(['update-index','--add','--cacheinfo',`100644,${blob},bad`]);
        const oid=f.git(['write-tree']).toString().trim();
        await assert.rejects(captureGitSnapshot({...f.options,oid,paths:['bad']},f.objects));
      }
    } finally {f.close();}
  });
  test('load checks complete CAS closure and rejects altered digest metadata and duplicate paths', async()=>{
    const f=fixture();
    try {
      const out=await captureGitSnapshot(f.options,f.objects);
      const entry=out.manifest.entries[0];
      f.data.set(entry.object_ref,'tampered');
      assert.throws(()=>loadGitSnapshot(out.manifest_ref,f.objects));
      f.data.set(entry.object_ref,f.original);
      for(const edit of [
        (m:any)=>m.entries.push({...m.entries[0]}),
        (m:any)=>m.entries[0].path='../escape',
        (m:any)=>m.entries[0].git_blob_oid='0'.repeat(40),
        (m:any)=>m.entries[0].byte_length++,
        (m:any)=>m.total_bytes++,
        (m:any)=>m.extra=true,
      ]) {
        const m=structuredClone(out.manifest);edit(m);
        assert.throws(()=>loadGitSnapshot(f.objects.putObject(JSON.stringify(m)),f.objects));
      }
      f.data.delete(entry.object_ref);
      assert.throws(()=>loadGitSnapshot(out.manifest_ref,f.objects));
    } finally {f.close();}
  });
  // TT M20: an explicit selection (manifest v1, also what a directory capture writes) holds up to 2048 files; the byte budgets
  // still bound it.
  test('TT M20: the explicit-selection file budget and the v1 manifest bound take 2048 files and refuse 2049', async()=>{
    const f=fixture();
    try {
      assert.equal(MAX_SELECTION_FILES,2048);
      await assert.rejects(captureGitSnapshot({...f.options,maxFiles:MAX_SELECTION_FILES+1},f.objects),{errorClass:'SNAPSHOT_INVALID',message:'Invalid capture budget'});
      assert.equal((await captureGitSnapshot({...f.options,maxFiles:MAX_SELECTION_FILES},f.objects)).manifest.entries.length,1);
      const NUL=String.fromCharCode(0);
      const manifest=(count:number)=>{
        const entries=Array.from({length:count},(_,index)=>{
          const text=`${index}${String.fromCharCode(10)}`,bytes=Buffer.from(text);
          return {path:`f-${String(index).padStart(4,'0')}.txt`,mode:'100644',git_blob_oid:createHash('sha1').update(`blob ${bytes.length}${NUL}`).update(bytes).digest('hex'),
            byte_length:bytes.length,object_ref:f.objects.putObject(text)};
        });
        return f.objects.putObject(JSON.stringify({schema_version:'quizs.git-read-snapshot.v1',source:{object_format:'sha1',commit_oid:null,tree_oid:'1'.repeat(40)},
          entries,total_bytes:entries.reduce((sum,entry)=>sum+entry.byte_length,0)}));
      };
      assert.equal(Object.keys(loadGitSnapshot(manifest(2048),f.objects).files).length,2048);
      assert.throws(()=>loadGitSnapshot(manifest(2049),f.objects),{errorClass:'SNAPSHOT_INVALID',message:'Invalid snapshot bounds'});
    } finally {f.close();}
  });
  test('TT M20: a directory of 600 files over the total byte budget still fails closed before any blob is read', async()=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-dir-total-'));
    try {
      for(let index=0;index<600;index++)writeFileSync(join(directory,`f-${String(index).padStart(4,'0')}.txt`),'x'.repeat(100));
      const data=new Map<string,string>();
      const objects={putObject(text:string){const ref=createHash('sha256').update(text).digest('hex');data.set(ref,text);return ref;},getObject(ref:string){return data.get(ref)!;}};
      const budgets={gitExecutable,directory,maxFiles:MAX_SELECTION_FILES,maxFileBytes:4096,maxManifestBytes:4*1024*1024,maxTreeListingBytes:4*1024*1024,timeoutMs:120000};
      await assert.rejects(captureDirectorySnapshot({...budgets,maxTotalBytes:60000-1},objects),{errorClass:'SNAPSHOT_INVALID',message:'Git snapshot exceeds total byte budget'});
      assert.equal(data.size,0);
    } finally {rmSync(directory,{recursive:true,force:true});}
  });
  // TT M20b: a v1 capture reads every selected blob in one cat-file batch. One Git process per file took about 21 s for T072's
  // 498 files on this Windows machine, so 600 files cannot fit the 5 s budget below that way; one batch takes well under a second.
  test('TT M20b: a 600-file directory capture reads its blobs in one batch, inside a budget the per-file reads overran', async()=>{
    const directory=mkdtempSync(join(tmpdir(),'quizs-dir-batch-'));
    const LF=String.fromCharCode(10);
    try {
      for(let index=0;index<600;index++)writeFileSync(join(directory,`f-${String(index).padStart(4,'0')}.txt`),index%3===0?`same${LF}`:`file ${index}${LF}`);
      const data=new Map<string,string>();
      const objects={putObject(text:string){const ref=createHash('sha256').update(text).digest('hex');data.set(ref,text);return ref;},getObject(ref:string){return data.get(ref)!;}};
      const budgets={gitExecutable,directory,maxFiles:MAX_SELECTION_FILES,maxFileBytes:4096,maxTotalBytes:1024*1024,maxManifestBytes:4*1024*1024,maxTreeListingBytes:4*1024*1024,timeoutMs:5000};
      const out=await captureDirectorySnapshot(budgets,objects);
      assert.equal(out.manifest.entries.length,600);
      assert.deepEqual(out.skipped,[]);
      const loaded=loadGitSnapshot(out.manifest_ref,objects);
      // the same blob twice in one batch comes back for both paths
      assert.equal(loaded.files['f-0000.txt'],`same${LF}`);
      assert.equal(loaded.files['f-0597.txt'],`same${LF}`);
      assert.equal(loaded.files['f-0599.txt'],`file 599${LF}`);
      assert.equal(out.manifest.entries[0].git_blob_oid,out.manifest.entries[3].git_blob_oid);
    } finally {rmSync(directory,{recursive:true,force:true});}
  });
}
