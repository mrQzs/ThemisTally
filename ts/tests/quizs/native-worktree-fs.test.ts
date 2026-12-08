import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,mkdirSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {QuizsError} from '@themis/quizs-contracts';
import {createNativeWorktreeFs} from '@themis/quizs-tools/native-worktree-fs';
import {nativeDirectory} from './helpers/native-directory.ts';

const fsExecutable=join(nativeDirectory,'worktree-fs.exe');
const faultExecutable=join(nativeDirectory,'test','worktree-fs-fault.exe');
const skip=process.platform!=='win32'||!existsSync(fsExecutable);
const skipFault=skip||!existsSync(faultExecutable);
// Created lazily so the module still loads (with every test skipped) on hosts without the binary.
let cachedBackend:ReturnType<typeof createNativeWorktreeFs>|undefined;
const backend={run:(request:Parameters<ReturnType<typeof createNativeWorktreeFs>['run']>[0])=>{
  cachedBackend??=createNativeWorktreeFs(fsExecutable);
  return cachedBackend.run(request,{signal:new AbortController().signal,deadlineMonotonicMs:performance.now()+60000});
}};
const sha256=(text:string|Buffer)=>createHash('sha256').update(text).digest('hex');
const b64=(text:string)=>Buffer.from(text,'utf8').toString('base64');
const VERSION=/^\d+:\d+:\d+:\d+:\d+:\d+$/u;

const root=()=>mkdtempSync(join(tmpdir(),'quizs-worktree-fs-'));
const junction=(link:string,target:string)=>{
  const result=spawnSync('cmd.exe',['/d','/c','mklink','/J',link,target],{encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,`mklink /J failed: ${result.stderr}`);
};
const hardlink=(link:string,target:string)=>{
  const result=spawnSync('cmd.exe',['/d','/c','mklink','/H',link,target],{encoding:'utf8',windowsHide:true});
  assert.equal(result.status,0,`mklink /H failed: ${result.stderr}`);
};
// A rejected operation must have published nothing (B-04): no temp residue next to the target.
const noTempResidue=(directory:string)=>assert.deepEqual(readdirSync(directory).filter(name=>name.startsWith('quizs-tmp-')),[]);
const rejection=async(request:Parameters<typeof backend.run>[0],reason:string,errorClass:string)=>{
  await assert.rejects(backend.run(request),(error:unknown)=>error instanceof QuizsError&&
    error.errorClass===errorClass&&error.details['reason']===reason&&error.details['effect_status']==='failed',
  `expected rejection ${errorClass}/${reason}`);
};

test.skipIf(skip)('write creates, replaces and creates missing parents, publishing atomically',async()=>{
  const dir=root();
  try{
    const created=await backend.run({operation:'write',root:dir,path:'a.txt',stdin:b64('one\r\ntwo\r\n')+'\n'});
    assert.deepEqual([created['ok'],created['created'],created['written_bytes']],[true,true,10]);
    assert.equal(created['sha256'],sha256('one\r\ntwo\r\n'));
    assert.match(String(created['version']),VERSION);
    assert.equal(readFileSync(join(dir,'a.txt'),'utf8'),'one\r\ntwo\r\n');
    const replaced=await backend.run({operation:'write',root:dir,path:'a.txt',stdin:b64('three')+'\n'});
    assert.deepEqual([replaced['created'],replaced['written_bytes']],[false,5]);
    assert.equal(readFileSync(join(dir,'a.txt'),'utf8'),'three');
    const nested=await backend.run({operation:'write',root:dir,path:'sub/dir/b.txt',stdin:b64('deep')+'\n'});
    assert.equal(nested['created'],true);
    assert.equal(readFileSync(join(dir,'sub','dir','b.txt'),'utf8'),'deep');
    noTempResidue(dir);noTempResidue(join(dir,'sub','dir'));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('write rejects escapes, junctions, hard links and directories with zero publication',async()=>{
  const dir=root(),outside=root();
  try{
    mkdirSync(join(dir,'real'));
    writeFileSync(join(dir,'real','target.txt'),'original');
    hardlink(join(dir,'link.txt'),join(dir,'real','target.txt'));
    junction(join(dir,'j'),outside);
    for(const [path,reason,errorClass] of [
      ['../escape.txt','PATH','POLICY'],
      ['C:/absolute.txt','PATH','POLICY'],
      ['back\\slash.txt','PATH','POLICY'],
      ['trail.','PATH','POLICY'],
      ['NUL','PATH','POLICY'],
      ['CON.txt','PATH','POLICY'],
      ['j/inside.txt','REPARSE_POINT','POLICY'],
      ['link.txt','HARD_LINK','POLICY'],
      ['real/target.txt','HARD_LINK','POLICY'],
      ['real','IS_DIRECTORY','TOOL_ERROR'],
    ] as const){
      await rejection({operation:'write',root:dir,path,stdin:b64('attack')+'\n'},reason,errorClass);
    }
    assert.equal(existsSync(join(outside,'inside.txt')),false,'nothing may be published outside the root');
    assert.equal(readFileSync(join(dir,'real','target.txt'),'utf8'),'original');
    noTempResidue(dir);noTempResidue(join(dir,'real'));noTempResidue(outside);
  }finally{rmSync(dir,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});}
});

test.skipIf(skip)('read returns content, digest and the observed version, and a later read observes a new version (Q3-30)',async()=>{
  const dir=root();
  try{
    writeFileSync(join(dir,'a.txt'),'one\r\ntwo\r\n');
    const first=await backend.run({operation:'read',root:dir,path:'a.txt'});
    assert.deepEqual([first['ok'],first['bytes'],first['sha256']],[true,10,sha256('one\r\ntwo\r\n')]);
    assert.equal(Buffer.from(String(first['content_base64']),'base64').toString('utf8'),'one\r\ntwo\r\n');
    assert.match(String(first['version']),VERSION);
    writeFileSync(join(dir,'a.txt'),'one\r\ntwo\r\nthree\r\n');
    const second=await backend.run({operation:'read',root:dir,path:'a.txt'});
    assert.notEqual(second['version'],first['version']);
    assert.equal(second['sha256'],sha256('one\r\ntwo\r\nthree\r\n'));
    assert.equal(Buffer.from(String(second['content_base64']),'base64').toString('utf8'),'one\r\ntwo\r\nthree\r\n');
    writeFileSync(join(dir,'exact3.txt'),'abc');
    const exact=await backend.run({operation:'read',root:dir,path:'exact3.txt'});
    assert.equal(exact['bytes'],3);
    assert.equal(Buffer.from(String(exact['content_base64']),'base64').toString('utf8'),'abc');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('read round-trips every base64 length residue exactly',async()=>{
  const dir=root();
  try{
    for(const content of ['a','ab','abc','abcd','abcde','abcdef','abcdefg']){
      writeFileSync(join(dir,'residue.txt'),content);
      const result=await backend.run({operation:'read',root:dir,path:'residue.txt'});
      assert.equal(Buffer.from(String(result['content_base64']),'base64').toString('utf8'),content);
      assert.equal(result['bytes'],Buffer.byteLength(content));
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('read rejects missing files, directories, junctions, hard links, binary content and 8.3 aliases',async()=>{
  const dir=root(),outside=root();
  try{
    writeFileSync(join(dir,'averyveryverylongfilenamefortest.txt'),'long name');
    writeFileSync(join(dir,'binary.bin'),Buffer.from([1,2,0,3]));
    mkdirSync(join(dir,'real'));
    writeFileSync(join(dir,'real','target.txt'),'original');
    hardlink(join(dir,'link.txt'),join(dir,'real','target.txt'));
    junction(join(dir,'j'),outside);
    writeFileSync(join(outside,'secret.txt'),'outside');
    await rejection({operation:'read',root:dir,path:'missing.txt'},'NOT_FOUND','TOOL_ERROR');
    await rejection({operation:'read',root:dir,path:'real'},'IS_DIRECTORY','TOOL_ERROR');
    await rejection({operation:'read',root:dir,path:'j/secret.txt'},'REPARSE_POINT','POLICY');
    await rejection({operation:'read',root:dir,path:'link.txt'},'HARD_LINK','POLICY');
    await rejection({operation:'read',root:dir,path:'binary.bin'},'BINARY_FILE','TOOL_ERROR');
    await rejection({operation:'read',root:dir,path:'../outside.txt'},'PATH','POLICY');
    const listing=spawnSync('cmd.exe',['/d','/c','dir','/x',dir],{encoding:'utf8',windowsHide:true});
    const shortName=/(\S+)\s+averyveryverylongfilenamefortest\.txt/u.exec(listing.stdout??'')?.[1];
    assert.ok(shortName?.includes('~'),
      `no 8.3 alias was generated for the long name; volume 8dot3 state changed:\n${listing.stdout}`);
    await rejection({operation:'read',root:dir,path:shortName!},'ALIAS','POLICY');
    const caseVariant=await backend.run({operation:'read',root:dir,path:'AVERYVERYVERYLONGFILENAMEFORTEST.TXT'});
    assert.equal(caseVariant['ok'],true);
  }finally{rmSync(dir,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});}
});

test.skipIf(skip)('edit replaces exactly one occurrence bound to the expected digest, preserving surrounding bytes',async()=>{
  const dir=root();
  try{
    writeFileSync(join(dir,'a.txt'),'one\r\ntwo\r\n');
    const before=await backend.run({operation:'read',root:dir,path:'a.txt'});
    const result=await backend.run({operation:'edit',root:dir,path:'a.txt',expectedSha256:String(before['sha256']),
      stdin:b64('two')+'\n'+b64('TWO')+'\n'});
    assert.deepEqual([result['ok'],result['written_bytes']],[true,10]);
    assert.equal(readFileSync(join(dir,'a.txt'),'utf8'),'one\r\nTWO\r\n');
    assert.equal(result['sha256'],sha256('one\r\nTWO\r\n'));
    assert.match(String(result['version']),VERSION);
    noTempResidue(dir);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('edit rejects stale digests, missing and multiple matches with zero publication (B-04)',async()=>{
  const dir=root();
  try{
    writeFileSync(join(dir,'a.txt'),'one\r\ntwo\r\n');
    const untouched=sha256('one\r\ntwo\r\n');
    await rejection({operation:'edit',root:dir,path:'a.txt',expectedSha256:'f'.repeat(64),stdin:b64('one')+'\n'+b64('x')+'\n'},'STALE','TOOL_ERROR');
    await rejection({operation:'edit',root:dir,path:'a.txt',expectedSha256:untouched,stdin:b64('three')+'\n'+b64('x')+'\n'},'OLD_NOT_FOUND','TOOL_ERROR');
    writeFileSync(join(dir,'dup.txt'),'xaxax');
    const dupDigest=sha256('xaxax');
    await rejection({operation:'edit',root:dir,path:'dup.txt',expectedSha256:dupDigest,stdin:b64('a')+'\n'+b64('bb')+'\n'},'OLD_NOT_UNIQUE','TOOL_ERROR');
    await rejection({operation:'edit',root:dir,path:'missing.txt',expectedSha256:untouched,stdin:b64('a')+'\n'+b64('b')+'\n'},'NOT_FOUND','TOOL_ERROR');
    assert.equal(sha256(readFileSync(join(dir,'a.txt'))),untouched);
    assert.equal(readFileSync(join(dir,'dup.txt'),'utf8'),'xaxax');
    noTempResidue(dir);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('edit and read refuse hard-linked and junctioned targets',async()=>{
  const dir=root(),outside=root();
  try{
    writeFileSync(join(dir,'target.txt'),'original');
    hardlink(join(dir,'link.txt'),join(dir,'target.txt'));
    junction(join(dir,'j'),outside);
    writeFileSync(join(outside,'file.txt'),'outside');
    await rejection({operation:'edit',root:dir,path:'link.txt',expectedSha256:sha256('original'),stdin:b64('original')+'\n'+b64('attack')+'\n'},'HARD_LINK','POLICY');
    await rejection({operation:'edit',root:dir,path:'j/file.txt',expectedSha256:sha256('outside'),stdin:b64('outside')+'\n'+b64('attack')+'\n'},'REPARSE_POINT','POLICY');
    assert.equal(readFileSync(join(outside,'file.txt'),'utf8'),'outside');
    assert.equal(readFileSync(join(dir,'target.txt'),'utf8'),'original');
    noTempResidue(dir);noTempResidue(outside);
  }finally{rmSync(dir,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});}
});

test.skipIf(skip)('find lists glob-selected files sorted, stays inside the root and never traverses junctions',async()=>{
  const dir=root(),outside=root();
  try{
    writeFileSync(join(dir,'a.txt'),'a');
    writeFileSync(join(dir,'b.log'),'b');
    mkdirSync(join(dir,'sub'));
    writeFileSync(join(dir,'sub','c.txt'),'c');
    mkdirSync(join(dir,'sub','deep'));
    writeFileSync(join(dir,'sub','deep','d.txt'),'d');
    writeFileSync(join(outside,'secret.txt'),'s');
    junction(join(dir,'j'),outside);
    const all=await backend.run({operation:'find',root:dir,path:'.',pattern:'**'});
    assert.deepEqual(all['paths'],['a.txt','b.log','sub/c.txt','sub/deep/d.txt']);
    assert.deepEqual([all['total'],all['truncated']],[4,false]);
    const top=await backend.run({operation:'find',root:dir,path:'.',pattern:'*.txt'});
    assert.deepEqual(top['paths'],['a.txt']);
    const scoped=await backend.run({operation:'find',root:dir,path:'sub',pattern:'**'});
    assert.deepEqual(scoped['paths'],['c.txt','deep/d.txt']);
    const limited=await backend.run({operation:'find',root:dir,path:'.',pattern:'**',limit:2});
    assert.deepEqual([limited['paths'],limited['total'],limited['truncated']],[['a.txt','b.log'],4,true]);
    await rejection({operation:'find',root:dir,path:'missing',pattern:'**'},'NOT_FOUND','TOOL_ERROR');
    await rejection({operation:'find',root:dir,path:'a.txt',pattern:'**'},'PARENT_NOT_DIRECTORY','TOOL_ERROR');
  }finally{rmSync(dir,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});}
});

test.skipIf(skip)('ls lists one level with types, marking reparse points instead of following them',async()=>{
  const dir=root(),outside=root();
  try{
    writeFileSync(join(dir,'file.txt'),'f');
    mkdirSync(join(dir,'directory'));
    junction(join(dir,'junction'),outside);
    const result=await backend.run({operation:'ls',root:dir,path:'.'});
    assert.deepEqual(result['entries'],[
      {name:'directory',type:'directory'},
      {name:'file.txt',type:'file'},
      {name:'junction',type:'reparse_point'},
    ]);
    assert.deepEqual([result['total'],result['truncated']],[3,false]);
    const limited=await backend.run({operation:'ls',root:dir,path:'.',limit:2});
    assert.deepEqual([(limited['entries'] as unknown[]).length,limited['total'],limited['truncated']],[2,3,true]);
    await rejection({operation:'ls',root:dir,path:'file.txt'},'PARENT_NOT_DIRECTORY','TOOL_ERROR');
    await rejection({operation:'ls',root:dir,path:'missing'},'NOT_FOUND','TOOL_ERROR');
  }finally{rmSync(dir,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});}
});

test.skipIf(skip)('grep matches regex and literal patterns with context, versions and glob filters',async()=>{
  const dir=root();
  try{
    writeFileSync(join(dir,'a.txt'),'hello world\r\nsecond LINE\r\n');
    writeFileSync(join(dir,'b.log'),'hello again\n');
    const regex=await backend.run({operation:'grep',root:dir,path:'.',pattern:'w.rld'});
    const matches=regex['matches'] as {path:string;line:number;text:string;before:unknown[];after:unknown[];version:string}[];
    assert.equal(matches.length,1);
    assert.deepEqual([matches[0]!.path,matches[0]!.line,matches[0]!.text],['a.txt',1,'hello world']);
    assert.match(matches[0]!.version,VERSION);
    assert.equal(regex['scanned'],2);
    const context=await backend.run({operation:'grep',root:dir,path:'.',pattern:'second',context:1});
    const withContext=(context['matches'] as {before:{line:number;text:string}[];after:unknown[];text:string}[])[0]!;
    assert.deepEqual([withContext.text,withContext.before,withContext.after],
      ['second LINE',[{line:1,text:'hello world'}],[]]);
    const literal=await backend.run({operation:'grep',root:dir,path:'.',pattern:'w.rld',literal:true});
    assert.deepEqual(literal['matches'],[]);
    const ignoreCase=await backend.run({operation:'grep',root:dir,path:'.',pattern:'SECOND LINE',ignoreCase:true});
    assert.equal((ignoreCase['matches'] as unknown[]).length,1);
    const glob=await backend.run({operation:'grep',root:dir,path:'.',pattern:'hello',glob:'*.log'});
    const globMatches=glob['matches'] as {path:string}[];
    assert.deepEqual(globMatches.map(match=>match.path),['b.log']);
    const single=await backend.run({operation:'grep',root:dir,path:'a.txt',pattern:'hello'});
    assert.equal((single['matches'] as unknown[]).length,1);
    assert.equal(single['scanned'],1);
    const limited=await backend.run({operation:'grep',root:dir,path:'.',pattern:'hello',limit:1});
    assert.deepEqual([(limited['matches'] as unknown[]).length,limited['truncated']],[1,true]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('grep rejects invalid regex, skips binary and hard-linked files, and refuses them when named directly',async()=>{
  const dir=root(),outside=root();
  try{
    writeFileSync(join(dir,'a.txt'),'text\n');
    writeFileSync(join(dir,'binary.bin'),Buffer.from('has\0nul'.padEnd(8,'\0')));
    writeFileSync(join(outside,'target.txt'),'linked text\n');
    hardlink(join(dir,'link.txt'),join(outside,'target.txt'));
    await rejection({operation:'grep',root:dir,path:'.',pattern:'(unclosed'},'INVALID_REGEX','PROVIDER_FORMAT');
    const bulk=await backend.run({operation:'grep',root:dir,path:'.',pattern:'text'});
    const skipped=bulk['skipped'] as {binary:number;oversize:number;link:number;open:number};
    assert.equal(skipped.binary,1);
    assert.equal(skipped.link,1);
    assert.deepEqual((bulk['matches'] as {path:string}[]).map(match=>match.path),['a.txt']);
    await rejection({operation:'grep',root:dir,path:'link.txt',pattern:'text'},'HARD_LINK','POLICY');
    await rejection({operation:'grep',root:dir,path:'binary.bin',pattern:'nul'},'BINARY_FILE','TOOL_ERROR');
    await rejection({operation:'grep',root:dir,path:'missing.txt',pattern:'x'},'NOT_FOUND','TOOL_ERROR');
  }finally{rmSync(dir,{recursive:true,force:true});rmSync(outside,{recursive:true,force:true});}
});

test.skipIf(skip)('a cancelled long grep returns promptly as a side-effect-free cancellation',async()=>{
  const dir=root();
  try{
    const filler='x'.repeat(99990)+'\n';
    for(let i=0;i<200;i++)writeFileSync(join(dir,`f${String(i).padStart(3,'0')}.txt`),filler.repeat(3)+'match\n'+filler);
    const controller=new AbortController();
    cachedBackend??=createNativeWorktreeFs(fsExecutable);
    const started=performance.now();
    setTimeout(()=>controller.abort(),150);
    await assert.rejects(cachedBackend.run({operation:'grep',root:dir,path:'.',pattern:'match',limit:2000},
      {signal:controller.signal,deadlineMonotonicMs:performance.now()+120000}),
    (error:unknown)=>error instanceof QuizsError&&error.errorClass==='CANCELLED'&&
      error.details['cancel_source']==='signal'&&error.details['effect_status']==='not_started');
    assert.ok(performance.now()-started<5000,'the cancelled grep did not return promptly');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skipFault)('a backend that dies after the rename commit maps to unknown, and the publication stands (B-04 boundary)',async()=>{
  const dir=root();
  const faultBackend=createNativeWorktreeFs(faultExecutable);
  process.env.QUIZS_TEST_FS_FAULT='fail_after_rename';
  try{
    await assert.rejects(faultBackend.run({operation:'write',root:dir,path:'a.txt',stdin:b64('published')+'\n'},
      {signal:new AbortController().signal,deadlineMonotonicMs:performance.now()+30000}),
    (error:unknown)=>error instanceof QuizsError&&error.details['effect_status']==='unknown');
    assert.equal(readFileSync(join(dir,'a.txt'),'utf8'),'published');
  }finally{delete process.env.QUIZS_TEST_FS_FAULT;rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skipFault)('a write cancelled mid-publish stays unknown, returns promptly and publishes nothing before the rename',async()=>{
  const dir=root();
  const faultBackend=createNativeWorktreeFs(faultExecutable);
  const controller=new AbortController();
  process.env.QUIZS_TEST_FS_FAULT='slow_publish';
  try{
    setTimeout(()=>controller.abort(),300);
    const started=performance.now();
    await assert.rejects(faultBackend.run({operation:'write',root:dir,path:'a.txt',stdin:b64('never-published')+'\n'},
      {signal:controller.signal,deadlineMonotonicMs:performance.now()+30000}),
    (error:unknown)=>error instanceof QuizsError&&error.errorClass==='CANCELLED'&&
      error.details['cancel_source']==='signal'&&error.details['effect_status']==='unknown');
    assert.ok(performance.now()-started<2500,'the cancelled write did not return promptly');
    assert.equal(existsSync(join(dir,'a.txt')),false,'killed before the rename commit: nothing may be published');
  }finally{delete process.env.QUIZS_TEST_FS_FAULT;rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('an oversized grep is truncated at the documented native output bound',async()=>{
  const dir=root();
  try{
    const content=('x'.repeat(4600)+' match\n').repeat(800);
    for(const name of ['g0.txt','g1.txt','g2.txt'])writeFileSync(join(dir,name),content);
    const result=await backend.run({operation:'grep',root:dir,path:'.',pattern:'match',limit:2000});
    const matches=result['matches'] as unknown[];
    assert.equal(result['truncated'],true);
    assert.ok(matches.length>0&&matches.length<2000,`expected the byte bound to bind before the limit, got ${matches.length}`);
    assert.ok(JSON.stringify(matches).length<1.2*1024*1024,'matches exceeded the documented 1 MiB bound');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(skip)('find skips entries longer than the tool-argument maximum and counts them',async()=>{
  const dir=root();
  try{
    let deep=dir;
    for(let i=0;i<60;i++){deep=join(deep,'d'.repeat(20));mkdirSync(deep);}
    writeFileSync(join(deep,'leaf.txt'),'x');
    writeFileSync(join(dir,'short.txt'),'y');
    const result=await backend.run({operation:'find',root:dir,path:'.',pattern:'**'});
    const paths=result['paths'] as string[];
    assert.ok(paths.includes('short.txt'));
    assert.ok(!paths.some(path=>path.length>1024),'an over-long path was listed');
    assert.ok((result['long_skipped'] as number)>=1,'the over-long leaf was not counted');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test.skipIf(process.platform!=='win32')('the backend executable must exist and refuse an unusable root',async()=>{
  assert.throws(()=>createNativeWorktreeFs('relative\\worktree-fs.exe'),{message:'Native worktree file backend is unavailable'});
  const dir=root();
  try{
    writeFileSync(join(dir,'file.txt'),'x');
    await rejection({operation:'read',root:join(dir,'file.txt'),path:'x'},'ROOT_NOT_DIRECTORY','TOOL_ERROR');
  }finally{rmSync(dir,{recursive:true,force:true});}
});