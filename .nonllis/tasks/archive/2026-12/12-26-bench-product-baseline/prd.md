# P0.8 建立 0.4.0 全题库真实评测基线

Tier: large

## Goal

锁定题集、路由、角色、环境和产品版本，预览完整规模，分批建立全量基线。

## Requirements

- 接续 P0.7。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 bench/run.mjs:193、bench/report.mjs:870、bench/README.md:59 为定位起点。范围限本项bench/、相应测试和规范、脱敏报告。
- 用 0.4.0 产品快照配当前评测器，隔离本机用户配置及原依赖差异。先锁定题集、轮次、模式和清单。
- 每个适用配置跑五轮，按批保存。真实使用 group/light-models。失败结果保留，传输故障单列，可恢复缺口。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 通过 light-models 覆盖全题库，每个适用配置 5 轮。明细、缺口、成本、复算命令和基线摘要一致。缺少计划样本须保留未完成状态。
- [ ] 核对清单、指纹、实际完成与可比样本。报告题型、时间、成本和未知，后续每项以该证据为参考。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `node bench/run.mjs --live --pilot --dry-run` |
| 2 | 用 0.4.0 产品快照配当前评测器，隔离本机用户配置及原依赖差异。先锁定题集、轮次、模式和清单。 | `node bench/run.mjs --live --pilot --dry-run` |
| 3 | 每批不超过 40 项，控制并行度、核对配额、终态和缺口。重复此片至全部有终态 | `node .nonllis/tasks/12-26-bench-product-baseline/research/audit.mjs --partial` |
| 4 | 逐行重算、空跑续接、反例与报告核验 | `node .nonllis/tasks/12-26-bench-product-baseline/research/audit.mjs && node --test bench/test/report.test.mjs` |
| 5 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
