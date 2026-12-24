# P4 支持独立启用 Core、Workflow 和 Delegate

Tier: large

[父任务](../12-24-lightweight-roadmap/prd.md) · [组合与权限设计](design.md) · 基线 `b7fd847`

## Goal

只想了解项目时，能直接读取规范、定位代码和查看已有任务。正式任务流程与代理协作分别启用，旧项目保持现有行为。

## Requirements

- 找到 `.nonllis/` 即启用 Core。仅有规范目录也可用。显示规范入口、仓库、客户线、实际代码根、任务与工作树状态。读取不初始化、不接管、不清指针。见 `extensions/nonllis/runtime.ts:40,132,179` 和 `extensions/nonllis/tasks.ts:273,1734`。
- 新增 `nonllis workflow <on|off|status> [codex|pi|all]`。沿用当前用户、分宿主、缺省 all 的 CLI 约定。未设置时为 on。沿用 `nonllis delegate` 的 on、review、off 和项目外派发。两端可查有效组合、来源及冲突。见 `cli/args.ts:6–19` 和 `delegate/toggle.ts:30–64`。
- Workflow 关闭时，停止注入内置任务流程，保留状态查询和项目约束。两端在执行前拒绝流程写入，覆盖旧技能、Pi 手动日志和缓存的工具调用。保留 P0 的评审要求、P1 的恢复信息、P2 的任务和日志兼容、P3 的九个入口。见 `extensions/nonllis/tools.ts:190`、`extensions/nonllis/index.ts:221,251,271` 和 `codex/mcp.ts:27–49`。
- 活动任务、待恢复的收尾、强制规则冲突或无效配置必须说明限制和恢复办法。不得隐式切换客户线、放宽审批或将缺失的独立评审当作通过。见 `extensions/nonllis/workflow.ts:78` 和 `extensions/nonllis/close-files.ts:34`。
- 同步 CLI 帮助、两端指引、发行验证和规范。不拆包、不迁移旧项目、不新增任务字段、不改本机安装与偏好。父任务综合验收另行推进。

## Acceptance Criteria

- [x] Pi 和 Codex 分别覆盖项目内 Workflow 两态 × Delegate 三态，以及项目外派发。逐项核对实际提示、可执行工具、角色和设置来源。默认组合与 P3 行为一致。
- [x] 仅 Core 时，新会话可读规范并按名称定位已有任务和代码根。无任务时不要求创建 PRD。状态查询及被拒绝的写操作均不改变项目文件、运行时指针、工作树或 HEAD。
- [x] 隔离验证切换、重复设置、宿主隔离、损坏配置、两端写入部分出错及恢复。保留已有工作流、模型偏好和历史记录。启用后再按原流程显式接续。
- [x] 双向跨宿主验证。错误客户线、旧会话写入、缺失评审和中断收尾均有反例。恢复后符合条件的 close 只产生一次归档、日志和收尾提交。
- [x] 以同一离线协议对照 P3 默认行为和 P4 对应组合。另在相同派发模式下比较 Workflow 开关前后的无任务状态查询，报告请求数、工具定义和完整请求字节，说明回退及未测指标。

## Plan

每片预计不超过 45 分钟。

1. 固定 P3 对照，验证 CLI、缺省和切换回滚。运行 `node bench/context-probe.mjs`、`npm test -- cli-args cli-review delegate-toggle workflow`。
2. 拆出共享只读上下文和能力判定。运行 `npm test -- context session-line workspace tasks worktree`。
3. 实现共享工具限制及恢复保护。运行 `npm test -- tasks close close-recovery codex-mcp index`。
4. 对齐两端提示、技能、角色与接续。运行 `npm test -- codex-hooks codex-handoff codex-skills delegate-runner delegate-context docs`。
5. 验证独立发行包和旧项目。运行 `npm run build`、`npm run test:install`、`npm run test:delegate`、`npm run test:pi`、`npm run test:codex -- install`、`npm run test:codex`。
6. 完成组合对照和规范检查。运行 `node bench/context-probe.mjs`、`node bench/review-modes.mjs`、`node --test bench/test/*.test.mjs`、`npm run typecheck`、`npm test`、`git diff --check`。逐行自检并通过独立只读评审后，在本地提交和归档。
