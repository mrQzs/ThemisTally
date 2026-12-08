import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    "out-dir": { type: "string" },
    quiet: { type: "boolean" },
  },
});

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Native Windows helper compilation requires Windows x64");
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = resolve(repoRoot, values["out-dir"] ?? "dist/native");
const buildRoot = join(outDir, ".build");
const baseNativeInc = join(repoRoot, "ts", "packages", "base", "native", "windows");
const nativeWinDir = join(repoRoot, "native", "windows");

function sortedVersions(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d+(\.\d+)+$/.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

function findMsvcInstallation() {
  const pf86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const vswhere = join(pf86, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (existsSync(vswhere)) {
    const found = spawnSync(
      vswhere,
      ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"],
      { encoding: "utf8", windowsHide: true },
    );
    const trimmed = (found.stdout ?? "").trim();
    if (found.status === 0 && trimmed) return trimmed;
  }
  const whereProbe = spawnSync("where.exe", ["cl.exe"], { encoding: "utf8", windowsHide: true });
  const clLine = (whereProbe.stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (clLine) {
    return clLine.replace(/[\\/]VC[\\/]Tools[\\/]MSVC[\\/][^\\/]+[\\/]bin[\\/]Hostx64[\\/]x64[\\/]cl\.exe$/i, "");
  }
  for (const candidate of [
    "C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise",
    "C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional",
    "C:\\Program Files\\Microsoft Visual Studio\\2022\\Community",
    "C:\\Program Files\\Microsoft Visual Studio\\2022\\BuildTools",
  ]) {
    if (existsSync(join(candidate, "VC", "Tools", "MSVC"))) return candidate;
  }
  throw new Error("MSVC C++ tools (cl.exe) not found");
}

const installation = findMsvcInstallation();
const msvcBase = join(installation, "VC", "Tools", "MSVC");
const msvcVer = sortedVersions(msvcBase)[0];
if (!msvcVer) throw new Error(`No MSVC toolset versions found under ${msvcBase}`);
const msvc = join(msvcBase, msvcVer);

const sdkRoot = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Windows Kits", "10");
const sdkVer = sortedVersions(join(sdkRoot, "Include"))[0];
if (!sdkVer) throw new Error(`No Windows 10/11 SDK versions found under ${sdkRoot}`);

const clExe = join(msvc, "bin", "Hostx64", "x64", "cl.exe");
if (!existsSync(clExe)) throw new Error(`cl.exe not found at ${clExe}`);

mkdirSync(outDir, { recursive: true });
mkdirSync(buildRoot, { recursive: true });

const targets = [
  {
    name: "worktree-runner",
    source: join(nativeWinDir, "worktree-runner.cpp"),
    libs: ["kernel32.lib", "shell32.lib", "ole32.lib", "advapi32.lib"],
  },
  {
    name: "worktree-fs",
    source: join(nativeWinDir, "worktree-fs.cpp"),
    libs: ["kernel32.lib", "shell32.lib", "ole32.lib", "advapi32.lib", "bcrypt.lib", "ntdll.lib"],
  },
  {
    name: "broker-pipe",
    source: join(nativeWinDir, "broker-pipe.cpp"),
    libs: ["kernel32.lib", "advapi32.lib"],
  },
];

const sha256File = (filePath) => createHash("sha256").update(readFileSync(filePath)).digest("hex");
const results = [];

for (const target of targets) {
  const objDir = join(buildRoot, target.name);
  mkdirSync(objDir, { recursive: true });
  const exePath = join(outDir, `${target.name}.exe`);
  const objPath = join(objDir, `${target.name}.obj`);
  const args = [
    "/nologo",
    "/std:c++20",
    "/EHsc",
    "/W4",
    "/WX",
    "/O2",
    "/MT",
    "/guard:cf",
    "/DUNICODE",
    "/D_UNICODE",
    "/utf-8",
    target.source,
    `/I${baseNativeInc}`,
    `/I${nativeWinDir}`,
    `/I${join(msvc, "include")}`,
    ...["ucrt", "shared", "um"].map((sub) => `/I${join(sdkRoot, "Include", sdkVer, sub)}`),
    `/Fo${objPath}`,
    `/Fe${exePath}`,
    "/link",
    "/Brepro",
    "/DYNAMICBASE",
    "/NXCOMPAT",
    "/GUARD:CF",
    "/SUBSYSTEM:CONSOLE",
    `/LIBPATH:${join(msvc, "lib", "x64")}`,
    ...["ucrt", "um"].map((sub) => `/LIBPATH:${join(sdkRoot, "Lib", sdkVer, sub, "x64")}`),
    ...target.libs,
  ];
  const compile = spawnSync(clExe, args, { cwd: repoRoot, encoding: "utf8", windowsHide: true, timeout: 60000 });
  writeFileSync(
    join(objDir, "compile.log"),
    `${compile.stdout ?? ""}${compile.stderr ?? ""}\nstatus=${String(compile.status)}\n`,
    "utf8",
  );
  if (compile.status !== 0) {
    process.stderr.write(`${compile.stdout ?? ""}${compile.stderr ?? ""}`);
    throw new Error(`Failed compiling ${target.name}.cpp (exit ${String(compile.status)})`);
  }
  results.push({
    name: target.name,
    path: exePath,
    sha256: sha256File(exePath),
    bytes: readFileSync(exePath).length,
  });
}

if (!values.quiet) {
  console.log(JSON.stringify({ status: "PASS", outDir, msvc: msvcVer, sdk: sdkVer, targets: results }, null, 2));
}
