# 单模型工作流

暂停派发时沿用 workflow.md 的任务分级、审批、工作树、提交与归档规则。仅明确关闭时使用 in_progress 自检流程。配置异常时以 review_pending 代替 in_progress。

[workflow-state:no_task]
No active task.
For an explicit handoff, verify the named task and PRD before start. For new edits, call nonllis_task create first, then load nonllis-brainstorm and write prd.md. Answer questions and investigate directly without creating a task. Use only the requested output format. Omit extra commentary.
[/workflow-state:no_task]

[workflow-state:planning]
Planning only. Write task artifacts only. Load nonllis-brainstorm and investigate directly.
For trivial, write only PRD Goal, Requirements and Acceptance Criteria. Otherwise add design.md for new interfaces, data structure changes or trade-offs across ≥3 modules. For large, plan ≤45-minute slices with verification commands.
Show the PRD and get approval before nonllis_task start. Approval covers necessary local commits within scope.
[/workflow-state:planning]

[workflow-state:in_progress]
Implementation allowed. Load nonllis-before-dev first. Work directly. Only raise tiers. For large verify each ≤45-minute Plan slice.
Load nonllis-check. For every tier, review every diff line and new file yourself, run full checks, fix defects and retest. Record the self-check in the journal. Block commits until checks pass.
Squash wip: checkpoints before merge or archive. Never amend or push. After checks pass run nonllis-update-spec. Default to one work commit, split by logical change or add fixes as needed. Include Task: <name> in each body. Get approval for scope changes.
Use absolute code roots. Merge worktrees in main via nonllis_worktree merge or git merge --no-ff without worktree.json. Run /nonllis-finish in main for archive, journal and close-out commit.
[/workflow-state:in_progress]

[workflow-state:review_pending]
Resolve the settings warning and restart before continuing. Preserve existing approval and independent review requirements. Missing required reviews block commits and close-out.
[/workflow-state:review_pending]
