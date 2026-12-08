import {createHash} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,relative,sep} from 'node:path';
import {performance} from 'node:perf_hooks';
import {canonicalJson,parseJson} from '@themis/quizs-base/encoding';
import {QuizsError} from '@themis/quizs-contracts';

export interface SnapshotObjects {putObject(text:string):string;getObject(ref:string):string}
/** v1 is an explicit path selection; v2 is a repository view (every text blob of a tree, inputs laid over it). */
export interface GitReadSnapshot {
  schema_version:'quizs.git-read-snapshot.v1'|'quizs.git-read-snapshot.v2';
  source:{object_format:'sha1'|'sha256';commit_oid:string|null;tree_oid:string;overlay_files?:number};
  entries:{path:string;mode:'100644'|'100755';git_blob_oid:string;byte_length:number;object_ref:string;origin?:'tree'|'overlay'}[];
  total_bytes:number;
}
export interface ReadOnlyToolContext {kind:'git_snapshot';manifest_ref:string}
export interface LoadedGitSnapshot {manifest_ref:string;manifest:GitReadSnapshot;files:Readonly<Record<string,string>>}
export interface CaptureGitSnapshotOptions {
  gitExecutable:string;repository:string;oid:string;paths:string[];
  maxFiles:number;maxFileBytes:number;maxTotalBytes:number;maxManifestBytes:number;maxTreeListingBytes:number;timeoutMs:number;
}
const MAX_OBJECT_BYTES=4*1024*1024;
const MAX_TOTAL_BYTES=64*1024*1024;
// TT M20: the file bound of an explicit path selection (manifest v1), which a directory capture also is. ThemisTally's
// coordinator freezes its turn's copied inputs that way, and a long task's inputs outgrew the former 256: on 2026-11-24 T072,
// after five exec attempts and two gate mutation runs, came to 498 files (7.66 MB), the capture failed and the turn never
// started. The byte budgets (4 MiB a file, 64 MiB in all, 4 MiB of manifest) still bound the size; a repository view (v2) keeps
// its own bound.
export const MAX_SELECTION_FILES=2048;

export async function captureGitSnapshot(options:CaptureGitSnapshotOptions,objects:SnapshotObjects):Promise<{manifest_ref:string;manifest:GitReadSnapshot}> {
  validateOptions(options);
  const cutoff=performance.now()+options.timeoutMs;
  const git=(args:string[],limit:number,input?:Buffer)=>runGit(options,args,limit,cutoff,input);
  const format=(await git(['rev-parse','--show-object-format'],32)).toString('ascii').trim();
  if(format!=='sha1'&&format!=='sha256')fail('Unsupported Git object format');
  const oidPattern=new RegExp(`^[a-f0-9]{${format==='sha1'?40:64}}$`);
  if(!oidPattern.test(options.oid))fail('A complete immutable Git object id is required');
  const type=(await git(['cat-file','-t',options.oid],32)).toString('ascii').trim();
  if(type!=='commit'&&type!=='tree')fail('Snapshot source must be a Git commit or tree');
  const tree=type==='tree'?options.oid:(await git(['rev-parse','--verify',`${options.oid}^{tree}`],80)).toString('ascii').trim();
  if(!oidPattern.test(tree))fail('Invalid Git tree identity');
  const listing=await git(['ls-tree','-rz','--long','--full-tree',tree],options.maxTreeListingBytes);
  const selected=parseListing(listing,new Set(options.paths),oidPattern);
  if(selected.size!==options.paths.length)fail('Selected Git path is absent');
  let total=0;
  for(const entry of selected.values()) {
    if(entry.mode!=='100644'&&entry.mode!=='100755')fail('Only regular Git blob modes are allowed');
    if(entry.size>options.maxFileBytes)fail('Git blob exceeds file budget');
    total+=entry.size;
    if(!Number.isSafeInteger(total)||total>options.maxTotalBytes)fail('Git snapshot exceeds total byte budget');
  }
  const entries:GitReadSnapshot['entries']=[];
  const paths=[...selected.keys()].sort();
  // TT M20b: one cat-file batch, as the repository view reads, instead of one Git process per file (T072's coordinator froze
  // 498 files in about 21 s on Windows, nearly all of it process start-up). The total byte budget above bounds the read.
  const oids=paths.map(path=>selected.get(path)!.oid);
  const wanted=paths.reduce((sum,path)=>sum+selected.get(path)!.size+selected.get(path)!.oid.length+32,0);
  const contents=paths.length?batchContents(await git(['cat-file','--batch'],wanted,Buffer.from(oids.map(oid=>oid+LINE_FEED).join(''),'ascii')),oids):[];
  for(const [index,path] of paths.entries()) {
    const entry=selected.get(path)!;
    const bytes=contents[index]!;
    if(bytes.length!==entry.size||blobOid(bytes,format)!==entry.oid)fail('Git blob identity mismatch');
    const text=decodeText(bytes);
    const object_ref=objects.putObject(text);
    if(object_ref!==sha256(text))fail('Snapshot object store returned an invalid identity');
    entries.push({path,mode:entry.mode as '100644'|'100755',git_blob_oid:entry.oid,byte_length:entry.size,object_ref});
  }
  const manifest:GitReadSnapshot={schema_version:'quizs.git-read-snapshot.v1',source:{object_format:format,commit_oid:type==='commit'?options.oid:null,tree_oid:tree},entries,total_bytes:total};
  const text=canonicalJson(manifest);
  if(Buffer.byteLength(text)>options.maxManifestBytes)fail('Git manifest exceeds byte budget');
  const manifest_ref=objects.putObject(text);
  if(manifest_ref!==sha256(text))fail('Snapshot manifest store identity mismatch');
  loadGitSnapshot(manifest_ref,objects);
  return {manifest_ref,manifest};
}

export interface CaptureDirectoryOptions {
  gitExecutable:string;directory:string;
  maxFiles:number;maxFileBytes:number;maxTotalBytes:number;maxManifestBytes:number;maxTreeListingBytes:number;timeoutMs:number;
}

/**
 * Freezes the files under a directory that is not in Git (a TT turn's copied inputs): writes them verbatim into a temporary
 * bare repository as one tree, then captures that tree like any other Git snapshot. Files that are not round-trip UTF-8
 * text cannot be read by the read-only tools, so they are left out and listed in skipped.
 */
export async function captureDirectorySnapshot(options:CaptureDirectoryOptions,objects:SnapshotObjects):Promise<{manifest_ref:string;manifest:GitReadSnapshot;skipped:string[]}> {
  if(!isAbsolute(options.gitExecutable)||!isAbsolute(options.directory))fail('Absolute Git executable and directory are required');
  const files:string[]=[],skipped:string[]=[];
  for(const entry of readdirSync(options.directory,{recursive:true,withFileTypes:true})) {
    if(entry.isDirectory())continue;
    const path=relative(options.directory,join(entry.parentPath,entry.name)).split(sep).join('/');
    (entry.isFile()&&isRoundTripText(readFileSync(join(entry.parentPath,entry.name)))?files:skipped).push(path);
  }
  files.sort();skipped.sort();
  if(files.length===0||files.length>options.maxFiles)fail('Directory text files must number between one and the file budget');
  const repository=mkdtempSync(join(tmpdir(),'quizs-dir-snapshot-'));
  try {
    // Git for Windows cannot open the null device as a config file: an empty file keeps user settings (autocrlf) out.
    const globalConfig=join(repository,'global.gitconfig');
    writeFileSync(globalConfig,'');
    const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:globalConfig,GIT_INDEX_FILE:join(repository,'snapshot.index')};
    const git=(args:string[])=>execFileSync(options.gitExecutable,['--git-dir',repository,...args],{env,windowsHide:true,timeout:options.timeoutMs}).toString();
    execFileSync(options.gitExecutable,['init','--bare','-q',repository],{env,windowsHide:true,timeout:options.timeoutMs});
    // Batches keep each command line well under the Windows limit.
    for(let start=0;start<files.length;start+=64) {
      const batch=files.slice(start,start+64);
      const oids=git(['hash-object','-w','--no-filters','--',...batch.map(path=>join(options.directory,path))]).trim().split(String.fromCharCode(10)).map(oid=>oid.trim());
      if(oids.length!==batch.length)fail('Git did not hash every directory file');
      git(['update-index','--add',...batch.flatMap((path,index)=>['--cacheinfo',`100644,${oids[index]},${path}`])]);
    }
    const tree=git(['write-tree']).trim();
    const {directory:_directory,...budgets}=options;
    const captured=await captureGitSnapshot({...budgets,repository,oid:tree,paths:files},objects);
    return {...captured,skipped};
  } finally {
    rmSync(repository,{recursive:true,force:true});
  }
}

/**
 * A repository view for ThemisTally's read-only posts (contract, audit): every regular UTF-8 text blob of one Git commit or
 * tree, read in a single cat-file batch, with the turn's copied inputs laid over it at their repository-relative paths (the
 * copies win). Binary, oversized, non-regular and unaddressable entries are left out and named in skipped; the file and byte
 * budgets still fail closed. The manifest is v2 so a reader can tell a whole view from an explicit path selection.
 */
export interface CaptureRepositoryOptions {
  gitExecutable:string;repository:string;oid:string;overlayDirectory:string|null;
  maxFiles:number;maxFileBytes:number;maxTotalBytes:number;maxManifestBytes:number;maxTreeListingBytes:number;timeoutMs:number;
}
export type SnapshotSkipReason='not_regular'|'too_large'|'not_text'|'path_invalid';
export const MAX_REPOSITORY_FILES=8192;
const LINE_FEED=String.fromCharCode(10);
type ViewEntry={bytes:Buffer;mode:'100644'|'100755';origin:'tree'|'overlay';oid:string};

export async function captureRepositorySnapshot(options:CaptureRepositoryOptions,objects:SnapshotObjects):
  Promise<{manifest_ref:string;manifest:GitReadSnapshot;skipped:{path:string;reason:SnapshotSkipReason}[]}> {
  validateRepositoryOptions(options);
  const cutoff=performance.now()+options.timeoutMs;
  const git=(args:string[],limit:number,input?:Buffer)=>runGit(options,args,limit,cutoff,input);
  const format=(await git(['rev-parse','--show-object-format'],32)).toString('ascii').trim();
  if(format!=='sha1'&&format!=='sha256')fail('Unsupported Git object format');
  const oidPattern=new RegExp(`^[a-f0-9]{${format==='sha1'?40:64}}$`);
  if(!oidPattern.test(options.oid))fail('A complete immutable Git object id is required');
  const type=(await git(['cat-file','-t',options.oid],32)).toString('ascii').trim();
  if(type!=='commit'&&type!=='tree')fail('Snapshot source must be a Git commit or tree');
  const tree=type==='tree'?options.oid:(await git(['rev-parse','--verify',`${options.oid}^{tree}`],80)).toString('ascii').trim();
  if(!oidPattern.test(tree))fail('Invalid Git tree identity');
  const skipped:{path:string;reason:SnapshotSkipReason}[]=[],view=new Map<string,ViewEntry>();
  const blobs:{path:string;mode:'100644'|'100755';oid:string;size:number}[]=[];
  for(const row of treeRows(await git(['ls-tree','-rz','--long','--full-tree',tree],options.maxTreeListingBytes),oidPattern)){
    if(row.path===null||!isValidPath(row.path))skipped.push({path:row.path??'',reason:'path_invalid'});
    else if((row.mode!=='100644'&&row.mode!=='100755')||row.size===null)skipped.push({path:row.path,reason:'not_regular'});
    else if(row.size>options.maxFileBytes)skipped.push({path:row.path,reason:'too_large'});
    else blobs.push({path:row.path,mode:row.mode,oid:row.oid,size:row.size});
  }
  // One record is the header line, the content and a line feed; the read is bounded before any byte arrives.
  const wanted=blobs.reduce((sum,blob)=>sum+blob.size+blob.oid.length+32,0);
  if(!Number.isSafeInteger(wanted)||wanted>4*options.maxTotalBytes)fail('Git snapshot exceeds total byte budget');
  if(blobs.length){
    const output=await git(['cat-file','--batch'],wanted,Buffer.from(blobs.map(blob=>blob.oid+LINE_FEED).join(''),'ascii'));
    const contents=batchContents(output,blobs.map(blob=>blob.oid));
    blobs.forEach((blob,index)=>{
      const bytes=contents[index]!;
      if(bytes.length!==blob.size||blobOid(bytes,format)!==blob.oid)fail('Git blob identity mismatch');
      if(isRoundTripText(bytes))view.set(blob.path,{bytes,mode:blob.mode,origin:'tree',oid:blob.oid});
      else skipped.push({path:blob.path,reason:'not_text'});
    });
  }
  if(options.overlayDirectory!==null){
    for(const entry of readdirSync(options.overlayDirectory,{recursive:true,withFileTypes:true})){
      if(entry.isDirectory())continue;
      const path=relative(options.overlayDirectory,join(entry.parentPath,entry.name)).split(sep).join('/');
      if(!isValidPath(path)){skipped.push({path,reason:'path_invalid'});continue;}
      if(!entry.isFile()){skipped.push({path,reason:'not_regular'});continue;}
      const bytes=readFileSync(join(entry.parentPath,entry.name));
      if(bytes.length>options.maxFileBytes){skipped.push({path,reason:'too_large'});continue;}
      if(!isRoundTripText(bytes)){skipped.push({path,reason:'not_text'});continue;}
      view.set(path,{bytes,mode:'100644',origin:'overlay',oid:blobOid(bytes,format)});
    }
  }
  if(view.size===0||view.size>options.maxFiles)fail('Repository view must hold between one file and the file budget');
  let total=0,overlaid=0;
  const entries:GitReadSnapshot['entries']=[];
  for(const path of [...view.keys()].sort()){
    const item=view.get(path)!;total+=item.bytes.length;
    if(!Number.isSafeInteger(total)||total>options.maxTotalBytes)fail('Git snapshot exceeds total byte budget');
    const text=decodeText(item.bytes),object_ref=objects.putObject(text);
    if(object_ref!==sha256(text))fail('Snapshot object store returned an invalid identity');
    entries.push({path,mode:item.mode,git_blob_oid:item.oid,byte_length:item.bytes.length,object_ref,origin:item.origin});
    if(item.origin==='overlay')overlaid++;
  }
  const manifest:GitReadSnapshot={schema_version:'quizs.git-read-snapshot.v2',
    source:{object_format:format,commit_oid:type==='commit'?options.oid:null,tree_oid:tree,overlay_files:overlaid},entries,total_bytes:total};
  const text=canonicalJson(manifest);
  if(Buffer.byteLength(text)>options.maxManifestBytes)fail('Git manifest exceeds byte budget');
  const manifest_ref=objects.putObject(text);
  if(manifest_ref!==sha256(text))fail('Snapshot manifest store identity mismatch');
  loadGitSnapshot(manifest_ref,objects);
  // A tree entry the inputs replaced is in the view after all.
  return {manifest_ref,manifest,skipped:skipped.filter(item=>!view.has(item.path)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)};
}

function validateRepositoryOptions(o:CaptureRepositoryOptions):void {
  if(!o||!isAbsolute(o.gitExecutable)||!isAbsolute(o.repository)||(o.overlayDirectory!==null&&!isAbsolute(o.overlayDirectory))){
    fail('Absolute Git executable, repository and overlay directory are required');
  }
  for(const [key,cap] of [['maxFiles',MAX_REPOSITORY_FILES],['maxFileBytes',MAX_OBJECT_BYTES],['maxTotalBytes',MAX_TOTAL_BYTES],['maxManifestBytes',MAX_OBJECT_BYTES],['maxTreeListingBytes',64*1024*1024],['timeoutMs',300000]] as const) {
    if(!Number.isSafeInteger(o[key])||o[key]<1||o[key]>cap)fail('Invalid capture budget');
  }
  if(typeof o.oid!=='string')fail('A complete immutable Git object id is required');
}
function isValidPath(path:string):boolean {try{validatePath(path);return true;}catch{return false;}}
/** Every ls-tree --long record; a path that is not UTF-8 comes back as null so the caller can skip it by name. */
function treeRows(bytes:Buffer,oidPattern:RegExp):{path:string|null;mode:string;oid:string;size:number|null}[] {
  const rows:{path:string|null;mode:string;oid:string;size:number|null}[]=[];
  let start=0;
  for(let end=bytes.indexOf(0);end!==-1;end=bytes.indexOf(0,start)) {
    const record=bytes.subarray(start,end);start=end+1;
    const tab=record.indexOf(9);
    if(tab<0)fail('Malformed Git tree listing');
    let path:string|null;
    try {path=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(record.subarray(tab+1));}catch {path=null;}
    const [mode,kind,oid,size]=record.subarray(0,tab).toString('ascii').split(' ').filter(part=>part!=='');
    if(!mode||!/^[0-9]{6}$/.test(mode)||!kind||!oid||!oidPattern.test(oid)||!size)fail('Malformed Git tree listing');
    rows.push({path,mode,oid,size:kind==='blob'&&/^[0-9]+$/.test(size)?Number(size):null});
  }
  if(start!==bytes.length)fail('Incomplete Git tree listing');
  return rows;
}
/** Splits cat-file --batch output into the requested blobs, in order; any other record shape fails. */
function batchContents(bytes:Buffer,oids:string[]):Buffer[] {
  const contents:Buffer[]=[];
  let at=0;
  for(const oid of oids){
    const end=bytes.indexOf(10,at);
    if(end<0)fail('Incomplete Git batch output');
    const [got,kind,size]=bytes.subarray(at,end).toString('ascii').split(' ');
    if(got!==oid||kind!=='blob'||!/^[0-9]+$/.test(size??''))fail('Unexpected Git batch record');
    const begin=end+1,stop=begin+Number(size);
    if(bytes.length<stop+1||bytes[stop]!==10)fail('Incomplete Git batch output');
    contents.push(bytes.subarray(begin,stop));at=stop+1;
  }
  if(at!==bytes.length)fail('Unexpected trailing Git batch output');
  return contents;
}

function isRoundTripText(bytes:Buffer):boolean {
  try{decodeText(bytes);return true;}catch{return false;}
}

export function loadGitSnapshot(ref:string,objects:Pick<SnapshotObjects,'getObject'>):LoadedGitSnapshot {
  if(typeof ref!=='string'||!/^[a-f0-9]{64}$/.test(ref))fail('Invalid manifest reference');
  const text=objects.getObject(ref);
  if(typeof text!=='string'||Buffer.byteLength(text)>MAX_OBJECT_BYTES||sha256(text)!==ref)fail('Snapshot manifest identity mismatch');
  const manifest=validateManifest(parseJson(text));
  const files:Record<string,string>=Object.create(null);
  let total=0;
  for(const entry of manifest.entries) {
    const content=objects.getObject(entry.object_ref);
    if(typeof content!=='string')fail('Snapshot blob is absent');
    const bytes=Buffer.from(content,'utf8');
    if(bytes.length!==entry.byte_length||sha256(content)!==entry.object_ref||blobOid(bytes,manifest.source.object_format)!==entry.git_blob_oid)fail('Snapshot blob identity mismatch');
    if(decodeText(bytes)!==content)fail('Snapshot blob UTF8 identity mismatch');
    total+=bytes.length;
    if(total>MAX_TOTAL_BYTES)fail('Snapshot byte limit exceeded');
    files[entry.path]=content;
    Object.freeze(entry);
  }
  if(total!==manifest.total_bytes)fail('Snapshot total byte count mismatch');
  Object.freeze(manifest.source);Object.freeze(manifest.entries);Object.freeze(manifest);
  return Object.freeze({manifest_ref:ref,manifest,files:Object.freeze(files)});
}

function validateOptions(o:CaptureGitSnapshotOptions):void {
  if(!o||!isAbsolute(o.gitExecutable)||!isAbsolute(o.repository))fail('Absolute Git executable and repository are required');
  for(const [key,cap] of [['maxFiles',MAX_SELECTION_FILES],['maxFileBytes',MAX_OBJECT_BYTES],['maxTotalBytes',MAX_TOTAL_BYTES],['maxManifestBytes',MAX_OBJECT_BYTES],['maxTreeListingBytes',64*1024*1024],['timeoutMs',300000]] as const) {
    if(!Number.isSafeInteger(o[key])||o[key]<1||o[key]>cap)fail('Invalid capture budget');
  }
  if(typeof o.oid!=='string'||!Array.isArray(o.paths)||o.paths.length===0||o.paths.length>o.maxFiles)fail('Explicit bounded path selection is required');
  const paths=new Set<string>();
  for(const path of o.paths){validatePath(path);if(paths.has(path))fail('Duplicate snapshot path');paths.add(path);}
}
function validatePath(path:unknown):asserts path is string {
  if(typeof path!=='string'||path.length===0||Buffer.byteLength(path)>1024||/[\\:\u0000-\u001f\u007f]/.test(path)||path.split('/').some(p=>p===''||p==='.'||p==='..')||Buffer.from(path).toString('utf8')!==path)fail('Invalid snapshot path');
}
function parseListing(bytes:Buffer,paths:Set<string>,oidPattern:RegExp):Map<string,{mode:string;oid:string;size:number}> {
  const selected=new Map<string,{mode:string;oid:string;size:number}>();
  let start=0;
  for(let end=bytes.indexOf(0);end!==-1;end=bytes.indexOf(0,start)) {
    const record=bytes.subarray(start,end);start=end+1;
    const tab=record.indexOf(9);
    if(tab<0)fail('Malformed Git tree listing');
    let path:string;
    try {path=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(record.subarray(tab+1));}catch {continue;}
    if(!paths.has(path))continue;
    validatePath(path);
    const match=/^(\d{6}) (blob|commit) ([a-f0-9]+) +([0-9]+|-)\s*$/.exec(record.subarray(0,tab).toString('ascii'));
    if(!match||!oidPattern.test(match[3]!)||match[2]!=='blob'||match[4]==='-')fail('Selected path is not a regular Git blob');
    const size=Number(match[4]);
    if(!Number.isSafeInteger(size)||size<0||selected.has(path))fail('Invalid Git tree entry');
    selected.set(path,{mode:match[1]!,oid:match[3]!,size});
  }
  if(start!==bytes.length)fail('Incomplete Git tree listing');
  return selected;
}
function validateManifest(value:unknown):GitReadSnapshot {
  const m=record(value,['schema_version','source','entries','total_bytes']);
  if(m.schema_version!=='quizs.git-read-snapshot.v1'&&m.schema_version!=='quizs.git-read-snapshot.v2')fail('Unsupported snapshot manifest');
  const view=m.schema_version==='quizs.git-read-snapshot.v2';
  const source=record(m.source,['object_format','commit_oid','tree_oid',...(view?['overlay_files']:[])]);
  if(source.object_format!=='sha1'&&source.object_format!=='sha256')fail('Invalid source object format');
  const oid=new RegExp(`^[a-f0-9]{${source.object_format==='sha1'?40:64}}$`);
  if(typeof source.tree_oid!=='string'||!oid.test(source.tree_oid)||(source.commit_oid!==null&&(typeof source.commit_oid!=='string'||!oid.test(source.commit_oid))))fail('Invalid source Git identity');
  if(!Array.isArray(m.entries)||m.entries.length<1||m.entries.length>(view?MAX_REPOSITORY_FILES:MAX_SELECTION_FILES)||!Number.isSafeInteger(m.total_bytes)||Number(m.total_bytes)<0||Number(m.total_bytes)>MAX_TOTAL_BYTES)fail('Invalid snapshot bounds');
  let previous='',overlaid=0;
  for(const raw of m.entries) {
    const entry=record(raw,['path','mode','git_blob_oid','byte_length','object_ref',...(view?['origin']:[])]);validatePath(entry.path);
    if(view&&entry.origin!=='tree'&&entry.origin!=='overlay')fail('Invalid snapshot entry origin');
    if(entry.origin==='overlay')overlaid++;
    if(entry.path<=previous)fail('Snapshot paths must be unique and sorted');previous=entry.path;
    if(entry.mode!=='100644'&&entry.mode!=='100755')fail('Invalid snapshot mode');
    if(typeof entry.git_blob_oid!=='string'||!oid.test(entry.git_blob_oid)||typeof entry.object_ref!=='string'||!/^[a-f0-9]{64}$/.test(entry.object_ref)||!Number.isSafeInteger(entry.byte_length)||Number(entry.byte_length)<0||Number(entry.byte_length)>MAX_OBJECT_BYTES)fail('Invalid snapshot blob metadata');
  }
  if(view&&source.overlay_files!==overlaid)fail('Snapshot overlay count mismatch');
  return value as GitReadSnapshot;
}
function record(value:unknown,keys:string[]):Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))fail('Invalid snapshot structure');
  return value as Record<string,unknown>;
}
function decodeText(bytes:Buffer):string {
  let text:string;
  try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{fail('Snapshot blob is not UTF8 text');}
  if(text.includes('\0')||!Buffer.from(text,'utf8').equals(bytes))fail('Snapshot blob is not roundtrip UTF8 text');
  return text;
}
function sha256(text:string):string{return createHash('sha256').update(text,'utf8').digest('hex');}
function blobOid(bytes:Buffer,format:'sha1'|'sha256'):string{return createHash(format).update(`blob ${bytes.length}\0`,'ascii').update(bytes).digest('hex');}
function fail(message:string):never {throw new QuizsError('SNAPSHOT_INVALID',message,2);}
function runGit(o:{gitExecutable:string;repository:string},args:string[],limit:number,cutoff:number,input?:Buffer):Promise<Buffer> {
  const remaining=Math.floor(cutoff-performance.now());
  if(remaining<=0)return Promise.reject(new QuizsError('SNAPSHOT_INVALID','Git capture deadline exceeded',2));
  return new Promise((resolve,reject)=>{
    const child=spawn(o.gitExecutable,['--no-replace-objects','-C',o.repository,...args],{windowsHide:true,stdio:[input===undefined?'ignore':'pipe','pipe','pipe'],env:{SystemRoot:process.env.SystemRoot??'C:\\Windows',PATH:'',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_NO_REPLACE_OBJECTS:'1',GIT_OPTIONAL_LOCKS:'0'}});
    const chunks:Buffer[]=[];let size=0;let stderrSize=0;let failure:string|undefined;
    const stop=(message:string)=>{failure??=message;child.kill();};
    const timer=setTimeout(()=>stop('Git capture deadline exceeded'),remaining);
    child.stdout!.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>limit)stop('Git output exceeds byte budget');else chunks.push(chunk);});
    child.stderr!.on('data',(chunk:Buffer)=>{stderrSize+=chunk.length;if(stderrSize>4096)stop('Git diagnostic exceeds byte budget');});
    child.once('error',()=>{clearTimeout(timer);reject(new QuizsError('SNAPSHOT_INVALID','Git executable failed',2));});
    child.once('close',code=>{clearTimeout(timer);if(failure||code!==0)reject(new QuizsError('SNAPSHOT_INVALID',failure??'Git object read failed',2));else resolve(Buffer.concat(chunks,size));});
    if(input!==undefined){child.stdin!.on('error',()=>stop('Git input was refused'));child.stdin!.end(input);}
  });
}
