import { QuizsError } from '@themis/quizs-contracts';
import type { ProviderProfile } from '@themis/quizs-contracts/provider';
import { assertLivePlan, type LivePlan } from './live-plan.ts';
import { assertChatRoute, STEPFUN_ROUTE, type ChatRoute } from './stepfun.ts';
import { DEEPSEEK_ROUTE } from './deepseek.ts';
import { MINIMAX_ROUTE } from './minimax.ts';
import { GLM_ROUTE } from './glm.ts';
import {
  getSubscriptionRoute,
  isSubscriptionProviderId,
  type SubscriptionRouteSpec,
} from './subscription-routes.ts';

const LEGACY_LIVE_PROTOCOLS = new Set(['stepfun.chat.v1', 'deepseek.chat.v1', 'minimax.chat.v1', 'glm.chat.v1']);

export function isSubscriptionProfile(profile: Partial<ProviderProfile> | undefined | null): boolean {
  if (typeof profile?.id !== 'string' || !isSubscriptionProviderId(profile.id)) return false;
  if (typeof profile.protocol === 'string' && LEGACY_LIVE_PROTOCOLS.has(profile.protocol)) return false;
  if (typeof profile.concurrency_scope === 'string' && profile.concurrency_scope.endsWith(':local-authority')) {
    return false;
  }
  return true;
}

export function isSubscriptionRoute(
  profile: Partial<ProviderProfile> | undefined | null,
  plan?: Partial<LivePlan> | undefined | null,
): boolean {
  return (
    isSubscriptionProfile(profile) ||
    (typeof plan?.credential_ref === 'string' && plan.credential_ref.startsWith('quizs:account:'))
  );
}

export function assertSubscriptionRoute(
  profile: ProviderProfile,
  plan: LivePlan,
  now = Date.now(),
): SubscriptionRouteSpec {
  assertLivePlan(plan, now);
  const route = getSubscriptionRoute(profile.id);
  if (!route) {
    throw new QuizsError('ROUTE_BINDING', `Unknown subscription route "${profile.id}"`, 2);
  }
  if (
    profile.test_only ||
    plan.endpoint !== route.endpoint ||
    profile.endpoint !== plan.endpoint ||
    plan.model !== profile.model ||
    profile.concurrency_scope !== route.concurrencyScope
  ) {
    throw new QuizsError('ROUTE_BINDING', 'The subscription route or model changed', 2);
  }
  if (profile.valid_until !== null && now >= Date.parse(profile.valid_until)) {
    throw new QuizsError('PROFILE_EXPIRED', 'Subscription profile verification expired', 2);
  }
  return route;
}

/** The approved profile names its route, which then checks the whole profile and plan, so an unknown id fails there. */
export function liveRoute(profile: ProviderProfile, plan: LivePlan): ChatRoute {
  const route =
    profile?.id === DEEPSEEK_ROUTE.profileId
      ? DEEPSEEK_ROUTE
      : profile?.id === MINIMAX_ROUTE.profileId
        ? MINIMAX_ROUTE
        : profile?.id === GLM_ROUTE.profileId
          ? GLM_ROUTE
          : STEPFUN_ROUTE;
  assertChatRoute(route, profile, plan);
  return route;
}
