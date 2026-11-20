# 复审记录：t069-desktop-titlebar-theme-poll attempt-001（七端信箱 hub）

- 合同：t069-desktop-titlebar-theme-poll.v1（base 409f37234680fe9b402aaf577963e49e28baa6b9）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（glm-5.3，思考档位要求 high、生效 未回报；回合 20261120T162514856585Z-2445），终审报告如下

## 终审报告

# T069-7-audit-post 终审报告

## 审过的材料
合同 v1（含 Repository facts/兼容性六处/DoD 13 条）、candidate.patch 与冻结快照中的候选源码、执行概述 summary.md、执行报告 executor-report.md、战后门禁 report 与其存档（whitebox-*.py/.log、mutate-*/mutations.json 及 24 份 M 日志的汇总）、JEV 判断、内核 checks（baseline/01、baseline/02、attempt-001/checks/01 的 checks.json 与各 log）、events-summary.json、scope.json/changes.json、instruction.md。

## 一、候选源码 diff review（先读代码，再看记录）

### useResolvedTheme.ts（新）
- 可用性判据逐字 `typeof window.matchMedia === 'function'`（在 lightMatchMedia() 内，正号字面，符合合同与一审 downstream note）；LIGHT_QUERY 逐字 `(prefers-color-scheme: light)`。
- matchMedia 抛错 try/catch 按暗、返回非对象按不可用、老式 API（无 addEventListener/removeEventListener）按不可用——合同边界三条全覆盖。
- 订阅：query 按 [pref] useMemo、subscribe/getSnapshot 按依赖 useCallback；偏好非 system 时 useMemo 直接 null，一次都不调 matchMedia；useSyncExternalStore 三参（getServerSnapshot=getSnapshot）。首帧即读当前 matches（getSnapshot 直读 query.matches），无过时帧。无特判、无空 catch 掩盖问题（catch 后按合同定义的「不可用→暗」收尾，不是吞错）。
- 全文无 data-theme、无存储、无另三个禁用接口、无 role=status、无十六进制/颜色函数（T006 D14 的 W4 同查，V03 实测绿）。

### TitleBar.tsx
- 引入去掉 MonitorIcon（其余四图标不动）；`const resolvedTheme = useResolvedTheme(theme);`（传偏好 prop，非写死 'system'）；label/图标两个三目按实际生效主题取；themeItems 三行、IconButton 调用（label=主题：…，未另传 tooltip）、props 与 App.tsx 均未动。全文 grep `matchMedia|data-theme|MonitorIcon|monitor` 零命中（含注释）。

### common-readers.ts
- pollJob：非 200 分支照旧 → `const isJobBody = typeof body === 'object' && body !== null && typeof body.state === 'string';`（三个片段逐字、写在 pollJob 函数体内）→ 非法立即 `resolve(failureEnvelope(command, [INVALID_JOB_BODY]))` 并 return → `const state = body.state;`（String() 退场）→ 非终态 1000 毫秒再查、终态交回 envelope/四句旧文案全部照旧。
- INVALID_JOB_BODY 模块内常量、不导出、字面恰一处且不在 export 行；两个 export 未动（t059 S01 逐字查，V03 绿）；新注释半句「200 的正文不是作业对象也立即停（不是暂时的，再查也还是同一份不合法正文）」不含 T059 任一禁字（FORBIDDEN_WORDS/CALLS、网络整词、井号十六进制、颜色函数、BAD_ENTRY_FRAGMENTS 逐表核对，且 V03 全文扫描实测绿）。

### 两份旧门禁与包内测试
- t006：:1440 期望改「主题：暗」（checked: 0 等其余三字段不动）、:1561 改 ['跟随系统','moon']、D14 豁免——`source_rule_problems` 按 FORBIDDEN_CALLS 每名每文件最多 append 一条，过滤精确串 `{label}：不能用 matchMedia` 即恰豁免一条，结构上不可能多滤；source_rule_problems 本身未改（:4239 自检随 V03/R01 通过）；两条 docstring 新口径含「站主 2026-11-20 为 T069 放开」。
- t012 :3088 只改期望值（'主题：跟随系统'→'主题：暗'），同用例 data-theme=system、checkedTheme、saveSettings 断言与用例结构一字未动（diff 与快照原文双重核对），过渡用例未退役。
- shell-titlebar.test.tsx :61/:70 按合同第 5 处写死改；live-readers.test.ts 只在既有 describe 内追加 3 条（null/无 state/state=5），既有用例未动（「删除 2 行含断言代码」即被替换的期望行与 themeIcon 三目，均属合同钉死的兼容改动）。
- shell-resolved-theme.test.tsx：vi.stubGlobal 装假 matchMedia + afterEach vi.unstubAllGlobals，10 条用例覆盖合同 D09 全部情形（亮/暗/切换/改偏好退订/卸载/全程不订阅/首帧/同偏好不重订/无 matchMedia/抛错/老式 API），无 skip/only/todo。测试测真实实现（渲染真 TitleBar、断言 outerHTML 与单渲染参照图标逐字节相等），无 mock 业务逻辑。

## 二、范围（D12）
scope.json/changes.json：恰 2 新 + 6 改，全部 in_scope，violations 空；未提交（head_after=基线）。禁改文件（theme.ts/App.tsx/frame.tsx/tokens.css/vite.config.ts/package*.json/shellpages/**/t069 门禁）零触碰。依赖未动。

## 三、检查与门禁记录核对（全绿≠对，逐条看了红的绿的是什么）
- 基线（baseline/02）：V01/V02/V03/R01 绿、**G01 红**，且红全是行为性 AssertionError（useResolvedTheme.ts 不存在、MonitorIcon 仍被引用、判据片段缺失、:1440/:3088 旧期望在位、探针因缺 T069 标记未调 npm）——非环境红、非空心基线。
- 候选（checks/01，内核独立跑）：V01 退出码 0（Test Files 146 passed / Tests 1453 passed，与执行自述逐字一致）、V02 退出码 0（tsc --noEmit && vite build，✓ built in）、V03 152 passed、G01 10 passed、**R01 全量 1256 passed in 1136s**——D11 的「执行端只跑子集」由内核全量补齐，不再是遗留。covers_all_required=true、all_required_passed=true、候选文件未被检查改动。
- 变异（内核 mutate）：24/24 caught、0 missed、0 error、0 skipped，files_left_modified 空（树还原），baseline 白盒 6 passed 复跑绿。M01–M11 打钩子（含 M10/M15 专打 import 接线）、M12–M15 打 TitleBar、M16–M22 打 pollJob（判据/文案/return 退场/终态文案/500ms/2000ms/201）、M23/M24 打两份旧门禁的豁免键与期望——每条都对应合同钉死的行为，无凑数变异。无「等价变异」声明（expected_missed=0、decisions=null）、无「没法变异」的改动文件声明（not_run 空），无需裁定项。三个未被变异的改动文件都是测试文件，其改动由 V01 实跑 + 门禁探针（不依赖执行端测试文件的独立白盒探针）双重覆盖，判定为不需变异。
- 白盒文件抽查：W01–W04 的静态断言实体在位（react 引入、三参调用、可用性判据、LIGHT_QUERY、isJobBody 三片段、豁免键逐字、t012 新期望），探针一 12 条/探针二 7 条的行为断言与战报描述一致；变异实测证明这些断言真的咬得住。

## 四、执行自述 vs 内核线索
- events-summary：suspicious_commands=[]、temp_path_uses=[]、outside_worktree_paths=[]、problems=[]、ok=true——自述无临时路径/可疑命令，与内核摘要一致。
- D11 自述「只跑相关子集」与 shell_commands 里四批 pytest 命令吻合，且 DoD 里如实标 not_done（未谎报）。
- 4 条探索性 `cd desktop/web && npx tsc --noEmit | tail -20` 未加 pipefail、退出码被管道掩盖——属迭代期自检（kernel 已标注「以 check 结果为准」）；正式类型检查由内核 V02 独立覆盖（退出码 0），不构成阻塞。
- 执行中自曝并修掉的两处自身缺陷（getSnapshot 漏 light 分支、判据先写成 !== 后改正号）都有检查记录佐证，非为过测试的特判。

## 五、JEV 三条留意的裁定
1) 「自行解读合同 p=0.82」：四处 interpretations 全部披露；两处涉合同钉死字面的裁量经我逐字核对与白盒 W01/W03 断言双重确认保住了正号字面，属合同明示允许的写法选择，非未申报冲突。2) 「自述完成而无证据 p=0.89」：逐条对账后不成立——每个 done 的 DoD 都有内核独立检查或 scope 证据（D01-D10↔V01/V02/V03/G01、D12↔scope.json/changes.json），D11/D13 如实标 not_done；触发疑点应为 D12 的「证据：scope、review」无命令形式，实际有内核产物佐证。3) 「弱化测试 p=0.50」：被改/被删的断言行恰为合同「兼容性」六处写死的替换项，无超范围弱化；G01 在基线红/候选绿证明新门禁有咬合力，变异 24/24 证明断言未被掏空。

## 六、DoD 终审逐项
D01✅（探针一 12 条+V01+t034/t062 门禁）D02✅（10 条新用例+探针一）D03✅（src 内 matchMedia 仅 useResolvedTheme.ts 一处调用；DiffView.tsx 的「不调 matchMedia」是既有注释、文件未改）D04✅（3 条新用例+探针二 5 条）D05✅（t059 S01 逐字扫描绿）D06✅（V01/V02 内核独立）D07✅（六处逐处核对+V03）D08✅（:3088 结构 diff review 确认）D09✅（10+3 条，覆盖面超出合同六情形）D10✅（G01 候选 10 passed/基线红）D11✅（内核全量 R01 1256 passed 补齐）D12✅（scope/changes 核对）D13⏳（仓库外证据，按合同判法留站主落地后真窗口冒烟——不阻塞候选验收，合同明文按「静态门禁+站主冒烟」判）。

## 结论
候选忠实合同、无越界、无弱化、无自述不实、无候选缺陷。结论：通过。唯一遗留 D13 属合同设计内的站主人工验收，已写入下游须知。

Verdict: PASS
