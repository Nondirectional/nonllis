# P5.1 提供只读规则解释、上下文与操作预检

Tier: large

## Goal

将能确定判断的约束复用于只读预检。整合规则解释、上下文预览和规范诊断。

## Requirements

- 接续 V0.7。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 cli/args.ts:27、extensions/nonllis/close-evidence.ts:161、extensions/nonllis/runtime.ts:133、extensions/nonllis/tier.ts:1 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 在 CLI 复用同一组规则展示当前上下文、工作流和评审原因。预检仅输出可证实的事实，未知时指明缺口。
- 不得写任务指针或改变 Git 状态。项目缺失、错误配置、未绑定会话和多仓歧义均有明确提示。
- 保留用户改动和既有项目门槛。按 2026-12-27 用户更新，后续真实评测（含子角色）只用本地 Magpie 的 `immvira-ai/qwen4-35b-a3b`，不回退或混接旧路由，不改全局设置，不发布或推送。

## Acceptance Criteria

- [x] 对照真实工具结果，解释权限、任务档位、评审原因及恢复方法。预检不改任务和 Git 状态。
- [x] 用实际工具和模拟仓对照档位、触发项、路径、只读状态与失败原因。
- [x] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- cli context tier close` |
| 2 | 在 CLI 复用同一组规则展示当前上下文、工作流和评审原因。预检仅输出可证实的事实，未知时指明缺口。 | `npm test -- cli context tier close` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && npm run test:install` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
