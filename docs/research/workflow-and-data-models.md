# Trellis 工作流运行时体验 + 数据模型 + 工程约定调研报告

> 调研对象：/Users/non/Projects/Trellis（v0.6.17，dogfood 仓库本体）。只读调研，所有结论带 file:line。
> 行号基准：`.trellis/scripts/`、`.claude/hooks/`、`.trellis/workflow.md` 等为项目内实际文件（与 packages/cli/src/templates/ 源头副本一致性未逐字节核对，标注"未核实"处见文末）。

---

## 结论摘要

1. **运行时骨架 = 3 个 hook + 1 个 workflow.md + 一组 Python 脚本**。SessionStart hook 注入压缩上下文（first-reply 提示 + 当前状态 + Phase Index + task-status），UserPromptSubmit hook 每轮注入 `<workflow-state>` 面包屑（正文从 workflow.md 的 `[workflow-state:STATUS]` 块解析，无硬编码兜底），PreToolUse hook 在派发子代理时把 implement.jsonl/check.jsonl + prd/design/implement.md 物化注入。`.claude/settings.json:8-63`。
2. **workflow.md 是唯一事实源**：每轮面包屑、Phase Index、步骤 walkthrough、平台条件块全部在这一个文件里；脚本只是解析器（inject-workflow-state.py:4-23 明文声明）。nonllis 自写精简 workflow.md 可直接复用解析逻辑——tag 正则 `[workflow-state:([A-Za-z0-9_-]+)]`（inject-workflow-state.py:204-207）与步骤切分 `#### X.Y` 到下一个 `####`/`##`/`---`（workflow_phase.py:103-129）都极简。
3. **任务模型是"目录 + task.json(24 字段) + 上下文清单 jsonl"**：状态机 planning → in_progress → completed(archive 时同调用写入并移动目录)；activity 指针按 AI 会话存 `.trellis/.runtime/sessions/<context_key>.json`。个人单会话场景下 24 字段可裁到 ~10 字段，session 维度可退化成单指针文件。
4. **一次完整任务的摩擦点**：create 需先征得"建任务同意"，planning 产物需评审后才能 start（且 sub-agent 平台要求双 jsonl 各有 ≥1 条真实条目，否则 start 被门禁拒绝），commit 有一次性批量确认，finish-work 还有 archive/journal 两段自动 commit。对个人用户，jsonl 策展与多平台条件块是最明显冗余。
5. **spec 系统是三层指针结构**：index.md（Pre-Development Checklist + Quality Check 两段）→ 具体指南文件；guides/ 放跨包思维清单。个人项目建议：只留一个 spec/index.md + 少数高信号规则文件，靠 update-spec 时机维护。
6. **记忆系统 = journal（刻意写的会话记录）+ mem（读平台原生会话日志做 recall）双层**，职责互补不冗余；但 journal 的模板/轮转/index.md 自动区块对个人开发者偏重，可裁成单文件追加式。

---

## A. 端到端时间线（以 Claude Code / pi 为例）

前置：hook 注册在 `.claude/settings.json:8-63`（SessionStart startup/clear/compact → session-start.py；PreToolUse Task/Agent → inject-subagent-context.py；UserPromptSubmit → inject-workflow-state.py）。pi 平台等价物是 `.pi/extensions/trellis/index.ts`（2073 行，注册 `trellis_subagent` 工具 + system prompt 片段，见 index.ts:1836-1839）。

| # | 步骤 | 触发者 | 注入/输出文本（摘录） | 产生/修改文件 | 用户确认点 | 繁琐度 |
|---|------|--------|----------------------|--------------|-----------|:---:|
| 0 | 会话启动 | SessionStart hook | `<session-context>` + `<first-reply-notice>`（要求首次回复确认"Trellis SessionStart context loaded"）+ `<current-state>`（developer/git/task/journal 行数）+ `<trellis-workflow>`（Phase Index 摘要，剥掉 breadcrumb 块）+ `<guidelines>`（上下文顺序 + spec index 列表）+ `<task-status>`（NO ACTIVE TASK → 要求先分类本轮请求）+ `<ready>`。全文见 B-1 | 无 | 0（但要开口确认一次上下文加载） | 2 |
| 1 | 每轮用户输入 | UserPromptSubmit hook | `<workflow-state>\nTask: <id> (<status>)\n…正文…\n</workflow-state>`（正文取自 workflow.md tag 块；无任务时为 no_task 块） | 无 | 0 | 1 |
| 2 | 用户说"我想做 X" | 主模型（no_task 面包屑驱动） | "First classify the current turn and ask for task-creation consent…"（workflow.md:176-180）——**必须先问是否建任务** | 无 | **①建任务同意** | 3 |
| 3 | task.py create | 主模型 | create 写 task.json(status=planning) + 默认 prd.md + 空 implement.jsonl/check.jsonl（sub-agent 平台），并自动设会话指针（task_store.py:610-665）；stderr 打印 "Created task: MM-DD-slug" + Next Steps 清单（667-680） | `.trellis/tasks/MM-DD-slug/{task.json,prd.md,implement.jsonl,check.jsonl}` + `.trellis/.runtime/sessions/<key>.json` | 0（①已覆盖） | 2 |
| 4 | 需求探索 | trellis-brainstorm skill | "一次只问一个最高价值问题；能查代码就不问用户；每次回答后立即更新 prd.md"（SKILL.md 全文原则） | prd.md（复杂任务再加 design.md + implement.md） | ②prd 评审（问答即确认） | 2-3 |
| 5 | 研究（可选） | trellis-research 子代理 | 派发提示必须以 `Active task: <path>` 开头；产物必须落 `{TASK_DIR}/research/`（workflow.md:368-378） | research/*.md | 0 | 2 |
| 6 | 策展上下文 | 主模型（Phase 1.3） | "implement.jsonl / check.jsonl 每个至少 1 条真实 `{"file","reason"}` 条目才能 start；只放 spec/research，不放代码路径"（workflow.md:406-478） | implement.jsonl、check.jsonl | 0 | **4（个人最繁琐步）** |
| 7 | task.py start | 主模型 | start 门禁：双 jsonl 无真实条目 → 拒绝并列出策展命令（task.py:194-215）；成功后 status planning→in_progress、记录 branch、设会话指针 | task.json(status/branch) | **③start 评审确认**（workflow.md:481-495） | 3 |
| 8 | 实现 | trellis-implement 子代理 | PreToolUse hook 把 jsonl 引用文件（单文件 ≤32KB、总 ≤128KB）+ prd/design/implement.md 拼进子代理上下文（inject-subagent-context.py:537-587）；代理禁止 git commit/push/merge（agent md） | 代码 | 0 | 1 |
| 9 | 质量检查 | trellis-check 子代理 | 同上注入 check.jsonl + 产物；直接修问题 + lint/typecheck（inject-subagent-context.py:588-637） | 代码修复 | 0 | 1 |
| 10 | spec 更新 | trellis-update-spec skill | "即使结论是无需更新也要走一遍判断"（workflow.md:647-655） | .trellis/spec/**（如有） | 0 | 2 |
| 11 | commit | 主模型（Phase 3.4） | 五步流程：snapshot dirty → 学 git log 风格 → 分类"本会话改的/未识别的"→ 拟批量 commit 计划 → **一次性确认**（'ok'/'行' 执行，'我自己来' 中止，workflow.md:657-706） | git commits（先工作 commit，后簿记 commit） | **④commit 计划确认** | 3 |
| 12 | finish-work | /trellis:finish-work prompt | Step1 `get_context.py --mode record`（我的任务+git+recent commits）；Step2 脏路径分类（本任务未提交 → 退回 3.4）；Step3 `task.py archive`（status=completed、移 archive/YYYY-MM/、清指向它的 session 文件、自动 commit "chore(task): archive …"）；Step4 `add_session.py --title --commit --summary`（写 journal + index.md + 自动 commit "chore: record journal"）（.pi/prompts/trellis-finish-work.md 全文） | archive 移动 + journal-N.md + index.md + 2 类自动 commit | ⑤（仅当 record 发现其他完成任务时问一次 "[y/N]"） | 3 |

**对个人用户明显繁琐的点**：⑥ jsonl 双清单策展（步 6-7 的门禁）；多平台条件块让 workflow.md 709 行里一半是平台开关；developer identity/priority/assignee/PR 字段对单人无意义；"建任务同意"与"start 评审"两道确认可以合并成一道。

---

## B. 注入文本模板汇编（原文摘录）

### B-1. SessionStart 注入块（.claude/hooks/session-start.py:870-916）

```
<session-context>
Trellis compact SessionStart context. Use it to orient the session; load details on demand.
</session-context>

<first-reply-notice>
On the first visible assistant reply in this session, briefly acknowledge that Trellis SessionStart context loaded.
…（语言选择规则 + 一次性，不重复）(session-start.py:70-113)
</first-reply-notice>

<current-state>
Developer: non
Git: branch main; dirty 108 paths.
Current task: .trellis/tasks/12-10-remove-legacy-platforms; status=planning.
Active tasks: 14 total. Use `task.py list --mine` only if needed.
Journal: .trellis/workspace/non/journal-1.md, 7 / 2000 lines.
Spec indexes: N available.
</current-state>

<trellis-workflow>
# Development Workflow - Session Summary
Full guide: .trellis/workflow.md. Step detail: get_context.py --mode phase --step <X.Y>.
（= workflow.md 的 ## Phase Index 段，剥掉 [workflow-state:*] 块，session-start.py:505-560）
</trellis-workflow>

<guidelines>
Task context order for implementation/check: jsonl entries -> prd.md -> design.md if present -> implement.md if present. …
## Available indexes (read on demand) …
Discover more via: get_context.py --mode packages
</guidelines>

<task-status>
Status: PLANNING
Task: <title>
Present: prd.md, implement.jsonl, check.jsonl
Next-Action: …; Do not enter implementation until the user confirms start.
</task-status>

<ready>
Context loaded. Follow <task-status>. …
</ready>
```

task-status 全部分支（session-start.py:426-497）：`Status: NO ACTIVE TASK`（429-434，要求先分类本轮）/ `Status: STALE POINTER`（439-444，让用户跑 `task.py finish`）/ `Status: PLANNING` 无 prd（452-456：载入 brainstorm）/ PLANNING 有 prd（468-493：轻量可 PRD-only，复杂需 design+implement，未策展 jsonl 会提示）/ `Status: COMPLETED`（453-459：跑 finish-work）/ 其他（494-497：in_progress，按 jsonl→prd→design→implement 顺序读）。

### B-2. workflow-state 面包屑（全部 status，workflow.md）

Tag 合同注释：workflow.md:96-141（"SINGLE source of truth…脚本只解析，无兜底字典"；STATUS 字符集 `[A-Za-z0-9_-]+`；不变式：每个 `[required · once]` 步骤必须在对应面包屑里有 enforcement 行，否则模型会静默跳过）。解析器：inject-workflow-state.py:204-228（`load_breadcrumbs`），拼装：359-381（header `Task: <id> (<status>)` 或 `Status: <status>`）。

- `[workflow-state:no_task]`（workflow.md:176-180）：
  > No active task. First classify the current turn and ask for task-creation consent before creating any Trellis task. Simple conversation / small task: ask only whether this turn should create a Trellis task. … Complex task: ask the user if you can create a Trellis task and enter the planning phase. …
- `[workflow-state:planning]`（192-197）：
  > Load `trellis-brainstorm`; stay in planning. Lightweight: `prd.md` can be enough. Complex: finish `prd.md`, `design.md`, and `implement.md`; ask for review before `task.py start`. Multi-deliverable scope: consider a parent task plus … Sub-agent mode: curate `implement.jsonl` and `check.jsonl` … before start.
- `[workflow-state:planning-inline]`（205-210）：Codex inline 变体，"skip jsonl curation; Phase 2 reads artifacts/specs via trellis-before-dev"。
- `[workflow-state:in_progress]`（225-230）：
  > Tools: trellis-implement / trellis-research are sub-agent types only … Flow: trellis-implement -> trellis-check -> trellis-update-spec -> commit (Phase 3.4) -> /trellis:finish-work. Main-session default: dispatch implement/check sub-agents. Sub-agent self-exemption: … Dispatch prompt starts with `Active task: <task path from task.py current>`. Read context: jsonl entries -> prd.md -> design.md if present -> implement.md if present.
- `[workflow-state:in_progress-inline]`（237-241）：inline 流程 "trellis-before-dev -> edit -> trellis-check -> validation -> trellis-update-spec -> commit …"。
- `[workflow-state:completed]`（259-261）：`Code committed. Run /trellis:finish-work; if dirty, return to Phase 3.4 first.` —— 注释明说此块**当前是死代码**：archive 在同一调用里翻转 status 并移动目录，resolver 立即丢失指针（128-135）。
- 伪状态：`no_task`（无指针）、`stale_<source_type>`（指针指向不存在目录，inject-workflow-state.py:171-174）；未知 tag 兜底一行 "Refer to workflow.md for current step."（371-372）。
- 跳过机制：prompt 含关键词 `no-trellis`（可配）则本轮不注入（231、248-261）。

### B-3. 子代理上下文前缀

- 派发协议（所有平台）：派发提示第一行必须是 `Active task: <task path>`（workflow.md:219-223；pi extension 把这句话写进 system prompt promptSnippet，.pi/extensions/trellis/index.ts:1836-1839）。
- hook 注入头部（inject-subagent-context.py:881-909，Codex 原生路径）：
  ```
  <!-- trellis-hook-injected -->
  # Trellis Native <Role> Subagent
  You are the dispatched `trellis-<role>` role for this task. Perform that role directly; …
  Active task: {task_dir}
  ## Curated Context
  {jsonl 文件物化块 + prd/design/implement.md 物化块}
  ```
- 注入限额：单文件 32KB / 单产物 64KB / 总 128KB，可经 config.yaml `context_injection` 覆盖（.pi/extensions/trellis/index.ts:763-770，与 Python hook 逐字节对齐）。
- 子代理自加载（无 hook 平台，trellis-implement.md）：①派发提示的 Active task 行 ②`task.py current --source` ③都失败则问用户；然后读 `<task>/implement.jsonl` 每行 file → prd.md → design.md? → implement.md?；jsonl 无真实条目时降级自行选 spec，不阻塞。

### B-4. finish-work 提示（.pi/prompts/trellis-finish-work.md，全文四步见 A-12 行）

关键原话：Step2 分流——"Working tree has uncommitted code changes from this task: `<list>`. Return to workflow Phase 3.4 …"；"FYI, dirty files outside this task's scope — leaving them for the other window: `<list>`."；最终 git log 顺序约定：`<work commits>` → `chore(task): archive ...` → `chore: record journal`。

### B-5. trellis-start prompt（无 hook 平台手动等价，.pi/prompts/trellis-start.md）

四步：`get_context.py`（当前态）→ `--mode phase`（Phase Index）→ `--mode packages` + 读 guides/cli index（规范索引）→ 按 status+产物路由（planning+无 prd → 1.1 brainstorm；in_progress → 2.1 …）。

---

## C. 数据模型

### C-1. task.json 字段表（24 字段，task_store.py:526-551 写入；packages/core/src/task/schema.ts:18-72 为 TS 规范 + 字段序）

| 字段 | 类型 | 语义/写入时机 | nonllis 精简建议 |
|---|---|---|---|
| id / name | str | slug（两者同值） | 合并为 1 个 `name` |
| title | str | 必填非空（create 校验 331-350） | 保留 |
| description | str | 必填非空（同上） | 可并入 title/prd |
| status | str | planning→in_progress（start 133-139）→completed（archive 1351-1352） | 保留（核心状态机） |
| dev_type | null | 预留，恒 null | 删 |
| scope | str/null | PR 标题用（set-scope） | 删（单人无 PR 流） |
| package | str/null | monorepo 包归属 | 仅多包项目保留 |
| priority | str | P0-P3（create --priority） | 删或并入 notes |
| creator / assignee | str | 默认 developer（365-372） | 删（单人） |
| createdAt / completedAt | date | create / archive 写 | 保留 |
| branch | str/null | start 时自动记录当前分支（task.py:144-148） | 可选保留 |
| base_branch | str/null | PR 目标分支（create 509-524 解析默认分支） | 删（单人直连主干时无意义） |
| worktree_path | null | worktree 场景 | 删 |
| commit / pr_url | null | archive 校验用（无 branch 元数据时 archive 拒绝，可 --skip-branch-validation） | 删 |
| subtasks | list | 旧字段（与 children 并存） | 删 |
| children / parent | list/str | 父子树（create --parent 双向链接 579-608；archive 时清子任务 parent 1354-1421） | 可选保留（个人很少用） |
| relatedFiles | list | 恒 [] | 删 |
| notes | str | "" | 可选 |
| meta | dict | --meta k=v | 可选 |
| （hooks） | dict | task.json 可带 `hooks.after_create/start/finish/archive`（config.yaml:35-56；workflow.md "Adding a lifecycle hook"） | 可选保留（轻量通知） |

**nonllis 建议字段集**：`name, title, status, created_at, completed_at, branch?, parent?, notes?` ≈ 8 字段。目录名保留 `MM-DD-slug` 惯例（排序友好）。

### C-2. implement.jsonl / check.jsonl 记录格式

- 行格式：`{"file": "<repo 相对路径>", "reason": "<why>"}`；目录条目加 `"type":"directory"`（task_context.py:113-115）。
- seed：create 时写**空文件**（sub-agent 平台），不是占位行；旧版 `_example` 占位行被 validate 拒绝（task_context.py:16-23、321-325）。
- 放什么：spec index/指南 + research/*.md；**不放**代码文件（`.ts/.py/...` 后缀在 spec/task 目录外会触发 hygiene 警告，55-73）。
- 门禁：`task.py start` 要求两文件各有 ≥1 条真实条目，否则拒绝并提示 `--allow-empty-context`（task.py:194-215）；session-start hook 也用同一 `curated_entry_count` 判 ready（session-start.py:116-135）。
- nonllis 建议：合并为单个 `context.jsonl`（或干脆删掉，改为自动注入 spec/index.md + task 目录内 research/*）。

### C-3. 会话指针文件 `.trellis/.runtime/sessions/<context_key>.json`

实际样例（本仓库）：`pi_01a25dd1-0a52-7276-a2f6-76492d5f5099.json`：
```json
{"platform":"pi","last_seen_at":"2026-12-10T02:47:18Z","current_task":".trellis/tasks/12-10-remove-legacy-platforms","current_run":null}
```

- context key 解析链（active_task.py:514-551）：①`TRELLIS_CONTEXT_ID` 环境覆盖 ②hook input 的 session_id/conversation_id/transcript_path（嵌套查找 277-300）③平台 env（表只收**已核实**名字：CLAUDE_CODE_SESSION_ID、CODEX_THREAD_ID、DSH_SESSION_ID、CURSOR_CONVERSATION_ID 等，70-140）④shell ticket（hook 在 shell 命令前写 30 秒票据，`_lookup_shell_ticket_context_key` 484-511；两个并发窗口同时活跃时放弃解析，宁降级不串号）。
- key 格式：`<platform>_<sanitized-id>` 或 `transcript` 用 sha256 前 24 位（312-320）。
- stale 判定：指针解析出的任务目录不存在 → `stale=true`（638-639），hook 显示 STALE POINTER。
- 多会话并发：每会话一个文件互不影响；class-2 子代理可用 `allow_single_session_fallback`——**仅当恰好存在 1 个 session 文件**才借用（678-697）。
- git worktree：`.developer` 从主 checkout 继承读取（paths.py:103-130 注释）；worktree + auto-commit 时 journal 会自动合并但 index.md 冲突"预期且安全"（add_session.py:253-274）。
- archive 时 `clear_task_from_sessions` 删除所有指向该任务的 session 文件（task_store.py:1423-1425；active_task.py:781-802）；rename 则改指（repoint_task_in_sessions 805+）。
- **nonllis 建议**：单会话场景 = 一个 `.nonllis/RUNTIME/active-task` 文本文件存任务目录名；要防多窗口再加可选 session 后缀。key 解析链/票据/平台 env 表全部可删（pi 只需在 hook 里传或直接读 cwd 推断）。

### C-4. journal 条目与 index.md（add_session.py）

- CLI 参数（1456-1503）：`--title`(必填) `--commit`(逗号分隔 OID，`-`=planning session，无法本地解析即失败) `--commit-subject OID=SUBJECT` `--summary` `--content-file/--stdin` `--package` `--branch`(默认自动探测：task.json.branch → 当前分支) `--change/--test/--next-step`(可重复 bullet) `--idempotency-key`(重试幂等) `--no-commit`。
- commit 证据：每个 OID 用 `git show -s --format=%s` 解析真实 subject，解析失败即中止——"no placeholder path"（372-400）。**不自动从 git log 抓取**，由调用方显式传 hash。
- 条目模板（generate_session_content 897-952）：`## Session N: <title>` + marker 行（幂等指纹）+ `**Date**` + `**Task**`(+Package/Branch 行) + `### Summary` + `### Main Changes`（bullets 或自由文本）+ `### Git Commits`（`| Hash | Message |` 表）+ `### Testing`（`- [OK] …`）+ `### Status`（`[OK] **Completed**`）+ `### Next Steps`。
- 轮转：journal 文件 >`max_journal_lines`(默认 2000，config.yaml:15) 时新建 `journal-(N+1).md`，头部注明"Continuation from journal-N.md (archived at ~2000 lines)"（add_session.py:324-341、~1242）。
- index.md：`@@@auto:current-status`（Active File/Total Sessions/Last Active）、`@@@auto:active-documents`（文件行数表）、`@@@auto:session-history`（`| # | Date | Title | Commits |`）三段自动区块（update_index 957-1010；实例 .trellis/workspace/kleinhe/index.md）。
- auto-commit：默认 on；`session_commit_message: "chore: record journal"`（config.yaml:12）；archive 走独立 `chore(task): archive ...`。
- mem 模块分工：journal 是"刻意写的摘要"，mem 是读 `~/.claude/projects/`、`~/.codex/sessions/`、pi 会话目录的**原始对话检索**（list/search/extract/context，可按 task.py create/start 边界切 phase；trellis-session-insight/SKILL.md:12-16、55-65）。两者互补不冗余。
- **nonllis 建议**：单文件 `journal.md` 追加式（一行式条目或 5 行小节），删 index.md 自动区块与轮转；mem 层若 pi 本身有会话历史检索则整个不需要。

---

## D. skills / agents / prompts 全景

### D-1. skills（.agents/skills/ 与 .pi/skills/ 双份，后者缺 start/continue/finish-work）

| skill | 触发（description 摘要） | 关键动作 | 读/写 | 调脚本 |
|---|---|---|---|---|
| trellis-brainstorm | 需求不清/多方案/新功能 | 一次一问；先查代码后提问；答题即更新 prd；复杂任务产出 design+implement | 写 task 目录产物 | create 由主流程调 |
| trellis-start | 新会话/恢复上下文（无 hook 平台） | 4 步：context→phase→packages→路由 | 读全部 | get_context.py ×3 |
| trellis-continue | 回到进行中任务 | 按 status+产物路由到步骤号，再拉 `--mode phase --step X.Y --platform pi` | 读 | get_context.py |
| trellis-before-dev | 写代码前 | 读 prd/design/implement → packages → spec index 的 Pre-Dev Checklist → guides → 非平凡任务先声明变更边界（SKILL.md:5-60） | 读 spec | get_context.py --mode packages |
| trellis-check | 代码写完/提交前 | diff → 读产物+spec Quality Check → lint/type/test → 五类清单（代码/测试/spec 同步/scope 纪律/跨层） | 可修代码 | get_context.py |
| trellis-update-spec | 学到值得沉淀的东西 | code-spec 优先：可执行契约（签名/字段/错误矩阵/7 段结构）；触发条件表 | 写 .trellis/spec/ | — |
| trellis-break-loop | 同一 bug 反复修 | 5 维分析：根因类别(A-E)/为何前次修复失败/预防机制/系统性扩展/知识落盘 | 写 spec/guides | — |
| trellis-finish-work | 收尾 | A-12 四步 | archive+journal | get_context --mode record、task.py archive、add_session.py |
| trellis-session-insight | "上次怎么解的"类问题 | trellis mem search/extract/context；"capability skill, not workflow"，无强制写回 | 只读 | trellis mem |
| trellis-spec-bootstrap | 建/刷新 spec | 单代理闭环：分析仓库→划包层→写实例化文档→验证无占位符 | 写 spec | — |
| trellis-meta | 修改 Trellis 本身 | 本地架构地图 + 定制入口（references/ 12+ 篇） | 任意 | — |
| trellis-channel | 多代理协作 | channel 运行时（个人版无价值） | — | trellis channel |
| contribute / python-design / ts-sdk-author / first-principles-thinking | 开发 Trellis 本体 / 写 Python / 写 TS SDK / 第一性原理分析 | 见 F | — | — |

相互引用：brainstorm←workflow 1.1；before-dev/check←Phase 2 或 Codex inline；update-spec←Phase 3.3；break-loop←Phase 3.2；session-insight←brainstorm 重叠旧工作时。

### D-2. sub-agents（.pi/agents/）

| agent | model | tools | 输出要求 |
|---|---|---|---|
| trellis-research | 未指定（继承） | read, write, bash, find, grep | 只写 `<task>/research/<topic>.md`；只回报路径+摘要 |
| trellis-implement | 未指定 | read, write, edit, bash, find, grep | 禁 commit/push/merge；报告改动文件+验证结果；递归守卫（不得再派 implement/check） |
| trellis-check | 未指定 | 同上 | 检查并**直接修**；跑 lint/typecheck；报告修复+验证 |

三者都带"Required: Load Trellis Context First"自加载段（implement/check 有，research 靠派发提示）。model/tools 差异：三者 tools 集几乎相同，差别在职责与禁区，**无模型分级**（未核实与其它平台是否一致）。

### D-3. prompts（.pi/prompts/）：trellis-start（4 步手动上下文）、trellis-continue（按 status 路由表）、trellis-finish-work（4 步收尾）——内容已并入 B-4/B-5 与 A-12。

---

## E. "个人版 nonllis 工作流"建议

### E-1. 最少步骤工作流（把 3 阶段压成 2 门禁）

保留的门禁：① **start 门禁**（prd 评审后人工点头才 in_progress——这是 Trellis 防止模型跳过规划的核心 invariant）；② **commit 计划一次性确认**（3.4 的批量 commit + 未识别文件单列，直接搬）。可去掉：建任务同意（个人版默认"描述了实现意图即建任务"，或在面包屑里降为提示）；finish-work 的 archive 二次确认。

裁剪后的循环：
1. **每轮**：workflow-state 面包屑（从自己的 workflow.md 解析，tag 机制照搬）。
2. **planning**：写 prd.md（复杂才加 design.md）；**无 jsonl 策展**——上下文注入改为自动：spec/index.md + task 目录 research/* 全量注入（限额照抄 32K/128K）。
3. **start**：确认 → status=in_progress、记 branch。
4. **implement/check**：保留双子代理 + "Active task:" 前缀 + 递归守卫（这部分与 pi 的 acp_delegate 天然契合：research→researcher、implement→worker、check→reviewer）。
5. **finish**：一条命令串起 update-spec 提醒 → commit 计划确认 → archive（写 completed_at、移 archive/、清指针）→ journal 追加（单文件）。

### E-2. 文件布局建议

```
~/Projects/<proj>/
├── .nonllis/
│   ├── workflow.md            # 唯一事实源：Phase Index + [workflow-state:*] + 步骤 walkthrough（目标 ≤200 行，无平台块）
│   ├── spec/
│   │   ├── index.md           # Pre-Dev Checklist + Quality Check 两段（结构照抄）
│   │   └── *.md               # 少数高信号规则（错误处理、约定、踩坑）
│   ├── tasks/
│   │   ├── MM-DD-slug/        # task.json(8字段) + prd.md + design.md? + research/
│   │   └── archive/YYYY-MM/
│   ├── journal.md             # 单文件追加，超长再轮转
│   └── RUNTIME/
│       └── active-task        # 单指针文件（内容=任务目录名）
├── hooks/（或 .pi/extensions/nonllis/）
│   ├── session-start.py       # 砍掉：多平台探测/legacy 警告/update hint，只留 current-state + workflow 摘要 + task-status
│   └── workflow-state.py      # 只保留 tag 解析 + 拼装（~100 行）
└── scripts/nonllis.py         # 单文件 CLI：create/start/finish/archive/add-session（目标 ≤500 行，对照 Trellis 12034 行）
```

### E-3. 元认知 skills 取舍（问题 8）

- **break-loop**：5 维根因分类表本身质量高，但**价值在事后落盘**（写进 spec），个人版保留为 update-spec 的一个触发场景即可，不必独立 skill。
- **trellis-meta**：是"改 Trellis 本身"的说明书，对 nonllis 无用（nonllis 是自己的，直接改源码）。
- **first-principles-thinking**：6 阶段方法论（公理→本质→假设挑战→向上推理→验证），通用思维工具，与 Trellis 无耦合；个人愿意用时与 Trellis 无关——**不属于工作流内核**。
- **session-insight**：如果 pi 原生会话历史可检索，mem 层冗余；否则"何时该翻旧对话"的触发清单（SKILL.md:19-27）值得抄进 nonllis 文档一页。

---

## F. 工程约定继承清单

**AGENTS.md vs CLAUDE.md 关系**：AGENTS.md 是 TRELLIS:START 托管块（指针型：指向 workflow/spec/workspace/tasks 四目录，AGENTS.md:1-17）+ GitNexus 使用规约；CLAUDE.md 是通用行为守则（先想后写/最小改动/外科手术式修改，CLAUDE.md:1-30+）。两者正交：一个"项目里去哪找事实"，一个"怎么 behave"。

**值得 nonllis 直接继承**：
1. **"Specs injected, not remembered"**（workflow.md Core Principles:3-9 五条全收）。
2. **workflow.md 单一事实源 + 脚本只是解析器**的架构（改提示文本零脚本改动）。
3. **不变式测试**：每个 required·once 步骤必须在面包屑有 enforcement 行（workflow.md:128-135 记录了两次真实事故）。
4. **commit 三段序**：work commits → archive commit → journal commit，禁 amend、禁 push（workflow.md:680-692）。
5. **spec index 双段结构**（Pre-Development Checklist + Quality Check，spec/cli/backend/index.md:43-81）+ "index 是指针不是目标"。
6. **错误处理哲学**："define errors out of existence"、深度模块、类型优先（python-design SKILL.md 目录 33-405，九原则+红旗清单）——nonllis 脚本用 Python 时直接当编码规范。
7. **Conventional Commits + 分支自 main + PR 流**（CONTRIBUTING.md:103-145）——个人版可只留 commit type 约定。
8. **指引语言的"可见降级"**：hook 找不到 tag 就输出通用行让用户看见并修复，不做静默兜底（inject-workflow-state.py:209-228）。
9. **保留"研究产物必须落盘"**（research/*.md），会话会压缩、文件不会。

**不值得继承**：22 平台注册/探测、shell ticket、monorepo spec_scope、GitNexus 强制 impact 分析、channel 运行时、双包发布约定（ts-sdk-author）、worktree 继承逻辑。

---

## 附：关键调用链

```
用户回车 → UserPromptSubmit hook (settings.json:52-63)
  → find_trellis_root (inject-workflow-state.py:80-90)
  → load_breadcrumbs: workflow.md tag 块 (209-228)
  → resolve_active_task: sessions/<key>.json (active_task.py:646-676)
  → build_breadcrumb → additionalContext JSON

task.py start (task.py:154-273)
  → resolve_task_dir → jsonl 门禁 (194-215)
  → set_active_task 写 sessions/<key>.json (active_task.py:732-760)
  → _record_start_state: status/branch (100-152) → after_start hooks

主模型派发 trellis-implement (pi: trellis_subagent 工具 index.ts:1827+)
  → PreToolUse hook (inject-subagent-context.py)
  → resolve_active_task(限 session 源) → 读 implement.jsonl 逐条物化 (461-505)
  → + prd/design/implement.md (537-587, 限额 32K/64K/128K)
  → 子代理自加载守卫 (trellis-implement.md)

/task finish-work (prompts/trellis-finish-work.md)
  → get_context.py --mode record (session_context.py:803-880)
  → task.py archive (task_store.py:1257-1450): 校验→status=completed→清子链→清 sessions→移动→auto-commit
  → add_session.py (1456+): 解析 commit subject→渲染条目(897-952)→追加 journal→轮转检查→更新 index.md→auto-commit
```

## 待确认（未核实项）

- `.trellis/scripts/` 实际副本与 `packages/cli/src/templates/trellis/scripts/` 源头是否逐字节一致：未 diff（本次抽查 task.py/create 路径行为与文档一致）。
- docs-site submodule 未 checkout，第 10 问（官方文档叙事）只能以 README 兜底：README.md:100-118 有 FAQ "Is Trellis for solo developers or teams?"（答案：solo 用它做记忆与可重复工作流，teams 得益更大；specs 进 repo、journal 按 developer 分目录防冲突）。Quick Start/Real-World Scenarios/Best Practices 页面内容未读到——**未找到本地源，需联网或 checkout 后补查**。
- trellis-research.md 无 tools 差异化模型配置（pi agents 均未指定 model）——其它平台是否给 check/implement 配更强模型，未核实。
- `task.py create-pr`：workflow.md:71 仍列有该子命令，但当前 task.py 的 add_parser 注册表（637-767）中**已无 create-pr**，git grep 也不见实现——疑似文档滞后（历史上是 multi_agent/create_pr.sh，0.3.0 迁移清单可见）。nonllis 不需要此能力。
