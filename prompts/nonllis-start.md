---
description: 恢复 nonllis 上下文：读当前任务与规范，汇报状态并按工作流行动
---
恢复 nonllis 工作上下文。项目里没有 `.nonllis/` 目录时，直接告知用户尚未初始化，建议先运行 `/nonllis-init`，不要继续。

按序读取（都是普通文件，直接读）：

1. 先读本轮状态和 `Active task:` 路径，必要时核对 `nonllis_task current`。禁止从旧消息、其他窗口或共享镜像自行接管。用户指定接续时，先核对名称、客户线和原 PRD，再由主会话按名称 `start` 接管进行中任务或启动已获批任务。
   - 不确定自己在哪个工作区时，`git worktree list` 首条是主 checkout；worktree 里的任务目录归分支所有。
   - 多会话并存时，别的会话的任务看 `nonllis_task` 的 `list` / `status`，不要抢着改。
   - 注入里有 `Line:` 行时，本会话在一条客户线上（polyrepo 项目）：线任务落 `.nonllis/tasks/lines/<line>/`，实际目录以本轮摘要为准，spec 两层各读各的——`.nonllis/spec/lines/<line>/`（本线业务契约）与 `.nonllis/spec/shared/`（与分支无关的通用规范），不是覆盖关系；成员仓的分支与脏文件看 `Repo <id>:` 行，**不要**用纪律根的分支推断业务代码状态。启动时未定线但当前任务带线时，以本轮 `Customer line:` 和 `Dispatch paths:` 为准，不能按启动时的成员仓分支猜测任务落点。
2. 活动任务实际目录中的 `task.json` — status、title、branch、notes。
3. 任务产物：`prd.md`，以及 `design.md`（若存在）。
4. `.nonllis/spec/index.md`。
5. `.nonllis/worktree.json`（若存在）——worktree 路径/分支模板与三段 hook；不存在就跳过，不要自己猜路径。

然后向用户汇报（信息来自刚读的文件，缺项标注 n/a）：

- **Status**: `no_task` / `planning` / `in_progress`
- **Task**: `<name> (<title>)`
- **Artifacts**: 任务目录下实际存在的产物（prd.md、design.md、research/…）
- **Line**: `<line>` / `(none)`（来自注入的 `Line:` 行；单仓项目 n/a）
- **Next**: 依据下方状态块给出一行下一步

最后按 `.nonllis/workflow.md`（不存在则用 package 内置默认）中与当前 status 匹配的 `[workflow-state:*]` 块行动：

- `no_task` 时先检查是否要接续已有任务。只有新工作需要改文件时才调用 `nonllis_task create`，纯问答不建任务。
- `planning`：需求不清就加载 nonllis-brainstorm 继续澄清；prd 已完整则请用户批准 PRD 与工作提交笔数后 `nonllis_task start` 并传 `commits`。
- `in_progress`：按 nonllis-before-dev → 实现 → nonllis-check（全部 `large` 和命中阈值的 `normal` 须通过独立只读评审，其余自检）→ nonllis-update-spec → 展示一次提交计划并执行工作提交（实现 + 任务产物 + spec 沉淀，正文带 `Task: <name>` 归属行）→ /nonllis-finish（归档 + journal + 收尾提交）的顺序继续。提交形态在 `prd` 批准时就已预授权（`task.json` 的 `commit_plan`），实现完不再单独询问。在 worktree 里（`Checkout:` 不是 `main`）收口要走：本 checkout 做工作提交 → 回主 checkout `nonllis_worktree merge`（没有 worktree.json 时 `git merge --no-ff`）→ 在主 checkout archive/journal 并做收尾提交；拆 worktree 用 `nonllis_worktree down`。
