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

- [x] `workflow.md` 明确 WIP 允许/禁止边界（**任何分支含 `main`**；前缀只认 `wip:` / `wip：`；归档前必须 squash）
- [x] `prompts/nonllis-finish.md` 有 squash 步骤，且 squash 后校验提交数与 `commit_plan.commits` 一致
- [x] `archive` 在分支上有 `wip:` 提交时返回明确错误，**列出每个 oid + subject**（单测覆盖）
- [ ] ~~一条真实 `large` 任务跑过 WIP → squash 全流程~~ —— **不做（`Q1=A` 简化版）**：不实现自动 squash 工具，靠 `archive` 守卫 + 人工 `reset --soft`
- [ ] ~~worktree 场景 squash→merge→archive 补用例~~ —— **不做（`Q1=A`）**：只在 `commit-workflow.md` 写清顺序，不加代码
- [x] 分支边界改为「`main` 也允许检查点」（原 R2 会与 `archive` 守卫重复拦截，且与实测 13/14 任务在 `main` 的事实冲突）；防滥用靠 `archive` 守卫，不靠分支限制
- [x] `npm test`（395 项）+ `npm run typecheck` 全绿

## Plan

1. 改 `workflow.md` 与 finish prompt（规则先行）
2. `tasks.ts` archive 加 `wip:` 检测（纯函数 + 单测）
3. `worktree.ts` merge 前加同样校验
4. 用一条真实 large 任务验证

## 已完成的实现（2026-12-14，简化版）

| 文件 | 内容 |
|---|---|
| `extensions/nonllis/git.ts` | `taskCommitSubjects`（`--format=%s` 取 subject）、`isWipSubject`、`countTaskCommits`（排除 `wip:`）、`countWipCommits` |
| `extensions/nonllis/tasks.ts` | `taskCommitStats`（单仓/polyrepo 逐仓累加 + 去重）；`archive` 在**任何写盘之前**拦未 squash 的检查点，错误里给 `git reset --soft` 做法并写明禁用 `--amend` |
| `test/unit/git.test.ts` | +4：`isWipSubject` 大小写与正文误判、subject 列表 vs null、排除口径、查询失败 |
| `test/unit/tasks.test.ts` | +5：未 squash 拒绝且零写盘、wip 不污染笔数、squash 后放行、无 `commit_plan` 也受守卫、旧任务不被误伤 |
| `.nonllis/spec/commit-workflow.md` | 新增 §中间检查点（5 条约定 + 与 `commit_plan` 的关系） |
| `workflow.md` / `docs/design.md` §3.5·§6 / `prompts/nonllis-finish.md` | Gates 一条、archive 行、finish 的第四种裁决 |

**相对原 prd 的一处修正**：原写「WIP 不带 `Task:` 归属行」。实际不可行——守卫要靠归属行才知道"是哪个任务的未整理检查点"，不带就等于隐藏的垃圾提交。改为 **WIP 也带归属行**，而 `countTaskCommits` 取 `%s` 后**排除 `wip:` 开头的 subject**：归属精确，笔数不被污染。

## reviewer 拦下的阻断级问题（已修）

1. **`--grep` 是子串匹配**。`12-11-fix-exec` 是 `12-11-fix-exec-cwd-override` 的合法前缀，用它当归属依据会让归档任务 A 时命中任务 B 的提交；而守卫是硬拦截、错误文案又引导 `reset --soft`，等于**引导人重写别人的历史**。改为：`--grep` 只当预筛，取 `%H/%s/%B` 后**按正文逐行精确匹配** `Task: <name>`。顺带满足了「错误文案要指明是哪几个 oid」。
2. **分支规则自证无效**。原文「只在任务分支上做；`main` 上禁止未批准提交」，而实测 14 个任务里 13 个跑在 `main`（含本任务与 PRD 的核心证据 `12-11-fix-exec-cwd-override`）。按原文字，本仓主流流程一个检查点都开不了。已改为「任何分支都可以，唯一硬约束是归档前 squash」。

## Decisions

- 2026-12-14：WIP 用前缀约定而非独立分支——独立分支会让 worktree 生命周期与"一个任务一个分支"的现有契约冲突。
- 2026-12-14：squash 用 `reset --soft` 而非 `commit --amend`——`--amend` 在既有规范里是永久禁止项，且 `--amend` 只能改最后一笔，无法合并多笔。
- 2026-12-14（用户 `Q1=A`）：**不实现自动 squash 工具**。门禁提前 + reviewer 条件派发之后，单任务闭环已经短很多，WIP 的边际收益主要剩"长任务被打断时不丢工作"；为此引入 squash 机器（`extensions/` 两处改动 + worktree 顺序）性价比不足。保留 `archive` 硬守卫即可——漏整理会被拦住，不会静默丢。
- 2026-12-14：`confirmCommits=true` **不能**绕过 wip 守卫。前者是"接受笔数偏离"，后者是"历史里有垃圾提交"，两件事；守卫放在 `commit_plan` 核对之前，先拦。
- 2026-12-14：**归属判定用精确整行匹配，不用 `--grep` 子串匹配**（reviewer 阻断 1）。任务名校验只禁路径分隔符，前缀同名完全合法；把这个 bug 从"笔数不符"（有 `confirmCommits` 兜底）提升成硬拦截之后，性质就变了。
- 2026-12-14：**`wip:` 识别要求显式冒号**（含全角）。`wip 半成品` 不算——漏识别的代价是多算一笔工作提交，笔数核对会兜底；误伤的代价是把正式提交当垃圾丢掉，没有兜底。
- 2026-12-14：守卫只在**有归属行**的提交上生效。旧任务（无归属行）零匹配 → 跳过，不误伤；这也是"宁可不查，不可误判"的延续。
