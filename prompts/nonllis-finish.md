---
description: 收尾当前任务：校验工作提交、沉淀 spec、归档、记录 journal，并执行已批准的收尾提交
---
仅主会话收尾 nonllis 当前任务。

**前置**：实现完成、校验通过。明确 `Delegation: off` 时，所有档位均凭主模型逐行自检和完整验证通过的结论收尾，日志记录自检。开启时，`large` 和命中阈值的 `normal` 必须有独立只读 `reviewer` 的通过结论（实现者修复、复验后交回复审）。缺失、失败、取消均保持待独立评审，停止收尾。`trivial` 和未命中阈值的 `normal` 备好逐行自检结论供第 3 步记录。**`prd` 批准授权的是需求范围内的本地提交**，不再询问或约定提交笔数，也不向 `nonllis_task` 传 `commits`。范围外变更先停下回报并取得重新审批。

**默认一次工作提交 + 一次独立收尾提交**：工作提交（实现 + 规划产物 + spec 沉淀）已完成，默认一次，可按逻辑拆分，也可为补修追加；finish 只执行收尾提交（归档移动 + journal + workspace index），**不再重复征求范围内的确认**。不要为凑数量机械重写历史，也不要误删其他改动。

**worktree 场景**：`archive` / `journal` 在 worktree 里会被工具拒绝（零写盘）。顺序是：工作提交留在本 checkout（worktree 分支）→ 回主 checkout `nonllis_worktree merge` → 在主 checkout 执行第 2–4 步 → `nonllis_worktree down`。merge 的 `--no-ff` 提交不计入工作提交。

## 1. 前置校验

```bash
git status --porcelain
```

- 本任务的实现、规划产物或 spec 仍有未提交文件 → 返回实现阶段，完成必要的验证、评审和工作提交后再运行 `/nonllis-finish`。
- 脏文件都属于本任务范围之外 → 列出并说明"留给另一个窗口"，继续，且**不要提交它们**。

然后判断 spec 沉淀（nonllis-update-spec 触发场景：新模式/约定、修了本可由规范预防的 bug、同一 bug 反复修、技术决策、代码契约变更）：

- 已跑过、产物已随工作提交 → 说明"已沉淀，随工作提交"，继续。
- finish 时才补写（兜底）→ 加载 nonllis-update-spec 执行，写入 `.nonllis/spec/` 并在 `index.md` 登记；**这些文件归入第 4 步的收尾提交**，不需要再问一次。
- 未命中 → 走一遍判断并说明"无需更新"，继续。

## 2. 归档任务

调用 `nonllis_task` 工具的 `archive`（省略 name 取当前 active 任务）。它只展示带 `Task: <name>` 归属行的实际工作提交，不按预设笔数裁决：

- `Work commits: N` 及随后的 `oid subject` 行 → 正常，继续。N 是实际匹配到的工作提交数量，不要求等于任何预设值。
- `Work commits: 0 (no ...)` → 正常（例如旧任务没有归属行），继续并如实汇报；不要为 journal 伪造 oid。
- `Work commits: unknown (git query failed).` → 正常，继续并如实汇报查询失败；不要把 unknown 当成 0，也不要说成已验证。
- `Work commits: N (partial; some git queries failed).` → 正常，继续并如实汇报部分结果；多仓场景核实各仓实际提交记录后再记入 journal，不把 N 当成完整数量。
- `Checkpoint check: skipped (git query failed).` → 正常，继续并说明检查点未被验证，不声称已检查。
- `Checkpoint check: incomplete (some git queries failed).` → 正常，继续并核实各仓实际记录；不声称所有仓的检查点都已检查。
- `N un-squashed checkpoint commit(s)` → 暂停归档，核对提交范围与分支状态，仅整理本任务的 `wip:` 检查点再重试。保留其他提交及未提交改动。已合入或涉及共享历史时先报告风险，不得自行重写共享历史。禁用 `--amend`。

## 3. 记录 journal

用 `git log --oneline` 对照第 2 步的 `Work commits` 列表找出**本任务的工作提交** oid（收尾提交自身不会也不该出现在这里），然后调用 `nonllis_journal` 工具：

- **必须传 `task: <刚归档的任务目录名>`**（第 2 步 archive 返回的 `Archived <name>` 里的 `<name>`，
  如 `task: 12-10-add-login`）。任务已归档后，省略 `task` 会让 Task 行退回用 title、Branch 行退回当前分支；
  显式传 `task` 才能让条目取到 start 时记录的任务名与分支。
- `title`：任务标题；`summary`：一句话摘要；`commits`：逗号分隔的 oid；`decisions` / `tests` / `next`：可选清单。
- `Delegation: off` 时按实际情况记录主模型自检，不得写成独立评审。
- 在 `tests` 记录校验命令与结果，在 `decisions` 记录自检或独立评审结论和修复复验情况，分清失败、取消和缺失的派发。
- **记下派发成本**：本任务派了几次 `worker` / `reviewer`，以及各耗了多久（没有派就写 `0`），这是校准 `skills/nonllis-check/SKILL.md` 阈值表的唯一数据来源。统一写进 `decisions`，形如 `dispatch: worker=1(~3m) reviewer=1(~8m)`（可 `grep 'dispatch:'` 聚合）；不要塞进 `summary`——模板里它是「一句话摘要」，塞进去既撑破模板也不好聚合。
- 每个 oid 必须能解析出真实 commit subject，解析失败工具会整条报错不写文件——这时停下报错，不写占位。
- 本任务没有 commit（纯规划会话）时省略 `commits`。
- journal 文件超过 2000 行时工具会自动轮转，无需干预。
- 用户也可手动运行 `/nonllis-journal -t <标题> -c <oid,oid> -s <摘要> [--task <name>] [-d <决策>]... [-T <测试>]... [-n <下一步>]...`，效果相同；手动时同样建议传 `--task`。

## 4. 收尾提交

```bash
git status --porcelain
```

改动应只含三类：

- 归档移动：`.nonllis/tasks/<name>/` → `.nonllis/tasks/archive/YYYY-MM/<name>/`（polyrepo 线任务的源目录是 `.nonllis/tasks/lines/<line>/<name>/`，归档目标仍不按线分）
- journal 与索引：`.nonllis/workspace/<user>/journal-N.md`、`.nonllis/workspace/<user>/index.md`
- 第 1 步兜底新写的 spec 文件与 `.nonllis/spec/index.md`

出现任何范围外文件 → 停下报给用户，不要夹带提交。**路径一律取 `git status --porcelain` 的实际输出，不要照抄模板**（线任务/归档年月不同），并且必须用**带 pathspec 的显式路径 add**——禁**裸** `git add -A` / `git add .`（并行窗口的未提交文件会被误带）：

```bash
git add -A -- ".nonllis/tasks/<name>" ".nonllis/tasks/archive/YYYY-MM/<name>" \
  ".nonllis/workspace/<user>/journal-N.md" ".nonllis/workspace/<user>/index.md"
# 第 1 步有兜底 spec 产出时追加：".nonllis/spec"
git commit -m "chore(task): <name> 归档与 journal"
```

按本任务约定的收尾消息提交；禁 `--amend`、禁 `push`。

## 5. 汇报

向用户汇报：

- 归档路径：`.nonllis/tasks/archive/YYYY-MM/<name>`
- journal 条目位置：文件路径与 Session 号
- index.md 三个区块已更新
- 对照归档清单和各仓历史，列出已核实的工作提交数量、各 oid 与 subject，单独列出收尾提交 oid。
- 出现 `unknown`、`partial`、`skipped` 或 `incomplete` 时原样汇报查询限制并核实实际记录，不把部分结果或不可验证说成完整验证。
