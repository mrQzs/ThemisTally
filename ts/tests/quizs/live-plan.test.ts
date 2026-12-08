import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {assertLivePlan,freezeLivePlan,livePlanDigest,budgetLimitsForPlan} from '@themis/quizs-providers/live-plan';
import {sampleLivePlan} from './helpers/live-plan.ts';

test('live plan freezes route, partition, all execution limits and explicit money authorization', ()=>{
  const source=sampleLivePlan(),plan=freezeLivePlan(source);
  assertLivePlan(plan);assert.ok(Object.isFrozen(plan));assert.ok(Object.isFrozen(plan.cache));
  const binding=livePlanDigest(plan);source.max_output_tokens=8;
  assert.notEqual(livePlanDigest(source),binding);assert.equal(plan.max_output_tokens,1024);
  assert.equal(budgetLimitsForPlan(plan).binding_digest,binding);
  assert.equal(budgetLimitsForPlan(plan).max_cost_microusd,null);
  assert.equal(budgetLimitsForPlan(plan).cost_policy,'user_unbounded');
});

test('live plan rejects missing limits, unknown fields, ambiguous cost and unsafe URL shapes', ()=>{
  const valid=sampleLivePlan();
  for(const key of Object.keys(valid)){
    const missing={...valid};delete (missing as Record<string,unknown>)[key];
    assert.throws(()=>assertLivePlan(missing),{errorClass:'LIVE_PLAN'});
  }
  for(const value of [null,[],{...valid,extra:true},{...valid,max_requests:0},{...valid,max_output_tokens:64001},
    {...valid,cost_policy:'bounded_microusd'},{...valid,max_cost_microusd:'0'},
    {...valid,context_limit_tokens:1000001},{...valid,turn_timeout_ms:2147483648},
    {...valid,cache:{...valid.cache,max_ttl_seconds:3600}},
    {...valid,purpose:'qualified',window_policy:'observe_qualification'},
    ...['http://example.com/api','https://user:pass@example.com/api','https://example.com/a?x=y','https://example.com/a#b',
      'https://EXAMPLE.com/api','https://example.com/a/../api','https://example.com/%2fapi'].map(endpoint=>({...valid,endpoint}))]){
    assert.throws(()=>assertLivePlan(value),{errorClass:'LIVE_PLAN'});
  }
});

test('live plan admits up to 512 tool calls per turn, the exec post bound', ()=>{
  assertLivePlan({...sampleLivePlan(),max_tool_calls:512});
  assert.throws(()=>assertLivePlan({...sampleLivePlan(),max_tool_calls:513}),{errorClass:'LIVE_PLAN'});
});

test('live plan expiry and finite monetary mode are explicit', ()=>{
  assert.throws(()=>assertLivePlan({...sampleLivePlan(),expires_at_ms:Date.now()-1}),{errorClass:'LIVE_PLAN_EXPIRED',exitCode:5});
  const bounded={...sampleLivePlan(),cost_policy:'bounded_microusd' as const,max_cost_microusd:'123456789012345678901234567890'};
  assertLivePlan(bounded);assert.equal(budgetLimitsForPlan(bounded).max_cost_microusd,bounded.max_cost_microusd);
  assert.equal(budgetLimitsForPlan(bounded).cost_policy,undefined);
  for(const key of ['endpoint','model','account_partition','credential_ref','max_attempts','max_tool_calls','max_response_bytes','max_object_bytes','queue_timeout_ms']){
    const next=structuredClone(sampleLivePlan()) as unknown as Record<string,unknown>;
    next[key]=typeof next[key]==='number'?(next[key] as number)+1:`${next[key]}x`;
    assert.notEqual(livePlanDigest(next),livePlanDigest(sampleLivePlan()));
  }
});
