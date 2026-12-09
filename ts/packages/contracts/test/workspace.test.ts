// 工作区的包名解析：包之间按包名 import（@themis/base/publish），Bun 运行时解析到 ts/packages/ 下的真实源文件，不经 node_modules。
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { bunExecutable } from "@themis/base/native";

const BUN = bunExecutable();

const CONTRACTS = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLISH = resolve(CONTRACTS, "..", "base", "src", "publish.ts");
const PRINT = "process.stdout.write(import.meta.resolve('@themis/base/publish'))";

describe("工作区的包名解析", () => {
  it("Bun：@themis/base/publish 解析到 ts/packages/base/src/publish.ts，不经 node_modules", () => {
    const done = spawnSync(BUN, ["-e", PRINT], { cwd: CONTRACTS, encoding: "utf8" });
    expect(done.error).toBeUndefined();
    expect(done.status).toBe(0);
    const path = fileURLToPath(done.stdout.trim());
    expect(path.toLowerCase()).toBe(PUBLISH.toLowerCase()); // Windows 的盘符大小写可能不同
    expect(path).not.toMatch(/node_modules/);
  });
});
