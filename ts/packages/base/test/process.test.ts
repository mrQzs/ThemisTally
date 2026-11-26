// pidAlive 在 Windows 上不起子进程、不开线程（内核第 226 轮，候选 #99）：process.kill(pid, 0)，Node 与 Bun 都经 libuv 的
// uv_kill。ESRCH（没有这个进程，或已退出）为 false，EPERM（进程在、只是不让问）为 true，别的错误为 null。原来起 tasklist：
// 11-25 控制台没了起不来，一直答 null，接手不了主人已死的车道锁。Python 那一份在 tests/test_pid_alive.py；locks 契约的 PA2
// 让三边（Python、Node、Bun）在同样的进程号上各答一遍。
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { pidAlive } from "../src/process.ts";

const onWindows = process.platform === "win32";
/** 不是 4 的倍数，不会是哪个进程的编号。 */
const NEVER_VALID = 999_999_991;
/** node:child_process 的闸：关上时谁起子进程都当场报错（pidAlive 不该起）。 */
const gate = vi.hoisted(() => ({ open: true }));

vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const guard = (name: string, fn: (...args: unknown[]) => unknown) => (...args: unknown[]): unknown => {
    if (!gate.open) throw new Error(`pidAlive 起了子进程（${name}）`);
    return fn(...args);
  };
  const names = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const;
  return { ...real, ...Object.fromEntries(names.map((name) => [name, guard(name, real[name] as unknown as (...args: unknown[]) => unknown)])) };
});

/** process.kill(pid, 0) 报的错误码；没报错为 null。 */
function killCode(pid: number): string | null {
  try {
    process.kill(pid, 0);
    return null;
  } catch (error) {
    return String((error as NodeJS.ErrnoException).code);
  }
}

describe.skipIf(!onWindows)("pidAlive 在 Windows 上（第 226 轮）", () => {
  it("活着的为 true；已退出的、永远无效的编号为 false", () => {
    expect(pidAlive(process.pid)).toBe(true);
    const done = spawnSync(process.execPath, ["-e", ""]);
    expect(done.status).toBe(0);
    expect(killCode(done.pid)).toBe("ESRCH");
    expect(pidAlive(done.pid)).toBe(false);
    expect(pidAlive(NEVER_VALID)).toBe(false);
  });

  it("拒绝访问为 true：System（pid 4）不让 process.kill 拿它要的那几样权限，报 EPERM", () => {
    expect(killCode(4)).toBe("EPERM");
    expect(pidAlive(4)).toBe(true);
  });

  it("别的错误为 null：编号超出 32 位整数时 process.kill 报 ERR_INVALID_ARG_TYPE（Python 那边同样答 None）", () => {
    expect(killCode(2 ** 31)).toBe("ERR_INVALID_ARG_TYPE");
    expect(pidAlive(2 ** 31)).toBe(null);
    expect(pidAlive(2 ** 32 + process.pid)).toBe(null);
    expect(pidAlive(-8)).toBe(false); // 32 位以内的负数照样去问（同 Python：没有这个进程）
  });

  it("不起子进程：node:child_process 关上闸照样答", () => {
    gate.open = false;
    try {
      expect(pidAlive(process.pid)).toBe(true);
      expect(pidAlive(NEVER_VALID)).toBe(false);
      expect(pidAlive(4)).toBe(true);
    } finally {
      gate.open = true;
    }
  });
});

it("编号为 0、null、undefined 时不知道（null）", () => {
  expect(pidAlive(0)).toBe(null);
  expect(pidAlive(null)).toBe(null);
  expect(pidAlive(undefined)).toBe(null);
});
