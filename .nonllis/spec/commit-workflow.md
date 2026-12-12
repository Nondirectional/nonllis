# 提交形态契约：一个任务两次提交

## 契约

一个 nonllis 任务默认产生 **两次** 显式提交，由 **一次** commit 门禁批准：

| # | 消息 | 内容 | 时机 |
|---|---|---|---|
| 1 | `feat/fix/docs(<scope>): <实现>` | 实现代码 + 本任务规划产物（`prd.md` / `design.md` / `research/`）+ 门禁**前**已写完的 spec 沉淀 | archive 之前（worktree 里则在 worktree 分支上） |
| 2 | `chore(task): <name> 归档与 journal` | `tasks/<name>/` → `tasks/archive/YYYY-MM/<name>/` 的移动、`workspace/<user>/journal-N.md` 与 `index.md`、门禁**后**才兜底补写的 `.nonllis/spec/**` | `nonllis_task archive` + `nonllis_journal` 之后（主 checkout） |

规划产物与 spec 沉淀**不单独提交**。例外：spec 沉淀与实现无关（纯流程/约定类）时，可以额外有一个 `docs(spec)` 提交——可选，不是必做。

**polyrepo 限定**：这里的「两次」是**纪律根这一层**的显式提交。polyrepo 任务的实现在各成员仓各有一个工作提交（journal 的 `commits` 逐仓解析，见 `polyrepo.md` 的跨仓 oid 契约），收尾提交只在纪律根产生一次。

## 为什么不能合并成一次

`nonllis_journal` 的 `commits` 字段要求 oid 能在 git 里解析出真实 subject（解析失败整条不写盘）。承载 journal 文件的这次 commit 无法在自己的内容里引用自己的 oid，`--amend` 又被 `workflow.md` 的 commit gate 明令禁止。所以「工作提交 + 收尾提交」是下界，不是习惯。

反过来也不要退化回 3–4 次：`prd` 独立提交（`nonllis_worktree up` 之前本就不允许提交任务目录）、`docs(spec)` 必做提交（与实现同批文件）、以及「finish 不 commit、收尾再问一次」都只是流程冗余。

## 执行规则

- **门禁一次批准整个计划**：实现完成 + reviewer 干净 + `nonllis-update-spec` 跑过之后，一次性展示两个 commit 的分组文件与消息（收尾提交写「archive 移动 + journal + index + 门禁后兜底 spec（若有）」），等一次确认。
- **finish 只执行收尾提交，不再二次询问**；`prompts/nonllis-finish.md` 第 1 步 `git status --porcelain` 发现工作提交未落地时**停下回报、回门禁**，不在 finish 里补做工作提交。第 4 步只允许出现约定内容，出现计划外文件就停下报告，不夹带。
- **显式路径 add**（路径一律取 `git status --porcelain` 的实际输出，不要照抄模板——polyrepo 线任务的源目录是 `.nonllis/tasks/lines/<line>/<name>/`）：

  ```bash
  # Wrong —— 裸 -A 把并行窗口的未跟踪文件一起带进收尾提交
  git add -A

  # Correct —— 带 pathspec，只 add 本任务相关路径
  git add -A -- ".nonllis/tasks/<name>" ".nonllis/tasks/archive/YYYY-MM/<name>" \
    ".nonllis/workspace/<user>/journal-N.md" ".nonllis/workspace/<user>/index.md"
  # 门禁后有兜底 spec 产出时追加：".nonllis/spec"
  ```

  带 pathspec 的 `-A` 是正确写法（能处理归档移动的删除+新增）；要禁的是**无 pathspec** 的 `git add -A` / `git add .`。同一 checkout 里并行开多个窗口时，别的窗口的任务目录通常是未跟踪的，裸 add 会把它们一起提交。
- **worktree 场景**：工作提交留在 worktree 分支（随后 `nonllis_worktree merge`，`--no-ff` 的 merge commit 不计入这两次）；`archive` / `journal` / 收尾提交都必须在主 checkout 做——工具会拒绝在 worktree 里归档或写 journal。
- **journal 的 oid 口径不变**：`commits` 只填工作提交的 oid，不填收尾提交（它自己）。

## 影响面

改动提交时序的文档时必须同步这些地方，任何一处残留旧口径都算回归：

- `workflow.md`（Phase Index、Gates 的 commit gate、`[workflow-state:in_progress]` 注入块）
- `prompts/nonllis-finish.md`
- `prompts/nonllis-start.md` 的 in_progress 行
- `skills/nonllis-update-spec/SKILL.md`（触发时机与 description）
- `skills/nonllis-check/SKILL.md` 的 spec 同步检查项
- `docs/design.md` §6 的 workflow 副本（与 `workflow.md` 逐字一致）与 §8 Prompts 表的 finish 行
