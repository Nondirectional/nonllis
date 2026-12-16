# nonllis workflow

## Core Principles

1. Plan before code — `prd.md` exists and is approved before any implementation.
2. Specs are read, not recalled — open `.nonllis/spec/index.md` and the files it points to before editing.
3. Persist everything — research, decisions, and lessons go into task files or `spec/`; conversations get compacted, files don't.
4. One task at a time — finish or archive the active task before starting another.
5. Capture learnings — run `$nonllis:nonllis-update-spec` before the work commit, so the deposits travel with the code.
6. Repo-level actions live in the main checkout — in a git worktree you implement and commit only; `archive` and `journal` are refused there by the tools. Check the injected `Checkout:` line to know where you are. The task root and the code root are separate: when the injected `Code root:` line appears (a worktree task held by a main-checkout session, or a polyrepo task tree via `task.json.worktree_path`), use absolute paths under it for file tools and `git -C <Code root>` for git — the session cwd never changes.
7. Worktree lifecycle is a tool, not a ritual — when `.nonllis/worktree.json` exists, `nonllis_worktree up|merge|down` owns branch/worktree creation, the task-dir move and teardown. `up` keeps this session's pointer and points it at the task in the worktree (no new session needed — `nonllis_task start` confirms it, idempotent when already in_progress); read specs and edit files through the injected `Code root:`. The injected `Worktree env:` line carries the provisioned slot/ports/project/env when the project declares them; `Specs to read:` lists the spec files whose `applies-to` matches the task's changed files — read those first, not the whole spec tree. Never copy a task directory between checkouts by hand; `nonllis_worktree status` explains a half-built state. Keep a new task dir uncommitted until `up` has moved it — committing it on the base branch makes `up` refuse (the new worktree would get a second copy).

## Phase Index

Plan     → create task → write prd.md (+ design.md if needed) → user approves → start
Execute  → worker implements → check (reviewer dispatched only when a threshold is hit) → fix → repeat until clean → spec deposits ($nonllis:nonllis-update-spec)
Finish   → commit plan pre-authorized at prd approval (work, then close-out) → commit the work → merge in the main checkout (`nonllis_worktree merge` when worktree.json exists, else `git merge --no-ff`) → archive + journal there → commit the close-out → `nonllis_worktree down` once the worktree is retired

### Gates

- **start gate**: `nonllis_task start` only after the user has read and approved `prd.md`.
- **commit gate**: the gate opens **at prd approval, not after implementation** — when the user approves `prd.md`, agree the number of **work** commits too and pass it to `nonllis_task start` as `commits=<n>`; it lands in `task.json` as `commit_plan` (the close-out commit is not counted — `archive` runs before it). After implementation, show the batch plan once and execute it; do not ask a second time.
  - Shape: commit 1 "work" (implementation + `prd.md` / `design.md` / `research/` + spec deposits written before the gate), commit 2 "close-out" (archive move + journal + workspace index, message `chore(task): <name> 归档与 journal`). A third `docs(spec)` commit only when the deposits are unrelated to the implementation.
  - **Every work commit body carries a line `Task: <task-dir-name>`.** `archive` counts those lines against `commit_plan`: mismatch → one explicit `confirmCommits=true`; zero matches (legacy tasks without the line) → check skipped with a note, never a hard failure.
  - `archive` runs before the close-out commit, so a blocked archive means no commit yet — fixing the plan first loses nothing.
  - **Checkpoints are allowed but must be squashed.** A commit whose subject starts with `wip:` is a throwaway checkpoint on a task branch: it must carry the same `Task: <name>` line so `archive` can see it, it is excluded from the `commit_plan` count, and `archive` refuses while any remain. Squash with `git reset --soft` + one commit — never `--amend`. Never `push`.

### Task tiers

`task.json` 的 `tier` 决定这套流程走多重的仪式。`start` 时写入，之后**只能升不能降**（降档等于任务尾段自己省掉该有的 review）：

| tier | 判据 | `design.md` | 独立 reviewer | 切片 |
|---|---|---|---|---|
| `trivial` | 单层、≤2 文件、无契约变更、无注入/指针改动 | 不写 | 不派：主模型逐行复核 diff + 跑全量校验，结论进 journal | — |
| `normal` | 默认；推断不确定也落这里 | 按既有触发条件 | 命中阈值才派（见 `### Sub-agent dispatch

- **Codex host constraints**. Use available Codex agents. If required independent review is unavailable, keep the review pending and never claim an independent reviewer ran.
- **Sub-agents never own lifecycle writes**. Only the root thread may manage tasks, worktrees, and the journal.`） | 建议 |
| `large` | 跨**可执行**层（≥2 个顶层目录且含 `extensions/`）/ 碰不变量 / 新增接口 / 预估 diff > 300 行 | 按既有触发条件 | 派（判据即阈值，恒命中） | 强制，每片 ≤45 分钟且自带验证命令 |

- **推断（`start`）**：prd 里的 `Tier: <档>` 声明 > `design.md` 存在（→ `large`）> `normal`（判不出来就落 normal：宁可多点仪式）。纯文档改动（只碰 `skills/` / 提示模板 / `docs/` / `.nonllis/spec/`）没有可执行面，按意图落 `normal`，但**仍命中 reviewer 阈值**——文档接缝真会漏。**永不自动推断 `trivial`**——缺少证据（没写 design.md）不等于证据表明改动简单。
- **注入**：state 段的 `Tier:` 行只在 `task.json` 真的带该字段时出现；旧任务不迁移，注入字节不变。
- **「碰不变量」白名单**：`pointers.ts` 指针读写、`context.ts` 注入段构造、`git.ts` 的 `makeExecFn` 适配器、`worktree.ts` 路径解析。

- **提交形态不在档位范围内**：档位只影响 `design.md` / reviewer / 切片，提交笔数一律按 `### Gates` 与 `commit_plan` 执行。`trivial` **仍是两笔**——`journal` 的 `commits` 要求 oid 可解析，而承载 journal 的提交无法引用自己的 oid，单笔与这条契约直接冲突（`12-14-batch-gates` 的结论）。trivial 省的是**往返**，不是提交。
### Task-creation rule

Do not ask whether to create a task. If this turn will modify repository files, call `nonllis_task create` first. For questions, read-only exploration, or when the user says no task, skip it.

### Sub-agent dispatch

- Map: research → `researcher`, implement → `worker`, check → `reviewer` (via Codex agents).
- **Dispatch is conditional, not ritual.** `trivial` never dispatches `reviewer`; `normal` / `large` dispatch only on a threshold hit (table in `$nonllis:nonllis-check`). Otherwise the implementer self-checks and the main model reviews the diff line by line, recording that review in the journal.
- **Validation is not outsourced, and the evidence you already paid for travels with the dispatch.** Whoever implements runs lint / typecheck / tests and reports the output; a dispatched `reviewer` gets those results, the change-boundary statement and the changed-file list, and confirms them first — rebuilding context from scratch is the expensive half.
- The dispatch `task` must start with `Active task: .nonllis/tasks/<name>` and include absolute paths to `prd.md`, `design.md` (if present), and `.nonllis/spec/index.md`. Sub-agents read files themselves; do not paste file contents.
- `worker` must not `git commit` / `push` / `merge` / `--amend`. No nested dispatch.

<!-- Per-turn breadcrumb blocks. The extension injects the block whose tag matches task.json.status (or no_task). -->

[workflow-state:no_task]
No active task. For a requested handoff, list existing tasks and read the named PRD. Use nonllis_task start with its name after approval or to adopt work already in progress. For new work that edits files, call nonllis_task create first, then load the $nonllis:nonllis-brainstorm skill and write prd.md. For questions or read-only work, answer directly.
[/workflow-state:no_task]

[workflow-state:planning]
Task is in planning. Check the injected `Tier:` line, if present.
- `trivial`: keep prd.md to Goal / Requirements / Acceptance Criteria, do NOT write design.md, get approval, then start. No slicing required.
- `normal` / `large`: load $nonllis:nonllis-brainstorm if requirements are unclear; write design.md only when the task adds an interface, changes a data structure, or trades off across 3+ modules. `large` must also slice the work in `## Plan` into ≤45-minute units, each with its own verification command.
When prd.md is complete, show it to the user and ask for approval of the PRD and work commit count before nonllis_task start (pass commits, excluding close-out). Do not edit product code while planning.
[/workflow-state:planning]

[workflow-state:in_progress]
Implementation allowed. Branch on the injected `Tier:` line (missing = `normal`). You may land `wip:` checkpoints on any branch (including `main`) — they must carry the same `Task: <name>` line, they are excluded from the `commit_plan` count, and `archive` refuses while any remain: squash with `git reset --soft` + one commit, never `--amend`.
- `trivial`: no design.md, no independent reviewer dispatch. Implement, run the project's full lint/typecheck/test yourself, then review the diff line by line and record that review in the journal.
- `normal`: dispatch worker via Codex agents with the Active task prefix and file paths; whoever implements runs the checks, and `reviewer` goes out only on a threshold hit (see Sub-agent dispatch) — otherwise self-check and record it in the journal. Load $nonllis:nonllis-before-dev before editing code yourself and $nonllis:nonllis-check after.
- `large`: as `normal`, plus ship slice by slice per `## Plan`, verifying each slice before moving on.
Tiers may only be raised, never lowered. When done: load $nonllis:nonllis-update-spec, then execute the plan pre-authorized at prd approval (commit 1: implementation + task artifacts + spec deposits, body carrying `Task: <name>`), and run $nonllis:nonllis-finish, which archives, journals and makes the close-out commit. Do NOT ask for a second approval — the gate already happened. Finish means: commit the work on the task branch, then merge into the main checkout (`nonllis_worktree merge` when worktree.json exists, else `git merge --no-ff`), then archive + journal + close-out commit there — the tools refuse archive/journal in a worktree checkout. When the session runs in the main checkout while the task lives in a worktree, `merge` brings the task dir back and the pointer follows; edit files via the injected `Code root:` in the meantime.
[/workflow-state:in_progress]
