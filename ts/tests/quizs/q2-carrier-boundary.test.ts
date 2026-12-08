import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { CarrierBoundary } from '@themis/quizs-shadow/boundary';

test('carrier switches only between terminal-evidenced turns and rollback restores exact old session', ()=>{
  const boundary=new CarrierBoundary({role:'audit-post',carrier:'pi',session:'original-session'});
  boundary.switchTo({carrier:'quizs',session:'shadow-session'});boundary.begin('turn1');
  assert.throws(()=>boundary.rollback(),/active/);assert.throws(()=>boundary.switchTo({carrier:'pi',session:'fresh'}),/active/);
  assert.throws(()=>boundary.complete({turnId:'turn1',carrier:'quizs',session:'other',terminalEventId:'done',outcome:'failure'}),/identity/);
  assert.throws(()=>boundary.complete({turnId:'turn1',carrier:'quizs',session:'shadow-session',terminalEventId:'',outcome:'failure'}),/terminal/);
  boundary.complete({turnId:'turn1',carrier:'quizs',session:'shadow-session',terminalEventId:'done',outcome:'failure'});
  boundary.rollback();const state=boundary.snapshot();assert.equal(state.session,'original-session');assert.equal(state.carrier,'pi');
  assert.equal(state.activeTurn,null);assert.deepEqual(state.journal.map(x=>x.action),['select','switch','begin','complete','rollback']);
});

test('boundary returns immutable copies, refuses elapsed-time evidence and duplicate terminals', ()=>{
  const boundary=new CarrierBoundary({role:'audit-post',carrier:'pi',session:'old'});boundary.begin('t');
  assert.throws(()=>boundary.complete({turnId:'t',carrier:'pi',session:'old',outcome:'timeout'} as never),/terminal/);
  boundary.complete({turnId:'t',carrier:'pi',session:'old',terminalEventId:'e',outcome:'success'});
  assert.throws(()=>boundary.complete({turnId:'t',carrier:'pi',session:'old',terminalEventId:'e',outcome:'success'}),/active/);
  assert.throws(()=>boundary.begin('t'),/duplicate/);
  assert.equal(Object.isFrozen(boundary.snapshot().journal),true);assert.throws(()=>boundary.rollback(),/previous/);
});

test('restore replays the same transition authority and rejects changed journal or previous session', ()=>{
  assert.equal(typeof CarrierBoundary.restore,'function');
  const original=new CarrierBoundary({role:'audit-post',carrier:'pi',session:'p0'});
  original.switchTo({carrier:'quizs',session:'q1'});original.begin('t1');
  const restored=CarrierBoundary.restore(original.snapshot());
  assert.deepEqual(restored.snapshot(),original.snapshot());assert.throws(()=>restored.rollback(),/active/);
  restored.complete({turnId:'t1',carrier:'quizs',session:'q1',terminalEventId:'done1',outcome:'failure'});
  restored.rollback();assert.equal(restored.snapshot().session,'p0');
  const changed=structuredClone(original.snapshot());changed.previous!.session='invented';
  assert.throws(()=>CarrierBoundary.restore(changed),/journal/);
  const changedEntry=structuredClone(original.snapshot());changedEntry.journal[2]!.session='invented';
  assert.throws(()=>CarrierBoundary.restore(changedEntry),/journal/);
});
