import { Database } from '@themis/base/sqlite';
import { writeSync } from 'node:fs';
const db=new Database(process.argv[2]!);
db.exec('BEGIN IMMEDIATE');writeSync(1,'LOCKED\n');
// Duration is the injected delay; the parent starts only after observing the real lock barrier.
setTimeout(()=>{db.exec('ROLLBACK');db.close();},Number(process.argv[3]!));
