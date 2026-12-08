// Bun 原生定位与监督（themistally-15 复核 ④a 的第 2、5 条）：Bun 从哪里找、起不来/路径阻塞时报错不崩、
// 取消经 signal 传到被监督的子进程。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { acquireFileLock, bunExecutable, findBunOnPath } from "../src/native.ts";
import { runSupervised } from "../src/supervise.ts";

const onWindows = process.platform === "win32";
const STAMP = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "node_modules", ".themis-installed");
const ABORT_FIXTURE = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "abort-through-helper.ts");

describe("Bun 查找与进程监督", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "themis-helper-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.skipIf(!onWindows)("PATH 上找 Bun 照 find_bun：任何一处的 bun.exe 优先，其次第一个 npm 垫片旁边那个；相对路径与空项跳过，找不到为 null", () => {
    const touch = (path: string): string => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "");
      return path;
    };
    const direct = touch(join(dir, "direct", "bun.exe"));
    touch(join(dir, "npm", "bun.cmd"));
    const shimmed = touch(join(dir, "npm", "node_modules", "bun", "bin", "bun.exe"));
    touch(join(dir, "bare", "bun.cmd")); // 垫片旁边没有 bun.exe
    const rel = join(".", "relative-bun");
    const npm = join(dir, "npm");
    expect(findBunOnPath({ PATH: [npm, join(dir, "direct")].join(";") })).toBe(direct); // 垫片在前也是 bun.exe 优先
    expect(findBunOnPath({ Path: ["", join(dir, "bare"), npm].join(";") })).toBeNull(); // 第一个垫片旁边没有就是没有
    expect(findBunOnPath({ Path: ["", npm, join(dir, "bare")].join(";") })).toBe(shimmed);
    expect(findBunOnPath({ PATH: [rel, npm].join(";") })).toBe(shimmed); // 相对路径里的 bun.exe 不算
    expect(findBunOnPath({ PATH: join(dir, "bare") })).toBeNull();
    expect(findBunOnPath({})).toBeNull();
  });

  it("起 Bun 用的可执行文件：THEMIS_BUN 优先，其次装好戳记里的 bun_path", () => {
    expect(bunExecutable({ THEMIS_BUN: "X:\\bun\\bun.exe" })).toBe("X:\\bun\\bun.exe");
    const stamp = JSON.parse(readFileSync(STAMP, "utf8")) as { bun_path: string };
    expect(bunExecutable({ PATH: "" })).toBe(stamp.bun_path);
  });

  it.skipIf(!onWindows)("可执行文件不存在或锁路径不可达：进程监督与文件锁都报清楚的错，调用方不崩", async () => {
    const missing = await runSupervised([join(dir, "no-such-bun.exe"), "-e", ""], {
      cwd: dir, env: [], timeout: 30, grace: 1,
      stdout: { path: join(dir, "out"), how: "create-new" }, stderr: { path: join(dir, "err"), how: "create-new" },
    });
    expect(missing.pid).toBeNull();
    expect(missing.spawn_error).toMatch(/FileNotFoundError: \[WinError 2\]/u);
    const blockingFile = join(dir, "not-a-dir");
    writeFileSync(blockingFile, "x");
    await expect(acquireFileLock(join(blockingFile, ".lock"), 0.1)).rejects.toThrow(/打不开锁文件|ENOTDIR|EEXIST/u);
  });

  it.skipIf(!onWindows)("开始之前就取消：不起子进程，标记文件不存在，pid 与退出码为 null，输出文件照样建好", async () => {
    // 不发 CTRL_BREAK（没有子进程），不用放进单独的控制台；即使实现有毛病起了子进程，它也只写个文件就退出
    const marker = join(dir, "marker");
    const env = Object.entries(process.env).filter((pair): pair is [string, string] => typeof pair[1] === "string");
    const result = await runSupervised([bunExecutable(), "-e", `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`], {
      cwd: dir, env, timeout: 20, grace: 2, signal: AbortSignal.abort(), handleSignals: false,
      stdout: { path: join(dir, "out"), how: "create-new" }, stderr: { path: join(dir, "err"), how: "create-new" },
    });
    expect(result).toMatchObject({
      interrupted: true, timed_out: false, pid: null, exit_code: null, kill_method: "job-object", ctrl_break: null,
    });
    await new Promise((done) => setTimeout(done, 1000)); // 万一起了子进程，给它写标记的时间
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(dir, "out"))).toBe(true);
  });

  it.skipIf(!onWindows)("signal 取消：照中断处理，子进程被结束；handleSignals 为 false 时不装监听器", () => {
    const runtime = bunExecutable();
    const done = spawnSync(runtime, [ABORT_FIXTURE, dir, runtime], {
      encoding: "utf8", timeout: 120_000, windowsHide: true,
    });
    expect(done.status, done.stderr).toBe(0);
    const outcome = JSON.parse(done.stdout) as { result: Record<string, unknown>; before: number; during: number; elapsed: number };
    expect(outcome.result).toMatchObject({ interrupted: true, timed_out: false, kill_method: "job-object" });
    expect(outcome.elapsed).toBeLessThan(15_000);
    expect(outcome.during).toBe(outcome.before);
  }, 150_000);
});
