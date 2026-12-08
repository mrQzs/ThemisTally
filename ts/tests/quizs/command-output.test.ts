import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SessionStore} from '@themis/quizs-base/store';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {canonicalJson,parseJson} from '@themis/quizs-base/encoding';
import {OutputCapture,DEFAULT_OUTPUT_LIMITS,validateOutputLimits} from '@themis/quizs-tools/command-output';
import type {OutputLimits,OutputEnvelope} from '@themis/quizs-tools/command-output';

function withStore<T>(run:(store:SessionStore,directory:string)=>T,maxObjectBytes?:number,guard?:SecretGuard):T {
  const directory=mkdtempSync(join(tmpdir(),'quizs-output-'));
  const store=new SessionStore(directory,maxObjectBytes,guard);
  try{return run(store,directory);}finally{store.close();rmSync(directory,{recursive:true,force:true});}
}
function capture(limits:OutputLimits,writes:['stdout'|'stderr',Buffer][]):OutputCapture {
  const output=new OutputCapture(limits);
  for(const [stream,chunk] of writes)output.push(stream,chunk);
  return output;
}
// The object is checked from its own bytes, not from what the envelope says about it.
function storedBytes(store:SessionStore,envelope:OutputEnvelope):{stdout:Buffer;stderr:Buffer} {
  const object=parseJson(store.getObject(envelope.object_ref)) as Record<'stdout'|'stderr',{encoding:'utf8'|'base64';data:string}>;
  const decode=(stream:{encoding:string;data:string})=>Buffer.from(stream.data,stream.encoding==='utf8'?'utf8':'base64');
  return {stdout:decode(object.stdout),stderr:decode(object.stderr)};
}
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const small:OutputLimits={raw_bytes:64*1024,summary_bytes:1024,envelope_bytes:4096};

test('small output is returned whole and the object holds the exact bytes', ()=>withStore(store=>{
  const envelope=capture(small,[['stdout',Buffer.from('ok 中文 😀\n')],['stderr',Buffer.from('warn\n')]]).publish(store);
  assert.deepEqual([envelope.stdout.head,envelope.stdout.tail,envelope.stdout.truncated,envelope.stderr.head,envelope.raw_truncated],['ok 中文 😀\n','',false,'warn\n',false]);
  const bytes=storedBytes(store,envelope);
  assert.equal(bytes.stdout.toString(),'ok 中文 😀\n');assert.equal(sha(bytes.stdout),envelope.stdout.sha256);
}));

test('large output keeps head and tail on code-point boundaries within the escaped budget, independent of chunking', ()=>withStore(store=>{
  const text='头部😀'+'中文emoji😀控制\u0001'.repeat(2000)+'尾部结束',bytes=Buffer.from(text);
  const whole=capture(small,[['stdout',bytes]]).publish(store);
  const pieces:['stdout',Buffer][]=[];
  for(let at=0;at<bytes.length;at+=7)pieces.push(['stdout',bytes.subarray(at,at+7)]);
  assert.deepEqual(capture(small,pieces).publish(store),whole);
  const summary=whole.stdout;
  assert.equal(summary.captured_bytes,bytes.length);
  assert.equal(summary.truncated,true);assert.equal(summary.lossy,false);
  assert.ok(text.startsWith(summary.head)&&text.endsWith(summary.tail)&&summary.head.length>0&&summary.tail.length>0);
  assert.ok(Buffer.byteLength(JSON.stringify(summary.head))-2+Buffer.byteLength(JSON.stringify(summary.tail))-2<=small.summary_bytes);
  assert.equal([...summary.head].length+[...summary.tail].length+summary.omitted_code_points,[...text].length);
  assert.ok(Buffer.byteLength(canonicalJson(whole))<=small.envelope_bytes);
  assert.equal(sha(storedBytes(store,whole).stdout),summary.sha256);
}));

test('control-heavy output cannot push the envelope past its limit', ()=>withStore(store=>{
  const envelope=capture(small,[['stdout',Buffer.alloc(20000,1)],['stderr',Buffer.from('"\\'.repeat(5000))]]).publish(store);
  assert.ok(Buffer.byteLength(canonicalJson(envelope))<=small.envelope_bytes);
  assert.equal(envelope.stdout.truncated&&envelope.stderr.truncated,true);
}));

test('non-UTF-8 bytes are summarized lossily and stored exactly', ()=>withStore(store=>{
  const gbk=Buffer.from([0xc4,0xe3,0xba,0xc3,0x0a,0xff,0xfe]);
  const envelope=capture(small,[['stderr',gbk]]).publish(store);
  assert.equal(envelope.stderr.lossy,true);assert.ok(envelope.stderr.head.includes('�'));
  assert.deepEqual(storedBytes(store,envelope).stderr,gbk);
}));

test('the summary budget goes to the stream that needs it', ()=>withStore(store=>{
  const envelope=capture(small,[['stdout',Buffer.from('short')],['stderr',Buffer.from('e'.repeat(5000))]]).publish(store);
  assert.equal(envelope.stdout.head,'short');
  assert.equal(envelope.stderr.head.length+envelope.stderr.tail.length,small.summary_bytes-5);
}));

test('endless output from a real process stops at the raw limit and is reported as cut', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-output-')),store=new SessionStore(directory);
  try{
  const limits={...small,raw_bytes:256*1024};
  const output=new OutputCapture(limits);
  const child=spawn(process.execPath,['-e',"const b='x'.repeat(65536);for(;;)process.stdout.write(b)"],{stdio:['ignore','pipe','pipe'],windowsHide:true});
  child.stdout.on('data',(chunk:Buffer)=>{if(output.push('stdout',chunk)==='stop')child.kill();});
  await new Promise(done=>child.on('close',done));
  const envelope=output.publish(store);
  assert.equal(envelope.raw_truncated,true);
  assert.equal(envelope.stdout.captured_bytes,limits.raw_bytes);
  assert.ok(envelope.stdout.total_bytes>envelope.stdout.captured_bytes);
  assert.equal(envelope.stdout.truncated,true);
  assert.equal(storedBytes(store,envelope).stdout.length,limits.raw_bytes);
  }finally{store.close();rmSync(directory,{recursive:true,force:true});}
});

test('a managed secret split across writes blocks publication and leaves no object', ()=>{
  const guard=new SecretGuard(),secret='fake-command-secret-0123456789';guard.register(secret);
  withStore((store,directory)=>{
    // The 0xff byte makes the stream non-UTF-8, so it is stored as base64 where the store's own text scan cannot see it.
    const output=capture(small,[['stdout',Buffer.from([0xff,...Buffer.from('aaa'+secret.slice(0,9))])],['stdout',Buffer.from(secret.slice(9)+'bbb')]]);
    assert.throws(()=>output.publish(store),{errorClass:'SECRET_BOUNDARY'});
    assert.deepEqual(readdirSync(join(directory,'objects')).filter(name=>!name.startsWith('.')),[]);
  },undefined,guard);
});

test('a failed object publication returns no reference', ()=>withStore((store,directory)=>{
  // Unvalidated limits let the store's own byte limit refuse the object.
  const output=capture({raw_bytes:64*1024,summary_bytes:1024,envelope_bytes:4096},[['stdout',Buffer.from('y'.repeat(20000))]]);
  assert.throws(()=>output.publish(store),{errorClass:'OBJECT_BUDGET'});
  assert.deepEqual(readdirSync(join(directory,'objects')).filter(name=>!name.startsWith('.')),[]);
},4096));

test('output limits must fit one stored object and leave room for the envelope fields', ()=>{
  validateOutputLimits(DEFAULT_OUTPUT_LIMITS,4*1024*1024);
  assert.throws(()=>validateOutputLimits({...DEFAULT_OUTPUT_LIMITS,raw_bytes:4*1024*1024},4*1024*1024),{errorClass:'USAGE'});
  assert.throws(()=>validateOutputLimits({...DEFAULT_OUTPUT_LIMITS,envelope_bytes:32*1024},4*1024*1024),{errorClass:'USAGE'});
  assert.throws(()=>validateOutputLimits({...DEFAULT_OUTPUT_LIMITS,summary_bytes:0},4*1024*1024),{errorClass:'USAGE'});
});
