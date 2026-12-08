import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    "out-dir": { type: "string" },
    quiet: { type: "boolean" },
    "skip-prep": { type: "boolean" },
  },
});

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const outDir = resolve(repoRoot, values["out-dir"] ?? "dist");
const bunfigRel = "ts/bunfig.toml";

function findBun() {
  if (typeof process.versions.bun === "string") return process.execPath;
  const dirs = String(process.env["PATH"] ?? "").split(delimiter).filter((d) => d && isAbsolute(d));
  const isFile = (p) => {
    try {
      return statSync(p).isFile();
    } catch {
      return false;
    }
  };
  if (process.platform !== "win32") {
    return dirs.map((d) => join(d, "bun")).find(isFile) ?? "bun";
  }
  const exe = dirs.map((d) => join(d, "bun.exe")).find(isFile);
  if (exe) return exe;
  const shim = dirs.find((d) => isFile(join(d, "bun.cmd")));
  if (shim) {
    const candidate = join(shim, "node_modules", "bun", "bin", "bun.exe");
    if (isFile(candidate)) return candidate;
  }
  throw new Error("bun.exe not found on PATH");
}

const bunExe = findBun();

function runStep(label, args) {
  const res = spawnSync(bunExe, args, { cwd: repoRoot, encoding: "utf8", windowsHide: true });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    process.stderr.write(`${res.stdout ?? ""}${res.stderr ?? ""}`);
    throw new Error(`${label} failed with exit ${String(res.status)}`);
  }
  return res.stdout ?? "";
}

if (!values["skip-prep"]) {
  runStep("embed-assets", ["--no-env-file", `--config=${bunfigRel}`, "ts/tools/embed-assets.mjs"]);
  runStep("build-identity", ["--no-env-file", `--config=${bunfigRel}`, "ts/tools/build-identity.mjs"]);
}

mkdirSync(outDir, { recursive: true });

const ext = process.platform === "win32" ? ".exe" : "";
const targets = [
  {
    name: "themis",
    entry: "ts/packages/cli/src/main.ts",
    outfile: join(outDir, `themis${ext}`),
    define: "THEMIS_COMPILED=true",
  },
  {
    name: "quizs",
    entry: "ts/packages/quizs-cli/src/main.ts",
    outfile: join(outDir, `quizs${ext}`),
    define: "QUIZS_COMPILED=true",
  },
];

const sha256File = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const compiled = [];

for (const target of targets) {
  const argv = [
    "--no-env-file",
    `--config=${bunfigRel}`,
    "build",
    "--compile",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "--no-compile-autoload-tsconfig",
    "--no-compile-autoload-package-json",
    "--define",
    target.define,
    target.entry,
    "--outfile",
    target.outfile,
  ];
  runStep(`compile-${target.name}`, argv);
  if (!existsSync(target.outfile)) {
    throw new Error(`Missing compiled executable: ${target.outfile}`);
  }
  compiled.push({
    name: target.name,
    entry: target.entry,
    outfile: target.outfile,
    sha256: sha256File(target.outfile),
    bytes: statSync(target.outfile).size,
    argv,
  });
}

const meta = {
  status: "PASS",
  bun: bunExe,
  bun_version: spawnSync(bunExe, ["--version"], { encoding: "utf8", windowsHide: true }).stdout.trim(),
  outDir,
  targets: compiled,
};
writeFileSync(join(outDir, "build-meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");

if (!values.quiet) {
  console.log(JSON.stringify(meta, null, 2));
}
