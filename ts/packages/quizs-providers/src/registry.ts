import {
  canonicalRuntimeProviderId,
  resolveAccountProviderId,
} from '@themis/quizs-auth/account-registry';
import type { ProviderProfile } from '@themis/quizs-contracts/provider';
import { makeStepFunProfile } from './stepfun.ts';
import { makeDeepSeekProfile } from './deepseek.ts';
import { makeMiniMaxProfile } from './minimax.ts';
import { makeGlmProfile } from './glm.ts';
import { isKnownSubscriptionModel, isSubscriptionProviderId, SUBSCRIPTION_ROUTES } from './subscription-routes.ts';

/** The approved live routes as a host lists them before any credential exists. Each entry comes from the route's own
 * profile builder, so the list cannot drift from what qualification binds. The verification dates and the account
 * partition belong to one credential, not to the registry, and are left out. */
export function listProviders() {
  const nominal = { verifiedAt: '2026-01-01T00:00:00.000Z', validUntil: '2026-01-02T00:00:00.000Z' };
  const routes: [string, ProviderProfile, string][] = [
    ['stepfun', makeStepFunProfile({ accountPartition: '0'.repeat(64), ...nominal }), 'import-stepfun-env'],
    ['deepseek', makeDeepSeekProfile(nominal), 'import-deepseek-env'],
    ['minimax', makeMiniMaxProfile(nominal), 'import-minimax-env'],
    ['glm', makeGlmProfile(nominal), 'import-glm-env'],
  ];
  return routes.map(([provider, profile, credentialImport]) => ({
    provider,
    id: profile.id,
    revision: profile.revision,
    model: profile.model,
    endpoint: profile.endpoint,
    protocol: profile.protocol,
    policy_status: profile.policy_status,
    thinking: profile.thinking,
    context_limit_tokens: profile.context_limit_tokens,
    output_limit_tokens: profile.output_limit_tokens,
    billing: profile.billing,
    pricing: profile.pricing,
    concurrency_limit: profile.concurrency_limit,
    credential_import: credentialImport,
  }));
}

export function listSubscriptionProviders() {
  return Object.values(SUBSCRIPTION_ROUTES).map((route) => ({
    provider: route.provider,
    id: route.profileId,
    auth_mode: 'subscription' as const,
    models: route.defaultModels,
    endpoint: route.endpoint,
    protocol: route.protocol,
    thinking: route.thinking,
    context_limit_tokens: route.contextLimitTokens,
    output_limit_tokens: route.outputLimitTokens,
    concurrency_limit: route.defaultConcurrencyLimit,
    queue_timeout_ms: route.defaultQueueTimeoutMs,
  }));
}

export function listAccountRouteProviders() {
  return listSubscriptionProviders();
}

export function listAllProviders() {
  return {
    api_providers: listProviders(),
    subscription_providers: listSubscriptionProviders(),
  };
}

export function isKnownProviderId(id: string): boolean {
  if (resolveAccountProviderId(id) !== null) return true;
  const canonical = canonicalRuntimeProviderId(id);
  if (isSubscriptionProviderId(canonical)) return true;
  return listProviders().some((p) => p.provider === canonical || p.id === id || p.id === canonical);
}

export function isKnownModelId(model: string): boolean {
  if (isKnownSubscriptionModel(model)) return true;
  return listProviders().some((p) => p.model === model);
}
