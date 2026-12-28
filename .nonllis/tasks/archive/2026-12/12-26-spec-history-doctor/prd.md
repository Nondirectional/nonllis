# P4.2 按路径检索历史经验并诊断规范健康度

Tier: large

## Goal

按路径、历史任务、规范和 Git 记录推荐类似缺陷及回归测试，提供规范健康检查。

## Requirements

- 接续 P4.1。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 extensions/nonllis/spec-routing.ts:106、extensions/nonllis/session-line.ts:128、extensions/nonllis/journal.ts:1、cli/args.ts:27 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 复用路径匹配和任务归档，按代码路径与任务关联推荐相关历史经验。对规范来源、失效条目和覆盖缺口做只读诊断。
- 不引入额外索引服务。保持客户线隔离，历史材料仅作证据。核查旧指针丢失客户线时的接续风险，提供针对性回归。
- 保留用户改动和既有项目门槛。按 2026-12-27 用户更新，后续真实评测（含子角色）只用本地 Magpie 的 `immvira-ai/qwen4-35b-a3b`，不回退或混接旧路由，不改全局设置，不发布或推送。

## Acceptance Criteria

- [x] 以旧指针丢失客户线等真实案例验证召回，过期或跨线知识不能直接变成当前指令。
- [x] 验证有用命中、过期、无结果、跨线同名与旧指针边界，不自动采纳历史指令。
- [x] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- spec-routing session-line cli` |
| 2 | 复用路径匹配和任务归档，按代码路径与任务关联推荐相关历史经验。对规范来源、失效条目和覆盖缺口做只读诊断。 | `npm test -- spec-routing session-line cli` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && npm run test:pi` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
