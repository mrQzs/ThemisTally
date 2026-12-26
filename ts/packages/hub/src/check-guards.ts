// C3：check-guards —— 合同 Validation commands 静态防呆预检 + 动态测试计数核验。
// 只读落盘（checks.json 与日志），不起子进程、不写文件、不改全局状态。
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { compilePy, FLAG_MULTILINE } from "@themis/base/pyregex";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { loads } from "@themis/base/pyjson";

/** PS-1：测试运行计数。 */
export interface TestRunCounts {
  readonly runner: "pytest" | "bun" | "vitest" | "node";
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly zeroCollected: boolean;
}

// ---- 内部辅助 ----

const isMap = (v: PyValue | undefined): v is PyDict => v instanceof Map;
const ANSI_CSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");

function readJsonSafe(path: string): PyValue | null {
  try {
    if (!existsSync(path)) return null;
    const st = statSync(path);
    if (!st.isFile()) return null;
    const text = readFileSync(path, "utf8");
    return loads(text);
  } catch {
    return null;
  }
}

function readTextSafe(path: string): string | null {
  try {
    if (!existsSync(path)) return null;
    const st = statSync(path);
    if (!st.isFile()) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** 取 basename（按 / 与 \ 切分）、去 .exe/.cmd/.bat、小写。 */
function baseNameLower(token: string): string {
  const parts = token.split(/[\\/]/);
  let name = parts[parts.length - 1] ?? token;
  name = name.replace(/\.(exe|cmd|bat)$/iu, "");
  return name.toLowerCase();
}

/** B2.3 / B3 复用：识别测试运行器。 */
function runnerOf(argv: readonly string[]): "pytest" | "vitest" | "bun" | "node" | null {
  if (!Array.isArray(argv) || argv.length === 0) return null;
  for (const tok of argv) {
    if (typeof tok !== "string") continue;
    if (baseNameLower(tok) === "pytest") return "pytest";
  }
  for (const tok of argv) {
    if (typeof tok !== "string") continue;
    if (baseNameLower(tok) === "vitest") return "vitest";
  }
  const first = typeof argv[0] === "string" ? baseNameLower(argv[0]) : "";
  if (first === "bun") {
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === "test") return "bun";
    }
  }
  if (first === "node") {
    for (const tok of argv) {
      if (tok === "--test") return "node";
    }
  }
  return null;
}

/** 剥离 ANSI 转义序列（ESC [ ... m 等色码），源码不含裸 ESC 控制字符。 */
function stripAnsi(text: string): string {
  return text.replace(ANSI_CSI_RE, "");
}

/** B2.1：宿主机路径与环境变量展开。 */
const HOST_PATH_RE = /[A-Za-z]:[\\/]Users[\\/]|(?:^|[\s"'=])\/(?:Users|home)\/[A-Za-z0-9_.-]+/u;
const ENV_VAR_RE = /\$(?:HOME|USERPROFILE)\b|%(?:USERPROFILE|APPDATA|LOCALAPPDATA)%/iu;

function hostPathToken(text: string): string | null {
  const m = text.match(HOST_PATH_RE);
  if (!m) return null;
  return m[0];
}

function envVarToken(text: string): string | null {
  const m = text.match(ENV_VAR_RE);
  if (!m) return null;
  return m[0];
}

/** B2.2：Windows 保留设备名。 */
const WIN_DEV_RE = /(?:^|[\\/]|>[>\s]*)(?:nul|con|aux|prn|com[1-9]|lpt[1-9])(?:\.[A-Za-z0-9]+)?(?:$|[\\/\s"'])/iu;

function winDevToken(text: string): string | null {
  const cleaned = text.replace(/\/dev\/null(?=$|[\\/\s"'])/giu, "/dev/_ok_");
  const m = cleaned.match(WIN_DEV_RE);
  if (!m) return null;
  return m[0].trim();
}

/** 四条空跑反向语料（B2.4）。 */
const EMPTY_CORPORA: readonly string[] = [
  "0 pass\n0 fail\nRan 0 tests",
  "collected 0 items\n=== no tests ran in 0.01s ===",
  "No test files found, exiting with code 0",
  "ℹ tests 0\nℹ pass 0\nℹ fail 0",
];

// ---- PS-2：静态防呆预检 ----

/** B2：对合同 JSON 做静态防呆预检。 */
export function staticCheckCommandProblems(contractJson: PyValue): string[] {
  if (!isMap(contractJson)) return [];
  const problems: string[] = [];
  const setup = pyGetArray(contractJson, "setup");
  const checks = pyGetArray(contractJson, "checks");

  for (let i = 0; i < setup.length; i++) {
    const cmd = setup[i];
    if (!isMap(cmd)) continue;
    const id = cmdId(cmd, i, "setup");
    collectCommandProblems(cmd, id, problems);
  }
  for (let i = 0; i < checks.length; i++) {
    const cmd = checks[i];
    if (!isMap(cmd)) continue;
    const id = cmdId(cmd, i, "checks");
    collectCommandProblems(cmd, id, problems);
  }
  collectOrphanTestFiles(contractJson, checks, problems);
  return problems;
}

function pyGetArray(map: PyDict, key: string): PyValue[] {
  const v = map.get(key);
  return Array.isArray(v) ? v : [];
}

function cmdId(cmd: PyDict, index: number, section: "setup" | "checks"): string {
  const id = cmd.get("id");
  if (typeof id === "string" && id.length > 0) return id;
  return `${section}[${index}]`;
}

function collectCommandProblems(cmd: PyDict, id: string, problems: string[]): void {
  const argv = pyGetStringArray(cmd, "argv");
  const cwd = cmd.get("cwd");
  const cwdStr = typeof cwd === "string" && cwd.length > 0 ? cwd : null;

  // B2.1 宿主机路径与环境变量
  let hostFound = false;
  const scanHost = (text: string): void => {
    if (hostFound) return;
    const tok = hostPathToken(text) ?? envVarToken(text);
    if (tok !== null) {
      problems.push(`检查 ${id} 的命令含硬编码宿主机路径或环境变量展开（${tok}）：请改用相对路径或由调度器设置的环境变量`);
      hostFound = true;
    }
  };
  for (const a of argv) scanHost(a);
  if (!hostFound && cwdStr !== null) scanHost(cwdStr);

  // B2.2 Windows 保留设备名
  let devFound = false;
  const scanDev = (text: string): void => {
    if (devFound) return;
    const tok = winDevToken(text);
    if (tok !== null) {
      problems.push(`检查 ${id} 的命令含 Windows 保留设备名（${tok}）：请改用 /dev/null 或正常路径名`);
      devFound = true;
    }
  };
  for (const a of argv) scanDev(a);
  if (!devFound && cwdStr !== null) scanDev(cwdStr);

  // B2.4 output_must_match
  const runner = runnerOf(argv);
  if (runner === null) return;
  const patterns = pyGetStringArray(cmd, "output_must_match");
  if (patterns.length === 0) return;

  const compiled: Array<{ pattern: string; compiled: ReturnType<typeof compilePy> }> = [];
  let compileFailed = false;
  for (const pat of patterns) {
    try {
      const c = compilePy(pat, FLAG_MULTILINE);
      compiled.push({ pattern: pat, compiled: c });
    } catch (error) {
      compileFailed = true;
      const msg = error instanceof Error ? error.message : String(error);
      problems.push(`检查 ${id} 的 output_must_match 正则无法编译：${pat}（${msg}）`);
    }
  }
  if (compileFailed) return;

  for (const corpus of EMPTY_CORPORA) {
    const allMatch = compiled.every((c) => c.compiled.search(corpus) !== null);
    if (allMatch) {
      problems.push(`检查 ${id} 的 output_must_match 过于宽泛（在‘0 用例通过’的空跑输出上也能匹配成功），请要求匹配至少 1 条通过用例（如 [1-9]\\d* pass 或 \\d+ passed）`);
      break;
    }
  }
}

function pyGetStringArray(map: PyDict, key: string): string[] {
  const v = map.get(key);
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string");
}

/** B2.5：新增测试文件防孤儿。 */
function collectOrphanTestFiles(contractJson: PyDict, checks: PyValue[], problems: string[]): void {
  const scope = contractJson.get("scope");
  if (!isMap(scope)) return;
  const allowedNewFiles = scope.get("allowed_new_files");
  if (!Array.isArray(allowedNewFiles)) return;

  const testFileRe = /^tests\/test_[A-Za-z0-9_]+\.py$|^ts\/.+\.(?:test|spec)\.[cm]?tsx?$/u;

  for (const file of allowedNewFiles) {
    if (typeof file !== "string") continue;
    if (containsGlob(file)) continue;
    if (!testFileRe.test(file)) continue;

    if (!isFileCoveredByChecks(file, checks)) {
      problems.push(`新增测试文件 ${file} 没有被任何必要（required !== false）的 Validation command 覆盖：请把它或父测试目录写进至少一条必要检查命令，或让必要的测试运行器命令不传路径以覆盖其 cwd 目录树`);
    }
  }
}

function containsGlob(file: string): boolean {
  return /[*?[\]]/.test(file);
}

function isFileCoveredByChecks(file: string, checks: PyValue[]): boolean {
  for (const check of checks) {
    if (!isMap(check)) continue;
    if (check.get("required") === false) continue;
    const argv = check.get("argv");
    if (!Array.isArray(argv)) continue;
    if (checkCoversFile(file, check, argv)) return true;
  }
  return false;
}

function checkCoversFile(file: string, check: PyDict, argv: PyValue[]): boolean {
  const argvStr = argv.filter((x): x is string => typeof x === "string");
  const cwdRaw = check.get("cwd");
  const cwdStr = typeof cwdRaw === "string" ? cwdRaw : "";

  const normCwd = normalizeCwd(cwdStr);
  if (normCwd === null) return false;

  const runner = runnerOf(argvStr);

  const firstBase = argvStr.length > 0 ? baseNameLower(argvStr[0]!) : "";
  if (firstBase === "bun" && argvStr.length > 1 && argvStr[1] === "run") {
    const sub = argvStr.length > 2 ? argvStr[2] : "";
    if (sub === "test" || sub === "test:unit" || sub === "test:packages") {
      return dirTreeCovers(normCwd, file);
    }
  }

  const positional = extractPositionalArgs(argvStr);

  if (runner !== null && positional.length === 0 && !hasNarrowingFilter(argvStr)) {
    return dirTreeCovers(normCwd, file);
  }

  for (const token of positional) {
    if (positionalCoversFile(token, normCwd, file)) return true;
  }
  return false;
}

/** 检测 -k / -t / --grep / --testNamePattern / pytest -m 等过滤开关：带过滤且无显式路径时不能视为覆盖整个 cwd 目录树。 */
function hasNarrowingFilter(argv: readonly string[]): boolean {
  let seenPytest = false;
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    const base = baseNameLower(tok);
    if (base === "pytest") {
      seenPytest = true;
      continue;
    }
    if (
      tok === "-k" || tok.startsWith("-k=") ||
      tok === "-t" || tok.startsWith("-t=") ||
      tok === "--grep" || tok.startsWith("--grep=") ||
      tok === "--testNamePattern" || tok.startsWith("--testNamePattern=") ||
      tok === "--test-name-pattern" || tok.startsWith("--test-name-pattern=")
    ) {
      return true;
    }
    // python -m pytest 的 -m 出现在 pytest 之前，不是 mark 过滤；pytest -m slow 出现在 pytest 之后，是 mark 过滤
    if (seenPytest && (tok === "-m" || tok.startsWith("-m="))) {
      return true;
    }
  }
  return false;
}

function normalizeCwd(cwd: string): string | null {
  let s = cwd.replace(/\\/g, "/");
  while (s.startsWith("./")) s = s.slice(2);
  if (s.startsWith("/") || /^[A-Za-z]:/.test(s)) return null;
  s = posixNormalize(s);
  while (s.endsWith("/") && s.length > 0) s = s.slice(0, -1);
  if (s === "" || s === ".") return "";
  if (s === ".." || s.startsWith("../")) return null;
  return s;
}

function posixNormalize(p: string): string {
  const parts = p.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") {
        out.pop();
      } else {
        out.push("..");
      }
    } else {
      out.push(part);
    }
  }
  return out.join("/");
}

function dirTreeCovers(normCwd: string, file: string): boolean {
  if (normCwd === "") return true;
  return file === normCwd || file.startsWith(normCwd + "/");
}

const VALUE_OPTIONS = new Set([
  "-k", "-t", "-m", "-c",
  "--timeout", "--max-concurrency", "--maxWorkers", "--minWorkers",
  "--bail", "--rerun-each", "--seed", "--root", "--config", "--dir",
]);

function extractPositionalArgs(argv: readonly string[]): string[] {
  if (argv.length === 0) return [];
  const result: string[] = [];
  let i = 1;
  const firstBase = baseNameLower(argv[0]!);
  let sawVitest = firstBase === "vitest";
  if (firstBase === "bun") {
    if (i < argv.length && (argv[i] === "test" || argv[i] === "run" || argv[i] === "x")) i++;
    if (i < argv.length && baseNameLower(argv[i]!) === "vitest") {
      sawVitest = true;
      i++;
    }
  } else if (firstBase === "npx" || firstBase === "bunx") {
    if (i < argv.length && baseNameLower(argv[i]!) === "vitest") {
      sawVitest = true;
      i++;
    }
  }
  if (sawVitest && i < argv.length && (argv[i] === "run" || argv[i] === "watch")) {
    i++;
  }

  while (i < argv.length) {
    const tok = argv[i]!;
    if (tok.startsWith("-")) {
      if (tok.includes("=")) {
        i++;
        continue;
      }
      if (VALUE_OPTIONS.has(tok) && i + 1 < argv.length) {
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    result.push(tok);
    i++;
  }
  return result;
}

function positionalCoversFile(token: string, normCwd: string, file: string): boolean {
  const idx = token.indexOf("::");
  let p = idx >= 0 ? token.slice(0, idx) : token;
  p = p.replace(/\\/g, "/");
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return false;
  let full = normCwd === "" ? p : `${normCwd}/${p}`;
  full = posixNormalize(full);
  if (full === ".." || full.startsWith("../")) return false;
  if (full === "") return true;
  return full === file || file.startsWith(full + "/");
}

// ---- PS-3：日志计数解析 ----

/** B3：解析四框架测试日志。 */
export function parseTestRunnerCounts(argv: readonly string[], logText: string): TestRunCounts | null {
  const runner = runnerOf(argv);
  if (runner === null) return null;
  const cleaned = stripAnsi(logText);
  if (cleaned.trim().length === 0) return null;

  switch (runner) {
    case "pytest": return parsePytest(cleaned);
    case "bun": return parseBun(cleaned);
    case "vitest": return parseVitest(cleaned);
    case "node": return parseNode(cleaned);
  }
}

function parsePytest(log: string): TestRunCounts | null {
  if (/collected 0 items|no tests ran/iu.test(log)) {
    return { runner: "pytest", passed: 0, failed: 0, skipped: 0, zeroCollected: true };
  }
  const lines = log.split("\n");
  const summaryRe = /^(?:=+\s*)?((?:\d+\s+(?:passed|failed|skipped|error|errors|xfailed|xpassed|deselected|warning|warnings|rerun)[\s,]*)+)(?:in\s+\d+(?:\.\d+)?s(?:\s*\(\d+:\d{2}:\d{2}\))?)?(?:\s*=+)?$/u;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (line.length === 0) continue;
    const stripped = line.replace(/^[=\s]+/, "").replace(/[=\s]+$/, "");
    if (stripped.length === 0) continue;
    const m = stripped.match(summaryRe);
    if (!m) continue;
    const summaryPart = m[1]!;
    const passed = extractCount(summaryPart, "passed");
    const failed = extractCount(summaryPart, "failed");
    const skipped = extractCount(summaryPart, "skipped");
    if (passed === null && failed === null && skipped === null) continue;
    return {
      runner: "pytest",
      passed: passed ?? 0,
      failed: failed ?? 0,
      skipped: skipped ?? 0,
      zeroCollected: false,
    };
  }
  return null;
}

function extractCount(text: string, keyword: string): number | null {
  const re = new RegExp(`(\\d+)\\s+${keyword}\\b`, "u");
  const m = text.match(re);
  return m ? parseInt(m[1]!, 10) : null;
}

function parseBun(log: string): TestRunCounts | null {
  const lines = log.split("\n");
  for (const line of lines) {
    if (/^\s*0 test files\b/iu.test(line)) {
      return { runner: "bun", passed: 0, failed: 0, skipped: 0, zeroCollected: true };
    }
    if (/Ran 0 tests|matched 0 tests/iu.test(line)) {
      return { runner: "bun", passed: 0, failed: 0, skipped: 0, zeroCollected: true };
    }
  }
  let pass: number | null = null;
  let fail: number | null = null;
  let skip: number | null = null;
  let todo: number | null = null;
  for (const line of lines) {
    let m = line.match(/^\s*(\d+)\s+pass\b/u);
    if (m) pass = parseInt(m[1]!, 10);
    m = line.match(/^\s*(\d+)\s+fail\b/u);
    if (m) fail = parseInt(m[1]!, 10);
    m = line.match(/^\s*(\d+)\s+skip\b/u);
    if (m) skip = parseInt(m[1]!, 10);
    m = line.match(/^\s*(\d+)\s+todo\b/u);
    if (m) todo = parseInt(m[1]!, 10);
  }
  if (pass === null && fail === null && skip === null && todo === null) return null;
  return {
    runner: "bun",
    passed: pass ?? 0,
    failed: fail ?? 0,
    skipped: (skip ?? 0) + (todo ?? 0),
    zeroCollected: false,
  };
}

function parseVitest(log: string): TestRunCounts | null {
  if (/No test files found/iu.test(log)) {
    return { runner: "vitest", passed: 0, failed: 0, skipped: 0, zeroCollected: true };
  }
  const lines = log.split("\n");
  let lastTestsLine: string | null = null;
  for (const line of lines) {
    if (/^\s*Tests\s+.+$/u.test(line)) {
      lastTestsLine = line;
    }
  }
  if (lastTestsLine === null) return null;
  const passed = extractCount(lastTestsLine, "passed");
  const failed = extractCount(lastTestsLine, "failed");
  const skipped = extractCount(lastTestsLine, "skipped");
  if (passed === null && failed === null && skipped === null) return null;
  return {
    runner: "vitest",
    passed: passed ?? 0,
    failed: failed ?? 0,
    skipped: skipped ?? 0,
    zeroCollected: false,
  };
}

function parseNode(log: string): TestRunCounts | null {
  const lines = log.split("\n");
  for (const line of lines) {
    if (/^\s*(?:ℹ|#)\s*tests\s+0\b/u.test(line)) {
      return { runner: "node", passed: 0, failed: 0, skipped: 0, zeroCollected: true };
    }
  }
  let pass: number | null = null;
  let fail: number | null = null;
  let skipped: number | null = null;
  for (const line of lines) {
    const m = line.match(/^\s*(?:ℹ|#)\s*(pass|fail|skipped)\s+(\d+)\b/u);
    if (!m) continue;
    const key = m[1]!;
    const val = parseInt(m[2]!, 10);
    if (key === "pass") pass = val;
    else if (key === "fail") fail = val;
    else if (key === "skipped") skipped = val;
  }
  if (pass === null && fail === null) return null;
  return {
    runner: "node",
    passed: pass ?? 0,
    failed: fail ?? 0,
    skipped: skipped ?? 0,
    zeroCollected: false,
  };
}

// ---- PS-4：基线计数采集 ----

function resolveDualLogText(checksJsonPath: string, logRel: PyValue | undefined, id: string): string | null {
  const checksDir = dirname(checksJsonPath);
  const checksParent = dirname(checksDir);
  const roundParts = checksDir.split(/[\\/]/);
  const roundName = roundParts[roundParts.length - 1] ?? "";
  const logRelStr = typeof logRel === "string" && logRel.length > 0 ? logRel : `${id}.log`;
  const normRel = logRelStr.replace(/\\/g, "/");
  const slashIdx = normRel.indexOf("/");
  const candidates: string[] = [];
  if (slashIdx > 0) {
    const firstSeg = normRel.slice(0, slashIdx);
    if (firstSeg === roundName) {
      candidates.push(join(checksParent, logRelStr));
    }
    candidates.push(join(checksDir, logRelStr));
    const tailBase = normRel.slice(normRel.lastIndexOf("/") + 1);
    if (tailBase.length > 0) {
      candidates.push(join(checksDir, tailBase));
    }
  } else {
    candidates.push(join(checksParent, logRelStr));
    candidates.push(join(checksDir, logRelStr));
  }
  for (const candidate of candidates) {
    const text = readTextSafe(candidate);
    if (text !== null) return text;
  }
  return null;
}

/** B4：采集基线通过/跳过计数。 */
export function collectBaselinePassCounts(contractJson: PyValue, baselineChecksJsonPath: string): PyDict {
  const result: PyDict = new Map();
  if (!isMap(contractJson)) return result;
  const checksArr = contractJson.get("checks");
  if (!Array.isArray(checksArr)) return result;

  const baseJson = readJsonSafe(baselineChecksJsonPath);
  if (!isMap(baseJson)) return result;
  const resultsArr = baseJson.get("results");
  if (!Array.isArray(resultsArr)) return result;

  for (const check of checksArr) {
    if (!isMap(check)) continue;
    const id = check.get("id");
    if (typeof id !== "string" || id.length === 0) continue;
    if (check.get("expect_on_base") !== "pass") continue;

    const resultItem = resultsArr.find((r): boolean => isMap(r) && r.get("id") === id);
    if (!isMap(resultItem)) continue;

    const status = resultItem.get("status");
    const passed = resultItem.get("passed");
    if (status !== "passed" && passed !== true) continue;

    const logText = resolveDualLogText(baselineChecksJsonPath, resultItem.get("log"), id);
    if (logText === null || logText.trim().length === 0) continue;

    const argvResult = resultItem.get("argv");
    const argvCheck = check.get("argv");
    const argv = (Array.isArray(argvResult) && argvResult.every((x) => typeof x === "string"))
      ? argvResult as string[]
      : (Array.isArray(argvCheck) && argvCheck.every((x) => typeof x === "string"))
        ? argvCheck as string[]
        : null;
    if (argv === null) continue;

    const counts = parseTestRunnerCounts(argv, logText);
    if (counts === null) continue;

    result.set(id, new Map<string, PyValue>([
      ["passed", BigInt(counts.passed)],
      ["skipped", BigInt(counts.skipped)],
    ]));
  }
  return result;
}

// ---- PS-5：动态核验 ----

/** B5：fresh 检查的测试计数核验。 */
export function verifyFreshCheckTestCounts(runDir: string, contractJson: PyValue, baselineCounts: PyValue): string[] {
  const problems: string[] = [];
  if (!isMap(contractJson)) return problems;

  const checksRoot = join(runDir, "checks");
  const latestDir = findLatestNumberedDir(checksRoot);
  if (latestDir === null) return problems;

  const checksJsonPath = join(latestDir, "checks.json");
  const checksJson = readJsonSafe(checksJsonPath);
  if (!isMap(checksJson)) return problems;
  const resultsArr = checksJson.get("results");
  if (!Array.isArray(resultsArr)) return problems;

  const checksArr = contractJson.get("checks");
  if (!Array.isArray(checksArr)) return problems;

  for (const check of checksArr) {
    if (!isMap(check)) continue;
    const id = check.get("id");
    if (typeof id !== "string" || id.length === 0) continue;
    if (check.get("required") === false) continue;

    const resultItem = resultsArr.find((r): boolean => isMap(r) && r.get("id") === id);
    if (!isMap(resultItem)) continue;

    const argvResult = resultItem.get("argv") ?? null;
    const argvCheck = check.get("argv") ?? null;
    const argv: string[] | null = (Array.isArray(argvResult) && argvResult.every((x) => typeof x === "string"))
      ? argvResult as string[]
      : (Array.isArray(argvCheck) && argvCheck.every((x) => typeof x === "string"))
        ? argvCheck as string[]
        : null;
    if (argv === null) continue;

    const logText = resolveDualLogText(checksJsonPath, resultItem.get("log"), id);
    if (logText === null || logText.trim().length === 0) continue;

    const counts = parseTestRunnerCounts(argv, logText);
    if (counts === null) continue;

    // 规则 A：防空跑硬锁
    if (counts.zeroCollected || counts.passed <= 0) {
      problems.push(`检查 ${id} 虽然退出码为 0，但实际通过用例数为 0（空跑假绿）：请核对测试过滤参数或测试文件路径`);
    }

    // 规则 B：基线计数单调性
    if (isMap(baselineCounts) && baselineCounts.has(id) && check.get("expect_on_base") === "pass") {
      const base = baselineCounts.get(id);
      if (isMap(base)) {
        const basePassed = toBigIntSafe(base.get("passed"));
        const baseSkipped = toBigIntSafe(base.get("skipped"));
        if (basePassed !== null && baseSkipped !== null) {
          const curPassed = BigInt(counts.passed);
          const curSkipped = BigInt(counts.skipped);
          if (curPassed < basePassed || curSkipped > baseSkipped) {
            problems.push(`回归检查 ${id} 用例计数退化：基线 passed=${basePassed}, skipped=${baseSkipped}，当前候选 passed=${counts.passed}, skipped=${counts.skipped}（严禁静默删减既有测试或新增 skip）`);
          }
        }
      }
    }
  }
  return problems;
}

function toBigIntSafe(v: PyValue | undefined): bigint | null {
  if (v === undefined || v === null) return null;
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isInteger(v)) return BigInt(v);
  if (typeof v === "string" && /^-?\d+$/.test(v)) return BigInt(v);
  return null;
}

function findLatestNumberedDir(parent: string): string | null {
  if (!existsSync(parent)) return null;
  let entries: string[];
  try {
    entries = readdirSync(parent);
  } catch {
    return null;
  }
  let best: string | null = null;
  let bestVal = BigInt(-1);
  for (const entry of entries) {
    if (!/^[0-9]{2,}$/.test(entry)) continue;
    const fullPath = join(parent, entry);
    try {
      if (!statSync(fullPath).isDirectory()) continue;
    } catch {
      continue;
    }
    const val = BigInt(entry);
    if (val > bestVal) {
      bestVal = val;
      best = fullPath;
    }
  }
  return best;
}
