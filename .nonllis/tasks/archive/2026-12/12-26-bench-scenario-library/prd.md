# P0.6 完成八类 43 道评测题及外部判题

Tier: large

## Goal

分三批完成 43 道题和隐藏断言。每批先验证判题器，再用 light-models 试跑开发题。

## Requirements

- 接续 P0.5。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 bench/cases.mjs:582、bench/phases.mjs:19、bench/trace.mjs:1、bench/box.mjs:132 为定位起点。范围限本项bench/、相应测试和规范、脱敏报告。
- 按父任务评测方案分 14、21、8 题交付。原三题保留，另设 8 个保留样本，在开发预设里排除。
- 每题定义独立夹具、阶段提示、写入边界、判据和参考样例。通过宿主观察工具请求和状态变化，用外部程序核对语义。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 现有三题计入总数。每题有范围、正确样例、错误样例、适用配置和外部验收。保留题隔离。
- [ ] 验证八类题数和预设，全部题有正确样例与能触发失败的反例。开发题分批抽取真实场景试跑。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `node --test bench/test/cases.test.mjs bench/test/trace.test.mjs` |
| 2 | 按父任务评测方案分 14、21、8 题交付。原三题保留，另设 8 个保留样本，在开发预设里排除。 | `node --test bench/test/cases.test.mjs bench/test/trace.test.mjs` |
| 3 | 对照正反例及必要的宿主验证 | `node --test bench/test/phases.test.mjs` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
