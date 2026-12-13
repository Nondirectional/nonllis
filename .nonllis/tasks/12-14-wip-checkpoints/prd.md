# 中间落盘：WIP 检查点与收尾 squash

## Goal

让长任务过程中有可恢复、可见的检查点；同时保证最终提交历史仍符合契约形态（不留 `wip:` 垃圾提交）。

## 背景证据

实测所有产物集中在最后 20 秒落盘：`12-11-fix-exec-cwd-override` 的 4 个提交在 `18:13:01`–`18:13:23`。意味着 3.5 小时里没有任何检查点——中途被打断或门禁返工，前面全部作废。

## Requirements

- R1 **允许 WIP 提交**：任务分支上可用 `wip:` 前缀提交，作为可丢弃的检查点，**不受 commit gate 约束**。
- R2 **分支边界**：WIP 只在任务分支（`feat/*` 或 worktree 分支）；`main` / 主 checkout 上仍禁止未批准提交。
- R3 **收尾必须 squash**：WIP 提交在收尾时合并进工作提交，形态由 `commit_plan` 决定（见 T3）。实现方式用 `git reset --soft` + 重新提交，**禁用 `--amend`**（既有禁止项）与改写已推送历史。
- R4 **漏整理要拦**：`archive` 时若当前分支仍存在未被 squash 的 `wip:` 提交，返回明确错误（防止带着 WIP 归档）。
- R5 **worktree 场景**：WIP 落在 worktree 分支；squash 在 worktree 内完成后才 `nonllis_worktree merge`；`merge` 的 `--no-ff` 提交不计入 `commit_plan`。
- R6 **journal 度量**：记录本任务的 WIP 阶段数与总时长，供父任务做前后对比。
- R7 **落点**：`workflow.md`（`### Gates` 与 `in_progress` 状态块）、`prompts/nonllis-finish.md`（新增 squash 步骤）、`extensions/nonllis/tasks.ts`（archive 的 wip 校验）+ `worktree.ts`（merge 前校验）。

## Acceptance Criteria

- [ ] `workflow.md` 明确 WIP 允许/禁止边界（哪条分支、什么前缀、谁能做）
- [ ] `prompts/nonllis-finish.md` 有 squash 步骤，且 squash 后校验提交数与 `commit_plan.commits` 一致
- [ ] `archive` 在分支上有 `wip:` 提交时返回明确错误，指明是哪几个 oid（单测覆盖）
- [ ] 一条真实 `large` 任务跑过 WIP → squash 全流程，最终提交形态与契约一致（journal 记录）
- [ ] worktree 场景下 squash→merge→archive 顺序正确（`test/unit/worktree.test.ts` 补用例）
- [ ] 非任务分支（`main`）上 `wip:` 提交仍被拒（回归用例，防止 R2 被放宽）
- [ ] `npm test` + `npm run typecheck` 全绿

## Plan

1. 改 `workflow.md` 与 finish prompt（规则先行）
2. `tasks.ts` archive 加 `wip:` 检测（纯函数 + 单测）
3. `worktree.ts` merge 前加同样校验
4. 用一条真实 large 任务验证

## Decisions

- 2026-12-14：WIP 用前缀约定而非独立分支——独立分支会让 worktree 生命周期与"一个任务一个分支"的现有契约冲突。
- 2026-12-14：squash 用 `reset --soft` 而非 `commit --amend`——`--amend` 在既有规范里是永久禁止项，且 `--amend` 只能改最后一笔，无法合并多笔。
