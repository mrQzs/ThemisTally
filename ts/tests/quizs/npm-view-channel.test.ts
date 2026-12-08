import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {SessionStore} from '@themis/quizs-base/store';
import {SecretGuard} from '@themis/quizs-auth/secrets';
import {startNpmViewChannel,validateNpmViewArguments,NPM_VIEW_INPUT_SCHEMA} from '@themis/quizs-shadow/npm-view-channel';
import type {NpmViewChannel,NpmViewViolation} from '@themis/quizs-shadow/npm-view-channel';
import {nativeDirectory} from './helpers/native-directory.ts';
import {removeTree} from './helpers/remove-tree.ts';

const jobRunner=join(nativeDirectory,'worktree-runner.exe');
const nativeSkip=process.platform!=='win32'||!existsSync(jobRunner);
const npmFake=fileURLToPath(new URL('./helpers/npm-view-fake.mjs',import.meta.url));
const jobLimits={activeProcessLimit:8,memoryLimitBytes:256*1024*1024,basis:'npm-view-channel-test'};

interface Row{id:string;state:string;result:unknown}
async function harness(){
  const home=mkdtempSync(join(tmpdir(),'quizs-channel-'));
  const store=new SessionStore(join(home,'store'),undefined,new SecretGuard());
  const rows:Row[]=[],violations:NpmViewViolation[]=[];
  const channel=await startNpmViewChannel({runnerExecutable:jobRunner,jobLimits,node:process.execPath,npmCli:npmFake,
    runRoot:join(home,'run'),registry:'https://registry.npmjs.org/',
    limits:{raw_bytes:64*1024,summary_bytes:8*1024,envelope_bytes:12*1024},
    deadlineMonotonicMs:performance.now()+15000,signal:new AbortController().signal,
    ledger:{record:(id,state,result)=>rows.push({id,state,result}),publish:capture=>capture.publish(store)},
    onViolation:violation=>violations.push(violation)});
  return {home,store,rows,violations,channel,
    headers:{Authorization:`Bearer ${channel.token}`,'Content-Type':'application/json'}};
}
interface RpcBody{result?:unknown;error?:{code:number;message:string}}
const post=async(channel:NpmViewChannel,body:unknown,headers:Record<string,string>)=>{
  const response=await fetch(`http://127.0.0.1:${channel.port}/mcp`,{method:'POST',headers,body:JSON.stringify(body)});
  return {status:response.status,body:await response.json().catch(()=>null) as RpcBody|null};
};
const call=(channel:NpmViewChannel,toolUseId:string,arguments_:unknown,headers:Record<string,string>)=>
  post(channel,{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'npm_view',arguments:arguments_,
    _meta:{'claudecode/toolUseId':toolUseId}}},headers);

test('the npm_view argv contract rejects every forbidden shape with POLICY exit 6', ()=>{
  assert.deepEqual(validateNpmViewArguments({package:'left-pad',fields:['version']}),{package:'left-pad',fields:['version']});
  assert.deepEqual(validateNpmViewArguments({package:'@babel/core'}),{package:'@babel/core',fields:[]});
  for(const bad of ['..','../x','a/b/../c','C:\\x','/abs','x;rm','-rf','.','a'.repeat(215),'UPPER','x y','x|y','']){
    assert.throws(()=>validateNpmViewArguments({package:bad}),{errorClass:'POLICY',exitCode:6},bad);
  }
  for(const bad of [['A'],['-x'],['a b'],['..'],['a'.repeat(65)],['a','b','c','d','e'],[1],'string'])
    assert.throws(()=>validateNpmViewArguments({package:'left-pad',fields:bad as unknown}),{errorClass:'POLICY',exitCode:6},JSON.stringify(bad));
  for(const bad of [null,42,'x',[],{fields:[]},{package:1}])
    assert.throws(()=>validateNpmViewArguments(bad),{errorClass:'POLICY',exitCode:6});
});

test.skipIf(nativeSkip)('channel requests without the turn token, or bearing Origin, are refused before any effect', async()=>{
  const {home,store,rows,violations,channel,headers}=await harness();
  try{
    const none=await post(channel,{jsonrpc:'2.0',id:1,method:'initialize',params:{}},{'Content-Type':'application/json'});
    assert.equal(none.status,401);
    const wrong=await post(channel,{jsonrpc:'2.0',id:1,method:'initialize',params:{}},
      {Authorization:'Bearer '+'0'.repeat(32),'Content-Type':'application/json'});
    assert.equal(wrong.status,401);
    const origin=await post(channel,{jsonrpc:'2.0',id:1,method:'tools/call',params:{}},{...headers,Origin:'http://127.0.0.1:5173'});
    assert.equal(origin.status,403);
    assert.deepEqual(channel.rejections().map(item=>String((item as {kind:string}).kind)),['token','token','origin']);
    // Nothing executed, nothing entered the ledger, no violation fired: refusals are not effects.
    assert.deepEqual(rows,[]);assert.deepEqual(violations,[]);
    // High-byte header (run-035 fix 3): latin1-decoded bytes whose string length matches the
    // token length must be refused at the byte layer, not crash the request handler.
    const latin1Token='Bearer '+'é'.repeat(channel.token.length);
    const hostile=await post(channel,{jsonrpc:'2.0',id:3,method:'ping'},
      {Authorization:latin1Token,'Content-Type':'application/json'});
    assert.equal(hostile.status,401);
    assert.equal(String((channel.rejections().at(-1) as {kind:string}).kind),'token');
    // A correct request still works after the refused ones.
    const ok=await post(channel,{jsonrpc:'2.0',id:2,method:'ping'},headers);
    assert.equal(ok.status,200);assert.deepEqual(ok.body!.result,{});
  }finally{await channel.stop();store.close();removeTree(home);}
});

test.skipIf(nativeSkip)('the channel serves exactly one tool and the MCP handshake methods', async()=>{
  const {home,store,channel,headers}=await harness();
  try{
    const init=await post(channel,{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}},headers);
    assert.equal(((init.body!.result as {serverInfo:{name:string}}).serverInfo).name,'quizs-npm-view');
    assert.equal((init.body!.result as {protocolVersion:string}).protocolVersion,'2025-06-18');
    const list=await post(channel,{jsonrpc:'2.0',id:2,method:'tools/list'},headers);
    assert.deepEqual((list.body!.result as {tools:{name:string}[]}).tools.map(tool=>tool.name),['npm_view']);
    assert.deepEqual((list.body!.result as {tools:{name:string;inputSchema:unknown}[]}).tools[0]!.inputSchema,NPM_VIEW_INPUT_SCHEMA);
    const unknown=await post(channel,{jsonrpc:'2.0',id:3,method:'resources/list'},headers);
    assert.equal(unknown.body!.error!.code,-32601);
    // The config body carries only the placeholder: the token never exists in any file.
    assert.ok(channel.mcpConfigJson().includes('${QUIZS_MCP_TOKEN}'));
    assert.ok(!channel.mcpConfigJson().includes(channel.token));
    assert.match(channel.token,/^[0-9a-f]{32}$/u);
  }finally{await channel.stop();store.close();removeTree(home);}
});

test.skipIf(nativeSkip)('tools/call violations fail closed with the right class and never execute', async()=>{
  const {home,store,rows,violations,channel,headers}=await harness();
  try{
    await call(channel,'t1',{package:'..',fields:[]},headers);
    await call(channel,'',{package:'left-pad'},headers);
    await call(channel,'t2',{package:'left-pad'},headers);
    await call(channel,'t2',{package:'left-pad'},headers);           // duplicate identity
    const unknownTool=await post(channel,{jsonrpc:'2.0',id:9,method:'tools/call',
      params:{name:'shell',arguments:{},_meta:{'claudecode/toolUseId':'t3'}}},headers);
    assert.equal(unknownTool.body!.error!.code,-32602);
    assert.deepEqual(violations.map(item=>[item.exitCode,item.errorClass]),[
      [6,'POLICY'],[4,'PROVIDER_FORMAT'],[4,'PROVIDER_FORMAT'],[6,'POLICY']]);
    // Only the one legitimate seeding call (t2, valid argv, first identity) reached execution;
    // every denied shape left no ledger row of its own.
    assert.deepEqual(rows.map(row=>[row.id,row.state]).slice(0,2),[['t2','intent'],['t2','completed']]);
    assert.ok(rows.every(row=>row.id==='t2'));
  }finally{await channel.stop();store.close();removeTree(home);}
});

test.skipIf(nativeSkip)('a valid call executes in the Line A domain and enters the ledger by toolUseId', async()=>{
  const {home,store,rows,violations,channel,headers}=await harness();
  try{
    const response=await call(channel,'tu-1',{package:'left-pad',fields:['version']},headers);
    assert.equal(response.status,200);
    const text=((response.body!.result as {content:{type:string;text:string}[]}).content)[0]!.text;
    const parsed=JSON.parse(text) as {exit_code:number;stdout:{head:string}};
    assert.equal(parsed.exit_code,0);
    assert.ok(parsed.stdout.head.includes('"fake":"npm-view"'));
    assert.ok(parsed.stdout.head.includes('"subcommand":"view"'));
    assert.deepEqual(rows.map(row=>[row.id,row.state]).slice(0,2),[['tu-1','intent'],['tu-1','completed']]);
    assert.deepEqual(channel.attemptedIds(),['tu-1']);
    assert.deepEqual(violations,[]);
    assert.equal((rows[1]!.result as {exit_code:number}).exit_code,0);
  }finally{await channel.stop();store.close();removeTree(home);}
});

test.skipIf(nativeSkip)('the turn token is unreachable from the Line A execution domain', async()=>{
  const {home,store,channel}=await harness();
  const work=join(home,'domain');mkdirSync(work,{recursive:true});
  const readable=join(home,'readable.txt');
  writeFileSync(readable,'user-readable-marker');
  // A config file a Low IL process could find: it must carry only the placeholder.
  const configCopy=join(home,'config-copy.json');writeFileSync(configCopy,channel.mcpConfigJson());
  const probe=join(home,'token-probe.cjs');
  writeFileSync(probe,[
    'const fs=require("node:fs");',
    `const findings={readable:fs.readFileSync(${JSON.stringify(readable)},"utf8"),`,
    '  tokenInEnv:process.env.QUIZS_MCP_TOKEN!==undefined,',
    `  configHasToken:fs.readFileSync(${JSON.stringify(configCopy)},"utf8").includes(${JSON.stringify(channel.token)})};`,
    `fetch(${JSON.stringify(`http://127.0.0.1:${channel.port}/mcp`)},{method:"POST",`,
    '  headers:{"Content-Type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"ping"})})',
    '  .then(response=>{findings.unauthenticatedStatus=response.status;process.stdout.write(JSON.stringify(findings));})',
    '  .catch(error=>{findings.fetchError=String(error);process.stdout.write(JSON.stringify(findings));});'
  ].join('\n'));
  try{
    const findings=await new Promise<Record<string,unknown>>((resolve,reject)=>{
      const child=spawn(jobRunner,['--application',process.execPath,'--cwd',work,'--command-line',
        [process.execPath,probe].map(part=>`"${part}"`).join(' '),
        '--deadline-ms','20000','--job-active-process-limit','8','--job-memory-limit-bytes',String(256*1024*1024),
        '--job-limits-basis','token-unreachability'],{windowsHide:true,stdio:['ignore','pipe','ignore']});
      let decoded='',buffer='',settled=false;
      const settle=()=>{if(settled)return;settled=true;
        decoded.includes('{')?resolve(JSON.parse(decoded.slice(0,decoded.lastIndexOf('}')+1)))
          :reject(new Error('probe produced no findings: '+decoded));};
      child.stdout.on('data',(chunk:Buffer)=>{buffer+=chunk.toString('utf8');
        for(;;){const end=buffer.indexOf('\n');if(end<0)break;
          const raw=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!raw)continue;
          const event=JSON.parse(raw) as {type:string;stream?:string;data?:string;snapshot_path_base64?:string};
          if(event.type==='output'&&event.stream==='stdout')decoded+=Buffer.from(event.data!,'base64').toString('utf8');
          if(event.type==='isolation'&&event.snapshot_path_base64)
            rmSync(Buffer.from(event.snapshot_path_base64,'base64').toString('utf8'),{force:true});
        }});
      child.stdout.on('end',settle);
      child.on('error',reject);
    });
    // Positive control: the Low IL process reads an ordinary user file, so the probe can observe.
    assert.equal(findings.readable,'user-readable-marker');
    // The token exists only in the Medium carrier and claude process environments, never in files.
    assert.equal(findings.tokenInEnv,false);
    assert.equal(findings.configHasToken,false);
    // Loopback is reachable (Stage 0: Low IL does not restrict network) but the door stays closed.
    assert.equal(findings.unauthenticatedStatus,401);
    assert.equal(channel.rejections().length,1);
  }finally{await channel.stop();store.close();removeTree(home);}
});
