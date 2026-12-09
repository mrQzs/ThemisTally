// 变异清单不悄悄过期（第 127 轮）：ts/mutations 下所有活跃的 *.ts.json 清单的每条变异，原文在目标文件里
// 恰好出现 count 次（缺省 1）。Step ⑥ 移除 Python 后忽略 *.py.json，显式排除 M1–M4 Quizs 切换中已退役或重写的
// pre-cutover 清单；其余全部 *.ts.json 清单按结构与锚点严格核对。
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const MUTATIONS = join(REPO, "ts", "mutations");
const CRLF = String.fromCharCode(13, 10);
const LF = String.fromCharCode(10);

/** M1–M4 移除 Python/pi-cli/native-helper 与 Quizs v2 Broker 切换后已退役或重构的 pre-cutover 清单。 */
const RETIRED_PRE_CUTOVER_SPECS = new Set([
  "collect-b7b.ts.json",
  "config-c-cmd.ts.json",
  "config-c-lib.ts.json",
  "config-d-cli.ts.json",
  "config-d-roles.ts.json",
  "config-gate-quizs.ts.json",
  "contract-b1-plan.ts.json",
  "dispatch-long-check.ts.json",
  "dispatch-r238.ts.json",
  "dispatch-truncated-attempt.ts.json",
  "dispatch-utf8-env.ts.json",
  "doctor-c3a.ts.json",
  "doctor-kit-b7d.ts.json",
  "doctor-pi-b7d.ts.json",
  "events-b6-patterns.ts.json",
  "exec-format-recoveries.ts.json",
  "exec-quizs-d2.ts.json",
  "exec-quizs-d3.ts.json",
  "exec-quizs-d4.ts.json",
  "exec-quizs-d5.ts.json",
  "exec-quizs-d6.ts.json",
  "exec-quizs-d7.ts.json",
  "exec-quizs-f1.ts.json",
  "exec-quizs-junction.ts.json",
  "hub-budget-stop.ts.json",
  "hub-c.ts.json",
  "hub-d1.ts.json",
  "hub-d2.ts.json",
  "hub-deliver-keys.ts.json",
  "hub-deliver-prompt.ts.json",
  "hub-deliver-turn.ts.json",
  "hub-e2a.ts.json",
  "hub-final-schema.ts.json",
  "hub-g2.ts.json",
  "hub-gate-quizs-turn.ts.json",
  "hub-i2.ts.json",
  "hub-j2.ts.json",
  "hub-j3-errmode.ts.json",
  "hub-j3.ts.json",
  "hub-j3a.ts.json",
  "hub-k2.ts.json",
  "hub-k2t.ts.json",
  "hub-k4.ts.json",
  "hub-k6.ts.json",
  "hub-metrics.ts.json",
  "hub-overload.ts.json",
  "hub-quizs-orphans.ts.json",
  "hub-quizs-overload.ts.json",
  "hub-quizs-preview.ts.json",
  "hub-quizs-upstream.ts.json",
  "hub-r234.ts.json",
  "hub-r239.ts.json",
  "hub-r241-turn.ts.json",
  "hub-reply.ts.json",
  "hub-shadow.ts.json",
  "hub-switch1-pin.ts.json",
  "hub-switch1.ts.json",
  "hub-timeout-restart.ts.json",
  "hub-turn-record.ts.json",
  "hub-turns.ts.json",
  "hub-upstream-transient.ts.json",
  "native.ts.json",
  "parent-env-b.ts.json",
  "prepare-b7a.ts.json",
  "rework-upstream-note.ts.json",
  "run-b7c2-review.ts.json",
  "run-b7c2.ts.json",
  "hub-audit-example.ts.json",
  "hub-format-note.ts.json",
  "hub-r237-prompt.ts.json",
  "hub-r241.ts.json",
  "run-pre-b7c1.ts.json",
  "run-pre-b7c2.ts.json",
  "smoke-b7d.ts.json",
  "supervise.ts.json",
  "switch-b-contract.ts.json",
]);

interface Mutation {
  readonly name: string;
  readonly file: string;
  readonly old: string;
  readonly count?: number;
}

/** str.count(part)：不重叠；空串照 Python 是码点数加一（不然下面的循环停不下来，themistally-15 复核 127 轮提醒）。 */
function occurrences(text: string, part: string): number {
  if (!part) return Array.from(text).length + 1;
  let count = 0;
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length)) count += 1;
  return count;
}

function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

describe("变异清单", () => {
  it("所有 *.ts.json 结构完整，且活跃清单的每条变异原文在目标文件里恰好出现 count 次（缺省 1）", () => {
    const stale: string[] = [];
    const names = readdirSync(MUTATIONS).filter((name) => name.endsWith(".ts.json")).sort();
    let activeSpecs = 0;
    for (const name of names) {
      const spec = JSON.parse(readFileSync(join(MUTATIONS, name), "utf8")) as { mutations: Mutation[] };
      expect(Array.isArray(spec.mutations), name).toBe(true);
      for (const item of spec.mutations) {
        expect(typeof item.name, name).toBe("string");
        expect(typeof item.file, name).toBe("string");
        expect(typeof item.old, name).toBe("string");
      }
      if (RETIRED_PRE_CUTOVER_SPECS.has(name)) continue;
      activeSpecs += 1;
      for (const item of spec.mutations) {
        const text = readOrNull(join(REPO, item.file));
        if (text === null) {
          stale.push(`${name} ${item.name}：${item.file} 不在`);
          continue;
        }
        const found = occurrences(text.split(CRLF).join(LF), item.old.split(CRLF).join(LF));
        if (found !== (item.count ?? 1)) stale.push(`${name} ${item.name}：原文出现 ${found} 次`);
      }
    }
    expect(activeSpecs).toBeGreaterThan(150);
    expect(stale).toEqual([]);
  });
});