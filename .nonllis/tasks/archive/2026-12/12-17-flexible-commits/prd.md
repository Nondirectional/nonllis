# 按任务范围授权本地提交

## Goal

PRD 批准即授权范围内必要的本地提交，允许按实际情况拆分或合并工作提交。

## Requirements

- 移除 start 笔数及上限、归档偏差确认和计划核对（原 extensions/nonllis/tasks.ts:979、1328 及 tools.ts:86）。旧任务的计划不再约束操作。
- 归档展示实际工作提交，保留 Task 归属、wip 拦截、查询不可验证提示及多仓口径。保留评审、范围变更重新审批、禁止 push/amend 和单独收尾（原 workflow.md:22、prompts/nonllis-finish.md:6）。
- 同步 Pi、Codex 使用的流程、文档、规范和测试。仅修改仓库，排除发布、全局安装、无关改动。

## Acceptance Criteria

- [x] 新任务无需提交笔数，工具不暴露 commits/confirmCommits，旧计划与实际笔数不一致（更多或更少）均可归档。
- [x] 显示实际工作提交及数量，区分无匹配和查询失败，未压缩检查点仍阻止归档；journal 继续使用工作提交 OID。
- [x] 指引默认一次工作提交、可按逻辑拆分与补修，不再要求审批笔数。类型检查、测试、构建、独立评审通过。
- [x] 在独立 worktree 完成后合入 main 并归档，保留用户已有工作区改动。

## Plan

1. 工具与归档行为、回归测试（≤45 分钟），npm run typecheck，npm test -- test/unit/tasks.test.ts。
2. 同步两端提示、规范及契约（≤45 分钟），npm test -- test/unit/docs.test.ts test/unit/codex-handoff.test.ts。
3. 集成与评审（≤45 分钟），npm test，npm run build，核验构建后的工具，合入、归档、记录和清理。

## Decisions

用户批准上述评估方案并要求独立 worktree 合入后归档。按现行流程本任务默认一次工作提交，另有合并和收尾。
