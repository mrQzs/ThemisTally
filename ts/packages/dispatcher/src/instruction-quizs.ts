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
  ["你是本任务的 Pi 执行器。", ["你是本任务的执行器，在 Quizs 的工作区模式下运行。这条消息的前一部分是 plan.md，是已经审阅的任务合同；本说明只补充运行事实与报告格式；二者冲突时停止并报告。"]],
  [
    "- 单轮时限：",
    [
      '- 单轮时限：{timeout} 秒，到时整个回合被终止，未完成的自检与报告都会丢失；只剩 {reserve_minutes} 分钟时 Quizs 收回工具，只收最后回答。你看不到已用时间：开始时用 bash 跑 `["python","-c","import time;print(int(time.time()))"]` 记下当时的秒数；之后每次开跑一条合同检查之前、每次动手修一个新发现的问题之前，都先这样取一次，算出已用时间。用时过半前应开始修改文件，不要在动手前长时间推演；剩余不到五分之一时停止扩展，转入收尾：不再开新的修改，来不及修的问题，相关 DoD 标 not_done、在 note 里写明，executor_status 写 partial；最后一次改动之后已经通过的检查不要重跑，与改动无关的检查也不必为求稳再跑（attempt 结束后调度器会在固定候选上重跑合同的全部检查）；一条检查跑多久以这一轮实测的用时为准；这一轮还没跑过的，看机器合同摘要里的实测用时；剩下的时间跑不完就不开跑、在报告里写明，不要把自检包装里的 timeout 改得比实测用时短来截着跑；工具被收回之前把要跑的都跑完，收回之后只能交执行报告。',
      "",
      "## 这一轮的工具（Quizs 的工作区模式）",
      "- bash 收的是 argv 数组（至多 64 项，每项至多 4096 字节），参数只有 argv 这一个，没有 command 这类字符串参数；只在工作目录的根上运行，没有 shell：管道、重定向、&&、cd、变量都没有，也跑不了 ls、cat、head、grep、rm 这类命令。看文件用 read、grep、find、ls；改文件用 edit、write。",
      "- bash 只收这几种：`python -m pytest …`（只认报告类选项，-q、-rfE 都行）、`python -c 代码`、`python 文件.py …`、`node 文件.mjs …`（文件都在工作目录里），与只读的 git（status、log、diff、show、rev-parse、ls-files）。要在别的目录跑，或者跑 npm、bun、npx，只能照抄“机器合同摘要”里的自检包装：它是一个 `python -c` 的 argv，在里面切到检查的目录、起检查的程序。",
      "- 删除、改名用 `python -c` 调 os.remove、os.replace，只动 Scope 允许的文件（改名等于删掉旧名、新增新名）；`python -c` 的代码超过 4096 字节就先写成工作目录里的 .py 文件再跑，这类临时文件交付前也这样删掉。write、edit 一次的参数最多 64 KiB（按 UTF-8 字节算），更大的文件先 write 一部分，再用 edit 接着补。",
      "- git 只读：提交、暂存、stash、checkout、reset 都会被拒。",
      "- 被拒的命令什么也没跑，结果里写明被拒的是哪个参数、这里收什么：照它改。一轮里被拒到第 " +
        (QUIZS_EXEC_COMMAND_DENIALS + 1) +
        " 次，回合就结束。参数写错形状（例如把 argv 写成 command）的那一批调用整批退回，同样什么也没跑，一轮里到第 " +
        (QUIZS_EXEC_FORMAT_RECOVERIES + 1) +
        " 次也结束回合。一条命令的输出超过 " +
        Math.floor(QUIZS_EXEC_RAW_OUTPUT_BYTES / 1048576) +
        " MiB 也会结束整个回合：输出多的检查照抄自检包装，它只印最后 " +
        SELF_CHECK_TAIL_LINES +
        " 行。",
      '- plan.md 与本说明在只读的 inputs 目录里另有一份：read、grep、find、ls 带上 root "inputs" 就能重读，路径是 plan.md、instruction.md。',
      "- 不带工具调用的回复都算最后回答，Quizs 收到就结束回合：中途不要只写进度文字，要么调用工具，要么交执行报告。",
      "- 执行域（低完整性令牌）里符号链接与目录链接（junction）的行为和验收端不同：建不了符号链接，测链接越界的用例（例如静态资源目录的 junction 指到根外）在这里可能失败、在验收端照常通过。只有这类用例失败、又与你的改动无关时，不要为它改代码，在 limitations 里写明是哪几条，由验收端在执行域之外复跑。",
      "- AGENTS.md 里给 shell 的写法（临时目录、接管道截短输出这类）在这里不适用，以本节为准。",
    ],
  ],
  ["4. {commit_rule}", ["4. 不提交、推送、合并或部署，保持 HEAD 为基线提交：这里的 git 只读，即使合同授权了 local_commit 也不提交。确实需要对比基线行为时，在报告中说明，由验收端在基线副本上运行。"]],
  [
    "5. ",
    ['5. 不访问工作目录之外的路径，包括主仓库、其他 worktree、家目录与系统目录（直接用 PATH 上的命令，不要去找解释器）。读写工作目录中的文件一律使用相对路径（工具的当前目录就是工作目录的根），不要手写绝对路径——手写的长路径容易拼错而落到工作目录之外。唯一的例外是临时文件，只用来存放测试或命令的中间产物：用 pytest 的 tmp_path，或者在 `python -c` 里用 tempfile.TemporaryDirectory()（离开 with 块就删掉）；不要写到固定的临时路径。需要截短输出时，照抄“机器合同摘要”里每条检查的“自检照抄（bash 的 argv）”。不读取、打印或写入任何凭据。plan.md 与本说明已随消息附上，要重读时用 root "inputs"，不要去找它们的原始文件。'],
  ],
  ["8. ", ["8. 验收端会在固定候选上做变异检查（mutate），你不需要自己做突变反测；确要临时改坏文件验证测试时，备份放在工作目录内（例如 `x.ts.orig`），在同一个 `python -c` 里改坏、跑测试、改回并删除备份，不要用系统临时目录。"]],
  ["## 最后一条消息必须是执行报告", ["## 最后回答就是执行报告"]],
  ["只输出一份报告：", ["最后回答恰好是一个 JSON 代码块：第一行是 ```json，最后一行是 ```，前后不写任何文字；不带工具调用的回复都算最后回答，格式不对时 Quizs 只退回让你修一次。"]],
  [
    "然后给出一个 JSON 代码块",
    ["DoD（{dod_ids}）的完成情况、运行过的自检命令与结果、合同中的矛盾与你的处理、遗留问题与阻塞原因，都用中文写进这个 JSON：总的叙述写在 `summary`，每条 DoD 的说明写在 `dod[].note`（自检结果属于自述，最终验收由验收端独立完成）。Quizs 收回工具时还没做完的，executor_status 写 partial，summary 里写清做到了哪一步、还剩什么。字段如下。"],
  ],
  // Quizs 不记思考，只记回复的文字；对照用的匹配跑在中途回复上（不含最后回答）
  [
    "`interpretations` 列出",
    ['`interpretations` 列出合同没有写死、由你自己定下的做法，每一项写成 `{"quote": "合同原文或条目号", "adopted": "你采用的做法", "reason": "理由"}`；命名、函数拆分这类实现细节不算，没有就保留空列表。验收端会把它和你在中途回复里写过的取舍逐条对照：'],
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
  "你是调度器派出的执行器，在 Quizs 的工作区模式下照已经审阅的任务合同修改代码。用户消息的前一部分是 plan.md（任务合同），后一部分是执行说明。Quizs 工作区模式的工具是 read、grep、find、ls、edit、write 与收 argv 的 bash（没有 shell），这一轮能用哪几个、怎么用，以执行说明为准。最后回答恰好是一个 JSON 代码块，就是执行报告。",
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
  if (!tools.includes("bash")) return null;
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
