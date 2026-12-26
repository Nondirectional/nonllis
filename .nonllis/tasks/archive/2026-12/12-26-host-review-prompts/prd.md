# P1.1 统一三宿主的检查与收尾指引

Tier: large

## Goal

盘点状态注入、技能、提示模板、角色和宿主转换。首先处理 omp 的 check 与 finish 对正式任务自检条件的差异。

## Requirements

- 接续 P0.8。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 omp/entries.mjs:17、omp/finish.mjs:215、skills/nonllis-check/SKILL.md:20、workflow.md:49 为定位起点。范围限本项涉及的实现模块、宿主适配、CLI、提示、必要的构建与分发、测试和文档。
- 把宿主正式提交和常规验证的差异写入最终展开指引。保留 omp 的预览、选择性提交和证据核对。
- 校验默认、显式 off、review 及 on 在各档位的指令。项目覆盖和更严格的宿主门槛保持不变。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 按宿主、开关、档位和阶段对照最终展开文本及真实工具拒绝路径。omp 的 review/on 继续要求受管评审。
- [ ] 执行最终渲染断言和隔离真实宿主用例，检查直接提交及无效评审仍遭拒绝。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `npm test -- omp docs` |
| 2 | 把宿主正式提交和常规验证的差异写入最终展开指引。保留 omp 的预览、选择性提交和证据核对。 | `npm test -- omp docs` |
| 3 | 对照正反例及必要的宿主验证 | `npm run build && npm run test:omp` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
