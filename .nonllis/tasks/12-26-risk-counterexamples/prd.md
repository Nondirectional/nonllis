# P3.1 实现前后按风险验证反例与回归

Tier: large

## Goal

按风险在实现阶段补反例。修复需复现旧错，接口变更查调用方，状态变更查中断、重放及并发。

## Requirements

- 接续 P2.2。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 skills/nonllis-check/SKILL.md:14、skills/nonllis-check/references/checklist.md:1、extensions/nonllis/close-evidence.ts:120 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 用变更风险选择反例，针对修复、公开调用方、状态变更和重试提供具体检查。优先使用仓库已有命令和证据。
- 实现者报告哪些测试能发现旧错、还缺哪些边界。原有测试不被代替，用户范围优先。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 对已知缺陷检查旧版失败、新版通过。跟踪首次交付和返工原因。
- [ ] 有缺陷和无缺陷对照分别核验指引，记录首轮结果及返工原因。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- docs tier close` |
| 2 | 用变更风险选择反例，针对修复、公开调用方、状态变更和重试提供具体检查。优先使用仓库已有命令和证据。 | `npm test -- docs tier close` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && node bench/skill-probe.mjs` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |

## Planned Paths

- `workflow.md`
- `workflow-solo.md`
- `docs/design.md`
- `prompts/nonllis-start.md`
- `test/unit/context.test.ts`
- `test/codex/cli.mjs`
- `test/unit/codex-skills.test.ts`
- `skills/nonllis-check/SKILL.md`
- `skills/nonllis-check/references/checklist.md`
- `agents/worker.md`
- `extensions/nonllis/tasks.ts`
- `test/unit/tasks.test.ts`
- `test/unit/cli-context.test.mjs`
- `test/unit/delegate-roles.test.ts`
- `test/unit/docs.test.ts`
- `README.md`
- `extensions/nonllis/capabilities.ts`
