import {openSqlite} from './sqlite.ts';
import type {Database} from './sqlite.ts';
import { createHash } from 'node:crypto';
import { mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, fstatSync, readSync, unlinkSync, existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { setImmediate as yieldImmediate } from 'node:timers/promises';
import { canonicalJson, decodeUtf8, digest, parseJson } from './encoding.ts';
import type { SessionStore } from './store.ts';
import { QuizsError } from '@themis/quizs-contracts';
import { assertQuizsEvent } from '@themis/quizs-contracts/events-schema';
import { assertSnapshot } from '@themis/quizs-contracts/snapshot-schema';
import { closedObject, countSchema, createSchemaValidator, digestSchema, utcSchema } from '@themis/quizs-contracts/schema';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { readBoundedFile, readStoredObject } from './object-reader.ts';
import {loadGitSnapshot} from '@themis/quizs-tools/git-snapshot';

export interface BackupOptions {maxBytes?:number;maxObjects?:number;timeoutMs?:number;signal?:AbortSignal}
export interface BackupManifest {
  schema_version:'quizs.backup.v2';at:string;database_sha256:string;sqlite_version:string;session_schema_version:2;
  objects:number;bytes:number;object_refs_digest:string;max_object_bytes:number;provider_authority_included:false;
  restored_from_manifest_digest?:string;
}
type BackupSource=Pick<SessionStore,'db'|'directory'|'maxObjectBytes'|'sqliteVersion'|'secrets'|'getObject'>;
const manifestProperties={schema_version:{const:'quizs.backup.v2'},at:utcSchema,database_sha256:digestSchema,sqlite_version:{type:'string',pattern:'^[0-9]+\\.[0-9]+\\.[0-9]+$'},
  session_schema_version:{const:2},objects:countSchema,bytes:countSchema,object_refs_digest:digestSchema,max_object_bytes:{type:'integer',minimum:4096,maximum:8*1024*1024},provider_authority_included:{const:false}};
const validateManifest=createSchemaValidator().compile<BackupManifest>(closedObject({...manifestProperties,restored_from_manifest_digest:digestSchema},Object.keys(manifestProperties)));
function limits(options:BackupOptions){
  const maxBytes=options.maxBytes??256*1024*1024,maxObjects=options.maxObjects??10000,timeoutMs=options.timeoutMs??60000,signal=options.signal;
  if(!Number.isSafeInteger(maxBytes)||maxBytes<4096||!Number.isSafeInteger(maxObjects)||maxObjects<1||maxObjects>100000||
    !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>86400000)throw new QuizsError('USAGE','Invalid backup budgets',2);
  const end=performance.now()+timeoutMs;
  const check=()=>{if(signal?.aborted||performance.now()>=end)throw new QuizsError('CANCELLED','Backup cancelled',5);};
  return {maxBytes,maxObjects,check,end};
}
function writeSynced(path:string,bytes:Uint8Array):void {
  const fd=openSync(path,'wx',0o600);
  try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
}
function hashDatabase(path:string,maxBytes:number,sync=false):{sha256:string;bytes:number} {
  const fd=openSync(path,sync?'r+':'r');
  try{
    const bytes=fstatSync(fd).size;if(bytes>maxBytes)throw new QuizsError('BACKUP_BUDGET','Backup byte budget exceeded',5);
    if(sync)fsyncSync(fd);const hash=createHash('sha256'),buffer=Buffer.alloc(64*1024);let count:number,total=0;
    while((count=readSync(fd,buffer,0,buffer.length,null))!==0){total+=count;if(total>maxBytes)throw new QuizsError('BACKUP_BUDGET','Backup byte budget exceeded',5);hash.update(buffer.subarray(0,count));}
    if(total!==bytes)throw new QuizsError('BACKUP_CORRUPT','Backup database changed during verification');
    return {sha256:hash.digest('hex'),bytes};
  }finally{closeSync(fd);}
}
async function visitReferences(snapshot:Database.Database,read:(ref:string)=>string,visit:(ref:string)=>void,check:()=>void,maxObjectBytes:number):Promise<void> {
  if(snapshot.pragma('user_version',{simple:true})!==2)throw new QuizsError('SCHEMA_VERSION','Backup schema version is unsupported');
  if(snapshot.pragma('integrity_check',{simple:true})!=='ok'||(snapshot.pragma('foreign_key_check') as unknown[]).length!==0)throw new QuizsError('BACKUP_CORRUPT','Backup database integrity failed');
  const missing=snapshot.prepare('SELECT COUNT(*) n FROM events e LEFT JOIN outbox o ON e.event_id=o.event_id WHERE o.event_id IS NULL OR o.object_ref<>e.object_ref').get() as {n:number};
  if(missing.n)throw new QuizsError('BACKUP_CORRUPT','Backup event/outbox references disagree');
  for(const row of snapshot.prepare('SELECT snapshot_ref ref FROM sessions UNION SELECT object_ref FROM events UNION SELECT object_ref FROM outbox UNION SELECT prepared_ref FROM attempts UNION SELECT result_ref FROM actions WHERE result_ref IS NOT NULL').iterate() as Iterable<{ref:string}>){visit(row.ref);await yieldImmediate();}
  for(const row of snapshot.prepare('SELECT snapshot_ref FROM sessions').iterate() as Iterable<{snapshot_ref:string}>){
    check();const value=parseJson(read(row.snapshot_ref),maxObjectBytes);assertSnapshot(value);
    if(value.stable.tool_context?.kind==='git_snapshot'){
      const frozen=loadGitSnapshot(value.stable.tool_context.manifest_ref,{getObject:read});visit(frozen.manifest_ref);
      for(const entry of frozen.manifest.entries){check();visit(entry.object_ref);await yieldImmediate();}
    }
  }
  for(const row of snapshot.prepare('SELECT event_id,session_id,turn_id,seq,type,object_ref FROM events').iterate() as Iterable<{event_id:string;session_id:string;turn_id:string;seq:number;type:string;object_ref:string}>){
    check();const event=parseJson(read(row.object_ref),maxObjectBytes) as Record<string,unknown>;assertQuizsEvent(event);
    for(const key of ['event_id','session_id','turn_id','seq','type'] as const)if(event[key]!==row[key])throw new QuizsError('BACKUP_CORRUPT','Backup event identity disagrees with its database row');
    if(event.type==='tool_result'||event.type==='tool_error')visit(event.object_ref as string);await yieldImmediate();
  }
  for(const row of snapshot.prepare('SELECT result_ref FROM actions WHERE result_ref IS NOT NULL').iterate() as Iterable<{result_ref:string}>){
    check();const result=parseJson(read(row.result_ref),maxObjectBytes) as Record<string,unknown>;
    if(result&&typeof result==='object'&&Object.hasOwn(result,'object_ref'))visit(result.object_ref as string);await yieldImmediate();
  }
}

/** SQLite's supported backup API plus immutable referenced objects. No source GC runs in this prototype. */
export async function createBackup(store:BackupSource,destination:string,options:BackupOptions={},restoration?:{digest:string;beforeComplete:()=>Promise<void>}):Promise<BackupManifest> {
  const {maxBytes,maxObjects,check}=limits(options);
  check();store.secrets.assertSafe(destination);
  const target=resolve(destination),source=resolve(store.directory);
  const normalized=(path:string)=>process.platform==='win32'?path.toLowerCase():path;
  if(normalized(target)===normalized(source)||normalized(target).startsWith(normalized(source+sep)))throw new QuizsError('USAGE','Backup destination must be outside the source directory',2);
  mkdirSync(target); // Exclusive: an existing directory or file is never reused or overwritten.
  const marker=join(target,'BACKUP_INCOMPLETE');writeSynced(marker,Buffer.from('Incomplete backup; preserve for diagnosis.\n'));
  mkdirSync(join(target,'objects'));
  const databasePath=join(target,'sessions.sqlite'),pageSize=store.db.pragma('page_size',{simple:true}) as number;
  await store.db.backup(databasePath,{progress:progress=>{check();if(progress.totalPages*pageSize>maxBytes)throw new QuizsError('BACKUP_BUDGET','Backup byte budget exceeded',5);return 128;}});
  check();const database=hashDatabase(databasePath,maxBytes,true);let bytes=database.bytes;
  const snapshot=openSqlite(databasePath,{readonly:true,fileMustExist:true});
  const refs=new Set<string>();
  const copy=(ref:string)=>{
    check();if(refs.has(ref))return;
    if(refs.size>=maxObjects)throw new QuizsError('BACKUP_BUDGET','Backup object budget exceeded',5);
    const content=Buffer.from(store.getObject(ref),'utf8');
    if(bytes+content.length>maxBytes)throw new QuizsError('BACKUP_BUDGET','Backup byte budget exceeded',5);
    writeSynced(join(target,'objects',ref),content);refs.add(ref);bytes+=content.length;
  };
  try{
    await visitReferences(snapshot,ref=>store.getObject(ref),copy,check,store.maxObjectBytes);
  }finally{snapshot.close();}
  await restoration?.beforeComplete();
  check();
  const manifest:BackupManifest={schema_version:'quizs.backup.v2',at:new Date().toISOString(),database_sha256:database.sha256,
    sqlite_version:store.sqliteVersion,session_schema_version:2,objects:refs.size,bytes,object_refs_digest:digest('backup-objects',[...refs].sort()),
    max_object_bytes:store.maxObjectBytes,provider_authority_included:false,...(restoration?{restored_from_manifest_digest:restoration.digest}:{})};
  const serialized=canonicalJson(manifest);store.secrets.assertSafe(serialized);
  if(bytes+Buffer.byteLength(serialized)>maxBytes)throw new QuizsError('BACKUP_BUDGET','Backup manifest exceeds byte budget',5);
  writeSynced(join(target,'backup.json'),Buffer.from(serialized));
  unlinkSync(marker); // Completion marker removed only after every referenced object and manifest is durable to the supported boundary.
  // Directory-entry power-loss durability is separately unqualified on Windows.
  return manifest;
}

/** Checks the immutable creation-time artifact. Mutable restored state uses normal SessionStore validation. */
export async function verifyBackup(directory:string,options:BackupOptions={}):Promise<BackupManifest> {
  const {maxBytes,maxObjects,check}=limits(options);check();
  if(existsSync(join(directory,'BACKUP_INCOMPLETE')))throw new QuizsError('BACKUP_INCOMPLETE','Backup did not complete');
  const manifestBytes=readBoundedFile(join(directory,'backup.json'),4096),manifest=parseJson(decodeUtf8(manifestBytes));
  if(!validateManifest(manifest))throw new QuizsError('BACKUP_CORRUPT','Invalid backup manifest');
  const databasePath=join(directory,'sessions.sqlite'),wal=databasePath+'-wal';
  const noWal=()=>{if(existsSync(wal)&&statSync(wal).size>0)throw new QuizsError('BACKUP_CORRUPT','Backup has changed WAL state');};
  noWal();const database=hashDatabase(databasePath,maxBytes);
  if(database.sha256!==manifest.database_sha256)throw new QuizsError('BACKUP_CORRUPT','Backup database digest mismatch');
  const snapshot=openSqlite(databasePath,{readonly:true,fileMustExist:true}),secrets=new SecretGuard(),refs=new Set<string>();let bytes=database.bytes;
  const read=(ref:string)=>readStoredObject(directory,ref,manifest.max_object_bytes,secrets);
  try{await visitReferences(snapshot,read,ref=>{
    check();if(refs.has(ref))return;if(refs.size>=maxObjects)throw new QuizsError('BACKUP_BUDGET','Backup object budget exceeded',5);
    bytes+=Buffer.byteLength(read(ref));if(bytes+manifestBytes.length>maxBytes)throw new QuizsError('BACKUP_BUDGET','Backup byte budget exceeded',5);refs.add(ref);
  },check,manifest.max_object_bytes);}finally{snapshot.close();}
  check();noWal();
  if(bytes+manifestBytes.length>maxBytes)throw new QuizsError('BACKUP_BUDGET','Backup byte budget exceeded',5);
  if(hashDatabase(databasePath,maxBytes).sha256!==manifest.database_sha256||refs.size!==manifest.objects||bytes!==manifest.bytes||digest('backup-objects',[...refs].sort())!==manifest.object_refs_digest){
    throw new QuizsError('BACKUP_CORRUPT','Backup manifest does not match the verified reference closure');
  }
  check();
  return manifest;
}

export async function restoreBackup(source:string,destination:string,options:BackupOptions={}):Promise<BackupManifest> {
  const {check,end}=limits(options);check();
  const remaining=():BackupOptions=>{check();return {...options,timeoutMs:Math.max(1,Math.floor(end-performance.now()))};};
  const manifest=await verifyBackup(source,remaining()),manifestDigest=digest('backup-manifest',manifest);
  const db=openSqlite(join(source,'sessions.sqlite'),{readonly:true,fileMustExist:true}),secrets=new SecretGuard();
  try{
    return await createBackup({db,directory:resolve(source),maxObjectBytes:manifest.max_object_bytes,sqliteVersion:manifest.sqlite_version,secrets,
      getObject:ref=>readStoredObject(source,ref,manifest.max_object_bytes,secrets)},destination,remaining(),{
        digest:manifestDigest,beforeComplete:async()=>{const current=await verifyBackup(source,remaining());if(digest('backup-manifest',current)!==manifestDigest)throw new QuizsError('BACKUP_CORRUPT','Source backup changed during restoration');},
      });
  }finally{db.close();}
}
