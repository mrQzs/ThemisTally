// 运行之前的预检与上下文取证（迁移第 ④b7c1 片）：pi_preflight、context_evidence、pi_agent_dir。run 在领取之前调用：
// 预检核对参数、思考级别、工具名、版本、模型与凭据，把四份输出与 preflight.json 写进 attempt 的 preflight/；取证照 Pi 的
// 规则找执行器会读的上下文文件，结果由 run 写成 context-files.json。
//   - 四份输出照 Path.write_text 写：文本模式，Windows 上换行写成 CRLF（write_json、write_text 都不转换）。
import { statSync } from "node:fs";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { expanduser, isWithin, purePathParent, purePathStr, pyResolve } from "@themis/base/pypath";
import { cmpCodePoints } from "@themis/base/pyre";
import { sha256File } from "./evidence.ts";
import { readJsonOr } from "./repo.ts";

const CONTEXT_FILE_NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];

/** pi_agent_dir: THEMIS_AGENT_DIR, PI_CODING_AGENT_DIR, or ~/.pi/agent (for legacy context_evidence compatibility). */
export function piAgentDir(): string {
  const configured = process.env["THEMIS_AGENT_DIR"] || process.env["PI_CODING_AGENT_DIR"];
  return configured ? purePathStr(expanduser(configured)) : purePathStr(expanduser("~"), ".pi", "agent");
}

/** Each directory selects at most the first existing context file. */
export function contextFileIn(directory: string): string | null {
  for (const name of CONTEXT_FILE_NAMES) {
    const candidate = purePathStr(directory, name);
    if (isFile(candidate)) return candidate;
  }
  return null;
}

/** Collect project context files (AGENTS.md / CLAUDE.md) visible from workDir. */
export function contextEvidence(workDir: string, contextMode: string): PyDict {
  const agentDir = piAgentDir();
  const files: PyDict[] = [];
  const warnings: string[] = [];
  if (contextMode === "project") {
    const chain: [string, string][] = [];
    let current = pyResolve(workDir);
    for (;;) {
      const found = contextFileIn(current);
      if (found !== null) chain.push([current, found]);
      const parent = purePathParent(current);
      if (parent === current) break;
      current = parent;
    }
    for (const [directory, found] of chain.reverse()) {
      const inside = isWithin(directory, workDir);
      files.push(new Map([["scope", inside ? "worktree" : "ancestor"], ["path", found]]));
      if (!inside) warnings.push(`工作副本之外的上下文文件也会被执行器读取：${found}`);
    }
  }
  for (const item of files) {
    const file = item.get("path") as string;
    item.set("sha256", sha256File(file));
    item.set("bytes", BigInt(statSync(file).size));
  }
  let settingsKeys: string[] = [];
  const settingsPath = purePathStr(agentDir, "settings.json");
  if (isFile(settingsPath)) {
    const data = readJsonOr(settingsPath, new Map());
    settingsKeys = data instanceof Map ? ([...data.keys()] as string[]).sort(cmpCodePoints) : [];
  }
  return new Map<string, PyValue>([
    ["context_mode", contextMode],
    ["agent_dir", agentDir],
    ["context_files", files],
    ["global_system_files", []],
    ["global_settings_keys", settingsKeys],
    ["project_resources_ignored_by_no_approve", []],
    ["warnings", warnings],
  ]);
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
