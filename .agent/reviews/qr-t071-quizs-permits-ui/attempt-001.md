# REVIEW：qr-t071-quizs-permits-ui v1 · attempt-001

Verdict: BLOCKED

> 这是执行端迁 Quizs 阶段 F 的**回放**：合同逐字照搬已由 pi 完成并集成的 `t071-quizs-permits-ui.v1`（同一基线、同一范围与检查），只把执行模型行换成 `role:execution`（绑在 quizs-step-high：quizs / stepfun / step-5-preview / high）。本 attempt 没有产出候选：载体 Quizs 在第 13 次请求之后以 POLICY 结束了回合（见下）。阻塞在载体，不在合同与执行模型；Quizs 修好（M17）之后用同一版本再派一个 attempt。

<!-- review-draft 生成（2026-11-24T07:32:55Z，调度工具 2.12.0）：事实取自 .agent/runs/qr-t071-quizs-permits-ui/attempt-001；判断处由规划端填写。 -->

## 基本信息
- 基线：`7a303155746ba60cd32bc570be0ea5ad3530a6c3`
- 候选树：`23d9a8fa00ac33648d44a17789544ca0ee991178`（补丁往返校验通过；无改动）
- 要求的执行模型：stepfun/step-5-preview · thinking high
- 实际模型：stepfun/step-5-preview；providerThinkingLevel：未回报
- 运行（quizs）：退出码 6 · 用时 157.018 s / 上限 3600 s · 正常结束 · 工具错误 0
- quizs：退出码 6 · stop_reason POLICY_DENIED · 错误 POLICY · 取消来源 无 · 到了截止：否（截止 1795508717995 毫秒）
- quizs 的思考档位：要求 high · 映射 high · 生效 未回报 · 物理请求 14 次 · 用量不明的请求 14 次
- quizs 的退回：被拒的调用 无 · 执行报告 schema 退回 无 · 格式退回 0 次
- 工作区隔离：restored（来源 result）· 结束时请求在途：否
- token：输入 75771 · 输出 7403 · 缓存读 564480 · 缓存写 0；费用 unknown（unknown）
- 复审者：规划/验收会话（Claude Code，claude-opus-5-5）。没有候选，不做 check、变异与独立复审

## 门禁

| 门禁 | 结果 | 说明 |
|---|---|---|
| G0 输入一致 | passed | 工具：通过 |
| G1 执行完整 | failed | 工具：不通过；quizs 退出码 6（POLICY_DENIED）；执行报告 missing |
| G2 范围合规 | passed | 工具：通过（无改动） |
| G3 行为正确 | failed | 没有候选：回合在任何编辑之前结束 |
| G4 回归检查 | failed | 工具：不通过；没有候选，没有跑检查 |
| G5 质量复审 | 不适用 | 没有候选 |
| G6 可集成 | passed | 工具：通过（空补丁） |

## DoD 映射

| DoD | 结果 | 证据 | 说明 |
|---|---|---|---|
| D01 | not done | 无候选 | 服务透传用例 |
| D02 | not done | 无候选 | 前端类型 |
| D03 | not done | 无候选 | 纯函数 `livePermits` |
| D04 | not done | 无候选 | Quizs 区块 live 表七列 |
| D05 | not done | 无候选 | 前端两处测试 |
| D06 | not done | 无候选 | 旧门禁两处改法 |
| D07 | not done | 无候选 | 既有测试不删不弱化 |
| D08 | done（空） | scope（越界 0） | 没有任何修改 |
| D09 | not done | 执行报告 missing | 回合被载体结束，来不及写报告 |

## 范围与质量
- 越界与警告：越界 0、警告 0
- 测试可信度：不适用（没有候选）
- 变异检查：不适用
- 兼容性与残余风险：无改动，无风险
- 执行器自述与证据是否一致：没有执行报告（回合被载体结束）
- **停止原因（只读事件里的结构字段与码，没有读参数与回复原文）**：13 次请求都在读与查找（read 14、grep 6、bash 2，全部 completed），第 14 次请求的回复里有一个名为 `gash` 的工具调用（`result.error_details.tool_name`，多半是 bash 或 grep 的笔误）。Quizs 工作区工具面的 `preflightWorktree`（`ts/packages/quizs/tools/src/worktree-tools.ts` 约 123 行）对不在授权清单里的工具名直接抛 `POLICY`、退出码 6，整个回合结束；注释写明未授权工具名与路径形式的 POLICY“永远不可恢复”。同一工具面上被拒的命令（COMMAND_DENIED）已经能在 `--max-command-denials`（调度器给执行端传 12）以内整批退回、反馈给模型重来。

## 结论理由
回合在任何编辑之前被载体以 POLICY 结束，没有候选可验：BLOCKED，分类 INFRA_FAILURE（执行环境/载体的问题，不计入代码失败）。设计文档对未授权调用的要求是“零执行”（TQ-20-N01：拒绝、零副作用），并不要求结束回合；一次笔误就让一个可能长达一小时的执行作废，是执行端迁 Quizs 之前必须修的硬伤。

## 后续动作
- 需要修正的具体差异（REVISE）：无（合同不用改）
- 待决的业务或环境问题（BLOCKED / ESCALATE）：Quizs M17（规划端已交出）：工作区工具面上未授权的工具名与路径形式被拒（如 `./a/b`）改成在命令拒绝的同一上限内整批零执行退回、反馈给模型，超过上限仍按 POLICY 退出码 6 结束；上限为 0 时行为不变。M17 合进 Quizs 主检出、stepfun 重新认证之后，用同一版本 `qr-t071-quizs-permits-ui.v1` 再派一个 attempt（预算：3 次、累计 10800 秒，本次用掉 1 次、157 秒）
- 本 attempt 不集成；verdict 之后 cleanup worktree
- 人工介入：10 分钟（定位停止原因、核对设计文档）
