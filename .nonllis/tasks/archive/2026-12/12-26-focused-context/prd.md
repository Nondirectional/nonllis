# P2.2 按阶段缩减重复上下文并验证恢复

Tier: large

## Goal

按阶段和状态变化加载必要材料，减少重复读入。

## Requirements

- 接续 P2.1。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 extensions/nonllis/context.ts:243、extensions/nonllis/runtime.ts:133、codex/hooks.ts:1、bench/context-probe.mjs:57 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 将冗余阶段说明按实际状态加载，保留关键约束、当前路径、异常和审批信息。
- 对同一状态使用稳定输入，恢复或任务切换后重新核对，避免上一任务影响本轮。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 分离请求字节、缓存、Token 与请求次数。复测长会话、切换任务和恢复，旧状态不得覆盖新约束。
- [ ] 比较 Pi 和 Codex 同输入首轮与多轮请求字节，区分额外读取和真实费用。回归三宿主。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- context codex workflow` |
| 2 | 将冗余阶段说明按实际状态加载，保留关键约束、当前路径、异常和审批信息。 | `npm test -- context codex workflow` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && node bench/context-probe.mjs && node bench/context-probe.mjs --core` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |

## Planned Paths

- `workflow.md`
- `workflow-solo.md`
- `docs/design.md`
- `delegate/toggle.ts`
- `codex/guidance.ts`
- `test/unit/context.test.ts`
- `test/unit/workflow.test.ts`
- `test/unit/cli-review.test.ts`
- `test/unit/delegate-context.test.ts`
- `extensions/nonllis/context.ts`
- `test/unit/codex-hooks.test.ts`
- `test/unit/tier.test.ts`
