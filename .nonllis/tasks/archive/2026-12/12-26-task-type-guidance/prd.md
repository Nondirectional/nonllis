# P1.3 按任务类型验证和加载七类工作指引

Tier: large

## Goal

逐项试验修复、开发、重构、性能、调研、架构与评审的任务指引。

## Requirements

- 接续 P1.2。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 prompts/nonllis-start.md:21、skills/nonllis-check/SKILL.md:7、agents/reviewer.md:9、delegate/skills.mjs:1 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 在实际需要的环节选择修复、开发、重构、性能、调研、架构、评审指引。旧调用方式继续可用。
- 对比原指令和候选指令，单项只替换对应提示，报告字节、任务准确性、错误及真实行为限制。收益不明确时按需提供。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 每次只改变一类指引。在对应题型检查正确率、违规、额外回合和成本。无明确收益的指引不常驻。
- [ ] 逐一测试七类选择、非目标任务、用户指定格式、关闭及独立评审场景。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- docs skills` |
| 2 | 在实际需要的环节选择修复、开发、重构、性能、调研、架构、评审指引。旧调用方式继续可用。 | `npm test -- docs skills` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && node bench/skill-probe.mjs` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
