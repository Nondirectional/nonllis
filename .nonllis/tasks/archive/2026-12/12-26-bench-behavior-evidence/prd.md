# P0.4 验证行为事件、首次交付与评审结论

Tier: large

## Goal

建立场景、事件和判题规范。采集首次交付、真实评审结论、纠偏与复验，补正反例。

## Requirements

- 接续 P0.3。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 bench/phases.mjs:66、bench/provider.mjs:167、bench/close-observer.mjs:1、bench/hosts.mjs:160 为定位起点。范围限本项bench/、相应测试和规范、脱敏报告。
- 在已有阶段和工具事件上记录首次交付、暂缓、审批与评审轮次。请求、工具回执和实际状态分开存储。
- 先记录成功、失败、未知和不适用，再按适用样本统计。禁止从启动、DONE 或一次工具调用推算真实独立评审通过。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 已知错例会失败，证据不足返回未知。区分必需审批、模型额外求助和真实用户纠偏。固定评分器版本。
- [ ] 对乱序、取消、重复回放、评审失败再通过以及缺少回执给出相反样例。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `node --test bench/test/phases.test.mjs bench/test/provider.test.mjs` |
| 2 | 在已有阶段和工具事件上记录首次交付、暂缓、审批与评审轮次。请求、工具回执和实际状态分开存储。 | `node --test bench/test/phases.test.mjs bench/test/provider.test.mjs` |
| 3 | 对照正反例及必要的宿主验证 | `node --test bench/test/close.test.mjs` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
