import { describe, expect, test } from 'bun:test';

import { digest } from '@themis/quizs-base/encoding';
import { CarrierBoundary } from '@themis/quizs-shadow/boundary';
import {
  approximateRatio,
  compareRatios,
  decimalRatio,
  evaluatePairedRuns,
  interval,
  resampleTaskClusters,
  type OracleAssessment,
  type ShadowRun,
} from '@themis/quizs-shadow/evaluation';
import { assertFrozenPlan, freezeShadowPlan, scheduledPairs, type ShadowPlan } from '@themis/quizs-shadow/experiment';

const h = (label: string) => digest('shadow-unit', label);

function makePlan(phase: 'pilot' | 'formal' = 'formal'): ShadowPlan<1> {
  const budget = {
    maxRequests: 4,
    maxAttempts: 4,
    maxInputBytes: 65_536,
    maxOutputTokens: 4_096,
    maxToolCalls: 16,
    maxResponseBytes: 65_536,
    maxObjectBytes: 262_144,
    contextWindowTokens: 128_000,
    windowPolicy: 'accept_unverified_window' as const,
    deadlineMs: 60_000,
    maxCostMicrounits: '1000000',
  };
  return {
    version: 1,
    phase,
    seed: 42,
    cases: [
      { id: 'c1', taskCluster: 'cluster-1', taskDigest: h('task-1') },
      { id: 'c2', taskCluster: 'cluster-2', taskDigest: h('task-2') },
    ],
    common: {
      role: 'auditor',
      promptDigest: h('prompt'),
      snapshotDigest: h('snapshot'),
      toolsDigest: h('tools'),
      oracleDigest: h('oracle'),
      tools: ['read', 'grep', 'find', 'ls'],
      cacheCondition: 'cold',
    },
    arms: {
      A: {
        carrier: 'baseline',
        endpoint: 'https://example.invalid/v1',
        model: 'model-x',
        thinking: 'high',
        budget,
        runtimeDigest: h('rt-a'),
        binaryDigest: h('bin-a'),
        dependenciesDigest: h('dep-a'),
        profileDigest: h('prof-a'),
      },
      B: {
        carrier: 'candidate',
        endpoint: 'https://example.invalid/v1',
        model: 'model-x',
        thinking: 'high',
        budget,
        runtimeDigest: h('rt-b'),
        binaryDigest: h('bin-b'),
        dependenciesDigest: h('dep-b'),
        profileDigest: h('prof-b'),
      },
    },
    thresholds: {
      minTaskClusters: 2,
      qualityNonInferiorityMargin: 0.1,
      maxLatencyRatio: 1.5,
      maxCostRatio: 1.5,
      confidence: 0.9,
      bootstrapSamples: 100,
      stoppingRule: 'complete_frozen_slice',
    },
  };
}

describe('@themis/quizs-shadow unit suite', () => {
  test('CarrierBoundary enforces turn-boundary switches, rollback, and exact snapshot restoration', () => {
    const boundary = new CarrierBoundary({ role: 'auditor', carrier: 'baseline', session: 'sess-1' });
    boundary.begin('turn-1');
    expect(() => boundary.switchTo({ carrier: 'quizs', session: 'sess-2' })).toThrow(/active turn/);
    boundary.complete({
      carrier: 'baseline',
      session: 'sess-1',
      turnId: 'turn-1',
      terminalEventId: 'ev-1',
      outcome: 'success',
    });

    boundary.switchTo({ carrier: 'quizs', session: 'sess-2' });
    expect(boundary.snapshot().carrier).toBe('quizs');
    boundary.rollback();
    expect(boundary.snapshot().carrier).toBe('baseline');

    const snap = boundary.snapshot();
    const restored = CarrierBoundary.restore(snap);
    expect(restored.snapshot()).toEqual(snap);
  });

  test('freezeShadowPlan, scheduledPairs, exact ratio helpers, and evaluatePairedRuns work deterministically', () => {
    const frozen = freezeShadowPlan(makePlan('formal'));
    expect(() => assertFrozenPlan(frozen)).not.toThrow();

    const pairs = scheduledPairs(frozen);
    expect(pairs).toHaveLength(2);
    expect(pairs).toEqual(scheduledPairs(frozen));

    // Exact decimalRatio / compareRatios / interval / deterministic bootstrap
    const r1 = decimalRatio(1.5);
    const r2 = { numerator: 3n, denominator: 2n };
    expect(compareRatios(r1, r2)).toBe(0);
    expect(approximateRatio(r1)).toBe(1.5);
    expect(interval([1, 2, 3, 4, 5], 0.8, (a, b) => a - b)).toEqual([1, 5]);
    expect(resampleTaskClusters([[1], [2]], 7, 10)).toEqual(resampleTaskClusters([[1], [2]], 7, 10));

    // Build complete passing paired runs -> eligible decision
    const runs: ShadowRun[] = [];
    const assessments: OracleAssessment['assessments'] = [];
    for (const pair of pairs) {
      for (const arm of ['A', 'B'] as const) {
        const outDigest = h(`out-${pair.caseId}-${arm}`);
        runs.push({
          caseId: pair.caseId,
          arm,
          bindingDigest: pair.bindings[arm],
          outcome: 'success',
          durationMs: arm === 'A' ? 1000 : 900,
          outputDigest: outDigest,
          attempts: [
            {
              id: `att-${pair.caseId}-${arm}`,
              outcome: 'success',
              remoteOutcome: 'complete',
              costMicrounits: arm === 'A' ? '1000' : '950',
            },
          ],
        });
        assessments.push({
          caseId: pair.caseId,
          arm,
          outputDigest: outDigest,
          pass: true,
          independentReviewDigest: h(`rev-${pair.caseId}-${arm}`),
        });
      }
    }

    const evaluation = evaluatePairedRuns(frozen, runs, { digest: frozen.plan.common.oracleDigest, assessments });
    expect(evaluation.engineering.complete).toBe(true);
    expect(evaluation.qualityTable).toEqual({ bothPass: 2, onlyA: 0, onlyB: 0, bothFail: 0 });
    expect(evaluation.migration.decision).toBe('eligible');
    expect(evaluation.migration.reasons).toEqual([]);
  });
});
