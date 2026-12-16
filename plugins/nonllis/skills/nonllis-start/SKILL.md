---
name: nonllis-start
description: "恢复 nonllis 上下文：读当前任务与规范，汇报状态并按工作流行动 ($nonllis:nonllis-start)"
---

恢复 nonllis 工作上下文。项目里没有 `.nonllis/` 目录时，直接告知用户尚未初始化，建议先运行 `$nonllis:nonllis-init`，不要继续。

按序读取（都是普通文件，直接读）：

1. 当前会话的 active 任务：先看本轮注入的 `Task:` 行，或用 `nonllis_task` 的 `current`（它读本会话指针 `.nonllis/RUNTIME/sessions/*.json`，读不到再退 `.nonllis/RUNTIME/active-task` 旧格式镜像）。需要看原始文件时列 `.nonllis/RUNTIME/sessions/` 目录——session id 只有运行时知道，不要猜文件名。文件缺失或指向不存在的目录即视为无任务。
   - 不确定自己在哪个工作区时，`git worktree list` 首条是主 checkout；worktree 里的任务目录归分支所有。
   - 多会话并存时，别的会话的任务看 `nonllis_task` 的 `list` / `status`，不要抢着改。
   - 注入里有 `Line:` 行时，本会话在一条客户线上（polyrepo 项目）：任务落 `.nonllis/tasks/lines/<line>/`，spec 两层各读各的——`.nonllis/spec/lines/<line>/`（本线业务契约）与 `.nonllis/spec/shared/`（与分支无关的通用规范），不是覆盖关系；成员仓的分支与脏文件看 `Repo <id>:` 行，**不要**用纪律根的分支推断业务代码状态。`Line: (none — …)` 时不要猜线，问用户或按提示开会话。
2. `.nonllis/tasks/<name>/task.json` — status、title、branch、notes。
3. 任务产物：`prd.md`，以及 `design.md`（若存在）。
4. `.nonllis/spec/index.md`。
5. `.nonllis/worktree.json`（若存在）——worktree 路径/分支模板与三段 hook；不存在就跳过，不要自己猜路径。

然后向用户汇报（信息来自刚读的文件，缺项标注 n/a）：

- **Status**: `no_task` / `planning` / `in_progress`
- **Task**: `<name> (<title>)`
- **Artifacts**: 任务目录下实际存在的产物（prd.md、design.md、research/…）
- **Line**: `<line>` / `(none)`（来自注入的 `Line:` 行；单仓项目 n/a）
- **Next**: 依据下方状态块给出一行下一步

最后按 `.nonllis/workflow.md`（不存在则用插件内置默认）中与当前 status 匹配的 `[workflow-state:*]` 块行动：

- `no_task` 时先检查是否要接续已有任务。接续时按名称读取原 PRD，获批后或接管进行中任务时按名称 `start`。只有新工作需要改文件时才调用 `nonllis_task create`。
- `planning`：需求不清就加载 $nonllis:nonllis-brainstorm 继续澄清；prd 已完整则请用户批准后 `nonllis_task start`。
- `in_progress`：按 $nonllis:nonllis-before-dev → 实现 → $nonllis:nonllis-check → $nonllis:nonllis-update-spec → 展示一次提交计划并执行工作提交（实现 + 任务产物 + spec 沉淀，正文带 `Task: <name>` 归属行）→ $nonllis:nonllis-finish（归档 + journal + 收尾提交）的顺序继续。提交形态在 `prd` 批准时就已预授权（`task.json` 的 `commit_plan`），实现完不再单独询问。在 worktree 里（`Checkout:` 不是 `main`）收口要走：本 checkout 做工作提交 → 回主 checkout `nonllis_worktree merge`（没有 worktree.json 时 `git merge --no-ff`）→ 在主 checkout archive/journal 并做收尾提交；拆 worktree 用 `nonllis_worktree down`。

## Codex 宿主约束

- 使用 MCP 工具 `nonllis_init`、`nonllis_task`、`nonllis_journal` 和 `nonllis_worktree`。仅根线程执行任务操作，子代理不得代行生命周期写入。
- 使用 Codex 可用的子代理。无法委派时可在主线程调研和实现。若项目要求独立评审却没有可用的独立上下文，标记为「待独立评审」，说明原因，保持评审门禁，不得伪称通过。
- 新线程先检查当前任务。用户指定已有任务时先读原 PRD，规划获批后或接管进行中任务时使用 `nonllis_task` 的 `start` 和明确的 `name`。避免同时在两个窗口编辑。
