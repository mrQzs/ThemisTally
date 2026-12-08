// native 的白盒测试（Bun 进程内经 bun:ffi 拿 Windows/POSIX 文件锁）。
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { FileLockLost, FileLockTimeout, acquireFileLock, bunExecutable, withFileLock } from "../src/native.ts";

describe("native 文件锁（Bun FFI）", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "themis-native-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("持锁进程在持锁期间死了：操作系统自动放锁，另一进程立刻拿到锁", async () => {
    const lockPath = join(dir, ".events.lock");
    const script = [
      'import { acquireFileLock } from "@themis/base/native";',
      "const lock = await acquireFileLock(process.argv[1]!, 5);",
      'process.stdout.write("LOCKED\\n");',
      "setInterval(() => {}, 1000);",
    ].join(" ");
    const child = spawn(bunExecutable(), ["-e", script, lockPath], {
      cwd: join(import.meta.dirname, "..", "..", ".."),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    try {
      const until = Date.now() + 10_000;
      while (!stdout.includes("LOCKED")) {
        if (child.exitCode !== null) throw new Error(`持锁子进程提前退出（${child.exitCode}）：${stderr}`);
        if (Date.now() > until) throw new Error(`持锁子进程没有就绪：${stdout} | ${stderr}`);
        await new Promise((done) => setTimeout(done, 20));
      }
      await expect(acquireFileLock(lockPath, 0.1)).rejects.toThrow(FileLockTimeout);
      const exited = new Promise<number | null>((done) => child.once("exit", done));
      child.kill();
      await exited;
      const acquired = await acquireFileLock(lockPath, 2);
      acquired.assertHeld();
      await acquired.release();
    } finally {
      if (child.exitCode === null) child.kill();
    }
  }, 15_000);

  it("release 之后 assertHeld 报 FileLockLost，不再持有且可再次拿锁", async () => {
    const lockPath = join(dir, ".events.lock");
    const lock = await acquireFileLock(lockPath, 5);
    lock.assertHeld();
    await lock.release();
    expect(() => lock.assertHeld()).toThrow(FileLockLost);
    await lock.release(); // 幂等释放
    const again = await acquireFileLock(lockPath, 2);
    await again.release();
  });

  it("withFileLock 做完就放；放掉之后 assertHeld 报 FileLockLost", async () => {
    let kept: { assertHeld(): void } | undefined;
    const value = await withFileLock(join(dir, ".state.lock"), (lock) => {
      kept = lock;
      return 42;
    }, 5);
    expect(value).toBe(42);
    expect(() => kept?.assertHeld()).toThrow(FileLockLost);
    // 放掉了：再拿一次立刻成功
    const again = await acquireFileLock(join(dir, ".state.lock"), 1);
    await again.release();
  });
});
