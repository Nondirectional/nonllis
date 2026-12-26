# P0.7 提供分层统计、交付质量与配对差异报告

Tier: large

## Goal

输出分层报告和两版配对分析。用固定明细验证统计与费用，演练抽查和恢复。

## Requirements

- 接续 P0.6。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 bench/report.mjs:645、bench/meter.mjs:4、bench/plan.mjs:19 为定位起点。范围限本项bench/、相应测试和规范、脱敏报告。
- 报告按运行、配置、题型、轮次、阶段和角色切分，展示成功率、失败样本、人工投入、评审、耗时、成本及波动。
- 先验证可比性，再逐轮配对。保留原始值、分母和缺口。路由级结论与实际响应分布并列。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 能定位到题目、宿主、路由、配置和轮次。缺组、不同协议、零成功、未知成本不产生伪差值。分开解释路由效果与可核实的同模型结果。
- [ ] 使用同一明细重建报告，核对不同顺序、缺组、冲突、超时和未知，拒绝把离线数据纳入真实收益。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `node --test bench/test/report.test.mjs bench/test/meter.test.mjs` |
| 2 | 报告按运行、配置、题型、轮次、阶段和角色切分，展示成功率、失败样本、人工投入、评审、耗时、成本及波动。 | `node --test bench/test/report.test.mjs bench/test/meter.test.mjs` |
| 3 | 对照正反例及必要的宿主验证 | `node --test bench/test/plan.test.mjs` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
