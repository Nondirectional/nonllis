# worktree 支持 P0+P1：双根解析、会话级指针、收口守卫与 doctor

> 背景：non-erp 全流程在专属 worktree 中开发（`../non-erp-wt/<slug>` + `feat/<slug>`，装配/合流/回收由 `scripts/workflow/wt_*.py` 负责），但 nonllis 只认「离 cwd 最近的 `.nonllis/`」，把三种作用域不同的状态混成一个 root。结果 non-erp 的 `.nonllis/workflow.md`（487 行，其中 93 行是 worktree 防御条款）靠人肉纪律绕开，仍在 12-10 任务上踩中死锁（主仓 `active-task` 指向任务、worktree 内显示 no_task、同一任务目录两份未跟踪副本）。
> 现场证据：`non-erp/.nonllis/tasks/12-10-sales-delivery-without-order/task.json`（`branch:"main"`，未跟踪）与 `non-erp-wt/sales-delivery-without-order/.nonllis/tasks/12-10-sales-delivery-without-order/task.json`（`branch:"feat/…"`，未跟踪）分叉；`non-erp/.nonllis/RUNTIME/active-task` 存在，worktree 侧 `RUNTIME/` 不存在。

## Goal

让 nonllis 在 `git worktree` 工作区里正确工作：知道自己在哪个 checkout、指针按会话共享可见、`start` 不再死锁、`archive`/`journal` 只能在主 checkout 执行、并能一条命令诊断多 checkout 的状态异常。

## Requirements

### R1 双根解析（新增 `extensions/nonllis/workspace.ts`）

- `resolveWorkspace(exec, checkoutRoot, sessionKey)` → `{ checkoutRoot, repoRoot, isWorktree, sessionKey }`：以 `git worktree list --porcelain` 首条记录为主工作树（与 Trellis `main_worktree_root` 同口径）；非 git、命令失败、bare、首条解析失败 → `repoRoot = checkoutRoot`、`isWorktree = false`，零阻塞（与 `git.ts:22-40` 现有降级一致）。
- `checkoutRoot` 仍由 `findRoot` 决定（`index.ts:45-63`），不改「最近的 `.nonllis/`」语义。
- 解析结果按 session 缓存（`session_start` 建立，工具调用复用），不与每轮注入叠加 git 调用。

### R2 指针改为「仓库级 + 会话级」

- 新格式：`<repoRoot>/.nonllis/RUNTIME/sessions/<sessionKey>.json`，内容固定 4 字段：
  `{"task":"<任务目录名>","checkout":"<相对 repoRoot 的路径|.>","branch":"<分支|null>","updated_at":"<ISO>"}`；`sessionKey` 由 `ctx.sessionManager.getSessionId()` 净化得到（`[^A-Za-z0-9._-] → _`），缺失时用 `default`。
- 读取链：本会话文件 →（缺失时）`<repoRoot>/.nonllis/RUNTIME/active-task` 旧格式 →（worktree 且 repoRoot 侧缺失时）`<checkoutRoot>/.nonllis/RUNTIME/active-task`。
- 写入：始终写本会话文件，并把 `active-task` 镜像为最近一次写入的任务名（单窗口用户的既有语义不变）；`finish` 只清本会话文件，`archive` 清所有指向该任务的会话文件 + 镜像文件（对齐 Trellis `clear_task_from_sessions`，`task_store.py:1423`）。
- 非 git 项目：`repoRoot === checkoutRoot`，行为与改造前等价，仅多一个 `sessions/` 子目录。
- 现有指针函数（`tasks.ts:141-177`）改为 `Workspace` 感知，保留旧 API 薄封装以减小测试改动面。

### R3 `start` 收养语义（消除死锁）

- `status === "in_progress"` 且本会话无指针 → 写指针并返回 `Adopted <name>`，附 task.json.branch 与当前分支（不一致时给提示，但**不覆写** task.json.branch）；不再返回 `already in_progress`（现行为见 `tasks.ts:412`）。
- 同一任务已被其他会话持有时可收养，但结果里追加 `Note: also active in session <前 8 位> at <checkout>`。
- `status === "planning"` 走现有逻辑；`completed` 仍报错。

### R4 收口守卫（worktree 内只做实现与提交）

- `archive`：`isWorktree === true` → `ok:false`，文本给出主 checkout 绝对路径、当前分支、以及「任务目录是否已提交到分支」（`git -C <checkout> ls-files --error-unmatch .nonllis/tasks/<name>` 判定，未提交则明确要求先提交并合流）。
- `journal`：同上，拒绝并给主 checkout 路径与 `/nonllis-journal` 用法；commit oid 校验保持不变。
- `archive` 在 main 但任务目录不存在、而某个 linked worktree 有同名目录 → `ok:false` 指出该 worktree 路径与「先合流」；不自动搬运副本（防 12-10 那类分叉）。
- 不加绕过参数/环境变量（唯一出口是去主 checkout 执行）。
- 守卫失败必须**零写盘**（不移动目录、不更新 task.json、不清指针）。

### R5 注入说真话（`context.ts`）

- `nonllis_startup` 增加 `Checkout:` 行：主 checkout 输出 `Checkout: main`，worktree 输出 `Checkout: <相对路径> (worktree of <主 checkout 相对路径>)`；现有 `Branch / Journal / Spec index / Workflow` 行保持顺序与格式。
- `Journal:` 统计改读 `repoRoot` 的 `.nonllis/workspace/non/`（worktree 里的 journal 是分叉副本）。
- `nonllis_state` 增加 `Others:` 行（其他会话指针：`<task> (<status>, <checkout>)`，按任务名排序，最多 3 条 + `+N more`；无则整行省略）；`Task:` 行在任务目录只存在于别的 checkout 时标 `(in worktree <相对路径>)`。
- 注入稳定性（`docs/prd.md` §3.1）：不含 `updated_at`/时间戳/绝对路径以外的不稳定值；同一盘上状态重复注入字节一致。

### R6 `list` / `current` 合并视图

- `list`：本会话指针标 `*`；其他会话持有的任务追加 `(session <前 8 位>)`；末尾在有 linked worktree 时追加 `Worktrees:` 段（每个 worktree 一行 + 其中任务，只读，注明未跟踪）。
- `current`：输出不变（`<name> (<status>) <title>`），stale 清理只在仓库级指针上发生，不清其他会话的指针。

### R7 新 action `status`（doctor）

`nonllis_task` 增加 `status` action（无参数），输出四段并可全部降级为 warning 行：

1. `checkouts:` 主 + 各 linked worktree（路径、分支、dirty 文件数、是否存在 `.nonllis/`）；
2. `tasks:` 每个 checkout 下的任务（目录名、status、branch、tracked/untracked）；
3. `pointers:` 各会话指针（前 8 位、任务、checkout）；
4. `anomalies:` 下列任一即报告并给修复动作：
   - 同一任务目录在多 checkout 存在且 `task.json` 字段不一致（列出差异字段）；
   - 任务目录未被任何 commit 跟踪（`git ls-files` 为空）；
   - 任务 `in_progress` 但无任何指针；
   - 指针指向不存在的任务目录（stale）；
   - 任务 `in_progress` 但其目录不在任何分支历史（`git log --all --oneline -- <path>` 为空）。

### R8 文档与规范同步（本任务范围内）

- `docs/design.md`：§2 数据目录（新增 `RUNTIME/sessions/*.json`）、§3.2/3.3（会话状态与注入）、§3.5（工具表增 `status`、start/archive 新语义）、§9 错误矩阵（新增 5 类）。
- `workflow.md`：Core Principles 增一条「收口只在主 checkout」；三个 `[workflow-state:*]` 块按需补一行 worktree 限制。
- `prompts/nonllis-start.md`（指针路径）、`skills/nonllis-before-dev/SKILL.md:54`（指针描述）。
- `.nonllis/spec/index.md` 经 nonllis-update-spec 登记 worktree 契约（若判定值得沉淀）。

### 范围外

- worktree 装配/合流/回收编排（P2：`.nonllis/worktree.json` + `nonllis_worktree` 工具）不做。
- non-erp 仓库内的 workflow/脚本改动不做（non-erp 有自己的任务与提交规则，另开任务）。
- 跨 checkout 写锁、slot/端口/DB 信息透传、`task.json` 字段变更（worktree 绑定只进 RUNTIME registry，不进工件）。
- `git worktree add/remove` 自身（nonllis 不建 worktree）。

## Acceptance Criteria

- [ ] 在临时真 git 仓（`git init` + 提交 + `git worktree add`）里：worktree 会话首轮注入出现 `Checkout: … (worktree of …)`，主仓会话只有 `Checkout: main`；`npm test` 中该场景有用例。
- [ ] 复现 non-erp 死锁：主仓 `create` + `start` 后，在 worktree 里 `nonllis_task start name=<x>` 返回 `Adopted <x>` 并落 `<repoRoot>/.nonllis/RUNTIME/sessions/<sessionKey>.json`，随后注入 Status 为 `in_progress`。
- [ ] worktree 内 `archive` 与 `journal` 均返回 `ok:false`，文本含主 checkout 绝对路径与下一步；调用前后目标树文件哈希不变（有测试断言）。
- [ ] 同一任务已被其他会话持有时 `start` 返回收养成功 + `Note: also active in session …`；`list` 中该任务标 `*`（本会话）且带 `(session …)`（对方）。
- [ ] 两个会话指向不同任务时，各自注入只显示自己的 `Task:`，`Others:` 显示对方；同一状态重复注入文本字节一致（沿用注入稳定性测试）。
- [ ] `nonllis_task status` 对「同任务双副本 + 均未跟踪」的临时仓报出对应 anomalies 行；修复（提交一份、删另一份）后 anomalies 为空。
- [ ] 非 git 项目回归：指针仍在 `<root>/.nonllis/RUNTIME/`，`create→start→finish→archive→journal` 全链路与改造前一致，`/nonllis-journal` 命令仍可用。
- [ ] `npm test` 与 `npm run typecheck` 全绿；新增 `test/unit/workspace.test.ts` 覆盖 porcelain 解析（单 worktree / 多 worktree / detached / 非 git / 命令失败）。
- [ ] `docs/design.md`、`workflow.md`、`prompts/nonllis-start.md`、`skills/nonllis-before-dev/SKILL.md` 与实现一致（人工核对指针路径、工具 action 表、注入行）。

## Plan

1. `workspace.ts` + `git.ts` 增 `worktreeList` 解析（纯函数 `parseWorktreeList`，便于单测）→ `test/unit/workspace.test.ts`。
2. `tasks.ts`：`Workspace` 感知的指针读写（含 legacy 回退与镜像）、`start` 收养、`archive`/`journal` 守卫、`list`/`current` 合并、`status` doctor。
3. `journal.ts`：`runJournal` 接 `Workspace`，守卫 + `taskLineFallback` 走会话指针；`context.ts`：`Checkout`/`Others` 行、journal 统计改 repoRoot、注入稳定性。
4. `index.ts`：session_start 解析并缓存 `Workspace`（含 sessionKey），工具/命令传参；工具 schema 增 `status`。
5. 测试补全 + 全量回归；文档与 skill 文案同步；`nonllis-update-spec` 判定是否沉淀。

## Decisions

- **D1 不自动跨 checkout 写**：worktree 内的 `archive`/`journal` 直接拒绝，而不是偷偷写主 checkout。理由：会与主仓并发会话的未提交改动互相踩（non-erp 的「归档 + journal 只在主仓」正是为此），且 silent write 违反「一个树一个 owner」。代价：worktree 会话收尾要切到主仓会话。
- **D2 worktree 绑定进 RUNTIME，不进 `task.json`**：`task.json` 仍是 8 字段（`docs/design.md:114-140`），checkout/branch 是运行时绑定，写入会产生 git 噪声并随分支分叉。代价：别的机器/别的 clone 看不到绑定（本来也不该看）。
- **D3 保留 `active-task` 镜像**：单窗口用户与新开会话的既有语义（`prompts/nonllis-start.md:8`、「打开新会话能看到当前任务」）不能丢；多会话靠 `sessions/*.json` 区分归属。
- **D4 不内置 worktree 装配**：slot/端口/DB/pnpm 是项目知识（`wt_up.py` 36 KB），P2 才通过配置接入；P0/P1 只做「理解 + 记账 + 守卫」。
- **D5 `status` 作为 task 工具的第 7 个 action**：比新开工具更省 prompt 面积，且与 `list`/`current` 同族。
