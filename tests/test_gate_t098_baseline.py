"""T098 战前门禁（发版准备一：桌面端版本号 1.0.0 与安装包构建收紧；合同 t098-desktop-release-version.v1，
基线 ce98d1c3——desktop/installer 与 desktop/shell 两包两 lock 的版本都是 0.0.0，build.js / verify.js 写死
`Themis Tally Setup 0.0.0.exe`，ensureElectron 不查缓存直接跑 electron 的 install.js，build.js 一加载就跑主流程）。

只钉本片带来的行为（合同 Behavior contract 与 D01–D05）。旧门禁 t025/t030/t033/t035/t068/t078/t081 照实改的
8 处由 R01 照旧管，这里不重复；合同 forbidden_paths 里的文件（desktop/web 的两份版本文件、desktop/shell/main.js
等）由调度器的范围检查管，这个文件一个字节都不读：

- S01 / D01：desktop/installer 与 desktop/shell 两包两 lock 的 version 都是 1.0.0（lock 看顶层与 packages[""]）。
- S02 / D02、D03：build.js 不再写死版本——SETUP_EXE 由版本拼出且 "Setup" 记号在；shellVersion 读不到版本的
  ERROR 句；主流程包进 require.main === module；ensureElectron(shellDir) 缺省 desktop/shell；脚本自己不联网。
- S03 / D02：verify.js 新增 SHELL 常量，SETUP_EXE 与产物标签不再写死版本，"Setup" 记号在。
- S04：desktop/installer/README.md 不再有 0.0.0，安装包名写 1.0.0，版本来源写明取 desktop/shell/package.json。
- S05：执行端自己的两处测试（config.test.js、desktop/shell/tests/package.test.js）不再钉 0.0.0。
- V：installer 与 shell 的包内测试照常全绿（同 V01、V02 的命令；只用 node 内置模块，不需要 node_modules）。
- P01 / D02、D03：纯函数探针（在探针里 require build.js）——合同钉死的六个导出名；shellVersion 读
  desktop/shell/package.json；electronCacheRoot 三级取值与缺省 env；electronZipName / electronArtifactUrl
  的缺省地址；electronCacheZipPath 的目录名逐字等于站主实测的 5ea8d8a9…。
- P02 / D03：ensureElectron 四种走向，每条起子进程跑 `require(build.js).ensureElectron(<假 shell>)`
  （假 shell 在系统临时目录，electron_config_cache 与 LOCALAPPDATA 都指向临时目录，碰不到真缓存；假 install.js
  只写标记文件、造出 dist/electron.exe，绝不联网）：electron.exe 在 → 不调 install.js；缓存命中 → 才调，且
  argv 只有 install.js、cwd 是它所在目录、环境里镜像 / 强制下载 / 远程校验和变量（含 npm_config_ 前缀、不分
  大小写）全删、electron_config_cache 是预查用的缓存根、其余变量保留；缓存没命中（含 zip 放在别的目录）、
  install.js 不在、electron/package.json 读不到版本、install.js 非 0 或跑完仍没有 electron.exe → 原句 ERROR、
  退出码 1、不调 install.js；只 require build.js 不跑主流程。

基线上这些都不成立，失败落在断言上而不是收集失败：模块级只导入标准库，仓库文件的读取与探针的运行都发生在
用例函数里。探针是自包含的 node --test 文件，Python 把源码写进系统临时目录、用完即删。
主流程没有 require.main === module 护栏时探针不 require build.js（基线上一加载就跑主流程），先在断言上停下。
子进程的 stderr 在 Windows 的管道上是异步写的，紧跟 process.exit 会丢字：探针的子进程入口把
process.stderr.write 换成同步的 fs.writeSync(2, …)，退出码照旧走真的 process.exit。
"""

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
INSTALLER = REPO_ROOT / "desktop" / "installer"
SHELL = REPO_ROOT / "desktop" / "shell"
BUILD_JS = INSTALLER / "scripts" / "build.js"
VERIFY_JS = INSTALLER / "scripts" / "verify.js"

RELEASE_VERSION = "1.0.0"

# 站主实测：ver = 44.9.0 的缺省下载地址在 @electron/get 5.1.0 缓存里的目录名（合同逐字钉死）
CACHE_DIR_V44_9_0 = "5ea8d8a9b31b6adae9bf3c2dbe1ac40908da7b96143379b3ba53f43037430952"

ERROR_RUNTIME_HEAD = "ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci（"
ERROR_VERSION_HEAD = "ERROR: 读不到桌面端版本（"

# 构建脚本自己不许联网（T068 终审的不挡意见①：缺运行时只走本机缓存，缺了就报 ERROR）
NETWORK_PATTERNS = (
    (re.compile(r"\bfetch\s*\("), "fetch("),
    (re.compile(r"\bhttps?\.(request|get)\s*\("), "http(s).request / .get"),
    (re.compile(r"\bnet\.request\b"), "net.request"),
)


# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    path = Path(path)
    assert path.is_file(), f"{path.relative_to(REPO_ROOT).as_posix()} 不存在"
    return _norm(path.read_text(encoding="utf-8"))


def _load_json(path):
    path = Path(path)
    assert path.is_file(), f"{path.relative_to(REPO_ROOT).as_posix()} 不存在"
    return json.loads(_norm(path.read_text(encoding="utf-8")))


def _setup_exe_statement(text):
    """`SETUP_EXE = …;` 那一条赋值语句的文本；没有回空串。"""
    m = re.search(r"\bSETUP_EXE\s*=\s*[^;]+;", text)
    return m.group(0) if m else ""


def _node():
    node = shutil.which("node")
    assert node, "本机没有 node，无法运行门禁探针"
    return node


def _run_node(args, cwd, timeout=300.0):
    return subprocess.run(
        [_node(), *args], cwd=str(cwd), capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=timeout,
    )


def _render(template: str) -> str:
    """把探针模板里的占位换成 JS 字符串字面量的内容（放进双引号里即合法）。"""
    return (
        template
        .replace("@BUILD@", json.dumps(str(BUILD_JS))[1:-1])
        .replace("@RELEASE@", RELEASE_VERSION)
        .replace("@CACHE_DIR@", CACHE_DIR_V44_9_0)
    )


def _expect_probe_pass(name: str, template: str, timeout: float = 300.0) -> None:
    with tempfile.TemporaryDirectory(prefix="t098-gate-") as td:
        probe = Path(td) / f"{name}.test.js"
        probe.write_text(_render(template), encoding="utf-8")
        proc = _run_node(["--test", "--test-reporter=tap", str(probe)], REPO_ROOT, timeout)
    assert proc.returncode == 0, (
        f"探针 {name} 没有全绿（退出码 {proc.returncode}）：\n"
        f"--- stdout 末尾 ---\n{proc.stdout[-6000:]}\n--- stderr 末尾 ---\n{proc.stderr[-2000:]}"
    )


def _build_js_guarded() -> str:
    """可以 require 的 build.js 路径：主流程先包进 require.main === module。没有护栏就在断言上停下，
    不去 require（基线上一加载就跑主流程，fail() 直接退出）。"""
    text = _read(BUILD_JS)
    assert re.search(r"require\.main\s*===\s*module", text), (
        "build.js 的主流程要包进 if (require.main === module) { … }：require build.js 不得跑主流程"
    )
    return str(BUILD_JS)


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_versions():
    """S01 / D01：desktop/installer 与 desktop/shell 两份 package.json 的 version、两份 package-lock.json 的
    顶层 version 与 packages[""].version 都是 1.0.0（版本是一个事实，不是各写一遍的巧合）。"""
    for rel in ("desktop/installer/package.json", "desktop/shell/package.json"):
        pkg = _load_json(REPO_ROOT / rel)
        assert pkg.get("version") == RELEASE_VERSION, (
            f"{rel} 的 version 要是 {RELEASE_VERSION}，实际 {pkg.get('version')!r}"
        )
    for rel in ("desktop/installer/package-lock.json", "desktop/shell/package-lock.json"):
        lock = _load_json(REPO_ROOT / rel)
        root = (lock.get("packages") or {}).get("") or {}
        assert lock.get("version") == RELEASE_VERSION, (
            f"{rel} 的顶层 version 要是 {RELEASE_VERSION}，实际 {lock.get('version')!r}"
        )
        assert root.get("version") == RELEASE_VERSION, (
            f'{rel} 的 packages[""].version 要是 {RELEASE_VERSION}，实际 {root.get("version")!r}'
        )


def test_s02_build_script_static():
    """S02 / D02、D03：scripts/build.js——不再写死 0.0.0；SETUP_EXE 那条赋值由读来的 version 拼出
    （"Themis Tally Setup" 记号在）；shellVersion 读不到版本时报 ERROR: 读不到桌面端版本（…）；主流程包进
    require.main === module；ensureElectron(shellDir) 的 shellDir 缺省 desktop/shell（build.js 的 SHELL）；
    脚本自己不联网。"""
    text = _read(BUILD_JS)
    assert "0.0.0" not in text, "build.js 不再写死版本（0.0.0 一处不留）"
    stmt = _setup_exe_statement(text)
    assert stmt, "build.js 里要有 SETUP_EXE = …; 这条赋值"
    assert "Themis Tally Setup" in stmt, f"SETUP_EXE 仍是 Themis Tally Setup <版本>.exe：{stmt}"
    assert re.search(r"version", stmt, re.IGNORECASE), f"SETUP_EXE 里的版本要由读来的 version 拼出，不写死：{stmt}"
    assert ERROR_VERSION_HEAD in text, "shellVersion 读不到版本要 fail(ERROR: 读不到桌面端版本（<相对路径>）)"
    assert re.search(r"require\.main\s*===\s*module", text), "主流程要包进 if (require.main === module) { … }"
    assert re.search(r"ensureElectron\s*\(\s*\w+\s*=\s*SHELL\s*\)|shellDir\s*=\s*shellDir\s*(\|\||\?\?)\s*SHELL", text), (
        "ensureElectron(shellDir) 的 shellDir 缺省 desktop/shell（build.js 的 SHELL）"
    )
    for pattern, label in NETWORK_PATTERNS:
        assert not pattern.search(text), f"build.js 自己不联网：不许出现 {label}"


def test_s03_verify_script_static():
    """S03 / D02：scripts/verify.js——不再写死 0.0.0（SETUP_EXE 与 checkProducts 里的标签都改成动态）；新增
    SHELL 常量（指向 desktop/shell）并从它的 package.json 读版本；SETUP_EXE 那条赋值由版本拼出
    （"Themis Tally Setup" 记号在）。"""
    text = _read(VERIFY_JS)
    assert "0.0.0" not in text, "verify.js 不再写死版本（0.0.0 一处不留）"
    m = re.search(r"\bconst\s+SHELL\s*=\s*[^;]+;", text)
    assert m, "verify.js 要新增 SHELL 常量"
    assert "shell" in m.group(0), f"SHELL 常量要指向 desktop/shell：{m.group(0)}"
    assert re.search(r"SHELL\s*,\s*[\"']package\.json[\"']", text), "verify.js 要从 desktop/shell/package.json 读版本"
    stmt = _setup_exe_statement(text)
    assert stmt and "Themis Tally Setup" in stmt and re.search(r"version", stmt, re.IGNORECASE), (
        f"SETUP_EXE 要是 Themis Tally Setup <读来的 version>.exe：{stmt!r}"
    )


def test_s04_installer_readme():
    """S04：desktop/installer/README.md 只同步 3 处版本事实——不再有 0.0.0；安装包名写 Themis Tally Setup 1.0.0.exe
    （命令一节与产物位置一节）；末尾「版本先保持 0.0.0」改成版本取 desktop/shell/package.json（当前 1.0.0）。"""
    text = _read(INSTALLER / "README.md")
    assert "0.0.0" not in text, "desktop/installer/README.md 不再有 0.0.0"
    assert text.count(f"Themis Tally Setup {RELEASE_VERSION}.exe") >= 2, (
        f"README.md 的命令与产物位置两处都要写 Themis Tally Setup {RELEASE_VERSION}.exe"
    )
    lines = [ln for ln in text.split("\n") if "版本取" in ln]
    assert lines, "README.md 末尾那句要写明版本取 desktop/shell/package.json"
    assert "desktop/shell/package.json" in lines[0] and RELEASE_VERSION in lines[0], lines[0]


def test_s05_executor_tests_no_longer_pin_old_version():
    """S05：执行端自己的两处测试照实改——desktop/installer/tests/config.test.js 与 desktop/shell/tests/package.test.js
    不再钉 0.0.0（合同验收 grep：这两处命中必须清零）。"""
    for path in (INSTALLER / "tests" / "config.test.js", SHELL / "tests" / "package.test.js"):
        rel = path.relative_to(REPO_ROOT).as_posix()
        assert "0.0.0" not in _read(path), f"{rel} 不再钉 0.0.0（照实改成 {RELEASE_VERSION}）"


# ---------------------------------------------------------------------------
# V 系列：包内测试照常全绿（同 V01、V02 的命令；只用 node 内置模块，不需要 node_modules）
# ---------------------------------------------------------------------------

def test_v_package_tests_green():
    """V01、V02 的同一条命令：installer 的 config.test.js + packaging.test.js（含执行端追加的 ensureElectron 用例）与
    desktop/shell 的 package.test.js 全绿（tap 报告）。基线上本来就绿；钉住包内测试跟着版本一起照实改。"""
    proc = _run_node(["--test", "--test-reporter=tap", "tests/config.test.js", "tests/packaging.test.js"], INSTALLER)
    assert proc.returncode == 0 and re.search(r"# pass \d+", proc.stdout), (
        f"installer 的包内测试没有全绿（退出码 {proc.returncode}）：\n{proc.stdout[-4000:]}\n{proc.stderr[-2000:]}"
    )
    proc = _run_node(["--test", "--test-reporter=tap", "tests/package.test.js"], SHELL)
    assert proc.returncode == 0 and re.search(r"# pass \d+", proc.stdout), (
        f"desktop/shell 的 package.test.js 没有全绿（退出码 {proc.returncode}）：\n{proc.stdout[-4000:]}\n{proc.stderr[-2000:]}"
    )


# ---------------------------------------------------------------------------
# P 系列：探针（node --test，build.js 只在探针里 require；行为断言都在探针里）
# ---------------------------------------------------------------------------

PROBE_PURE = r'''
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const build = require("@BUILD@");

const INSTALLER = path.resolve(path.dirname("@BUILD@"), "..");
const RELEASE = "@RELEASE@";
const CACHE_DIR = "@CACHE_DIR@";
const BASE_URL = "https://github.com/electron/electron/releases/download/";
const WIN_X64 = process.platform === "win32" && process.arch === "x64";
const ZIP_NAME = "electron-v44.9.0-" + process.platform + "-" + process.arch + ".zip";

test("导出形状：合同钉死的六个名字都是函数（D02/D03）", () => {
  for (const name of ["ensureElectron", "shellVersion", "electronCacheRoot", "electronArtifactUrl", "electronZipName", "electronCacheZipPath"]) {
    assert.equal(typeof build[name], "function", name + " 必须是导出的函数");
  }
});

test("shellVersion()：读 desktop/shell/package.json 的 version，就是发版版本（D01/D02）", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(INSTALLER, "..", "shell", "package.json"), "utf8"));
  assert.equal(pkg.version, RELEASE, "desktop/shell/package.json 的 version 要是 " + RELEASE);
  assert.equal(build.shellVersion(), RELEASE, "缺省读 desktop/shell/package.json");
});

test("shellVersion(shellDir)：读给定目录的 package.json（带空格的路径照读），不写死（D02）", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-gate-ver-"));
  try {
    const dir = path.join(base, "shell x");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "2.3.4" }), "utf8");
    assert.equal(build.shellVersion(dir), "2.3.4");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("electronZipName / electronArtifactUrl：缺省下载地址（D03）", () => {
  assert.equal(build.electronZipName("44.9.0"), ZIP_NAME);
  assert.equal(build.electronArtifactUrl("44.9.0"), BASE_URL + "v44.9.0/" + ZIP_NAME);
  if (WIN_X64) {
    assert.equal(build.electronArtifactUrl("44.9.0"), "https://github.com/electron/electron/releases/download/v44.9.0/electron-v44.9.0-win32-x64.zip");
  }
});

test("electronCacheRoot(env)：electron_config_cache → LOCALAPPDATA → homedir，取第一个非空值；env 缺省 process.env（D03）", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-gate-cache-"));
  try {
    const direct = path.join(base, "direct cache");
    const local = path.join(base, "local app data");
    assert.equal(path.resolve(build.electronCacheRoot({ electron_config_cache: direct })), path.resolve(direct));
    assert.equal(
      path.resolve(build.electronCacheRoot({ electron_config_cache: "", LOCALAPPDATA: local })),
      path.resolve(path.join(local, "electron", "Cache")),
      "electron_config_cache 是空串视同没设",
    );
    assert.equal(
      path.resolve(build.electronCacheRoot({ electron_config_cache: direct, LOCALAPPDATA: local })),
      path.resolve(direct),
      "electron_config_cache 优先",
    );
    const home = path.join(os.homedir(), "AppData", "Local", "electron", "Cache");
    assert.equal(path.resolve(build.electronCacheRoot({})), path.resolve(home), "都没设时是 ~/AppData/Local/electron/Cache");
    assert.equal(path.resolve(build.electronCacheRoot({ LOCALAPPDATA: "" })), path.resolve(home), "LOCALAPPDATA 是空串视同没设");
    const saved = process.env.electron_config_cache;
    try {
      process.env.electron_config_cache = direct;
      assert.equal(path.resolve(build.electronCacheRoot()), path.resolve(direct), "env 缺省读 process.env");
    } finally {
      if (saved === undefined) delete process.env.electron_config_cache;
      else process.env.electron_config_cache = saved;
    }
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("electronCacheZipPath(shellDir, env)：<缓存根>/<站主实测的目录名>/electron-v44.9.0-win32-x64.zip（D03、合同 E）", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-gate-zip-"));
  try {
    const shellDir = path.join(base, "shell");
    fs.mkdirSync(path.join(shellDir, "node_modules", "electron"), { recursive: true });
    fs.writeFileSync(path.join(shellDir, "node_modules", "electron", "package.json"), JSON.stringify({ version: "44.9.0" }), "utf8");
    const cacheRoot = path.join(base, "cache root");
    const got = build.electronCacheZipPath(shellDir, { electron_config_cache: cacheRoot, LOCALAPPDATA: path.join(base, "local") });
    assert.ok(path.isAbsolute(got), "预查路径是绝对路径：" + got);
    assert.equal(path.basename(got), ZIP_NAME);
    assert.equal(path.resolve(path.dirname(path.dirname(got))), path.resolve(cacheRoot), "上两级就是 electron_config_cache 指的缓存根");
    if (WIN_X64) {
      assert.equal(path.basename(path.dirname(got)), CACHE_DIR, "缓存目录名逐字等于站主实测的值");
    }
    const viaLocal = build.electronCacheZipPath(shellDir, { electron_config_cache: "", LOCALAPPDATA: path.join(base, "local") });
    assert.equal(
      path.resolve(path.dirname(path.dirname(viaLocal))),
      path.resolve(path.join(base, "local", "electron", "Cache")),
      "没有 electron_config_cache 时缓存根是 LOCALAPPDATA 下的 electron\\Cache",
    );
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
'''


def test_p01_pure_functions_probe():
    """P01 / D02、D03：纯函数真跑（探针里 require build.js）——合同钉死的六个导出名都是函数；shellVersion 缺省读
    desktop/shell/package.json 的 1.0.0、给了目录就读那个目录；electronCacheRoot 三级取值（electron_config_cache →
    LOCALAPPDATA → homedir，空串视同没设）与缺省 process.env；electronZipName / electronArtifactUrl 的缺省地址；
    electronCacheZipPath 的目录名逐字等于站主实测的 5ea8d8a9…，上一级就是预查用的缓存根。"""
    _build_js_guarded()
    _expect_probe_pass("t098-pure", PROBE_PURE)


PROBE_ENSURE = r'''
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const build = require("@BUILD@");

const BUILD = "@BUILD@";
const INSTALLER = path.resolve(path.dirname(BUILD), "..");
const ERROR_RUNTIME_HEAD = "ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci（";
const ERROR_VERSION_HEAD = "ERROR: 读不到桌面端版本（";

// 子进程入口：stderr 换成同步写（Windows 的管道是异步的，紧跟 process.exit 会丢字）；退出码照旧走真的 process.exit
const ENTRY = 'const fs = require("node:fs"); process.stderr.write = (chunk) => { fs.writeSync(2, String(chunk)); return true; };';

// 合同要求从子进程环境里删掉的变量：七类各放一种大小写与 npm_config_ 前缀形式，逐个核对确实删了
const STRIP = {
  ELECTRON_MIRROR: "https://mirror.example/electron/",
  npm_config_electron_mirror: "https://mirror.example/electron/",
  electron_nightly_mirror: "https://mirror.example/nightly/",
  NPM_CONFIG_ELECTRON_NIGHTLY_MIRROR: "https://mirror.example/nightly/",
  Electron_Custom_Dir: "custom-dir",
  npm_config_electron_custom_dir: "custom-dir",
  ELECTRON_CUSTOM_FILENAME: "custom.zip",
  npm_config_Electron_Custom_Filename: "custom.zip",
  ELECTRON_CUSTOM_VERSION: "9.9.9",
  npm_config_electron_custom_version: "9.9.9",
  force_no_cache: "true",
  NPM_CONFIG_FORCE_NO_CACHE: "true",
  electron_use_remote_checksums: "1",
  npm_config_electron_use_remote_checksums: "1",
};
const STRIP_UPPER = new Set(Object.keys(STRIP).map((key) => key.toUpperCase()));

// 假的 install.js：记下自己被怎么起的（argv、cwd、整个环境），再造出 dist/electron.exe；绝不联网
const INSTALL_OK = [
  'const fs = require("node:fs");',
  'const path = require("node:path");',
  'fs.writeFileSync(process.env.T098_MARKER, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env: process.env }), "utf8");',
  'fs.mkdirSync(path.join(__dirname, "dist"), { recursive: true });',
  'fs.writeFileSync(path.join(__dirname, "dist", "electron.exe"), "fake", "utf8");',
].join("\n");

// 假 shell 目录在系统临时目录；electron_config_cache 与 LOCALAPPDATA 都指向临时目录，碰不到真缓存
function fixture(opts) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-gate-ensure-"));
  const shellDir = path.join(base, "fake shell");
  const electronDir = path.join(shellDir, "node_modules", "electron");
  fs.mkdirSync(electronDir, { recursive: true });
  const marker = path.join(base, "marker.json");
  const cacheRoot = path.join(base, "cache");
  if (opts.electronPkg !== undefined) {
    fs.writeFileSync(path.join(electronDir, "package.json"), JSON.stringify(opts.electronPkg), "utf8");
  }
  if (opts.installJs !== undefined) {
    fs.writeFileSync(path.join(electronDir, "install.js"), opts.installJs, "utf8");
  }
  if (opts.exe) {
    fs.mkdirSync(path.join(electronDir, "dist"), { recursive: true });
    fs.writeFileSync(path.join(electronDir, "dist", "electron.exe"), "fake", "utf8");
  }
  const env = Object.assign({}, process.env, STRIP, {
    electron_config_cache: cacheRoot,
    LOCALAPPDATA: path.join(base, "local app data"),
    T098_MARKER: marker,
    T098_KEEP_ME: "keep-me",
  });
  return { base, shellDir, electronDir, marker, cacheRoot, env };
}

function cleanup(fx) {
  fs.rmSync(fx.base, { recursive: true, force: true });
}

function runEnsure(fx) {
  return spawnSync(process.execPath, [
    "-e",
    ENTRY + "\nrequire(" + JSON.stringify(BUILD) + ").ensureElectron(" + JSON.stringify(fx.shellDir) + ");",
  ], { cwd: fx.base, env: fx.env, encoding: "utf8" });
}

// 缓存 zip 的位置用导出的路径函数算，不在测试里抄一份算法
function putCachedZip(fx) {
  const zip = build.electronCacheZipPath(fx.shellDir, fx.env);
  fs.mkdirSync(path.dirname(zip), { recursive: true });
  fs.writeFileSync(zip, "fake zip", "utf8");
  return zip;
}

// 原句 ERROR：electron.exe 相对 INSTALLER 的路径（path.relative(INSTALLER, electron)，照现状）
function expectedRuntimeError(shellDir) {
  const electron = path.join(shellDir, "node_modules", "electron", "dist", "electron.exe");
  return ERROR_RUNTIME_HEAD + path.relative(INSTALLER, electron) + " 不在）";
}

function expectRuntimeError(r, fx, label) {
  const expected = expectedRuntimeError(fx.shellDir);
  assert.equal(r.status, 1, label + "：退出码是 " + r.status + "，应为 1\nstderr=" + r.stderr);
  assert.ok(r.stderr.includes(expected), label + "：stderr 要含原句\n  期望：" + expected + "\n  实际：" + r.stderr);
}

test("只 require build.js 不跑主流程（主流程包进 require.main === module）", () => {
  const r = spawnSync(process.execPath, ["-e", ENTRY + "\nrequire(" + JSON.stringify(BUILD) + ");"], { cwd: os.tmpdir(), encoding: "utf8" });
  assert.equal(r.status, 0, "stdout=" + r.stdout + " stderr=" + r.stderr);
  assert.ok(!/OK: |ERROR/.test(r.stdout + r.stderr), "require 不跑主流程：" + r.stdout + r.stderr);
});

test("A：electron.exe 已在 → 直接返回，不调 install.js（D03）", () => {
  const fx = fixture({ electronPkg: { version: "44.9.0" }, installJs: INSTALL_OK, exe: true });
  try {
    const r = runEnsure(fx);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "", "electron.exe 在时不报错：" + r.stderr);
    assert.ok(!fs.existsSync(fx.marker), "install.js 不该被调用");
  } finally {
    cleanup(fx);
  }
});

test("B：缓存预查命中 → 才调 install.js：argv 只有 install.js、cwd 是它所在目录、环境按合同固定（D03）", () => {
  const fx = fixture({ electronPkg: { version: "44.9.0" }, installJs: INSTALL_OK });
  try {
    putCachedZip(fx);
    const r = runEnsure(fx);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(fx.marker), "缓存命中时 install.js 要被调用");
    const m = JSON.parse(fs.readFileSync(fx.marker, "utf8"));
    assert.deepEqual(m.argv, [], "argv 只有 install.js 的绝对路径（process.argv.slice(2) 为空）");
    assert.equal(path.resolve(m.cwd), path.resolve(fx.electronDir), "cwd 是 install.js 所在目录");
    assert.equal(path.resolve(m.env.electron_config_cache), path.resolve(fx.cacheRoot), "electron_config_cache 设成预查用的缓存根");
    for (const key of Object.keys(m.env)) {
      assert.ok(!STRIP_UPPER.has(key.toUpperCase()), "子进程环境里不该留 " + key + "=" + m.env[key]);
    }
    assert.equal(m.env.T098_KEEP_ME, "keep-me", "名单外的变量原样保留");
    assert.ok(fs.existsSync(path.join(fx.electronDir, "dist", "electron.exe")), "install.js 落下了 electron.exe");
  } finally {
    cleanup(fx);
  }
});

test("C：缓存预查没命中 → 原句 ERROR、退出码 1，不调 install.js（D03 的关键：不联网）", () => {
  const fx = fixture({ electronPkg: { version: "44.9.0" }, installJs: INSTALL_OK });
  try {
    expectRuntimeError(runEnsure(fx), fx, "缓存没命中");
    assert.ok(!fs.existsSync(fx.marker), "缓存没命中时不许调 install.js");
  } finally {
    cleanup(fx);
  }
});

test("C2：zip 只放在缓存根下一层别的目录 → 不算命中（预查按缺省地址算出的目录名，不扫目录）", () => {
  const fx = fixture({ electronPkg: { version: "44.9.0" }, installJs: INSTALL_OK });
  try {
    const zip = build.electronCacheZipPath(fx.shellDir, fx.env);
    const elsewhere = path.join(path.dirname(path.dirname(zip)), "some other dir", path.basename(zip));
    fs.mkdirSync(path.dirname(elsewhere), { recursive: true });
    fs.writeFileSync(elsewhere, "fake zip", "utf8");
    expectRuntimeError(runEnsure(fx), fx, "zip 放错目录");
    assert.ok(!fs.existsSync(fx.marker), "zip 不在预查路径上时不许调 install.js");
  } finally {
    cleanup(fx);
  }
});

test("D：install.js 不在 → 原句 ERROR、退出码 1", () => {
  const fx = fixture({ electronPkg: { version: "44.9.0" } });
  try {
    expectRuntimeError(runEnsure(fx), fx, "install.js 不在");
    assert.ok(!fs.existsSync(path.join(fx.electronDir, "dist", "electron.exe")));
  } finally {
    cleanup(fx);
  }
});

test("B2：install.js 退出码非 0 → 原句 ERROR、退出码 1", () => {
  const fx = fixture({ electronPkg: { version: "44.9.0" }, installJs: "process.exit(3);\n" });
  try {
    putCachedZip(fx);
    expectRuntimeError(runEnsure(fx), fx, "install.js 非 0");
  } finally {
    cleanup(fx);
  }
});

test("B3：install.js 跑完仍没有 electron.exe → 原句 ERROR、退出码 1", () => {
  const fx = fixture({ electronPkg: { version: "44.9.0" }, installJs: "// 什么都不做\n" });
  try {
    putCachedZip(fx);
    expectRuntimeError(runEnsure(fx), fx, "跑完仍没有 electron.exe");
  } finally {
    cleanup(fx);
  }
});

test("F：读不到 electron/package.json 的 version（文件不在 / 空串）→ 视为预查失败：原句 ERROR、退出码 1，不调 install.js", () => {
  for (const [label, electronPkg] of [["package.json 不在", undefined], ["version 是空串", { version: "" }]]) {
    const fx = fixture({ electronPkg, installJs: INSTALL_OK });
    try {
      expectRuntimeError(runEnsure(fx), fx, label);
      assert.ok(!fs.existsSync(fx.marker), label + "：不许调 install.js");
    } finally {
      cleanup(fx);
    }
  }
});

test("shellVersion 读不到版本 → ERROR: 读不到桌面端版本（…）、退出码 1（D02）", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "t098-gate-nover-"));
  try {
    const cases = [
      ["package.json 不在", null],
      ["没有 version", "{}"],
      ["version 是空串", '{"version":""}'],
      ["version 不是字符串", '{"version":7}'],
    ];
    cases.forEach(([label, text], i) => {
      const dir = path.join(base, "shell-" + i);
      fs.mkdirSync(dir);
      if (text !== null) fs.writeFileSync(path.join(dir, "package.json"), text, "utf8");
      const r = spawnSync(process.execPath, [
        "-e",
        ENTRY + "\nrequire(" + JSON.stringify(BUILD) + ").shellVersion(" + JSON.stringify(dir) + ");",
      ], { cwd: base, encoding: "utf8" });
      assert.equal(r.status, 1, label + "：退出码是 " + r.status + "，应为 1\nstderr=" + r.stderr);
      assert.ok(r.stderr.includes(ERROR_VERSION_HEAD), label + "：stderr 要含 " + ERROR_VERSION_HEAD + "\n实际：" + r.stderr);
    });
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
'''


def test_p02_ensure_electron_probe():
    """P02 / D03：ensureElectron 四种走向，每条起子进程跑 require(build.js).ensureElectron(<假 shell>)——假 shell、
    缓存根、LOCALAPPDATA 都在系统临时目录；假 install.js 只写标记文件、造出 dist/electron.exe。electron.exe 在 →
    不调 install.js；缓存命中 → 才调，argv 只有 install.js、cwd 是它所在目录、环境里 14 个镜像 / 强制下载 / 远程
    校验和变量（不分大小写）全删、electron_config_cache 是预查用的缓存根、名单外的变量保留；缓存没命中（含 zip
    放在别的目录）、install.js 不在、electron/package.json 读不到版本、install.js 非 0 或跑完仍没有 electron.exe →
    原句 ERROR（相对路径照 path.relative(INSTALLER, electron)）、退出码 1、不调 install.js；只 require 不跑主流程；
    shellVersion 读不到版本 → ERROR: 读不到桌面端版本（…）、退出码 1。"""
    _build_js_guarded()
    _expect_probe_pass("t098-ensure", PROBE_ENSURE)
