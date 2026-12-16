---
name: nonllis-finish
description: "收尾当前任务：校验工作提交、沉淀 spec、归档、记录 journal，并执行已批准的收尾提交 ($nonllis:nonllis-finish)"
---

收尾 nonllis 当前任务。

**前置**：实现完成、校验已跑过且 `reviewer` 干净（未派 `reviewer` 的任务为自检结论已进 journal），且提交形态**已在 `prd` 批准时预授权**（`nonllis_task start` 的 `commits=<n>` → `task.json` 的 `commit_plan`）。没有 `commit_plan` 的任务说明预授权缺失 → 先补一次门禁，别往下走。

**一次任务两次提交**：工作提交（实现 + 规划产物 + spec 沉淀）已完成；finish 只执行收尾提交（归档移动 + journal + workspace index），**不再重复征求确认**——除非出现计划外文件，或归档被 `commit_plan` 核对挡下。

**worktree 场景**：`archive` / `journal` 在 worktree 里会被工具拒绝（零写盘）。顺序是：工作提交留在本 checkout（worktree 分支）→ 回主 checkout `nonllis_worktree merge` → 在主 checkout 执行第 2–4 步 → `nonllis_worktree down`。merge 的 `--no-ff` 提交不计入这两次。

## 1. 前置校验

```bash
git status --porcelain
```

- 本任务的实现 / 规划产物（`prd.md` / `design.md` / `research/`）/ spec 沉淀仍有未提交文件 → **停下回报，回 commit 门禁**（本步不执行任何 commit：先批准含两次提交的批量计划，再做工作提交，然后重新跑 `$nonllis:nonllis-finish`）。
- 脏文件都属于本任务范围之外 → 列出并说明"留给另一个窗口"，继续，且**不要提交它们**。

然后判断 spec 沉淀（$nonllis:nonllis-update-spec 触发场景：新模式/约定、修了本可由规范预防的 bug、同一 bug 反复修、技术决策、代码契约变更）：

- 门禁前已跑过、产物已随工作提交 → 说明"已沉淀，随工作提交"，继续。
- 门禁后才补写（兜底）→ 加载 $nonllis:nonllis-update-spec 执行，写入 `.nonllis/spec/` 并在 `index.md` 登记；**这些文件归入第 4 步的收尾提交**（门禁计划里已按「`.nonllis/spec/**` + `spec/index.md`（若门禁后新写）」这一组预留，不需要为它们再问一次）。
- 未命中 → 走一遍判断并说明"无需更新"，继续。

## 2. 归档任务

调用 `nonllis_task` 工具的 `archive`（省略 name 取当前 active 任务）。它会按 `commit_plan` 核对带 `Task: <name>` 归属行的提交笔数：

- `Commit plan: N/N (confirmed)` → 正常，继续。
- `Commit plan: not verifiable (...); skipped` → 正常（旧任务没有归属行，或查询失败），继续并把这行如实汇报。
- `Commit plan mismatch ... planned X, found Y` → **停下回报**：列出实际提交，问用户是接受实际笔数（重试时带 `confirmCommits=true`）还是修 `task.json` 的计划。不要自己决定。
- `Commit plan: accepted N without re-checking (confirmCommits).` → 正常（用户已确认接受实际笔数），继续。
- `N un-squashed checkpoint commit(s)` → **先 squash 再重试**：`git reset --soft <第一个检查点之前的 oid>` + 用工作提交消息 commit 一次。`--amend` 仍然禁用。

## 3. 记录 journal

用 `git log --oneline` 找出**本任务的工作提交** oid（收尾提交自身不会也不该出现在这里），然后调用 `nonllis_journal` 工具：

- **必须传 `task: <刚归档的任务目录名>`**（第 2 步 archive 返回的 `Archived <name>` 里的 `<name>`，
  如 `task: 12-10-add-login`）。任务已归档后，省略 `task` 会让 Task 行退回用 title、Branch 行退回当前分支；
  显式传 `task` 才能让条目取到 start 时记录的任务名与分支。
- `title`：任务标题；`summary`：一句话摘要；`commits`：逗号分隔的 oid；`decisions` / `tests` / `next`：可选清单。
- **记下派发成本**：本任务派了几次 `worker` / `reviewer`，以及各耗了多久（没有派就写 `0`），这是校准 `$nonllis:nonllis-check` 阈值表的唯一数据来源。统一写进 `decisions`，形如 `dispatch: worker=1(~3m) reviewer=1(~8m)`（可 `grep 'dispatch:'` 聚合）；不要塞进 `summary`——模板里它是「一句话摘要」，塞进去既撑破模板也不好聚合。
- 每个 oid 必须能解析出真实 commit subject，解析失败工具会整条报错不写文件——这时停下报错，不写占位。
- 本任务没有 commit（纯规划会话）时省略 `commits`。
- journal 文件超过 2000 行时工具会自动轮转，无需干预。
- 用户也可手动运行 `$nonllis:nonllis-journal`，效果相同；手动时同样建议传 `task`。

## 4. 收尾提交

```bash
git status --porcelain
```

改动应只含三类：

- 归档移动：`.nonllis/tasks/<name>/` → `.nonllis/tasks/archive/YYYY-MM/<name>/`（polyrepo 线任务的源目录是 `.nonllis/tasks/lines/<line>/<name>/`，归档目标仍不按线分）
- journal 与索引：`.nonllis/workspace/<user>/journal-N.md`、`.nonllis/workspace/<user>/index.md`
- 第 1 步兜底新写的 spec 文件与 `.nonllis/spec/index.md`

出现任何计划外文件 → 停下报给用户，不要夹带提交。**路径一律取 `git status --porcelain` 的实际输出，不要照抄模板**（线任务/归档年月不同），并且必须用**带 pathspec 的显式路径 add**——禁**裸** `git add -A` / `git add .`（并行窗口的未提交文件会被误带）：

```bash
git add -A -- ".nonllis/tasks/<name>" ".nonllis/tasks/archive/YYYY-MM/<name>" \
  ".nonllis/workspace/<user>/journal-N.md" ".nonllis/workspace/<user>/index.md"
# 第 1 步有兜底 spec 产出时追加：".nonllis/spec"
git commit -m "chore(task): <name> 归档与 journal"
```

消息沿用门禁已批准的那条；禁 `--amend`、禁 `push`。

## 5. 汇报

向用户汇报：

- 归档路径：`.nonllis/tasks/archive/YYYY-MM/<name>`
- journal 条目位置：文件路径与 Session 号
- index.md 三个区块已更新
- 本任务的两次提交：工作提交 oid 与收尾提交 oid（合计 2 次，符合提交形态契约）

## Codex 宿主约束

- 使用 MCP 工具 `nonllis_init`、`nonllis_task`、`nonllis_journal` 和 `nonllis_worktree`。仅根线程执行任务操作，子代理不得代行生命周期写入。
- 使用 Codex 可用的子代理。无法委派时可在主线程调研和实现。若项目要求独立评审却没有可用的独立上下文，标记为「待独立评审」，说明原因，保持评审门禁，不得伪称通过。
- 新线程先检查当前任务。用户指定已有任务时先读原 PRD，规划获批后或接管进行中任务时使用 `nonllis_task` 的 `start` 和明确的 `name`。避免同时在两个窗口编辑。
