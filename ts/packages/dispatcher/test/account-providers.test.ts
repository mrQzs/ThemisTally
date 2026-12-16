import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ALL_ACCOUNT_PROVIDER_IDS } from "@themis/quizs-auth/account-registry";
import { SUBSCRIPTION_ROUTES } from "@themis/quizs-providers/subscription-routes";
import {
  buildQuizsProviderBundle,
  isSubscriptionRouteProvider,
  resolveSubscriptionRouteProvider,
} from "../src/quizs.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempMailbox(): string {
  const dir = mkdtempSync(join(tmpdir(), "tt-disp-providers-"));
  tempDirs.push(dir);
  return dir;
}

function seedLegacyLiveFiles(mailbox: string, provider: string, profileId: string): void {
  const dir = join(mailbox, "quizs-live", provider);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plan.json"), JSON.stringify({ plan_id: `plan-${provider}` }), "utf8");
  writeFileSync(join(dir, "profile.json"), JSON.stringify({ id: profileId, model: "m1" }), "utf8");
  writeFileSync(join(dir, "qualification.json"), JSON.stringify({ schema_version: "1.0" }), "utf8");
}

describe("Dispatcher 14-provider account routing & legacy live backward compatibility", () => {
  test("legacy API providers without account keep mode='live' static quizs-live/ path", () => {
    const mailbox = makeTempMailbox();
    const legacy: Array<[string, string]> = [
      ["deepseek", "deepseek-api"],
      ["stepfun", "stepfun-cn-step-plan"],
      ["minimax", "minimax-m-plan"],
      ["glm", "glm-coding-plan"],
    ];
    for (const [provider, profileId] of legacy) {
      expect(isSubscriptionRouteProvider(provider, null)).toBe(false);
      expect(isSubscriptionRouteProvider(provider, undefined)).toBe(false);
      expect(isSubscriptionRouteProvider(provider, "   ")).toBe(false);

      seedLegacyLiveFiles(mailbox, provider, profileId);
      const bundle = buildQuizsProviderBundle(mailbox, provider);
      expect(bundle.mode).toBe("live");
      expect((bundle.provider_profile as Record<string, unknown>)["id"]).toBe(profileId);
    }
  });

  test("legacy API providers WITH bound account route through account vault with resolved *-api provider", () => {
    const mailbox = makeTempMailbox();
    const cases: Array<[string, string, string]> = [
      ["deepseek", "deepseek-api", "acct-ds"],
      ["stepfun", "stepfun-api", "acct-sf"],
      ["minimax", "minimax-api", "acct-mm"],
      ["glm", "glm-api", "acct-glm"],
    ];
    for (const [legacyProv, resolvedId, accountId] of cases) {
      expect(isSubscriptionRouteProvider(legacyProv, accountId)).toBe(true);
      expect(resolveSubscriptionRouteProvider(legacyProv)).toBe(resolvedId);

      const bundle = buildQuizsProviderBundle(mailbox, legacyProv, null, null, { account: accountId });
      expect(bundle.mode).toBe("subscription");
      expect(bundle.account_id).toBe(accountId);
      expect((bundle.live_plan as Record<string, unknown>)["credential_ref"]).toBe(`quizs:account:${accountId}`);
      expect((bundle.provider_profile as Record<string, unknown>)["id"]).toBe(resolvedId);
      expect((bundle.live_plan as Record<string, unknown>)["endpoint"]).toBe(SUBSCRIPTION_ROUTES[resolvedId as keyof typeof SUBSCRIPTION_ROUTES].endpoint);
    }
  });

  test("all 14 AccountProviderIds route through account bundle even without explicit account", () => {
    const mailbox = makeTempMailbox();
    expect(ALL_ACCOUNT_PROVIDER_IDS).toHaveLength(14);
    for (const providerId of ALL_ACCOUNT_PROVIDER_IDS) {
      expect(isSubscriptionRouteProvider(providerId, null)).toBe(true);
      expect(resolveSubscriptionRouteProvider(providerId)).toBe(providerId);

      const bundle = buildQuizsProviderBundle(mailbox, providerId);
      expect(bundle.mode).toBe("subscription");
      expect(bundle.account_id).toBe(`${providerId}-default`);
      expect((bundle.live_plan as Record<string, unknown>)["credential_ref"]).toBe(`quizs:account:${providerId}-default`);
      expect((bundle.provider_profile as Record<string, unknown>)["id"]).toBe(providerId);
      expect((bundle.live_plan as Record<string, unknown>)["endpoint"]).toBe(SUBSCRIPTION_ROUTES[providerId].endpoint);
    }
  });

  test("openai and anthropic short aliases route through openai-api and anthropic-api account bundles", () => {
    const mailbox = makeTempMailbox();
    for (const [alias, expected] of [
      ["openai", "openai-api"],
      ["anthropic", "anthropic-api"],
    ] as const) {
      expect(isSubscriptionRouteProvider(alias, null)).toBe(true);
      expect(resolveSubscriptionRouteProvider(alias)).toBe(expected);
      const bundle = buildQuizsProviderBundle(mailbox, alias);
      expect(bundle.mode).toBe("subscription");
      expect(bundle.account_id).toBe(`${expected}-default`);
      expect((bundle.provider_profile as Record<string, unknown>)["id"]).toBe(expected);
    }
  });
});
