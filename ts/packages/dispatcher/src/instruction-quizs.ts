// Quizs 版执行说明（第 211 轮，执行端迁 Quizs 阶段 D3；Python 那一份在 pi_dispatch.py 的“Quizs 版执行说明”一节）：执行端走 Quizs 的
// 工作区模式时写进 instruction.md 的说明、机器合同摘要里每条检查的自检包装，与交给 --system-append 的 system.md（第 D4 轮接上）。
//   - pi 的模板一字不动：在它的各行上换掉与载体有关的几行（QUIZS_INSTRUCTION_EDITS），其余逐字沿用，字段照 renderInstruction 算。
//   - 自检包装里的值照 Python 的 repr 写（pyRepr、pyReprValue），argv 照 json.dumps(ensure_ascii=False, separators=(",", ":")) 写：
//     三套实现逐字节相同。
import path from "node:path";
import { pyGet, pyItem, pyIter, pyRepr, pyReprValue, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, dumps } from "@themis/base/pyjson";
import { PyUnicodeDecodeError, pyDecodeUtf8, pyReadBytes } from "@themis/base/pyio";
import { cmpCodePoints, pyLower } from "@themis/base/pyre";
import { LONG_CHECK_NOTE, SELF_CHECK_TAIL_LINES, TEMPLATE, longCheck, measuredSeconds, renderInstruction } from "./instruction.ts";
import { contextFileIn } from "./preflight.ts";
import { DispatchError } from "./repo.ts";

const LF = String.fromCharCode(10);
const BT = "`";
const code = (text: string): string => BT + text + BT;

/**
 * 执行端在 Quizs 上由调度器定的两个上限（设计第 2 节；起进程时照这两个值传 --max-command-denials 与输出上限，说明里的数也从这里来）：
 * 一轮里被拒的命令批次（再被拒一次回合就结束）、一条命令的原始输出字节（超过就结束整个回合）。argv 与 write 的上限是 Quizs 自己定死的。
 */
export const QUIZS_EXEC_COMMAND_DENIALS = 12;
export const QUIZS_EXEC_RAW_OUTPUT_BYTES = 4194304;
/** 第 220 轮：参数格式错被整批退回的次数，第 17 次结束回合（起进程时传 --max-format-recoveries，说明里的数也从这里来；16 是 Quizs 的上限；理由见 pi_dispatch.py）。 */
export const QUIZS_EXEC_FORMAT_RECOVERIES = 16;

/**
 * Quizs 版在 pi 模板上改的几行：键是 pi 模板里那一行的开头（各对上恰好一行，对不上导入时就报错），值是换上去的几行，null 是 pi
 * 原来那一行。占位符同 pi 的模板，另加 {reserve_minutes}：只剩这么多分钟时 Quizs 收回工具（live plan 的 final_response_reserve_ms）。
 */
export const QUIZS_INSTRUCTION_EDITS: ReadonlyMap<string, readonly (string | null)[]> = new Map<string, readonly (string | null)[]>([
  ["你是本任务的 Pi 执行器。", ["你是本任务的执行器，通过 Quizs v2（`worker run`）与 Broker IPC 在独立工作区中运行。前面附带的 `inputs/plan.md` 是已经审阅的任务合同；本说明只补充运行事实与交差要求；二者冲突时停止并报告。"]],
  [
    "- 单轮时限：",
    [
      '- 单轮时限：{timeout} 秒，到时整个回合被终止；只剩 {reserve_minutes} 分钟时进入收尾并交差。用时过半前应开始修改文件；剩余不到五分之一时停止扩展，将已完成修改与自检写入草稿并调用 `mail_send` 交差。',
      "",
      "## 这一轮的工具（Broker v2 八个标准工具）",
      "- `fs_read`：按逻辑根（`src/...`、`inputs/...`、`draft/...`、`deps/...`）读取文件内容或行区间。",
      "- `fs_list`：按逻辑根列目录或查找文件。",
      "- `fs_search`：按逻辑根对 UTF-8 文本文件执行正则或字面检索（支持 `glob`、上下文行与结果上限）。",
      "- `fs_write` / `fs_patch`：修改 `src/...`（仅 Scope 允许路径）或写草稿 `draft/...`。",
      "- `bash_exec`：通过授权 `runner_profile` 传入参数数组运行检查命令（禁止拼接 shell，禁止逃逸逻辑根）。",
      "- `state_record`：记录当前断点（`did`、`result`、`next`、`uncertainties`）。",
      "- `mail_send`：发送终端交差信件并结束本回合（`disposition`: `DELIVERED` | `BLOCKED` | `QUESTION` | `HANDOFF`）。",
      "- `inputs/plan.md` 与 `inputs/instruction.md` 位于只读 `inputs` 根下，可用 `fs_read` 重读。",
      "- 被策略拒绝次数上限：" + (QUIZS_EXEC_COMMAND_DENIALS + 1) + " 次；格式错误上限：" + (QUIZS_EXEC_FORMAT_RECOVERIES + 1) + " 次；单条输出上限：" + Math.floor(QUIZS_EXEC_RAW_OUTPUT_BYTES / 1048576) + " MiB。",
    ],
  ],
  ["4. {commit_rule}", ["4. 不提交、推送、合并或部署，保持 HEAD 为基线提交：git 只读，即使合同授权了 local_commit 也不提交。"]],
  [
    "5. ",
    ['5. 不访问工作目录之外的路径，包括主仓库、其他 worktree、家目录与系统目录。读写工作目录文件一律使用逻辑根路径（如 `src/...`、`draft/...`）。不读取、打印或写入任何凭据。'],
  ],
  ["8. ", ["8. 验收端会在固定候选上做变异检查，你不需要自己做突变反测；确要临时验证时请在工作区内完成并清理临时文件。"]],
  ["## 最后一条消息必须是执行报告", ["## 交差（写入 draft 产物并调用 mail_send）"]],
  ["只输出一份报告：", ["本回合完成时：1) 使用 `fs_write` 将执行报告写入 `draft/report.md`，进度断点写入 `draft/state.md`；2) 调用 `mail_send`（`disposition=\"DELIVERED\"` 或 `BLOCKED`/`QUESTION`，填写 `summary`、`verification`、`deviation`、`decision_needed`、`evidence_ids`）终结本回合。不要在正文中输出孤立 JSON 代码块。"]],
  [
    "然后给出一个 JSON 代码块",
    ["DoD（{dod_ids}）的完成情况、运行过的自检命令与结果、合同矛盾与处理、`contract_conflicts` 与 `interpretations` 都写入 `draft/report.md`，并在 `mail_send` 参数中汇总。"],
  ],
  [
    "`interpretations` 列出",
    ['`interpretations` 在 `draft/report.md` 中列出合同没有写死、由你自己定下的做法（`{"quote": "...", "adopted": "...", "reason": "..."}`）。'],
  ],
  ['  "executor_status": ', [null, '  "summary": "中文叙述：DoD 的完成情况、自检与结果、矛盾的处理、遗留问题",']],
]);

/** _quizs_instruction_template：pi 的执行说明模板换掉 QUIZS_INSTRUCTION_EDITS 里的那几行（导入时就核对，缘由见 Python 的同名函数）。 */
function quizsInstructionTemplate(): string {
  const used = new Map<string, number>([...QUIZS_INSTRUCTION_EDITS.keys()].map((key): [string, number] => [key, 0]));
  const lines: string[] = [];
  for (const line of TEMPLATE.split(LF)) {
    const prefix = [...QUIZS_INSTRUCTION_EDITS.keys()].find((key) => line.startsWith(key));
    if (prefix === undefined) {
      lines.push(line);
      continue;
    }
    used.set(prefix, (used.get(prefix) ?? 0) + 1);
    lines.push(...(QUIZS_INSTRUCTION_EDITS.get(prefix) ?? []).map((item) => item ?? line));
  }
  const stale = [...used].filter(([, count]) => count !== 1).map(([key]) => key);
  if (stale.length) throw new Error(`pi 的执行说明模板变了，Quizs 版对不上这几行：${stale.join("、")}`);
  return lines.join(LF);
}

export const QUIZS_INSTRUCTION_TEMPLATE = quizsInstructionTemplate();

/** 安装依赖的检查（npm、pnpm、yarn、bun 的 ci、install、i）：Setup 已经在 prepare 里、在工作区以 Medium 跑过（执行域的 Low 令牌建不了
 *  symlink），执行器不自检，摘要里写这一行。 */
export const QUIZS_INSTALL_PROGRAMS: readonly string[] = ["npm", "pnpm", "yarn", "bun"];
export const QUIZS_INSTALL_COMMANDS: readonly string[] = ["ci", "install", "i"];
export const QUIZS_INSTALL_NOTE = "    已在派遣前装好，不自检";

/** QUIZS_SELF_CHECK_CODE：自检包装里那一行 Python（各项的缘由见 Python 的同名常量）。值照 repr 填进来；固定的部分没有反斜杠与双引号。 */
function selfCheckCode(argv: string, cwd: string, env: string, timeout: string): string {
  return (
    `import os,shutil,subprocess,sys;a=${argv};a[0]=sys.executable if a[0]=='python' else shutil.which(a[0]) or a[0];` +
    `p=subprocess.run(a,cwd=${cwd},env={'CI':'1','PYTHONDONTWRITEBYTECODE':'1','PYTHONUTF8':'1',**os.environ,**${env}},` +
    `stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=${timeout});` +
    `print(chr(10).join(p.stdout.decode('utf-8','replace').splitlines()[-${SELF_CHECK_TAIL_LINES}:]));sys.exit(p.returncode)`
  );
}

/** system.md（交给 Quizs 的 --system-append）的载体前言与规则文件的标题；各项的缘由见 Python 的 QUIZS_SYSTEM_PREAMBLE。 */
export const QUIZS_SYSTEM_PREAMBLE = [
  "# 执行端的系统说明（调度器生成）",
  "",
  "你是调度器派出的执行器，通过 Quizs v2（worker run）与 Broker IPC 照已经审阅的任务合同修改代码。只使用授权的标准工具（fs_read、fs_list、fs_search、fs_write、fs_patch、bash_exec、state_record、mail_send）。完成时将报告与进度写入 draft/report.md、draft/state.md，再调用 mail_send 结束回合。",
  "",
].join(LF);
const systemRules = (name: string): string =>
  ["", `## 仓库的规则文件（${name}）`, "", "下面是工作目录里的规则文件，照常遵守；其中给 shell 的写法在这里不适用，以执行说明为准。", "", ""].join(LF);
export const QUIZS_SYSTEM_MAX_BYTES = 4194304;

/**
 * render_quizs_instruction：Quizs 版执行说明的全文。timeout 是交给 Quizs 的截止（设计第 2 节的 E，秒）；reserveMs 是 live plan 的
 * final_response_reserve_ms，只剩这么多时 Quizs 收回工具、只收最后回答，说明里写成分钟（往上取整）。其余同 renderInstruction。
 */
export function renderQuizsInstruction(
  meta: PyValue,
  contract: PyValue,
  executor: PyValue,
  timeout: PyValue,
  reserveMs: bigint,
  extraProtected: readonly string[] = [],
  setupResults: PyValue = [],
  measured: ReadonlyMap<string, bigint> | null = null,
  previousAttempt = "",
): string {
  // 照 Python 的 -(-ms // 60000) 往上取整：不是正数时 BigInt 的除法向零取整，取反之后与向下整除相同
  const minutes = reserveMs > 0n ? (reserveMs + 59999n) / 60000n : -(-reserveMs / 60000n);
  const template = QUIZS_INSTRUCTION_TEMPLATE.replaceAll("{reserve_minutes}", () => String(minutes));
  return renderInstruction(meta, contract, executor, timeout, extraProtected, setupResults, measured, previousAttempt, template, quizsSelfCheckLine);
}

/** quizs_self_check_line：Quizs 版机器合同摘要里每条检查下面那一行（缘由见 Python 的同名函数）。 */
export function quizsSelfCheckLine(check: PyValue, tools: readonly string[], measured: ReadonlyMap<string, bigint> | null): string | null {
  if (!tools.includes("bash") && !tools.includes("bash_exec")) return null;
  if (quizsInstallCheck(check)) return QUIZS_INSTALL_NOTE;
  if (longCheck(check, measured)) return LONG_CHECK_NOTE.replace("{seconds}", () => String(measuredSeconds(check, measured)));
  return `    自检照抄（bash 的 argv）：${code(quizsSelfCheck(check))}`;
}

/** quizs_install_check：安装依赖的检查，程序是 npm、pnpm、yarn、bun（大小写不论，可以带 .cmd、.exe），-- 之前的参数里有 ci、install 或 i。 */
export function quizsInstallCheck(check: PyValue): boolean {
  const argv = pyIter(pyItem(check, "argv")).map(pyStrValue);
  const lower = pyLower(argv[0] ?? "");
  const name = lower.endsWith(".cmd") || lower.endsWith(".exe") ? lower.slice(0, -4) : lower;
  const words = argv.slice(1);
  const end = words.indexOf("--");
  return QUIZS_INSTALL_PROGRAMS.includes(name) && (end < 0 ? words : words.slice(0, end)).some((word) => QUIZS_INSTALL_COMMANDS.includes(word));
}

/** quizs_self_check：自检包装，一个 JSON argv ["python","-c",一行代码]（缘由见 Python 的同名函数）。取值的次序照 Python，坏输入崩在同一处。 */
export function quizsSelfCheck(check: PyValue): string {
  const envValue = pyGet(check, "env");
  const argv = pyIter(pyItem(check, "argv")).map(pyStrValue);
  const cwd = pyStrValue(pyGet(check, "cwd", ".")) || ".";
  const pairs = [...(pyTruthy(envValue) ? (envValue as PyDict) : new Map<string, PyValue>())].sort(([a], [b]) => cmpCodePoints(a as string, b as string));
  const env: PyDict = new Map(pairs.map(([key, value]): [string, PyValue] => [key as string, pyStrValue(value)]));
  const program = selfCheckCode(pyReprValue(argv), pyRepr(cwd), pyReprValue(env), pyReprValue(pyItem(check, "timeout_seconds")));
  return dumps(["python", "-c", program], { ensureAscii: false, separators: [",", ":"] });
}

/** quizs_system_md：system.md 的全文。规则文件不是合法的 UTF-8、全文超过 QUIZS_SYSTEM_MAX_BYTES 时报 DispatchError，调用方当作预检问题处理。 */
export function quizsSystemMd(workDir: string, contextMode: string): string {
  const rules = contextMode === "project" ? contextFileIn(workDir) : null;
  if (rules === null) return QUIZS_SYSTEM_PREAMBLE;
  const name = path.basename(rules);
  let body: string;
  try {
    body = pyDecodeUtf8(pyReadBytes(rules));
  } catch (error) {
    if (!(error instanceof PyUnicodeDecodeError)) throw error;
    throw new DispatchError(`规则文件 ${name} 不是合法的 UTF-8：Quizs 读不了 system.md`);
  }
  const text = QUIZS_SYSTEM_PREAMBLE + systemRules(name) + body;
  const size = Buffer.byteLength(text, "utf8");
  if (size > QUIZS_SYSTEM_MAX_BYTES) throw new DispatchError(`system.md 有 ${size} 字节（规则文件 ${name}），超过 Quizs 读得进的 ${QUIZS_SYSTEM_MAX_BYTES} 字节`);
  return text;
}
