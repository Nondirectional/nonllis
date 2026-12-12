# 收尾提交压缩：spec 并入工作提交，归档与 journal 合并为一次

## Goal

把单个任务的提交序列从 3–4 次（prd / 实现 / spec / 归档与 journal）压缩到稳定 2 次：
**一次工作提交（实现 + 规划产物 + spec 沉淀），一次收尾提交（archive 移动 + journal + index 更新）**，
并且两次都由同一份 commit 计划一次性获批 —— finish 不再停下来问第二次。

## 现状

平均一个任务的 commit 链（最近两个任务实测）：

```
chore(task): … 规划产物（prd）
fix/feat(…): … 实现
docs(spec): … 沉淀          ← 可与实现合并
chore(task): … 归档与 journal ← 必须晚于工作提交，但可与 spec 合并
```

拆分理由只剩一条硬约束：**journal 条目要引用已有 oid，不能引用承载它自己的那次 commit**。
因此「1 次 commit」不可行，但「2 次」可行 —— 现在多出来的 1–2 次全部来自流程文档的时序，
不是工具的硬限制（`nonllis_journal` 只写文件，不 commit）。

## Requirements

1. **新提交形态契约（写入 workflow.md 与 finish prompt）**
   - **工作提交**（唯一一次 commit 门禁）：实现代码 + 本任务规划产物（`prd.md` / `design.md` / `research/`，若尚未提交）+ 本次的 spec 沉淀，一个 commit。
   - **收尾提交**：`archive` 目录移动、`nonllis_journal` 写入的 journal 与 `workspace/…/index.md` 更新，一个 commit，消息形如 `chore(task): <name> 归档与 journal`。
   - 允许例外：spec 沉淀若与实现无关（纯流程/约定类改动），可以单独 `docs(spec)` 提交；契约要写明这是可选，不是必做。
2. **一次确认、两次提交**
   - commit 门禁（实现完成、reviewer 干净之后）展示**包含两个 commit 的批量计划**（分组文件 + 各自消息 + 收尾提交会包含哪些文件的说明），用户一次性确认。
   - 收尾提交由 finish 按已批准的计划执行，**不再二次询问**；只有出现计划外的脏文件时才回到门禁。
3. **finish 时序改写**（`prompts/nonllis-finish.md`）
   新五步：① update-spec（只写文件，不提交）② `nonllis_task archive` ③ `nonllis_journal`（`commits` 传工作提交 oid）④ 收尾提交（`git status` 校验只含归档移动 / journal / index / spec 文件）⑤ 汇报。
   删掉现有第 1 步「commit 门禁检查」的重复检查语义，改成第 ④ 步的一次性校验。
4. **口径同步**（所有提到提交时序的地方，不允许残留「spec 单独提交 / finish 不 commit / update-spec 在 commit 门禁之后」）
   - `workflow.md`：Phase Index 的 Finish 行、Gates 的 commit gate 段、`[workflow-state:in_progress]` 块内 next-step 文案（这段会被注入到每轮上下文）。
   - `prompts/nonllis-start.md` 的 in_progress 顺序行。
   - `skills/nonllis-update-spec/SKILL.md` 的触发时机描述（「commit 门禁之后、archive 之前」→「实现完成之后、收尾提交之前」）。
   - `docs/design.md` §8 Prompts 表里 `nonllis-finish.md` 那一行与「finish 不自己 commit」那段。
   - `.nonllis/spec/`：若已有条目与新形态冲突则改；无则按 update-spec 判断是否新增「提交形态」条目。
5. **worktree 场景不被破坏**：worktree 里只做工作提交 → `nonllis_worktree merge`（或 `git merge --no-ff`）→ 在主 checkout 做 archive + journal + 收尾提交 → `nonllis_worktree down`。文档必须让这条路仍然只有「工作提交 + 收尾提交」两次显式提交（merge commit 不计入）。

## Acceptance Criteria

- [ ] `workflow.md`、`prompts/nonllis-finish.md`、`prompts/nonllis-start.md`、`skills/nonllis-update-spec/SKILL.md`、`docs/design.md` 五处口径一致：一个任务 = 工作提交 + 收尾提交，共 2 次，一次确认。
- [ ] 全仓库 grep 不再出现「spec 单独提交 / `docs(spec)` 为必做步骤 / finish 不执行任何 commit」这类旧表述（历史任务目录与 journal 除外）。
- [ ] `[workflow-state:in_progress]` 注入块的新文案能让下一轮模型直接照做（实现 → update-spec → 一次门禁批准两 commit → finish 执行收尾提交）。
- [ ] journal 仍记录真实可解析的工作提交 oid；`nonllis_journal` / `nonllis_task` 工具行为不变（本任务不改 `extensions/` 代码）。
- [ ] 本任务自身按新流程收尾：工作提交 + 收尾提交各一次，作为契约的落地样本。
- [ ] `npm test` 与 `npm run typecheck` 通过。

## 范围外

- 不改 journal 记录 oid 的语义，不做「1 次 commit」（那会要求 journal 记 subject 或 amend，后者被禁）。
- 不改 `extensions/nonllis/*.ts` 任何代码与 `templates/`。
- 不引入 hook / 自动提交；提交仍由主模型显式执行。
- 不改变 archive / journal 的写盘行为与 worktree 守卫语义。

## Decisions

- **选 A（2 次）不选 C（1 次）**：journal 引用自身 oid 不可行，绕开它就要牺牲可追溯性。
- **prd 不再单独提交**：`nonllis_worktree up` 之前本就不允许提交任务目录，独立 prd commit 只增加了提交次数；规划产物随工作提交即可。
- **收尾提交不二次确认**：用户已在门禁批准了完整计划，finish 只执行既定内容；计划外脏文件才停下。
