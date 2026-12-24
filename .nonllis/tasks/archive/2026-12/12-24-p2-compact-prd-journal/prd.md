# P2 精简普通任务的 PRD 和 Journal

Tier: large

[父任务](../12-24-lightweight-roadmap/prd.md) · 原方案第 2、6 项 · [固定样例与基线](research/baseline.md)

## Goal

范围清楚的普通任务用短 PRD 提请批准，收尾自动生成短日志，接手人仍能核实做了什么、如何验证、谁复核、还有什么待办。

## Requirements

- 新任务模板只预填 Goal、Requirements、Acceptance Criteria。范围和排除项写进 Requirements。问题已明确时直接展示 PRD，只问未决事项。按需追加决策和设计，large 保留可验证的分片计划。见 `templates/prd.md:1`、`skills/nonllis-brainstorm/SKILL.md:27`。
- 保留 `extensions/nonllis/tasks.ts:590` 的实质内容校验和 `workflow.md:20` 的用户批准要求。小改免任务、显式 trivial、档位推断、必需评审和用户延后收尾规则沿用 P1。
- 自动收尾和手动记录共用紧凑排版。保留 Session、日期、任务、可用分支、摘要、每笔提交归属和验证证据。自动收尾完整保留复核结论、独立评审来源，以及实际提供的派发统计、决策和待办。省去空节、重复成功标记和固定流程复述。见 `extensions/nonllis/journal.ts:195`、`extensions/nonllis/close.ts:119`。
- 仅影响新建模板与新写条目。不迁移已有 PRD 和历史日志，不改任务格式、工具参数、技能数量、安装或本机偏好。

## Acceptance Criteria

- [x] 固定 normal 样例按新模板填写后约 10 行。原版有效 PRD 继续兼容。空壳和缺验收被内容校验拒绝。未获用户批准时，宿主流程不调用 start。
- [x] 固定单仓、单提交、自检样例为 5～10 行，含标题、标记和内部空行。核对全部证据值。多仓、多提交、独立评审、多项验证或待办可扩展，不截断、不伪造结果。手动规划允许无提交。
- [x] 新旧条目混排时编号、启动统计、2000 行轮转和索引三个区块正确。旧版中断计划按原内容恢复，新版中断重试不重复追加，不覆盖冲突。历史条目逐字节保留。
- [x] Pi 和 Codex 复测免任务小改、显式 trivial、normal、large，覆盖审批、提交、评审与延后收尾。两端日志可相互接续。

## Plan

每片预计不超过 45 分钟。

1. 固定样例，对齐模板、规划指引、构建产物和文档。运行 `npm test -- tasks tier workflow docs codex-skills`。
2. 精简共享日志渲染，检查手动记录、旧日志、索引和轮转。运行 `npm test -- journal context finish-failures`。
3. 验证多仓归属、独立评审和跨版本中断恢复。运行 `npm test -- close close-poly close-recovery index`。
4. 复测新旧样例并核对证据。运行 `npm run build`、`npm run typecheck`、`npm test`、`npm run test:pi`、`npm run test:codex` 和 `node bench/review-modes.mjs`，完成独立只读评审与本地收尾。
