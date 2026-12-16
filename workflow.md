# nonllis workflow

## Core Principles

1. Plan before code — `prd.md` exists and is approved before any implementation.
2. Specs are read, not recalled — open `.nonllis/spec/index.md` and the files it points to before editing.
3. Persist everything — research, decisions, and lessons go into task files or `spec/`; conversations get compacted, files don't.
4. One task at a time — finish or archive the active task before starting another.
5. Capture learnings — run `nonllis-update-spec` before the work commit, so the deposits travel with the code.
6. Repo-level actions live in the main checkout — in a git worktree you implement and commit only; `archive` and `journal` are refused there by the tools. Check the injected `Checkout:` line to know where you are. The task root and the code root are separate: when the injected `Code root:` line appears (a worktree task held by a main-checkout session, or a polyrepo task tree via `task.json.worktree_path`), use absolute paths under it for file tools and `git -C <Code root>` for git — the session cwd never changes.
7. Worktree lifecycle is a tool, not a ritual — when `.nonllis/worktree.json` exists, `nonllis_worktree up|merge|down` owns branch/worktree creation, the task-dir move and teardown. `up` keeps this session's pointer and points it at the task in the worktree (no new session needed — `nonllis_task start` confirms it, idempotent when already in_progress); read specs and edit files through the injected `Code root:`. The injected `Worktree env:` line carries the provisioned slot/ports/project/env when the project declares them; `Specs to read:` lists the spec files whose `applies-to` matches the task's changed files — read those first, not the whole spec tree. Never copy a task directory between checkouts by hand; `nonllis_worktree status` explains a half-built state. Keep a new task dir uncommitted until `up` has moved it — committing it on the base branch makes `up` refuse (the new worktree would get a second copy).

## Phase Index

Plan     → create task → write prd.md (+ design.md if needed) → user approves → start
Execute  → implement and validate → self-check (trivial or below threshold) or independent read-only review (normal threshold hit or large) → implementer fixes and retests → repeat required review until clean → spec deposits (nonllis-update-spec)
Finish   → commit plan pre-authorized at prd approval (work, then close-out) → commit the work → merge in the main checkout (`nonllis_worktree merge` when worktree.json exists, else `git merge --no-ff`) → archive + journal there → commit the close-out → `nonllis_worktree down` once the worktree is retired

### Gates

- **start gate**: `nonllis_task start` only after the user has read and approved `prd.md`.
- **commit gate**: the gate opens **at prd approval, not after implementation** — when the user approves `prd.md`, agree the number of **work** commits too and pass it to `nonllis_task start` as `commits=<n>`; it lands in `task.json` as `commit_plan` (the close-out commit is not counted — `archive` runs before it). After implementation, show the batch plan once and execute it; do not ask a second time.
  - Shape: commit 1 "work" (implementation + `prd.md` / `design.md` / `research/` + spec deposits written before the gate), commit 2 "close-out" (archive move + journal + workspace index, message `chore(task): <name> 归档与 journal`). A third `docs(spec)` commit only when the deposits are unrelated to the implementation.
  - **Every work commit body carries a line `Task: <task-dir-name>`.** `archive` counts those lines against `commit_plan`: mismatch → one explicit `confirmCommits=true`; zero matches (legacy tasks without the line) → check skipped with a note, never a hard failure.
  - `archive` runs after work commits. If blocked, resolve the mismatch before the close-out commit.
  - **Checkpoints are allowed but must be squashed.** A commit whose subject starts with `wip:` is a throwaway checkpoint on a task branch: it must carry the same `Task: <name>` line so `archive` can see it, it is excluded from the `commit_plan` count, and `archive` refuses while any remain. Squash with `git reset --soft` + one commit — never `--amend`. Never `push`.

### Task tiers

`task.json` 的 `tier` 决定这套流程走多重的仪式。`start` 时写入，之后**只能升不能降**（降档等于任务尾段自己省掉该有的 review）：

| tier | 判据 | `design.md` | 独立 reviewer | 切片 |
|---|---|---|---|---|
| `trivial` | 单层、≤2 文件、无契约变更、无注入/指针改动 | 不写 | 不派：主模型逐行复核 diff + 跑全量校验，结论进 journal | — |
| `normal` | 默认；推断不确定也落这里 | 按既有触发条件 | 命中阈值才派（见 `### Sub-agent dispatch`） | 建议 |
| `large` | 跨**可执行**层（≥2 个顶层目录且含 `extensions/`）/ 碰不变量 / 新增接口 / 预估 diff > 300 行 | 按既有触发条件 | 派（判据即阈值，恒命中） | 强制，每片 ≤45 分钟且自带验证命令 |

- **推断（`start`）**：prd 里的 `Tier: <档>` 声明 > `design.md` 存在（→ `large`）> `normal`（判不出来就落 normal：宁可多点仪式）。纯文档改动（只碰 `skills/` / `prompts/` / `docs/` / `.nonllis/spec/`）没有可执行面，按意图落 `normal`，但**跨层仍命中 reviewer 阈值**——文档接缝真会漏。**永不自动推断 `trivial`**——缺少证据（没写 design.md）不等于证据表明改动简单。
- **注入**：state 段的 `Tier:` 行只在 `task.json` 真的带该字段时出现；旧任务不迁移，缺省按 normal。
- **「碰不变量」白名单**：`pointers.ts` 指针读写、`context.ts` 注入段构造、`makeExecFn` 适配器、`worktree.ts` 路径解析。

- **提交形态不在档位范围内**：档位只影响 `design.md` / reviewer / 切片，提交笔数一律按 `### Gates` 与 `commit_plan` 执行。`trivial` **仍是两笔**——`journal` 的 `commits` 要求 oid 可解析，而承载 journal 的提交无法引用自己的 oid，单笔与这条契约直接冲突（`12-14-batch-gates` 的结论）。trivial 省的是**往返**，不是提交。
### Task-creation rule

For new work that modifies project files, call `nonllis_task create` first. For questions, read-only exploration, or when the user says no task, skip it.

### Sub-agent dispatch

- The main session alone manages tasks, worktrees, journal and git writes. No nested dispatch. Never adopt another window’s task from a mirror. With no project, delegation needs no initialization.
- Choose roles as needed via acp_delegate. Read-only roles return findings without writing files. `researcher` traces facts with file:line, `planner` proposes steps and verification, `oracle` advises on trade-offs and `reviewer` checks evidence and reports defects. The main session saves useful findings under the task’s `research/`.
- Only `worker` may implement as a sub-agent after approval. Parallelize independent work with one writer per file. No sub-agent may commit, push, merge or amend.
- Start each project dispatch with the current `Active task:` path (including `lines/<line>/` when present). Pass absolute PRD, optional design, spec index and actual code roots, customer line, goal, allowed files (default read-only), acceptance checks and expected evidence. Refresh after task or worktree changes. Agents read the files themselves.
- `trivial` self-checks. `normal` requires independent review for ≥2 top-level directories (including docs), an invariant change, a new public interface/tool signature, diff > 300 lines or no added test coverage (see `skills/nonllis-check/SKILL.md`). `large` always requires independent review.
- Implementers run lint/typecheck/tests. Give the independent `reviewer` the boundary, changed files, commands and results. Implementers fix and retest, then resubmit for independent review. Missing, failed or cancelled reviews stay pending and block commits. For self-check, the main session reviews every diff line and records the conclusion at journal time.

<!-- Per-turn breadcrumb blocks. The extension injects the block whose tag matches task.json.status (or no_task). -->

[workflow-state:no_task]
No active task. For an explicit handoff, verify the named task and PRD before start. For new project edits, call nonllis_task create first, then load the nonllis-brainstorm skill and write prd.md. For questions or read-only work, answer directly.
[/workflow-state:no_task]

[workflow-state:planning]
Planning only. The main session writes task artifacts. No product edits.
Use nonllis-brainstorm for open questions. When delegating via acp_delegate, use read-only `researcher` for facts, `planner` for steps or `oracle` for trade-offs. Save reports in research/ yourself as needed.
`trivial`: PRD Goal, Requirements and Acceptance Criteria only. Otherwise add design.md for a new interface, data structure change or trade-off across ≥3 modules. For `large`, slice ## Plan into ≤45-minute units with verification commands.
Show the PRD and ask for approval of the PRD and work commit count before nonllis_task start (pass commits, excluding close-out).
[/workflow-state:planning]

[workflow-state:in_progress]
Implementation allowed. Only the main session handles lifecycle and git writes.
Load nonllis-before-dev first. For independent implementation slices you may dispatch `worker` via acp_delegate with current task paths, exclusive files, goal and checks. No nested dispatch. Implementers run lint/typecheck/tests. Load nonllis-check.
- `trivial`: no design or independent review. Run full checks, review every diff line and record the conclusion at journal time.
- `normal` (default if Tier is missing): require independent read-only `reviewer` for ≥2 top-level directories, invariants, new public interfaces/tool signatures, diff > 300 lines or no added test coverage. Otherwise self-check as above.
- `large`: verify each ≤45-minute Plan slice. Always require independent read-only `reviewer`. Only raise tiers.
Send boundary, changed files and command results. Reviewers report only. Implementers fix, retest and resubmit. Missing, failed or cancelled reviews stay pending and block commits.
Squash all `wip:` checkpoints (allowed on any branch with `Task: <name>`, excluded from commit_plan) via `git reset --soft` before final work commits. Never amend or push.
After checks pass, run nonllis-update-spec and execute the pre-authorized work plan once (implementation, task artifacts and spec deposits, body `Task: <name>`). Use absolute code roots. Merge worktrees in main via nonllis_worktree merge or git merge --no-ff without worktree.json. Run /nonllis-finish in main for archive, journal and close-out commit.
[/workflow-state:in_progress]
