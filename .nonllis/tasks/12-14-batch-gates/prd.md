# 门禁批量化：一次批准覆盖整个提交计划

## Goal

把每个任务的两次硬性人类往返（`prd` 批准、`commit` 审批）压缩到一次，同时保留"实现前必须批准需求"的安全底线。

## Requirements

- R1 **不可合并的部分**：`prd` 批准必须发生在实现前（安全底线，不合并）。
- R2 **可合并的部分**：`prd` 批准时**顺手预授权提交形态**——用户批准 prd 的同时声明本任务允许几笔提交、各笔的范围；实现完成后不再单独问 commit gate。
- R3 **预授权必须落盘**：写进 `task.json`（新字段 `commit_plan`，形如 `{"commits": 2, "shape": ["work", "close-out"]}`），来源是 start 时的用户批准。
- R4 **一致性校验**：`archive` 时比对实际提交数与 `commit_plan.commits`；不一致则**要求一次补充确认**（不是静默通过，也不是直接拒绝）。
- R5 **trivial 档默认 1 笔提交**（工作 + 收尾合一），全程不触发 commit gate——依赖 T1 的档位字段；T1 未落地前本项以「prd 里的显式 `commit_plan`」形式生效。
- R6 **large 档保留门禁但允许分批**：按切片逐次批准，而不是一次性批准全部改动。
- R7 **安全底线不变**：`--amend` 与 `push` 仍永久禁止；对 `.nonllis/spec/` 之外的跨层改动（`extensions/` + `skills/` + `prompts/` 同时改）即使有预授权也需显式确认一次。
- R8 **同步落点**：`workflow.md:19-22`（`### Gates`）、`prompts/nonllis-finish.md`、`prompts/nonllis-start.md` 的 state 指引、`skills/nonllis-check/SKILL.md` 的收尾段。

## Acceptance Criteria

- [ ] `task.json` 支持 `commit_plan`；`start` 时写入，`archive` 时校验
- [ ] 校验不一致时 `archive` 返回明确错误文案，指出"实际 N 笔 vs 预授权 M 笔"，并要求补充确认后重试
- [ ] 无 `commit_plan` 的既有任务归档行为与今天逐字节一致（回归用例）
- [ ] trivial 档真实任务全程零 commit gate 往返（journal 记录往返次数 = 0）
- [ ] `workflow.md` 的 `### Gates` 段改写：明确"一次批准覆盖两次提交"与"预授权落盘"两件事
- [ ] `/nonllis-finish` 的 5 步里，第 1 步不再要求"回 commit 门禁"——改为"预授权已覆盖则直接执行收尾提交"
- [ ] `npm test` + `npm run typecheck` 全绿

## Plan

1. `tasks.ts`：`start` 写 `commit_plan`、`archive` 校验（先写纯函数 + 单测）
2. 改 `workflow.md` 与两个 prompt
3. 用一条 trivial 任务验证零往返

## Decisions

- 2026-12-14：预授权而不是"事后自动通过"——门禁的价值在于"人看过范围"，不在于"人多点一次"。把批准提前到 prd 阶段并携带提交形态，等价保护强度、少一次往返。
- 2026-12-14：不一致时要求"补充确认"而非硬失败——真实工作常有合理的计划偏离（多出一个 spec 提交），硬失败会逼用户绕过工具。
