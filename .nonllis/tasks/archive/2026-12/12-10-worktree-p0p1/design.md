# design：worktree 支持 P0+P1

> 依据 `prd.md`（R1–R8 / AC1–AC9）。目标是让 nonllis 从「一个 root + 一个全局指针」变成「双根 + 按会话指针 + 收口守卫」，且不引入 projects 装配知识、不改 `task.json` 字段。

## 1. 现状与缺口（证据）

| 缺口 | 代码位置 | worktree 下的后果 |
|---|---|---|
| 只有 checkout 根，无主工作树概念 | `index.ts:45-63`（`findRoot`）、`git.ts` 只有 branch/dirty/subject | 扩展不知道自己在 worktree；主仓与 worktree 两套 `.nonllis/` 互不相识 |
| 指针 per-checkout 单文件 | `tasks.ts:30-31,141-177` | 主仓 start 后 worktree 无指针 → worktree 注入 `no_task` |
| `start` 对 in_progress 直接报错 | `tasks.ts:410-414` | 死锁：worktree 内永远建不起指针 |
| `archive` 就地 rename 当前 checkout | `tasks.ts:481-541` | 在 worktree 归档 = 分支上出现 rename；未提交副本会让后续 merge 失败 |
| `journal` 就地追加当前 checkout | `journal.ts:504-520`（`WORKSPACE_DIR` 见 `journal.ts:53`） | 并行 worktree 追加同一 journal → `journal-1.md` 与 `index.md` 自动块稳定冲突 |
| 注入只有 Branch/dirty | `context.ts:182-200` | 模型不知道「我在 worktree、这里不许收口」 |

## 2. 模块边界

```
index.ts            会话入口：解析 Workspace、缓存、注册工具/命令、注入装配
  ├── workspace.ts   新：git worktree 解析 + repo 级动作守卫文案（纯函数 + 注入 exec）
  ├── pointers.ts    新：RUNTIME/sessions/*.json 读写、legacy active-task 回退与镜像
  ├── tasks.ts       action 语义（create/start/finish/archive/list/current/status）
  ├── context.ts     注入文本（Checkout / Others / Journal(repoRoot)）
  ├── journal.ts     journal 写入（WorkSpace 感知 + 守卫）
  ├── workflow.ts    不变
  ├── git.ts         增 parseWorktreeList 相关的薄查询（branch/dirty 不变）
  └── init.ts        不变（`RUNTIME/` 已在 .gitignore；sessions/ 由写入时 mkdir -p）
```

约束沿用现有约定：新模块不 import pi，`exec` 由调用方注入；所有写盘走 `writeFileAtomic`（`tasks.ts:74`）。

## 3. 数据结构与契约

### 3.1 Workspace

```ts
interface WorktreeEntry { path: string; head: string | null; branch: string | null; detached: boolean }
interface Workspace {
  checkoutRoot: string;   // findRoot 结果（最近的 .nonllis/）
  repoRoot: string;       // 主工作树；非 git / 解析失败 = checkoutRoot
  isWorktree: boolean;    // checkoutRoot !== repoRoot
  sessionKey: string;     // sanitize(sessionManager.getSessionId())，缺失 -> "default"
}
resolveWorkspace(exec, checkoutRoot, sessionKey): Promise<Workspace>
parseWorktreeList(stdout): { main: string | null; entries: WorktreeEntry[] }   // 纯函数
```

- 主工作树判定：`git worktree list --porcelain` **首条** `worktree <path>`（git 文档保证 main 在前；与 Trellis `common/git.py main_worktree_root` 同口径）。空输出 / `code!==0` / 首条路径不存在 → `main=null` → 降级 `repoRoot=checkoutRoot`。
- 缓存：`index.ts` 在 `session_start` 解析一次存模块变量；工具与命令复用（沿用现有 `root` 的缓存语义，`cd` 后不重算——与当前行为一致，不在本任务扩大范围）。
- 每次工具调用仍以 `ctx.cwd` 构造 `exec`（现状 `makeExecFn`），避免闭包持有过期 cwd。

### 3.2 会话指针

```
<repoRoot>/.nonllis/RUNTIME/
├── active-task                     ← legacy 镜像：最近一次写入的任务目录名（无尾随换行）
└── sessions/<sessionKey>.json      ← 本任务新增
    {"task":"12-10-x","checkout":".","branch":"main","updated_at":"2026-12-10T03:11:00.000Z"}
```

- `checkout` 是**相对 repoRoot** 的路径（主 checkout 为 `"."`），绝对路径不进文件，便于整仓搬迁。
- 读取链（`readOwnPointer(ws)`）：
  1. `sessions/<key>.json` → `{task, source:"session"}`
  2. `active-task`（repoRoot 侧）→ `{task, source:"legacy"}`
  3. 仅当 `isWorktree` 且上一步为空：`<checkoutRoot>/.nonllis/RUNTIME/active-task` → `{task, source:"legacy-checkout"}`
- 写入（`writeOwnPointer`）：原子写 `sessions/<key>.json` **并**把 `active-task` 镜像为该任务名（`task=null` 时两者都删）。镜像保证「单窗口 / 新开会话能看到当前任务」与 `prompts/nonllis-start.md:8` 的既有语义不退化。
- `finish` 只清本会话文件（镜像指向自己时才清）；`archive` 调 `clearPointersForTask(ws, name)` 清所有指向该任务的会话文件 + 镜像（对齐 Trellis `task_store.py:1423-1425`）。
- 容错：`sessions/*.json` 解析失败 / 缺字段 / 任务名非法 → 跳过并在 `status` 报 anomaly，不抛异常、不整体失败。
- 非 git：`repoRoot === checkoutRoot`，全部落在同一个 `.nonllis/RUNTIME/`，行为与改造前等价（只多一层 `sessions/`）。

### 3.3 函数签名变更（内部 API）

```ts
// tasks.ts
runTaskAction(params, ws: Workspace, packageRoot, exec): Promise<ActionResult>
readActiveTask(ws): { name: string; stale: boolean; source: "session"|"legacy"|"legacy-checkout" } | null
// 保留旧工具函数（仅操作 legacy 文件），供 doctor 与既有测试使用
readPointer(root): string | null
writePointer(root, name): void

// journal.ts
runJournal(params, ws: Workspace, exec): Promise<JournalResult>

// context.ts
buildStateSection({ ws, workflow })
buildStartupSection(ws, gitInfo, journalInfo, workflow)
```

单测改动面：`tasks/journal/context` 的既有用例把 `root` 换成 `ws(root)` 小工厂（`{checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "test"}`），行为断言不变。

## 4. 行为契约

### 4.1 `start` 收养

| 现状 status | 本会话有指针 | 结果 |
|---|---|---|
| planning | — | 现有逻辑：写 status=in_progress + `branch=当前分支` + 写指针 |
| in_progress | 是，同一任务 | `Started <name>`（幂等，不重复写） |
| in_progress | 否 | `Adopted <name>`；写指针；`task.json.branch` **不覆写**，与当前分支不一致时追加一行 `Branch note: task.json records <a>, this checkout is on <b>` |
| completed | — | 报错（不变） |

同一任务已被其他会话持有：允许收养，追加 `Note: also active in session <key 前 8 位> at <checkout>`。

### 4.2 收口守卫（文案即契约，测试按子串断言）

`archive`（`isWorktree`，`repoLevelActionError(exec, ws, "archive", name)`）：

```
archive is a repo-level action; this checkout is a worktree (<branch|detached HEAD>).
Run it in the main checkout: <repoRoot 绝对路径>
The task directory is not committed on this branch yet — commit it, merge it into main, then archive in the main checkout.
   （已提交时改为：The task directory is committed on this branch: merge it into main, then archive in the main checkout.）
```

`journal`（`isWorktree`）：

```
journal is a repo-level action; this checkout is a worktree (<branch|detached HEAD>).
Run it in the main checkout: <repoRoot 绝对路径> (e.g. /nonllis-journal ... or the nonllis_journal tool there).
Commit oids are validated against the same repository, so nothing needs to be rewritten.
```

`archive`（main，目录缺失，但某 linked worktree 有同名目录）：

```
Task directory for <name> is not in this checkout. Found it in worktree <path> (branch <branch>).
Merge that branch into main first (git merge --no-ff <branch>), then retry archive.
```

守卫分支必须在**任何写盘之前**返回（不 rename、不写 task.json、不清指针）。

### 4.3 注入

```
Checkout: main                                              ← 主 checkout
Checkout: non-erp-wt/sales-delivery-without-order (worktree of non-erp)
Branch: feat/sales-delivery-without-order | dirty: 3 paths
Journal: .nonllis/workspace/non/journal-1.md (1904 lines, 46 sessions)   ← 读 repoRoot
Spec index: .nonllis/spec/index.md
Workflow: .nonllis/workflow.md
```

`nonllis_state` 追加（仅当有其他会话指针，按任务名排序，最多 3 条）：

```
Others: 12-09-ocr (in_progress, worktree non-erp-wt/ocr), 12-11-y (planning, main), +2 more
```

`Task:` 行在任务目录不属于本 checkout 时追加 `(in worktree <相对路径>)`；目录在主 checkout 时写 `(in the main checkout)`。`Others` 的 status 从对应 checkout 的 `task.json` 读；文件缺失 → 不列入（`status` 里报 anomaly）。

稳定性：注入只由盘上状态决定，`updated_at` 不参与；`Others` 排序键固定；同一状态重复注入字节一致（沿用 `context.test.ts` 现有断言方式）。

### 4.4 `status`（doctor）输出

```
checkouts:
  main                        main                 clean            ← 缺 .nonllis 时追加 (no .nonllis)
  ../non-erp-wt/x             feat/x               3 dirty
tasks:
  main       12-09-ocr         in_progress  tracked    main
  ../non-erp-wt/x  12-10-sales-…  in_progress  untracked (!)  feat/x
pointers:
  session 01a20900 → 12-10-sales-… @ non-erp-wt/x
anomalies:
  duplicate task dir: 12-10-sales-… in main (untracked) and non-erp-wt/x (untracked); task.json differs: branch
  untracked task dir: non-erp-wt/x/.nonllis/tasks/12-10-sales-…
  in_progress without any pointer: 12-09-ocr
  task dir not in any branch history: 12-10-sales-…
```

无 anomaly 时输出 `anomalies: none`。每段采集失败（git 命令失败 / 目录不可读）降级为 `warning: <原因>` 行，整体仍 `ok:true`。

### 4.5 `list` / `current`

- `list` 行尾新增两种标记：`(session <前 8 位>)`、`(worktree <相对路径>)`；`*` 仅标本会话。
- 末尾在有 linked worktree 时追加 `Worktrees:` 段（每个 worktree 一行 + 其任务），只读。
- `current` 输出格式不变；stale 清理只针对本会话指针与仓库级镜像。

## 5. 兼容与迁移

- **零迁移**：旧 `active-task` 继续可读（第 2/3 级回退）；首次写指针时生成 `sessions/`，无需 `/nonllis-init` 重跑。
- **non-erp 现状可被自动识别**：worktree 内 `nonllis_task status` 会直接报出「双副本 + 均未跟踪 + 指针只在主仓」；`start` 在被收养后不再报 `already in_progress`。
- **不改** `task.json` 8 字段（`docs/design.md:114-140`），不改 `.nonllis/.gitignore`（`init.ts:88`）。
- **非 git 项目**：`resolveWorkspace` 降级，`isWorktree=false`，所有分支走原路径；守卫恒不触发。

## 6. 关键取舍

| 取舍 | 选择 | 理由 / 被否方案 |
|---|---|---|
| worktree 内 `archive`/`journal` | 硬拒绝 + 精确指令 | 自动代理写主 checkout 会与主仓并发会话的未提交改动互踩；silent write 破坏「一树一 owner」。逃生阀（env）会衍生两套语义，不加 |
| worktree 绑定存哪 | RUNTIME 会话指针 | 进 `task.json` 会随分支分叉、产生 git 噪声；绑定是运行时状态 |
| 指针是否保留 legacy 镜像 | 保留 | 单窗口语义与新开会话可见性不能退化；多会话用 `sessions/` 区分归属 |
| 跨 checkout 可见范围 | 只读（list/status/Others） | 跨 checkout 写（搬任务目录、改别人 task.json）风险远大于收益；non-erp 的 `mv` 手工步骤由 P2 编排工具承担 |
| 主工作树判定 | `worktree list` 首条 | 与 Trellis 同口径；`rev-parse --git-common-dir` 只能得 git 目录，不是主工作树路径。`--path-format=absolute` 仅在需要时代替（实现时以 porcelain 为准） |
| `status` 放 task 工具 | 第 7 个 action | 复用现有注册与提示面积；新工具会多一份 prompt 描述且语义同族 |

## 7. 风险

1. **worktree 被删后指针仍指它**：`Others` 读不到 task.json → 自动不显示；`status` 报 `pointer target missing`。不自动删别人的指针（避免误伤并行会话）。
2. **主 checkout 不存在/不可写**（bare、只读挂载）：`resolveWorkspace` 降级为 `repoRoot=checkoutRoot`，注入不出现 worktree 标记 → 守卫不生效；`status` 明示 `warning: main worktree not resolvable`。宁可少保护，不能阻塞。
3. **git 查询变慢**：只在 `session_start` + 工具调用时执行一次 `worktree list`（3s 超时，失败降级）；注入每轮不跑 git。
4. **`sessions/` 泄漏**：不自动清理；`status` 报 stale。上限问题在一人多窗口场景下可忽略。
5. **测试面扩大**：`tasks/journal/context` 三套用例签名变更，需一次性改完并用 `ws()` 工厂收敛；不允许留下「函数内自己推 root」的双轨实现。

## 8. 测试计划

| 文件 | 新增/变更 |
|---|---|
| `test/unit/workspace.test.ts`（新） | `parseWorktreeList`：单/多 worktree、detached、空输出、垃圾输出；`resolveWorkspace`：主仓、链接 worktree、非 git（code 128）、prune 后首条失效、`repoRoot` 相对性 |
| `test/unit/tasks.test.ts` | start 收养三态（planning / in_progress 无指针 / in_progress 有指针幂等）、completed 仍报错、`finish` 只清本会话、`archive` 清所有会话指针、`archive`/`journal` 守卫零写盘（文件哈希断言）、`archive` 目录只在 worktree 的提示、`status` anomalies 五类各一例、list `*` 与 `(session …)` 标记 |
| `test/unit/context.test.ts` | `Checkout:` 主/worktree 两态、`Others:` 排序与 3 条上限、`Task (in worktree …)`、journal 统计读 repoRoot、注入稳定性（重复注入字节一致） |
| `test/unit/journal.test.ts` | `runJournal` 接 `Workspace`、worktree 守卫、legacy 指针回退、非 git 回归 |
| `test/unit/index.test.ts` | `findRoot` 不变；新增 `sessionKey` 净化用例（`sanitizeSessionKey`） |

真 git 仓库场景（`git init` + `git worktree add`）至少覆盖 AC1/AC2/AC4/AC6 的端到端断言；其余用假 `exec` 注入 porcelain 文本。
