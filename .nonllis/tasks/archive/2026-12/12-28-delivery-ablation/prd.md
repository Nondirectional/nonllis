# 消融实验定位 0.4.0 至 0.8.0 的业务交付退化原因

Tier: large

## Goal

在同一路由、统一 xhigh 和冻结判据下，区分可重复的提示影响、证据缺失与运行波动，给出可追溯的退化原因或证据不足的结论。

## Requirements

- 从 9dd87b1、9c03a41 和 P5.2 的 1,165 对出发，复核全部适用组及共同适用子集。只用开发题筛选假设，不查保留题内容、参考解法或隐藏断言。沿用 bench/plan.mjs:32、bench/run.mjs:164、bench/groups.mjs:94 的协议 7 与完整区组要求。
- 在临时独立克隆分别恢复旧版的一处提示。检查 workflow.md:57–61 的无任务接续提示、extensions/nonllis/capabilities.ts:50 的 Core 只读提示、codex/guidance.ts:14 和 delegate/toggle.ts:73 的 Codex 主会话 review 提示、agents/reviewer.md:10 起的评审角色正文。不得放松工具权限、批准、独立评审或收尾门槛。若提示无法等价保持约束，跳过并说明。
- 主子真实评测仅使用本机 Magpie 的 `immvira-ai/qwen4-35b-a3b`，Pi 和 Codex 的主会话及全部实际子请求均须为 `xhigh`，不回退。隔离用户目录及工作区。限定真实测量预算与复验条件见[设计](design.md)。不改生产默认行为、评分器、全局配置或旧明细，不发布、不推送。工作提交仅含本任务目录内的设计、复算脚本、补丁记录和脱敏结论。运行原件留在独立的 dist/bench 目录。
- 仅在独立实验克隆中统一适配档位，补丁和验证记录保存在本任务。重建 0.4.0、0.8.0、同版重复及所有变体的 xhigh 清单。历史 high 仅用于筛选假设和离线复算，不与 xhigh 配对、续跑或合并计分。
- 无跨版本直接因果预设。对照主答和独立评审的实际证据，记录转好、转差、未知和成本。不得把单题单批改善写成整体归因。任何产品修复或回退另立范围。

## Acceptance Criteria

- [x] 核对历史交付差异，按组、开发题和已知失败与未知拆分，复算可追溯。能检出运行身份冲突、缺组与重复终态。
- [x] 验证模型声明、预览及两宿主主子出站请求均符合 xhigh 要求。缺失、冲突、降档与错误模型均须检出。出现不符即停止对应测量，不得把配置值当作后端实际推理的证明。
- [x] 对照版本、暴露面、每次单一变化与不受影响组有证据。完成预定重复对照或明确无法比较的原因，列出恢复与复验结果。
- [x] 逐假设区分支持、反证与不确定，报告审批、只读、评审及成本风险。附复现命令、测试、限制与独立评审。

## Plan

每片 ≤45 分钟。真实长测分批、每批校验后再续。

| 切片 | 工作 | 验证 |
|---|---|---|
| 1 | 历史复算，锁定 xhigh 实验补丁、配置和预览 | P5.2 的 `node research/audit.mjs` 与隔离适配后的 `node bench/run.mjs --live --focus <题集> --parallel 8 --dry-run` |
| 2 | 隔离重建、检查各单因素差异及可观测暴露 | `npm run build`、`node bench/run.mjs --offline --matrix`、差异及回环请求核查 |
| 3 | 逐组交替运行和按预设复验 | `node bench/report.mjs <实验目录> --baseline <对照目录> --json`，核对指纹、负对照、缺口与消耗 |
| 4 | 归因报告及独立评审 | `npm run typecheck && npm test && node --test bench/test/*.test.mjs`、本任务离线复算、`git diff --check` |

## 实验交付

[结论、风险与成本](research/results.md) · [历史交付拆分](research/history.md) · [复现和验证](research/reproduce.md)。独立评审结论与工作提交由任务收尾回执记录。
