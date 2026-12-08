import { canonicalJson } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { UsageObservation, UsageSummary } from '@themis/quizs-contracts';

const fields = ['total_input','cache_read','cache_write','output','reasoning','cost_microusd'] as const;
type Field = typeof fields[number];
type Values = Record<Field, bigint | null>;
const unknownValues = (): Values => Object.fromEntries(fields.map(f=>[f,null])) as Values;
export type UsageBaseline = Pick<UsageObservation,'counter_epoch'> & Partial<Pick<UsageObservation,Field>>;
interface Attempt { observations: Map<string,string>; epoch: string | null; values: Values; baseline:Values; cumulative:Values; gaps:Set<Field> }
function valueOf(field:Field,raw:unknown):bigint|null {
  if(raw===undefined||raw===null)return null;
  if(field==='cost_microusd'?(typeof raw!=='string'||!/^(0|[1-9][0-9]{0,29})$/.test(raw)):
    (typeof raw!=='number'||!Number.isSafeInteger(raw)||raw<0))throw new QuizsError('USAGE_FORMAT','Invalid usage value',4);
  return BigInt(raw as string|number);
}

export class UsageLedger {
  private attempts = new Map<string,Attempt>();
  startAttempt(id: string, baseline?:UsageBaseline|'zero'): void {
    if (this.attempts.has(id)) throw new QuizsError('USAGE_CONFLICT','Duplicate attempt');
    const values=unknownValues();
    for(const field of fields)values[field]=baseline==='zero'?0n:valueOf(field,baseline?.[field]);
    this.attempts.set(id,{observations:new Map(),epoch:baseline && baseline!=='zero'?baseline.counter_epoch:null,
      values:unknownValues(),baseline:values,cumulative:{...values},gaps:new Set()});
  }
  observe(id: string, observation: UsageObservation): void {
    const attempt = this.attempts.get(id);
    if (!attempt) throw new QuizsError('USAGE_CONFLICT','Unknown attempt');
    const body = canonicalJson(observation);
    const old = attempt.observations.get(observation.observation_id);
    if (old !== undefined) {
      if (old !== body) throw new QuizsError('USAGE_CONFLICT','Usage observation conflict');
      return;
    }
    if (attempt.epoch !== null && attempt.epoch !== observation.counter_epoch) {
      throw new QuizsError('USAGE_RESET','Counter epoch changed; explicit reconciliation required');
    }
    const next = {...attempt.values};
    const cumulative={...attempt.cumulative};
    const gaps=new Set(attempt.gaps);
    for (const field of fields) {
      const value=valueOf(field,observation[field]);
      if(value===null){
        if(observation.mode==='delta'){gaps.add(field);next[field]=null;}
        continue;
      }
      const previous = next[field];
      if (observation.mode === 'delta') next[field] = gaps.has(field)?null:(previous ?? 0n) + value;
      else if(observation.mode==='cumulative'){
        if(cumulative[field]!==null && value<cumulative[field]!)throw new QuizsError('USAGE_RESET','Counter reset within epoch');
        cumulative[field]=value;
        next[field]=attempt.baseline[field]===null?null:value-attempt.baseline[field]!;
        if(previous!==null&&next[field]!==null&&next[field]!<previous)throw new QuizsError('USAGE_RESET','Counter reset within epoch');
        if(next[field]===null)gaps.add(field);
        else gaps.delete(field);
      }
      else {
        if (previous !== null && value < previous) throw new QuizsError('USAGE_RESET','Counter reset within epoch');
        next[field] = value;
        gaps.delete(field);
      }
    }
    if (next.total_input !== null && next.cache_read !== null && next.cache_read > next.total_input) {
      throw new QuizsError('USAGE_FORMAT','Cache read exceeds total input',4);
    }
    if (next.total_input !== null && next.cache_write !== null && next.cache_write > next.total_input) {
      throw new QuizsError('USAGE_FORMAT','Cache write exceeds total input',4);
    }
    if (next.output !== null && next.reasoning !== null && next.reasoning > next.output) {
      throw new QuizsError('USAGE_FORMAT','Reasoning subset exceeds output',4);
    }
    attempt.epoch = observation.counter_epoch;
    attempt.values = next;
    attempt.cumulative=cumulative;
    attempt.gaps=gaps;
    attempt.observations.set(observation.observation_id,body);
  }
  snapshot(): UsageSummary {
    const attempts = [...this.attempts.values()];
    const sum = (field:Field): bigint | null => {
      if (attempts.some(a=>a.values[field] === null)) return null;
      return attempts.reduce((total,a)=>total + a.values[field]!,0n);
    };
    const tokens = (field:Field): number | null => {
      const total = sum(field);
      if (total !== null && total > BigInt(Number.MAX_SAFE_INTEGER)) throw new QuizsError('USAGE_OVERFLOW','Usage exceeds integer range');
      return total === null ? null : Number(total);
    };
    const cost = sum('cost_microusd');
    return {total_input:tokens('total_input'),cache_read:tokens('cache_read'),cache_write:tokens('cache_write'),
      output:tokens('output'),reasoning:tokens('reasoning'),cost_microusd:cost?.toString() ?? null,
      cost_source:cost === null ? 'unknown':'simulated',currency:'USD',
      unknown_attempts:attempts.filter(a=>a.values.cost_microusd === null).length};
  }
}
