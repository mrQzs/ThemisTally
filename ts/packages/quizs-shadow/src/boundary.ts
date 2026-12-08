import {immutable,text} from './experiment.ts';
import {canonicalJson} from '@themis/quizs-base/encoding';

export interface CarrierSelection {carrier:string;session:string}
export interface CarrierTerminal extends CarrierSelection {
  turnId:string;terminalEventId:string;outcome:'success'|'failure';
}
export interface BoundaryJournalEntry extends CarrierSelection {
  seq:number;action:'select'|'switch'|'begin'|'complete'|'rollback';turnId:string|null;
  terminalEventId:string|null;outcome:'success'|'failure'|null;
}
export interface BoundarySnapshot extends CarrierSelection {
  role:string;activeTurn:string|null;previous:CarrierSelection|null;journal:BoundaryJournalEntry[];
}

export class CarrierBoundary {
  private state:BoundarySnapshot;
  private turns=new Set<string>();
  private terminals=new Set<string>();

  constructor(input:CarrierSelection&{role:string}) {
    validateSelection(input);text(input.role,'role');
    this.state={...input,activeTurn:null,previous:null,journal:[]};this.record('select');
  }

  static restore(snapshot:BoundarySnapshot):CarrierBoundary {
    if(!snapshot||!Array.isArray(snapshot.journal)||snapshot.journal.length<1||snapshot.journal.length>10000)throw new Error('invalid boundary journal');
    const first=snapshot.journal[0]!;
    if(first.action!=='select')throw new Error('boundary journal must begin with selection');
    const boundary=new CarrierBoundary({role:snapshot.role,carrier:first.carrier,session:first.session});
    for(const entry of snapshot.journal.slice(1)){
      if(entry.action==='switch')boundary.switchTo(entry);
      else if(entry.action==='begin')boundary.begin(entry.turnId!);
      else if(entry.action==='complete')boundary.complete({carrier:entry.carrier,session:entry.session,
        turnId:entry.turnId!,terminalEventId:entry.terminalEventId!,outcome:entry.outcome!});
      else if(entry.action==='rollback')boundary.rollback();
      else throw new Error('invalid boundary journal action');
      if(canonicalJson(boundary.state.journal.at(-1))!==canonicalJson(entry))throw new Error('boundary journal entry mismatch');
    }
    if(canonicalJson(boundary.state)!==canonicalJson(snapshot))throw new Error('boundary journal snapshot mismatch');
    return boundary;
  }

  begin(turnId:string):void {
    this.atBoundary();text(turnId,'turn');
    if(this.turns.has(turnId))throw new Error('duplicate turn');
    this.turns.add(turnId);this.state.activeTurn=turnId;this.record('begin');
  }

  complete(evidence:CarrierTerminal):void {
    text(evidence.terminalEventId,'terminal evidence');
    if(!['success','failure'].includes(evidence.outcome))throw new Error('invalid terminal outcome');
    if(this.state.activeTurn===null)throw new Error('no active turn');
    if(evidence.turnId!==this.state.activeTurn||evidence.carrier!==this.state.carrier||evidence.session!==this.state.session)throw new Error('terminal identity mismatch');
    if(this.terminals.has(evidence.terminalEventId))throw new Error('duplicate terminal evidence');
    this.terminals.add(evidence.terminalEventId);this.record('complete',evidence);this.state.activeTurn=null;
  }

  switchTo(selection:CarrierSelection):void {
    this.atBoundary();validateSelection(selection);
    this.state.previous={carrier:this.state.carrier,session:this.state.session};
    this.state.carrier=selection.carrier;this.state.session=selection.session;this.record('switch');
  }

  rollback():void {
    this.atBoundary();const previous=this.state.previous;
    if(previous===null)throw new Error('no previous carrier/session');
    this.state.carrier=previous.carrier;this.state.session=previous.session;this.state.previous=null;this.record('rollback');
  }

  snapshot():BoundarySnapshot {return immutable(structuredClone(this.state));}

  private atBoundary():void {
    if(this.state.activeTurn!==null)throw new Error('active turn forbids carrier switch');
  }
  private record(action:BoundaryJournalEntry['action'],terminal?:CarrierTerminal):void {
    this.state.journal.push({seq:this.state.journal.length,action,carrier:this.state.carrier,session:this.state.session,
      turnId:this.state.activeTurn,terminalEventId:terminal?.terminalEventId??null,outcome:terminal?.outcome??null});
  }
}

function validateSelection(selection:CarrierSelection):void {
  text(selection.carrier,'carrier');text(selection.session,'session');
}
