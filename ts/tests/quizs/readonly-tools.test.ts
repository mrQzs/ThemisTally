import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
const moduleUrl=new URL(import.meta.resolve('@themis/quizs-tools/readonly-tools'));
test('read-only tool implementation is available', ()=>assert.ok(existsSync(moduleUrl),'four real read-only tools are missing'));
if(existsSync(moduleUrl)) {
  const {readOnlyToolDefinitions,preflightReadOnly,executeReadOnly,classifyReadOnlyBatch}=await import(moduleUrl.href);
  const {loadGitSnapshot}=await import('@themis/quizs-tools/git-snapshot');
  const data=new Map<string,string>();
  const objects={putObject(text:string){const ref=createHash('sha256').update(text).digest('hex');data.set(ref,text);return ref;},getObject(ref:string){return data.get(ref)!;}};
  const files={'a.txt':'Alpha\r\nbeta\r\nA.b\r\nomega\r\n','dir/b.ts':'alpha\nlast','dir/z.md':'nothing'};
  const entries=Object.entries(files).map(([path,text])=>({path,mode:'100644',git_blob_oid:createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex'),byte_length:Buffer.byteLength(text),object_ref:objects.putObject(text)}));
  const manifest={schema_version:'quizs.git-read-snapshot.v1',source:{object_format:'sha1',commit_oid:null,tree_oid:'1'.repeat(40)},entries,total_bytes:entries.reduce((n,e)=>n+e.byte_length,0)};
  const snapshot=loadGitSnapshot(objects.putObject(JSON.stringify(manifest)),objects);
  const approved=readOnlyToolDefinitions(['read','grep','find','ls']);
  const call=(name:string,args:unknown,id='c')=>({id,name,arguments:JSON.stringify(args)});
  const run=(name:string,args:unknown)=>JSON.parse(executeReadOnly(preflightReadOnly([call(name,args)],approved,snapshot,new Set())[0],snapshot));
  test('read uses 1-based line offsets and preserves original CRLF with byte evidence', ()=>{
    assert.deepEqual(run('read',{path:'a.txt',offset:2,limit:2}),{path:'a.txt',offset:2,content:'beta\r\nA.b\r\n',total_lines:4,total_bytes:25,truncated:true,next_offset:4,line_clipped:false});
    assert.equal(run('read',{path:'a.txt',offset:8}).content,'');
  });
  test('grep regex literal flags glob and context retain deterministic line locations', ()=>{
    assert.deepEqual(run('grep',{pattern:'alpha',ignoreCase:true}).matches.map((m:any)=>[m.path,m.line,m.text]),[['a.txt',1,'Alpha'],['dir/b.ts',1,'alpha']]);
    assert.equal(run('grep',{pattern:'A.b',literal:true}).matches[0].line,3);
    assert.equal(run('grep',{pattern:'^a',ignoreCase:true,glob:'**/*.ts'}).matches.length,1);
    assert.deepEqual(run('grep',{pattern:'beta',context:1}).matches[0].before,[{line:1,text:'Alpha'}]);
    assert.deepEqual(run('grep',{pattern:'beta',context:1}).matches[0].after,[{line:3,text:'A.b'}]);
    assert.equal(run('grep',{pattern:'a',ignoreCase:true,limit:1}).truncated,true);
  });
  test('find and ls expose only selected paths in sorted order with directory semantics', ()=>{
    assert.deepEqual(run('find',{pattern:'**/*.ts'}).paths,['dir/b.ts']);
    assert.deepEqual(run('find',{path:'dir',pattern:'*.md'}).paths,['dir/z.md']);
    assert.deepEqual(run('ls',{}).entries,[{name:'a.txt',type:'file'},{name:'dir',type:'directory'}]);
    assert.equal(run('ls',{limit:1}).truncated,true);
  });
  test('whole batch rejects writes malformed args traversal invalid regex and duplicate ids before execution', ()=>{
    for(const bad of [call('write',{path:'a.txt',content:'x'},'b'),call('bash',{},'b'),call('edit',{},'b'),call('read',{path:'../a.txt'},'b'),call('read',{path:'a.txt',offset:0},'b'),call('read',{path:'a.txt',extra:1},'b'),call('grep',{pattern:'['},'b'),call('find',{pattern:'../*'},'b'),call('ls',{path:'missing'},'b'),call('read',{path:'a.txt'},'c')])
      assert.throws(()=>preflightReadOnly([call('read',{path:'a.txt'}),bad],approved,snapshot,new Set()));
    assert.throws(()=>preflightReadOnly([call('read',{path:'a.txt'})],approved,snapshot,new Set(['c'])));
    assert.throws(()=>preflightReadOnly([{id:'c',name:'read',arguments:'{'}],approved,snapshot,new Set()));
    assert.equal(snapshot.files['a.txt'],files['a.txt']);
    assert.throws(()=>readOnlyToolDefinitions(['read','write']));
    const altered=readOnlyToolDefinitions(['read']);altered[0].schema={};
    assert.ok(Object.keys(readOnlyToolDefinitions(['read'])[0].schema).length>0);
  });
  test('classification rejects only regex, argument-shape or absent-path batches and preserves strict admission for existing callers', ()=>{
    assert.equal(typeof classifyReadOnlyBatch,'function','Explicit readonly batch classifier must exist');
    const bad=call('grep',{pattern:'\\-',path:'a.txt'},'bad'),sibling=call('read',{path:'a.txt'},'sibling');
    const batch=[sibling,bad],before=JSON.stringify(batch),used=new Set<string>();
    const result=classifyReadOnlyBatch(batch,approved,snapshot,used);
    assert.equal(result.kind,'rejected');assert.equal(JSON.stringify(batch),before);assert.equal(used.size,0);
    assert.deepEqual(result.calls.map((c:any)=>({id:c.call.id,reason:c.reason,feedback:JSON.parse(c.feedback)})),[
      {id:'sibling',reason:'BATCH_REJECTED',feedback:{effect_status:'not_started',error_class:'BATCH_REJECTED',reason:'BATCH_REJECTED'}},
      {id:'bad',reason:'INVALID_REGEX',feedback:{effect_status:'not_started',error_class:'PROVIDER_FORMAT',reason:'INVALID_REGEX'}}]);
    assert.throws(()=>preflightReadOnly(batch,approved,snapshot,used));
    assert.equal(classifyReadOnlyBatch([call('grep',{pattern:'\\-',literal:true})],approved,snapshot,used).kind,'admitted');
    for(const hard of [call('write',{path:'a.txt',content:'x'},'later'),call('read',{path:'../a.txt'},'later'),{id:'later',name:'read',arguments:'{'},call('read',{path:'a.txt'},'bad')])
      assert.throws(()=>classifyReadOnlyBatch([bad,hard],approved,snapshot,used),'Regex must not hide a later hard error');
    assert.throws(()=>classifyReadOnlyBatch([bad,sibling],approved,snapshot,new Set(['sibling'])));
  });
  test('arguments outside a tool schema reject the batch with the failing field, recover like a regex, and never hide a hard error', ()=>{
    // 2026-11-16: MiniMax sent one grep call outside the schema and the whole replayed turn failed after minutes of work.
    const used=new Set<string>(),sibling=call('read',{path:'a.txt'},'sibling');
    const cases:[unknown,string|null][]=[[{path:'a.txt',extra:true},'extra'],[{path:'a.txt',offset:0},'offset'],[{offset:2},'path'],[{path:''},'path']];
    for(const [args,field] of cases){
      const result=classifyReadOnlyBatch([call('read',args,'bad'),sibling],approved,snapshot,used);
      assert.equal(result.kind,'rejected');assert.equal(used.size,0);
      assert.deepEqual(result.calls.map((c:any)=>({id:c.call.id,reason:c.reason,field:c.field,feedback:JSON.parse(c.feedback)})),[
        {id:'bad',reason:'ARGUMENT_SCHEMA',field,feedback:{effect_status:'not_started',error_class:'PROVIDER_FORMAT',field,reason:'ARGUMENT_SCHEMA',
          guidance:'Resend this tool call with arguments that satisfy its schema. Nothing was executed and no argument was corrected.'}},
        {id:'sibling',reason:'BATCH_REJECTED',field:undefined,feedback:{effect_status:'not_started',error_class:'BATCH_REJECTED',reason:'BATCH_REJECTED'}}]);
    }
    assert.throws(()=>preflightReadOnly([call('read',{path:'a.txt',extra:true})],approved,snapshot,used),{errorClass:'PROVIDER_FORMAT'});
    const shape=call('grep',{pattern:'a',context:21},'shape');
    for(const hard of [call('write',{path:'a.txt',content:'x'},'later'),call('read',{path:'../a.txt'},'later'),{id:'later',name:'read',arguments:'{'}])
      assert.throws(()=>classifyReadOnlyBatch([shape,hard],approved,snapshot,used),'An argument-shape error must not hide a later hard error');
  });
  test('an absent selected path rejects the whole batch with PATH_ABSENT feedback and never hides a hard error', ()=>{
    const absent=call('read',{path:'missing.txt'},'absent'),sibling=call('read',{path:'a.txt'},'sibling'),used=new Set<string>();
    const result=classifyReadOnlyBatch([absent,sibling],approved,snapshot,used);
    assert.equal(result.kind,'rejected');assert.equal(used.size,0);
    assert.deepEqual(result.calls.map((c:any)=>({id:c.call.id,reason:c.reason,feedback:JSON.parse(c.feedback)})),[
      {id:'absent',reason:'PATH_ABSENT',feedback:{effect_status:'not_started',error_class:'TOOL_ERROR',reason:'PATH_ABSENT'}},
      {id:'sibling',reason:'BATCH_REJECTED',feedback:{effect_status:'not_started',error_class:'BATCH_REJECTED',reason:'BATCH_REJECTED'}}]);
    // Every face that selects a path recovers the same way; a grep path check precedes its regex check.
    for(const missing of [call('ls',{path:'missing'},'m'),call('find',{path:'missing',pattern:'*.ts'},'m'),call('grep',{pattern:'a',path:'missing'},'m'),
      call('grep',{pattern:'[',path:'missing'},'m'),call('ls',{path:'a.txt'},'m'),call('read',{path:'dir'},'m')]){
      const batch=classifyReadOnlyBatch([missing],approved,snapshot,used);
      assert.equal(batch.kind,'rejected');assert.deepEqual(batch.calls.map((c:any)=>c.reason),['PATH_ABSENT']);
    }
    const mixed=classifyReadOnlyBatch([call('grep',{pattern:'\\-'},'regex'),absent],approved,snapshot,used);
    assert.deepEqual(mixed.calls.map((c:any)=>c.reason),['INVALID_REGEX','PATH_ABSENT']);
    assert.throws(()=>preflightReadOnly([sibling,absent],approved,snapshot,used),{errorClass:'TOOL_ERROR',exitCode:4});
    for(const hard of [call('write',{path:'a.txt',content:'x'},'hard'),call('read',{path:'../a.txt'},'hard'),
      {id:'hard',name:'read',arguments:'{'},call('read',{path:'a.txt'},'absent')]){
      assert.throws(()=>classifyReadOnlyBatch([absent,hard],approved,snapshot,used),'An absent path must not hide a later hard error');
      assert.throws(()=>classifyReadOnlyBatch([hard,absent],approved,snapshot,used),'A hard error before an absent path stays terminal');
    }
    assert.throws(()=>classifyReadOnlyBatch([absent],approved,snapshot,new Set(['absent'])));
  });
  test('large real file results remain valid JSON within the output byte cap', ()=>{
    const text='中'.repeat(100000);
    const e={path:'big',mode:'100644',git_blob_oid:createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex'),byte_length:Buffer.byteLength(text),object_ref:objects.putObject(text)};
    const large=loadGitSnapshot(objects.putObject(JSON.stringify({...manifest,entries:[e],total_bytes:e.byte_length})),objects);
    for(const c of [call('read',{path:'big'}),call('grep',{pattern:'中'})]) {
      const result=executeReadOnly(preflightReadOnly([c],approved,large,new Set())[0],large);
      assert.ok(Buffer.byteLength(result)<=65536);
      assert.equal(JSON.parse(result).truncated,true);
    }
  });
  const single=(path:string,text:string)=>{const e={path,mode:'100644',git_blob_oid:createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex'),
    byte_length:Buffer.byteLength(text),object_ref:objects.putObject(text)};return loadGitSnapshot(objects.putObject(JSON.stringify({...manifest,entries:[e],total_bytes:e.byte_length})),objects);};
  const page=(snap:unknown,args:object)=>JSON.parse(executeReadOnly(preflightReadOnly([call('read',args)],approved,snap,new Set())[0],snap));
  test('read pages default to 2000 whole lines and keep whole lines under the byte bound with an explicit continuation', ()=>{
    const short=Array.from({length:2500},(_,i)=>`row ${i}\n`),first=page(single('short',short.join('')),{path:'short'});
    assert.deepEqual([first.content,first.next_offset,first.truncated,first.line_clipped],[short.slice(0,2000).join(''),2001,true,false]);
    const text=Array.from({length:200},(_,i)=>String(i).padEnd(999,'x')+'\n').join(''),long=single('long',text);
    let offset:number|null=1,seen='',pages=0;
    while(offset!==null){
      const result=page(long,{path:'long',offset}),returned=result.content.split('\n').length-1;pages++;
      assert.ok(result.content.endsWith('\n'),'whole lines only');assert.equal(result.line_clipped,false);assert.equal(result.next_offset,offset+returned>200?null:offset+returned);
      seen+=result.content;offset=result.next_offset;
    }
    assert.equal(seen,text);assert.ok(pages>1);
  });
  test('a single line larger than the byte bound is clipped, marked and skipped to the next line', ()=>{
    const line='中'.repeat(100000),snap=single('huge',line+'\nsecond\n'),first=page(snap,{path:'huge'});
    assert.deepEqual([first.line_clipped,first.truncated,first.next_offset],[true,true,2]);assert.ok(first.content.length>0&&line.startsWith(first.content));
    assert.deepEqual(page(snap,{path:'huge',offset:2}),{path:'huge',offset:2,content:'second\n',total_lines:2,total_bytes:300008,truncated:true,next_offset:null,line_clipped:false});
  });
  test('bounded read never splits an astral Unicode character during JSON sizing', ()=>{
    const text='😀'.repeat(100001);
    const e={path:'emoji',mode:'100644',git_blob_oid:createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex'),byte_length:Buffer.byteLength(text),object_ref:objects.putObject(text)};
    const large=loadGitSnapshot(objects.putObject(JSON.stringify({...manifest,entries:[e],total_bytes:e.byte_length})),objects);
    const output=executeReadOnly(preflightReadOnly([call('read',{path:'emoji'})],approved,large,new Set())[0],large);
    assert.ok(Buffer.byteLength(output)<=65536);
    assert.equal(JSON.parse(output).content.isWellFormed(),true);
    assert.equal(JSON.parse(output).truncated,true);
  });
  test('snapshot path contract keeps relative effects and rejects host absolute paths', ()=>{
    assert.equal(run('read',{path:'a.txt'}).content,files['a.txt']);
    assert.deepEqual(run('ls',{}),run('ls',{path:'.'}));
    for(const path of ['D:/host/stage/a.txt','D:/host/stage','/etc/passwd']){
      assert.throws(()=>preflightReadOnly([call('read',{path})],approved,snapshot,new Set()),{errorClass:'POLICY'});
    }
    assert.throws(()=>preflightReadOnly([call('read',{path:'.'})],approved,snapshot,new Set()),{errorClass:'TOOL_ERROR'});
    assert.equal(snapshot.files['a.txt'],files['a.txt']);
  });
}
