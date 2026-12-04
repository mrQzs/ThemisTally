"""T068 战前门禁（打包）：electron-builder 出 Windows NSIS 安装包（合同 t068-desktop-packaging.v3，
基线 3c65ca27f6——没有 desktop/installer/、没有 src/paths.js、main.js 还是旧的资源根写法。v3 相对
v2 仍是忽略规则落点的定点返工：根 .gitignore 回到与 T067 基线提交逐字相同（第 17a 步，删掉上一轮
追加的规则行与紧挨的注释行），构建产物目录改由 desktop/installer/.gitignore 的一行 build/ 管住（17b），
上一轮候选里 desktop/installer/tests/packaging.test.js 那条 .gitignore 用例与 desktop/installer/
README.md 那句忽略规则说明同步到新落点（17c：前者归 V04 核对，后者归本门禁 S13 的记号）；
根 .gitignore 的口径归锁定的 T002 门禁（R02）管）。

只钉本片带来的行为（合同 Steps 与 DoD；旧门禁 t025/t026/t028/t030/t033/t035/t067 的形状由 R01 照旧管，
这里不重复冻结 devDependencies 与锁文件，也不按字节冻结 forbidden_paths 里的任何文件）：

- ``desktop/installer/`` 新目录：package.json（三个构建依赖写死 + test/build/verify 三条 scripts）、
  package-lock.json、electron-builder.json（合同第 2 步逐项写死的配置）、scripts/build.js（前置检查
  ERROR、拷 ../shell 的六个条目进 build/app、经 bin 字段 + process.execPath 调 electron-builder、
  产物检查打 OK:）、scripts/verify.js（FAIL:/OK: verify、asar 清单、resources/web、fuse 读回、
  片 B 的服务程序三项）、tests/config.test.js 与 tests/packaging.test.js、README.md。
- ``desktop/shell/src/paths.js`` 新纯函数模块：shellAssetsRoot / serviceProgramPath（开发态返回值与
  原式 path.join(__dirname, "..", "web", "dist") 逐字相同）；受 t030 的 SRC_FORBIDDEN 与 electron
  白名单约束。
- ``main.js``：const root 改走 shellAssetsRoot(...)（second-instance 之后的位置与 ERROR 收尾照旧）；
  createShellApi 注入 serviceExe（打包态 serviceProgramPath，开发态空串）。
- ``src/service.js``（片 B）：packagedServiceCommand（[exe, "--pyargs-b64", base64]，pyargs 恰好
  8 个键）与 serviceEnv（照 scripts/pi_dispatch.py 的 handoff_env 换名六变量 + THEMIS_PARENT_NAMES
  + Windows 的 NoDefaultCurrentDirectoryInExePath，最后删 BUN_BE_BUN）。
- ``src/shellapi.js``（片 B）：opts 接受可选 serviceExe；startService 打包态走 packagedServiceCommand
  + serviceEnv，开发态走原来的 serviceCommand + process.env（逐字不变）；不新增 reason。
- 新测试文件（desktop/shell/tests/paths.test.js、packagedservice.test.js）点名进 scripts.test。
- desktop/installer/.gitignore（内容恰好一行 build/）；根 .gitignore 的交付态与 T067 基线逐字相同
  （17a，本门禁不重复断言）；两份 README 的新章节，其中 installer 那份忽略规则的一句指向新落点（17c）。

基线（3c65ca27f6）上这些文件与记号都不存在，所以失败落在「文件不在 / 记号不在 / 探针子进程退出码
非 0」这类断言上，不是收集失败：模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。
探针是自包含的 node --test 文件（Node 自带；被测的纯逻辑模块不需要 Electron 本体，不需要 npm ci），
Python 把探针源码写进系统临时目录、以仓库根为 cwd 运行、用完即删。本片不跑 electron-builder、不联网。

结构：

- 静态断言（test_s*，不用流水线）：installer 的 package.json / 锁文件 / electron-builder.json
  （S01–S03）；build.js 与 verify.js 的合同记号（S04–S05）；installer 的两个测试文件（S06）；
  paths.js 纯函数模块与禁词（S07）；main.js 的接线（S08）；外壳新测试文件与 scripts.test（S09）；
  service.js 的新导出（S10）；shellapi.js 的接线与 reason 集合（S11）；installer 的 .gitignore（S12）；两份
  README 与忽略规则新落点的那句（S13）。
- 探针断言（test_p01–p03，跑 node --test，不需要依赖）：
  - P01 / D06：shellAssetsRoot 开发态逐字等价、打包态 resources/web；serviceProgramPath 两态。
  - P02 / D07、D08：packagedServiceCommand 的 base64 解回恰好 8 键比对；serviceEnv 的换名、
    THEMIS_PARENT_NAMES、Windows 守卫、BUN_BE_BUN 删除。
  - P03 / D07：shellapi 真跑——注入 serviceExe 后 startService 交给控制器的命令与 env（解码比对、
    env 换名生效）；不注入时命令与 serviceCommand 输出逐字相同、env 就是 process.env。
"""

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
SHELL = REPO_ROOT / "desktop" / "shell"
INSTALLER = REPO_ROOT / "desktop" / "installer"

# t030 的 SRC_FORBIDDEN（照 tests/test_gate_t030_baseline.py:115-123 抄）：新增的 src/paths.js、
# service.js、tests/paths.test.js、tests/packagedservice.test.js 连注释一起都不许出现这些写法。
SRC_FORBIDDEN = (
    (re.compile(r"persist:"), "persist: 前缀"),
    (re.compile(r"shell\s*:\s*true"), "shell: true"),
    (re.compile(r"\b(writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|rm|rmSync|unlink|unlinkSync|rename|renameSync)\s*\("), "fs 写函数"),
    (re.compile(r"\bfetch\s*\("), "fetch"),
    (re.compile(r"\bnet\.request\b"), "net.request"),
    (re.compile(r"\bautoUpdater\b"), "autoUpdater"),
    (re.compile(r"\bcrashReporter\b"), "crashReporter"),
)
ELECTRON_REQUIRE_RE = re.compile(r"""require\(\s*['"]electron['"]\s*\)""")

# 基线 shellapi.js 里出现过的 reason 字面量（起进程之前只回这些；本片不许新增错误码）
BASELINE_REASONS = {
    "bad-args", "bad-url", "busy", "cancelled", "current-repo", "internal",
    "kit-missing", "no-previous", "no-service", "open-failed",
    "python-missing", "unknown-repo", "write-failed",
}

# installer 的三个构建依赖（合同写死版本）
BUILDER_DEPS = {
    "electron-builder": "26.18.0",
    "@electron/fuses": "1.8.0",
    "@electron/asar": "3.4.1",
}


# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def _shell_read(rel: str) -> str:
    p = SHELL / rel
    assert p.is_file(), f"desktop/shell/{rel} 不存在"
    return _norm(p.read_text(encoding="utf-8"))


def _installer_read(rel: str) -> str:
    p = INSTALLER / rel
    assert p.is_file(), f"desktop/installer/{rel} 不存在"
    return _norm(p.read_text(encoding="utf-8"))


def _load_json(path: Path):
    assert path.is_file(), f"{path.relative_to(REPO_ROOT).as_posix()} 不存在"
    return json.loads(_norm(path.read_text(encoding="utf-8")))


# ---------------------------------------------------------------------------
# JS 源码的区域提取：配平扫描（跳过字符串与注释），不按行号
# ---------------------------------------------------------------------------

def _match_bracket(text: str, open_at: int) -> int:
    """open_at 处是 '('、'{' 或 '['：返回与之配平的闭括号下标；配不上回 -1。跳过 // 与 /* */ 注释和字符串。"""
    opener = text[open_at]
    closer = {"(": ")", "{": "}", "[": "]"}[opener]
    depth = 0
    i = open_at
    n = len(text)
    while i < n:
        c = text[i]
        if c == "/" and text[i + 1:i + 2] == "/":
            j = text.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if c == "/" and text[i + 1:i + 2] == "*":
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            continue
        if c == opener:
            depth += 1
        elif c == closer:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _call_span(text: str, token: str):
    """token 形如 "createShellApi("：返回那次调用（含括号）的文本；找不到回 None。"""
    at = text.find(token)
    if at < 0:
        return None
    open_at = text.find("(", at)
    end = _match_bracket(text, open_at)
    return None if end < 0 else text[at:end + 1]


def _func_body(text: str, name: str):
    """name 形如 "startService"：函数声明的函数体（含花括号）；找不到回 None。"""
    m = re.search(rf"(function\s+{name}\s*\()", text)
    if m is None:
        return None
    open_at = text.find("{", m.end())
    end = _match_bracket(text, open_at)
    return None if end < 0 else text[open_at:end + 1]


def _require_markers(text: str, needles, where: str):
    for needle in needles:
        assert needle in text, f"{where} 里要有记号 {needle!r}"


# ---------------------------------------------------------------------------
# 探针：node --test（Node 自带；被测模块只在探针里 require，不需要 Electron 本体）
# ---------------------------------------------------------------------------

def _run_probe(name: str, source: str, timeout: float = 300.0) -> subprocess.CompletedProcess:
    node = shutil.which("node")
    assert node, "本机没有 node，无法运行门禁探针"
    with tempfile.TemporaryDirectory(prefix="t068-gate-") as td:
        probe = Path(td) / f"{name}.test.js"
        probe.write_text(source, encoding="utf-8")
        return subprocess.run(
            [node, "--test", str(probe)],
            cwd=str(REPO_ROOT), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=timeout,
        )


def _expect_probe_pass(name: str, template: str) -> None:
    source = template.replace("@SHELL@", json.dumps(str(SHELL))[1:-1])
    proc = _run_probe(name, source)
    assert proc.returncode == 0, (
        f"探针 {name} 没有全绿（退出码 {proc.returncode}）：\n"
        f"--- stdout 末尾 ---\n{proc.stdout[-6000:]}\n--- stderr 末尾 ---\n{proc.stderr[-2000:]}"
    )


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_installer_package_json():
    """S01 / D01：desktop/installer/package.json——private、version 1.0.0、type commonjs，
    devDependencies 恰好写死三个构建依赖，scripts 的 test/build/verify 照合同逐字。"""
    pkg = _load_json(INSTALLER / "package.json")
    assert pkg.get("private") is True, "installer 的 package.json 要 private: true"
    assert pkg.get("version") == "1.0.0", "version 要是 1.0.0"
    assert pkg.get("type") == "commonjs", "type 要是 commonjs"
    assert pkg.get("devDependencies") == BUILDER_DEPS, (
        f"devDependencies 恰好 {BUILDER_DEPS}（版本写死，不加别的）"
    )
    scripts = pkg.get("scripts") or {}
    assert scripts.get("test") == "node --test --test-reporter=tap tests/config.test.js tests/packaging.test.js", (
        "scripts.test 照合同逐字（tap 报告在文件清单之前）"
    )
    assert scripts.get("build") == "node scripts/build.js", "scripts.build = node scripts/build.js"
    assert scripts.get("verify") == "node scripts/verify.js", "scripts.verify = node scripts/verify.js"


def test_s02_installer_lockfile():
    """S02 / D01：desktop/installer/package-lock.json 在——三个构建依赖都以写死的版本入锁
    （根 devDependencies 与 node_modules/<包> 两处都一致）。"""
    lock = _load_json(INSTALLER / "package-lock.json")
    packages = lock.get("packages") or {}
    root = packages.get("") or {}
    assert root.get("devDependencies") == BUILDER_DEPS, "锁文件根条目的 devDependencies 与 package.json 一致"
    for name, version in BUILDER_DEPS.items():
        entry = packages.get(f"node_modules/{name}") or {}
        assert entry.get("version") == version, f"锁文件里 {name} 要钉在 {version}"


def test_s03_builder_config():
    """S03 / D01–D05：electron-builder.json 照合同逐项写死——appId/productName/extraMetadata、
    asar/npmRebuild/publish null、electronVersion/electronDist、directories、files 排除项、
    extraResources 的 web 条目（片 B 再加 service 条目）、win nsis x64 + icon、electronFuses
    恰好五项（enableEmbeddedAsarIntegrityValidation 允许按 scheme.json 的对象形态，算法 SHA256）。"""
    cfg = _load_json(INSTALLER / "electron-builder.json")
    expected_keys = {
        "appId", "productName", "extraMetadata", "asar", "npmRebuild", "publish",
        "electronVersion", "electronDist", "directories", "files", "extraResources",
        "win", "electronFuses",
    }
    assert set(cfg.keys()) == expected_keys, f"配置恰好这些键（不许留可选项）：{sorted(cfg.keys())}"
    assert cfg["appId"] == "com.themistally.desktop"
    assert cfg["productName"] == "Themis Tally", "productName 带空格（站主拍板）"
    assert cfg["extraMetadata"] == {"productName": "Themis Tally"}, "userData 取 asar 内 package.json 的 productName"
    assert cfg["asar"] is True
    assert cfg["npmRebuild"] is False
    assert "publish" in cfg and cfg["publish"] is None, "publish: null（不装 electron-updater、不生成 app-update.yml）"
    assert cfg["electronVersion"] == "44.9.0"
    assert cfg["electronDist"] == "../shell/node_modules/electron/dist", "electronDist 复用 desktop/shell 的本地 Electron"
    assert cfg["directories"] == {"app": "build/app", "output": "dist"}, "app 指向项目内暂存目录 build/app"
    assert cfg["files"] == ["**/*", "!node_modules/**/*", "!tests/**", "!README.md", "!package-lock.json"], (
        "files 的排除项照合同逐字"
    )
    extra = cfg["extraResources"]
    assert isinstance(extra, list) and len(extra) >= 2, "extraResources 至少 web 与 service 两条"
    assert extra[0] == {"from": "../web/dist", "to": "web"}, "第一条：前端产物放 resources/web（不进 asar）"
    assert extra[1] == {"from": "build/service/themis-ui.exe", "to": "service/themis-ui.exe"}, (
        "片 B 第二条：打包好的本机服务进 resources/service"
    )
    assert cfg["win"] == {"target": [{"target": "nsis", "arch": ["x64"]}], "icon": "../shell/assets/icon-256.png"}, (
        "win 目标 NSIS x64，图标用 shell 的 icon-256.png"
    )
    fuses = cfg["electronFuses"]
    fuse_names = {
        "runAsNode", "enableNodeOptionsEnvironmentVariable", "enableNodeCliInspectArguments",
        "onlyLoadAppFromAsar", "enableEmbeddedAsarIntegrityValidation",
    }
    assert set(fuses.keys()) == fuse_names, f"electronFuses 只设这五项：{sorted(fuses.keys())}"
    assert fuses["runAsNode"] is False
    assert fuses["enableNodeOptionsEnvironmentVariable"] is False
    assert fuses["enableNodeCliInspectArguments"] is False
    assert fuses["onlyLoadAppFromAsar"] is True
    integrity = fuses["enableEmbeddedAsarIntegrityValidation"]
    assert integrity is True or (
        isinstance(integrity, dict) and str(integrity.get("algorithm", "")).upper() == "SHA256"
    ), "asar 完整性校验开（boolean 或按 scheme.json 的对象形态、算法 SHA256）"


def test_s04_build_script():
    """S04 / D01：scripts/build.js——前置缺失以 ERROR: 一行报出该跑的命令并退出；用 node:fs 的
    rmSync/mkdirSync/cpSync 从 ../shell 拷六个条目进 build/app；经 electron-builder 包的 bin
    字段取路径、用 process.execPath 跑（不经 shell，参数数组带 --win nsis --x64 --publish never
    --config）；产物在且非空、打两行 OK:；片 B 的 bun 编译步（--compile + 两个
    --no-compile-autoload-* 开关 + build-meta.json）；全文件不经 shell（没有 shell: true）。"""
    text = _installer_read("scripts/build.js")
    _require_markers(text, [
        "ERROR: 找不到前端产物", "npm --prefix ../web run build",
        "ERROR: 找不到 Electron 运行时", "npm --prefix ../shell ci",
        "ERROR: 找不到 bun",
        "rmSync", "mkdirSync", "cpSync",
        "../shell", "main.js", "preload.js", "shell-preload.js", "package.json", "src", "assets",
        "node_modules/electron-builder/package.json", "bin",
        "process.execPath",
        "--win", "nsis", "--x64", "--publish", "never", "--config",
        "electron-builder.json",
        "OK: ", "win-unpacked", "Themis Tally.exe", "Setup", "ERROR: 产物缺失",
        "--compile", "--outfile", "ts/packages/cli/src/main.ts", "themis-ui.exe",
        "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
        "build-meta.json",
    ], "desktop/installer/scripts/build.js")
    assert not re.search(r"shell\s*:\s*true", text), "build.js 不经 shell（没有 shell: true）"


def test_s05_verify_script():
    """S05 / D02–D05、D07–D08：scripts/verify.js 的检查清单记号——产物存在、@electron/asar 列
    app.asar 内容（除外壳自己的文件外不得有 node_modules）、asar 内 package.json 的
    name/productName、resources/web 的 index.html 与两个 woff2 与 licenses/OFL.txt、与
    desktop/web/dist 逐字节相同、无 app-update.yml、@electron/fuses 读回五项（打包 exe 与开发态
    electron.exe 各一次）；片 B 三项：service/themis-ui.exe、build-meta.json 的编译 argv、
    --pyargs-b64 desktop:false 退出 2 且 stderr 含「管理台只由桌面应用启动」、.env/bunfig.toml
    标记文件不出现、BUN_BE_BUN 行为；全过打 OK: verify，任一项不成立打 FAIL: 并非 0 退出。"""
    text = _installer_read("scripts/verify.js")
    assert "OK: verify" in text, "全过要打 OK: verify（V06 靠它匹配）"
    assert "FAIL: " in text, "任一项不成立要打 FAIL: …"
    _require_markers(text, [
        "app.asar", "node_modules",
        "productName", "Themis Tally", "themistally-desktop-shell",
        "index.html", "woff2", "OFL.txt", "../web/dist",
        "app-update.yml",
        "electron-fuses", "--app",
        "runAsNode", "enableNodeOptionsEnvironmentVariable", "enableNodeCliInspectArguments",
        "onlyLoadAppFromAsar", "enableEmbeddedAsarIntegrityValidation",
        "electron.exe", "../shell/node_modules/electron/dist",
        "service/themis-ui.exe", "build-meta.json",
        "--pyargs-b64", "管理台只由桌面应用启动",
        ".env", "bunfig.toml",
        "BUN_BE_BUN", "1.4.2", "--version",
        "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
    ], "desktop/installer/scripts/verify.js")
    assert "listPackage" in text or "extractFile" in text, "asar 清单用 @electron/asar 的 listPackage 或 extractFile"
    assert not re.search(r"shell\s*:\s*true", text), "verify.js 不经 shell（没有 shell: true）"


def test_s06_installer_tests():
    """S06 / D04：desktop/installer/tests/ 下有 config.test.js 与 packaging.test.js（纯配置检查），
    scripts.test 把 tests/ 下每一个 *.test.js 都点名（tap 报告在清单之前）。"""
    tests_dir = INSTALLER / "tests"
    for name in ("config.test.js", "packaging.test.js"):
        p = tests_dir / name
        assert p.is_file(), f"desktop/installer/tests/{name} 不存在"
        assert p.stat().st_size > 0, f"{name} 不能是空文件"
    pkg = _load_json(INSTALLER / "package.json")
    script = pkg["scripts"]["test"]
    listed = sorted(f"tests/{p.name}" for p in tests_dir.glob("*.test.js"))
    assert listed, "desktop/installer/tests 下要有测试文件"
    for entry in listed:
        assert entry in script, f"scripts.test 必须显式列出 {entry}"
    assert script.index("--test-reporter=tap") < min(script.index(e) for e in listed), \
        "--test-reporter=tap 必须在文件清单之前"


def test_s07_paths_module_static():
    """S07 / D06：desktop/shell/src/paths.js 在位——module.exports 里有 shellAssetsRoot 与
    serviceProgramPath；纯函数模块：不 require electron、没有 t030 的任何禁词（连注释一起扫）。"""
    text = _shell_read("src/paths.js")
    assert "module.exports" in text, "src/paths.js 要有 module.exports"
    for name in ("shellAssetsRoot", "serviceProgramPath"):
        assert name in text, f"src/paths.js 要定义并导出 {name}"
        assert re.search(rf"{name}\s*[,(=]", text) or f"function {name}" in text, f"{name} 要是真的定义"
    assert not ELECTRON_REQUIRE_RE.search(text), "src/paths.js 不得 require（electron）（t030 白名单之外）"
    for pattern, label in SRC_FORBIDDEN:
        assert not pattern.search(text), f"src/paths.js 连注释里都不许出现禁词 {label}"


def test_s08_main_wiring():
    """S08 / D06、D07：main.js——顶部 require ./src/paths.js（解构里有 shellAssetsRoot 与
    serviceProgramPath）；const root 改成 shellAssetsRoot({ isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath, dirname: __dirname })，仍在 second-instance 注册之后
    （t067 S04），找不到 index.html 的 ERROR 收尾与 app.exit(1) 一字不动；createShellApi 的
    调用里注入 serviceExe（打包态 serviceProgramPath(...)，否则空串）；assets: root 照旧。"""
    text = _shell_read("main.js")
    decls = ""
    at = 0
    while True:
        at = text.find('require("./src/paths.js")', at)
        if at < 0:
            break
        decls += text[max(0, text.rfind("const", 0, at)):at] + "\n"
        at += 1
    assert decls, 'main.js 要 require("./src/paths.js")'
    for name in ("shellAssetsRoot", "serviceProgramPath"):
        assert name in decls, f"require ./src/paths.js 的解构里要有 {name}"
    m = re.search(r"const\s+root\s*=\s*shellAssetsRoot\s*\(", text)
    assert m, 'const root 要改成 shellAssetsRoot({ … })（变量名 root 照旧）'
    open_at = text.find("(", m.end() - 1)
    end = _match_bracket(text, open_at)
    assert end > 0, "shellAssetsRoot(…) 的括号配不平"
    args = text[m.end():end]
    assert "app.isPackaged" in args, "isPackaged 实参照合同取 app.isPackaged"
    assert "process.resourcesPath" in args, "resourcesPath 实参照合同取 process.resourcesPath"
    assert "dirname: __dirname" in args, "dirname 实参照合同取 __dirname"
    rsp_at = text.find("async function runShellPage(")
    assert rsp_at >= 0, "main.js 缺 runShellPage"
    rsp_end = _match_bracket(text, text.find("{", rsp_at))
    rsp = text[rsp_at:rsp_end + 1]
    si = rsp.find('"second-instance"')
    assert si >= 0, "runShellPage 里仍要注册 second-instance（T064）"
    root_at = rsp.find("const root")
    assert root_at > si, "const root 仍在 second-instance 注册之后（t067 S04）"
    err_at = rsp.find("ERROR: 找不到外壳页产物 index.html")
    assert err_at > root_at, "const root 之后仍是那行 ERROR 收尾（一字不动）"
    assert "app.exit(1)" in rsp[err_at:err_at + 200], "ERROR 之后仍以 app.exit(1) 结束"
    call = _call_span(text, "createShellApi(")
    assert call, "main.js 里要能取到 createShellApi(…) 那次调用"
    assert re.search(r"serviceExe\s*:", call), "createShellApi 的入参要注入 serviceExe"
    assert "serviceProgramPath" in call, "serviceExe 的取值要走 serviceProgramPath（打包态）"
    assert "assets: root" in call, "assets: root 照旧（main.js:437）"


def test_s09_shell_test_files():
    """S09 / D06、D07：tests/paths.test.js 与 tests/packagedservice.test.js 在位、无 t030 禁词、
    不 require electron；scripts.test 点名 tests/ 下每一个 *.test.js（tap 报告在清单之前）。"""
    for rel in ("tests/paths.test.js", "tests/packagedservice.test.js"):
        p = SHELL / rel
        assert p.is_file(), f"desktop/shell/{rel} 不存在"
        text = _norm(p.read_text(encoding="utf-8"))
        assert p.stat().st_size > 0, f"{rel} 不能是空文件"
        assert not ELECTRON_REQUIRE_RE.search(text), f"{rel} 不得 require（electron）"
        for pattern, label in SRC_FORBIDDEN:
            assert not pattern.search(text), f"{rel} 连注释里都不许出现禁词 {label}"
    pkg = _load_json(SHELL / "package.json")
    script = pkg["scripts"]["test"]
    listed = [f"tests/{p.name}" for p in sorted((SHELL / "tests").glob("*.test.js"))]
    assert listed, "desktop/shell/tests 下要有测试文件"
    for entry in listed:
        assert entry in script, f"scripts.test 必须显式列出 {entry}（package.test.js 点齐要求）"
    assert script.index("--test-reporter=tap") < min(script.index(e) for e in listed), \
        "--test-reporter=tap 必须在文件清单之前"


def test_s10_service_module_static():
    """S10 / D07、D08：src/service.js 新增 packagedServiceCommand 与 serviceEnv（既有导出不动，
    module.exports 四项都要在）；packagedServiceCommand 的命令形状带 --pyargs-b64；serviceEnv
    照 handoff_env 的记号（THEMIS_PARENT_ 前缀、THEMIS_PARENT_NAMES、
    NoDefaultCurrentDirectoryInExePath、删 BUN_BE_BUN）；整个文件仍无 t030 禁词、不 require
    electron（纯函数，不写 fs）。"""
    text = _shell_read("src/service.js")
    at = text.find("module.exports")
    assert at >= 0, "src/service.js 要有 module.exports"
    block = _match_bracket(text, text.find("{", at))
    exports = text[at:block + 1] if block > 0 else ""
    for name in ("serviceCommand", "startService", "stopService", "packagedServiceCommand", "serviceEnv"):
        assert name in exports, f"module.exports 里要有 {name}"
    assert "--pyargs-b64" in text, "packagedServiceCommand 的命令形状是 [exe, --pyargs-b64, base64]"
    assert "utf8" in text and "base64" in text, "pyargs 按 JSON→utf8→base64 编码"
    for token in ("THEMIS_PARENT_", "THEMIS_PARENT_NAMES", "NoDefaultCurrentDirectoryInExePath", "BUN_BE_BUN"):
        assert token in text, f"serviceEnv 里要有记号 {token}"
    assert not ELECTRON_REQUIRE_RE.search(text), "src/service.js 不得 require（electron）"
    for pattern, label in SRC_FORBIDDEN:
        assert not pattern.search(text), f"src/service.js 连注释里都不许出现禁词 {label}"


def test_s11_shellapi_wiring():
    """S11 / D07：src/shellapi.js——opts 接受可选 serviceExe（字符串，空串或未给视作没有）；
    startService 里 serviceExe 非空走 packagedServiceCommand（kernel 是 <kit>/scripts/pi_dispatch.py）
    并以 serviceEnv(process.env) 为 env，否则走原来的 serviceCommand 与 env: process.env（逐字
    不变）；起进程之前的 reason 字面量没有新增（仍是基线那十三个）。"""
    text = _shell_read("src/shellapi.js")
    assert "opts.serviceExe" in text, "createShellApi 的 opts 要接受可选的 serviceExe"
    body = _func_body(text, "startService")
    assert body, "src/shellapi.js 里要能取到 startService 的函数体"
    assert "serviceExe" in body, "startService 里要按 serviceExe 分流"
    assert "packagedServiceCommand" in body, "打包态的命令要走 packagedServiceCommand"
    assert "serviceEnv" in body, "打包态的 env 要走 serviceEnv(process.env)"
    assert "serviceCommand" in body, "开发态仍走原来的 serviceCommand（命令形状只此一处不变）"
    assert '"--pyargs-b64"' not in body, "pyargs 的拼装收在 service.js，shellapi 不再手拼命令"
    assert "env: process.env" in body, "开发态的 env 仍逐字是 process.env"
    assert "repo: entry.id" in body, "service.start 的入参 repo 仍取 entry.id"
    assert re.search(r'path\.join\(\s*kitDir\s*,\s*"scripts"\s*,\s*"pi_dispatch\.py"\s*\)', body) or \
        re.search(r'KERNEL|"scripts",\s*"pi_dispatch\.py"', body) or "pi_dispatch.py" in body, \
        "打包态的 kernel 要指向 kit 的 scripts/pi_dispatch.py"
    reasons = set(re.findall(r'reason:\s*"([a-z-]+)"', text))
    extra = reasons - BASELINE_REASONS
    assert not extra, f"不许新增 reason 错误码（多出 {sorted(extra)}）"


def test_s12_gitignore():
    """S12 / D14（合同 v3 第 17b 步）：构建产物目录由 desktop/installer/.gitignore 忽略，内容恰好
    一行 build/（node_modules 与 dist 由根 .gitignore 的 desktop/**/ 规则管住，不重复写）。
    根 .gitignore 的交付态与 T067 基线逐字相同（17a）也属 D14，由 R02 与执行报告核对，这里不重复断言。"""
    text = _installer_read(".gitignore")
    nonempty = [ln.strip() for ln in text.split("\n") if ln.strip()]
    assert nonempty == ["build/"], (
        f"desktop/installer/.gitignore 的非空行要恰好是 ['build/']，实际是 {nonempty}"
    )


def test_s13_readmes():
    """S13 / D13、D14：desktop/installer/README.md 写全前置条件、命令、产物位置、读 fuse 的命令与
    站主冒烟条目；忽略规则那句按合同 v3 第 17c2 步同步到新落点（现在由 desktop/installer/.gitignore
    忽略 build/；desktop/installer/build/ 作为被忽略目录的名字样仍在，只改「规则写在哪里」）；
    desktop/shell/README.md 只在文末追加「打包后的路径」一节（开发态与打包态的资源位置对照、
    服务程序位置）。"""
    installer = _installer_read("README.md")
    for needle in (
        "npm --prefix ../web ci", "npm --prefix ../web run build", "npm --prefix ../shell ci",
        "npm ci", "test", "build", "verify",
        "Themis Tally Setup 1.0.0.exe", "win-unpacked", "Themis Tally.exe",
        "app.asar", "web", "service",
        "electron-fuses", "--app",
        "首次启动",
        "desktop/installer/.gitignore", "忽略 `build/`", "desktop/installer/build/",
    ):
        assert needle in installer, f"desktop/installer/README.md 要写到 {needle}"
    shell_readme = _shell_read("README.md")
    head = shell_readme.find("## 打包后的路径")
    assert head >= 0, "desktop/shell/README.md 要追加「## 打包后的路径」一节"
    sec_head = shell_readme.find("## 安全设置")
    assert sec_head >= 0, "「## 安全设置」一节要还在（文末追加不动既有段落）"
    assert head > sec_head, "「## 打包后的路径」是文末追加的一节"
    nxt = shell_readme.find("\n## ", head + 5)
    section = shell_readme[head:nxt if nxt > 0 else len(shell_readme)]
    for needle in ("开发态", "打包态", "web", "themis-ui.exe"):
        assert needle in section, f"「打包后的路径」一节要写到 {needle}"


# ---------------------------------------------------------------------------
# P 系列：探针（node --test，被测模块只在探针里 require；行为断言都在探针里）
# ---------------------------------------------------------------------------

PROBE_PATHS = r'''
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const paths = require("@SHELL@/src/paths.js");

test("导出形状：有 shellAssetsRoot 与 serviceProgramPath 两个函数（D06/D07）", () => {
  assert.equal(typeof paths.shellAssetsRoot, "function", "shellAssetsRoot 必须是函数");
  assert.equal(typeof paths.serviceProgramPath, "function", "serviceProgramPath 必须是函数");
});

test("shellAssetsRoot 开发态：与 path.join(__dirname, \"..\", \"web\", \"dist\") 逐字相同（D06）", () => {
  const dirnames = [
    "C:\\app\\resources\\app.asar",
    "D:\\x y\\desktop\\shell",
    "/opt/themis/shell",
  ];
  for (const dirname of dirnames) {
    const got = paths.shellAssetsRoot({ isPackaged: false, resourcesPath: "C:\\res", dirname });
    assert.equal(got, path.join(dirname, "..", "web", "dist"), "dirname=" + dirname);
  }
  const shellReal = path.resolve("@SHELL@");
  assert.equal(
    paths.shellAssetsRoot({ isPackaged: false, resourcesPath: "R:\\res", dirname: shellReal }),
    path.join(shellReal, "..", "web", "dist"),
    "真实的 desktop/shell 目录也要等价（开发态一个字节都不变）",
  );
});

test("isPackaged 缺省 / 假值 → 开发态那一支（D06）", () => {
  const got = paths.shellAssetsRoot({ resourcesPath: "C:\\res", dirname: "D:\\sh" });
  assert.equal(got, path.join("D:\\sh", "..", "web", "dist"));
});

test("shellAssetsRoot 打包态：process.resourcesPath 下的 web（不进 asar）（D02）", () => {
  const res = "C:\\Program Files\\Themis Tally\\resources";
  const got = paths.shellAssetsRoot({ isPackaged: true, resourcesPath: res, dirname: "C:\\anywhere" });
  assert.equal(got, path.join(res, "web"));
});

test("serviceProgramPath：打包态 service/themis-ui.exe；开发态空串（D07）", () => {
  const res = "C:\\Program Files\\Themis Tally\\resources";
  assert.equal(
    paths.serviceProgramPath({ isPackaged: true, resourcesPath: res }),
    path.join(res, "service", "themis-ui.exe"),
  );
  assert.equal(paths.serviceProgramPath({ isPackaged: false, resourcesPath: res }), "");
  assert.equal(paths.serviceProgramPath({ resourcesPath: res }), "");
});
'''


def test_p01_paths_probe():
    """P01 / D06、D02、D07：paths.js 真跑——开发态返回值与原式
    path.join(__dirname, "..", "web", "dist") 逐字相同（含真实 shell 目录与带空格/正斜杠的输入），
    打包态返回 resourcesPath/web；serviceProgramPath 打包态 service/themis-ui.exe、开发态空串。"""
    _expect_probe_pass("t068-paths", PROBE_PATHS)


PROBE_SERVICE = r'''
const test = require("node:test");
const assert = require("node:assert/strict");
const svc = require("@SHELL@/src/service.js");

test("导出形状：既有三项之外加 packagedServiceCommand 与 serviceEnv（D07）", () => {
  for (const name of ["serviceCommand", "startService", "stopService", "packagedServiceCommand", "serviceEnv"]) {
    assert.equal(typeof svc[name], "function", name + " 必须是函数");
  }
});

test("packagedServiceCommand：[exe, --pyargs-b64, base64]，解回恰好 8 个键、键序照合同（D07）", () => {
  const exe = "C:\\Program Files\\Themis Tally\\resources\\service\\themis-ui.exe";
  const cmd = svc.packagedServiceCommand({
    exe,
    python: "C:\\Users\\u\\py\\python.exe",
    kernel: "C:\\fake kit\\scripts\\pi_dispatch.py",
    repo: "C:\\repos\\demo repo",
    assets: "C:\\Program Files\\Themis Tally\\resources\\web",
    transcripts: ["C:\\t1", "C:\\t two"],
  });
  assert.ok(Array.isArray(cmd), "命令是参数数组（路径带空格不经 shell 拼字符串）");
  assert.equal(cmd.length, 3, "命令恰好三段：exe、--pyargs-b64、base64");
  assert.equal(cmd[0], exe);
  assert.equal(cmd[1], "--pyargs-b64");
  const decoded = JSON.parse(Buffer.from(cmd[2], "base64").toString("utf8"));
  assert.deepEqual(Object.keys(decoded), [
    "command", "repo", "desktop", "assets", "transcript", "idle_timeout", "python", "kernel",
  ]);
  assert.deepEqual(decoded.command, ["ui"]);
  assert.equal(decoded.repo, "C:\\repos\\demo repo");
  assert.equal(decoded.desktop, true);
  assert.equal(decoded.assets, "C:\\Program Files\\Themis Tally\\resources\\web");
  assert.deepEqual(decoded.transcript, ["C:\\t1", "C:\\t two"]);
  assert.equal(decoded.idle_timeout, null);
  assert.equal(decoded.python, "C:\\Users\\u\\py\\python.exe");
  assert.equal(decoded.kernel, "C:\\fake kit\\scripts\\pi_dispatch.py");
});

test("packagedServiceCommand：transcripts 未给 → transcript 是 []；base64 能解回（D07）", () => {
  const cmd = svc.packagedServiceCommand({
    exe: "E:\\a b\\themis-ui.exe",
    python: "py",
    kernel: "k",
    repo: "r",
    assets: "a",
  });
  const decoded = JSON.parse(Buffer.from(cmd[2], "base64").toString("utf8"));
  assert.deepEqual(decoded.transcript, []);
  assert.equal(decoded.idle_timeout, null);
  assert.equal(decoded.desktop, true);
});

test("serviceEnv：六个变量按大写比较换名成 THEMIS_PARENT_ 前缀、原名保留大小写（D08）", () => {
  const out = svc.serviceEnv({
    BUN_OPTIONS: "--preload x",
    BUN_INSPECT_CONNECT_TO: "ws://x",
    PATH_LIKE_KEEP: "keep-me",
    node_path: "np",
    bun_inspect: "brk",
    bun_inspect_notify: "n",
    UNRELATED: "u",
  });
  assert.ok(!("BUN_OPTIONS" in out), "原名 BUN_OPTIONS 不再交给服务进程");
  assert.equal(out["THEMIS_PARENT_BUN_OPTIONS"], "--preload x");
  assert.ok(!("BUN_INSPECT_CONNECT_TO" in out));
  assert.equal(out["THEMIS_PARENT_BUN_INSPECT_CONNECT_TO"], "ws://x");
  assert.ok(!("node_path" in out), "小写的 node_path 也要按大写比较换名");
  assert.equal(out["THEMIS_PARENT_node_path"], "np");
  assert.ok(!("bun_inspect" in out));
  assert.equal(out["THEMIS_PARENT_bun_inspect"], "brk");
  assert.ok(!("bun_inspect_notify" in out));
  assert.equal(out["THEMIS_PARENT_bun_inspect_notify"], "n");
  assert.equal(out.PATH_LIKE_KEEP, "keep-me", "名单外的变量原样带过去");
  assert.equal(out.UNRELATED, "u");
});

test("serviceEnv：THEMIS_PARENT_NAMES 是换过的原名的逗号清单（D08）", () => {
  const out = svc.serviceEnv({ BUN_OPTIONS: "1", NODE_OPTIONS: "2", NODE_PATH: "3" });
  const names = String(out.THEMIS_PARENT_NAMES).split(",");
  assert.deepEqual(names.slice().sort(), ["BUN_OPTIONS", "NODE_OPTIONS", "NODE_PATH"].sort());
  const lower = svc.serviceEnv({ node_options: "x" });
  assert.equal(lower["THEMIS_PARENT_node_options"], "x");
  assert.equal(String(lower.THEMIS_PARENT_NAMES), "node_options", "名单记的是原名（含大小写）");
});

test("serviceEnv：没有可换名的变量 → 不设 THEMIS_PARENT_NAMES（照 handoff_env）（D08）", () => {
  const out = svc.serviceEnv({ A: "1", B: "2" });
  assert.ok(!("THEMIS_PARENT_NAMES" in out));
});

test("serviceEnv：Windows 下另设 NoDefaultCurrentDirectoryInExePath=1；BUN_BE_BUN 删掉（D08）", () => {
  const out = svc.serviceEnv({ BUN_BE_BUN: "1", KEEP: "k" });
  assert.ok(!("BUN_BE_BUN" in out), "BUN_BE_BUN 会让编出的程序表现成 bun CLI，必须删");
  assert.equal(out.KEEP, "k");
  if (process.platform === "win32") {
    assert.equal(out.NoDefaultCurrentDirectoryInExePath, "1");
  } else {
    assert.ok(!("NoDefaultCurrentDirectoryInExePath" in out), "非 Windows 不设");
  }
});
'''


def test_p02_service_probe():
    """P02 / D07、D08：packagedServiceCommand 与 serviceEnv 真跑——base64 解回逐键比对（恰好 8 键、
    键序、值）、transcripts 缺省、六个换名变量按大写比较、THEMIS_PARENT_NAMES 的内容与缺省、
    Windows 守卫、BUN_BE_BUN 删除。"""
    _expect_probe_pass("t068-service", PROBE_SERVICE)


PROBE_SHELLAPI = r'''
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createShellApi } = require("@SHELL@/src/shellapi.js");
const { createSettingsStore, DEFAULT_SETTINGS } = require("@SHELL@/src/settings.js");
const { serviceCommand } = require("@SHELL@/src/service.js");

const ASSETS = "C:\\Program Files\\Themis Tally\\resources\\web";
const SERVICE_EXE = "C:\\Program Files\\Themis Tally\\resources\\service\\themis-ui.exe";
const PYTHON = "/auto/python.exe";
const KIT = "C:\\fake kit";

// 照 tests/shellapi.test.js 的写法：真实 settings 存进临时目录，probe 与服务控制器全用假的。
// 服务控制器按引用记录（不深拷贝），env 的身份（是不是 process.env 本体）才看得到。
function harness(serviceExe) {
  const b = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t068-api-")));
  const userData = path.join(b, "userData");
  fs.mkdirSync(userData);
  const store = createSettingsStore({ dir: userData });
  const repoDir = path.join(b, "demo repo");
  fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  fs.mkdirSync(path.join(repoDir, ".agent"), { recursive: true });
  const logs = path.join(b, "logs");
  fs.mkdirSync(logs, { recursive: true });
  const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  s.repos = [{ id: "beta", name: "demo repo", path: repoDir, lastOpened: null }];
  s.currentRepo = "beta";
  s.transcriptDirs = [{ id: "dir", path: logs }];
  s.kitPath = KIT;
  store.save(s);
  const started = [];
  const ctl = {
    start(arg) { started.push(arg); return Promise.resolve({ ok: true, value: null }); },
    stop() { return Promise.resolve({ exited: true, code: 0, signal: null }); },
    abort() { return Promise.resolve(); },
    state: () => ({ kind: "idle" }),
    subscribe: () => () => {},
  };
  const probe = {
    async probePython() { return { ok: true, version: "3.12.9", path: PYTHON }; },
    async probeKit() { return { ok: true, version: "2.12.0" }; },
    async detectPython() { return { status: "ok", source: "auto", path: PYTHON, version: "3.13.1" }; },
    async detectKit() { return { status: "missing", source: "repo", path: "", version: "" }; },
  };
  const api = createShellApi({
    store,
    service: ctl,
    assets: ASSETS,
    chooseDirectory: async () => null,
    chooseFile: async () => null,
    confirmExternal: async () => true,
    openExternal: async () => {},
    appVersion: "9.9.9",
    probe,
    serviceExe,
  });
  return { api, started, repoDir, logs };
}

test("未注入 serviceExe：命令与 serviceCommand 输出逐字相同、env 就是 process.env（D07）", async () => {
  const h = harness(undefined);
  const envelope = await h.api.startService("beta");
  assert.deepEqual(envelope, { ok: true, value: null });
  assert.equal(h.started.length, 1, "控制器被调了一次");
  const arg = h.started[0];
  assert.equal(arg.repo, "beta");
  assert.deepEqual(arg.command, serviceCommand({
    python: [PYTHON],
    kit: KIT,
    repo: h.repoDir,
    assets: ASSETS,
    transcripts: [h.logs],
  }), "开发态的命令与原来的 serviceCommand 逐字相同");
  assert.equal(arg.env, process.env, "开发态的 env 逐字是 process.env（一个字节都不变）");
});

test("注入 serviceExe：命令是 [exe, --pyargs-b64, pyargs]、env 走 serviceEnv（D07/D08）", async () => {
  process.env.BUN_OPTIONS = "probe-bunopts";
  process.env.NODE_PATH = "probe-nodepath";
  process.env.BUN_BE_BUN = "1";
  try {
    const h = harness(SERVICE_EXE);
    const envelope = await h.api.startService("beta");
    assert.deepEqual(envelope, { ok: true, value: null });
    assert.equal(h.started.length, 1);
    const arg = h.started[0];
    assert.equal(arg.repo, "beta");
    assert.ok(Array.isArray(arg.command), "命令是参数数组");
    assert.equal(arg.command[0], SERVICE_EXE);
    assert.equal(arg.command[1], "--pyargs-b64");
    const decoded = JSON.parse(Buffer.from(arg.command[2], "base64").toString("utf8"));
    assert.deepEqual(Object.keys(decoded), [
      "command", "repo", "desktop", "assets", "transcript", "idle_timeout", "python", "kernel",
    ]);
    assert.deepEqual(decoded.command, ["ui"]);
    assert.equal(decoded.repo, h.repoDir);
    assert.equal(decoded.desktop, true);
    assert.equal(decoded.assets, ASSETS, "assets 是外壳的资源根（打包态的 web 根）");
    assert.deepEqual(decoded.transcript, [h.logs]);
    assert.equal(decoded.idle_timeout, null);
    assert.equal(decoded.python, PYTHON);
    assert.equal(decoded.kernel, path.join(KIT, "scripts", "pi_dispatch.py"), "kernel 指向 kit 的 scripts/pi_dispatch.py");
    assert.notEqual(arg.env, process.env, "打包态的 env 是 serviceEnv 加工过的新对象");
    assert.equal(arg.env.BUN_OPTIONS, undefined, "BUN_OPTIONS 换名后不再以原名出现");
    assert.equal(arg.env["THEMIS_PARENT_BUN_OPTIONS"], "probe-bunopts");
    assert.equal(arg.env.NODE_PATH, undefined);
    assert.equal(arg.env["THEMIS_PARENT_NODE_PATH"], "probe-nodepath");
    assert.deepEqual(String(arg.env.THEMIS_PARENT_NAMES).split(",").filter((n) => n === "BUN_OPTIONS" || n === "NODE_PATH").sort(),
      ["BUN_OPTIONS", "NODE_PATH"].sort(), "换过的原名进了名单");
    assert.equal(arg.env.BUN_BE_BUN, undefined, "外壳起服务前删掉 BUN_BE_BUN");
    if (process.platform === "win32") {
      assert.equal(arg.env.NoDefaultCurrentDirectoryInExePath, "1");
    }
  } finally {
    delete process.env.BUN_OPTIONS;
    delete process.env.NODE_PATH;
    delete process.env.BUN_BE_BUN;
  }
});

test("serviceExe 空串 = 没注入：仍走 serviceCommand 那条路（D07）", async () => {
  const h = harness("");
  const envelope = await h.api.startService("beta");
  assert.deepEqual(envelope, { ok: true, value: null });
  const arg = h.started[0];
  assert.equal(arg.command[0], PYTHON, "开发态命令第一段还是 Python 解释器");
  assert.equal(arg.env, process.env);
});
'''


def test_p03_shellapi_probe():
    """P03 / D07、D08：shellapi 真跑——注入 serviceExe 后 startService 交给控制器的命令是
    [exe, --pyargs-b64, pyargs]（解码逐键比对，kernel 是 kit 的 scripts/pi_dispatch.py）、env 经
    serviceEnv（换名生效、BUN_BE_BUN 删除）；不注入或注入空串时命令与 serviceCommand 输出逐字
    相同、env 就是 process.env 本体。"""
    _expect_probe_pass("t068-shellapi", PROBE_SHELLAPI)
