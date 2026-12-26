# P0.3 验证 Magpie 路由和三题试跑

Tier: normal

## Goal

先跑离线矩阵，再用旧三题通过 light-models 试跑一次。

## Requirements

- 接续 P0.2。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 bench/run.mjs:188、bench/hosts.mjs:120、bench/provider.mjs:228、bench/README.md:40 为定位起点。范围限本项bench/、相应测试和规范、脱敏报告。
- 同一运行保留三题与四组，采用种子 42，单次尝试 480 秒、80 请求。只在隔离项目发起真实请求。
- 对比试跑前的预览和产出的清单，核对固定回执与实际推理，保留失败和超时。若发现通路错误，仅在 bench 内最小修复、复验并独立标注新批次。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 共 12 次计划尝试。核对 Chat 与 Responses、主子请求路由、响应可见性、用量与报告复算。只作通路验证。
- [ ] 用报告重建成功数、用量、响应模型可见性和失败原因，检查授权范围和原项目未变。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `node bench/run.mjs --offline --matrix` |
| 2 | 同一运行保留三题与四组，采用种子 42，单次尝试 480 秒、80 请求。只在隔离项目发起真实请求。 | `node bench/run.mjs --offline --matrix` |
| 3 | 对照正反例及必要的宿主验证 | `node bench/run.mjs --live --pilot --dry-run` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
