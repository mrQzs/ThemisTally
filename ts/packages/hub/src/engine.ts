// 调度循环的 Engine（迁移第 ⑤i 片）：kit_hub.py 的 Engine 全部方法，模块函数 resumed_session、release_dependents、land，常数 REDELIVER_TEXT。
// ⑤i1 是工人一侧与结项（escalate、worker_job 一族、recheck_exec、handle_pass、after_land）；⑤i2 是选信与协调人一侧（next_job、step、
// report_step_error、fail_stage、coordinator_turn、route、deliver_coordinator_letter、write_brief）。续接一族在 requeue.ts。
// deps 只给契约用（⑤i 设计稿第 2、3 节）：用例当时换掉的内层函数照记录注入，各片的 deps 原样往下传；生产调用方不传。
// 一步之内严格串行 await，次序与 Python 的同步调用一致。ts、state、回合的结果与工人的输出里，容器的取键与报错照 Python；标量照内核与
// 回合实际写出的类型（violations 是文字的列表、rate_limited_until 是整数之类），别的类型不照 Python 处理。
import { existsSync, mkdirSync, statSync, unlinkSync } from "node:fs";
import { newMsgId, nowMicros, utcCompact, utcNow } from "@themis/base/clock";
import { readText, writeTextAtomic } from "@themis/base/fsutil";
import { pyCaught, pyExceptionName } from "@themis/base/pyexc";
import { PyCrash, pyGet, pyIntOf, pyItem, pyIter, pyLenValue, pyRepr, pyStrValue, pyTruthy, pyTypeName } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { pyRename } from "@themis/base/pyos";
import { purePathName, purePathStr } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pyRstrip, pySplit, pySplitlines, pyStrip } from "@themis/base/pyre";
import { pyEq } from "@themis/base/pyvalue";
import { pathArg } from "@themis/dispatcher/evidence";
import { DispatchError } from "@themis/dispatcher/repo";
import { acceptContract, acceptGatePre } from "./accept.ts";
import {
  formatRepoBounceBriefHeader,
  issueBallotForSend,
  serializePyValue,
  validateBallotBeforeSend,
  validateRepoBounceBeforeSend,
} from "./ballot.ts";
import { voidBudgetQueue } from "./budgetqueue.ts";
import {
  AUTO_JEV, BUSY_GUARD, CLEAN_REBOOT_REWORK_THRESHOLD, COORDINATOR, EXIT_BLOCKED, EXIT_USAGE, FIELDS, INFO_TYPES, INPUT_FILE_LIMIT, KERNEL, MAX_STAGE_REWORKS, OWNER, PAUSE_TYPES, QUIZS_ISOLATION_UNRESTORED,
  ROSTER, type RosterSpec, SENDER_ALIAS, STAGE_WORKER, TIMEOUT_RESTART_NOTE, VERDICTS, WORKER_RETRIES_AFTER_TIMEOUT, WORKERS,
} from "./constants.ts";

const READ_TOOL_NAMES: readonly string[] = ["fs_read", "fs_list", "fs_search", "read", "grep", "find", "ls"];
import { archiveJevAdvisoryRebuttalsEvidence, archiveStubPenetrationEvidence, formatVerifiedStructuredBlockers, verifyAuditPostForensics, verifyAuditPreForensics } from "./audit-forensics.ts";
import { contractPaths, dodCoverageProblems, externalFactProblems, unverifiedFacts } from "./contract.ts";
import { HubError } from "./errors.ts";
import { noteCarry, recheckTarget, reworkCarry } from "./exec.ts";
import { type GatePostDeps, REAL_GATE_POST_DEPS, acceptGatePost, applyCandidate, ensureWorktree, seedWhitebox } from "./gatepost.ts";
import { LaneBusy, withHeavyLane } from "./heavy.ts";
import { removeInputs, stageInputs } from "./inputs.ts";
import { git } from "./kernel.ts";
import { type LandDeps, REAL_LAND_DEPS, finalize, landingBlockers, tidyFinished } from "./land.ts";
import { letterErrors, parseLetter, renderLetter, stageOf } from "./letters.ts";
import { DirLock, type Hub, HubState, capLetters, holdLetters, keepPrevious, letterMain, releaseHeld } from "./mailbox.ts";
import { spendCapProblem } from "./spend.ts";
import { afterTaskSummaries, letterFromOutput, rolePrompt, turnPrompt } from "./prompt.ts";
import { isolationAsk, repairIsolation } from "./quizs.ts";
import { runnerElsewhere } from "./requeue.ts";
import { validateTombstone } from "./tombstone.ts";
import { validateSignatureGaps } from "./surface.ts";
import { defectRulingProblems } from "./mutation-quota.ts";
import { extractNormativeContract } from "./normative.ts";
import { validatePlanRepoNavigation } from "./navigation.ts";
import { EXEC_LAND_RETRY_SECONDS, ExecEnvFailed, LandBusy, execEnvFailed, finishExec, runExec, runJev } from "./runexec.ts";
import { REAL_SWEEP_DEPS, type SweepDeps, regressionSweep, rehearsalLetter, rehearseAndTell, warnDirtyLanding, withSweepWindow } from "./sweep.ts";
import { gatePostModeOf, guard, guardStart, hotfixReason, invalidateAfter, moveBase, renderRoutineBrief, routineMoves, stageBusy } from "./taskstate.ts";
import { gateClaimFingerprint, type TriageDecision, validateTriageVerdict } from "./triage.ts";
import { REDELIVER_CLOCK, REDELIVER_TIMEOUT_LETTER, lastPlan, redeliveryLimit } from "./redeliver.ts";
import { TurnRunner } from "./turn.ts";

const LF = String.fromCharCode(10);

/** 第 108 轮：交付没过内核核验时，同一会话里当场重交那一回合收到的话（%s 是核验的问题，一行一条）。 */
export const REDELIVER_TEXT = `内核核验没过（交付已收到，同一会话里当场重交一次）：${LF}%s${LF}${LF}照这些改，在这一回合里重新交差。`
  + "要协调人或站主定、你自己改不了的，交“阻塞”信说明原因，不要原样重交。";

/** Engine 用到的 runner：TurnRunner.run 的签名。 */
export interface EngineRunner {
  run(agent: string, sessionKey: string, workspace: string, rolePrompt: string, prompt: string,
    retryOf?: string | null, fresh?: boolean, inputs?: string | null, sessionId?: string | null): Promise<PyDict>;
  /** 第 241 轮（候选 #127）：当场重交那一回合期间由 redeliver 设的时限（秒），TurnRunner 照它封顶；用例的假 runner 可以没有。 */
  turnLimit?: number | null;
}

/** 用例当时换掉、契约照记录注入的函数，连同各片 deps 的并集；缺省是真的。Engine 调下去时把自己的 deps 原样传下去。 */
export interface EngineDeps extends SweepDeps, LandDeps, GatePostDeps {
  readonly ensureWorktree: (hub: Hub, ts: PyDict, kind: string, commit: PyValue, deps: EngineDeps) => Promise<string>;
  readonly applyCandidate: (hub: Hub, ts: PyDict, deps: EngineDeps) => Promise<string>;
  readonly seedWhitebox: (hub: Hub, ts: PyDict, workspace: string) => Promise<string | null>;
  readonly rolePrompt: (agent: string) => string;
  /** 第 233 轮：state 是 workerJob 这一步读出的状态（runExec 派遣之前先落盘）；用例换上的替身照记录注入，不看它。 */
  readonly runExec: (hub: Hub, ts: PyDict, deps: EngineDeps, state?: StateLike | null) => Promise<PyDict>;
  readonly runJev: (hub: Hub, ts: PyDict, suffix: string, deps: EngineDeps) => Promise<PyDict>;
  readonly finalize: (hub: Hub, ts: PyDict, deps: EngineDeps) => Promise<[boolean, string]>;
  readonly tidyFinished: (hub: Hub, ts: PyDict, reason: string, deps: EngineDeps) => Promise<string[]>;
  readonly regressionSweep: (hub: Hub, ts: PyDict, deps: EngineDeps) => Promise<[boolean, string]>;
  /** ⑤i2：step 每一步先放回到点的扣信（4778 的 hold_until_called 换掉它）。 */
  readonly releaseHeld: (hub: Hub) => Promise<string[]>;
  /** INPUT_FILE_LIMIT（inputs_fixture 改成 64）：交给 stageInputs 的 options.limit。 */
  readonly inputFileLimit: number;
  /** 第 235 轮（候选 #118）：kit_hub.isolation_ask，问 Quizs 的原生 runner 一次（用例换上的照记录注入）。 */
  readonly isolationAsk: (flag: string, workspace: string) => Promise<[number, string] | null>;
}

export const REAL_ENGINE_DEPS: EngineDeps = {
  ...REAL_GATE_POST_DEPS,
  ...REAL_LAND_DEPS,
  ...REAL_SWEEP_DEPS,
  ensureWorktree: (hub, ts, kind, commit, deps) => ensureWorktree(hub, ts, kind, commit, deps),
  applyCandidate: (hub, ts, deps) => applyCandidate(hub, ts, deps),
  seedWhitebox: (hub, ts, workspace) => seedWhitebox(hub, ts, workspace),
  rolePrompt: (agent) => rolePrompt(agent),
  runExec: (hub, ts, deps, state) => runExec(hub, ts, deps, state ?? null),
  runJev: (hub, ts, suffix, deps) => runJev(hub, ts, suffix, deps),
  finalize: (hub, ts, deps) => finalize(hub, ts, deps),
  tidyFinished: (hub, ts, reason, deps) => tidyFinished(hub, ts, reason, deps),
  regressionSweep: (hub, ts, deps) => regressionSweep(hub, ts, deps),
  releaseHeld: (hub) => releaseHeld(hub),
  inputFileLimit: INPUT_FILE_LIMIT,
  isolationAsk: (flag, workspace) => isolationAsk(flag, workspace),
};

/** load_state 读出来的（三方合并写），或者用例手搭的字典（整份写）。 */
export type StateLike = HubState | PyDict;

/** 第 237 轮（候选 #120）：协调人跳过主任务之前等信箱状态锁的秒数。站主的 send 拿着它投信、改状态，不到一秒。 */
export const SETTLED_STATE_WAIT = 5.0;

/**
 * kit_hub.settled_state（第 237 轮，候选 #120）：拿着信箱的状态锁（hub.root/.lock）重读 state.json。站主的 send 拿着这把锁先投信、再把主任务
 * 从 blocked 改回 active：runner 在这两步之间读到的状态是旧的。锁被别的命令占着、SETTLED_STATE_WAIT 秒内拿不到时照常读：那时投这封信的那一次
 * 早已存完状态。
 */
export function settledState(hub: Hub): HubState {
  let lock: DirLock;
  try {
    lock = new DirLock(purePathStr(hub.root, ".lock"), SETTLED_STATE_WAIT).acquire();
  } catch (error) {
    if (!(error instanceof HubError) || error.code !== EXIT_BLOCKED) throw error;
    return hub.loadState();
  }
  try {
    return hub.loadState();
  } finally {
    lock.release();
  }
}

/** land 用到的那两个方法：用例可以给一个只有这两个方法的假 Engine（4001）。 */
export interface Landing {
  handlePass(state: StateLike, meta: ReadonlyMap<string, string>): Promise<void>;
  afterLand(main: string): Promise<void>;
}

/** config hub recheck 给 recheckExec 的两个钩子（kit_hub.Engine.recheck_exec 的 check、after，第 239 轮）。 */
export interface RecheckHooks {
  readonly check?: (state: HubState, ts: PyDict | null) => void;
  readonly after?: (exec: PyValue) => void;
}

export interface DeliverLetterOptions {
  readonly triageVerdict?: PyValue | undefined;
  readonly tombstone?: PyValue | undefined;
  readonly repoBounce?: PyValue | undefined;
  readonly ballot?: PyValue | undefined;
  readonly batchLetters?: readonly PyValue[] | undefined;
}

export interface ValidatedCoordinatorDelivery {
  readonly item: PyDict;
  readonly sender: string;
  readonly meta: Map<string, string>;
  readonly fields: PyDict;
  readonly main: string | null;
  readonly suffix: string | null;
  readonly ts: PyDict | null;
  readonly kind: string;
  readonly to: string;
  readonly needsTriage: boolean;
  readonly expectedDecision: TriageDecision | null;
  readonly triageRecord: PyDict | null;
  readonly carry: Awaited<ReturnType<typeof reworkCarry>>[0];
  readonly rawTombstone: PyValue;
  readonly tombstoneRecord: PyDict | null;
  readonly repoBounceRecord: PyDict | null;
  readonly rawBallot: PyValue;
  readonly batchLetters: PyValue[];
}

export interface ApplyCoordinatorDeliveryOptions {
  readonly saveState?: boolean;
  readonly briefPrefix?: string | null;
  readonly preserveCleanTombstone?: boolean;
  readonly tombstoneEvidencePath?: string | null;
  readonly createdFiles?: string[];
}

/** 调度循环的 Engine（迁移第 ⑤i 片） */
export class Engine implements Landing {
  readonly hub: Hub;
  runner: EngineRunner;
  /** 第 20 轮：每个主任务一个 runner 进程，只办这个主任务的信。 */
  readonly onlyTask: string | null;
  readonly deps: EngineDeps;
  /**
   * 第 237 轮（候选 #120）：主任务不是进行中、没读就留在协调人 new 里的信（文件名 → 主任务）。选信时跳过它们，这个主任务来了新信（站主回信
   * 改回 active 一定带着一封）再连同它们一起办：不然每一步都会回来再看一遍。
   */
  readonly parked = new Map<string, string>();

  constructor(hub: Hub, runner: EngineRunner | null = null, onlyTask: string | null = null, deps: EngineDeps = REAL_ENGINE_DEPS) {
    this.hub = hub;
    this.runner = runner ?? new TurnRunner(hub);
    this.onlyTask = onlyTask;
    this.deps = deps;
  }

  // -- 选下一件事（⑤i2） ----------------------------------------------------------------------------------------------------
  /** 最早那封未读信属于谁：协调人交回它的全部未读信；工人只交回与最早那封同一个阶段任务的。 */
  nextJob(): [string, string[]] | null {
    let best: [string, string, string[]] | null = null;
    for (const agent of Object.keys(ROSTER)) {
      let letters = this.hub.unread(agent);
      if (this.onlyTask !== null) letters = letters.filter((path) => letterMain(path) === this.onlyTask);
      const first = letters.find((path) => !this.parked.has(purePathName(path)));
      if (first !== undefined && (best === null || cmpCodePoints(purePathName(first), best[1]) < 0)) best = [agent, purePathName(first), letters];
    }
    if (best === null) return null;
    const [agent, , letters] = best;
    if (agent === COORDINATOR) return [agent, letters];
    const taskIdOf = (path: string): string => parseLetter(readText(path))[0].get("task-id") ?? "";
    const taskId = taskIdOf(letters[0] as string);
    return [agent, letters.filter((path) => taskIdOf(path) === taskId)];
  }

  async step(): Promise<boolean> {
    await this.deps.releaseHeld(this.hub);
    const job = this.nextJob();
    if (job === null) return false;
    const [agent, paths] = job;
    const state = this.hub.loadState();
    try {
      if (agent === COORDINATOR) await this.coordinatorTurn(state, paths);
      else await this.workerJob(state, agent, paths);
    } catch (error) {
      await this.reportStepError(agent, paths, error);
    }
    return true;
  }

  /**
   * 第 26 轮：回合先收信、后干活，中途出了意外，信已经挪进 cur、没人再办，这个主任务就悄悄停住了。写一封阻塞信给站主：哪几封信读了没办、
   * 错在哪，站主修好后回一封“回复”就能接着走。“偏离”是堆栈的最后 1500 个字符：这里写 JS 的栈帧，最后一行照 Python 的 format_exception
   * 写成“类名: 文字”、结尾带换行，按码点切（⑤i 设计稿第 7 节，契约只比最后一行）。
   */
  async reportStepError(agent: string, paths: readonly string[], error: unknown): Promise<void> {
    const names = paths.map((path) => purePathName(path));
    const mains: (string | null)[] = [];
    for (const path of paths) { // 信多半已经挪进 cur
      const copy = existsSync(path) ? path : purePathStr(this.hub.inbox(agent, "cur"), purePathName(path));
      try {
        mains.push(letterMain(copy));
      } catch (caught) {
        if (!(caught instanceof HubError)) throw caught;
        mains.push(null);
      }
    }
    const main = mains.find((item) => item) || "T000";
    const [kind, qualified] = pyErrorNames(error);
    const text = error instanceof Error ? error.message : String(error);
    const frames = (error instanceof Error ? error.stack ?? "" : "").split(LF).filter((line) => line.startsWith("    at "));
    const detail = codePoints([...frames, text ? `${qualified}: ${text}` : qualified].join(LF) + LF).slice(-1500).join("");
    await this.hub.appendEvent("step.error", [["agent", agent], ["letters", names], ["error", `${kind}: ${text}`]]);
    if (agent === COORDINATOR) { // 第 94 轮：这几封信下面写信报给了站主，“在办”标记清掉，不再放回
      const state = this.hub.loadState();
      if (popKey(dict(pyGet(state.tasks(), main, new Map()), "pop"), "coordinator_turn") !== null) await this.hub.saveState(state);
    }
    const stuck = await this.failStage(agent, paths, `回合出错：${kind}: ${head(text, 200)}`);
    await this.hub.deliver(letterMeta(KERNEL, OWNER, main, "阻塞"), new Map<string, PyValue>([
      ["摘要", `${agent} 的回合出了意外，这几封信读了还没办：${head(names.join("、"), 600)}`], ["提交", "无"], ["验证", `${kind}: ${head(text, 300)}`],
      ["偏离", detail],
      ["需协调人决定", `请站主看错误、处理好之后用 themis hub send ${main} --type 回复 恢复${stuck ? `（阶段 ${stuck} 已标成 failed，协调人可以照原信重新开工或返工）` : ""}`],
      ["证据", ".agent/mailbox/ledger/events.jsonl（step.error）"],
    ]));
  }

  /**
   * 第 35 轮：工人的回合出了意外，阶段还停在 assigned，站主回信后协调人重发开工，内核以“已经开工、还没交付”拒收。标成 failed，开工、返工都能
   * 再发。交回标了哪个阶段。
   */
  async failStage(agent: string, paths: readonly string[], note: string): Promise<string | null> {
    if (agent === COORDINATOR) return null;
    const state = this.hub.loadState();
    for (const path of paths) {
      const copy = existsSync(path) ? path : purePathStr(this.hub.inbox(agent, "cur"), purePathName(path));
      const [main, suffix] = existsSync(copy) ? stageOf(parseLetter(readText(copy))[0].get("task-id") ?? "") : [null, null];
      const ts = pyGet(state.tasks(), main || "") as PyDict | null;
      if (ts !== null && suffix && stageBusy(pyItem(pyItem(ts, "stages"), suffix))) {
        dict(pyItem(pyItem(ts, "stages"), suffix), "update").set("status", "failed").set("note", note);
        await this.hub.saveState(state);
        return `${main}-${suffix}`;
      }
    }
    return null;
  }

  // -- 协调人（⑤i2） --------------------------------------------------------------------------------------------------------
  /**
   * 协调人一个回合只处理一个主任务的信（最早那封所属的主任务）；别的主任务的信留在 new 里。第 237 轮（候选 #120）：“最早那封”不算留着没读的
   * （this.parked）；主任务不是进行中时先拿着状态锁重读一次，还是 blocked 就不读这几封信、留在 new 里，记进 parked（停止、结项的照旧读掉）。
   */
  async coordinatorTurn(given: StateLike, paths: readonly string[]): Promise<void> {
    let state = given;
    const mains = paths.map((path) => stageOf(parseLetter(readText(path))[0].get("task-id") ?? "")[0]);
    if (mains.length === 0) indexError();
    const first = Math.max(0, paths.findIndex((path) => !this.parked.has(purePathName(path))));
    const main = mains[first] as string | null;
    if (main === null || !contains(tasksOf(state), main)) {
      const taken = await this.hub.take(paths[first] as string);
      await this.hub.appendEvent("coordinator.skipped", [["reason", "信里没有登记过的主任务"], ["letters", [purePathName(taken)]]]);
      return;
    }
    const mine = paths.filter((_path, index) => mains[index] === main);
    const texts = mine.map((path) => readText(path));
    const names = mine.map((path) => purePathName(path));
    if (!pyEq(pyGet(pyItem(tasksOf(state), main), "status"), "active")) state = settledState(this.hub);
    let ts = pyItem(tasksOf(state), main) as PyDict;
    if (!pyEq(pyGet(ts, "status"), "active")) {
      await this.hub.appendEvent("coordinator.skipped", [["reason", `主任务 ${main} 状态为 ${pyStrValue(pyGet(ts, "status"))}`], ["letters", names]]);
      if (pyEq(pyGet(ts, "status"), "blocked")) {
        for (const name of names) this.parked.set(name, main);
      } else { // 停止、结项的不会再回到进行中（只有站主回信能把 blocked 改回 active）：照旧读掉，不一直挂在未读里
        for (const path of mine) await this.hub.take(path);
      }
      return;
    }
    for (const path of mine) await this.hub.take(path);
    let routingNote: string | null = null;
    if (rosterSpec(COORDINATOR).routing === "kernel" && !pyTruthy(pyGet(ts, "coordinator_resume"))) {
      const [routed, note] = await this.route(state, ts, mine, texts);
      if (routed) return;
      routingNote = note;
    }
    const problem = spendCapProblem(this.hub, ts, COORDINATOR);
    if (problem !== null) {
      await capLetters(this.hub, ts, COORDINATOR, names, null, problem);
      await this.hub.saveState(state);
      return;
    }
    const workspace = await this.deps.ensureWorktree(this.hub, ts, "base", pyItem(ts, "base_head"), this.deps);
    // 第 94 轮：“在办”标记，回合办完（三个出口）或进程内出了意外（report_step_error）时清掉。runner 被收掉，标记就留着：
    // requeue_interrupted 拿得到锁、看到它，就把这几封信放回去
    ts.set("coordinator_turn", new Map<string, PyValue>([["letters", names], ["at", utcCompact()]]));
    const resume = popKey(ts, "coordinator_resume");
    await this.hub.saveState(state);
    const sessionId = resumedSession(this.hub, COORDINATOR, resume, workspace);
    const [inputs] = await this.stage(ts, `${main}-${utcCompact()}`); // 第 88 轮
    let turn: PyDict;
    try {
      let prompt: string;
      let downTurn: string | null = null;
      for (;;) { // 第 150 轮：quizs 自己没起来（标记已记下）就当场再办一次，这一次提示与回合都按替补；最多两趟
        prompt = turnPrompt(this.hub, ts, COORDINATOR, main, texts, workspace, null, inputs, withSession(resume, sessionId), routingNote);
        turn = await this.runner.run(COORDINATOR, main, workspace, this.deps.rolePrompt(COORDINATOR), prompt, downTurn, resume !== null && sessionId === null,
          inputs, sessionId);
        if (!pyTruthy(pyGet(turn, "quizs_down")) || downTurn !== null) break;
        downTurn = pyItem(turn, "turn_id") as string;
      }
      if (pyItem(turn, "output") === null && !pyTruthy(pyItem(turn, "violations")) && !pyTruthy(pyGet(turn, "api_error"))) {
        prompt = turnPrompt(this.hub, ts, COORDINATOR, main, texts, workspace, pyItem(turn, "output_error"), inputs, null, routingNote);
        turn = await this.runner.run(COORDINATOR, main, workspace, this.deps.rolePrompt(COORDINATOR), prompt, pyItem(turn, "turn_id") as string, false,
          inputs, null);
      }
    } finally {
      removeInputs(inputs);
    }
    const current = this.hub.loadState();
    ts = pyItem(current.tasks(), main) as PyDict;
    if (pyTruthy(pyGet(turn, "rate_limited_until")) && !pyTruthy(pyItem(turn, "violations"))) {
      popKey(ts, "coordinator_turn");
      await holdLetters(this.hub, ts, COORDINATOR, names, Number(pyItem(turn, "rate_limited_until")), null, pyStrValue(pyItem(turn, "turn_id")),
        problemText(pyGet(turn, "hold_reason")));
      await this.hub.saveState(current);
      return;
    }
    if (pyTruthy(pyItem(turn, "violations")) || pyItem(turn, "output") === null) {
      popKey(ts, "coordinator_turn");
      const reason = pyIter(pyItem(turn, "violations")).map((item) => pyStrValue(item)).join("；") || problemText(pyItem(turn, "output_error")) || "没有输出";
      await this.escalate(ts, `协调人回合作废：${reason}（回合 ${pyStrValue(pyItem(turn, "turn_id"))}）`);
      await this.hub.saveState(current);
      return;
    }
    const output = pyItem(turn, "output");
    if (typeof pyGet(output, "state") === "string") writeTextAtomic(purePathStr(this.hub.taskDir(main), "state.md"), pyGet(output, "state") as string);
    const rejected: string[] = [];
    let delivered = 0;
    const allLetters = pyIter(or(pyGet(output, "letters"), []));
    const turnTriage = pyGet(output, "triage_verdict");
    const turnTombstone = pyGet(output, "tombstone");
    const turnRepoBounce = pyGet(output, "repo_bounce");
    const turnBallot = pyGet(output, "ballot");

    // B2/B3 批次级旁路匹配：repo_bounce 须恰命中一封工人开工/返工信，ballot 须恰命中一封站主提问信
    let repoBounceTargetIndex = -1;
    let ballotTargetIndex = -1;
    if (turnRepoBounce !== null && turnRepoBounce !== undefined) {
      const targetTaskId = turnRepoBounce instanceof Map ? pyStrValue(turnRepoBounce.get("task_id") ?? "") : "";
      const matchedIndexes = allLetters
        .map((l, idx) => (l instanceof Map && pyStrValue(pyGet(l, "to", "")) !== OWNER
          && (pyStrValue(pyGet(l, "type", "")) === "开工" || pyStrValue(pyGet(l, "type", "")) === "返工")
          && pyStrValue(pyGet(l, "task_id", "")) === targetTaskId ? idx : -1))
        .filter((idx) => idx >= 0);
      if (matchedIndexes.length !== 1) {
        rejected.push(`repo_bounce（${targetTaskId || "未填 task_id"}）：必须恰有一封给工人的开工或返工信且 task_id 匹配（实际 ${matchedIndexes.length} 封）`);
      } else {
        repoBounceTargetIndex = matchedIndexes[0]!;
      }
    }
    if (turnBallot !== null && turnBallot !== undefined) {
      const matchedIndexes = allLetters
        .map((l, idx) => (l instanceof Map
          && (pyStrValue(pyGet(l, "to", "")) === OWNER || pyStrValue(pyGet(l, "to", "")) === SENDER_ALIAS[OWNER])
          && pyStrValue(pyGet(l, "type", "")) === "提问" ? idx : -1))
        .filter((idx) => idx >= 0);
      if (matchedIndexes.length !== 1) {
        rejected.push(`ballot：必须恰有一封给站主的提问信（实际 ${matchedIndexes.length} 封）`);
      } else {
        ballotTargetIndex = matchedIndexes[0]!;
      }
    }

    for (let i = 0; i < allLetters.length; i++) {
      const item = allLetters[i]!;
      const deliverOpts: DeliverLetterOptions = {
        triageVerdict: turnTriage,
        tombstone: turnTombstone,
        repoBounce: i === repoBounceTargetIndex ? turnRepoBounce : null,
        ballot: i === ballotTargetIndex ? turnBallot : null,
        batchLetters: allLetters,
      };
      const reason = await this.deliverCoordinatorLetter(current, item, COORDINATOR, deliverOpts);
      if (reason && pyTruthy(resume) && (pyTruthy(pyGet(resume, "turn")) || pyTruthy(pyGet(resume, "routing"))) && reason.includes(BUSY_GUARD)) {
        // 第 94 轮：上一回合跑完了、投递做到一半，续接的回合照原样重发了已经投递的开工、返工：不算协调人出错、不发核验信
        await this.hub.appendEvent("coordinator.resent", [["task", main], ["to", pyGet(item, "to")], ["task_id", pyGet(item, "task_id")]]);
      } else if (reason) {
        rejected.push(`${pyStrValue(pyGet(item, "type"))} → ${pyStrValue(pyGet(item, "to"))}（${pyStrValue(pyGet(item, "task_id"))}）：${reason}`);
      } else {
        delivered += 1;
      }
    }
    ts = pyItem(current.tasks(), main) as PyDict;
    popKey(ts, "coordinator_turn");
    popKey(ts, "routed"); // 第 112 轮：内核代办记录这一回合看过了
    if (delivered === 0 && rejected.length === 0 && pyLenValue(or(pyGet(output, "letters"), [])) === 0 && pyEq(pyGet(ts, "status"), "active")) {
      const stages = pyGet(ts, "stages");
      const anyBusy = stages instanceof Map && [...stages.values()].some((stage) => stageBusy(stage));
      const hasHeld = pyTruthy(pyGet(ts, "held"));
      const pendingUnread = Object.keys(ROSTER).some((a) => this.hub.unread(a).some((path) => letterMain(path) === main));
      const awaitingAfter = pyTruthy(pyGet(ts, "after")) && !pyTruthy(pyGet(ts, "after_released"))
        && stages instanceof Map && pyEq(pyGet(or(pyGet(stages, "1-plan"), new Map()), "status"), "delivered");
      const awaitingFacts = pyTruthy(pyGet(or(pyGet(ts, "external_facts"), new Map()), "pending"));
      if (!anyBusy && !hasHeld && !pendingUnread && !awaitingAfter && !awaitingFacts) {
        rejected.push(`本回合未发出任何信件（letters 为空），但主任务 ${main} 当前既没有在跑的阶段，也没有待发扣信或未读信：空列表不会触发内核核验或推进流转，请按“内核此刻允许的下一步”发信（开工/返工/通过，或向站主提问）`);
      }
    }
    if (rejected.length > 0) {
      const count = pyIntOf(pyGet(ts, "coordinator_rejections", 0n)) + 1n;
      ts.set("coordinator_rejections", count);
      if (count >= 3n) {
        await this.escalate(ts, `协调人连续 ${count} 个回合的信被内核拒收：${LF}${rejected.join(LF)}`);
      } else {
        await this.hub.deliver(letterMeta(KERNEL, COORDINATOR, main, "核验"), new Map<string, PyValue>([
          ["摘要", `你上一回合有 ${rejected.length} 封信被内核拒收，${delivered} 封已投递`], ["提交", "无"], ["验证", "内核按状态机核对"],
          ["偏离", head(rejected.join(LF), 1500)], ["需协调人决定", "按“内核此刻允许的下一步”改发"], ["证据", pyItem(turn, "turn_dir")],
        ]));
      }
    } else {
      ts.set("coordinator_rejections", 0n);
    }
    await this.hub.saveState(current);
  }

  /**
   * 第 112 轮：这批信全是例行信、每一步都过 guard 时，由内核代办，不起协调人的回合。交回（代办了没有, 给协调人的话）：内核想代办、却被
   * guard 或“最后一次返工留给协调人”拦下时，告诉协调人本想发什么、为什么没发。信已经由调用方 take 走；中途被收掉时，“在办”标记（带 routing）
   * 让 requeue_interrupted 把信放回去，下一回合直接起协调人的续接回合。
   */
  async route(state: StateLike, ts: PyDict, paths: readonly string[], texts: readonly string[]): Promise<[boolean, string | null]> {
    const [moves, why] = routineMoves(texts, ts);
    if (why) return [false, `这批信不是例行流转：${why}`]; // 第 117 轮：叫醒协调人时说清为什么
    const items: PyDict[] = [];
    const sigGapFlags: boolean[] = [];
    for (const move of moves) {
      const suffix = pyStrValue(pyItem(move, "suffix"));
      const worker = STAGE_WORKER[suffix] as string;
      const taskId = `${pyStrValue(pyItem(ts, "task"))}-${suffix}`;
      const kind = pyStrValue(pyItem(move, "type"));
      const isSignatureGapRewind = pyTruthy(pyGet(move, "signature_gap_auto"));
      let reason = guard(ts, new Map([["type", kind], ["to", worker], ["task-id", taskId]]));
      const done = pyIntOf(pyGet(or(pyGet(ts, "reworks"), new Map()), suffix, 0n));
      if (!reason && !isSignatureGapRewind && kind === "返工" && suffix !== "5-exec" && done + 1n >= BigInt(MAX_STAGE_REWORKS)) {
        // themistally-15 指出：代办与协调人共用返工计数，机械核验没过时内核会把返工一路用完
        reason = `这一步是 ${suffix} 的最后一次返工（已经返工 ${done} 次），留给协调人定：返工、热修补还是问站主`;
      }
      if (reason) return [false, `内核本想代办“${kind} → ${worker}（${taskId}）”，没有发：${reason}`];
      const item = new Map<string, PyValue>([["to", worker], ["type", pyItem(move, "type")], ["task_id", taskId], ["in_reply_to", pyItem(move, "reply_to")],
        ["摘要", `例行流转（内核代办）：${pyStrValue(pyItem(move, "from_task"))} 之后的下一步`], ["证据", `任务书：.agent/mailbox/tasks/${taskId}/brief.md`],
        ["brief", renderRoutineBrief(this.hub.repo, ts, move)]]);
      if (isSignatureGapRewind) item.set("偏离", formatSignatureGapLetterBody(ts));
      items.push(item);
      sigGapFlags.push(isSignatureGapRewind);
    }
    const names = paths.map((path) => purePathName(path));
    ts.set("coordinator_turn", new Map<string, PyValue>([["letters", names], ["at", utcCompact()], ["routing", true]]));
    await this.hub.saveState(state);
    const doneMoves: string[] = [];
    let refused: string | null = null;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i] as PyDict;
      const reason = await this.deliverCoordinatorLetter(state, item, KERNEL);
      const shown = `${pyStrValue(pyItem(item, "type"))} → ${pyStrValue(pyItem(item, "to"))}（${pyStrValue(pyItem(item, "task_id"))}）`;
      if (reason) { // 前一封改了状态、后一封撞上 guard（同一批里几步互相影响）：剩下的交给协调人
        refused = `内核代办到一半，“${shown}”没有发：${reason}`;
        break;
      }
      if (sigGapFlags[i]) {
        const count = pyIntOf(pyGet(ts, "auto_signature_rewinds", 0n));
        ts.set("auto_signature_rewinds", count + 1n);
        await this.hub.appendEvent("route.signature_gap_rewind", [
          ["type", "route.signature_gap_rewind"],
          ["task", pyItem(ts, "task")],
          ["to", pyItem(item, "task_id")],
          ["count", count + 1n],
        ]);
      }
      doneMoves.push(shown);
    }
    popKey(ts, "coordinator_turn");
    if (doneMoves.length > 0) { // 投出去的几步都记下，代办到一半时协调人也看得到（themistally-15 指出）
      if (!ts.has("routed")) ts.set("routed", []);
      appendTo(ts.get("routed") as PyValue, new Map<string, PyValue>([["at", utcNow()], ["letters", names], ["moves", doneMoves]]));
      await this.hub.appendEvent("route.kernel", [["task", pyItem(ts, "task")], ["letters", names], ["moves", doneMoves], ["partial", refused !== null]]);
    }
    await this.hub.saveState(state);
    return [refused === null, refused];
  }

  /**
   * B7 共享只读校验段：形状、guard、T105 裁决、reworkCarry、brief、T106 墓志铭、T108 repo_bounce 与 ballot 预校验。
   * 绝不修改任务状态、不写文件、不记账本事件（由调用方决定是否记录 letter.rejected）。
   */
  validateCoordinatorLetter(
    state: StateLike,
    item: PyValue,
    sender: string = COORDINATOR,
    extra?: PyValue | DeliverLetterOptions,
  ): { ok: true; plan: ValidatedCoordinatorDelivery } | { ok: false; reason: string; logMeta?: { to: string; kind: string; taskId: string } } {
    if (!(item instanceof Map)) return { ok: false, reason: "信不是对象" };
    const isOpts = extra !== null && extra !== undefined && typeof extra === "object" && !(extra instanceof Map) && !Array.isArray(extra);
    const opts: DeliverLetterOptions = isOpts ? (extra as DeliverLetterOptions) : { triageVerdict: extra };

    const text = (key: string, fallback: string): string => pyStrValue(or(pyGet(item, key), fallback));
    // 第 153 轮：msg-id 里站主的 ASCII 别名是 owner，别名就是站主，照站主投递，不拒收
    const receiver = text("to", "") === SENDER_ALIAS[OWNER] ? OWNER : text("to", "");
    const meta = new Map<string, string>([
      ["from", sender], ["to", receiver], ["task-id", text("task_id", "")],
      ["in-reply-to", text("in_reply_to", "none")], ["type", text("type", "")],
    ]);
    const fields = new Map<string, PyValue>(FIELDS.map((key) => [key, pyStrip(pyStrValue(pyGet(item, key, ""))) || "无"]));
    const bodyLines = pySplitlines(renderLetter(new Map([...meta, ["msg-id", "x"]]), fields)).length - 8;
    const errors = letterErrors(meta, fields, bodyLines);
    if (errors.length > 0) return { ok: false, reason: errors.join("；") };

    const [main, suffix] = stageOf(meta.get("task-id"));
    const ts = pyGet(tasksOf(state), main || "") as PyDict | null;
    const kind = meta.get("type") as string;
    const to = meta.get("to") as string;
    const logMeta = { to, kind, taskId: meta.get("task-id") as string };
    const batchLetters: PyValue[] = opts.batchLetters ? [...opts.batchLetters] : [item];

    // T108 P3: repo_bounce 只读反查（须在 guard 前完成，因合法的 repo_bounce 允许向 paused 阶段发返工）
    const rawRepoBounce = opts.repoBounce !== undefined && opts.repoBounce !== null
      ? opts.repoBounce
      : (item.get("repo_bounce") ?? null);
    let repoBounceRecord: PyDict | null = null;
    if (rawRepoBounce !== null && rawRepoBounce !== undefined) {
      if (to === OWNER || (kind !== "开工" && kind !== "返工")) {
        return { ok: false, reason: "repo_bounce 仅适用于发给工人的开工或返工信", logMeta };
      }
      const [rbRec, rbReason] = validateRepoBounceBeforeSend({ repo: this.hub.repo }, ts, batchLetters, rawRepoBounce);
      if (rbReason !== null || rbRec === null) {
        return { ok: false, reason: `仓库自证拦截核验失败：${rbReason ?? "未知错误"}`, logMeta };
      }
      repoBounceRecord = rbRec;
    }

    // T108 P3: ballot 只读预校验
    const rawBallot = opts.ballot !== undefined && opts.ballot !== null
      ? opts.ballot
      : (item.get("ballot") ?? null);
    if (rawBallot !== null && rawBallot !== undefined) {
      if (to !== OWNER || kind !== "提问") {
        return { ok: false, reason: "ballot 仅适用于发给站主的提问信", logMeta };
      }
      const [, ballotReason] = validateBallotBeforeSend({ repo: this.hub.repo }, ts, batchLetters, rawBallot);
      if (ballotReason !== null) {
        return { ok: false, reason: `选票预校验失败：${ballotReason}`, logMeta };
      }
      if (ts instanceof Map) {
        const existingPending = ts.get("pending_ballot");
        const nextId = rawBallot instanceof Map
          ? pyStrValue(rawBallot.get("ballot_id") ?? "")
          : String((rawBallot as unknown as Record<string, unknown>)["ballot_id"] ?? "");
        if (existingPending instanceof Map && pyStrValue(existingPending.get("ballot_id") ?? "") === nextId) {
          return { ok: false, reason: `选票 ${nextId} 已存在（幂等拒绝）`, logMeta };
        }
      }
    }

    // T105: 裁决旁路——exec.gate_claim 为真且返工到 5-exec/3-gate-pre/2-contract 时，需要 triage-verdict.json
    const triage = opts.triageVerdict !== undefined && opts.triageVerdict !== null
      ? opts.triageVerdict
      : (item.get("triage_verdict") ?? null);
    const execRec = ts instanceof Map ? pyGet(ts, "exec") : null;
    const needsTriage = sender === COORDINATOR && ts instanceof Map && execRec instanceof Map && pyTruthy(pyGet(execRec, "gate_claim"))
      && kind === "返工" && (suffix === "5-exec" || suffix === "3-gate-pre" || suffix === "2-contract")
      && !pyEq(pyGet(or(pyGet(ts, "owner_rework"), new Map()), "suffix"), suffix);

    const rawTombstone = opts.tombstone !== undefined && opts.tombstone !== null
      ? opts.tombstone
      : (item.get("tombstone") ?? null);

    let expectedDecision: TriageDecision | null = null;
    let triageRecord: PyDict | null = null;
    if (needsTriage) {
      expectedDecision = suffix === "5-exec" ? "REJECT_GATE_CLAIM" : suffix === "3-gate-pre" ? "APPROVE_GATE_HOTFIX" : "REWIND_CONTRACT";
      const [record, reason] = validateTriageVerdict(this.hub, ts as PyDict, triage ?? null, expectedDecision);
      if (reason) {
        return {
          ok: false,
          reason: `裁决核验失败：${reason}（请先写 draft/triage-verdict.json，decision 三选一：REJECT_GATE_CLAIM 驳回并返工 5-exec、APPROVE_GATE_HOTFIX 放行 3-gate-pre 热修补、REWIND_CONTRACT 退回 2-contract），或给站主发提问`,
          logMeta,
        };
      }
      triageRecord = record;
      const guardReason = guard(ts, meta, { gateClaimDecision: expectedDecision });
      if (guardReason) return { ok: false, reason: guardReason, logMeta };
    } else {
      // T106 P2 + T108 P3: 传递 tombstone、repo 与 repoBounce 给 guard
      const guardOpts: { tombstone?: PyValue; repo: string; repoBounce?: boolean } = { repo: this.hub.repo };
      if (rawTombstone !== null && rawTombstone !== undefined) guardOpts.tombstone = rawTombstone;
      if (repoBounceRecord !== null) guardOpts.repoBounce = true;
      const reason = guard(ts, meta, guardOpts);
      if (reason) return { ok: false, reason, logMeta };
    }

    // 前置检查：reworkCarry 和 brief 校验
    const skipCarryCheck = ts instanceof Map && !ts.has("contract_task")
      && kind === "返工" && suffix === "2-contract"
      && pyGet(item, "carry") === null && pyGet(item, "carry_why") === null;
    const [carry, problem] = skipCarryCheck ? [null, null] : reworkCarry(this.hub, ts as PyDict, kind, suffix, item); // 第 235 轮（候选 #111③）
    if (problem !== null) return { ok: false, reason: problem };
    if (carry !== null) fields.set("接手候选", carry.line);
    if ((kind === "开工" || kind === "返工") && WORKERS.includes(to)) {
      const brief = pyGet(item, "brief");
      if (rosterSpec(to).adapter === "quizs") {
        if (typeof brief !== "string" || !pyStrip(brief)) return { ok: false, reason: "开工、返工要附 brief（下一阶段任务书的 Markdown 全文）" };
      }
    }

    // T106 P2: 墓志铭反查校验（全部只读校验的最后一步，严格早于任何副作用）
    let tombstoneRecord: PyDict | null = null;
    if (kind === "返工" && suffix && WORKERS.includes(to) && rawTombstone !== undefined && rawTombstone !== null) {
      const [record, reason] = validateTombstone({ repo: this.hub.repo }, ts as PyDict, suffix, rawTombstone);
      if (reason) {
        return { ok: false, reason: `墓志铭核验失败：${reason}`, logMeta };
      }
      tombstoneRecord = record;
    }

    return {
      ok: true,
      plan: {
        item,
        sender,
        meta,
        fields,
        main,
        suffix,
        ts,
        kind,
        to,
        needsTriage,
        expectedDecision,
        triageRecord,
        carry,
        rawTombstone,
        tombstoneRecord,
        repoBounceRecord,
        rawBallot,
        batchLetters,
      },
    };
  }

  /**
   * B7 共享副作用段：写 brief、消费 owner_rework/reworks、落盘裁决/墓志铭/选票/自证归档、阶段置 assigned、投递信件。
   * 缺省不调用 saveState（由调用方统一在事务末尾 saveState）；deliverCoordinatorLetter 传 saveState: true。
   */
  async applyValidatedCoordinatorLetter(
    state: StateLike,
    plan: ValidatedCoordinatorDelivery,
    options: ApplyCoordinatorDeliveryOptions = {},
  ): Promise<string> {
    const {
      item, sender, meta, fields, suffix, ts, kind, to,
      needsTriage, expectedDecision, triageRecord, carry, rawTombstone, tombstoneRecord,
      repoBounceRecord, rawBallot, batchLetters,
    } = plan;

    if (needsTriage && triageRecord && expectedDecision) {
      const live = ts as PyDict;
      const evidencePath = await this.archiveTriageEvidence(live, triageRecord as PyDict);
      const rec = triageRecord as PyDict;
      rec.set("evidence_path", evidencePath);
      if (expectedDecision === "REJECT_GATE_CLAIM") {
        (pyItem(live, "exec") as PyDict).set("gate_claim", false);
        const fingerprint = rec.get("fingerprint") as string;
        const rejected = live.get("rejected_gate_claims");
        const list: string[] = rejected instanceof Array ? rejected as string[] : [];
        if (!list.includes(fingerprint)) list.push(fingerprint);
        live.set("rejected_gate_claims", list);
        live.set("pending_gate_adjudication", rec);
        await this.hub.appendEvent("gate_claim.rejected", [["task", pyItem(live, "task")], ["decision", expectedDecision],
          ["fingerprint", fingerprint], ["contract_lines", rec.get("contract_lines") as PyValue],
          ["gate_test_file", rec.get("gate_test_file") as string], ["gate_test_lines", rec.get("gate_test_lines") as PyValue],
          ["evidence_path", evidencePath]]);
      } else if (expectedDecision === "APPROVE_GATE_HOTFIX") {
        // gate_claim 保持为真，不写黑名单与 pending
        await this.hub.appendEvent("gate_claim.hotfix_approved", [["task", pyItem(live, "task")], ["decision", expectedDecision],
          ["fingerprint", rec.get("fingerprint") as string], ["contract_lines", rec.get("contract_lines") as PyValue],
          ["gate_test_file", rec.get("gate_test_file") as string], ["gate_test_lines", rec.get("gate_test_lines") as PyValue],
          ["evidence_path", evidencePath]]);
      } else {
        (pyItem(live, "exec") as PyDict).set("gate_claim", false);
        await this.hub.appendEvent("gate_claim.contract_rewound", [["task", pyItem(live, "task")], ["decision", expectedDecision],
          ["fingerprint", rec.get("fingerprint") as string], ["contract_lines", rec.get("contract_lines") as PyValue],
          ["gate_test_file", rec.get("gate_test_file") as string], ["gate_test_lines", rec.get("gate_test_lines") as PyValue],
          ["evidence_path", evidencePath]]);
      }
    }

    if (rawBallot !== null && rawBallot !== undefined && to === OWNER && kind === "提问") {
      const questionMsgId = meta.get("msg-id") || newMsgId(sender);
      meta.set("msg-id", questionMsgId);
      const rawState: PyValue = state instanceof HubState ? state.data : state;
      const [augmented, issueErr] = await issueBallotForSend(this.hub, rawState, batchLetters, rawBallot, {
        questionMsgId,
        ...(options.createdFiles ? { createdFiles: options.createdFiles } : {}),
      });
      if (issueErr !== null || augmented === null) {
        throw new HubError(issueErr ?? "选票签发失败", EXIT_BLOCKED);
      }
      for (const fieldKey of ["摘要", "需协调人决定", "证据"]) {
        fields.set(fieldKey, pyStrip(pyStrValue(augmented.get(fieldKey) ?? "")) || "无");
      }
    }

    if ((kind === "开工" || kind === "返工") && WORKERS.includes(to)) {
      const live = ts as PyDict;
      const stage = suffix as string;
      const brief = pyGet(item, "brief");
      const briefExtras = {
        repoBounce: repoBounceRecord,
        briefPrefix: options.briefPrefix ?? null,
      };
      // T113: 非热修补 4-audit-pre 协调人路径注入扇出警告
      if (stage === "4-audit-pre") {
        const orDictT113 = live.get("oracle");
        const hotfixDiffT113 = orDictT113 instanceof Map ? orDictT113.get("hotfix_diff") : null;
        const hotfixMapT113 = live.get("hotfix");
        const hotfixReasonT113 = hotfixMapT113 instanceof Map ? hotfixMapT113.get("reason") : null;
        const isHotfixT113 = pyTruthy(hotfixDiffT113) || (hotfixMapT113 instanceof Map && pyTruthy(hotfixReasonT113));
        if (!isHotfixT113) {
          const contractT113 = live.get("contract");
          const fwT113 = contractT113 instanceof Map ? contractT113.get("fanout_audit_warnings") : null;
          if (typeof fwT113 === "string" && fwT113.length > 0 && typeof brief === "string") {
            const warningFirstLine = fwT113.split(LF)[0] as string;
            if (!brief.includes(warningFirstLine)) {
              const existingPrefix = briefExtras.briefPrefix;
              if (!existingPrefix || existingPrefix.trim().length === 0) {
                briefExtras.briefPrefix = fwT113;
              } else {
                briefExtras.briefPrefix = `${fwT113}${LF}${LF}${existingPrefix}`;
              }
            }
          }
        }
      }
      if (rosterSpec(to).adapter === "quizs") {
        this.writeBrief(meta.get("task-id") as string, brief as string, briefExtras);
      } else if (typeof brief === "string" && pyStrip(brief)) {
        this.writeBrief(meta.get("task-id") as string, brief, briefExtras);
      }
      if (kind === "返工" && stage === "3-gate-pre" && hotfixReason(live)) {
        // 第 108 轮（themistally-15 指出）：热修补交付提交了、却没锁定（baseline 没过）时 ts.oracle.sha 是那个失败的提交；再发返工要沿用
        // 最早那份，一审拿到的差异才对着执行端用过的基准测试
        const earlier = pyGet(or(pyGet(live, "hotfix"), new Map()), "previous_oracle");
        const previous = pyTruthy(earlier) ? earlier : pyGet(pyItem(live, "oracle"), "sha"); // 照 Python 的 or：用到时才读 oracle
        const hotfix = new Map<string, PyValue>([["reason", hotfixReason(live)], ["at", utcNow()], ["previous_oracle", previous]]);
        live.set("hotfix", hotfix);
        if (pyTruthy(pyGet(pyItem(live, "exec"), "gate_claims"))) { // 门禁端重新交付时 ts["exec"] 会清空：原话与 attempt 先存下
          hotfix.set("claims", pyItem(pyItem(live, "exec"), "gate_claims")).set("run_dir", pyGet(pyItem(live, "exec"), "run_dir"));
        }
        // T105: APPROVE_GATE_HOTFIX 时，把裁决记录存到 hotfix.adjudication
        if (triageRecord) {
          hotfix.set("adjudication", triageRecord);
        }
        await this.hub.appendEvent("hotfix.started", [["task", pyItem(live, "task")], ["reason", pyItem(hotfix, "reason")]]);
      }
      if (kind === "返工" && pyEq(pyGet(or(pyGet(live, "owner_rework"), new Map()), "suffix"), stage)) {
        const record = popKey(live, "owner_rework") as PyDict;
        if (pyTruthy(pyGet(record, "text"))) {
          const words = new Map<string, PyValue>([["msg", pyItem(record, "msg")], ["text", popKey(record, "text")]]);
          dict(pyItem(pyItem(live, "stages"), stage), "[]=").set("owner_text", words);
        }
        await this.hub.appendEvent("owner_rework.used", [["task", pyItem(live, "task")], ...[...record].map(([key, value]) => [String(key), value] as const)]);
      } else if (kind === "返工") { // 站主指定的不算：站主是最终拍板人
        if (!live.has("reworks")) live.set("reworks", new Map());
        const reworks = dict(live.get("reworks") as PyValue, "get"); // reworks[suffix] = reworks.get(suffix, 0) + 1：先算右边
        reworks.set(stage, pyIntOf(pyGet(reworks, stage, 0n)) + 1n);
      }
      // T106 P2: 墓志铭归档与暂存（副作用区）
      if (tombstoneRecord && kind === "返工") {
        let evidencePath: string;
        if (options.preserveCleanTombstone === true) {
          evidencePath = options.tombstoneEvidencePath ?? "";
          if (suffix === "5-exec" && rawTombstone instanceof Map) {
            live.set("pending_tombstone", rawTombstone);
          }
        } else {
          evidencePath = await this.archiveTombstoneEvidence(live, tombstoneRecord);
          tombstoneRecord.set("evidence_path", evidencePath);
          if (suffix === "5-exec") {
            live.set("pending_tombstone", tombstoneRecord);
          } else {
            const stages = pyGet(live, "stages");
            if (stages instanceof Map) {
              const stageRecord = stages.get(suffix);
              if (stageRecord instanceof Map) {
                stageRecord.set("tombstone", tombstoneRecord);
              }
            }
          }
        }
        await this.hub.appendEvent("exec.tombstone_scheduled", [["task", pyItem(live, "task")], ["target", suffix],
          ["strategy", pyGet(tombstoneRecord, "strategy")], ["evidence_path", evidencePath]]);
      }
      const target = dict(pyItem(pyItem(live, "stages"), stage), "[]=");
      target.set("status", "assigned");
      target.set("assigned_at", utcNow());
      target.set("kind", kind);
      target.delete("last_letter"); // stage_busy 靠它认旧状态里停下的阶段
    }

    const deliveryFields = new Map<string, PyValue>([...fields.entries()].map(([k, v]) => [String(k), v]));
    const msg = await this.hub.deliver(meta, deliveryFields);
    if (options.createdFiles) {
      options.createdFiles.push(purePathStr(this.hub.inbox(to), `${msg}.md`));
    }
    if (repoBounceRecord !== null && ts instanceof Map) {
      const evidencePath = await this.archiveRepoBounceEvidence(ts, repoBounceRecord, msg);
      if (options.createdFiles) options.createdFiles.push(purePathStr(this.hub.repo, evidencePath));
      await this.hub.appendEvent("repo_bounce.applied", [
        ["task", pyItem(ts, "task")],
        ["task_id", meta.get("task-id") as string],
        ["msg_id", msg],
        ["evidence_path", evidencePath],
      ]);
    }
    if (carry !== null) await noteCarry(this.hub, ts as PyDict, carry, msg);
    if (options.saveState === true) await this.hub.saveState(state);
    return msg;
  }

  /**
   * 协调人一封信的投递：形状、guard、brief 落盘、返工计数、热修补、站主指定的返工。第 112 轮起内核代办例行流转也走这里（sender 是内核）。
   * 交回拒收的原因，投递了交回 null。
   */
  async deliverCoordinatorLetter(
    state: StateLike,
    item: PyValue,
    sender: string = COORDINATOR,
    triageVerdict?: PyValue | DeliverLetterOptions,
  ): Promise<string | null> {
    const validated = this.validateCoordinatorLetter(state, item, sender, triageVerdict);
    if (!validated.ok) {
      if (validated.logMeta) {
        await this.hub.appendEvent("letter.rejected", [
          ["sender", sender],
          ["to", validated.logMeta.to],
          ["type", validated.logMeta.kind],
          ["task_id", validated.logMeta.taskId],
          ["reason", validated.reason],
        ]);
      }
      return validated.reason;
    }
    await this.applyValidatedCoordinatorLetter(state, validated.plan, { saveState: true });
    return null;
  }

  /** T105: 归档裁决取证到 .agent/mailbox/tasks/<主任务>/evidence/triage-<utcCompact>.json，同秒不覆盖。 */
  async archiveTriageEvidence(ts: PyDict, record: PyDict): Promise<string> {
    const task = pyStrValue(pyItem(ts, "task"));
    const mainTask = task.split("-")[0] || task;
    const evidenceDir = purePathStr(this.hub.taskDir(mainTask), "evidence");
    mkdirSync(evidenceDir, { recursive: true });
    const base = `triage-${utcCompact()}`;
    let attempt = 0;
    let fileName = `${base}.json`;
    while (existsSync(purePathStr(evidenceDir, fileName))) {
      attempt++;
      fileName = `${base}-${attempt}.json`;
    }
    const relPath = `.agent/mailbox/tasks/${mainTask}/evidence/${fileName}`;
    record.set("evidence_path", relPath);
    writeTextAtomic(purePathStr(evidenceDir, fileName), JSON.stringify(Object.fromEntries(record), null, 2));
    return relPath;
  }

  /** T106 P2: 归档墓志铭取证到 .agent/mailbox/tasks/<主任务>/evidence/tombstone-<utcCompact>.json，同秒不覆盖。 */
  async archiveTombstoneEvidence(ts: PyDict, record: PyDict): Promise<string> {
    const task = pyStrValue(pyItem(ts, "task"));
    const mainTask = task.split("-")[0] || task;
    const evidenceDir = purePathStr(this.hub.taskDir(mainTask), "evidence");
    mkdirSync(evidenceDir, { recursive: true });
    const base = `tombstone-${utcCompact()}`;
    let attempt = 0;
    let fileName = `${base}.json`;
    while (existsSync(purePathStr(evidenceDir, fileName))) {
      attempt++;
      fileName = `${base}-${attempt}.json`;
    }
    const relPath = `.agent/mailbox/tasks/${mainTask}/evidence/${fileName}`;
    record.set("evidence_path", relPath);
    // T106 P2: 递归序列化 Map 为普通对象（嵌套的 overlooked_repo_anchors 数组里的 Map 也要转）
    const serializeValue = (value: PyValue): unknown => {
      if (value instanceof Map) {
        const obj: Record<string, unknown> = {};
        for (const [k, v] of value.entries()) {
          obj[String(k)] = serializeValue(v);
        }
        return obj;
      }
      if (Array.isArray(value)) {
        return value.map(serializeValue);
      }
      if (typeof value === "bigint") {
        return Number(value);
      }
      return value;
    };
    writeTextAtomic(purePathStr(evidenceDir, fileName), JSON.stringify(serializeValue(record), null, 2));
    return relPath;
  }

  /** T108 P3: 归档仓库自证拦截取证到 .agent/mailbox/tasks/<主任务>/evidence/repo-bounce-<utcCompact>.json，同秒不覆盖。 */
  async archiveRepoBounceEvidence(ts: PyDict, record: PyDict, msgId: string): Promise<string> {
    const task = pyStrValue(pyItem(ts, "task"));
    const mainTask = task.split("-")[0] || task;
    const evidenceDir = purePathStr(this.hub.taskDir(mainTask), "evidence");
    mkdirSync(evidenceDir, { recursive: true });
    const base = `repo-bounce-${utcCompact()}`;
    let attempt = 0;
    let fileName = `${base}.json`;
    while (existsSync(purePathStr(evidenceDir, fileName))) {
      attempt++;
      fileName = `${base}-${attempt}.json`;
    }
    const relPath = `.agent/mailbox/tasks/${mainTask}/evidence/${fileName}`;
    const archived = new Map(record);
    archived.set("msg_id", msgId);
    archived.set("evidence_path", relPath);
    writeTextAtomic(purePathStr(evidenceDir, fileName), `${JSON.stringify(serializePyValue(archived), null, 2)}${LF}`);
    return relPath;
  }

  writeBrief(taskId: string, brief: string, extras?: { readonly repoBounce?: PyDict | null; readonly briefPrefix?: string | null }): void {
    const directory = this.hub.taskDir(taskId);
    mkdirSync(directory, { recursive: true });
    const current = purePathStr(directory, "brief.md");
    keepPrevious(current);
    const sections: string[] = [];
    if (extras?.repoBounce) {
      sections.push(formatRepoBounceBriefHeader(extras.repoBounce));
    }
    if (extras?.briefPrefix && pyStrip(extras.briefPrefix)) {
      sections.push(pyStrip(extras.briefPrefix));
    }
    sections.push(pyRstrip(brief));
    writeTextAtomic(current, `${sections.join(`${LF}${LF}`)}${LF}`);
  }

  /**
   * 协调人自己出了问题（回合作废，或连续三个回合的信都被拒收）：主任务转为 blocked，写信给站主。
   * 站主发“回复”之后恢复为 active。
   */
  async escalate(ts: PyDict, text: string): Promise<void> {
    appendTo(pyItem(ts, "notes"), new Map<string, PyValue>([["at", utcNow()], ["text", head(text, 2000)]]));
    ts.set("status", "blocked");
    const task = pyItem(ts, "task");
    await this.hub.deliver(letterMeta(KERNEL, OWNER, task, "阻塞"), new Map<string, PyValue>([
      ["摘要", head(firstLine(text), 200)], ["提交", "无"], ["验证", "内核"], ["偏离", head(text, 1500)],
      ["需协调人决定", `请站主处理后用 themis hub send ${pyStrValue(task)} --type 回复 恢复`], ["证据", ".agent/mailbox/ledger/events.jsonl"],
    ]));
  }

  // -- 工人 -----------------------------------------------------------------
  async workerJob(state: StateLike, agent: string, paths: readonly string[]): Promise<void> {
    const texts = paths.map((path) => readText(path));
    const metas = texts.map((text) => parseLetter(text)[0]);
    const first = metas[0];
    if (first === undefined) throw new PyCrash("IndexError", "list index out of range");
    const taskId = first.get("task-id") ?? "";
    const [main, suffix] = stageOf(taskId);
    let ts = pyGet(tasksOf(state), main || "") as PyDict | null;
    const taken: string[] = [];
    for (const path of paths) taken.push(await this.hub.take(path));
    const kinds = new Set(metas.map((meta) => meta.get("type") ?? null));
    if (ts === null || suffix === null || [...kinds].every((kind) => kind !== null && (INFO_TYPES as readonly string[]).includes(kind))) {
      await this.hub.appendEvent("worker.not_woken", [["agent", agent], ["task_id", taskId], ["kinds", sortedStrings(kinds)],
        ["letters", taken.map((path) => purePathName(path))]]);
      return;
    }
    if (rosterSpec(agent).adapter === "quizs") {
      const problem = spendCapProblem(this.hub, ts, agent);
      if (problem !== null) {
        await capLetters(this.hub, ts, agent, taken.map((path) => purePathName(path)), suffix, problem);
        await this.hub.saveState(state);
        return;
      }
    }
    // 第 93、94 轮：被打断的阶段，信由 requeue_interrupted 放回（JEV 没有会话，照常重跑）；执行端的报告用过了
    const stageNow = dict(pyItem(pyItem(ts, "stages"), suffix), "pop");
    const resume = popKey(stageNow, "resume");
    popKey(stageNow, "stranded_notice");
    const adapter = rosterSpec(agent).adapter;
    if (adapter === "dispatcher") {
      let fields: PyDict;
      try {
        fields = await this.deps.runExec(this.hub, ts, this.deps, state); // 第 233 轮：派遣之前先落盘要用这一步的 state
      } catch (error) {
        if (error instanceof ExecEnvFailed) { // 第 242 轮（候选 #129）：不进车道，扣信重开或交站主
          await execEnvFailed(this.hub, ts, agent, taken.map((path) => purePathName(path)), suffix, error, this.deps);
          await this.hub.saveState(state);
          return;
        }
        if (!(error instanceof LandBusy)) throw error;
        const until = Math.floor(nowMicros() / 1_000_000) + EXEC_LAND_RETRY_SECONDS;
        await holdLetters(this.hub, ts, agent, taken.map((path) => purePathName(path)), until, suffix, "",
          `落地锁被占（${head(error.message, 160)}）`);
        await this.hub.saveState(state);
        return;
      }
      const rehearsed = await this.deps.rehearseLanding(this.hub, ts); // 执行窗口外：不挡别的主任务落地
      if (rehearsed !== null) {
        fields.set("落地预演", rehearsed[0] ? `通过：${rehearsed[1]}` : `没过，已写信给站主，站主处理之前别结项：${head(rehearsed[1], 600)}`);
        if (!rehearsed[0]) await rehearsalLetter(this.hub, ts, rehearsed[1], "执行端交付时");
      }
      // 第 221 轮：结项要改的文件在主工作区有本地改动，现在就告诉站主
      if (pyTruthy(pyGet(pyItem(ts, "exec"), "check_ok"))) await warnDirtyLanding(this.hub, ts, "执行端交付时");
      await this.finishKernelStage(state, ts, agent, suffix, fields, pyGet(pyItem(ts, "exec"), "check_ok", false));
      return;
    }
    if (adapter === "jev") {
      const fields = await this.deps.runJev(this.hub, ts, suffix, this.deps);
      await this.finishKernelStage(state, ts, agent, suffix, fields, true);
      return;
    }
    const workspace = await this.stageWorkspace(ts, agent, suffix);
    await this.hub.saveState(state);
    const [inputs] = await this.stage(ts, `${taskId}-${utcCompact()}`); // 第 88 轮
    let turn: PyDict;
    let error: string | null;
    let timeouts: number;
    try {
      [turn, error, timeouts] = await this.workerTurns(agent, taskId, ts, texts, workspace, kinds, inputs, resume);
    } finally {
      removeInputs(inputs);
    }
    let retried: { first: string; firstTurn: PyValue } | null = null; // 第 108 轮：核验没过、在同一会话里当场重交过一次
    let current: StateLike = state;
    let meta = new Map<string, string>();
    let fields: PyDict = new Map();
    let problems: string[] = [];
    let output: PyValue = null;
    let isSignatureGap = false;
    let validatedGaps: PyDict[] | null = null;
    for (;;) {
      current = this.hub.loadState();
      ts = pyItem(tasksOf(current), main as string) as PyDict;
      if (pyTruthy(pyGet(turn, "rate_limited_until")) && !pyTruthy(pyItem(turn, "violations")) && retried === null) {
        await holdLetters(this.hub, ts, agent, taken.map((path) => purePathName(path)), Number(pyItem(turn, "rate_limited_until")), suffix,
          pyStrValue(pyItem(turn, "turn_id")), problemText(pyGet(turn, "hold_reason")));
        await this.hub.saveState(current);
        return;
      }
      if (pyTruthy(pyItem(turn, "violations")) || error || pyTruthy(pyGet(turn, "rate_limited_until"))) {
        break; // 回合作废（重交的回合撞上限流也算：放回原信会从头重跑一整个回合）
      }
      output = pyItem(turn, "output");
      const directory = this.hub.taskDir(taskId);
      if (typeof pyGet(output, "report") === "string") {
        keepPrevious(purePathStr(directory, "report.md")); // 返工前的报告留着：上一轮的意见不丢
        writeTextAtomic(purePathStr(directory, "report.md"), pyGet(output, "report") as string);
      }
      if (typeof pyGet(output, "state") === "string") writeTextAtomic(purePathStr(directory, "state.md"), pyGet(output, "state") as string);
      [meta, fields] = letterFromOutput(agent, taskId, output);
      isSignatureGap = isSignatureGapOutput(suffix, output, meta.get("type"));
      validatedGaps = null;
      problems = [];
      if (isSignatureGap) {
        normalizeSignatureGapLetter(meta, fields);
        [validatedGaps, problems] = validateSignatureGaps(this.hub, ts, output);
      } else {
        if (isDelivery(meta.get("type"))) problems = await this.verifyDelivery(ts, agent, suffix, output, fields);
      }
      if (problems.length === 0 || retried !== null) break;
      // 摘要压成一行：derive-json 的报错是多行的，信的正文有行数上限
      retried = { first: head(pySplit(problems.join("；")).join(" "), 300), firstTurn: pyItem(turn, "turn_id") };
      [turn, error] = await this.redeliver(current, ts, agent, taskId, suffix, texts, workspace, problems, turn);
    }
    if (pyTruthy(pyItem(turn, "violations")) || error || pyTruthy(pyGet(turn, "rate_limited_until"))) {
      let isolation = ""; // 第 235 轮（候选 #118）：退出 7 自动修隔离没成时写进阻塞信的那一句
      if (pyEq(pyGet(turn, "api_error"), QUIZS_ISOLATION_UNRESTORED) && !pyTruthy(pyItem(turn, "violations"))) {
        let repaired: boolean;
        [repaired, isolation] = await this.isolationRetry(current, ts, agent, suffix, workspace, taken, turn, resume);
        if (repaired) return;
      }
      await this.voided(current, ts, agent, taskId, suffix, turn, error, timeouts, retried, isolation);
      return;
    }
    if (retried !== null) {
      if (isSignatureGap) {
        await this.hub.appendEvent("delivery.retried", [
          ["task", pyItem(ts, "task")], ["stage", suffix], ["first", retried.first],
          ["first_turn", retried.firstTurn], ["turn", pyItem(turn, "turn_id")], ["kind", pyItem(meta, "type")],
          ["ok", validatedGaps !== null && problems.length === 0],
        ]);
      } else {
        await this.hub.appendEvent("delivery.retried", [["task", pyItem(ts, "task")], ["stage", suffix], ["first", retried.first],
          ["first_turn", retried.firstTurn], ["turn", pyItem(turn, "turn_id")], ["kind", pyItem(meta, "type")],
        ["ok", isDelivery(meta.get("type")) && problems.length === 0]]);
      }
      fields.set("验证", `（第一次交付内核核验没过：${head(retried.first, 200)}；同一会话里当场重交了一次）${pyStrValue(pyGet(fields, "验证", ""))}`);
    }
    const stage = dict(pyItem(pyItem(ts, "stages"), suffix), "[]=");
    stage.set("fields", fields);
    stage.delete("timed_out"); // 这一回合交出了信：上一回合超时的提醒用过了
    stage.delete("budget_stop"); // 第 229 轮：撞上预算的提醒也用过了
    stage.delete("isolation_repair"); // 第 235 轮：自动修过隔离的那批信办完了
    if (isSignatureGap) {
      if (problems.length > 0 || validatedGaps === null) {
        const joinedGapProblems = problems.join("；");
        stage.set("last_letter", pyItem(meta, "type"));
        stage.set("status", "failed");
        stage.set("note", head(joinedGapProblems, 600));
        stage.set("problems", problems);
        stage.set("redelivered", retried !== null);
        fields.set("内核核验", `未通过${retried !== null ? "（同一会话里已经当场重交过一次）" : ""}：${head(joinedGapProblems, 1200)}`);
        await this.hub.saveState(current);
        await this.hub.deliver(meta, letterFields(fields));
        return;
      }
      const evidenceDir = purePathStr(this.hub.taskDir(taskId), "evidence");
      mkdirSync(evidenceDir, { recursive: true });
      const baseName = `signature-gaps-${utcCompact()}`;
      let seq = 0;
      let fileName = `${baseName}.json`;
      while (existsSync(purePathStr(evidenceDir, fileName))) {
        seq += 1;
        fileName = `${baseName}-${seq}.json`;
      }
      const payload = validatedGaps.map((g) => ({
        dod_id: pyStrValue(pyGet(g, "dod_id", "")),
        normative_quote: pyStrValue(pyGet(g, "normative_quote", "")),
        missing_aspect: pyStrValue(pyGet(g, "missing_aspect", "")),
        target_path_hint: pyStrValue(pyGet(g, "target_path_hint", "")),
        gap_detail: pyStrValue(pyGet(g, "gap_detail", "")),
      }));
      writeTextAtomic(purePathStr(evidenceDir, fileName), `${JSON.stringify(payload, null, 2)}${LF}`);
      ts.set("signature_gaps", validatedGaps);
      ts.set("oracle", new Map());
      stage.set("status", "paused").set("note", "").set("paused_at", utcNow()).set("last_letter", "阻塞");
      for (const key of ["problems", "redelivered"]) stage.delete(key);
      fields.set("内核核验", `已核实 ${validatedGaps.length} 处公开契约面签名缺口（signature_gaps），状态：BLOCKED_SIGNATURE_GAP`);
      await this.hub.appendEvent("gate_pre.signature_gap_reported", [
        ["type", "gate_pre.signature_gap_reported"],
        ["task", pyItem(ts, "task")],
        ["gaps", BigInt(validatedGaps.length)],
        ["dod_ids", validatedGaps.map((g) => pyStrValue(pyGet(g, "dod_id", "")))],
      ]);
      await this.hub.saveState(current);
      await this.hub.deliver(meta, letterFields(fields));
      return;
    }
    stage.set("last_letter", pyItem(meta, "type")); // 合同端发“阻塞”指出规划有缺陷时，协调人能退回规划端（第 15 轮）
    if (isDelivery(meta.get("type"))) {
      if (problems.length > 0) {
        // 第 112 轮：核验的全文另存（信里截到 1200 字、note 截到 600 字），内核写返工的任务书照它的原话
        stage.set("status", "failed").set("note", head(problems.join("；"), 600)).set("problems", problems).set("redelivered", retried !== null);
        fields.set("内核核验", `未通过${retried !== null ? "（同一会话里已经当场重交过一次）" : ""}：${head(problems.join("；"), 1200)}`);
      } else {
        stage.set("status", "delivered").set("note", "").set("delivered_at", utcNow());
        for (const key of ["owner_text", "problems", "redelivered"]) stage.delete(key); // 站主的返工要求、上一次核验的原话都办完了
        if (suffix === "3-gate-pre") ts.delete("signature_gaps");
        fields.set("内核核验", "通过");
        invalidateAfter(ts, suffix);
        await this.afterDelivery(ts, suffix, fields, output);
      }
    } else if ((PAUSE_TYPES as readonly string[]).includes(meta.get("type") ?? "")) {
      stage.set("status", "paused").set("paused_at", utcNow());
    }
    await this.hub.saveState(current);
    await this.hub.deliver(meta, letterFields(fields));
    if (pyEq(pyItem(stage, "status"), "delivered")) await this.autoJev(current, ts, suffix);
  }

  /**
   * kit_hub 的 Engine.isolation_retry（第 235 轮，候选 #118）：工人回合以退出 7（QUIZS_ISOLATION_UNRESTORED）结束时，这个主任务的 runner 锁没有
   * 别的活着的持有者（runnerElsewhere），就照 Quizs 的做法自动修隔离（repairIsolation）；修好了把读掉的信放回去重做这一回合（阶段照旧 assigned，
   * resume 照样带上），不标 failed、不写阻塞信。同一批信只自动修一次。账本记 quizs.isolation_repair。交回（修好放回了没有, 没修时写进阻塞信的那一句）。
   * 为什么只核 runner 锁，见 Python 的同名方法。
   */
  private async isolationRetry(state: StateLike, ts: PyDict, agent: string, suffix: string, workspace: string, taken: readonly string[], turn: PyDict,
    resume: PyValue): Promise<[boolean, string]> {
    const names = taken.map((path) => purePathName(path));
    const stage = dict(pyItem(pyItem(ts, "stages"), suffix), "get");
    const task = pyStrValue(pyItem(ts, "task"));
    const done = or(pyGet(stage, "isolation_repair"), new Map());
    const holder = runnerElsewhere(this.hub, task);
    let record: PyDict = new Map();
    let why: string | null;
    if (pyEq(pyGet(done, "letters"), names)) {
      why = `这批信已经自动修过一次隔离（回合 ${pyStrValue(pyGet(done, "turn"))}），重做的回合又退出 7：内核不再修`;
    } else if (holder !== null) {
      why = `${task} 的 runner 锁还有别的活着的持有者（pid ${pyStrValue(holder)}）：确认不了这个工作区没有在跑的 Quizs 回合，没有修`;
    } else {
      [why, record] = await repairIsolation(workspace, this.deps.isolationAsk);
    }
    await this.hub.appendEvent("quizs.isolation_repair", [["task", task], ["agent", agent], ["stage", suffix], ["turn", pyItem(turn, "turn_id")],
      ["workspace", workspace], ["ok", why === null], ["why", why], ...[...record].map(([key, value]) => [String(key), value] as const)]);
    if (why !== null) return [false, why];
    const box = this.hub.inbox(agent);
    for (const path of taken) {
      try {
        pyRename(path, purePathStr(box, purePathName(path)));
      } catch (error) {
        if (!pyCaught(error, ["OSError"])) throw error; // 挪不动：当别人已经放回了（同 requeueLetters）
      }
    }
    stage.set("isolation_repair", new Map<string, PyValue>([["letters", names], ["turn", pyItem(turn, "turn_id")], ["at", utcNow()]]));
    if (resume !== null) stage.set("resume", resume);
    await this.hub.saveState(state);
    return [true, ""];
  }

  /** worker_job 里回合作废的那一段：阶段标 failed，接口报错交给站主，其余写阻塞信给协调人。 */
  private async voided(state: StateLike, ts: PyDict, agent: string, taskId: string, suffix: string, turn: PyDict, error: string | null,
    timeouts: number, retried: { first: string; firstTurn: PyValue } | null, isolation = ""): Promise<void> {
    const violations = pyIter(pyItem(turn, "violations")).map((item) => pyStrValue(item)).join("；");
    let reason = violations || error || `接口限流（到 ${pyStrValue(pyItem(turn, "rate_limited_until"))}）`;
    const cause = reason;
    if (retried !== null) {
      await this.hub.appendEvent("delivery.retried", [["task", pyItem(ts, "task")], ["stage", suffix], ["first", retried.first],
        ["first_turn", retried.firstTurn], ["turn", pyItem(turn, "turn_id")], ["ok", false]]);
      reason += `（这是核验没过之后的当场重交；第一次核验：${retried.first}）`;
    }
    // timed_out：下一回合的输入提醒它工作目录里的改动还在，接着做（第 53 轮）
    dict(pyItem(pyItem(ts, "stages"), suffix), "update").set("status", "failed").set("note", `回合作废：${reason}`)
      .set("timed_out", pyTruthy(pyGet(turn, "timed_out")));
    // 第 229 轮：撞上这一回合预算的，记下停在哪里、用了多少：重做时 turnPrompt 照它告诉工人接着做，交出信时去掉
    const stop = pyGet(turn, "budget_stop");
    const failed = dict(pyItem(pyItem(ts, "stages"), suffix), "[]=");
    if (pyTruthy(stop)) failed.set("budget_stop", new Map([...dict(stop, "update"), ["turn", pyItem(turn, "turn_id")]]));
    else failed.delete("budget_stop");
    if (retried !== null && !pyTruthy(pyItem(turn, "violations"))
      && (pyTruthy(pyGet(turn, "timed_out")) || (pyTruthy(stop) && pyGet(stop, "kind") === "timeout"))) {
      // 第 241 轮（候选 #127）：当场重交的回合又超时：照原样重开多半还是想到超时（T098-2-contract），交站主定
      const stopReason = pyTruthy(stop) ? pyGet(stop, "reason") : null;
      const [planPath, planTail] = lastPlan(this.hub, taskId);
      const values = [agent, pyStrValue(pyItem(turn, "turn_id")), pyTruthy(stopReason) ? pyStrValue(stopReason) : cause, retried.first, planPath, planTail];
      await this.escalate(ts, REDELIVER_TIMEOUT_LETTER.replace(/%s/gu, () => values.shift() as string));
      await this.hub.saveState(state);
      return;
    }
    if (pyTruthy(pyGet(turn, "api_error")) && !pyTruthy(pyItem(turn, "violations")) && !pyTruthy(pyGet(turn, "rate_limited_until"))) {
      // 环境问题（例如 2026-10-19 旧机器上的 403）：协调人也会遇到同样的错，直接交给站主。带着 rate_limited_until 走到这里的只有
      // 当场重交的回合（第 108 轮）：限流过后协调人照常能返工，交给它
      await this.escalate(ts, pyTruthy(stop) ? budgetStopLetter(agent, stop, turn)
        : `${agent} 的回合遇到模型接口报错，阶段已标为 failed：${pyStrValue(pyItem(turn, "api_error"))}（回合 ${pyStrValue(pyItem(turn, "turn_id"))}）`
          + (isolation ? `。内核自动修工作区的隔离没成：${isolation}` : ""));
      await this.hub.saveState(state);
      return;
    }
    await this.hub.saveState(state);
    // 第 83 轮：之前确实超时过（timeouts）才这样说；“格式错、续上的回合超时”只超时了一次
    const decide = pyTruthy(pyGet(turn, "timed_out")) && timeouts
      ? "超时之后续接的回合又超时了，内核没有再续：发“返工”会开新会话，只带任务书、state 与返工信；返工信里写清卡在哪里（阶段已标为 failed）"
      : "可以发“返工”让它重做（阶段已标为 failed）";
    await this.hub.deliver(letterMeta(KERNEL, COORDINATOR, taskId, "阻塞"), new Map<string, PyValue>([
      ["摘要", `${agent} 的回合作废，信没有投递`], ["提交", "无"], ["验证", "内核审计与校验"], ["偏离", head(reason, 1500)],
      ["需协调人决定", decide], ["证据", pyItem(turn, "turn_dir")],
    ]));
  }

  /**
   * JEV 由内核接着跑（用户 2026-10-19 同意）：上游交付通过、前置条件满足时直接调决策 API，
   * 不为它单独唤醒协调人；交付信与 JEV 的信一起进协调人信箱，协调人一个回合处理。
   */
  async autoJev(state: StateLike, ts: PyDict, suffix: string): Promise<void> {
    const jev = Object.hasOwn(AUTO_JEV, suffix) ? AUTO_JEV[suffix] as string : null;
    if (!jev || !pyTruthy(pyGet(ts, "jev_enabled")) || guardStart(ts, jev) !== null) return;
    dict(pyItem(pyItem(ts, "stages"), jev), "update").set("status", "assigned").set("assigned_at", utcNow()).set("kind", "内核自动");
    await this.hub.appendEvent("jev.auto", [["task", pyItem(ts, "task")], ["stage", jev]]);
    await this.finishKernelStage(state, ts, "jev-judge", jev, await this.deps.runJev(this.hub, ts, jev, this.deps), true);
  }

  outputProblem(agent: string, taskId: string, turn: PyDict): PyValue {
    if (pyItem(turn, "output") === null) return or(pyGet(turn, "output_error"), "没有输出");
    const output = pyItem(turn, "output");
    const [meta, fields] = letterFromOutput(agent, taskId, output);
    const [, suffix] = stageOf(taskId);
    if (isSignatureGapOutput(suffix, output, meta.get("type"))) {
      normalizeSignatureGapLetter(meta, fields);
    }
    const errors = letterErrors(meta, fields, pySplitlines(renderLetter(new Map([...meta, ["msg-id", "x"]]), fields)).length - 8);
    return errors.length > 0 ? errors.join("；") : null;
  }

  async stageWorkspace(ts: PyDict, agent: string, suffix: string): Promise<string> {
    const baseHead = (): PyValue => pyItem(ts, "base_head"); // 照 Python 只在用到的分支里读
    if (suffix === "3-gate-pre") {
      const record = or(pyGet(pyItem(ts, "workspaces"), "gate"), new Map()) as PyDict;
      const path = pyGet(record, "path");
      if (pyTruthy(path) && isDirectory(pathArg(path))) {
        // 第 93 轮：也看 worktree 实际的 HEAD。内核提交了基准测试、还没写状态就被收掉（T017）：记录里还是
        // 基线，worktree 却停在基准测试的提交上，不退回的话重交时“没有新增文件”
        const headSha = pyStrip(git(["rev-parse", "HEAD"], pathArg(path), false));
        if (!pyEq(pyGet(record, "commit"), baseHead()) || (headSha && !pyEq(headSha, baseHead()))) {
          // 返工：退回基线、保留文件（基准测试回到“新增”状态），工作目录不变，门禁端的会话才能续接
          git(["reset", "-q", "--mixed", pyStrValue(baseHead())], pathArg(path));
          record.set("commit", baseHead());
        }
      }
      return this.deps.ensureWorktree(this.hub, ts, "gate", baseHead(), this.deps);
    }
    if (suffix === "4-audit-pre") {
      if (pyTruthy(pyGet(pyItem(ts, "oracle"), "sha"))) return this.deps.ensureWorktree(this.hub, ts, "gate", pyItem(pyItem(ts, "oracle"), "sha"), this.deps);
      return this.deps.ensureWorktree(this.hub, ts, "base", baseHead(), this.deps);
    }
    if (suffix === "6-gate-post" || suffix === "7-audit-post") {
      const workspace = await this.deps.applyCandidate(this.hub, ts, this.deps);
      if (suffix === "6-gate-post") await this.deps.seedWhitebox(this.hub, ts, workspace);
      return workspace;
    }
    return this.deps.ensureWorktree(this.hub, ts, "base", baseHead(), this.deps);
  }

  async verifyDelivery(ts: PyDict, agent: string, suffix: string, output: PyValue, fields: PyDict): Promise<string[]> {
    if (suffix === "1-plan") {
      return [...(pyStrip(pyStrValue(or(pyGet(output, "report"), ""))) ? [] : ["规划端的 report 为空"]), ...externalFactProblems(output), ...validatePlanRepoNavigation(this.hub, ts, output)[1]];
    }
    if (suffix === "2-contract") return acceptContract(this.hub, ts, output, this.deps);
    if (suffix === "3-gate-pre") return acceptGatePre(this.hub, ts, pathArg(pyItem(pyItem(pyItem(ts, "workspaces"), "gate"), "path")), this.deps, output, this.deps);
    if (suffix === "6-gate-post") {
      const key = `post-${purePathName(pathArg(pyItem(pyItem(ts, "exec"), "run_dir")))}`;
      return acceptGatePost(this.hub, ts, pathArg(pyItem(pyItem(pyItem(ts, "workspaces"), key), "path")), output, this.deps);
    }
    if (suffix === "4-audit-pre" || suffix === "7-audit-post") {
      const verdict = pyGet(fields, "结论");
      if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];
      if (suffix === "4-audit-pre") return dodCoverageProblems(this.hub, ts, pyStrValue(or(pyGet(output, "report"), ""))).concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output));
      if (
        suffix === "7-audit-post"
        && output instanceof Map
        && Array.isArray(output.get("stub_penetration_matrix"))
        && (output.get("stub_penetration_matrix") as PyValue[]).length > 0
      ) {
        return ["stub_penetration_matrix 仅用于一审（4-audit-pre），终审请勿填写"];
      }
      const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects"); // 照 Python 短路：结论不是“通过”就不读
      if (gatePostModeOf(ts) === "contract_checks") {
        if (pyEq(verdict, "通过") && pyTruthy(defects())) {
          return [`战后门禁举证了 ${pyLenValue(defects())} 处候选缺陷，不能判通过：成立的退回执行端，不成立（白盒测试误读合同）的退回战后门禁`];
        }
        return verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output);
      }
      const gpObj = pyGet(ts, "gate_post");
      const postDefects = gpObj instanceof Map ? pyGet(gpObj, "defects") : null;
      if (Array.isArray(postDefects) && postDefects.length > 0) {
        return this.verifyAuditPostDefectRulings(ts, verdict, fields, output, postDefects).concat(verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output));
      }
      const strayRulings = output instanceof Map ? pyGet(output, "defect_rulings") : null;
      if (strayRulings !== null && strayRulings !== undefined && !(Array.isArray(strayRulings) && strayRulings.length === 0)) {
        return defectRulingProblems("", [], strayRulings).concat(verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output));
      }
      return verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output);
    }
    return [];
  }

  private verifyAuditPostDefectRulings(
    ts: PyDict,
    verdict: PyValue,
    fields: PyDict,
    output: PyValue,
    postDefects: readonly PyValue[],
  ): string[] {
    const contractObj = pyGet(ts, "contract");
    const contractKey = contractObj instanceof Map ? pyGet(contractObj, "key") : null;
    if (typeof contractKey !== "string" || !contractKey.trim()) {
      return ["读不到生效合同（无键）：defect_rulings 必须反查规范合同原文"];
    }
    const [mdPath] = contractPaths(this.hub, ts);
    if (!existsSync(mdPath)) {
      return [`读不到生效合同（${mdPath}）：defect_rulings 必须反查规范合同原文`];
    }
    let mdText: string;
    try {
      mdText = readText(mdPath);
    } catch {
      return [`读不到生效合同（${mdPath}）：defect_rulings 必须反查规范合同原文`];
    }
    if (!mdText.trim()) {
      return [`读不到生效合同（${mdPath}）：defect_rulings 必须反查规范合同原文`];
    }
    const normativeBody = extractNormativeContract(mdText);
    const defectMaps = postDefects.filter((item): item is PyDict => item instanceof Map);
    const rulings = output instanceof Map ? pyGet(output, "defect_rulings") : null;
    const rulingProblems = defectRulingProblems(normativeBody, defectMaps, rulings);
    if (rulingProblems.length > 0) return rulingProblems;
    if (pyEq(verdict, "通过")) {
      const rulingItems = (rulings as PyValue[]).filter((item): item is PyDict => item instanceof Map);
      const confirmed = rulingItems.filter((item) => pyStrValue(pyGet(item, "ruling", "")) === "CONFIRMED_CONTRACT_BUG");
      if (confirmed.length > 0) {
        return [`defect_rulings 中确认了 ${confirmed.length} 处真实合同缺陷（CONFIRMED_CONTRACT_BUG），结论不能判通过，必须判返工并退回执行端`];
      }
      if (pyGet(pyItem(ts, "gate_post"), "deselected_mutations_ok") !== true) {
        return ["战后门禁未完成 --deselect 变异杀死矩阵核验（gate_post.deselected_mutations_ok 不为 true）：确认缺陷就判返工，或退回战后门禁补跑变异"];
      }
      const blockersText = pyStrip(pyStrValue(pyGet(fields, "阻塞项", "")));
      if (blockersText && blockersText !== "无") {
        return ["结论为通过时 阻塞项 必须是“无”"];
      }
    }
    return [];
  }

  async afterDelivery(ts: PyDict, suffix: string, fields: PyDict, output: PyValue = null): Promise<void> {
    if (suffix === "1-plan") {
      const items = pyIter(or(pyGet(or(output, new Map()), "external_facts"), [])).map((item) => new Map<string, PyValue>(
        ["fact", "source", "verified"].map((key) => [key, pyStrip(pyStrValue(or(pyGet(item, key), "")))])));
      const pending = unverifiedFacts(items);
      ts.set("external_facts", new Map<string, PyValue>([["items", items], ["pending", pending], ["at", utcNow()]]));
      if (pending.length > 0) {
        // 只有站主能联网核实；核实之前 _guard_start 不放合同端开工
        const task = pyItem(ts, "task");
        const listed = pending.map((item) => {
          const source = pyItem(item, "source");
          return `- ${pyStrValue(pyItem(item, "fact"))}（出处：${pyTruthy(source) ? pyStrValue(source) : "未写"}）`;
        }).join(LF);
        await this.hub.deliver(letterMeta(KERNEL, OWNER, task, "提问"), new Map<string, PyValue>([
          ["摘要", `规划依赖 ${pending.length} 条没核实的仓库外事实，核实之前内核不放合同端开工`], ["提交", "无"],
          ["验证", "内核读规划端的 external_facts"], ["偏离", head(listed, 1500)],
          ["需协调人决定", `请站主逐条核实，用 themis hub send ${pyStrValue(task)} --type 回复 --facts-checked 写明每条的结果`],
          ["证据", `.agent/mailbox/tasks/${pyStrValue(task)}-1-plan/report.md`],
        ]));
      }
      // T112: 验证并存储规划导航
      const [verifiedItems] = validatePlanRepoNavigation(this.hub, ts, output);
      ts.set("verified_plan_nav", verifiedItems ?? []);
    }
    if (suffix === "3-gate-pre" && pyTruthy(pyGet(pyItem(ts, "oracle"), "baseline_deferred"))) {
      const deferred = pyStrValue(pyItem(pyItem(ts, "oracle"), "baseline_deferred"));
      fields.set("内核核验", `通过（基线检查没跑）：站主已要求 ${deferred} 返工，它重新交付时这份交付会作废，门禁端重交之后再跑基线检查。`
        + `基准测试没有锁定，一审开不了工：先照站主的信发 ${deferred} 的返工`);
    }
    if (suffix === "6-gate-post" && pyTruthy(pyGet(pyItem(ts, "gate_post"), "defects"))) {
      const gp = pyItem(ts, "gate_post");
      const defectCount = pyLenValue(pyItem(gp, "defects"));
      if (pyGet(gp, "deselected_mutations_ok") === true) {
        const execSpec = pyStrValue(pyGet(gp, "mutate_exec_spec", ""));
        fields.set(
          "内核核验",
          `通过：门禁端举证了 ${defectCount} 处候选缺陷；内核已在 --deselect 排除争议红灯用例后完成真实变异杀死矩阵核验（剩余全绿测试集杀死全部非等价变异，派生清单：${execSpec}）；下一步照常开工终审，由终审按 defect_rulings 逐条裁定`,
        );
      } else {
        fields.set("内核核验", `通过：门禁端举证了 ${defectCount} 处候选缺陷，白盒测试正好红在这几条上；`
          + "变异检查没跑（候选是红的）。下一步照常开工终审，由终审裁定并一次列全阻塞项");
      }
    }
    const postRulingItems: PyDict[] = (
      suffix === "7-audit-post"
      && gatePostModeOf(ts) !== "contract_checks"
      && output instanceof Map
      && Array.isArray(pyGet(output, "defect_rulings"))
    )
      ? (pyGet(output, "defect_rulings") as PyValue[]).filter((item): item is PyDict => item instanceof Map)
      : [];
    let filteredPostBlockers: string | null = null;
    if (postRulingItems.length > 0 && pyEq(pyGet(fields, "结论"), "返工")) {
      const origBlockers = pyStrip(pyStrValue(pyGet(fields, "阻塞项", "")));
      const nextLines: string[] = origBlockers && origBlockers !== "无" ? [origBlockers] : [];
      const dismissedNames: string[] = [];
      for (const item of postRulingItems) {
        const testName = pyStrip(pyStrValue(pyGet(item, "test", "")));
        const ruling = pyStrip(pyStrValue(pyGet(item, "ruling", "")));
        const note = pyStrip(pyStrValue(pyGet(item, "note", "")));
        if (!testName) continue;
        if (ruling === "CONFIRMED_CONTRACT_BUG") {
          if (!origBlockers.includes(testName)) {
            nextLines.push(`[CONFIRMED_CONTRACT_BUG] ${testName}：${note}`);
          }
        } else {
          dismissedNames.push(testName);
        }
      }
      if (dismissedNames.length > 0) {
        nextLines.push(`终审已驳回、免改的越界白盒用例（返工时不要照它们改）：${dismissedNames.join("、")}`);
      }
      if (nextLines.length > 0) filteredPostBlockers = nextLines.join(LF);
    }
    if (suffix === "4-audit-pre" || suffix === "7-audit-post") {
      if (pyEq(pyGet(fields, "结论"), "返工")) {
        const structuredLines = formatVerifiedStructuredBlockers(this.hub, ts, suffix, output);
        if (structuredLines !== null && structuredLines.length > 0) {
          filteredPostBlockers = filteredPostBlockers === null ? structuredLines : `${filteredPostBlockers}${LF}${structuredLines}`;
        }
      }
      // 不随 invalidate_after 清掉：返工之后的下一轮审核要拿上一轮的阻塞项来复核（复审封板）
      if (!ts.has("audit_history")) ts.set("audit_history", []);
      const histEntry = new Map<string, PyValue>([["stage", suffix], ["verdict", pyGet(fields, "结论")],
        ["target", pyGet(fields, "退回")], ["blockers", pyGet(fields, "阻塞项", "")], ["at", utcNow()]]);
      if (filteredPostBlockers !== null) histEntry.set("blockers", filteredPostBlockers);
      appendTo(ts.get("audit_history") as PyValue, histEntry);
    }
    if (suffix === "4-audit-pre") {
      const auditPre = dict(pyItem(ts, "audit_pre"), "update");
      auditPre.set("verdict", pyGet(fields, "结论")).set("target", pyGet(fields, "退回"))
        .set("contract_sha256", pyGet(pyItem(ts, "contract"), "sha256")).set("oracle_sha", pyGet(pyItem(ts, "oracle"), "sha"));
      if (pyEq(pyGet(fields, "结论"), "返工")) auditPre.set("fails", pyIntOf(pyGet(auditPre, "fails", 0n)) + 1n);
      const matrixVal = output instanceof Map ? output.get("stub_penetration_matrix") : null;
      if (pyEq(pyGet(fields, "结论"), "通过") && Array.isArray(matrixVal) && matrixVal.length > 0) {
        const archivedPath = await archiveStubPenetrationEvidence(this.hub, ts, fields, output);
        if (archivedPath !== null) {
          auditPre.set("stub_matrix_verified_count", BigInt(matrixVal.length));
        }
      }
      const jevRebuttals = output instanceof Map ? output.get("jev_advisory_rebuttals") : null;
      if (pyEq(pyGet(fields, "结论"), "通过") && Array.isArray(jevRebuttals) && jevRebuttals.length > 0) {
        try { await archiveJevAdvisoryRebuttalsEvidence(this.hub, ts, "4-audit-pre", pyGet(fields, "结论"), output); } catch { /* 已通过交付不因归档失败中断 */ }
      }
    }
    if (suffix === "7-audit-post") dict(pyItem(ts, "audit_post"), "update").set("verdict", pyGet(fields, "结论")).set("target", pyGet(fields, "退回"));
    if (suffix === "7-audit-post" && pyEq(pyGet(fields, "结论"), "通过") && output instanceof Map && Array.isArray(output.get("jev_advisory_rebuttals")) && (output.get("jev_advisory_rebuttals") as PyValue[]).length > 0) {
      try { await archiveJevAdvisoryRebuttalsEvidence(this.hub, ts, "7-audit-post", pyGet(fields, "结论"), output); } catch { /* 已通过交付不因归档失败中断 */ }
    }
    if (suffix === "7-audit-post" && postRulingItems.length > 0) {
      const dismissedItems = postRulingItems.filter((item) => pyStrip(pyStrValue(pyGet(item, "ruling", ""))) !== "CONFIRMED_CONTRACT_BUG");
      if (dismissedItems.length > 0) {
        const dismissedTests: string[] = [];
        const dismissedLines: string[] = [];
        const existingTests = pyIter(or(pyGet(ts, "dismissed_whitebox_tests"), [])).map(pyStrValue);
        const existingNotes = pyIter(or(pyGet(ts, "advisory_boundary_notes"), [])).map(pyStrValue);
        const testSet = new Set(existingTests);
        const noteSet = new Set(existingNotes);
        for (const item of dismissedItems) {
          const testName = pyStrip(pyStrValue(pyGet(item, "test", "")));
          const ruling = pyStrip(pyStrValue(pyGet(item, "ruling", "")));
          const note = pyStrip(pyStrValue(pyGet(item, "note", "")));
          if (!testName) continue;
          const line = `[${ruling}] ${testName}：${note}`;
          dismissedTests.push(testName);
          dismissedLines.push(line);
          if (!testSet.has(testName)) {
            testSet.add(testName);
            existingTests.push(testName);
          }
          if (!noteSet.has(line)) {
            noteSet.add(line);
            existingNotes.push(line);
          }
        }
        ts.set("dismissed_whitebox_tests", existingTests);
        ts.set("advisory_boundary_notes", existingNotes);
        if (pyEq(pyGet(fields, "结论"), "通过")) {
          const gp = dict(pyItem(ts, "gate_post"), "update");
          gp.delete("defects");
          gp.set("ok", true);
          gp.set("dismissed_defects", dismissedLines);
          await this.hub.appendEvent("audit_post.defects_dismissed", [["task", pyItem(ts, "task")], ["tests", dismissedTests]]);
        }
      }
    }
  }

  async finishKernelStage(state: StateLike, ts: PyDict, agent: string, suffix: string, fields: PyDict, ok: PyValue): Promise<void> {
    const stage = dict(pyItem(pyItem(ts, "stages"), suffix), "[]=");
    stage.set("fields", fields);
    if (pyTruthy(ok)) {
      stage.set("status", "delivered").set("delivered_at", utcNow()).set("note", "");
      invalidateAfter(ts, suffix);
    } else {
      stage.set("status", "failed").set("note", head(pyStrValue(pyGet(fields, "验证", "")), 300));
      if (suffix === "5-exec") invalidateAfter(ts, suffix);
    }
    fields.set("内核核验", pyTruthy(ok) ? "通过" : "未通过（短路：只能返工给执行端）");
    await this.hub.saveState(state);
    await this.hub.deliver(letterMeta(agent, COORDINATOR, `${pyStrValue(pyItem(ts, "task"))}-${suffix}`, "交付"), letterFields(fields));
  }

  /**
   * 站主命令 exec-recheck：对最近一次 attempt 重新核验，不重跑执行端、不占新的尝试次数。
   * 只在执行阶段判为失败、attempt 目录还在时可用；结果照常作为执行端的交付信送给协调人。第 239 轮：核验哪一个由 recheckTarget 定（config hub recheck
   * 的预览也用它）；config hub recheck 另给 hooks.check（读出状态之后、别的核对之前：令牌）与 hooks.after（交差信落下之后：审计）。
   */
  async recheckExec(main: string, hooks: RecheckHooks = {}): Promise<PyValue> {
    const state = this.hub.loadState();
    const ts = pyGet(state.tasks(), main) as PyDict | null;
    hooks.check?.(state, ts);
    const [runDir, runExit, interrupted] = recheckTarget(this.hub, ts, main);
    if (interrupted) {
      dict(pyItem(ts, "contract"), "[]=").set("dispatched", true);
      await this.hub.appendEvent("exec.resumed", [["task", main], ["run_dir", runDir]]);
    }
    const fields = await finishExec(this.hub, ts as PyDict, pathArg(runDir), runExit as bigint | null, this.deps);
    fields.set("验证", `（站主 exec-recheck 重新核验，没有重跑执行端）${pyStrValue(pyItem(fields, "验证"))}`);
    const exec = pyItem(ts, "exec");
    await this.hub.appendEvent("exec.rechecked", [["task", main], ["run_dir", runDir], ["check_ok", pyItem(exec, "check_ok")]]);
    await this.finishKernelStage(state, ts as PyDict, "exec-step", "5-exec", fields, pyItem(exec, "check_ok"));
    hooks.after?.(exec);
    return pyItem(ts, "exec");
  }

  /**
   * 一次开工或返工的回合，连同超时续接与格式重试（第 32、82 轮）；输入目录由调用方建、删（第 88 轮）。
   * resume：被打断之后接着做（第 93 轮）。交回（最后一个回合，它的输出问题，超时过几次）。
   */
  async workerTurns(agent: string, taskId: string, ts: PyDict, texts: readonly string[], workspace: string, kinds: Iterable<PyValue>,
    inputs: string | null, resume: PyValue = null): Promise<[PyDict, string | null, number]> {
    const sessionId = resumedSession(this.hub, agent, resume, workspace);
    const [, stageSuffix] = stageOf(taskId);
    const reworksMap = pyGet(ts, "reworks");
    const stageReworks = stageSuffix !== null && reworksMap instanceof Map ? pyIntOf(pyGet(reworksMap, stageSuffix, 0n)) : 0n;
    const cleanReboot = [...kinds].some((kind) => kind === "返工")
      && sessionId === null
      && !pyTruthy(pyGet(ts, "hotfix"))
      && stageReworks >= BigInt(CLEAN_REBOOT_REWORK_THRESHOLD);
    if (cleanReboot) {
      const stateFile = purePathStr(this.hub.taskDir(taskId), "state.md");
      const archived = existsSync(stateFile);
      keepPrevious(stateFile);
      await this.hub.appendEvent("clean_reboot", [
        ["task", pyItem(ts, "task")],
        ["stage", stageSuffix],
        ["task_id", taskId],
        ["agent", agent],
        ["reworks", stageReworks],
        ["state_archived", archived],
      ]);
    }
    let prompt = turnPrompt(this.hub, ts, agent, taskId, texts, workspace, null, inputs, withSession(resume, sessionId), null, null, cleanReboot);
    // 返工：干净重启，只带任务书、state 与这封返工信（用户评审建议 2）。
    // 被打断的（第 93 轮）：交过的续接那个回合的会话（返工也不重开）；没跑完的开新会话
    const fresh = ([...kinds].some((kind) => kind === "返工") || resume !== null) && sessionId === null;
    let turn = await this.runner.run(agent, taskId, workspace, this.deps.rolePrompt(agent), prompt, null, fresh, inputs, sessionId);
    let error = problemText(this.outputProblem(agent, taskId, turn));
    let timeouts = 0;
    for (let retry = 0; retry < WORKER_RETRIES_AFTER_TIMEOUT; retry += 1) {
      if (!error || pyTruthy(pyItem(turn, "violations")) || pyTruthy(pyGet(turn, "api_error"))) break; // 接口报错重试也没用
      if (retry && !timeouts) break; // 输出不合格只重试一次
      // 第 82 轮：超时只续一次。续上的回合又超时就停，交给协调人，返工开新会话。T016 的合同端在一个卡住的
      // 会话里续了两次，又白等 80 分钟；换新会话 7 分钟就交了。账本里超时后的第一次续接 7 次成了 5 次
      if (retry && pyTruthy(pyGet(turn, "timed_out"))) break;
      // 第 32 轮：超时的回合没机会把格式写对，不占这一次。T010 的规划第一回合 40 分钟超时，续上的回合
      // 把 JSON 写错了，没有再改的机会，协调人只好返工、从头规划
      timeouts += pyTruthy(pyGet(turn, "timed_out")) ? 1 : 0;
      // 第 180 轮：只读的岗位（工具里没有写文件的：合同端、审核端）超时了就开新会话重做。原会话的上下文已经很长，
      // 每一步更慢：账本里这样续的 5 次（T016 两次、T033、T041、T042）都照样跑满，接着开的新会话 4 次都交上了。
      // 门禁端、规划端照旧在原会话里续：工作目录里留着改动，超时多半是在跑命令
      const restart = pyTruthy(pyGet(turn, "timed_out")) && ((ROSTER[agent] as RosterSpec).tools ?? []).every((tool) => READ_TOOL_NAMES.includes(tool));
      prompt = turnPrompt(this.hub, ts, agent, taskId, texts, workspace, restart ? TIMEOUT_RESTART_NOTE : error, inputs);
      turn = await this.runner.run(agent, taskId, workspace, this.deps.rolePrompt(agent), prompt, pyItem(turn, "turn_id") as string, restart, inputs, null);
      error = problemText(this.outputProblem(agent, taskId, turn));
    }
    return [turn, error, timeouts];
  }

  /**
   * 第 108 轮：交付没过内核核验，在同一会话里当场重交一次，只跑一个回合（不套格式重试与超时续接）。
   * 账本里约 45 次交付被核验退回，每次多走一圈：核验信 → 协调人一回合 → 返工开新会话 → 工人从头读。
   * 阶段保持 assigned、不写 last_letter：协调人这期间发来的开工、返工照样被 stage_busy 挡下，hub 被收掉时
   * requeue 按“被打断”放回原信。战前门禁的核验先提交、后跑 baseline，没过时提交还在：照返工的做法退回基线、
   * 保留文件。交回（重交的回合, 它的输出问题）。
   */
  async redeliver(state: StateLike, ts: PyDict, agent: string, taskId: string, suffix: string, texts: readonly string[], workspace: string,
    problems: readonly string[], turn: PyDict): Promise<[PyDict, string | null]> {
    let where = workspace;
    if (suffix === "3-gate-pre") where = await this.stageWorkspace(ts, agent, suffix);
    await this.hub.saveState(state); // 核验的副作用（合同已写入、门禁记录）先存下
    const [inputs] = await this.stage(ts, `${taskId}-${utcCompact()}`);
    // 第 241 轮（候选 #127）：提示里写这一回合剩下多少分钟、到几点，回合本身也只给这么长（runner.turnLimit）
    const limit = redeliveryLimit(this.hub, agent, turn);
    const until = utcNow((Math.floor(nowMicros() / 1_000_000) + limit) * 1_000_000);
    this.runner.turnLimit = limit;
    let again: PyDict;
    try {
      const listed = problems.map((problem) => `- ${pyStrValue(problem)}`).join(LF);
      const clock = REDELIVER_CLOCK.replace("%d", String(Math.floor(limit / 60))).replace("%s", () => until);
      const prompt = turnPrompt(this.hub, ts, agent, taskId, texts, where, REDELIVER_TEXT.replace("%s", () => listed) + clock, inputs, null, null, limit);
      again = await this.runner.run(agent, taskId, where, this.deps.rolePrompt(agent), prompt, pyItem(turn, "turn_id") as string, false, inputs, null);
    } finally {
      this.runner.turnLimit = null;
      removeInputs(inputs);
    }
    return [again, problemText(this.outputProblem(agent, taskId, again))];
  }

  /** 协调人对执行端发“通过”：结项（verdict PASS 与 integrate）。 */
  async handlePass(state: StateLike, meta: ReadonlyMap<string, string>): Promise<void> {
    const [main] = stageOf(pyItem(meta as PyDict, "task-id") as string);
    const ts = pyItem(tasksOf(state), main as string) as PyDict;
    const [ok, detail] = await this.deps.finalize(this.hub, ts, this.deps);
    ts.set("status", ok ? "done" : pyItem(ts, "status"));
    if (ok) await releaseDependents(this.hub, state, main as string);
    const leftover = ok
      ? await this.deps.tidyFinished(this.hub, ts, `${main} 已由 hub 结项（${purePathName(pathArg(pyItem(pyItem(ts, "exec"), "run_dir")))} 通过并合入）：`
        + "这一轮没有复审结论，由后面的 attempt 取代", this.deps)
      : [];
    await this.hub.saveState(state);
    const voided = ok ? await voidBudgetQueue(this.hub, main as string, "主任务已结项") : null; // 第 242 轮（候选 #130）
    const advisoryRaw = pyGet(ts, "advisory_boundary_notes");
    const advisoryNotes = ok && Array.isArray(advisoryRaw)
      ? advisoryRaw.map(pyStrValue).filter((item) => item.trim().length > 0)
      : [];
    const notes = [
      ...(leftover.length > 0 ? [`结项收尾没做完：${leftover.join("；")}`] : []),
      ...(voided !== null ? [voided] : []),
      ...(advisoryNotes.length > 0 ? [`终审已驳回越界白盒苛求并记为非阻塞备注：${advisoryNotes.join("；")}`] : []),
    ];
    const lines = detail ? pySplitlines(detail) : [];
    await this.hub.deliver(letterMeta(KERNEL, OWNER, main, ok ? "核验" : "阻塞"), new Map<string, PyValue>([
      ["摘要", `${main} 结项${ok ? "：verdict PASS，已 integrate" : "失败"}`],
      ["提交", detail ? head(lines[lines.length - 1] ?? indexError(), 200) : "无"], ["验证", "内核 verdict 与 integrate"],
      ["偏离", ok ? (notes.length > 0 ? head(notes.join("；"), 1500) : "无") : head(detail, 1500)],
      ["需协调人决定", ok ? "无" : "请站主处理"], ["证据", `.agent/reviews/${pyStrValue(pyItem(ts, "contract_task"))}/`],
    ]));
  }

  /**
   * 结项时记下要跑的合入后门禁回归：在落地锁外跑，结果写信告诉站主（第 20 轮）。
   * 第 30 轮：落地之后，别的主任务手上已经过了检查的候选，在新末端上各做一次落地预演，撞上了马上写信。
   * 第 62 轮：两样都跑全部门禁基准，挂着后台回归的标记跑，别的主任务的结项等它跑完。
   */
  async afterLand(main: string): Promise<void> {
    await withSweepWindow(this.hub, `${main}-after-land`, `${main} 合入后的门禁回归与落地预演`, () => this.afterLandRun(main), this.deps);
  }

  async afterLandRun(main: string): Promise<void> {
    let state = this.hub.loadState();
    const ts = pyGet(state.tasks(), main) as PyDict | null;
    if (pyTruthy(ts) && pyTruthy(pyGet(or(pyGet(ts, "regression"), new Map()), "pending"))) {
      const [ok, summary] = await this.deps.regressionSweep(this.hub, ts as PyDict, this.deps);
      await this.hub.saveState(state);
      await this.hub.deliver(letterMeta(KERNEL, OWNER, main, ok ? "核验" : "阻塞"), new Map<string, PyValue>([
        ["摘要", `${main} 合入后的门禁回归${ok ? "通过" : "没过"}`], ["提交", "无"], ["验证", head(summary, 1500)], ["偏离", "无"],
        ["需协调人决定", ok ? "无" : "请站主处理：合入的几个主任务互相打破了门禁"],
        ["证据", `.agent/mailbox/ledger/state.json（${main} 的 regression）；全文在 .agent/mailbox/tasks/${main}/regression-sweep.log`],
      ]));
    }
    if (!pyTruthy(ts) || !pyEq(pyGet(ts, "status"), "done")) return; // 没落地：末端没动，别的候选不用重新预演
    for (const other of [...state.tasks().keys()].map(String).sort(cmpCodePoints)) {
      state = this.hub.loadState(); // 每次现读：预演一次要几分钟，别的 runner 这期间照常写
      const otherTs = pyItem(state.tasks(), other) as PyDict;
      if (!pyEq(pyGet(otherTs, "status"), "active")) continue; // 刚落地的这一片已经是 done
      await rehearseAndTell(this.hub, state, otherTs, `${main} 刚落地`, this.deps);
    }
  }

  /** 建这一回合的只读输入目录：worktree 的根目录与 INPUT_FILE_LIMIT 走 deps（用例换掉的照记录注入）。 */
  private async stage(ts: PyDict, key: string): Promise<[string, PyDict]> {
    const root = await this.deps.worktreeRoot(this.hub.repo);
    return stageInputs(this.hub, ts, key, { root, limit: this.deps.inputFileLimit });
  }
}

/**
 * 被打断的阶段续接哪个会话（第 93 轮）：回合已经跑完、交了合格输出的，取它 result.json 里的会话（不假定是
 * 记录里最新的那个）。回合本身没跑完（会话可能停在半截的工具调用上），或者工作目录换了（claude 按目录找会话），
 * 交回 null：开新会话。
 */
export function resumedSession(hub: Hub, agent: string, resume: PyValue, workspace: string): string | null {
  if (!pyTruthy(resume) || !pyTruthy(pyGet(resume, "turn"))) return null;
  let record: PyValue;
  try {
    record = loads(readText(purePathStr(hub.root, "turns", agent, pyStrValue(pyItem(resume, "turn")), "result.json")) || "{}");
  } catch (error) {
    if (!pyCaught(error, ["ValueError"])) throw error;
    return null;
  }
  if (!pyEq(pyGet(record, "workspace"), purePathStr(workspace)) || pyTruthy(pyGet(record, "output_error")) || pyTruthy(pyGet(record, "violations"))) {
    return null;
  }
  const session = pyGet(record, "session_id");
  return pyTruthy(session) ? session as string : null;
}

/**
 * 一个主任务结项之后，放行登记时依赖它的主任务（第 21 轮）：依赖都结项了，就把它的基线挪到当前末端，
 * 阶段 worktree 换新（旧的留到结项一并清掉），写信叫协调人开工合同端。依赖前一片的切片可以先规划：
 * T005 的规划占了 49 分钟，链式依赖的每一片都能省下这一段。交回放行了哪些主任务。
 */
export async function releaseDependents(hub: Hub, state: StateLike, done: string): Promise<PyValue[]> {
  const released: PyValue[] = [];
  const headSha = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  const tasks = tasksOf(state);
  if (!(tasks instanceof Map)) throw new PyCrash("AttributeError", `'${pyTypeName(tasks)}' object has no attribute 'values'`);
  for (const ts of tasks.values()) {
    const after = or(pyGet(ts, "after"), []);
    if (!pyEq(pyGet(ts, "status"), "active") || !pyIter(after).some((item) => pyEq(item, done)) || pyTruthy(pyGet(ts, "after_released"))) continue;
    if (pyIter(after).some((item) => !pyEq(pyGet(or(pyGet(tasks, pyStrValue(item)), new Map()), "status"), "done"))) continue;
    const previous = moveBase(ts as PyDict, headSha);
    (ts as PyDict).set("after_released", new Map<string, PyValue>([["at", utcNow()], ["head", headSha], ["previous", previous], ["after", after]]));
    const task = pyItem(ts, "task");
    await hub.appendEvent("dependency.released", [["task", task], ["head", headSha], ["previous", previous], ["after", after]]);
    const names = pyIter(after).map((item) => pyStrValue(item)).join("、");
    const depSummaries = afterTaskSummaries(hub, ts as PyDict, tasks);
    const releaseFields = new Map<string, PyValue>([
      ["摘要", `依赖 ${names} 都已结项：基线从 ${head(pyStrValue(previous), 10)} 挪到 ${head(headSha, 10)}，可以开工合同端`], ["提交", headSha],
      ["验证", `内核读主任务状态（${names} 都已结项）`], ["偏离", "无"],
      ["需协调人决定", "开工 contract-glm。brief 里提醒合同端：规划报告是在旧基线上写的，依赖落地后的文件"
        + "与接口以新基线为准，规划引用的路径与接口逐条在新基线上核对，对不上的写进合同的事实一节"],
      ["证据", `.agent/mailbox/tasks/${pyStrValue(task)}-1-plan/report.md`],
    ]);
    if (depSummaries.length > 0) {
      releaseFields.set("前置依赖任务摘要", head(depSummaries.join(LF), 1500));
    }
    await hub.deliver(letterMeta(KERNEL, COORDINATOR, task, "核验"), releaseFields);
    released.push(task);
  }
  return released;
}

/**
 * 持落地锁结项；后台的门禁回归还在跑时不动，交回挡着的是谁（信留在 new 里，下一轮再试）；第 174 轮起别的主任务的执行端不再挡（见
 * landingBlockers）。第 155 轮：integrate 要在末端上把合同的检查
 * 连同全量回归跑一遍，是重活。先不拿锁看一眼有没有人挡着，再排重活车道，在车道里试落地锁；落地锁一时拿不到就让出车道、下一轮再试
 * （次序与理由见 withHeavyLane）。
 */
export async function land(hub: Hub, engine: Landing, letter: string, meta: ReadonlyMap<string, string>, deps: EngineDeps = REAL_ENGINE_DEPS): Promise<PyValue[]> {
  const main = stageOf(pyItem(meta as PyDict, "task-id") as string)[0];
  const early = main ? pyGet(hub.loadState().tasks(), main) as PyDict | null : null;
  const blockers = pyTruthy(early) ? landingBlockers(hub, early as PyDict, true, false, deps) : [];
  if (blockers.length > 0) return blockers;
  let held: PyValue[] | null;
  try {
    held = await withHeavyLane(hub, "落地检查", main, async () => {
      let lock: DirLock;
      try {
        lock = new DirLock(purePathStr(hub.root, ".land"), deps.landTrySeconds).acquire();
      } catch (error) {
        if (!(error instanceof HubError)) throw error;
        return ["落地锁被占"];
      }
      try {
        const state = hub.loadState();
        const ts = main ? pyGet(state.tasks(), main) as PyDict | null : null;
        const again = pyTruthy(ts) ? landingBlockers(hub, ts as PyDict, true, false, deps) : [];
        if (again.length > 0) return again;
        await hub.take(letter);
        await engine.handlePass(state, meta);
        return null;
      } finally {
        lock.release();
      }
    }, deps);
  } catch (error) {
    if (!(error instanceof LaneBusy)) throw error;
    return ["重活车道排不到"];
  }
  if (held !== null) return held;
  if (main) await engine.afterLand(main);
  return [];
}

// -- 小工具 -----------------------------------------------------------------

const head = (text: string, size: number): string => codePoints(text).slice(0, size).join("");

const or = (value: PyValue | undefined, fallback: PyValue): PyValue => (pyTruthy(value) ? value as PyValue : fallback);

const indexError = (): never => {
  throw new PyCrash("IndexError", "list index out of range");
};

const firstLine = (text: string): string => pySplitlines(text)[0] ?? indexError();

const isDelivery = (kind: string | undefined): boolean => kind === "交付" || kind === "返工完成";

function isSignatureGapOutput(suffix: string | null, output: PyValue, letterType: string | undefined): boolean {
  if (suffix !== "3-gate-pre" || pyGet(output, "gate_pre_status") !== "BLOCKED_SIGNATURE_GAP") return false;
  const kind = letterType ?? "";
  return kind === "" || kind === "阻塞" || isDelivery(kind);
}

function normalizeSignatureGapLetter(meta: Map<string, string>, fields: PyDict): void {
  if (!meta.get("type")) meta.set("type", "阻塞");
  for (const key of FIELDS) {
    if (!pyStrip(pyStrValue(fields.get(key) ?? ""))) {
      fields.set(key, key === "摘要" ? "战前门禁上报公开契约面签名缺口（BLOCKED_SIGNATURE_GAP）" : "无");
    }
  }
}

function formatSignatureGapLetterBody(ts: PyDict): string {
  const gaps = pyGet(ts, "signature_gaps");
  const lines = ["## 返工的原因：战前门禁核实发现公开契约面签名缺口"];
  const oneLine = (value: PyValue): string => pyStrValue(value).replace(/\r?\n/gu, " ").trim();
  if (Array.isArray(gaps)) {
    for (const gap of gaps) {
      const dodId = oneLine(pyGet(gap, "dod_id", ""));
      const aspect = oneLine(pyGet(gap, "missing_aspect", ""));
      const hint = oneLine(pyGet(gap, "target_path_hint", ""));
      const detail = oneLine(pyGet(gap, "gap_detail", ""));
      const quote = oneLine(pyGet(gap, "normative_quote", ""));
      lines.push(`- ${dodId}（缺失：${aspect}，目标路径：${hint}）：${detail}`);
      lines.push(`  引用合同原文：${quote}`);
    }
  }
  lines.push("请在 draft/contract-meta.json（surface_policy + public_surface）与 contract.md 里钉死上述公开入口的精确签名后重交；未列入 public_surface 的内部私有辅助函数留给执行端自由设计。");
  return lines.join(LF);
}

/** output_problem 交回的：None、文字，或者回合记下的 output_error（任何值，照 Python 当真假用）。 */
const problemText = (value: PyValue): string | null => (pyTruthy(value) ? pyStrValue(value) : null);

/** 第 229 轮：撞上预算的回合写给站主的阻塞信（kit_hub 的 BUDGET_STOP_LETTER，取值的先后同那里的元组）。 */
function budgetStopLetter(agent: string, stop: PyValue, turn: PyDict): string {
  return `${agent} 的${pyStrValue(pyItem(stop, "reason"))}，阶段已标为 failed（${pyStrValue(pyItem(turn, "api_error"))}，回合 ${pyStrValue(pyItem(turn, "turn_id"))}）。`
    + `这不是模型接口报错：${pyStrValue(pyItem(stop, "source"))}。站主回复恢复后，重做这一阶段时内核会把上一回合停在哪里、用了多少告诉工人，让它接着做。`;
}

/** state["tasks"]：不检查，交给后面的 pyGet、pyItem 照各自的操作报错。 */
function tasksOf(state: StateLike): PyValue {
  return state instanceof HubState ? state.tasks() : pyItem(state, "tasks");
}

/**
 * 对一个该是字典的值做 op：项赋值（"[]="）照 Python 报 TypeError，调方法照 Python 报没有这个属性的 AttributeError。列表例外：字符串键的
 * 项赋值报下标类型不对；列表有 pop，报的是参数个数（这里的 pop 都是 Python 的两参数 pop(key, None)）。
 */
function dict(value: PyValue, op: string): PyDict {
  if (value instanceof Map) return value;
  if (Array.isArray(value) && op === "[]=") throw new PyCrash("TypeError", "list indices must be integers or slices, not str");
  if (Array.isArray(value) && op === "pop") throw new PyCrash("TypeError", "pop expected at most 1 argument, got 2");
  if (op === "[]=") throw new PyCrash("TypeError", `'${pyTypeName(value)}' object does not support item assignment`);
  throw new PyCrash("AttributeError", `'${pyTypeName(value)}' object has no attribute '${op}'`);
}

/** key in container（state["tasks"] 一类）：字典查键、列表逐个比、字符串查子串，别的照 Python 报 not iterable。 */
function contains(container: PyValue, key: string): boolean {
  if (container instanceof Map) return container.has(key);
  if (Array.isArray(container)) return container.some((item) => pyEq(item, key));
  if (typeof container === "string") return container.includes(key);
  throw new PyCrash("TypeError", `argument of type '${pyTypeName(container)}' is not iterable`);
}

/**
 * traceback 最后一行的类名带模块名的几样（CPython 3.12.10 实测，themistally-04 复核时指出）：只列 TS 这边真抛得出来的。内置的不带；kit_hub
 * 在生产上当脚本跑（__main__），它自己的 HubError、LandBusy 也不带。
 */
const QUALIFIED: Readonly<Record<string, string>> = {
  JSONDecodeError: "json.decoder.JSONDecodeError", error: "re.error", DispatchError: "pi_dispatch.DispatchError",
};

/** step 接住的异常在 Python 里叫什么：交回（type(exc).__name__, traceback 最后一行写的类名）。认不出来的用 JS 的 name。 */
export function pyErrorNames(error: unknown): [string, string] {
  const name = error instanceof LandBusy ? "LandBusy" : error instanceof ExecEnvFailed ? "ExecEnvFailed" : error instanceof HubError ? "HubError" : error instanceof DispatchError ? "DispatchError"
    : pyExceptionName(error) ?? (error instanceof Error ? error.name : "Exception");
  return [name, QUALIFIED[name] ?? name];
}

function appendTo(list: PyValue, item: PyValue): void {
  if (!Array.isArray(list)) throw new PyCrash("AttributeError", `'${pyTypeName(list)}' object has no attribute 'append'`);
  list.push(item);
}

/** dict.pop(key, None)。 */
function popKey(map: PyDict, key: string): PyValue {
  const value = map.has(key) ? map.get(key) as PyValue : null;
  map.delete(key);
  return value;
}

function rosterSpec(agent: string): RosterSpec {
  if (!Object.hasOwn(ROSTER, agent)) throw new PyCrash("KeyError", pyRepr(agent));
  return (ROSTER as Readonly<Record<string, RosterSpec>>)[agent] as RosterSpec;
}

/**
 * sorted(kinds)：信的类型照码点排。有一封缺 type（None）、又有别的类型时 Python 比较不了，抛 TypeError（step 接住、写阻塞信给站主）；
 * 集合的次序每个进程都不同，报错里两个类型名的先后不固定，照 ⑤f 的口径只比类型与文字的框架。
 */
function sortedStrings(kinds: ReadonlySet<string | null>): PyValue[] {
  if (kinds.has(null) && kinds.size > 1) throw new PyCrash("TypeError", "'<' not supported between instances of 'str' and 'NoneType'");
  return [...kinds].map((kind) => kind as PyValue).sort((a, b) => cmpCodePoints(String(a), String(b)));
}

/**
 * dict(resume, session=session_id) if resume else None。resume 是内核自己写进阶段的字典，只认字典；不是字典时不照 Python（Python 对数报
 * not iterable、对字符串报 ValueError、对二元组的列表照样建出字典），这里一律报 TypeError。
 */
function withSession(resume: PyValue, sessionId: string | null): PyValue {
  if (!pyTruthy(resume)) return null;
  if (!(resume instanceof Map)) throw new PyCrash("TypeError", `'${pyTypeName(resume)}' object is not iterable`);
  return new Map([...resume, ["session", sessionId]]);
}

/** 信的字段交给 deliver：来自 letter_from_output、run_exec 一类与内核自己写的几栏，键只会是字符串（JSON 对象的键）。 */
const letterFields = (fields: PyDict): ReadonlyMap<string, PyValue> => fields as ReadonlyMap<unknown, PyValue> as ReadonlyMap<string, PyValue>;

function letterMeta(sender: string, to: string, taskId: PyValue, kind: string): Map<string, string> {
  return new Map([["from", sender], ["to", to], ["task-id", pyStrValue(taskId)], ["in-reply-to", "none"], ["type", kind]]);
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
