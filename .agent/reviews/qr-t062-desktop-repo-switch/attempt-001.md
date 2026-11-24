# REVIEW：qr-t062-desktop-repo-switch v1 · attempt-001

Verdict: PASS

> 这是执行端迁 Quizs 阶段 F 的**回放**：合同逐字照搬已由 pi 完成并集成的 `t062-desktop-repo-switch.v1`（同一基线、同一范围与检查），只把执行模型行换成 `role:execution`（绑在 quizs-step-high：quizs / stepfun / step-5-preview / high）。结论评的是候选是否满足合同，**不集成**：原合同的改动早已由 pi 的 attempt 集成为 `87184975`，本 attempt 验收后 mark SUPERSEDED。

<!-- review-draft 生成（2026-11-24T07:23:52Z，调度工具 2.12.0）：事实取自 .agent/runs/qr-t062-desktop-repo-switch/attempt-001；标着“待填”的地方是复审判断，全部填完 verdict 才收。
     Verdict 行只能写一个结论，并与 verdict 命令的 --verdict 一致。 -->

## 基本信息
- 基线：`e0182938055dc050f83a2748cb9be2c9f0cb25cc`
- 候选树：`aa112872bb94b2a2f957e11d6ddd1c892292a2f5`（补丁往返校验通过；4 files changed, 684 insertions(+), 13 deletions(-)）
- 要求的执行模型：stepfun/step-5-preview · thinking high
- 实际模型：stepfun/step-5-preview；providerThinkingLevel：未回报
- 运行（quizs）：退出码 0 · 用时 2324.101 s / 上限 3000 s · 正常结束 · 工具错误 5
- quizs：退出码 0 · stop_reason COMPLETED · 错误 无 · 取消来源 无 · 到了截止：否（截止 1795504399620 毫秒）
- quizs 的思考档位：要求 high · 映射 high · 生效 未回报 · 物理请求 89 次 · 用量不明的请求 89 次
- quizs 的退回：被拒的调用 COMMAND_DENIED 2、BATCH_REJECTED 1、ARGUMENT_SCHEMA 2 · 执行报告 schema 退回 无 · 格式退回 0 次
- 工作区隔离：restored（来源 result）· 结束时请求在途：否
- token：输入 237693 · 输出 72294 · 缓存读 11456256 · 缓存写 0；费用 unknown（unknown）
- 复审者：规划/验收会话（Claude Code，claude-opus-5-5）。回放不集成，没有另做独立复审与变异：本轮要比的是执行端在 Quizs 上的过程与交付，验收标准就是原合同的检查（G01 是门禁端当时写的 oracle）

## 门禁

| 门禁 | 结果 | 说明 |
|---|---|---|
| G0 输入一致 | passed | 工具：通过 |
| G1 执行完整 | passed | 工具：通过；提供商未回报思考级别：只能确认请求的级别（high） |
| G2 范围合规 | passed | 工具：通过 |
| G3 行为正确 | passed | 工具：通过；G01（门禁端的 oracle，钉住 D01–D06）在干净副本上通过；`hostRepos.ts` 读过：三件套只经 `window.themisHost` 读、同步抛与 promise 拒绝分开收敛、reason 原样回 |
| G4 回归检查 | passed | 工具：通过；检查记录：checks/01（fresh，2/2 通过）；检查在干净副本（基线 + 候选补丁 + setup）上运行 |
| G5 质量复审 | passed | 工具：通过；唯一删掉的断言是合同第五步点名推翻的 T034 `PROBE_SHELL` 真实模式用例（`:1014` 的「第二阶段接入」），改法与 5.1–5.3 三处逐条一致，其余一字未动 |
| G6 可集成 | passed | 工具：通过 |

## DoD 映射

| DoD | 结果 | 证据 | 说明 |
|---|---|---|---|
| D01 | done | G01 passed、R01 passed | 真实模式的仓库菜单按清单顺序列出全部仓库（`current` 那项 `aria-checked="true"`），[添加仓库…] 可点且不带「第二阶段接入」；目的：用户看得见设置里有哪些仓库、当前是哪个，添加入口不再被「第二阶段接入」挡住 |
| D02 | done | G01 passed、R01 passed | 宿主不可用或清单拿不到时，菜单退回只列 `repoName` 一项 + 一个禁用的 [添加仓库…]（不带 trailing）；目的：没有宿主能力时界面不空、也不假装能添加 |
| D03 | done | G01 passed | 切到别的仓库前弹「切换仓库」确认框（标题、正文、[取消]/[切换] 逐字）；点 [取消] 不调 `switchRepo`、什么都不变；目的：切换会停掉当前仓库的服务，必须由用户点头 |
| D04 | done | G01 passed | 点 [切换] 调 `switchRepo(id)` 恰好一次、期间显示「正在切换…」；失败时框内 `role="alert"` 显示 `reason` 原文、框不关；目的：切换要么真发生、要么把原因留在用户眼前 |
| D05 | done | G01 passed | 点 [添加仓库…] 调 `addRepo` 恰好一次；成功后重读清单，新 `id` 不是当前仓库时再弹一次确认框；被拒（`not-git` / `no-agent` 等）时框内 `role="alert"` 显示 `reason` 原文；目的：新加的仓库不会悄悄成为当前仓库，拒绝的原因看得见 |
| D06 | done | G01 passed、R01 passed、复审 | `hostRepos.ts` 是 `themisHost` 的唯一读取点，不 `declare global`、不 import api；新文件与改动文件里没有系统对话框 / 系统通知 / `openExternal` / `showItemInFolder` / `ipcMain.on` / `ipcRenderer.send` / T007 注入词 / `role="status"` / 内联 style / 十六进制颜色；目的：前端的取数只有一个入口，静态守卫不误红 |
| D07 | done | R01 passed | 夹具模式的菜单与 `addRepoItem` 字面量逐字不变（T034 `S05`、T006 夹具断言照旧绿）；T034 `PROBE_SHELL` 的真实模式用例按合同改写、其余照旧；目的：夹具演示与旧断言不被本片推翻 |
| D08 | done | scope（越界 0） | 所有修改都在允许集合内 |
| D09 | done | 复审 | 没有删除、跳过或弱化既有测试 |

## 范围与质量
- 越界与警告：越界 0、警告 0
- 测试可信度：验收靠门禁端的 G01（基线上红，hub 当时已证）与 60 个门禁文件的 R01；执行端另写的 `desktop/web/tests/live-repos.test.tsx` 是合同“前端测试验收要点”逐条的用例，没有 skip。T034 的改写只动合同点名的三处
- 变异检查：没有记录（中高风险任务要做一轮，见 review-pi/mutation-check.md）
- 兼容性与残余风险：不集成，无残余风险。与 pi 的候选（`87184975`）同样改这四个文件、补丁量相近（+684/−13 对 +626/−14）
- 执行器自述与证据是否一致：一致。四条自定解读都在合同允许的范围内（等清单用自带轮询而不动 import 行；「添加仓库」框不加未要求的底栏按钮；退回项 id 不带 repo: 前缀所以不弹框；promise 拒绝与同步抛同归 internal）。限制里写明 R01 只跑了相关的 9 个门禁与 desktop/web 全量、执行端跑过 npm ci（锁文件未动）——验收端 fresh 的 R01 全量通过
- Quizs 上的过程（与 pi 的 t062 a001 对照）：用时 2324 秒对 1307 秒；请求 89 次对 40 次；工具调用 109 次对 56 次（多出的是 grep 21、find 8、ls 3 与更碎的 edit 9 次；pi 用 bash 一条命令查找）；被退回 4 批（COMMAND_DENIED 2、bash 参数写成 command 字符串的 ARGUMENT_SCHEMA 2）；input/output/cacheRead 238k/72k/11.46M 对 162k/97k/3.70M，按价目约 7.1 元对 4.4 元。等模型 1690 秒、工具与命令 632 秒
  - 执行报告：json_ok（executor_status completed）
  - 合同矛盾：无
  - 自定解读（4，原文）：
    - {"quote": "合同第五步 5.2：「点开菜单，等清单到达（等到 menuitemradio 变成两项）再断言」；同时「只许动下面这三处，其余一字不动」（PROBE_SHELL 的 import 行不在其列）", "adopted": "在新的 it( 块里用自带轮询等清单：for (let i = 0; i < 200 && radios(container).length < 2; i += 1) { await new Promise((resolve) => { setTimeout(resolve, 10); }); }，不改 PROBE_SHELL 的 import 行、不引 act。", "reason": "清单是异步到的，必须等；而给探针加 act 需要动 import 行，那是合同禁止的第四处改动。轮询在 T034 门禁实跑通过（P6 探针绿），且不依赖任何新导入。"}
    - {"quote": "合同第三节：「回别的 {ok:false, reason}…框开着，标题『添加仓库』，框内用 role=\\\"alert\\\" 的元素显示 reason 原文」", "adopted": "「添加仓库」框只渲染 Banner（有 reason 时），不设底栏按钮，靠对话框头部的关闭钮与 Esc 关闭。", "reason": "合同没有规定这个框的底栏；最小实现即可满足「框开着 + reason 原文」，不额外加未要求的按钮。"}
    - {"quote": "合同第二节：「真实模式拿不到清单时…一项 {kind:'radio', id: repoName, …}」与第三节：「选中一个仓库项（id 以 repo: 开头）：弹确认框」", "adopted": "退回形状那一项的 id 就是 repoName（不带 repo: 前缀），点它什么都不做（只关菜单）；只有带 repo: 前缀的真实清单项才弹确认框。", "reason": "合同对退回项写死了 id 是仓库名，又只让 repo: 前缀的项弹框；两条同时遵守的唯一读法就是这样，门禁探针也只点了禁用项与清单项。"}
    - {"quote": "合同第一节：hostSwitchRepo / hostAddRepo 「调用抛错 → {ok:false, reason:'internal'}」（未写 promise 拒绝）；T062 门禁交付信写明这两个的 promise 拒绝「不在门禁里钉」", "adopted": "实现上用 Promise.resolve(...).then(读值, () => internal)，同步抛与 promise 拒绝都归 internal。", "reason": "与 hostListRepos 的「同步抛或 promise 拒绝」口径一致，也不与门禁冲突（门禁只测同步抛）。"}
  - 限制与取舍（2，原文）：
    - R01 是 60 个门禁文件的全量回归，本轮只跑了与本次改动相关的 9 个（T002、T006、T012、T027、T032、T034、T060、T062、T063）加上 desktop/web 全量 npm test / build / check:contract；每个带 npm 流水线的门禁要 40–110s，剩余轮内时间跑不完全量，未跑部分由验收端在固定候选上复跑。
    - 执行端在 desktop/web 下执行了 npm ci 安装 node_modules（package.json 与 package-lock.json 一个字节未动，门禁的摘要核对通过），以便真跑 Vitest 用例与 build；node_modules 与 dist 都被 git 忽略，不进候选补丁。
  - 未决问题：无
  - 事件流里的解读线索：无
- 摘要里的“复审需要关注”（原文）：
  - 新增被 Git 忽略的路径：`.pytest_cache/`
  - 新增被 Git 忽略的路径：`.pytest_cache/.gitignore`
  - 新增被 Git 忽略的路径：`.pytest_cache/CACHEDIR.TAG`
  - 新增被 Git 忽略的路径：`.pytest_cache/README.md`
  - 新增被 Git 忽略的路径：`.pytest_cache/v/`
  - 新增被 Git 忽略的路径：`desktop/web/dist/`
  - 新增被 Git 忽略的路径：`desktop/web/node_modules/`
  - 删除了 1 行含断言的代码（新增 89 行）

## 结论理由
fresh 检查 2/2（G01、R01）通过，范围 0 越界，删掉的唯一断言是合同点名推翻的那一处，执行报告与证据一致：候选满足合同，PASS。执行端在 Quizs 上一次完成，交付与 pi 那次相当；差距在过程（请求多一倍、慢约 1.8 倍、费用约 1.6 倍），记进阶段 F 的对照，三份回放跑完再决定 Quizs 侧要不要改（例如鼓励把互不依赖的读与查找放进同一批）。

## 后续动作
- 需要修正的具体差异（REVISE）：无
- 待决的业务或环境问题（BLOCKED / ESCALATE）：无
- 回放不集成：verdict 之后 `mark SUPERSEDED --ref 87184975…`（原合同由 pi 的 attempt 集成），再 cleanup worktree
- 已授权且可以继续的集成动作：local_branch、merge：`bash scripts/dispatch-pi.sh integrate .agent/runs/qr-t062-desktop-repo-switch/attempt-001`（当前末端上验证后落地）
- 人工介入：15 分钟（读补丁与 t034 改写、过程对照）

## 更正（verdict 之后补记）
- 上面“后续动作”写的 `mark SUPERSEDED` 做不了：调度器的 SUPERSEDED 只收 REVISE、TIMEOUT 这类没单独通过的 attempt，不收 PASS。实际做的是 `mark ABANDONED --ref 87184975… --reason "验收 PASS 但有意不集成"`。worktree 已 cleanup，证据留在 `.agent/runs/qr-t062-desktop-repo-switch/`。
