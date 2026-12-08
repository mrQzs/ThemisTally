import {SpendBudgetStore} from '@themis/quizs-base/spend-budget';
import {openSqlite} from '@themis/quizs-base/sqlite';
import {join} from 'node:path';
const [mode,directory,rawLimits,id]=process.argv.slice(2);
if(!mode||!directory)throw new Error('Missing test-helper input');
if(mode==='reserve'){
  const store=new SpendBudgetStore(directory,JSON.parse(rawLimits!));
  try{
    try{store.reserve(id!,id!,'7','b'.repeat(64));store.dispatch(id!);console.log(JSON.stringify({admitted:true,id}));}
    catch(error){console.log(JSON.stringify({admitted:false,errorClass:(error as {errorClass?:string}).errorClass??'INTERNAL'}));}
  }finally{store.close();}
}else if(mode==='lock'){
  const db=openSqlite(join(directory,'spend-budget.sqlite'));
  db.exec('BEGIN IMMEDIATE');console.log('LOCKED');
  setTimeout(()=>{db.exec('COMMIT');db.close();console.log('RELEASED');},120);
}else throw new Error('Unknown test-helper mode');
