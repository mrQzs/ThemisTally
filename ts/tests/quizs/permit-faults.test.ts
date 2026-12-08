import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Database } from '@themis/base/sqlite';
import { ProviderPermitStore } from '@themis/quizs-base/permits';

for(const mode of ['success','unknown','not_sent','policy'])test(`permit settlement write lock still finalizes and releases runtime resources: ${mode}`, ()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-permit-busy-'));
  try{
    const child=spawnSync(process.execPath,[fileURLToPath(new URL('./helpers/permit-busy-probe.ts',import.meta.url)),directory,mode],
      {encoding:'utf8',timeout:10000,windowsHide:true});
    assert.equal(child.error,undefined);const report=JSON.parse(child.stdout);
    assert.equal(report.thrown,null,'permit storage errors must not escape the healthy session terminal path');
    assert.equal(child.status,0,child.stderr);assert.equal(report.exit,mode==='policy'?6:7);
    assert.equal(report.results.length,1);assert.equal(report.results[0].exit,report.exit);
    assert.equal(report.active,null);assert.equal(report.state,'BLOCKED');assert.equal(report.occupancy,1);
    assert.equal(report.atReturn,report.afterRelease,'no late heartbeat after runTurn returns');assert.equal(report.timers,0);
  }finally{rmSync(directory,{recursive:true,force:true});}
});

test('permit store closes its SQLite handle even when final settlement is locked', async()=>{
  const directory=mkdtempSync(join(tmpdir(),'quizs-permit-close-')),store=new ProviderPermitStore(directory);
  const blocker=new Database(join(directory,'provider-permits.sqlite'));
  const handle=(store as unknown as {db:Database.Database}).db;
  try{
    const permit=await store.acquire({scope:'test',capacity:1,attemptId:'a',signal:new AbortController().signal});permit.dispatch();
    blocker.exec('BEGIN IMMEDIATE');
    assert.throws(()=>store.close(),/locked/i);
    assert.equal(handle.open,false,'the cleanup write failure cannot skip closing the handle');
  }finally{try{blocker.exec('ROLLBACK');}catch{}blocker.close();if(handle.open)store.close();rmSync(directory,{recursive:true,force:true});}
});

test('CLI permit cleanup failure does not add a second result or replace policy exit', ()=>{
  for(const policy of [false,true]){
    const directory=mkdtempSync(join(tmpdir(),'quizs-permit-cli-close-'));
    try{
      mkdirSync(join(directory,'base'));writeFileSync(join(directory,'role'),'role');writeFileSync(join(directory,'prompt'),'task');
      writeFileSync(join(directory,'fixture.json'),JSON.stringify({schema_version:'quizs.fake.v1',responses:[policy?
        {model:'fake-v1',tool_calls:[{id:'denied',name:'write',arguments:'{"path":"file","content":"no"}'}]}:{model:'fake-v1',text:'done'}]}));
      const args=['worker','turn','--provider','fake','--model','fake-v1','--thinking','off','--tools','none','--system-append',join(directory,'role'),
        '--prompt','@'+join(directory,'prompt'),'--session-dir',join(directory,'session'),'--session-id','s','--provider-state-dir',join(directory,'permits'),
        '--cwd',directory,'--readonly-root',join(directory,'base'),'--deadline',String(Date.now()+10000),'--fake-script',join(directory,'fixture.json'),'--test-mode'];
      const injected=`import { ProviderPermitStore } from ${JSON.stringify(import.meta.resolve('@themis/quizs-base/permits'))};
        const original=ProviderPermitStore.prototype.close;
        ProviderPermitStore.prototype.close=function(){original.call(this);throw new Error('synthetic cleanup failure');};
        process.argv=[process.execPath,'quizs-synthetic',...${JSON.stringify(args)}];
        await import(${JSON.stringify(import.meta.resolve('@themis/quizs-cli/main'))});`;
      const child=spawnSync(process.execPath,['--input-type=module','--eval',injected],{encoding:'utf8',timeout:15000,windowsHide:true});
      assert.equal(child.error,undefined);
      const results=child.stdout.trim().split('\n').map(line=>JSON.parse(line)).filter(event=>event.type==='result');
      assert.equal(results.length,1,'a cleanup fault cannot manufacture another logical result');
      assert.equal(results[0].session_id,'s');assert.equal(results[0].exit_code,policy?6:0);
      assert.equal(child.status,policy?6:7);
    }finally{rmSync(directory,{recursive:true,force:true});}
  }
});
