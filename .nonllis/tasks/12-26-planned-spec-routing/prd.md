# P2.1 首次修改前推荐相关规范及命中原因

Tier: large

## Goal

将规范路由前移到首次修改之前。结合计划路径和已改文件，显示命中理由。

## Requirements

- 接续 V0.5。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 extensions/nonllis/spec-routing.ts:284、extensions/nonllis/runtime.ts:113、extensions/nonllis/context.ts:380 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 让明确的计划路径在第一次写文件前就能匹配规范。复用 applies-to 及客户线过滤，不从不可信路径读取任意文件。
- 计划与实际改动去重。用户可以追溯规范来自哪条匹配。保留空结果和任务切换下的现有行为。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 覆盖空 diff、新文件、多仓、客户线与工作树。检查相关规范漏读和跨线误读。
- [ ] 验证重名成员、跨线、无 diff、新建文件、目录、glob 和工作树，防止路径越界。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- spec-routing runtime context` |
| 2 | 让明确的计划路径在第一次写文件前就能匹配规范。复用 applies-to 及客户线过滤，不从不可信路径读取任意文件。 | `npm test -- spec-routing runtime context` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && npm run test:pi` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
