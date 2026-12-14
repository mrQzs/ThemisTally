import { afterEach, beforeEach, describe, expect, test, spyOn } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { initFileAttributes } from "@themis/base/native";
import { BrokerKernel, type BrokerWorkerTelemetry, type LaunchWorkerOutcome, type LaunchWorkerRequest } from "@themis/broker/launcher";
import { sha256Prefixed } from "@themis/broker/control-db";
import { HUB_POSTS, configErrors } from "@themis/config/roles-check";
import { loadConfig } from "@themis/config/validate";
import { V2_NORMALIZED_EXIT_CODES } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import { BindingRecordError, loadBindingRecord } from "@themis/dispatcher/executor";
import { buildQuizsProviderBundle, subscriptionPermitScope } from "@themis/dispatcher/quizs";
import { quizsReadiness } from "@themis/dispatcher/run-quizs";
import { AccountStore } from "@themis/quizs-auth/accounts";
import { loginAccount } from "@themis/quizs-auth/oauth";
import { DEFAULT_SUBSCRIPTION_CONCURRENCY, ProviderPermitStore } from "@themis/quizs-base/permits";
import { boundSpec, executionRoleProfile, executorLine, hubBindings } from "../src/bindings.ts";
import { Hub } from "../src/mailbox.ts";
import { TurnRunner } from "../src/turn.ts";

initFileAttributes();

const HERE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const REPO_ROOT = resolve(HERE, "../../../..");
const QUIZS_CLI_ENTRY = fileURLToPath(import.meta.resolve("@themis/quizs-cli/main"));
const BROKER_PIPE_EXE = join(REPO_ROOT, "dist", "native", "broker-pipe.exe");
const WORKTREE_FS_EXE = join(REPO_ROOT, "dist", "native", "worktree-fs.exe");
const WORKTREE_RUNNER_EXE = join(REPO_ROOT, "dist", "native", "worktree-runner.exe");

function hasNativeExecutables(): boolean {
  if (process.platform !== "win32") return true;
  return existsSync(BROKER_PIPE_EXE) && existsSync(WORKTREE_FS_EXE) && existsSync(WORKTREE_RUNNER_EXE);
}

function initGitRepo(repo: string): void {
  mkdirSync(repo, { recursive: true });
  for (const args of [
    ["init", "-q", repo],
    ["-C", repo, "config", "user.email", "hub-reuse@example.invalid"],
    ["-C", repo, "config", "user.name", "HubReuse"],
  ]) {
    const res = spawnSync("git", args, { encoding: "utf8", windowsHide: true });
    if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  writeFileSync(join(repo, "README.md"), "# hub single model reuse\n", "utf8");
  writeFileSync(join(repo, ".gitignore"), ".agent/\n", "utf8");
  spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8", windowsHide: true });
  const commit = spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8", windowsHide: true });
  if (commit.status !== 0) throw new Error(`git commit failed: ${commit.stderr}`);
}

function writeSingleModelConfig(repo: string, accountId: string): void {
  const agentDir = join(repo, ".agent");
  mkdirSync(agentDir, { recursive: true });
  const cfg = {
    runtimes: {
      "quizs-sub": { adapter: "quizs" },
    },
    profiles: {
      "sub-shared": {
        runtime: "quizs-sub",
        model: { provider: "claude-sub", id: "claude-sonnet-4-20250514" },
        options: { thinking: "high" },
        account: accountId,
      },
    },
    roles: {
      execution: { mode: "headless", profile: "sub-shared" },
      contract: { mode: "headless", profile: "sub-shared" },
    },
    hub_roles: {
      coordinator: { profile: "sub-shared", thinking: "low" },
      planner: { profile: "sub-shared", thinking: "high" },
      contract: { profile: "sub-shared", thinking: "medium" },
      gate: { profile: "sub-shared", thinking: "low" },
      audit: { profile: "sub-shared", thinking: "max" },
      exec: { profile: "sub-shared", thinking: "medium" },
    },
  };
  writeFileSync(join(agentDir, "dispatch.config.json"), `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
}

function makeOutcome(req: LaunchWorkerRequest, overrides: Partial<LaunchWorkerOutcome> = {}): LaunchWorkerOutcome {
  return {
    attemptId: `att_${Math.random().toString(36).slice(2, 10)}`,
    launchId: `lch_${Math.random().toString(36).slice(2, 10)}`,
    fence: 1,
    rawExitCode: 0,
    rawSignal: null,
    normalizedCode: 0,
    exitReason: "NORMAL",
    subReason: null,
    leaseExpired: false,
    logicalDisposition: "DELIVERED",
    finalized: true,
    cleanupStatus: "COMPLETE",
    stdoutLog: "",
    stderrLog: "",
    telemetry: null,
    ...overrides,
  };
}

function makeTelemetry(model: string, thinking: string): BrokerWorkerTelemetry {
  return {
    schema_version: "2.0",
    provider: "claude-sub",
    requested_model: model,
    actual_models: [{ provider: "claude-sub", model }],
    response_models: [model],
    model_match: true,
    model_verification_status: "verified",
    thinking: {
      requested: thinking,
      mapped: thinking,
      effective: null,
      verification_status: "mapped_only",
      mapping_rule_ref: "claude-sub-v1",
      degradation: null,
    },
    usage: {
      total_input: 100,
      cache_read: 0,
      cache_write: 0,
      output: 20,
      reasoning: null,
      cost_microusd: null,
      cost_source: "unknown",
      currency: "USD",
      unknown_attempts: 0,
    },
    physical_attempts: 1,
    tool_calls: 1,
    exit_code: 0,
    stop_reason: "stop",
    error_class: null,
  };
}

describe("M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher", () => {
  let tmpDir = "";
  let prevQuizsCmd: string | undefined;
  let prevConfigHome: string | undefined;
  let prevVaultBackend: string | undefined;
  let prevOauthStub: string | undefined;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "themis-hub-reuse-"));
    prevQuizsCmd = process.env["QUIZS_CMD"];
    prevConfigHome = process.env["THEMIS_CONFIG_HOME"];
    prevVaultBackend = process.env["THEMIS_VAULT_BACKEND"];
    prevOauthStub = process.env["THEMIS_OAUTH_STUB"];

    process.env["QUIZS_CMD"] = JSON.stringify([process.execPath, QUIZS_CLI_ENTRY]);
    process.env["THEMIS_CONFIG_HOME"] = join(tmpDir, "config-home");
    process.env["THEMIS_VAULT_BACKEND"] = "file";
    process.env["THEMIS_OAUTH_STUB"] = "1";
  });

  afterEach(() => {
    const restore = (k: string, v: string | undefined) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    };
    restore("QUIZS_CMD", prevQuizsCmd);
    restore("THEMIS_CONFIG_HOME", prevConfigHome);
    restore("THEMIS_VAULT_BACKEND", prevVaultBackend);
    restore("THEMIS_OAUTH_STUB", prevOauthStub);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test("1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency", async () => {
    const repo = join(tmpDir, "repo-units");
    initGitRepo(repo);
    const accountId = "acct-shared";
    writeSingleModelConfig(repo, accountId);

    const parsed = loadConfig({ root: repo, agentDir: join(repo, ".agent") });
    expect(configErrors(parsed)).toEqual([]);

    const bindings = hubBindings(repo);
    expect([...bindings.keys()]).toEqual(HUB_POSTS);
    expect(executionRoleProfile(repo)).toBe("sub-shared");

    const [triple, execLine] = executorLine(bindings);
    expect(triple).toBeNull(); // quizs carrier uses role:execution
    expect(execLine).toContain("role:execution");

    const agentMap: Record<string, { post: string; thinking: string }> = {
      "womovie-c8": { post: "coordinator", thinking: "low" },
      "planner-opus": { post: "planner", thinking: "high" },
      "contract-glm": { post: "contract", thinking: "medium" },
      "gate-sonnet": { post: "gate", thinking: "low" },
      "audit-sonnet": { post: "audit", thinking: "max" },
    };
    for (const [agent, exp] of Object.entries(agentMap)) {
      const spec = boundSpec(agent, bindings.get(exp.post));
      expect(spec.adapter).toBe("quizs");
      expect(spec.provider).toBe("claude-sub");
      expect(spec.model).toBe("claude-sonnet-4-20250514");
      expect(spec.thinking).toBe(exp.thinking);
      expect(spec.binding_profile).toBe("sub-shared");
      expect((spec as { account?: string }).account).toBe(accountId);
    }

    // loadBindingRecord: accepts BOTH records with `account` and legacy records without `account`
    const runTaskDir = join(repo, ".agent", "runs", "T001");
    mkdirSync(runTaskDir, { recursive: true });
    const baseRecord = {
      role: "execution",
      profile: "sub-shared",
      runtime: "quizs-sub",
      adapter: "quizs",
      provider: "claude-sub",
      model: "claude-sonnet-4-20250514",
      thinking: "high",
      active_preset: null,
      config_sha256: null,
      contract_json_sha256: "a".repeat(64),
      created_at: "2026-12-14T00:00:00Z",
      created_by_attempt: "attempt-001",
    };
    writeFileSync(join(runTaskDir, "binding-v1.json"), JSON.stringify({ ...baseRecord, account: accountId }), "utf8");
    const recWithAccount = loadBindingRecord(repo, "T001", 1n);
    expect(recWithAccount?.get("account")).toBe(accountId);

    writeFileSync(join(runTaskDir, "binding-v2.json"), JSON.stringify(baseRecord), "utf8");
    const recLegacy = loadBindingRecord(repo, "T001", 2n);
    expect(recLegacy?.get("profile")).toBe("sub-shared");
    expect(recLegacy?.has("account")).toBe(false);

    writeFileSync(join(runTaskDir, "binding-v3.json"), JSON.stringify({ ...baseRecord, account: 42 }), "utf8");
    expect(() => loadBindingRecord(repo, "T001", 3n)).toThrow(BindingRecordError);

    // quizsReadiness: missing account -> invalid/problem; after login -> ready
    const hub = new Hub(repo);
    hub.ensure();
    const execArgs = new Map<string, string>([
      ["provider", "claude-sub"],
      ["model", "claude-sonnet-4-20250514"],
      ["thinking", "medium"],
      ["account", accountId],
    ]);
    const [missingProblems, , missingStatus] = await quizsReadiness(
      [process.execPath, QUIZS_CLI_ENTRY],
      execArgs,
      hub.root,
      repo,
      new Map(),
    );
    expect(missingProblems.length).toBeGreaterThan(0);
    expect(missingStatus?.get("state")).toBe("invalid");

    const store = new AccountStore({ configHome: process.env["THEMIS_CONFIG_HOME"] });
    await loginAccount({ provider: "claude-sub", accountId, store });

    const [readyProblems, , readyStatus] = await quizsReadiness(
      [process.execPath, QUIZS_CLI_ENTRY],
      execArgs,
      hub.root,
      repo,
      new Map(),
    );
    expect(readyProblems).toEqual([]);
    expect(readyStatus?.get("state")).toBe("ready");
    expect(readyStatus?.get("account_id")).toBe(accountId);
    expect(readyStatus?.get("account_status")).toBe("active");

    // buildQuizsProviderBundle + ProviderPermitStore allow >= 2 concurrent slots sharing 1 account
    const bundle = buildQuizsProviderBundle(hub.root, "claude-sub", null, null, {
      account: accountId,
      model: "claude-sonnet-4-20250514",
    });
    expect(bundle.mode).toBe("subscription");
    expect(bundle.subscription_mode).toBe(true);
    expect(bundle.account_id).toBe(accountId);
    expect((bundle.provider_profile as Record<string, unknown>)["concurrency_limit"]).toBe(DEFAULT_SUBSCRIPTION_CONCURRENCY);
    expect(DEFAULT_SUBSCRIPTION_CONCURRENCY).toBeGreaterThanOrEqual(2);
    expect((bundle.live_plan as Record<string, unknown>)["credential_ref"]).toBe(`quizs:account:${accountId}`);

    const permitDir = join(hub.root, "quizs-state");
    const permitStore = new ProviderPermitStore(permitDir);
    try {
      const scope = subscriptionPermitScope("claude-sub", accountId);
      const ctrl = new AbortController();
      const p1 = await permitStore.acquire({ scope, capacity: DEFAULT_SUBSCRIPTION_CONCURRENCY, attemptId: "att_p1", signal: ctrl.signal });
      const p2 = await permitStore.acquire({ scope, capacity: DEFAULT_SUBSCRIPTION_CONCURRENCY, attemptId: "att_p2", signal: ctrl.signal });
      p1.dispatch();
      p2.dispatch();
      expect(permitStore.inspect(scope).occupied).toBe(2);
      p1.finish("complete");
      p2.finish("complete");
      p1.close();
      p2.close();
    } finally {
      permitStore.close();
    }
  });

  test("2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts", async () => {
    if (!hasNativeExecutables()) return;

    const repo = join(tmpDir, "repo-turnrunner");
    initGitRepo(repo);
    const accountId = "acct-shared-turn";
    writeSingleModelConfig(repo, accountId);

    const store = new AccountStore({ configHome: process.env["THEMIS_CONFIG_HOME"] });
    await loginAccount({ provider: "claude-sub", accountId, store });

    const hub = new Hub(repo);
    hub.ensure();

    const captured: LaunchWorkerRequest[] = [];
    const spy = spyOn(BrokerKernel.prototype, "launchWorker").mockImplementation(async (req: LaunchWorkerRequest) => {
      captured.push(req);
      return makeOutcome(req, {
        telemetry: makeTelemetry(req.modelId, req.requestedThinkingLevel ?? "high"),
      });
    });

    try {
      const runner = new TurnRunner(hub);
      await runner.run("womovie-c8", "T001", repo, "coord role", "coord prompt");
      await runner.run("planner-opus", "T001-1-plan", repo, "planner role", "planner prompt");
      await runner.run("contract-glm", "T001-2-contract", repo, "contract role", "contract prompt");
      await runner.run("audit-sonnet", "T001-4-audit-pre", repo, "audit role", "audit prompt");
    } finally {
      spy.mockRestore();
    }

    expect(captured).toHaveLength(4);
    const expected: Array<{ worker: string; thinking: string }> = [
      { worker: "womovie-c8", thinking: "low" },
      { worker: "planner-opus", thinking: "high" },
      { worker: "contract-glm", thinking: "medium" },
      { worker: "audit-sonnet", thinking: "max" },
    ];
    for (let i = 0; i < expected.length; i += 1) {
      const req = captured[i]!;
      expect(req.workerName).toBe(expected[i]!.worker);
      expect(req.providerRef).toBe("claude-sub");
      expect(req.modelId).toBe("claude-sonnet-4-20250514");
      expect(req.requestedThinkingLevel).toBe(expected[i]!.thinking);
      expect(req.providerBundle.mode).toBe("subscription");
      expect(req.providerBundle.subscription_mode).toBe(true);
      expect(req.providerBundle.account_id).toBe(accountId);
      expect((req.providerBundle.provider_profile as Record<string, unknown>)["concurrency_limit"]).toBeGreaterThanOrEqual(2);
    }
  });

  test("3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock", async () => {
    if (!hasNativeExecutables()) return;

    const repo = join(tmpDir, "repo-concurrent");
    initGitRepo(repo);
    const accountId = "acct-concurrent";
    writeSingleModelConfig(repo, accountId);

    const store = new AccountStore({ configHome: process.env["THEMIS_CONFIG_HOME"] });
    await loginAccount({ provider: "claude-sub", accountId, store });

    const hub = new Hub(repo);
    hub.ensure();

    const receivedCalls: Array<{ path: string; auth: string; thinkingBudget: number | null; model: string }> = [];
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        model?: string;
        thinking?: { budget_tokens?: number };
      };
      const path = String(req.url ?? "");
      receivedCalls.push({
        path,
        auth: String(req.headers["authorization"] ?? ""),
        thinkingBudget: body.thinking?.budget_tokens ?? null,
        model: String(body.model ?? ""),
      });

      const mailArgs = JSON.stringify({
        to: "womovie-c8",
        in_reply_to: null,
        kind: "DELIVERY",
        disposition: "DELIVERED",
        summary: `concurrent ${path} finished`,
        verification: "checked",
        deviation: "无",
        decision_needed: "无",
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });

      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      res.write(
        `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id: `msg_${receivedCalls.length}`, model: "claude-sonnet-4-20250514", usage: { input_tokens: 80, output_tokens: 10 } } })}\n\n`,
      );
      res.write(
        `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `tu_${receivedCalls.length}`, name: "mail_send" } })}\n\n`,
      );
      res.write(
        `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: mailArgs } })}\n\n`,
      );
      res.write(
        `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 20 } })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });

    await new Promise<void>((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", rejectListen);
        resolveListen();
      });
    });
    const port = (server.address() as AddressInfo).port;

    let kernel: BrokerKernel | undefined;
    try {
      kernel = await BrokerKernel.open({
        repoRoot: repo,
        quizsCommand: [process.execPath, QUIZS_CLI_ENTRY],
        importLegacy: false,
      });

      const sharedBundlePlanner = buildQuizsProviderBundle(hub.root, "claude-sub", null, null, {
        account: accountId,
        model: "claude-sonnet-4-20250514",
        loopbackEndpoint: `http://127.0.0.1:${port}/planner`,
        testMode: true,
      });
      const sharedBundleContract = buildQuizsProviderBundle(hub.root, "claude-sub", null, null, {
        account: accountId,
        model: "claude-sonnet-4-20250514",
        loopbackEndpoint: `http://127.0.0.1:${port}/contract`,
        testMode: true,
      });

      const makeRootSet = (label: string) => {
        const build = join(tmpDir, `${label}-build`);
        const tmp = join(tmpDir, `${label}-tmp`);
        const draft = join(tmpDir, `${label}-draft`);
        mkdirSync(build, { recursive: true });
        mkdirSync(tmp, { recursive: true });
        mkdirSync(draft, { recursive: true });
        return { src: repo, build, tmp, draft };
      };

      // Launch planner-opus (thinking=high) and contract-glm (thinking=medium) concurrently sharing 1 account & permit store
      const [plannerOut, contractOut] = await Promise.all([
        kernel.launchWorker({
          taskId: "T001-1-plan",
          projectId: "proj_reuse",
          phase: "PLAN",
          workerName: "planner-opus",
          role: "planner",
          attemptPurpose: "STAGE",
          promptText: "Deliver plan via mail_send.",
          roots: makeRootSet("planner"),
          sourceManifestSha256: sha256Prefixed("src-reuse"),
          roleTools: [...V2_TOOLS],
          backendProfile: "TOOLS_ONLY",
          providerRef: "claude-sub",
          modelId: "claude-sonnet-4-20250514",
          requestedThinkingLevel: "high",
          degradationPolicy: "allow_explicit",
          requireRoleSchemaValidation: false,
          limits: { timeout_ms: 20_000, command_timeout_ms: 8_000, max_inference_calls: 4, max_tool_calls: 4 },
          providerBundle: sharedBundlePlanner,
        }),
        kernel.launchWorker({
          taskId: "T001-2-contract",
          projectId: "proj_reuse",
          phase: "CONTRACT",
          workerName: "contract-glm",
          role: "contractor",
          attemptPurpose: "STAGE",
          promptText: "Deliver contract via mail_send.",
          roots: makeRootSet("contract"),
          sourceManifestSha256: sha256Prefixed("src-reuse"),
          roleTools: [...V2_TOOLS],
          backendProfile: "TOOLS_ONLY",
          providerRef: "claude-sub",
          modelId: "claude-sonnet-4-20250514",
          requestedThinkingLevel: "medium",
          degradationPolicy: "allow_explicit",
          requireRoleSchemaValidation: false,
          limits: { timeout_ms: 20_000, command_timeout_ms: 8_000, max_inference_calls: 4, max_tool_calls: 4 },
          providerBundle: sharedBundleContract,
        }),
      ]);

      expect(
        plannerOut.normalizedCode,
        existsSync(plannerOut.stderrLog) ? readFileSync(plannerOut.stderrLog, "utf8") : "",
      ).toBe(V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
      expect(plannerOut.finalized).toBe(true);
      expect(plannerOut.logicalDisposition).toBe("DELIVERED");

      expect(
        contractOut.normalizedCode,
        existsSync(contractOut.stderrLog) ? readFileSync(contractOut.stderrLog, "utf8") : "",
      ).toBe(V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
      expect(contractOut.finalized).toBe(true);
      expect(contractOut.logicalDisposition).toBe("DELIVERED");

      expect(receivedCalls).toHaveLength(2);
      const plannerCall = receivedCalls.find((c) => c.path === "/planner")!;
      const contractCall = receivedCalls.find((c) => c.path === "/contract")!;
      expect(plannerCall.auth).toBe(`Bearer themis_stub_atok_claude-sub_${accountId}_v1`);
      expect(contractCall.auth).toBe(`Bearer themis_stub_atok_claude-sub_${accountId}_v1`);
      expect(plannerCall.model).toBe("claude-sonnet-4-20250514");
      expect(contractCall.model).toBe("claude-sonnet-4-20250514");
      // Per-post thinking overrides map to distinct Claude thinking token budgets (high=8192, medium=4096)
      expect(plannerCall.thinkingBudget).toBe(8192);
      expect(contractCall.thinkingBudget).toBe(4096);
    } finally {
      await kernel?.close();
      await new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      });
    }
  }, 45_000);
});
