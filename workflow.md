# nonllis workflow

## Core Principles

1. Plan before code — `prd.md` exists and is approved before any implementation.
2. Specs are read, not recalled — open `.nonllis/spec/index.md` and the files it points to before editing.
3. Persist everything — research, decisions, and lessons go into task files or `spec/`; conversations get compacted, files don't.
4. One task at a time — finish or archive the active task before starting another.
5. Capture learnings — before archiving, run `nonllis-update-spec`.
6. Repo-level actions live in the main checkout — in a git worktree you implement and commit only; `archive` and `journal` are refused there by the tools. Check the injected `Checkout:` line to know where you are.
7. Worktree lifecycle is a tool, not a ritual — when `.nonllis/worktree.json` exists, `nonllis_worktree up|merge|down` owns branch/worktree creation, the task-dir move and teardown. Never copy a task directory between checkouts by hand; `nonllis_worktree status` explains a half-built state. Keep a new task dir uncommitted until `up` has moved it — committing it on the base branch makes `up` refuse (the new worktree would get a second copy).

## Phase Index

Plan     → create task → write prd.md (+ design.md if needed) → user approves → start
Execute  → worker implements → reviewer checks → fix → repeat until clean
Finish   → update spec → commit plan (user approves once) → merge in the main checkout (`nonllis_worktree merge` when worktree.json exists, else `git merge --no-ff`) → archive + journal there → `nonllis_worktree down` once the worktree is retired

### Gates

- **start gate**: `nonllis_task start` only after the user has read and approved `prd.md`.
- **commit gate**: before any `git commit`, show the batch plan (files grouped by commit, messages) and wait for one confirmation. Never `--amend`, never `push`.

### Task-creation rule

Do not ask whether to create a task. If this turn will modify repository files, call `nonllis_task create` first. For questions, read-only exploration, or when the user says no task, skip it.

### Sub-agent dispatch

- Map: research → `researcher`, implement → `worker`, check → `reviewer` (via acp_delegate).
- The dispatch `task` must start with `Active task: .nonllis/tasks/<name>` and include absolute paths to `prd.md`, `design.md` (if present), and `.nonllis/spec/index.md`. Sub-agents read files themselves; do not paste file contents.
- `worker` must not `git commit` / `push` / `merge` / `--amend`. No nested dispatch.

<!-- Per-turn breadcrumb blocks. The extension injects the block whose tag matches task.json.status (or no_task). -->

[workflow-state:no_task]
No active task. If this turn will modify repository files, call nonllis_task create first, then load the nonllis-brainstorm skill and write prd.md. For questions or read-only work, answer directly.
[/workflow-state:no_task]

[workflow-state:planning]
Task is in planning. Load nonllis-brainstorm if requirements are unclear; keep prd.md focused on requirements and acceptance criteria. Write design.md only when the task adds an interface, changes a data structure, or trades off across 3+ modules. When prd.md is complete, show it to the user and ask for approval before nonllis_task start. Do not edit product code yet.
[/workflow-state:planning]

[workflow-state:in_progress]
Implementation allowed. Dispatch worker via acp_delegate with the Active task prefix and file paths; then reviewer; fix and repeat until reviewer is clean. Load nonllis-before-dev before editing code yourself and nonllis-check after. When done: load nonllis-update-spec, then present the commit plan and wait for approval, then run /nonllis-finish. In a worktree, finish means: commit here, then merge into the main checkout (`nonllis_worktree merge` when worktree.json exists, else `git merge --no-ff`), then run archive/journal there — the tools refuse them here.
[/workflow-state:in_progress]
