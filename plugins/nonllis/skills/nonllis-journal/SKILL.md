---
name: nonllis-journal
description: "手动追加一条 nonllis 开发日志并更新索引，保留当前任务状态。 ($nonllis:nonllis-journal)"
---

仅在主 checkout 调用 `nonllis_journal`，传入 `title` 和 `summary`。手动记录不归档、不提交。纯规划可省略 `commits`。

用 `git log --oneline` 找出**本任务的工作提交** oid（收尾提交自身不会也不该出现在这里），然后调用 `nonllis_journal` 工具：

- 建议显式传 `task`。省略则取活动任务，没有活动任务时以标题记录。
  如 `task: 12-10-add-login`）。任务已归档后，省略 `task` 会让 Task 行退回用 title、Branch 行退回当前分支；
  显式传 `task` 才能让条目取到 start 时记录的任务名与分支。
- `title`：任务标题；`summary`：一句话摘要；`commits`：逗号分隔的 oid；`decisions` / `tests` / `next`：可选清单。
- **记下派发成本**：本任务派了几次 `worker` / `reviewer`，以及各耗了多久（没有派就写 `0`），这是校准 `$nonllis:nonllis-check` 阈值表的唯一数据来源。统一写进 `decisions`，形如 `dispatch: worker=1(~3m) reviewer=1(~8m)`（可 `grep 'dispatch:'` 聚合）；不要塞进 `summary`——模板里它是「一句话摘要」，塞进去既撑破模板也不好聚合。
- 每个 oid 必须能解析出真实 commit subject，解析失败工具会整条报错不写文件——这时停下报错，不写占位。
- 本任务没有 commit（纯规划会话）时省略 `commits`。
- journal 文件超过 2000 行时工具会自动轮转，无需干预。

## Codex 宿主约束

- 使用 MCP 工具 `nonllis_init`、`nonllis_task`、`nonllis_journal` 和 `nonllis_worktree`。仅根线程执行任务操作，子代理不得代行生命周期写入。
- 使用 Codex 可用的子代理。无法委派时可在主线程调研和实现。若项目要求独立评审却没有可用的独立上下文，标记为「待独立评审」，说明原因，保持评审门禁，不得伪称通过。
- 新线程先检查当前任务。用户指定已有任务时先读原 PRD，规划获批后或接管进行中任务时使用 `nonllis_task` 的 `start` 和明确的 `name`。避免同时在两个窗口编辑。
