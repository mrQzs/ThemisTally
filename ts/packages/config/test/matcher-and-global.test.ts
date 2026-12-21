import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { PyOut } from "@themis/base/pyfmt";
import { initFileAttributes } from "@themis/base/native";
import { runConfig } from "@themis/config/cli";
import {
  GLOBAL_CONFIG_NAME,
  GLOBAL_LOCAL_NAME,
  globalLayout,
  hasGlobalCustomizations,
  mergeGlobalConfigObjects,
  mergeGlobalIntoRepo,
  resolveConfigTarget,
} from "@themis/config/global-store";
import {
  ALL_MATCH_TARGETS,
  CAPABILITY_DIMENSIONS,
  DEFAULT_MATCH_ANSWERS,
  MATCH_QUESTIONNAIRE,
  type CandidateProfile,
  type MatchAnswers,
  applyMatchRecommendationsToConfig,
  classifyProfilePool,
  computeAdjustedWeights,
  extractCandidateProfilesFromConfig,
  lookupModelCapabilities,
  parseMatchAnswers,
  recommendModels,
  recommendThinkingForTarget,
  supportedThinkingForCandidate,
} from "@themis/config/matcher";
import {
  DEFAULT_API_KEY_ENV,
  THEMIS_API_KEY_ENV,
  defaultDecisionsApiKeyEnv,
  settingsFromConfig,
} from "@themis/config/decisions";
import {
  HUB_POSTS,
  HUB_TURN_LIMITS,
  QUIZS_DRAFT_TOOLS,
  ROLES,
  configErrors,
  hubBinding,
  hubSide,
} from "@themis/config/roles-check";
import { GLOBAL_MODE_SKIP_GIT_NOTE, readLocal, runtimeCommand } from "@themis/config/roles-local";
import { loadConfig, worktreeRoot } from "@themis/config/validate";

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const REPO_ROOT = resolve(HERE, "../../../..");
const THEMIS_CLI_ENTRY = resolve(REPO_ROOT, "ts/packages/cli/src/main.ts");

function initTempGitRepo(baseDir: string, name = "repo"): string {
  const repoDir = join(baseDir, name);
  mkdirSync(repoDir, { recursive: true });
  for (const args of [
    ["init", "-q", repoDir],
    ["-C", repoDir, "config", "user.email", "test@example.invalid"],
    ["-C", repoDir, "config", "user.name", "Tester"],
  ]) {
    const res = spawnSync("git", args, { encoding: "utf8", windowsHide: true });
    if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  writeFileSync(join(repoDir, "README.md"), "# temp repo\n", "utf8");
  spawnSync("git", ["-C", repoDir, "add", "README.md"], { encoding: "utf8", windowsHide: true });
  const commit = spawnSync("git", ["-C", repoDir, "commit", "-q", "-m", "init"], { encoding: "utf8", windowsHide: true });
  if (commit.status !== 0) throw new Error(`git commit failed: ${commit.stderr}`);
  return repoDir;
}

function makeIsolatedEnv(configHome: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    THEMIS_CONFIG_HOME: configHome,
    THEMIS_VAULT_BACKEND: "file",
    THEMIS_OAUTH_STUB: "1",
  };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

function runThemisCli(
  args: string[],
  options: { cwd?: string; env: NodeJS.ProcessEnv; timeoutMs?: number },
): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [THEMIS_CLI_ENTRY, ...args], {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env,
    encoding: "utf8",
    timeout: options.timeoutMs ?? 20_000,
    windowsHide: true,
  });
  return { status: res.status, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

async function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of prev.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe("M2 R2/R3/R4 Acceptance: Single-Model Reuse, Weighted Matcher & Repo-Global Order Freedom", () => {
  test("R2: Single profile/model/subscription account reused across all 6 Hub posts + roles without uniqueness restrictions", () => {
    const tmp = mkdtempSync(join(tmpdir(), "themis-m2-r2-"));
    try {
      const configHome = join(tmp, "config-home");
      const repo = initTempGitRepo(tmp, "repo-r2");
      const env = makeIsolatedEnv(configHome);

      // Install into repo first, then login a single subscription account and configure 1 profile
      const installRes = runThemisCli(["install", repo], { env });
      expect(installRes.status, installRes.stderr).toBe(0);

      const loginRes = runThemisCli(
        ["auth", "login", "--provider", "claude-sub", "--account", "shared-claude", "--json"],
        { cwd: repo, env },
      );
      expect(loginRes.status, loginRes.stderr).toBe(0);

      const addRuntime = runThemisCli(
        ["--repo", repo, "config", "runtime", "add", "quizs-sub", "--adapter", "quizs"],
        { cwd: repo, env },
      );
      expect(addRuntime.status, addRuntime.stderr).toBe(0);

      const addProfile = runThemisCli(
        [
          "--repo",
          repo,
          "config",
          "profile",
          "add",
          "single-claude",
          "--runtime",
          "quizs-sub",
          "--model",
          "claude-sub/claude-sonnet-4-20250514",
          "--account",
          "shared-claude",
          "--thinking",
          "high",
        ],
        { cwd: repo, env },
      );
      expect(addProfile.status, addProfile.stderr).toBe(0);

      // Apply single profile to all 6 Hub posts + roles.execution (preserving non-headless defaults)
      const applyDefault = runThemisCli(
        ["--repo", repo, "config", "role", "apply-all", "--profile", "single-claude", "--json"],
        { cwd: repo, env },
      );
      expect(applyDefault.status, applyDefault.stderr).toBe(0);
      const applyDefaultJson = JSON.parse(applyDefault.stdout) as {
        ok: boolean;
        profile: string;
        updated_targets: string[];
        warnings: string[];
      };
      expect(applyDefaultJson.ok).toBe(true);
      expect(applyDefaultJson.profile).toBe("single-claude");
      expect(applyDefaultJson.updated_targets).toEqual([
        "hub_roles.coordinator",
        "hub_roles.planner",
        "hub_roles.contract",
        "hub_roles.gate",
        "hub_roles.audit",
        "hub_roles.exec",
        "roles.execution",
      ]);
      // Non-blocking warning when contract & audit share model/account
      expect(applyDefaultJson.warnings.length).toBe(1);
      expect(applyDefaultJson.warnings[0]).toContain("照样生效");
      expect(applyDefaultJson.warnings[0]).toContain("shared-claude");

      // Set per-post thinking overrides and confirm hub set on contract/audit emits non-blocking WARN
      const hubCoord = runThemisCli(
        ["--repo", repo, "config", "hub", "set", "coordinator", "single-claude", "--thinking", "low"],
        { cwd: repo, env },
      );
      expect(hubCoord.status, hubCoord.stderr).toBe(0);

      const hubAudit = runThemisCli(
        ["--repo", repo, "config", "hub", "set", "audit", "single-claude", "--thinking", "max"],
        { cwd: repo, env },
      );
      expect(hubAudit.status, hubAudit.stderr).toBe(0);
      expect(hubAudit.stdout).toContain("WARN");
      expect(hubAudit.stdout).toContain("照样生效");

      const hubGate = runThemisCli(
        ["--repo", repo, "config", "hub", "set", "gate", "single-claude", "--thinking", "medium"],
        { cwd: repo, env },
      );
      expect(hubGate.status, hubGate.stderr).toBe(0);

      // Config validate passes with 0 errors
      const validateRes = runThemisCli(["--repo", repo, "config", "validate", "--json"], { cwd: repo, env });
      expect(validateRes.status, validateRes.stderr).toBe(0);
      expect(JSON.parse(validateRes.stdout)).toMatchObject({ valid: true, errors: [], mode: "repo" });

      // Hub show reports all 6 posts sharing single-claude & shared-claude with per-post thinking preserved
      const hubShowRes = runThemisCli(["--repo", repo, "config", "hub", "show", "--json"], { cwd: repo, env });
      expect(hubShowRes.status, hubShowRes.stderr).toBe(0);
      const hubPosts = (JSON.parse(hubShowRes.stdout) as { posts: Array<Record<string, unknown>> }).posts;
      expect(hubPosts.map((p) => p["post"])).toEqual(HUB_POSTS);
      const byPost = new Map(hubPosts.map((p) => [String(p["post"]), p]));
      for (const post of HUB_POSTS) {
        const row = byPost.get(post)!;
        expect(row["source"]).toBe("config");
        expect(row["profile"]).toBe("single-claude");
        expect(row["provider"]).toBe("claude-sub");
        expect(row["model"]).toBe("claude-sonnet-4-20250514");
        expect(row["account"]).toBe("shared-claude");
      }
      expect(byPost.get("coordinator")!["thinking"]).toBe("low");
      expect(byPost.get("audit")!["thinking"]).toBe("max");
      expect(byPost.get("gate")!["thinking"]).toBe("medium");

      // Re-running apply-all without thinking flag preserves existing per-post thinking overrides
      const applyAllDispatcher = runThemisCli(
        ["--repo", repo, "config", "role", "apply-all", "--profile", "single-claude", "--include-all-dispatcher", "--json"],
        { cwd: repo, env },
      );
      expect(applyAllDispatcher.status, applyAllDispatcher.stderr).toBe(0);
      const allData = JSON.parse(applyAllDispatcher.stdout) as { updated_targets: string[] };
      for (const r of ROLES) {
        expect(allData.updated_targets).toContain(`roles.${r}`);
      }

      const roleShowRes = runThemisCli(["--repo", repo, "config", "role", "show", "--json"], { cwd: repo, env });
      expect(roleShowRes.status, roleShowRes.stderr).toBe(0);
      const rolesRows = (JSON.parse(roleShowRes.stdout) as { roles: Array<Record<string, unknown>> }).roles;
      for (const row of rolesRows) {
        expect(row["profile"]).toBe("single-claude");
        expect(row["provider"]).toBe("claude-sub");
        expect(row["model"]).toBe("claude-sonnet-4-20250514");
        expect(row["account"]).toBe("shared-claude");
      }

      // Per-post thinking survived apply-all
      const parsedCfg = loadConfig({ root: repo, agentDir: join(repo, ".agent") });
      expect(configErrors(parsedCfg)).toEqual([]);
      expect(hubBinding(parsedCfg, "coordinator")?.get("thinking")).toBe("low");
      expect(hubBinding(parsedCfg, "audit")?.get("thinking")).toBe("max");
      expect(hubSide(parsedCfg, "contract").get("account")).toBe("shared-claude");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);

  test("R3a: MATCH_QUESTIONNAIRE & recommendModels match hand-computed SPEC §4.1–§4.4 formulas, bonuses, tie-breakers & thinking rules", () => {
    expect(MATCH_QUESTIONNAIRE.map((q) => q.code)).toEqual(["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"]);
    expect(parseMatchAnswers(undefined)).toEqual(DEFAULT_MATCH_ANSWERS);
    expect(() => parseMatchAnswers({ project_focus: "invalid_choice" })).toThrow();

    const pool: CandidateProfile[] = [
      {
        id: "p-opus",
        runtime: "quizs-sub",
        adapter: "quizs",
        provider: "claude-sub",
        model: "claude-opus-4-20250514",
        account: "acct-claude",
        credentialReady: true,
      },
      {
        id: "p-codex",
        runtime: "quizs-sub",
        adapter: "quizs",
        provider: "codex-sub",
        model: "gpt-5-codex",
        account: "acct-codex",
        credentialReady: true,
      },
      {
        id: "p-haiku",
        runtime: "quizs-sub",
        adapter: "quizs",
        provider: "claude-sub",
        model: "claude-haiku-4-5-20251001",
        account: "acct-claude",
        credentialReady: true,
      },
      {
        id: "p-deepseek",
        runtime: "quizs-api",
        adapter: "quizs",
        provider: "deepseek",
        model: "deepseek-flash",
        credential_env: ["DEEPSEEK_API_KEY"],
        credentialReady: true,
      },
    ];

    // Case A: greenfield_arch + large_monorepo + quality_first + prefer_specialized_when_available
    const answersA: MatchAnswers = {
      project_focus: "greenfield_arch",
      codebase_scale: "large_monorepo",
      verification_strictness: "balanced",
      quota_sensitivity: "quality_first",
      execution_autonomy: "autonomous_multi_file",
      latency_tolerance: "standard",
      reuse_preference: "prefer_specialized_when_available",
      pool_filter: "all_configured",
    };
    const resA = recommendModels(pool, answersA);

    // Hand-computed hub.planner weights: [0.60, 0.25, 0.10, 0, 0.40] / 1.35
    const plannerWeights = computeAdjustedWeights("hub.planner", answersA);
    expect(plannerWeights.architecture_planning).toBeCloseTo(0.6 / 1.35, 6);
    expect(plannerWeights.contract_rigor).toBeCloseTo(0.25 / 1.35, 6);
    expect(plannerWeights.code_execution).toBeCloseTo(0.1 / 1.35, 6);
    expect(plannerWeights.latency_economy).toBe(0); // clamped from -0.05
    expect(plannerWeights.context_depth).toBeCloseTo(0.4 / 1.35, 6);

    const plannerRec = resA.recommendations.find((r) => r.target === "hub.planner")!;
    expect(plannerRec.primaryDimension).toBe("architecture_planning");
    expect(plannerRec.recommendedProfile).toBe("p-opus");
    expect(plannerRec.candidates.map((c) => c.profileId)).toEqual(["p-opus", "p-codex", "p-deepseek", "p-haiku"]);
    expect(plannerRec.candidates[0]!.score).toBe(9.6148);
    expect(plannerRec.candidates[1]!.score).toBe(8.8148);
    expect(plannerRec.candidates[2]!.score).toBe(7.5741);
    expect(plannerRec.candidates[3]!.score).toBe(6.9704);

    // Hand-computed hub.exec weights: [0.10, 0.15, 0.60, 0.15, 0.35] / 1.35 -> p-codex wins (8.9704 > 8.7556)
    const execRec = resA.recommendations.find((r) => r.target === "hub.exec")!;
    expect(resA.execAnchorProfile).toBe("p-codex");
    expect(execRec.recommendedProfile).toBe("p-codex");
    expect(execRec.candidates[0]!.score).toBe(8.9704);

    // Case B: bugfix_maintenance + small + fast_iteration + quota_saver + guided_small_steps + low_latency
    const answersB: MatchAnswers = {
      project_focus: "bugfix_maintenance",
      codebase_scale: "small",
      verification_strictness: "fast_iteration",
      quota_sensitivity: "quota_saver",
      execution_autonomy: "guided_small_steps",
      latency_tolerance: "low_latency",
      reuse_preference: "prefer_specialized_when_available",
      pool_filter: "all_configured",
    };
    const resB = recommendModels(pool, answersB);
    const gateRecB = resB.recommendations.find((r) => r.target === "hub.gate")!;
    // Hand-computed hub.gate weights: [0.10, 0.40, 0.25, 0.83, 0.10] / 1.68
    // deepseek dot = (0.74+3.00+1.975+7.636+0.78)/1.68 = 8.4113
    // haiku dot    = (0.66+2.80+1.850+7.968+0.74)/1.68 = 8.3440
    expect(gateRecB.primaryDimension).toBe("latency_economy");
    expect(gateRecB.recommendedProfile).toBe("p-deepseek");
    expect(gateRecB.candidates[0]!.score).toBe(8.4113);
    expect(gateRecB.candidates[1]!.profileId).toBe("p-haiku");
    expect(gateRecB.candidates[1]!.score).toBe(8.344);
    expect(recommendThinkingForTarget("hub.coordinator", answersB)).toBe("low");
    expect(recommendThinkingForTarget("hub.gate", answersB)).toBe("low");
    expect(recommendThinkingForTarget("hub.exec", answersB)).toBe("low");
    expect(recommendThinkingForTarget("roles.scheduler_agent", answersB)).toBe("low");

    // Case C: security_compliance + strict_contract_audit + deep_review_ok + allow_single_model + subscription_only
    const answersC: MatchAnswers = {
      project_focus: "security_compliance",
      codebase_scale: "large_monorepo",
      verification_strictness: "strict_contract_audit",
      quota_sensitivity: "quality_first",
      execution_autonomy: "autonomous_multi_file",
      latency_tolerance: "deep_review_ok",
      reuse_preference: "allow_single_model",
      pool_filter: "subscription_only",
    };
    const resC = recommendModels(pool, answersC);
    const execC = resC.recommendations.find((r) => r.target === "hub.exec")!;
    const auditC = resC.recommendations.find((r) => r.target === "hub.audit")!;
    expect(resC.execAnchorProfile).toBe("p-codex");
    // hub.exec gets +1.50 subscription bonus (no +0.35 reuse bonus on itself)
    expect(execC.candidates[0]!.bonus).toBe(1.5);
    // Non-hub.exec target gives p-codex both +1.50 pool bonus and +0.35 reuse bonus = +1.85
    const codexOnAudit = auditC.candidates.find((c) => c.profileId === "p-codex")!;
    expect(codexOnAudit.bonus).toBe(1.85);
    const deepseekOnAudit = auditC.candidates.find((c) => c.profileId === "p-deepseek")!;
    expect(deepseekOnAudit.bonus).toBe(0);
    // Thinking step-ups
    expect(recommendThinkingForTarget("hub.planner", answersC)).toBe("max");
    expect(recommendThinkingForTarget("hub.contract", answersC)).toBe("max");
    expect(recommendThinkingForTarget("hub.audit", answersC)).toBe("max");
    expect(recommendThinkingForTarget("roles.contract", answersC)).toBe("max");

    // Case D: api_only pool filter gives +1.50 bonus to API candidates
    const resD = recommendModels(pool, { ...answersA, pool_filter: "api_only" });
    const execD = resD.recommendations.find((r) => r.target === "hub.exec")!;
    expect(execD.recommendedProfile).toBe("p-deepseek");
    expect(execD.candidates[0]!.bonus).toBe(1.5);
    expect(classifyProfilePool(pool[0]!)).toBe("subscription");
    expect(classifyProfilePool(pool[3]!)).toBe("api");

    // Case E: 3-step deterministic tie-breakers (primaryDim -> credentialReady -> lexicographical profileId)
    const tiePool: CandidateProfile[] = [
      {
        id: "z-ready",
        runtime: "quizs-sub",
        adapter: "quizs",
        provider: "claude-sub",
        model: "claude-sonnet-4-20250514",
        account: "acct-1",
        credentialReady: true,
      },
      {
        id: "a-unready",
        runtime: "quizs-sub",
        adapter: "quizs",
        provider: "claude-sub",
        model: "claude-sonnet-4-20250514",
        credentialReady: false,
      },
      {
        id: "m-ready",
        runtime: "quizs-sub",
        adapter: "quizs",
        provider: "claude-sub",
        model: "claude-sonnet-4-20250514",
        account: "acct-2",
        credentialReady: true,
      },
    ];
    const tieRes = recommendModels(tiePool, DEFAULT_MATCH_ANSWERS);
    const tieRanked = tieRes.recommendations.find((r) => r.target === "hub.exec")!.candidates.map((c) => c.profileId);
    // All 3 have identical capability vector; credentialReady=true beats false; m-ready < z-ready lexicographically
    expect(tieRanked).toEqual(["m-ready", "z-ready", "a-unready"]);

    // Case F: Single-profile fallback recommends that single profile across all non-preserved targets
    const singleRes = recommendModels([pool[1]!], answersC);
    for (const rec of singleRes.recommendations) {
      if (rec.preserved) {
        expect(rec.recommendedProfile).toBeNull();
      } else {
        expect(rec.recommendedProfile).toBe("p-codex");
      }
    }

    // Verify unknown model uses fallback vector [6,6,6,6,6] and longest-prefix matching works
    expect(lookupModelCapabilities("unknown-custom-model").pattern).toBe("*");
    expect(lookupModelCapabilities("unknown-custom-model").capabilities[CAPABILITY_DIMENSIONS[0]!]).toBe(6);
    expect(lookupModelCapabilities("deepseek-reasoner-v2").pattern).toBe("deepseek-reasoner");
  });

  test("R3b: applyMatchRecommendationsToConfig & config role match CLI preserve default non-headless modes unless includeAllDispatcher=true", () => {
    const tmp = mkdtempSync(join(tmpdir(), "themis-m2-r3-cli-"));
    try {
      const configHome = join(tmp, "config-home");
      const repo = initTempGitRepo(tmp, "repo-r3");
      const env = makeIsolatedEnv(configHome);

      expect(runThemisCli(["install", repo], { env }).status).toBe(0);
      expect(
        runThemisCli(["auth", "login", "--provider", "claude-sub", "--account", "acct-claude", "--json"], { env }).status,
      ).toBe(0);
      expect(
        runThemisCli(["--repo", repo, "config", "runtime", "add", "quizs-sub", "--adapter", "quizs"], { env }).status,
      ).toBe(0);
      expect(
        runThemisCli(
          [
            "--repo",
            repo,
            "config",
            "profile",
            "add",
            "sub-opus",
            "--runtime",
            "quizs-sub",
            "--model",
            "claude-sub/claude-opus-4-20250514",
            "--account",
            "acct-claude",
          ],
          { env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(
          [
            "--repo",
            repo,
            "config",
            "profile",
            "add",
            "sub-codex",
            "--runtime",
            "quizs-sub",
            "--model",
            "codex-sub/gpt-5-codex",
            "--account",
            "acct-claude",
          ],
          { env },
        ).status,
      ).toBe(0);

      // Set scheduler_agent cadence_seconds before applying with includeAllDispatcher to verify preservation
      const cfgBefore = loadConfig({ root: repo, agentDir: join(repo, ".agent") });
      const candidates = extractCandidateProfilesFromConfig(cfgBefore);
      expect(candidates.map((c) => c.id)).toContain("sub-codex");
      expect(candidates.map((c) => c.id)).toContain("sub-opus");
      expect(classifyProfilePool(candidates.find((c) => c.id === "sub-codex")!)).toBe("subscription");
      expect(classifyProfilePool(candidates.find((c) => c.id === "sub-opus")!)).toBe("subscription");

      // Preview CLI (non-mutating)
      const answersFile = join(tmp, "answers.json");
      writeFileSync(
        answersFile,
        JSON.stringify({
          project_focus: "greenfield_arch",
          codebase_scale: "large_monorepo",
          verification_strictness: "strict_contract_audit",
          quota_sensitivity: "quality_first",
          reuse_preference: "prefer_specialized_when_available",
        }),
        "utf8",
      );

      const previewCli = runThemisCli(
        ["--repo", repo, "config", "role", "match", "--answers", answersFile, "--json"],
        { cwd: repo, env },
      );
      expect(previewCli.status, previewCli.stderr).toBe(0);
      const previewJson = JSON.parse(previewCli.stdout) as {
        ok: boolean;
        applied: boolean;
        exec_anchor_profile: string;
        recommendations: Array<{ target: string; preserved: boolean; recommendedProfile: string | null }>;
      };
      expect(previewJson.ok).toBe(true);
      expect(previewJson.applied).toBe(false);
      expect(previewJson.exec_anchor_profile).toBe("sub-codex");
      for (const preservedTarget of ["roles.planning_review", "roles.contract", "roles.scheduler_agent"]) {
        const rec = previewJson.recommendations.find((r) => r.target === preservedTarget)!;
        expect(rec.preserved).toBe(true);
        expect(rec.recommendedProfile).toBeNull();
      }

      // Apply with default includeAllDispatcher=false: preserves planning_review/contract/scheduler_agent
      const applyDefaultCli = runThemisCli(
        ["--repo", repo, "config", "role", "match", "--answers", answersFile, "--apply", "--json"],
        { cwd: repo, env },
      );
      expect(applyDefaultCli.status, applyDefaultCli.stderr).toBe(0);
      const roleShowAfterDefault = JSON.parse(
        runThemisCli(["--repo", repo, "config", "role", "show", "--json"], { cwd: repo, env }).stdout,
      ) as { roles: Array<{ role: string; binding: { mode: string; profile?: string } }> };
      const roleByName = new Map(roleShowAfterDefault.roles.map((r) => [r.role, r]));
      expect(roleByName.get("planning_review")!.binding.mode).toBe("interactive_host");
      expect(roleByName.get("contract")!.binding.mode).toBe("manual");
      expect(roleByName.get("scheduler_agent")!.binding.mode).toBe("disabled");
      expect(roleByName.get("execution")!.binding).toEqual({ mode: "headless", profile: "sub-codex" });

      // Apply in-memory with includeAllDispatcher=true and existing cadence_seconds on scheduler_agent
      const cfgSeeded = loads(readFileSync(join(repo, ".agent", "dispatch.config.json"), "utf8"));
      if (cfgSeeded instanceof Map) {
        const rolesMap: PyDict = new Map<string, PyValue>(
          cfgSeeded.get("roles") instanceof Map ? (cfgSeeded.get("roles") as Map<string, PyValue>) : [],
        );
        const schedMap: PyDict = new Map<string, PyValue>([
          ["mode", "headless"],
          ["profile", "sub-codex"],
          ["cadence_seconds", 120n],
        ]);
        rolesMap.set("scheduler_agent", schedMap);
        cfgSeeded.set("roles", rolesMap);
        const fullRec = recommendModels(extractCandidateProfilesFromConfig(cfgSeeded), { project_focus: "greenfield_arch" }, {
          includeAllDispatcher: true,
          currentConfig: cfgSeeded,
        });
        const applied = applyMatchRecommendationsToConfig(cfgSeeded, fullRec);
        expect(applied.changed).toBe(true);
        const nextScheduler = (cfgSeeded.get("roles") as Map<string, Map<string, PyValue>>).get("scheduler_agent")!;
        expect(nextScheduler.get("mode")).toBe("headless");
        expect(nextScheduler.get("cadence_seconds")).toBe(120n);
      }

      // Apply via CLI with --include-all-dispatcher
      const applyAllCli = runThemisCli(
        [
          "--repo",
          repo,
          "config",
          "role",
          "match",
          "--answers",
          answersFile,
          "--include-all-dispatcher",
          "--apply",
          "--json",
        ],
        { cwd: repo, env },
      );
      expect(applyAllCli.status, applyAllCli.stderr).toBe(0);
      const roleShowAfterAll = JSON.parse(
        runThemisCli(["--repo", repo, "config", "role", "show", "--json"], { cwd: repo, env }).stdout,
      ) as { roles: Array<{ role: string; binding: { mode: string; profile?: string } }> };
      const candidateIds = candidates.map((c) => c.id);
      const roleAllByName = new Map(roleShowAfterAll.roles.map((r) => [r.role, r]));
      for (const r of roleShowAfterAll.roles) {
        expect(r.binding.mode).toBe("headless");
        expect(candidateIds).toContain(r.binding.profile!);
      }
      expect(roleAllByName.get("execution")!.binding.profile).toBe("sub-codex");
      expect(roleAllByName.get("planning_review")!.binding.profile).toBe("sub-opus");
      expect(roleAllByName.get("contract")!.binding.profile).toBe("sub-opus");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);

  test("R4: Flow A (bind repo first) and Flow B (configure globally first -> bind repo later with --merge-global / --sync-global)", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "themis-m2-r4-"));
    try {
      const emptyConfigHome = join(tmp, "empty-home");
      const nonGitDir = join(tmp, "non-git-cwd");
      mkdirSync(nonGitDir, { recursive: true });

      // Flow A: empty THEMIS_CONFIG_HOME -> themis install preserves baseline behavior with no global merge
      const repoA = initTempGitRepo(tmp, "repo-flow-a");
      const envA = makeIsolatedEnv(emptyConfigHome);
      expect(hasGlobalCustomizations(emptyConfigHome)).toBe(false);
      const installA = runThemisCli(["install", repoA], { env: envA });
      expect(installA.status, installA.stderr).toBe(0);
      expect(installA.stdout).toContain("ADD .agent/dispatch.config.json");
      expect(installA.stdout).toContain("ADD .agent/dispatch.local.json");
      expect(installA.stdout).not.toContain("合并全局配置");

      // Flow B: Configure accounts, runtimes, local command, profiles, and roles globally BEFORE any repo exists
      const globalHome = join(tmp, "global-home");
      const envB = makeIsolatedEnv(globalHome);

      // --global and --repo together rejected with exit 2
      const conflictFlags = runThemisCli(["--global", "--repo", repoA, "config", "show"], { env: envB });
      expect(conflictFlags.status).toBe(2);

      // Login subscription account globally
      const loginB = runThemisCli(
        ["auth", "login", "--provider", "codex-sub", "--account", "global-codex", "--json"],
        { cwd: nonGitDir, env: envB },
      );
      expect(loginB.status, loginB.stderr).toBe(0);

      // Non-Git cwd automatically falls back to global target!
      const prevCwd = process.cwd();
      let resolvedNonGit: ReturnType<typeof resolveConfigTarget>;
      try {
        process.chdir(nonGitDir);
        resolvedNonGit = resolveConfigTarget({ env: { ...envB } });
      } finally {
        process.chdir(prevCwd);
      }
      expect(resolvedNonGit.mode).toBe("global");
      expect(resolvedNonGit.configHome).toBe(globalHome);

      const rtCmd = JSON.stringify([process.execPath, join(REPO_ROOT, "ts/packages/quizs-cli/src/main.ts")]);
      const addGlobalRt = runThemisCli(
        ["config", "runtime", "add", "quizs-global", "--adapter", "quizs", "--command", rtCmd],
        { cwd: nonGitDir, env: envB },
      );
      expect(addGlobalRt.status, addGlobalRt.stderr).toBe(0);
      expect(addGlobalRt.stdout).toContain(GLOBAL_LOCAL_NAME);

      const addGlobalProfile = runThemisCli(
        [
          "config",
          "profile",
          "add",
          "global-codex-prof",
          "--runtime",
          "quizs-global",
          "--model",
          "codex-sub/gpt-5-codex",
          "--account",
          "global-codex",
          "--thinking",
          "high",
          "--global",
        ],
        { cwd: repoA, env: envB }, // explicit --global even when cwd is inside another repo
      );
      expect(addGlobalProfile.status, addGlobalProfile.stderr).toBe(0);

      const applyGlobal = runThemisCli(
        ["config", "role", "apply-all", "--profile", "global-codex-prof", "--global", "--json"],
        { cwd: nonGitDir, env: envB },
      );
      expect(applyGlobal.status, applyGlobal.stderr).toBe(0);

      const hubAuditGlobal = runThemisCli(
        ["config", "hub", "set", "audit", "global-codex-prof", "--thinking", "max", "--global"],
        { cwd: nonGitDir, env: envB },
      );
      expect(hubAuditGlobal.status, hubAuditGlobal.stderr).toBe(0);

      // Verify global layout files: dispatch.config.json, dispatch.local.json, audit/config.jsonl, config-history/
      const layout = globalLayout(globalHome);
      expect(existsSync(layout.configPath)).toBe(true);
      expect(existsSync(layout.localConfigPath)).toBe(true);
      expect(existsSync(layout.auditPath)).toBe(true);
      expect(readdirSync(layout.historyDir).length).toBeGreaterThan(0);
      expect(hasGlobalCustomizations(globalHome)).toBe(true);

      // Validate global config & local readLocal note (global_mode_skip_git_check)
      const valGlobal = runThemisCli(["config", "validate", "--global", "--json"], { cwd: nonGitDir, env: envB });
      expect(valGlobal.status, valGlobal.stderr).toBe(0);
      expect(JSON.parse(valGlobal.stdout)).toMatchObject({
        valid: true,
        errors: [],
        mode: "global",
        config_path: layout.configPath,
      });

      const localRead = readLocal(
        { root: globalHome, agentDir: globalHome, isGlobal: true },
        loadConfig({ root: globalHome, agentDir: globalHome, isGlobal: true }),
      );
      expect(localRead.errors).toEqual([]);
      expect(localRead.notes).toEqual([GLOBAL_MODE_SKIP_GIT_NOTE]);
      expect(localRead.commands?.get("quizs-global")).toEqual([
        process.execPath,
        join(REPO_ROOT, "ts/packages/quizs-cli/src/main.ts"),
      ]);

      // config doctor --global --json works cleanly without Git repo
      const doctorGlobal = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env: envB });
      expect(doctorGlobal.status, doctorGlobal.stderr).toBe(0);
      const docJson = JSON.parse(doctorGlobal.stdout) as {
        ready: boolean;
        roles: Array<{ role: string; account?: string; account_status?: string; auth_ready?: boolean; notes?: string[] }>;
      };
      expect(docJson.ready).toBe(true);
      const execDoc = docJson.roles.find((r) => r.role === "execution")!;
      expect(execDoc.account).toBe("global-codex");
      expect(execDoc.account_status).toBe("active");
      expect(execDoc.auth_ready).toBe(true);
      expect(execDoc.notes).toContain(GLOBAL_MODE_SKIP_GIT_NOTE);

      // Verify runConfig in global mode handles config transaction & audit directly
      await withEnv({ THEMIS_CONFIG_HOME: globalHome }, async () => {
        const capLines: string[] = [];
        const out = new PyOut();
        out.print = (s = "") => capLines.push(s);
        const code = await runConfig(
          { command: ["config", "validate"], global: true, json: true },
          out,
        );
        expect(code).toBe(0);
        expect(JSON.parse(capLines.join("\n"))).toMatchObject({ valid: true, mode: "global" });
      });

      // Now bind a brand new Git repo (repoB) AFTER global config was set -> auto-merges global customizations!
      const repoB = initTempGitRepo(tmp, "repo-flow-b");
      const installB = runThemisCli(["install", repoB], { env: envB });
      expect(installB.status, installB.stderr).toBe(0);
      expect(installB.stdout).toContain("合并全局配置（mode=auto");

      const repoBConfig = JSON.parse(readFileSync(join(repoB, ".agent", GLOBAL_CONFIG_NAME), "utf8")) as Record<
        string,
        Record<string, unknown>
      >;
      expect(repoBConfig["profiles"]?.["global-codex-prof"]).toBeDefined();
      expect(repoBConfig["roles"]?.["execution"]).toEqual({ mode: "headless", profile: "global-codex-prof" });
      expect((repoBConfig["hub_roles"]?.["audit"] as Record<string, unknown>)?.["thinking"]).toBe("max");

      const repoBLocal = JSON.parse(readFileSync(join(repoB, ".agent", GLOBAL_LOCAL_NAME), "utf8")) as {
        runtimes: Record<string, { command: string[] }>;
      };
      expect(repoBLocal.runtimes["quizs-global"]).toBeDefined();
      expect(repoBLocal.runtimes["quizs"]).toBeDefined(); // built-in repo quizs runtime preserved

      const valB = runThemisCli(["--repo", repoB, "config", "validate", "--json"], { env: envB });
      expect(valB.status, valB.stderr).toBe(0);
      expect(JSON.parse(valB.stdout)).toMatchObject({ valid: true, errors: [], mode: "repo" });

      // Idempotency: install --sync-global on already-synced repoB reports changed: false
      const syncIdempotent = runThemisCli(["install", repoB, "--sync-global"], { env: envB });
      expect(syncIdempotent.status, syncIdempotent.stderr).toBe(0);
      expect(syncIdempotent.stdout).toContain("SAME .agent/dispatch.config.json");
      expect(syncIdempotent.stdout).toContain('"changed":false');

      // Test mergeGlobalConfigObjects & mergeGlobalIntoRepo across prefer-repo vs prefer-global
      const repoCustom = {
        runtimes: { "quizs-global": { adapter: "quizs" } },
        profiles: {
          "global-codex-prof": {
            runtime: "quizs-global",
            model: { provider: "claude-sub", id: "claude-sonnet-4-20250514" },
            account: "repo-acct",
          },
        },
        roles: { execution: { mode: "headless", profile: "global-codex-prof" } },
      };
      const globalCustom = JSON.parse(readFileSync(layout.configPath, "utf8")) as Record<string, unknown>;

      const preferRepo = mergeGlobalConfigObjects(repoCustom, globalCustom, "prefer-repo");
      expect(
        (preferRepo.merged["profiles"] as Record<string, { account: string }>)["global-codex-prof"]!.account,
      ).toBe("repo-acct");

      const preferGlobal = mergeGlobalConfigObjects(repoCustom, globalCustom, "prefer-global");
      expect(
        (preferGlobal.merged["profiles"] as Record<string, { account: string }>)["global-codex-prof"]!.account,
      ).toBe("global-codex");

      // Apply prefer-global into repoB after modifying repoB locally via --sync-global --merge-global prefer-global
      writeFileSync(
        join(repoB, ".agent", GLOBAL_CONFIG_NAME),
        JSON.stringify({ ...repoBConfig, profiles: repoCustom.profiles }, null, 2) + "\n",
        "utf8",
      );
      const syncPreferRepo = runThemisCli(["install", repoB, "--sync-global", "--merge-global", "prefer-repo"], {
        env: envB,
      });
      expect(syncPreferRepo.status, syncPreferRepo.stderr).toBe(0);
      const afterPreferRepo = JSON.parse(readFileSync(join(repoB, ".agent", GLOBAL_CONFIG_NAME), "utf8")) as {
        profiles: Record<string, { account: string }>;
      };
      expect(afterPreferRepo.profiles["global-codex-prof"]!.account).toBe("repo-acct");

      const syncPreferGlobal = runThemisCli(["install", repoB, "--sync-global", "--merge-global", "prefer-global"], {
        env: envB,
      });
      expect(syncPreferGlobal.status, syncPreferGlobal.stderr).toBe(0);
      const afterPreferGlobal = JSON.parse(readFileSync(join(repoB, ".agent", GLOBAL_CONFIG_NAME), "utf8")) as {
        profiles: Record<string, { account: string }>;
      };
      expect(afterPreferGlobal.profiles["global-codex-prof"]!.account).toBe("global-codex");

      // Direct mergeGlobalIntoRepo call on empty global returns global_empty_or_absent
      const noGlobal = mergeGlobalIntoRepo(repoA, "auto", emptyConfigHome);
      expect(noGlobal.changed).toBe(false);
      expect(noGlobal.skippedReason).toBe("global_empty_or_absent");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 90_000);
});

describe("IT-05, IT-07, IT-08, IT-09: HUB_TURN_LIMITS, Matcher Closure, Roles-Probe, Decisions Write-Mode & THEMIS_* Env", () => {
  test("IT-05: HUB_TURN_LIMITS aligns with Broker v2 tools (including fs_search) and QUIZS_DRAFT_TOOLS is empty", () => {
    expect(HUB_TURN_LIMITS["coordinator"]).toEqual([
      600n,
      ["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"],
    ]);
    expect(HUB_TURN_LIMITS["planner"]).toEqual([
      2400n,
      ["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"],
    ]);
    expect(HUB_TURN_LIMITS["contract"]).toEqual([
      2400n,
      ["fs_read", "fs_list", "fs_search", "fs_write", "fs_patch", "state_record", "mail_send"],
    ]);
    expect(HUB_TURN_LIMITS["gate"]).toEqual([
      2400n,
      ["fs_read", "fs_list", "fs_search", "fs_write", "fs_patch", "bash_exec", "state_record", "mail_send"],
    ]);
    expect(HUB_TURN_LIMITS["audit"]).toEqual([
      2400n,
      ["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"],
    ]);
    expect(QUIZS_DRAFT_TOOLS).toEqual({});
  });

  test("IT-07: supportedThinkingForCandidate, thinking clamping, adapter rejection & seeded models", () => {
    // Alias-normalized real provider thinking capabilities
    expect(supportedThinkingForCandidate({ provider: "deepseek", model: "deepseek-flash" })).toEqual(["low", "high"]);
    expect(supportedThinkingForCandidate({ provider: "deepseek-api", model: "deepseek-flash" })).toEqual(["low", "high"]);
    expect(supportedThinkingForCandidate({ provider: "stepfun", model: "step-5" })).toEqual(["low", "medium", "high"]);
    expect(supportedThinkingForCandidate({ provider: "stepfun-api", model: "step-5" })).toEqual(["low", "medium", "high"]);
    expect(supportedThinkingForCandidate({ provider: "stepfun-cn-step-plan", model: "step-5" })).toEqual(["low", "medium", "high"]);
    expect(supportedThinkingForCandidate({ provider: "minimax", model: "MiniMax-M3.1-Flash" })).toEqual(["high", "max"]);
    expect(supportedThinkingForCandidate({ provider: "minimax-api", model: "MiniMax-M3.1-Flash" })).toEqual(["high", "max"]);
    expect(supportedThinkingForCandidate({ provider: "minimax-m-plan", model: "MiniMax-M3.1-Flash" })).toEqual(["high", "max"]);
    expect(supportedThinkingForCandidate({ provider: "glm", model: "glm-5.4" })).toEqual(["high"]);
    expect(supportedThinkingForCandidate({ provider: "glm-api", model: "glm-5.4" })).toEqual(["high"]);
    expect(supportedThinkingForCandidate({ provider: "glm-coding-plan", model: "glm-5.4" })).toEqual(["high"]);
    expect(supportedThinkingForCandidate({ provider: "claude-sub", model: "claude-sonnet-4-20250514" })).toEqual([
      "off",
      "low",
      "medium",
      "high",
      "max",
    ]);
    expect(supportedThinkingForCandidate({ provider: "unknown-vendor", model: "x" })).toEqual([]);

    // recommendThinkingForTarget clamping: exact -> highest <= desired -> lowest > desired
    const strictAnswers: MatchAnswers = {
      ...DEFAULT_MATCH_ANSWERS,
      verification_strictness: "strict_contract_audit",
    };
    const saverAnswers: MatchAnswers = {
      ...DEFAULT_MATCH_ANSWERS,
      quota_sensitivity: "quota_saver",
    };
    // Base desired: hub.audit under strict = max; hub.gate under default = medium; hub.gate under saver = low
    expect(recommendThinkingForTarget("hub.audit", strictAnswers)).toBe("max");
    expect(recommendThinkingForTarget("hub.audit", strictAnswers, ["low", "high"])).toBe("high"); // clamp down
    expect(recommendThinkingForTarget("hub.gate", DEFAULT_MATCH_ANSWERS, ["low", "high"])).toBe("low"); // medium -> low
    expect(recommendThinkingForTarget("hub.gate", saverAnswers, ["high", "max"])).toBe("high"); // low -> lowest > desired
    expect(recommendThinkingForTarget("hub.gate", saverAnswers, ["high"])).toBe("high"); // low -> high
    expect(recommendThinkingForTarget("hub.gate", DEFAULT_MATCH_ANSWERS, ["low", "medium", "high"])).toBe("medium"); // exact

    // recommendModels clamps recommendedThinking against the winning candidate's supported thinking
    const glmOnly: CandidateProfile[] = [
      {
        id: "p-glm",
        runtime: "quizs-api",
        adapter: "quizs",
        provider: "glm-api",
        model: "glm-5.4",
        credential_env: ["GLM_API_KEY"],
        credentialReady: true,
      },
    ];
    const glmRecs = recommendModels(glmOnly, saverAnswers, { includeAllDispatcher: true });
    for (const rec of glmRecs.recommendations) {
      expect(rec.recommendedProfile).toBe("p-glm");
      expect(rec.recommendedThinking).toBe("high");
    }

    // isTargetCompatible rejects adapter === null and unregistered adapters, with NO incompatible fallback
    const badCandidates: CandidateProfile[] = [
      {
        id: "p-null",
        runtime: "broken",
        adapter: null,
        provider: "deepseek",
        model: "deepseek-flash",
      },
      {
        id: "p-unregistered",
        runtime: "legacy",
        adapter: "nonexistent-adapter",
        provider: "deepseek",
        model: "deepseek-flash",
      },
      {
        id: "p-host-only",
        runtime: "claude-host",
        adapter: "claude-code",
        provider: "claude-sub",
        model: "claude-sonnet-4-20250514",
      },
    ];
    const badRecs = recommendModels(badCandidates, DEFAULT_MATCH_ANSWERS);
    expect(badRecs.execAnchorProfile).toBeNull();
    for (const target of ["hub.coordinator", "hub.planner", "hub.contract", "hub.gate", "hub.audit", "hub.exec", "roles.execution"] as const) {
      const rec = badRecs.recommendations.find((r) => r.target === target)!;
      expect(rec.recommendedProfile).toBeNull();
      expect(rec.candidates).toEqual([]);
    }

    // Seeded capabilities for gpt-4o, gpt-4.1, deepseek-chat, qwen3-coder-plus & qwen3-max, plus pool classification
    const gpt4o = lookupModelCapabilities("gpt-4o");
    expect(gpt4o.pattern).toBe("gpt-4o");
    expect(gpt4o.capabilities.code_execution).toBeGreaterThan(6);
    const gpt41 = lookupModelCapabilities("gpt-4.1");
    expect(gpt41.pattern).toBe("gpt-4.1");
    expect(gpt41.capabilities.code_execution).toBeGreaterThan(8);
    const dsChat = lookupModelCapabilities("deepseek-chat");
    expect(dsChat.pattern).toBe("deepseek-chat");
    expect(dsChat.capabilities.code_execution).toBeGreaterThan(8);
    const qwen = lookupModelCapabilities("qwen3-coder-plus");
    expect(qwen.pattern).toBe("qwen3-coder-plus");
    expect(qwen.capabilities.code_execution).toBeGreaterThan(8);
    const qwenMax = lookupModelCapabilities("qwen3-max");
    expect(qwenMax.pattern).toBe("qwen3-max");
    expect(qwenMax.capabilities.architecture_planning).toBeGreaterThan(8);

    // Supported thinking for newly implemented account providers
    expect(supportedThinkingForCandidate({ provider: "openai-api", model: "gpt-5" })).toEqual(["off", "low", "medium", "high", "max"]);
    expect(supportedThinkingForCandidate({ provider: "anthropic-api", model: "claude-sonnet-4-20250514" })).toEqual(["off", "low", "medium", "high", "max"]);
    expect(supportedThinkingForCandidate({ provider: "gemini-oauth", model: "gemini-2.5-pro" })).toEqual(["off", "low", "medium", "high", "max"]);
    expect(supportedThinkingForCandidate({ provider: "copilot-oauth", model: "gpt-4o" })).toEqual(["off", "low", "medium", "high"]);
    expect(supportedThinkingForCandidate({ provider: "qwen-oauth", model: "qwen3-coder-plus" })).toEqual(["off", "low", "medium", "high"]);
    expect(supportedThinkingForCandidate({ provider: "antigravity-oauth", model: "gemini-2.5-pro" })).toEqual(["off", "low", "medium", "high", "max"]);

    // API key providers stay in "api" pool even when bound to an AccountStore account
    expect(classifyProfilePool({ provider: "openai-api", account: "oa-key" })).toBe("api");
    expect(classifyProfilePool({ provider: "anthropic-api", account: "anth-key" })).toBe("api");
    expect(classifyProfilePool({ provider: "deepseek-api" })).toBe("api");
    expect(classifyProfilePool({ provider: "deepseek-api", account: "ds-key" })).toBe("api");
    expect(classifyProfilePool({ provider: "stepfun-api", account: "sf-key" })).toBe("api");
    expect(classifyProfilePool({ provider: "minimax-api", account: "mm-key" })).toBe("api");
    expect(classifyProfilePool({ provider: "glm-api", account: "glm-key" })).toBe("api");
    expect(classifyProfilePool({ provider: "stepfun-cn-step-plan" })).toBe("api");
    expect(classifyProfilePool({ provider: "minimax-m-plan" })).toBe("api");
    expect(classifyProfilePool({ provider: "glm-coding-plan" })).toBe("api");
    // Subscription OAuth providers stay in "subscription" pool
    expect(classifyProfilePool({ provider: "gemini-oauth" })).toBe("subscription");
    expect(classifyProfilePool({ provider: "copilot-oauth" })).toBe("subscription");
    expect(classifyProfilePool({ provider: "qwen-oauth" })).toBe("subscription");
    expect(classifyProfilePool({ provider: "cursor-sub" })).toBe("subscription");
    expect(classifyProfilePool({ provider: "windsurf-sub" })).toBe("subscription");
    expect(classifyProfilePool({ provider: "antigravity-oauth" })).toBe("subscription");
  });

  test("IT-07: roles-probe validates model_listed & thinking_supported in globalMode and repo subscription mode", () => {
    const tmp = mkdtempSync(join(tmpdir(), "themis-it07-probe-"));
    try {
      const globalHome = join(tmp, "global-home");
      const nonGitDir = join(tmp, "non-git");
      mkdirSync(nonGitDir, { recursive: true });
      const env = makeIsolatedEnv(globalHome);

      expect(
        runThemisCli(["auth", "login", "--provider", "claude-sub", "--account", "sub-acct", "--json"], { cwd: nonGitDir, env }).status,
      ).toBe(0);

      const rtCmd = JSON.stringify([process.execPath, join(REPO_ROOT, "ts/packages/quizs-cli/src/main.ts")]);
      expect(
        runThemisCli(["config", "runtime", "add", "quizs-g", "--adapter", "quizs", "--command", rtCmd, "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);

      // 1. Unsupported thinking in global mode: glm/glm-5.4 only supports ["high"], binding "low" must fail readiness
      expect(
        runThemisCli(
          ["config", "profile", "add", "glm-bad-think", "--runtime", "quizs-g", "--model", "glm/glm-5.4", "--thinking", "low", "--global"],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["config", "role", "set", "execution", "glm-bad-think", "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      const docGlm = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env });
      expect(docGlm.status).toBe(1);
      const docGlmJson = JSON.parse(docGlm.stdout) as {
        ready: boolean;
        roles: Array<{ role: string; model_listed: boolean | null; thinking_supported: boolean | null; problems: string[] }>;
      };
      expect(docGlmJson.ready).toBe(false);
      const glmExec = docGlmJson.roles.find((r) => r.role === "execution")!;
      expect(glmExec.model_listed).toBe(true);
      expect(glmExec.thinking_supported).toBe(false);
      expect(glmExec.problems.some((p) => p.includes("思考级别"))).toBe(true);

      // 2. Unlisted model in global mode: deepseek/nonexistent-model -> model_listed: false
      expect(
        runThemisCli(
          ["config", "profile", "add", "ds-bad-model", "--runtime", "quizs-g", "--model", "deepseek/nonexistent-model", "--thinking", "high", "--global"],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["config", "role", "set", "execution", "ds-bad-model", "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      const docDs = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env });
      expect(docDs.status).toBe(1);
      const dsExec = (JSON.parse(docDs.stdout) as {
        roles: Array<{ role: string; model_listed: boolean | null; thinking_supported: boolean | null }>;
      }).roles.find((r) => r.role === "execution")!;
      expect(dsExec.model_listed).toBe(false);
      expect(dsExec.thinking_supported).toBe(true);

      // 3. Repo mode for subscription provider: unsupported thinking ("xhigh") on claude-sub -> thinking_supported: false & ready: false
      const repo = initTempGitRepo(tmp, "repo-sub-think");
      expect(runThemisCli(["install", repo], { env: makeIsolatedEnv(join(tmp, "empty-home-for-repo")) }).status).toBe(0);
      expect(
        runThemisCli(["--repo", repo, "config", "runtime", "add", "quizs-r", "--adapter", "quizs", "--command", rtCmd], { cwd: repo, env }).status,
      ).toBe(0);
      expect(
        runThemisCli(
          [
            "--repo",
            repo,
            "config",
            "profile",
            "add",
            "sub-xhigh",
            "--runtime",
            "quizs-r",
            "--model",
            "claude-sub/claude-sonnet-4-20250514",
            "--account",
            "sub-acct",
            "--thinking",
            "xhigh",
          ],
          { cwd: repo, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["--repo", repo, "config", "role", "set", "execution", "sub-xhigh"], { cwd: repo, env }).status,
      ).toBe(0);
      const docRepo = runThemisCli(["--repo", repo, "config", "doctor", "--json"], { cwd: repo, env });
      expect(docRepo.status).toBe(1);
      const repoJson = JSON.parse(docRepo.stdout) as {
        ready: boolean;
        roles: Array<{ role: string; thinking_supported: boolean | null; problems: string[] }>;
      };
      expect(repoJson.ready).toBe(false);
      const repoExec = repoJson.roles.find((r) => r.role === "execution")!;
      expect(repoExec.thinking_supported).toBe(false);
      expect(repoExec.problems.some((p) => p.includes("xhigh"))).toBe(true);

      // 4. Global & repo doctor readiness for new API key (openai-api) and OAuth (gemini-oauth) account providers
      expect(
        runThemisCli(
          ["auth", "login", "--provider", "openai-api", "--account", "oa-acct", "--mode", "api_key", "--api-key", "sk-test-openai-probe-1234", "--json"],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["auth", "login", "--provider", "gemini-oauth", "--account", "gem-acct", "--json"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      expect(
        runThemisCli(
          [
            "config",
            "profile",
            "add",
            "oa-prof",
            "--runtime",
            "quizs-g",
            "--model",
            "openai-api/gpt-5",
            "--account",
            "oa-acct",
            "--thinking",
            "high",
            "--global",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["config", "role", "set", "execution", "oa-prof", "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      const docOa = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env });
      expect(docOa.status, docOa.stderr).toBe(0);
      const oaExec = (JSON.parse(docOa.stdout) as {
        ready: boolean;
        roles: Array<{ role: string; model_listed: boolean; thinking_supported: boolean; auth_ready: boolean; account: string; account_status: string }>;
      }).roles.find((r) => r.role === "execution")!;
      expect(oaExec.model_listed).toBe(true);
      expect(oaExec.thinking_supported).toBe(true);
      expect(oaExec.auth_ready).toBe(true);
      expect(oaExec.account).toBe("oa-acct");
      expect(oaExec.account_status).toBe("active");

      expect(
        runThemisCli(
          [
            "--repo",
            repo,
            "config",
            "profile",
            "add",
            "gem-prof",
            "--runtime",
            "quizs-r",
            "--model",
            "gemini-oauth/gemini-2.5-pro",
            "--account",
            "gem-acct",
            "--thinking",
            "high",
          ],
          { cwd: repo, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["--repo", repo, "config", "role", "set", "execution", "gem-prof"], { cwd: repo, env }).status,
      ).toBe(0);
      const docGem = runThemisCli(["--repo", repo, "config", "doctor", "--json"], { cwd: repo, env });
      expect(docGem.status, docGem.stderr).toBe(0);
      const gemExec = (JSON.parse(docGem.stdout) as {
        ready: boolean;
        roles: Array<{ role: string; model_listed: boolean; thinking_supported: boolean; auth_ready: boolean; account: string; account_status: string }>;
      }).roles.find((r) => r.role === "execution")!;
      expect(gemExec.model_listed).toBe(true);
      expect(gemExec.thinking_supported).toBe(true);
      expect(gemExec.auth_ready).toBe(true);
      expect(gemExec.account).toBe("gem-acct");
      expect(gemExec.account_status).toBe("active");

      // 5. Custom selectable model declared on account.models (CC Switch style) passes config doctor readiness
      expect(
        runThemisCli(
          [
            "auth",
            "login",
            "--provider",
            "custom-api",
            "--account",
            "custom-relay-acct",
            "--mode",
            "api_key",
            "--api-key",
            "sk-custom-relay-probe-1234",
            "--base-url",
            "https://relay.example.test/v1",
            "--json",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(
          [
            "auth",
            "login",
            "--provider",
            "deepseek-api",
            "--account",
            "ds-custom-acct",
            "--mode",
            "api_key",
            "--api-key",
            "sk-ds-custom-probe-1234",
            "--json",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      const acctIndexPath = join(globalHome, "accounts", "index.json");
      const acctIndex = JSON.parse(readFileSync(acctIndexPath, "utf8")) as {
        accounts: Array<{ account_id: string; models?: string[] }>;
      };
      for (const a of acctIndex.accounts) {
        if (a.account_id === "custom-relay-acct") a.models = ["vendor/my-private-model-v1"];
        if (a.account_id === "ds-custom-acct") a.models = ["deepseek-custom-v9"];
      }
      writeFileSync(acctIndexPath, JSON.stringify(acctIndex, null, 2), "utf8");

      expect(
        runThemisCli(
          [
            "config",
            "profile",
            "add",
            "custom-relay-prof",
            "--runtime",
            "quizs-g",
            "--model",
            "custom-api/vendor/my-private-model-v1",
            "--account",
            "custom-relay-acct",
            "--thinking",
            "high",
            "--global",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["config", "role", "set", "execution", "custom-relay-prof", "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      const docCustom = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env });
      expect(docCustom.status, docCustom.stderr).toBe(0);
      const customExec = (JSON.parse(docCustom.stdout) as {
        ready: boolean;
        roles: Array<{ role: string; model_listed: boolean; thinking_supported: boolean; auth_ready: boolean; account: string }>;
      }).roles.find((r) => r.role === "execution")!;
      expect(customExec.model_listed).toBe(true);
      expect(customExec.thinking_supported).toBe(true);
      expect(customExec.auth_ready).toBe(true);
      expect(customExec.account).toBe("custom-relay-acct");

      // Standard provider (deepseek) custom model declared in account.models also passes model_listed
      expect(
        runThemisCli(
          [
            "config",
            "profile",
            "add",
            "ds-custom-prof",
            "--runtime",
            "quizs-g",
            "--model",
            "deepseek/deepseek-custom-v9",
            "--account",
            "ds-custom-acct",
            "--thinking",
            "high",
            "--global",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["config", "role", "set", "execution", "ds-custom-prof", "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      const docDsCustom = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env });
      expect(docDsCustom.status, docDsCustom.stderr).toBe(0);
      const dsCustomExec = (JSON.parse(docDsCustom.stdout) as {
        ready: boolean;
        roles: Array<{ role: string; model_listed: boolean; auth_ready: boolean; account: string }>;
      }).roles.find((r) => r.role === "execution")!;
      expect(dsCustomExec.model_listed).toBe(true);
      expect(dsCustomExec.auth_ready).toBe(true);
      expect(dsCustomExec.account).toBe("ds-custom-acct");

      // Provider-prefixed model in account.models (e.g. deepseek/deepseek-prefixed-v10) also passes doctor
      expect(
        runThemisCli(
          ["auth", "update", "--account", "ds-custom-acct", "--models", "deepseek/deepseek-prefixed-v10", "--json"],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(
          [
            "config",
            "profile",
            "add",
            "ds-prefixed-prof",
            "--runtime",
            "quizs-g",
            "--model",
            "deepseek/deepseek-prefixed-v10",
            "--account",
            "ds-custom-acct",
            "--thinking",
            "high",
            "--global",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["config", "role", "set", "execution", "ds-prefixed-prof", "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      const docDsPrefixed = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env });
      expect(docDsPrefixed.status, docDsPrefixed.stderr).toBe(0);
      const dsPrefixedExec = (JSON.parse(docDsPrefixed.stdout) as {
        roles: Array<{ role: string; model_listed: boolean; auth_ready: boolean }>;
      }).roles.find((r) => r.role === "execution")!;
      expect(dsPrefixedExec.model_listed).toBe(true);
      expect(dsPrefixedExec.auth_ready).toBe(true);

      // Preset model glm-4.7 on glm-api passes doctor without needing manual account.models
      expect(
        runThemisCli(
          [
            "auth",
            "login",
            "--provider",
            "glm-api",
            "--account",
            "glm-preset-acct",
            "--mode",
            "api_key",
            "--api-key",
            "sk-glm-preset-probe-1234",
            "--json",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(
          [
            "config",
            "profile",
            "add",
            "glm-47-prof",
            "--runtime",
            "quizs-g",
            "--model",
            "glm/glm-4.7",
            "--account",
            "glm-preset-acct",
            "--thinking",
            "high",
            "--global",
          ],
          { cwd: nonGitDir, env },
        ).status,
      ).toBe(0);
      expect(
        runThemisCli(["config", "role", "set", "execution", "glm-47-prof", "--global"], { cwd: nonGitDir, env }).status,
      ).toBe(0);
      const docGlm47 = runThemisCli(["config", "doctor", "--global", "--json"], { cwd: nonGitDir, env });
      expect(docGlm47.status, docGlm47.stderr).toBe(0);
      const glm47Exec = (JSON.parse(docGlm47.stdout) as {
        roles: Array<{ role: string; model_listed: boolean; auth_ready: boolean }>;
      }).roles.find((r) => r.role === "execution")!;
      expect(glm47Exec.model_listed).toBe(true);
      expect(glm47Exec.auth_ready).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);

  test("IT-08: config decisions supports --dry-run --json and --expect-state write-mode", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "themis-it08-decisions-"));
    try {
      const emptyHome = join(tmp, "empty-home");
      const repo = initTempGitRepo(tmp, "repo-decisions");
      const env = makeIsolatedEnv(emptyHome);
      expect(runThemisCli(["install", repo], { env }).status).toBe(0);

      const cfgPath = join(repo, ".agent", "dispatch.config.json");
      const beforeText = readFileSync(cfgPath, "utf8");

      // CLI --dry-run --json works without mutating disk
      const cliDryRun = runThemisCli(["--repo", repo, "config", "decisions", "shadow", "--dry-run", "--json"], { cwd: repo, env });
      expect(cliDryRun.status, cliDryRun.stderr).toBe(0);
      const preview = JSON.parse(cliDryRun.stdout) as { dry_run: boolean; action: string; changed: boolean; state: string };
      expect(preview.dry_run).toBe(true);
      expect(preview.action).toBe("config.decisions");
      expect(preview.changed).toBe(true);
      expect(preview.state.startsWith("v1;config=")).toBe(true);
      expect(readFileSync(cfgPath, "utf8")).toBe(beforeText);

      // Direct runConfig with matching expect_state succeeds (initialize Win32 file ops for in-process writes)
      await initFileAttributes();
      const okLines: string[] = [];
      const okOut = new PyOut();
      okOut.print = (s = "") => okLines.push(s);
      const okCode = await runConfig(
        {
          command: ["config", "decisions"],
          repo,
          what: "shadow",
          state: null,
          expect_state: preview.state,
          context: { kit_root: REPO_ROOT, lock_wait_seconds: 10 },
        },
        okOut,
      );
      expect(okCode).toBe(0);
      expect(okLines.join("\n")).toContain("decisions.mode = shadow");

      // Re-using the now-stale expect_state fails with EXIT_STALE (4)
      const errLines: string[] = [];
      const errOut = new PyOut();
      errOut.printErr = (s = "") => errLines.push(s);
      const staleCode = await runConfig(
        {
          command: ["config", "decisions"],
          repo,
          what: "on",
          state: null,
          expect_state: preview.state,
          context: { kit_root: REPO_ROOT, lock_wait_seconds: 10 },
        },
        errOut,
      );
      expect(staleCode).toBe(4);
      expect(errLines.join("\n")).toContain("重新预览");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);

  test("IT-09: THEMIS_* env vars take precedence with legacy fallbacks", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "themis-it09-env-"));
    try {
      const repo = initTempGitRepo(tmp, "repo-env");
      const wtThemis = join(tmp, "wt-themis");
      const wtLegacy = join(tmp, "wt-legacy");
      const emptyCfg: PyDict = new Map();
      const repoLike = { root: repo, agentDir: join(repo, ".agent") };

      // 1. THEMIS_WORKTREE_ROOT vs PI_DISPATCH_WORKTREE_ROOT in validate.ts & commands.ts
      await withEnv({ THEMIS_WORKTREE_ROOT: wtThemis, PI_DISPATCH_WORKTREE_ROOT: wtLegacy }, async () => {
        expect(worktreeRoot(emptyCfg, repoLike)).toBe(resolve(wtThemis));
        const cap: string[] = [];
        const out = new PyOut();
        out.print = (s = "") => cap.push(s);
        const code = await runConfig(
          { command: ["config", "show"], repo, json: true, context: { kit_root: REPO_ROOT } },
          out,
        );
        expect(code).toBe(0);
        const parsed = JSON.parse(cap.join("\n")) as { keys: Array<{ key: string; value: unknown; source: string }> };
        const wtRow = parsed.keys.find((k) => k.key === "worktree_root")!;
        expect(wtRow.value).toBe(wtThemis);
        expect(wtRow.source).toBe("env:THEMIS_WORKTREE_ROOT");
      });

      await withEnv({ THEMIS_WORKTREE_ROOT: undefined, PI_DISPATCH_WORKTREE_ROOT: wtLegacy }, async () => {
        expect(worktreeRoot(emptyCfg, repoLike)).toBe(resolve(wtLegacy));
      });

      // 2. THEMIS_QUIZS_CMD vs QUIZS_CMD in roles-local.ts
      const cfgWithQuizs: PyDict = new Map<string, PyValue>([
        ["runtimes", new Map<string, PyValue>([["q", new Map<string, PyValue>([["adapter", "quizs"]])]])],
      ]);
      await withEnv(
        { THEMIS_QUIZS_CMD: JSON.stringify(["/themis/quizs", "--flag"]), QUIZS_CMD: JSON.stringify(["/legacy/quizs"]) },
        async () => {
          const res = runtimeCommand(repoLike, cfgWithQuizs, "q", "quizs");
          expect(res.source).toBe("env");
          expect(res.command).toEqual(["/themis/quizs", "--flag"]);
        },
      );
      await withEnv({ THEMIS_QUIZS_CMD: undefined, QUIZS_CMD: JSON.stringify(["/legacy/quizs"]) }, async () => {
        const res = runtimeCommand(repoLike, cfgWithQuizs, "q", "quizs");
        expect(res.source).toBe("env");
        expect(res.command).toEqual(["/legacy/quizs"]);
      });

      // 3. THEMIS_DECISIONS_API_KEY vs TYPESAFE_API_KEY in decisions.ts
      expect(defaultDecisionsApiKeyEnv({ THEMIS_DECISIONS_API_KEY: "k1" })).toBe(THEMIS_API_KEY_ENV);
      expect(defaultDecisionsApiKeyEnv({ TYPESAFE_API_KEY: "k2" })).toBe(DEFAULT_API_KEY_ENV);
      expect(defaultDecisionsApiKeyEnv({})).toBe(DEFAULT_API_KEY_ENV);

      await withEnv({ THEMIS_DECISIONS_API_KEY: "k1", TYPESAFE_API_KEY: undefined }, async () => {
        const settings = settingsFromConfig(new Map());
        expect(settings.api_key_env).toBe(THEMIS_API_KEY_ENV);
        // Custom base_url still rejects official THEMIS_DECISIONS_API_KEY
        const customCfg: PyDict = new Map<string, PyValue>([
          ["decisions", new Map<string, PyValue>([["base_url", "https://custom.example.invalid"]])],
        ]);
        expect(() => settingsFromConfig(customCfg)).toThrow(/custom decisions\.base_url/);
      });
      await withEnv({ THEMIS_DECISIONS_API_KEY: undefined, TYPESAFE_API_KEY: undefined }, async () => {
        const settings = settingsFromConfig(new Map());
        expect(settings.api_key_env).toBe(DEFAULT_API_KEY_ENV);
      });

      // R4-M01 regression: --global and --repo are mutually exclusive
      expect(() => resolveConfigTarget({ global: true, repo: tmp })).toThrow(/--global.*--repo|--repo.*--global/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
