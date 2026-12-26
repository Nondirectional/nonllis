# P0.2 分批执行、用量核对与中断续跑

Tier: large

## Goal

补充批次用量、估价、失败成本与断点恢复。复用 manifest、pending、results。

## Requirements

- 接续 P0.1。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 bench/run.mjs:141、bench/plan.mjs:79、bench/meter.mjs:4、bench/report.mjs:870 为定位起点。范围限本项bench/、相应测试和规范、脱敏报告。
- 以清单中的作业键作为断点，不同运行标识和重试分别累计。批次只限制本次新增的尝试数，保留完整实验的固定顺序。
- 在发起下一次尝试前显示累计请求、Token 和费用完整性。价格或用量缺失时保留已知值与未知数。中断后恢复不重复记账。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 价格缺失、限额耗尽、重试、断流和路由变化均有测试。费用未知不计零，恢复时不重复执行已完成样本。
- [ ] 模拟达到批次上限、崩溃恢复、同一清单并发写、切换路由和数据不完整。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `node --test bench/test/plan.test.mjs bench/test/meter.test.mjs` |
| 2 | 以清单中的作业键作为断点，不同运行标识和重试分别累计。批次只限制本次新增的尝试数，保留完整实验的固定顺序。 | `node --test bench/test/plan.test.mjs bench/test/meter.test.mjs` |
| 3 | 对照正反例及必要的宿主验证 | `node --test bench/test/report.test.mjs` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
