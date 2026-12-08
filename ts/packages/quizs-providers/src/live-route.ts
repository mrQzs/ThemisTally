import type {ProviderProfile} from '@themis/quizs-contracts/provider';
import type {LivePlan} from './live-plan.ts';
import {assertChatRoute,STEPFUN_ROUTE} from './stepfun.ts';
import type {ChatRoute} from './stepfun.ts';
import {DEEPSEEK_ROUTE} from './deepseek.ts';
import {MINIMAX_ROUTE} from './minimax.ts';
import {GLM_ROUTE} from './glm.ts';

/** The approved profile names its route, which then checks the whole profile and plan, so an unknown id fails there. */
export function liveRoute(profile:ProviderProfile,plan:LivePlan):ChatRoute {
  const route=profile?.id===DEEPSEEK_ROUTE.profileId?DEEPSEEK_ROUTE:profile?.id===MINIMAX_ROUTE.profileId?MINIMAX_ROUTE:
    profile?.id===GLM_ROUTE.profileId?GLM_ROUTE:STEPFUN_ROUTE;
  assertChatRoute(route,profile,plan);return route;
}
