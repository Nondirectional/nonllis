# nonllis workflow

## Core Principles

1. Plan before code — `prd.md` exists and is approved before any implementation.
2. Specs are read, not recalled — open `.nonllis/spec/index.md` and the files it points to before editing.
3. Persist everything — research, decisions, and lessons go into task files or `spec/`; conversations get compacted, files don't.
4. One task at a time — finish or archive the active task before starting another.
5. Capture learnings — run `nonllis-update-spec` before the work commit, so the deposits travel with the code.
6. Repo-level actions live in the main checkout — in a git worktree you implement and commit only; `archive` and `journal` are refused there by the tools. Check the injected `Checkout:` line to know where you are.
7. Worktree lifecycle is a tool, not a ritual — when `.nonllis/worktree.json` exists, `nonllis_worktree up|merge|down` owns branch/worktree creation, the task-dir move and teardown. Never copy a task directory between checkouts by hand; `nonllis_worktree status` explains a half-built state. Keep a new task dir uncommitted until `up` has moved it — committing it on the base branch makes `up` refuse (the new worktree would get a second copy).

## Phase Index

Plan     → create task → write prd.md (+ design.md if needed) → user approves → start
Execute  → worker implements → reviewer checks → fix → repeat until clean → spec deposits (nonllis-update-spec)
Finish   → one commit gate approving two commits (work, then close-out) → commit the work → merge in the main checkout (`nonllis_worktree merge` when worktree.json exists, else `git merge --no-ff`) → archive + journal there → commit the close-out → `nonllis_worktree down` once the worktree is retired

### Gates

- **start gate**: `nonllis_task start` only after the user has read and approved `prd.md`.
- **commit gate**: one gate per task, two commits by default — commit 1 "work" (implementation + `prd.md` / `design.md` / `research/` + spec deposits written before the gate), commit 2 "close-out" (archive move + journal + workspace index, message `chore(task): <name> 归档与 journal`). Show the whole batch plan at once and wait for a single confirmation, then execute in order: the work commit before archiving, the close-out commit after `archive` + `journal`. Spec written only as a finish backstop (after the gate) rides the close-out commit. A third `docs(spec)` commit is an exception, only when the deposits are unrelated to the implementation. Never `--amend`, never `push`.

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
Implementation allowed. Dispatch worker via acp_delegate with the Active task prefix and file paths; then reviewer; fix and repeat until reviewer is clean. Load nonllis-before-dev before editing code yourself and nonllis-check after. When done: load nonllis-update-spec, then present ONE commit plan covering two commits — the work commit (implementation + task artifacts + spec deposits) and the close-out commit (archive + journal) — and wait for a single approval, then run /nonllis-finish, which executes the close-out commit. In a worktree, finish means: commit the work here, then merge into the main checkout (`nonllis_worktree merge` when worktree.json exists, else `git merge --no-ff`), then archive + journal + close-out commit there — the tools refuse archive/journal here.
[/workflow-state:in_progress]
