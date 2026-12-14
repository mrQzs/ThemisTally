import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILD_ID } from '@themis/quizs-base/build-identity';
import { parseJson } from '@themis/quizs-base/encoding';
import { providerPermitScope } from '@themis/quizs-base/permit-scope';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { QuizsError } from '@themis/quizs-contracts';
import type { ProviderProfile } from '@themis/quizs-contracts/provider';
import type { LivePlan } from './live-plan.ts';
import { assertSubscriptionRoute, isSubscriptionRoute, liveRoute } from './live-route.ts';
import { unsealedQualificationProblem, type QualificationCertificate } from './qualification.ts';

const FILES = ['profile.json', 'plan.json', 'qualification.json'] as const;
const STATES: Record<string, string> = {
  LIVE_PLAN_EXPIRED: 'expired',
  PROFILE_EXPIRED: 'expired',
  QUALIFICATION_EXPIRED: 'expired',
  QUALIFICATION_BUILD: 'build_mismatch',
};

function accountIdFromPlan(plan: LivePlan | undefined): string | undefined {
  if (plan && typeof plan.credential_ref === 'string' && plan.credential_ref.startsWith('quizs:account:')) {
    return plan.credential_ref.slice('quizs:account:'.length);
  }
  return undefined;
}

/** One set of live files, in the layout the renewal runner writes, as a host can judge it without the credential:
 * whether an ordinary worker turn would already refuse it, and the limits that turn would run under. Given the provider state
 * directory the workers share, it also reports how much of the route's permit capacity is taken and how much of that by workers
 * that are gone (the occupation `permits release` reconciles); `permits` is null when the live files cannot name a route. */
export function liveStatus(directory: string, permitStateDir?: string) {
  const { status, profile, plan } = judged(directory);
  if (permitStateDir === undefined) return status;
  return { ...status, permits: profile === null ? null : occupancy(permitStateDir, profile, plan) };
}

function judged(directory: string) {
  const now = Date.now();
  const status = { schema_version: 'quizs.live-status.v1', live_dir: directory, build_id: BUILD_ID, now_ms: now };
  // A file that is absent, unreadable or not JSON counts as missing: a renewal replaces all three.
  const [profile, plan, certificate] = FILES.map((name) => {
    try {
      return parseJson(readFileSync(join(directory, name), 'utf8'));
    } catch {
      return undefined;
    }
  }) as [ProviderProfile | undefined, LivePlan | undefined, QualificationCertificate | undefined];

  if (profile !== undefined && plan !== undefined && isSubscriptionRoute(profile, plan)) {
    let problem: string | null = null;
    try {
      assertSubscriptionRoute(profile, plan, now);
    } catch (error) {
      if (!(error instanceof QuizsError)) throw error;
      problem = error.errorClass;
    }
    if (problem !== null && STATES[problem] !== 'expired') {
      return {
        profile: null,
        plan: undefined,
        status: { ...status, state: 'invalid', problem, missing: [], profile: null, plan: null, certificate: null },
      };
    }
    return {
      profile,
      plan,
      status: {
        ...status,
        state: problem === null ? 'ready' : (STATES[problem] ?? 'invalid'),
        problem,
        missing: [],
        auth_mode: 'subscription',
        profile: {
          id: profile.id,
          revision: profile.revision,
          model: profile.model,
          thinking: profile.thinking,
          valid_until: profile.valid_until,
        },
        plan: {
          plan_id: plan.plan_id,
          purpose: plan.purpose,
          credential_ref: plan.credential_ref,
          expires_at_ms: plan.expires_at_ms,
          max_requests: plan.max_requests,
          max_tool_calls: plan.max_tool_calls,
          max_input_bytes: plan.max_input_bytes,
          max_output_tokens: plan.max_output_tokens,
          turn_timeout_ms: plan.turn_timeout_ms,
          queue_timeout_ms: plan.queue_timeout_ms,
          final_response_policy: plan.final_response_policy ?? null,
        },
        certificate: null,
      },
    };
  }

  const missing = FILES.filter((_name, index) => [profile, plan, certificate][index] === undefined);
  if (profile === undefined || plan === undefined || certificate === undefined) {
    return {
      profile: null,
      plan: undefined,
      status: { ...status, state: 'missing', problem: null, missing, profile: null, plan: null, certificate: null },
    };
  }
  let problem: string | null = null;
  try {
    liveRoute(profile, plan);
  } catch (error) {
    if (!(error instanceof QuizsError)) throw error;
    problem = error.errorClass;
  }
  if (problem !== null && STATES[problem] !== 'expired') {
    return {
      profile: null,
      plan: undefined,
      status: { ...status, state: 'invalid', problem, missing, profile: null, plan: null, certificate: null },
    };
  }
  const unsealed = unsealedQualificationProblem(certificate, profile, plan, now);
  problem = unsealed ?? problem;
  return {
    profile,
    plan,
    status: {
      ...status,
      state: problem === null ? 'ready' : (STATES[problem] ?? 'invalid'),
      problem,
      missing,
      profile: {
        id: profile.id,
        revision: profile.revision,
        model: profile.model,
        thinking: profile.thinking,
        valid_until: profile.valid_until,
      },
      plan: {
        plan_id: plan.plan_id,
        purpose: plan.purpose,
        credential_ref: plan.credential_ref,
        expires_at_ms: plan.expires_at_ms,
        max_requests: plan.max_requests,
        max_tool_calls: plan.max_tool_calls,
        max_input_bytes: plan.max_input_bytes,
        max_output_tokens: plan.max_output_tokens,
        turn_timeout_ms: plan.turn_timeout_ms,
        queue_timeout_ms: plan.queue_timeout_ms,
        final_response_policy: plan.final_response_policy ?? null,
      },
      certificate:
        unsealed === 'QUALIFICATION_SCHEMA'
          ? null
          : {
              issued_at_ms: certificate.issued_at_ms,
              expires_at_ms: certificate.expires_at_ms,
              implementation_digest: certificate.implementation_digest,
              capabilities: certificate.capabilities,
            },
    },
  };
}

// Opening a store creates one: the caller makes sure the directory already holds the workers' store.
function occupancy(stateDir: string, profile: ProviderProfile, plan?: LivePlan) {
  const store = new ProviderPermitStore(stateDir);
  const accountId = accountIdFromPlan(plan);
  try {
    return store.occupancy(
      providerPermitScope({
        id: profile.id,
        concurrency_scope: profile.concurrency_scope,
        ...(accountId ? { account_id: accountId } : {}),
      }),
      profile.concurrency_limit,
    );
  } finally {
    store.close();
  }
}
