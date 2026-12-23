# 单模型工作流

暂停派发时沿用 workflow.md 的任务分级、审批、工作树、提交与归档规则。仅明确关闭时使用 in_progress 自检流程。配置异常时以 review_pending 代替 in_progress。正式任务收尾按 `/nonllis-finish` 一次调用 `nonllis_task` `action: "close"`；旧 `finish`、`archive`、`nonllis_journal` 仅用于手动恢复。

[workflow-state:no_task]
No active task. Answer directly in requested format. Investigate directly.
Verify named task and PRD before handoff start. 仅无任务、项目允许的明确低风险小改免任务、审批、归档和日志。限单仓单层、至多两文件，不改契约和核心不变量，不触发大改。先读规范，逐行自检并全量验证，提交须另获授权。存疑或超界先停，保留并说明改动，建任务获批再继续。禁止拆单。 For other edits, call nonllis_task create first, load nonllis-brainstorm.
[/workflow-state:no_task]

[workflow-state:planning]
Planning only. Main writes task artifacts only. No product edits. Load nonllis-brainstorm before planning. Stop if unavailable.
Show PRD and get approval before nonllis_task start. Approval covers local commits within scope.
[/workflow-state:planning]

[workflow-state:in_progress]
Implementation allowed. Main owns lifecycle/git. Load nonllis-before-dev before edits, nonllis-check for checks/review. Stop if unavailable. Only raise tiers. Get approval for scope changes.
For `large` verify each ≤45-minute Plan slice.
For every tier, review every diff line and new file, run full checks, fix and retest. Block commits until passed. Record self-check in journal after archive.
Load nonllis-update-spec before commit, /nonllis-finish for `nonllis_task` `action: "close"` once in main after merge. Use `Task: <name>` in each work commit. Squash `wip:` before merge or archive. Never amend or push. If asked to defer, stop before commit, archive and journal.
[/workflow-state:in_progress]

[workflow-state:review_pending]
Resolve the settings warning and restart before continuing. Preserve existing approval and independent review requirements. Missing required reviews block commits and close-out.
[/workflow-state:review_pending]
