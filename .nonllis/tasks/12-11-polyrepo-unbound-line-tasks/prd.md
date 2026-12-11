# polyrepo 未定线会话可操作 tasks/lines/* 下的任务

## Goal

从纪律根开会话（`ws.line === null`，"未定线"）时，`nonllis_task` 的所有 action 与 journal 都能看见并操作 `tasks/lines/<line>/<name>/` 下的任务，与有线会话同口径；线身份（spec 分层、`Repo:` 视图、`dev.sh`）的语义不变。

## Background

- 现状：`taskRootsFor(ws)`（`extensions/nonllis/tasks.ts:252-263`）在 `ws.line === null` 时只返回 `[tasks/]`，`tasks/lines/*` 整个不可见。
- 受影响调用链：`findTaskDir`/`locateTaskDir`（start/archive/finish，`tasks.ts:322-345/528-561`）、`collectWorkspaceTasks`（list/status，`tasks.ts:975-993`）、`readActiveTask`（current/每轮注入，`tasks.ts:192-237`）、`journal.ts:483-497 resolveTaskDir`。四处全部复用 `taskRootsFor`，改一处全通。
- 实际场景（`~/Projects/biohub-platform`）：用户从根目录开会话统管所有客户线；6 个活任务全在 `tasks/lines/{hy,nh,yt}/`，根目录会话 `list` 一个看不到、`start` 报 `not found`。
- 这是设计缺口不是用法错误：`spec/polyrepo.md` 只覆盖"从线目录开会话"；`Line: (none — start the session under lines/<line>/…)` 文案把根目录会话当错误用法。
- 关键事实（已核实）：
  - `writeOwnPointer(ws, …, { line: "yt" })` 在未定线会话完全合法（`pointers.ts:177-190` 不校验 extra.line 与 ws.line），`readActiveTask` 候选序②（`tasks.ts:210-213`）`"yt" !== null` 成立 → 能定位。**pointers.ts 零改动**。
  - `tasks.ts:456`（buildDirName 跳过 `lines` 容器）与 `:980`（isFlatRoot）条件均为 `ws.line !== undefined`，null 时为 true——**未定线已正确跳过容器，无需改**（调研报告此处为误报，已回源码核实）。
  - `locateTaskDir` conflict 分支 `taskDirsFor(...)[0]`（`tasks.ts:540`）与 `actionCreate` 的 `roots[0]`（`tasks.ts:573-574`）都依赖**平铺根排第一**；平铺在前则 create 落点与既有测试（tasks.test.ts:923-937）全部保持。
  - `worktree.ts` 完全不复用 `taskRootsFor`（单仓拼法，`worktree.ts:70`），对 `tasks/lines/*` 全盲——与 spec/polyrepo.md:206 P0 边界一致，本任务不碰它、也不被它影响。
  - spec/polyrepo.md:164 声称 `readCheckoutTasks` 跳过 `lines` 容器与实现不符（真正跳过的是 `collectWorkspaceTasks` 传给 `readTasksInDir` 的 skipLines，`tasks.ts:966-968` 从不跳过）——顺手修正该句。

## Requirements

### R1 任务根候选序扩展（核心）

- `taskRootsFor(ws)` 在 **`ws.line === null`**（polyrepo 未定线）时返回 `[tasks/, tasks/lines/<l1>/, …]`，线目录按名称排序（`sort()`，稳定性：同盘同 cwd 字节一致）；平铺根仍排第一。
- 门禁必须是 `ws.line === null`，不是真值判断：单仓 `ws.line === undefined` 行为逐字节不变（仍 `[tasks/]`）；`tasks/lines/` 目录不存在时退化为 `[tasks/]`，不抛错。
- `tasks/lines/` 下不满足线名白名单 `^[A-Za-z0-9._-]+$`（排除 `.`/`..`/`.git`）的条目不进候选。

### R2 显式 name 的查找

- `start`/`finish`/`archive` 显式 `name` 按新候选序定位线目录里的任务；`locateTaskDir` 的 worktree 兜底扫描（`tasks.ts:548-560`）保持单仓拼法不动。
- 跨线/平铺-线同名：沿用现有 conflict 拒绝路径（`findTaskDir` ≥2 处目录存在即 conflict，`tasks.ts:331-335`），`duplicateTaskError` 已用实际 rel 拼路径，天然支持多根。目前 biohub-platform 无跨线同名，不做交互式消歧。

### R3 `create` 落点不变

- 未定线 `create` 仍写平铺 `tasks/<name>/`（`roots[0]` 是平铺根，`tasks.ts:583`），`task.json` 无 `line` 键（`typeof ws.line === "string"` 门禁不动），指针 `line: null`（`tasks.ts:616-618` 不动）。
- `buildDirName` 查重范围随 R1 自动扩大到所有线目录（`tasks.ts:453` 取全部根）：与某线任务同名 → 自动 `-2` 后缀；显式 slug 撞名 → conflict 报错。这是预期行为变化。

### R4 指针写线（唯一的行为新增）

- 未定线会话 `start` 线任务时，指针 `extra.line` 写 **`task.json.line`**（该任务建档时的线，authoritative），不是 `ws.line`：
  - 规则：`pointerLine = ws.line ?? (typeof read.task.line === "string" ? read.task.line : null)`。有线会话保持写 `ws.line`（既有行为与测试不动），未定线取 `task.json.line`。
  - 作用点两处：`actionStart` 收养分支（`tasks.ts:~707`）与正常 start 分支（`tasks.ts:~750`）。
- `readActiveTask` 零改动：候选序①（taskRootsFor 多根）直接命中线目录，`ActiveTask.line` 取候选的 `line` 字段（`tasks.ts:236`）；候选序②变冗余但无害。
- `pointerTargetExists`（doctor，`tasks.ts:285-299`）零改动：候选更多只减少误报。

### R5 `list` / `status` 的 duplicates 文案泛化

- `collectWorkspaceTasks`（`tasks.ts:975-993`）把 duplicates 从裸名字升级为携带命中的候选 rel 对；`actionList`（`tasks.ts:1055-1061`）与 `actionStatus`（`tasks.ts:1359-1363`）的 anomaly 文案改为 `duplicate task dir: <name> in <rel1> and <rel2>`：
  - 有线时 rels 顺序 `[tasks/lines/<l>, tasks]` → 输出与旧文案 `in tasks/lines/<l> and tasks` **逐字节一致**（既有测试不动）；
  - 未定线跨线同名 → `in tasks/lines/yt and tasks/lines/hy`（新形态）。
- 删掉 `ws.line!` 非空断言与旁边"duplicates 非空 ⇒ ws.line 必是字符串"的过时注释（`tasks.ts:1057-1059`）。
- list 条目排序不变（`created_at` 倒序、同名 name 倒序）；线任务 `[line]` 标签已有格式（`tasks.ts:1051`）。

### R6 `Line:` 注入文案（startup 段，首轮）

- `formatLine`（`context.ts:309-319`）`(none)` 态改为中性描述：未定线会话可操作所有线的任务，start 某条线的任务后会话即跟随该线（见 R8）；env 已配置时保留 `set <env>` 提示；不再把根目录会话表述为错误用法。
- 同步 `context.test.ts:561-570` 断言。

### R8 会话线跟随 active 任务（state 段，每轮）— Q1 决议：跟随

- 用户拍板：**一个会话只处理一个任务，会话身份跟着 active 任务走**。未定线会话 `start` 线任务后，会话即视为该线会话（spec 分层、模型感知）。
- 实现层选择：**注入层跟随，不改 `ws.line` 数据本身**——`ws.line` 保持 session_start 由 cwd/env 确定的身份（中途改内存变量会让 startup（首轮）/state（每轮）两个数据源漂移，且 finish 后回不回 null 又是新决策）；"跟随"落在每轮重建的 state 段：
  - `buildStateSection`（`context.ts:163-233`）：当 `ws.line === null` 且 `readActiveTask` 命中的 `ActiveTask.line` 为字符串时，在 `Status:` 之后、`Task:` 之前注入一行 `Line: <l> (from active task)`。
  - 模型看到该行即按既有 spec 契约（`AGENTS.md` 解析顺序 `shared → lines/<line>`）读该线的 spec 层；代码改动落在该线的成员仓检出（`lines/<l>/backend` 等）——这两点靠既有规则驱动，不新增机制。
  - 有线会话（`ws.line` 为字符串）：state 段**字节不变**（startup 已有 `Line:` 行，不重复）；无 active 或 active 任务无 `line` 字段（平铺任务）：不出现该行，state 段字节不变。
- `ActiveTask.line` 已存在（`tasks.ts:236` 取命中候选的 `line`），R1 多根后自动等于任务目录所在线——**context.ts 只需消费，无需改 tasks.ts**。

### R7 spec 同步

- `.nonllis/spec/polyrepo.md`：§任务目录契约候选序句（:158）、"只探当前线+平铺两个候选根"句（:159）、`lines` 跳过条件句 + `readCheckoutTasks` 漂移（:164）、readActiveTask 候选序措辞（:170-172）、doctor 候选序②（:198）、同名错误矩阵行（:224）。
- `~/Projects/biohub-platform/AGENTS.md:10` "根目录开会话属未定线"属 biohub-platform 仓库，**不在本任务范围**。

## Acceptance Criteria

- [ ] **A1 list 覆盖**：polyrepo fixture、`ws.line === null`、平铺无任务、`tasks/lines/yt/` 与 `tasks/lines/hy/` 各一任务 → `list` 含两行，分别带 ` [yt]`、` [hy]`，无 broken `lines` 条目。
- [ ] **A2 start 定位**：同 fixture `start name=<yt 任务>` → `Started`，指针 `line === "yt"`、`cwd` 合法；`task.json.status === "in_progress"`。
- [ ] **A3 finish / archive**：未定线会话 `finish`（显式 name）线任务 → `Finished` + 清指针；`archive` → 移到 `tasks/archive/YYYY-MM/<name>/`、status `completed`（未定线会话在纪律根时 `checkoutRelPath === "."`，`tasks.ts:832-840` 判定天然通过）。
- [ ] **A4 跨线同名拒绝**：`tasks/lines/yt/x/` + `tasks/lines/hy/x/` → `start x` `ok:false`，error 含两条实际路径，指针与 task.json 零写盘；`list` anomaly 为 `duplicate task dir: x in tasks/lines/hy and tasks/lines/yt`。
- [ ] **A5 create 落点不变**：未定线 `create` → 目录在 `tasks/<name>/`，`task.json` 无 `line` 键，指针 `line: null`（既有用例 tasks.test.ts:923-937 保持全绿）。
- [ ] **A6 单仓零退化**：`ws.line === undefined` 时 `taskRootsFor` 仍长度 1；单仓 describe 全部不改即通过（含字节锚 938-969）。
- [ ] **A7 稳定性**：同一 fixture 两次 `list` 输出字节一致（线目录排序生效）；`tasks.test.ts:1216` 的候选序断言改写为 `["tasks", "tasks/lines/hy", "tasks/lines/yt"]`。
- [ ] **A8 Line 文案**：`context.test.ts` `(none` 断言更新；新文案含"可操作所有线"语义、不含 "start the session under" 单独作为指令的表述。
- [ ] **A9 journal 解析**：未定线会话 `journal task=<线任务>` → `resolveTaskDir` 命中线目录，`Task:` 行带正确标题（journal.ts 零改动，测试新增）。
- [ ] **A10 注入跟随（Q1 决议）**：未定线会话 active 指针指向线任务 → state 段 `Status:` 之后出现 `Line: yt (from active task)`，`Task: <name> (<title>)` 无 `(in …)` 尾注（polyrepo 分支既定行为，`context.ts:163-176`）；`finish` 后该行消失（active 清空 → state 段回到无 Line 行形态）。有线会话与无 active / 平铺任务的 state 段字节不变。
- [ ] **A11 spec 同步**：`spec/polyrepo.md` 无线候选序、duplicates 文案、doctor 候选序、`lines` 跳过条件、错误矩阵行全部更新；:164 的 `readCheckoutTasks` 漂移顺手修正。

## Plan

1. `tasks.ts`：`taskRootsFor` 扩展（`ws.line === null` → 追加排序线目录；新小 helper `lineRootsFor`，线名白名单复用 `workspace.ts` 的正则——需导出或内联）。
2. `tasks.ts`：`actionStart` 两处指针 `line` 取 `ws.line ?? task.json.line ?? null`。
3. `tasks.ts`：`collectWorkspaceTasks` duplicates 携带 rels；`actionList`/`actionStatus` anomaly 文案泛化 + 删 `ws.line!` 断言与过时注释。
4. `context.ts`：`formatLine` 文案（R6）；`buildStateSection` 增加 `Line: <l> (from active task)` 行（R8，门禁：`ws.line === null` 且 `ActiveTask.line` 为字符串）。
5. 测试：`tasks.test.ts` 未定线 describe（A1–A7）、`context.test.ts`（A8/A10 含 finish 后 Line 行消失）、`journal.test.ts`（A9）；1216 断言改写。
6. `.nonllis/spec/polyrepo.md` 同步（A11）。
7. `npm run typecheck && npm test` 全绿。

## Out of Scope

- biohub-platform `AGENTS.md:10` / `line-scope.md` 规则修订（另开任务）。
- 未定线 `create` 自动落线目录（无此需求；需要时应显式加 `line` 参数另立任务）。
- `nonllis_worktree` polyrepo 编排（P1 backlog；worktree.ts 对线任务全盲是既有边界）。
- 跨线同名交互式消歧（现状：conflict 拒绝 + anomaly）。
- `readCheckoutTasks`（worktree 段展示）支持线任务——list 的 Worktrees 段沿用平铺视角。

## Decisions（已定）

- 平铺根排第一（保 create 落点、conflict dir 取平铺、既有无线 create 测试不动）。
- 指针 line 取 `task.json.line`（authoritative，建档时写入；flat 任务无该键 → null）而非命中目录反推——两者在正常场景等价，task.json.line 还能穿越 archive 移动。
- 有线会话一切行为字节不变（duplicates 文案靠 rels 顺序复现旧字符串）。
- **Q1 = 跟随（用户 2026-12-12 拍板）**：未定线会话 start 线任务后，会话身份跟随该任务的线。实现取"注入层跟随"而非"改 `ws.line` 数据"：state 段每轮重建、finish 后 Line 行自然消失，不制造双数据源、不新增 finish 后回退语义；`ws.line` 保持会话启动身份（spec/polyrepo.md `resolveLine` 无兜底的精神不破）。

## Open Questions

（无——Q1 已由用户拍板为"跟随"，见 Decisions。）
