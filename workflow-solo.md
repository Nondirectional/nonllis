# 单模型工作流

暂停派发时沿用 workflow.md 的任务分级、审批、工作树、提交与归档规则。仅明确关闭时使用 in_progress 自检流程。配置异常时以 review_pending 代替 in_progress。正式任务收尾按 `/nonllis-finish` 一次调用 `nonllis_task` `action: "close"`；旧 `finish`、`archive`、`nonllis_journal` 仅用于手动恢复。

[workflow-state:no_task]
No active task.
Answer questions and investigate directly without creating a task.
For an explicit handoff, verify the named task and PRD before start. 仅无任务、项目允许且明确低风险的小改可免建任务、审批、归档和日志。限单仓单层、至多两文件，不改契约和核心不变量，不触发大改。先读规范，逐行自检并全量验证，提交须另获授权。存疑或超界先停，保留并说明改动，建任务获批再继续。禁止拆单。 For other edits, call nonllis_task create first, load nonllis-brainstorm and write prd.md.
Use only the requested output format. Omit extra commentary.
[/workflow-state:no_task]

[workflow-state:planning]
Planning only. Write task artifacts only. Load nonllis-brainstorm and investigate directly.
`trivial`: PRD Goal, Requirements and Acceptance Criteria only. Otherwise add design.md for new interfaces, data structure changes or trade-offs across ≥3 modules. For `large`, plan ≤45-minute slices with verification commands.
Show the PRD and get approval before nonllis_task start. Approval covers necessary local commits within scope.
[/workflow-state:planning]

[workflow-state:in_progress]
Implementation allowed. Load nonllis-before-dev and nonllis-check. Work directly. Only raise tiers. For `large` verify each ≤45-minute Plan slice.
For every tier, review every diff line and new file yourself, run full checks, fix defects and retest. Record the self-check in the journal after archive. Block commits until checks pass.
Squash `wip:` checkpoints before merge. Never amend or push. After checks pass run nonllis-update-spec. Include task files in one work commit by default, split by logical change or add fixes as needed. Include `Task: <name>` in each body. Get approval for scope changes. Use absolute code roots. If asked to defer, stop before commit, archive and journal. Otherwise merge worktrees in main (nonllis_worktree merge or git merge --no-ff).
Check clean task paths and full work OIDs (%H). Then call `nonllis_task` `action: "close"` once in main with `name`, `summary`, `tests` and `review` (see `/nonllis-finish`). It archives, logs and commits only close-out files. Retry on interruption; on conflict stop and report completed steps.
[/workflow-state:in_progress]

[workflow-state:review_pending]
Resolve the settings warning and restart before continuing. Preserve existing approval and independent review requirements. Missing required reviews block commits and close-out.
[/workflow-state:review_pending]
