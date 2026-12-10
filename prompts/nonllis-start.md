---
description: 恢复 nonllis 上下文：读当前任务与规范，汇报状态并按工作流行动
---
恢复 nonllis 工作上下文。项目里没有 `.nonllis/` 目录时，直接告知用户尚未初始化，建议先运行 `/nonllis-init`，不要继续。

按序读取（都是普通文件，直接读）：

1. `.nonllis/RUNTIME/active-task` — 当前任务目录名；文件缺失或指向不存在的目录即视为无任务。
2. `.nonllis/tasks/<name>/task.json` — status、title、branch、notes。
3. 任务产物：`prd.md`，以及 `design.md`（若存在）。
4. `.nonllis/spec/index.md`。

然后向用户汇报（信息来自刚读的文件，缺项标注 n/a）：

- **Status**: `no_task` / `planning` / `in_progress`
- **Task**: `<name> (<title>)`
- **Artifacts**: 任务目录下实际存在的产物（prd.md、design.md、research/…）
- **Next**: 依据下方状态块给出一行下一步

最后按 `.nonllis/workflow.md`（不存在则用 package 内置默认）中与当前 status 匹配的 `[workflow-state:*]` 块行动：

- `no_task`：本回合要改仓库文件就先 `nonllis_task create`；纯问答不建任务。
- `planning`：需求不清就加载 nonllis-brainstorm 继续澄清；prd 已完整则请用户批准后 `nonllis_task start`。
- `in_progress`：按 nonllis-before-dev → 实现 → nonllis-check → nonllis-update-spec → commit 门禁的顺序继续。
