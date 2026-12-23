# P0 解耦日常派发与独立评审，增加 review 模式

Tier: large

[父任务](../../../12-24-lightweight-roadmap/prd.md) · 原方案第 5 项 · 建议首先实施

## Goal

让主会话独立完成日常开发，达到现有评审条件时仍须由独立评审员核验。用同题验证可选派发的成本和收益。

## Requirements

- 在 `cli/args.ts:6` 与 `delegate/toggle.ts:20` 增加 `nonllis delegate review [codex|pi|all]`。沿用用户级、分宿主作用域。保留 `status`、原有 on/off 行为、模型偏好及已有项目配置。
- review 下主会话负责调研、规划、实现和验证。框架不主动派发这四类工作，Pi 受管派发只接受只读 reviewer。Codex 按原生角色边界提供指引。保留显式用户指令、项目约束和宿主权限。
- 与 `workflow.md:55` 的独立评审条件一致。免任务小改和 trivial 逐行自检，normal 按风险触发，large 必审。评审缺失、失败或证据失效时停止提交和收尾。修复后复验、独立复审。
- 在 `extensions/nonllis/close-evidence.ts:222` 及两端统一识别模式，不能用自检替代必需评审。保持一次 close 与中断恢复。评审身份和原始结论仍由主会话核对。

## Acceptance Criteria

- [x] 隔离测试覆盖 on、review、off 的切换、查询、重复设置、宿主隔离和旧版升级。配置冲突或不可读时告警并保留必需评审，既有偏好不变。
- [x] Pi 与 Codex 分别跑小改、普通低风险、普通高风险和大型任务。review 的受管流程没有可选派发，按现有阈值核对评审角色和结果。仅启动评审不能算通过。
- [x] 缺失、失败、过期评审和错误提交归属的样例均拒绝收尾。有效证据可一次完成，重试不重复写日志或创建提交。
- [x] 三种模式在相同题面和初始仓库下可复测，分别报告交付、评审、派发及模型请求。模拟数据单列，无真实用量时不推算降本。

## Plan

每片预计不超过 45 分钟，代码改动后全量校验并独立评审。

| 顺序 | 交付 | 验证 |
|---|---|---|
| 1 | CLI、用户偏好、升级与异常 | `npm test -- cli-args delegate-toggle delegate-install` |
| 2 | 共享策略、Pi 工具权限及 Codex 调度提示 | `npm test -- delegate-context delegate-runner codex-hooks codex-skills` |
| 3 | 状态注入、评审条件及收尾恢复 | `npm test -- workflow tier close codex-mcp` |
| 4 | 两端回归、用户文档及三种模式验证 | `npm run build`、`npm run test:pi`、`npm run test:codex`、`npm run test:delegate`、`npm run test:install` |
| 5 | 核对测量、规范和全量结果 | `node --test bench/test/*.test.mjs`、`npm run typecheck`、`npm test`、`git diff --check` |

## Decisions

建议先让用户显式选择 review，保留未设置时的 on。新增默认策略留到有对照数据后再决定。此任务不改本机开关、不安装插件、不发起外部计费调用。

## 验收记录

在隔离环境中运行 `node bench/review-modes.mjs`。每个宿主与模式组合各跑四题，均完成一次免任务小改和三次正式任务收尾。正式任务核对归档、日志、索引和提交回执。

| 宿主 | 模式 | 交付通过 | 模拟独立评审通过 | 可选派发 | 派发合计 | 模拟模型请求 |
|---|---|---:|---:|---:|---:|---:|
| Pi | off | 4/4 | 0 | 0 | 0 | 20 |
| Pi | review | 4/4 | 2 | 0 | 2 | 24 |
| Pi | on | 4/4 | 2 | 1 | 3 | 26 |
| Codex | off | 4/4 | 0 | 0 | 0 | 20 |
| Codex | review | 4/4 | 2 | 0 | 2 | 26 |
| Codex | on | 4/4 | 2 | 1 | 3 | 29 |

两个宿主均在 review 和 on 的普通高风险、大型任务中收到独立评审模拟回执。on 的大型样例固定增加一次调研。真实宿主和临时 Git 仓库使用模拟模型，无法据此判断模型自主派发率、实际用量或费用变化。
