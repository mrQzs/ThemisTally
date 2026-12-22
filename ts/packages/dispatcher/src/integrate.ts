// integrate（迁移第 ④b8b 片）：验证后落地（2.8.0）。建分支 → 在对象库里预演合并到当前分支末端 → 干净副本上跑合同检查
// （或沿用最近一次 check --fresh，2.10.0）→ 快进 → 标记 INTEGRATED → 清理。
//   - 主工作区从头到尾不停在 cherry-pick 的中间状态：合并用 git merge-tree 预演，检查在临时 worktree 里跑（末端 + 候选改动
//     未暂存，与 check --fresh 同一布局），主工作区只做最后一步 git merge --ff-only，有会被覆盖的本地改动时 git 拒绝。
//   - 落地要合同 integration 含 merge（建分支要 local_branch）；没有 merge 时做到验证为止，建好提交并打印落地命令，退出码 3。
//   - 尾注规则在 config 包，由 cli 交进来（同 branch）。
//   - --skip-if-tree（第 172 轮）：豁免只在合并后的树就是给的那棵时生效（hub 的落地预演已在那棵树上跑过全部门禁基准）。
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { utcNow } from "@themis/base/clock";
import { PyOut, pyFloatOf, pyGet, pyIntOf, pyItem, pyIter, pyJoinStrings, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { PyOSError, pyDecodeUtf8, pyDecodeUtf8Replace } from "@themis/base/pyio";
import { type PyDict, type PyValue, dumps } from "@themis/base/pyjson";
import { PyWinError, pathMkdir } from "@themis/base/pyos";
import { pidAlive } from "@themis/base/process";
import { displayPath, normcase, purePathStr, pyResolve } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, isDigitChar, pySplitlines, pyStrip } from "@themis/base/pyre";
import { pyMkdtemp } from "@themis/base/pytempfile";
import { pyEq } from "@themis/base/pyvalue";
import { cmdCleanup } from "./attempt-commands.ts";
import { type BranchArgs, type TrailerRules, branchTrailers, candidateCommit } from "./branch.ts";
import { firstPoints, headOf, nextNumber, pad3, raisedChecks, runCommandItem, stageIgnoredNativeBinaries, worktreeRoot } from "./command-runner.ts";
import { resolveCommit } from "./contract-plan.ts";
import { SHA_RE } from "./contract.ts";
import { gitIdentityProblem } from "./doctor.ts";
import { PASSING_VERDICTS, artifactMatchers, loadAttempt, logEvent, removeWorktree, setState, splitExtras, writeJson } from "./evidence.ts";
import { plannerAttemptPublicationErrors, requireAuthorizedAction, verifyInputs } from "./gates.ts";
import { snapshotTree, treeDrift } from "./gitops.ts";
import { plannerPaths, repoConfig } from "./kernel-config.ts";
import { compilePatterns, matches } from "./patterns.ts";
import { childEnv } from "./process-env.ts";
import { DispatchError, EXIT_BLOCKED, EXIT_FAIL, EXIT_OK, EXIT_USAGE, Repo, git, gitChecked, gitText, readJsonOr } from "./repo.ts";
import { getState, latestVerdict, resolveRunDir, taskAttempts } from "./status.ts";

const WIN = process.platform === "win32";
const s = pyStrValue;
const head12 = (text: string): string => firstPoints(text, 12);

export interface IntegrateArgs extends Pick<BranchArgs, "repo" | "run_dir" | "name" | "trailer" | "no_config_trailers"> {
  readonly dry_run: boolean;
  readonly skip: string | null;
  readonly reason: string | null;
  /** 第 172 轮：--skip 只在合并后的树就是这棵时生效。 */
  readonly skip_if_tree: string | null;
  readonly recheck: boolean;
  readonly keep_worktree: boolean;
  readonly keep_workspace: boolean;
  readonly while_running: boolean;
  /** 第 178 轮：这几条检查的时限至少放到给的秒数（编号=秒数）。 */
  readonly timeout_at_least?: readonly string[] | null;
  /** 第 240 轮：只与 --dry-run 一起用，stdout 只交一份 integration-preview.v1。 */
  readonly json?: boolean;
  /** 第 240 轮：合并预演用这个提交当基线（不给就是合同的 base_sha）。 */
  readonly merge_base?: string | null;
}

export const INTEGRATION_PREVIEW_SCHEMA = "integration-preview.v1";

/** 沿用的 check --fresh：哪次记录、几时结束、只差的规划路径、那次的结果。 */
interface Reuse {
  readonly record: string;
  readonly endedAt: PyValue;
  readonly plannerPaths: string[];
  readonly results: PyDict[];
}

/**
 * cmd_integrate：落地返回 0；冲突、检查没过、末端变了、快进被拒返回 1；验证通过而合同没授权 merge 返回 3。
 * 第 240 轮：--json 只与 --dry-run 一起用，进度文字收起，stdout 只交一份 integration-preview.v1（ok 为真退出 0，否则 1）；
 * --dry-run 不碰 hub 登记的 attempt、hub 的落地锁被拿着时不预演；--merge-base 换合并预演的基线。
 */
export async function cmdIntegrate(args: IntegrateArgs, out: PyOut, rules: TrailerRules): Promise<number> {
  integrateMode(args);
  if (args.json !== true) return integrate(args, out, rules, null);
  const preview: PyDict = new Map();
  await integrate(args, new SilentOut(), rules, preview);
  out.print(dumps(preview, { ensureAscii: false, indent: 2 }));
  return pyTruthy(pyItem(preview, "ok")) ? EXIT_OK : EXIT_FAIL;
}

/** pi_dispatch.integrate_mode（第 240 轮）：--json 只与 --dry-run 一起用，在找仓库之前报。 */
function integrateMode(args: IntegrateArgs): void {
  if (args.json === true && !args.dry_run) throw new DispatchError("--json 只与 --dry-run 一起用", EXIT_USAGE);
}

/** --json 时收起进度文字（Python 的 redirect_stdout）；stderr 照写。 */
class SilentOut extends PyOut {
  override print(): void {}

  override write(): void {}
}

/** pi_dispatch._integrate：正文；preview 不是 null 时（--json）每次写完记录都把 integration-preview.v1 填进去。 */
async function integrate(args: IntegrateArgs, out: PyOut, rules: TrailerRules, preview: PyDict | null): Promise<number> {
  const repo = Repo.discover(args.repo);
  const runDir = resolveRunDir(repo, args.run_dir);
  const [meta, contract] = loadAttempt(runDir);
  if (args.dry_run) refuseHubBusiness(repo, runDir, meta);
  const publication = plannerAttemptPublicationErrors(repo, runDir, contract);
  if (publication.length) throw new DispatchError(`planner-v2 发布门禁拒绝集成：${publication.join("；")}`, EXIT_BLOCKED);
  const problems = verifyInputs(runDir, meta, repo);
  if (problems.length) throw new DispatchError(`输入不一致（G0）：${problems.join("；")}`);
  requireAuthorizedAction(contract, "local_branch", true);
  const mayLand = (pyItem(pyItem(contract, "authorization"), "integration") as PyValue[]).includes("merge");
  const state = getState(runDir);
  const verdict = pyGet(latestVerdict(runDir), "verdict");
  if (state === "INTEGRATED") {
    throw new DispatchError(`attempt 已集成（ref ${s(pyGet(readJsonOr(path.join(runDir, "state.json"), new Map()), "ref"))}）`, EXIT_USAGE);
  }
  if (!(typeof verdict === "string" && PASSING_VERDICTS.includes(verdict)) || !PASSING_VERDICTS.includes(state)) {
    throw new DispatchError(`最新结论为 ${s(verdict)}（状态 ${state}）：只有 PASS / ACCEPTED_WITH_EXCEPTION 可以 integrate；返工或` +
      "规划端补完的候选照旧 branch --rework、手工集成，再 mark SUPERSEDED", EXIT_BLOCKED);
  }
  const checks = pyIter(pyItem(contract, "checks")) as PyDict[];
  let skip = checkSkips(args, checks);
  const mergeBase = args.merge_base != null ? resolveCommit(repo.root, args.merge_base) : null;
  if (args.merge_base != null && mergeBase === null) throw new DispatchError(`--merge-base ${args.merge_base} 不是这个仓库里的提交`, EXIT_USAGE);
  const raised =raisedChecks(checks, args.timeout_at_least ?? null, out);
  const symbolic = git(["symbolic-ref", "-q", "HEAD"], repo.root);
  if (symbolic.status !== 0) throw new DispatchError("主工作区是游离 HEAD：integrate 只落到当前分支，先切到要集成的分支", EXIT_USAGE);
  const target = pyStrip(pyDecodeUtf8Replace(symbolic.stdout));
  const head = gitText(["rev-parse", "HEAD"], repo.root);
  if (mayLand && !args.dry_run && !args.while_running) {
    const running = runningAttempts(repo);
    if (running.length) {
      throw new DispatchError(`有 attempt 正在运行或收集：${running.slice(0, 5).join(", ")}。落地会改动主工作区，它们的复审会把这次改动列为主工作区` +
        "变化；等它们结束再集成（调度器已退出的先 collect --recover），或加 --while-running 明确接受", EXIT_BLOCKED);
    }
  }
  const identity = gitIdentityProblem(repo.root);
  if (identity) throw new DispatchError(identity);
  const trailers = branchTrailers(repo, args, rules);
  const branch = candidateCommit(repo, runDir, meta, verdict, { name: args.name, rework: false, trailers, createRef: !args.dry_run, reuse: true });
  const branchName = branch.get("branch") ?? null;
  const candidate = branch.get("commit") as string;
  if (pyTruthy(branchName)) out.print(`分支 ${s(branchName)} → ${head12(candidate)}${branch.get("reused") ? "（复用已有分支）" : ""}`);
  const contractBase = pyItem(meta, "base_sha") as string;
  const base = mergeBase ?? contractBase;
  if (mergeBase !== null) out.print(`NOTE  按 --merge-base 合并：${head12(mergeBase)} 到候选的净改动合到当前末端（合同基线 ${head12(contractBase)}）`);
  if (git(["merge-base", "--is-ancestor", base, head], repo.root).status !== 0) {
    out.print(`NOTE  基线 ${head12(base)} 不在当前分支的历史里：按“基线→候选”的改动挑入当前末端（等同 cherry-pick）`);
  }
  const integrations = path.join(runDir, "integrations");
  pathMkdir(integrations, false, true);
  const number = nextNumber(integrations);
  const outDir = path.join(integrations, String(number).padStart(2, "0"));
  pathMkdir(outDir, false, false);
  const record = new Map<string, PyValue>([
    ["run", number], ["started_at", utcNow()], ["target", target], ["head", head], ["base_sha", contractBase], ["branch", branchName],
    ["candidate_commit", candidate], ["candidate_tree", branch.get("tree") ?? null], ["merge_authorized", mayLand], ["dry_run", Boolean(args.dry_run)],
    ["skipped_checks", skip], ["skip_reason", skip.length ? args.reason : null], ["landed", false],
  ]);
  if (mergeBase !== null) record.set("merge_base", mergeBase);
  const finish = (outcome: string, extra: [string, PyValue][] = []): void => {
    for (const [key, value] of [...extra, ["outcome", outcome], ["ended_at", utcNow()]] as [string, PyValue][]) record.set(key, value);
    writeJson(path.join(outDir, "integration.json"), record, true);
    logEvent(runDir, "integration", [["run", number], ["outcome", outcome], ["head", head], ["commit", record.get("commit") ?? null], ["target", target]]);
    if (preview !== null) for (const [key, value] of integrationPreview(repo, runDir, meta, outDir, record)) preview.set(key, value);
  };
  const [mergedTree, conflicts] = mergePreview(repo, base, head, candidate);
  if (mergedTree === null) {
    finish("conflict", [["conflicts", conflicts]]);
    out.print(`CONFLICT 候选与当前末端 ${head12(head)} 冲突：${conflicts.slice(0, 20).join(", ")}`);
    out.print(`什么都没落地${pyTruthy(branchName) ? `（只多了本地分支 ${s(branchName)}）` : ""}。以当前末端为基线出返工合同，或规划端手工合并后 mark SUPERSEDED。`);
    return EXIT_FAIL;
  }
  record.set("merged_tree", mergedTree);
  if (args.skip_if_tree) {
    const applied = mergedTree === args.skip_if_tree;
    record.set("skip_if_tree", new Map<string, PyValue>([["tree", args.skip_if_tree], ["applied", applied]]));
    if (!applied) {
      // 豁免的理由是“这几条已在那棵树上跑过”：要落地的不是那棵树，理由就不成立
      skip = [];
      record.set("skipped_checks", []);
      record.set("skip_reason", null);
      out.print(`NOTE  合并后的树 ${head12(mergedTree)} 不是 --skip-if-tree 给的 ${head12(args.skip_if_tree)}：豁免不生效，照常全跑`, { flush: true });
    }
  }
  const config = repoConfig(repo);
  const [env, removed] = childEnv(config);
  const grace = pyFloatOf(pyGet(config, "kill_grace_seconds", 15n));
  const artifacts = artifactMatchers(config);
  let reuse: Reuse | null = null;
  let reuseReason: string;
  if (args.recheck) reuseReason = "加了 --recheck";
  else if (skip.length) reuseReason = "加了 --skip：豁免只在重跑时成立";
  else [reuse, reuseReason] = freshCheckReuse(repo, runDir, checks, branch.get("tree") as string, mergedTree);
  // 照 Python 往同一个列表里追加：验证中途出错时，记录里有已经跑完的那几项
  const results: PyDict[] = [];
  let workspace: string | null = null;
  let modified: string[] = [];
  let unexpected: string[] = [];
  if (reuse !== null) {
    // 2.10.0：要落地的树与最近一次 check --fresh 测过的树只差规划文件，沿用那次的结果，不再把全量重跑一遍
    const from = reuse.record;
    results.push(...reuse.results.map((item) => new Map([...item, ["reused_from", from]])));
    record.set("checks_reused", new Map<string, PyValue>([["record", from], ["ended_at", reuse.endedAt], ["planner_paths", reuse.plannerPaths]]));
    const only = reuse.plannerPaths.length ? `只差规划文件 ${reuse.plannerPaths.slice(0, 5).join("、")}` : "完全相同";
    out.print(`检查沿用 ${from}（check --fresh，${pyTruthy(reuse.endedAt) ? s(reuse.endedAt) : "时间未知"} 结束）：当前末端 + 候选与那次测过的树${only}`, { flush: true });
  } else {
    out.print(`NOTE  在当前末端上重跑检查：${reuseReason}`, { flush: true });
    const root = worktreeRoot(repo, config);
    pathMkdir(root, true, true);
    const prefix = `${firstPoints(path.basename(repo.root), 16)}-${headOf(pyItem(meta, "task_id"), 24)}-a${pad3(pyIntOf(pyItem(meta, "attempt_no"), "%d format"))}-integrate-`;
    workspace = pyResolve(purePathStr(pyMkdtemp(prefix, root)));
    const verified = workspace;
    try {
      await verifyOnTip(repo, verified, head, mergedTree, meta, contract, raised, skip, args.reason, outDir, env, grace, out, results);
      const after = snapshotTree(verified, head, outDir, "integrate-after", pyGet(meta, "git_autocrlf"));
      const drift = treeDrift(verified, mergedTree, after);
      unexpected = splitExtras(drift.added, artifacts)[1];
      modified = drift.modified;
    } catch (error) {
      if (!(error instanceof DispatchError || error instanceof PyOSError || error instanceof PyWinError)) throw error;
      finish("workspace_failed", [["error", error.message], ["results", results]]);
      if (preview !== null) return EXIT_FAIL;
      throw new DispatchError(`无法在当前末端上验证（什么都没落地）：${error.message}`);
    } finally {
      if (!args.keep_workspace) removeWorktree(repo, verified);
    }
  }
  const ran = results.filter((item) => pyItem(item, "status") !== "skipped");
  const checksOk = ran.every((item) => !pyTruthy(pyGet(item, "required", true)) || pyTruthy(pyItem(item, "passed")));
  const passed = checksOk && !modified.length && !unexpected.length;
  const shown = `${ran.filter((item) => pyTruthy(pyItem(item, "passed"))).length}/${ran.length}${skip.length ? `，豁免 ${skip.join(",")}` : ""}` +
    `${reuse ? `，沿用 ${reuse.record}` : ""}`;
  for (const [key, value] of [
    ["results", results], ["checks_passed", checksOk], ["modified_by_checks", modified], ["unexpected_files_by_checks", unexpected.slice(0, 200)],
    ["workspace", workspace], ["workspace_kept", Boolean(args.keep_workspace && workspace)], ["env_removed", removed],
  ] as [string, PyValue][]) record.set(key, value);
  const shownRecord = displayPath(path.join(outDir, "integration.json"), repo.root);
  if (!passed) {
    finish("checks_failed");
    if (modified.length) out.print(`WARN  检查修改了文件：${modified.slice(0, 10).join(", ")}`);
    if (unexpected.length) out.print(`WARN  检查产生了新文件：${unexpected.slice(0, 10).join(", ")}（缓存或报告类加入 .gitignore 或 check_artifact_patterns）`);
    out.print(`当前末端 ${head12(head)} + 候选上的检查没有全部通过（${shown}）：什么都没落地 · ${shownRecord}`);
    return EXIT_FAIL;
  }
  if (args.dry_run) {
    finish("verified");
    out.print(`验证通过（dry-run，没有建提交、没有落地）：当前末端 ${head12(head)} + 候选，检查 ${shown} · ${shownRecord}`);
    return EXIT_OK;
  }
  const messageFile = path.join(outDir, "message.txt");
  writeFileSync(messageFile, commitMessageBytes(repo, candidate));
  const commit = gitText(["commit-tree", mergedTree, "-p", head, "-F", messageFile], repo.root);
  record.set("commit", commit);
  const shownRun = displayPath(runDir, repo.root);
  if (!mayLand) {
    finish("verified_not_authorized");
    out.print(`验证通过（检查 ${shown}），但合同 integration 没有 merge：没有落地。提交 ${head12(commit)} 已建好，落地命令：`);
    out.print(`  git merge --ff-only ${commit}`);
    out.print(`  bash scripts/dispatch-pi.sh mark ${shownRun} INTEGRATED --ref ${commit}`);
    return EXIT_BLOCKED;
  }
  const nowTarget = pyStrip(pyDecodeUtf8Replace(git(["symbolic-ref", "-q", "HEAD"], repo.root).stdout));
  const nowHead = pyStrip(pyDecodeUtf8(git(["rev-parse", "--verify", "--quiet", "HEAD"], repo.root).stdout));
  if (nowTarget !== target || nowHead !== head) {
    finish("head_moved", [["now_head", nowHead], ["now_target", nowTarget]]);
    out.print(`分支末端在验证期间变了（${head12(head)} → ${head12(nowHead || "?")}）：什么都没落地，重跑 integrate。`);
    return EXIT_FAIL;
  }
  const ff = git(["merge", "--ff-only", commit], repo.root);
  if (ff.status !== 0) {
    const error = pyStrip(pyDecodeUtf8Replace(ff.stderr) || pyDecodeUtf8Replace(ff.stdout));
    finish("ff_refused", [["error", tailPoints(error, 2000)]]);
    out.print(`快进被拒：${tailPoints(error, 600)}`);
    out.print(`什么都没落地。提交 ${head12(commit)} 已建好：处理主工作区（例如只差换行符的文件按约定统一）之后 git merge --ff-only ${commit}，` +
      `再 mark ${shownRun} INTEGRATED --ref ${commit}`);
    return EXIT_FAIL;
  }
  record.set("landed", true);
  finish("landed");
  setState(runDir, "INTEGRATED", [["ref", commit], ["reason", `integrate ${String(number).padStart(2, "0")}`], ["previous_state", state]]);
  const shownTarget = target.startsWith("refs/heads/") ? target.slice("refs/heads/".length) : target;
  out.print(`已集成 ${displayPath(runDir, repo.runsDir)} → ${shownTarget} ${head12(commit)}（基于 ${head12(head)}，检查 ${shown}，分支 ${s(branchName)}）`);
  if (!args.keep_worktree) {
    try {
      cmdCleanup({ repo: args.repo, run_dir: runDir, force: false }, out);
    } catch (error) {
      if (!(error instanceof DispatchError)) throw error;
      out.print(`NOTE  集成已完成；attempt 的 worktree 没有清理：${error.message}`);
    }
  }
  return EXIT_OK;
}

/** --skip 与 --reason：去空白、去空项；不是合同里的检查报“未知检查”（按码点排序），有 --skip 就要有 --reason。 */
function checkSkips(args: IntegrateArgs, checks: readonly PyDict[]): string[] {
  const skip = (args.skip ?? "").split(",").map(pyStrip).filter(Boolean);
  const ids = checks.map((item) => pyItem(item, "id"));
  const unknown = [...new Set(skip)].filter((item) => !ids.some((id) => pyEq(id, item))).sort(cmpCodePoints);
  if (unknown.length) throw new DispatchError(`未知检查：${unknown.join(", ")}`, EXIT_USAGE);
  if (skip.length && !pyStrip(args.reason ?? "")) {
    throw new DispatchError("--skip 需要 --reason：写明这项检查为什么在当前末端上不成立（例如只对基线成立）", EXIT_USAGE);
  }
  if (args.skip_if_tree && !skip.length) throw new DispatchError("--skip-if-tree 需要 --skip：它只决定豁免在哪棵树上生效", EXIT_USAGE);
  return skip;
}

/**
 * pi_dispatch._refuse_hub_business（第 240 轮，路线图 D4 第 4 项）：--dry-run 的两条拒绝，只读信箱、不拿锁。
 *   - hub 登记的 attempt：合同任务是某个主任务的 contract_task，或者路径就是它记的 exec.run_dir。没有账本就不是；账本读不了照拒绝。
 *   - hub 的落地锁 .land 有活着的持有者（判法同 kit_hub.lock_alive：owner.json 还没写好也算拿着）。
 */
function refuseHubBusiness(repo: Repo, runDir: string, meta: PyValue): void {
  const ledger = path.join(repo.agentDir, "mailbox", "ledger", "state.json");
  if (existsSync(ledger)) {
    const data = readJsonOr(ledger, null);
    const tasks = data instanceof Map ? pyGet(data, "tasks", new Map()) : null;
    if (!(tasks instanceof Map)) {
      throw new DispatchError(`hub 的账本 ${displayPath(ledger, repo.root)} 读不了或不是账本的样子：分不清这个 attempt 归不归 hub 管，先不预演`, EXIT_BLOCKED);
    }
    const own = normcase(pyResolve(runDir));
    for (const [name, ts] of tasks as PyDict) {
      if (!(ts instanceof Map)) continue;
      const exec = pyGet(ts, "exec");
      const recorded = exec instanceof Map ? pyGet(exec, "run_dir") : null;
      if (pyEq(pyGet(ts, "contract_task"), pyItem(meta, "task_id")) || (typeof recorded === "string" && normcase(pyResolve(recorded)) === own)) {
        throw new DispatchError(`这个 attempt 由 hub 管，落地由 hub 做（主任务 ${s(name)}）`, EXIT_BLOCKED);
      }
    }
  }
  const lock = path.join(repo.agentDir, "mailbox", ".land");
  if (isDir(lock)) {
    const read = readJsonOr(path.join(lock, "owner.json"), new Map());
    const owner: PyDict = read instanceof Map ? read : new Map();
    const pid = pyGet(owner, "pid");
    if (!(typeof pid === "bigint" && pidAlive(Number(pid)) === false)) {
      const at = pyGet(owner, "at");
      throw new DispatchError(`hub 的落地锁 ${displayPath(lock, repo.root)} 有人拿着（pid ${pyTruthy(pid) ? s(pid) : "未知"}，${pyTruthy(at) ? s(at) : "时间未知"} 起）：` +
        "主任务结项落地与站主的 exclusive 都拿这把锁，等它放开再预演", EXIT_BLOCKED);
    }
  }
}

/** pi_dispatch._integration_preview（第 240 轮）：integrate --dry-run --json 交的 integration-preview.v1，由刚写下的记录得出。 */
function integrationPreview(repo: Repo, runDir: string, meta: PyValue, outDir: string, record: PyDict): PyDict {
  const mergeBase = (pyTruthy(pyGet(record, "merge_base")) ? pyGet(record, "merge_base") : pyItem(record, "base_sha")) as string;
  const head = pyItem(record, "head") as string;
  const reused = pyGet(record, "checks_reused");
  return new Map<string, PyValue>([
    ["schema_version", INTEGRATION_PREVIEW_SCHEMA], ["attempt", displayPath(runDir, repo.runsDir)], ["run_dir", displayPath(runDir, repo.root)],
    ["contract", `${s(pyItem(meta, "task_id"))}.v${s(pyItem(meta, "plan_version"))}`], ["target", pyItem(record, "target")],
    ["base", pyItem(record, "base_sha")], ["head", head], ["merge_base", mergeBase], ["landing", landing(repo, mergeBase, head)],
    ["candidate_tree", pyItem(record, "candidate_tree")], ["merged_tree", pyGet(record, "merged_tree")], ["conflicts", pyGet(record, "conflicts", [])],
    ["checks_reused", pyTruthy(reused) ? new Map<string, PyValue>([["record", pyItem(reused, "record")], ["ended_at", pyItem(reused, "ended_at")]]) : null],
    ["checks", (pyIter(pyGet(record, "results", [])) as PyDict[]).map((item) => previewCheck(repo, runDir, item))],
    ["modified_by_checks", pyGet(record, "modified_by_checks", [])], ["unexpected_files_by_checks", pyGet(record, "unexpected_files_by_checks", [])],
    ["ok", pyEq(pyItem(record, "outcome"), "verified")], ["reasons", previewReasons(record)],
    ["record", displayPath(path.join(outDir, "integration.json"), repo.root)],
  ]);
}

/** pi_dispatch._landing：ff 末端就是基线或在它之前；merge 基线在末端的历史里；cherry-pick 不在。 */
function landing(repo: Repo, base: string, head: string): string {
  if (git(["merge-base", "--is-ancestor", head, base], repo.root).status === 0) return "ff";
  if (git(["merge-base", "--is-ancestor", base, head], repo.root).status === 0) return "merge";
  return "cherry-pick";
}

/** pi_dispatch._preview_check：日志路径相对仓库根，沿用的 check --fresh 记在 checks/ 下，重跑的记在 integrations/ 下。 */
function previewCheck(repo: Repo, runDir: string, item: PyDict): PyDict {
  const log = pyGet(item, "log");
  const folder = path.join(runDir, pyTruthy(pyGet(item, "reused_from")) ? "checks" : "integrations");
  return new Map<string, PyValue>([
    ["id", pyGet(item, "id")], ["required", pyGet(item, "required", true)], ["status", pyGet(item, "status")], ["passed", pyGet(item, "passed")],
    ["seconds", pyGet(item, "wall_seconds")], ["log", typeof log === "string" ? displayPath(path.join(folder, log), repo.root) : null],
    ["reused_from", pyGet(item, "reused_from")],
  ]);
}

/** pi_dispatch._preview_reasons：没过的原因，与文字输出说的一样。 */
function previewReasons(record: PyDict): string[] {
  const outcome = pyItem(record, "outcome");
  if (outcome === "conflict") return [`候选与当前末端 ${head12(pyItem(record, "head") as string)} 冲突：${(pyItem(record, "conflicts") as string[]).slice(0, 20).join(", ")}`];
  if (outcome === "workspace_failed") return [`无法在当前末端上验证：${s(pyItem(record, "error"))}`];
  const reasons = (pyIter(pyGet(record, "results", [])) as PyDict[])
    .filter((item) => pyItem(item, "status") !== "skipped" && pyTruthy(pyGet(item, "required", true)) && !pyTruthy(pyItem(item, "passed")))
    .map((item) => `检查 ${s(pyItem(item, "id"))} ${s(pyItem(item, "status"))}${pyTruthy(pyGet(item, "reason")) ? `：${s(pyItem(item, "reason"))}` : ""}`);
  const modified = pyGet(record, "modified_by_checks", []) as string[];
  const unexpected = pyGet(record, "unexpected_files_by_checks", []) as string[];
  if (modified.length) reasons.push(`检查修改了文件：${modified.slice(0, 10).join(", ")}`);
  if (unexpected.length) reasons.push(`检查产生了新文件：${unexpected.slice(0, 10).join(", ")}`);
  return reasons;
}

/** 在验证副本里：末端 + 合并结果的改动（未暂存），setup，再逐项跑检查（豁免的记 skipped），结果追加进 results。 */
async function verifyOnTip(
  repo: Repo, workspace: string, head: string, mergedTree: string, meta: PyValue, contract: PyDict, checks: readonly PyDict[], skip: readonly string[],
  reason: string | null, outDir: string, env: ReadonlyMap<string, string>, grace: number, out: PyOut, results: PyDict[],
): Promise<void> {
  gitChecked(["worktree", "add", "--detach", workspace, head], repo.root);
  const patch = path.join(outDir, "integration.patch");
  writeFileSync(patch, gitChecked(["diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-renames", "--full-index", "--src-prefix=a/", "--dst-prefix=b/",
    head, mergedTree], repo.root).stdout);
  if (statSync(patch).size > 0) gitChecked(["apply", "--binary", "--whitespace=nowarn", patch], workspace);
  const autocrlf = pyGet(meta, "git_autocrlf");
  if (snapshotTree(workspace, head, outDir, "integrate", autocrlf) !== mergedTree) throw new DispatchError(`验证副本与合并结果不一致：${workspace}`);
  stageIgnoredNativeBinaries(repo.root, workspace);
  const setup = pyIter(pyItem(contract, "setup")) as PyDict[];
  if (setup.length) {
    const setupDir = path.join(outDir, "setup");
    pathMkdir(setupDir, false, false);
    for (const item of setup) {
      const result = await runCommandItem(item, workspace, env, setupDir, grace);
      if (!result.get("passed")) throw new DispatchError(`验证副本的 setup ${s(pyItem(item, "id"))} 失败：${s(result.get("reason") ?? null)}`);
    }
    if (snapshotTree(workspace, head, outDir, "integrate-setup", autocrlf) !== mergedTree) {
      throw new DispatchError("setup 改动了验证副本中的文件或产生了未忽略的新文件");
    }
  }
  for (const item of checks) {
    const id = pyItem(item, "id");
    if (typeof id === "string" && skip.includes(id)) {
      results.push(new Map<string, PyValue>([["id", id], ["required", pyGet(item, "required", true)], ["status", "skipped"], ["passed", null], ["reason", reason]]));
      out.print(`CHECK ${id} skipped（${s(reason)}）`, { flush: true });
      continue;
    }
    out.print(`CHECK ${s(id)} ...`, { flush: true });
    const result = await runCommandItem(item, workspace, env, outDir, grace);
    results.push(result);
    out.print(`CHECK ${s(id)} ${s(result.get("status") ?? null)} ${pyTruthy(result.get("reason") ?? null) ? s(result.get("reason") as PyValue) : ""}`, { flush: true });
  }
}

/** _running_attempts：正在运行或收集的 attempt（落地会改动主工作区，它们的复审会把这次改动列为主工作区变化）。 */
export function runningAttempts(repo: Repo): string[] {
  const found: string[] = [];
  for (const task of listDirNames(repo.runsDir).sort(cmpCodePoints)) {
    for (const attempt of taskAttempts(repo, task)) {
      if (["RUNNING", "COLLECTING"].includes(getState(attempt))) found.push(displayPath(attempt, repo.runsDir));
    }
  }
  return found;
}

/** _merge_preview：在对象库里预演“基线→候选”合并到 head，不碰任何工作区。返回（合并后的树或 null, 冲突文件）。 */
function mergePreview(repo: Repo, base: string, head: string, commit: string): [string | null, string[]] {
  const proc = git(["merge-tree", "--write-tree", "--name-only", `--merge-base=${base}`, head, commit], repo.root);
  const lines = pySplitlines(pyDecodeUtf8Replace(proc.stdout));
  if (![0, 1].includes(proc.status) || !lines.length || !SHA_RE.test(pyStrip(lines[0] as string))) {
    throw new DispatchError(`git merge-tree --write-tree 失败（需要 Git 2.40 以上）：${pyStrip(pyDecodeUtf8Replace(proc.stderr)) || proc.status}`);
  }
  if (proc.status === 0) return [pyStrip(lines[0] as string), []];
  const conflicts: string[] = [];
  for (const line of lines.slice(1)) {
    if (!pyStrip(line)) break;
    conflicts.push(pyStrip(line));
  }
  return [null, [...new Set(conflicts)].sort(cmpCodePoints)];
}

/** _commit_message_bytes：提交说明的原始字节（cat-file，不经 log 的格式化，末尾换行不多不少）。 */
function commitMessageBytes(repo: Repo, commit: string): Buffer {
  const raw = gitChecked(["cat-file", "commit", commit], repo.root).stdout;
  const at = raw.indexOf(Buffer.from([10, 10]));
  return at < 0 ? Buffer.alloc(0) : raw.subarray(at + 2);
}

/**
 * _fresh_check_reuse（2.10.0）：能否沿用最近一次 check --fresh 的结果。那次记录要干净：没有中止，测的是同一棵候选树，合同的
 * 每条检查都跑过，必要检查全过，没有改动候选文件或产生新文件；合并后的树相对候选树只能在规划路径下有差异。返回（沿用信息, 不能沿用的原因）。
 */
function freshCheckReuse(repo: Repo, runDir: string, checks: readonly PyDict[], candidateTree: string, mergedTree: string): [Reuse | null, string] {
  const root = path.join(runDir, "checks");
  // sorted(…, key=int(name), reverse=True)：倒序但相等的键保持原来的次序
  const numbered = listDirNames(root).filter((name) => name.length > 0 && codePoints(name).every(isDigitChar))
    .map((name, index) => ({ name, index, value: pyIntOf(name, "int()") }))
    .sort((a, b) => (a.value === b.value ? a.index - b.index : a.value < b.value ? 1 : -1));
  let latest: [string, PyDict] | null = null;
  for (const { name } of numbered) {
    const data = readJsonOr(path.join(root, name, "checks.json"), null);
    if (!(data instanceof Map)) continue;
    // 2.10.0 之前中止的记录没有 mode：建不起干净副本的那种只会出自 --fresh
    if (pyEq(pyGet(data, "mode"), "fresh") || (!pyTruthy(pyGet(data, "mode")) && pyEq(pyGet(data, "aborted"), "fresh_workspace_failed"))) {
      latest = [name, data];
      break;
    }
  }
  if (latest === null) return [null, "没有 check --fresh 的记录"];
  const [name, data] = latest;
  const label = `checks/${name}`;
  if (pyTruthy(pyGet(data, "aborted"))) return [null, `最近一次 check --fresh（${label}）中止了：${s(pyItem(data, "aborted"))}`];
  if (!pyEq(pyGet(data, "candidate_tree"), candidateTree)) return [null, `${label} 测的不是这个候选树`];
  const results = pyIter(pyTruthy(pyGet(data, "results")) ? pyGet(data, "results") : []).filter((item): item is PyDict => item instanceof Map);
  const ran = results.map((item) => pyGet(item, "id"));
  const missing = checks.map((item) => pyItem(item, "id")).filter((id) => !ran.some((value) => pyEq(value, id)));
  if (missing.length) return [null, `${label} 没有跑 ${pyJoinStrings(", ", missing)}`];
  const failed = results.filter((item) => pyTruthy(pyGet(item, "required", true)) && !pyTruthy(pyGet(item, "passed"))).map((item) => s(pyGet(item, "id")));
  if (failed.length || !pyTruthy(pyGet(data, "all_required_passed"))) return [null, `${label} 的必要检查没有全过（${failed.join(", ") || "all_required_passed 为假"}）`];
  if (pyTruthy(pyGet(data, "modified_by_checks")) || pyTruthy(pyGet(data, "unexpected_files_by_checks"))) return [null, `${label} 的检查改动了候选文件或产生了新文件`];
  let extra: string[] = [];
  if (mergedTree !== candidateTree) {
    const raw = gitChecked(["diff-tree", "-r", "--no-renames", "--name-only", "-z", candidateTree, mergedTree], repo.root).stdout;
    extra = pyDecodeUtf8Replace(raw).split(String.fromCharCode(0)).filter(Boolean);
    const compiled = compilePatterns(plannerPaths(repoConfig(repo)), WIN);
    const outside = extra.filter((file) => !matches(compiled, file));
    if (outside.length) {
      return [null, `当前末端相对候选多了规划路径之外的改动：${outside.slice(0, 5).join("、")}${outside.length > 5 ? ` 等 ${outside.length} 个` : ""}`];
    }
  }
  return [{ record: label, endedAt: pyGet(data, "ended_at"), plannerPaths: extra.slice(0, 200), results }, ""];
}

/** text[-count:]（按码点）。 */
const tailPoints = (text: string, count: number): string => codePoints(text).slice(-count).join("");

/** 目录下的子目录名，照 Path.iterdir 的次序（是目录才列，不是目录时为空）。 */
function listDirNames(dir: string): string[] {
  if (!isDir(dir)) return [];
  return readdirSync(dir).filter((name) => isDir(path.join(dir, name)));
}

function isDir(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}
