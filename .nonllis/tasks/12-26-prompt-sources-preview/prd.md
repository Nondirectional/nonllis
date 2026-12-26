# P1.2 统一共享提示规则并预览最终指引

Tier: large

## Goal

集中维护共享规则，保留项目覆盖和宿主能力差异。增加最终提示预览，标明来源。

## Requirements

- 接续 P1.1。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 extensions/nonllis/runtime.ts:133、extensions/nonllis/workflow.ts:61、codex/skills.mjs:18、cli/args.ts:27 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 将共享规则在构建或渲染时从同一个来源派生，兼顾提示长度和项目覆盖。提供只读查看最终指引及来源的入口。
- 兼容旧命令、缺块诊断与项目本地追加。尊重宿主的更严格限制和关闭配置，禁止自动替换项目正文。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 同一状态重复渲染稳定。快照覆盖项目覆盖、旧入口、异常配置与压缩恢复。
- [ ] 验证重复展开、项目覆盖、异常配置、分支档位与恢复，检查包内资源完整。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- workflow context docs` |
| 2 | 将共享规则在构建或渲染时从同一个来源派生，兼顾提示长度和项目覆盖。提供只读查看最终指引及来源的入口。 | `npm test -- workflow context docs` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && npm run test:codex` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
