# P5.2 实现可追溯统计并全量复测最终版本

Tier: large

## Goal

基于脱敏明细和已有 journal 汇总任务质量、成本和趋势。评估 `explain`、`context`、`check`、`spec doctor`、`stats` 的入口合并。

## Requirements

- 接续 P5.1。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 cli/main.mjs:1、bench/report.mjs:870、extensions/nonllis/journal.ts:1、README.md:289 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 读脱敏运行明细与新旧 journal，按来源分别统计交付、评审、成本与趋势。避免把派发计数当作首审结论。
- 冻结最终产品候选，在 Qwen 下按 P0.8 的题集、档位、判据与配置重新建立 0.4.0 全量基线，再用相同 Qwen 设置执行候选完整评测，分批复算并展示 P0 与最终差异。无可靠匹配时列出限制。
- 保留用户改动和既有项目门槛。按 2026-12-27 用户更新，后续真实评测（含子角色）只用本地 Magpie 的 `immvira-ai/qwen4-35b-a3b`，不回退或混接旧路由，不改全局设置，不发布或推送。

## Acceptance Criteria

- [x] 每个数字可追溯到分母与来源。无证据时显示未知。最终用同一路由全量复测，发布决策另行处理。
- [x] 检查旧卷、新卷、缺失、零值、重复事件、基线差异及命令帮助。报告后端与时段差异。
- [x] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- cli journal && node --test bench/test/report.test.mjs` |
| 2 | 读脱敏运行明细与新旧 journal，按来源分别统计交付、评审、成本与趋势。避免把派发计数当作首审结论。 | `npm test -- cli journal && node --test bench/test/report.test.mjs` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && npm run test:install` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
