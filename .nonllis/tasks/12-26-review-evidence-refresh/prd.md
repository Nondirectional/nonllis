# P3.2 增强评审交接、证据绑定与复验

Tier: large

## Goal

优化独立评审的交接证据与复验。校验补丁、依赖、命令结果及审查范围。

## Requirements

- 接续 P3.1。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 extensions/nonllis/close-evidence.ts:214、omp/finish.mjs:76、agents/reviewer.md:8、prompts/nonllis-finish.md:11 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 以本次候选差异、依赖状态、测试结论和验收范围绑定评审交接。变动后提示或阻止过期证据。
- 独立评审角色只读；保持既有门槛和宿主权限边界。只传必要信息，不凭指纹替代身份核实。
- 保留用户改动和既有项目门槛。按 2026-12-27 用户更新，后续真实评测（含子角色）只用本地 Magpie 的 `immvira-ai/qwen4-35b-a3b`，不回退或混接旧路由，不改全局设置，不发布或推送。
- 用户于 2026-12-27 在第四组评测期间明确更新路由。同步更新本次验证需要的评测执行、计量、历史报告兼容、文档与测试。不得修改题面、判据或用户全局配置。

## Acceptance Criteria

- [ ] 真实主子请求只用 Qwen high，旧路由仅离线复算。保留中断，跨模型不可比，第四组两边从新清单重测。
- [ ] 带缺陷和干净样本同时测检出、误报、首审通过和复审次数。证据变化后必需复验复审。
- [ ] 验证评审缺失、失败、过期、部分暂存、依赖变化和修复复审，测预置缺陷与干净样本。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- close review docs` |
| 2 | 以本次候选差异、依赖状态、测试结论和验收范围绑定评审交接。变动后提示或阻止过期证据。 | `npm test -- close review docs` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && npm run test:omp` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |

## Planned Paths

- `extensions/nonllis/close-evidence.ts`
- `extensions/nonllis/tools.ts`
- `test/unit/close-evidence.test.ts`
- `agents/reviewer.md`
- `skills/nonllis-check/SKILL.md`
- `skills/nonllis-check/references/checklist.md`
- `prompts/nonllis-finish.md`
- `test/unit/delegate-roles.test.ts`
- `test/unit/docs.test.ts`
- `test/unit/cli-context.test.mjs`
- `omp/finish.mjs`
- `omp/reviewer.mjs`
- `omp/draft.mjs`
- `omp/entries.mjs`
- `test/unit/omp-close.test.mjs`
- `test/unit/omp-review.test.mjs`
- `test/omp/review-close.mjs`
- `README.md`
- `extensions/nonllis/close.ts`
- `test/unit/close-recovery.test.ts`
- `extensions/delegate/index.ts`
- `test/unit/pi-review.test.ts`
- `test/pi/test.mjs`
- `extensions/nonllis/tasks.ts`
- `test/unit/tasks.test.ts`
- `test/unit/close.test.ts`
- `extensions/delegate/notify.ts`
- `test/pi/selftest.ts`
- `agents/_shared/subagent-conduct.md`
- `bench/plan.mjs`
- `bench/report-seven.mjs`
- `bench/report-metrics.mjs`
- `bench/report-render.mjs`
- `bench/README.md`
- `bench/test/plan.test.mjs`
- `bench/test/library.test.mjs`
- `bench/test/host.mjs`
- `bench/test/provider.test.mjs`
- `bench/test/report-seven.test.mjs`
