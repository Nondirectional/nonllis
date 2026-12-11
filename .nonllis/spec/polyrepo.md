# Polyrepo 契约（纪律根 + 多成员仓 + 客户线）

> 来源：任务 12-11-polyrepo-support（PRD/design 在同名任务目录）。

## What

把 `Workspace` 从「纪律根 + 一个仓」推广为「纪律根 + **cwd** + **N 个成员仓视图** + **线**」。
单仓项目 = 没有成员仓视图（`repos` 为 `undefined`）、线为 `undefined` 的退化情形——既有代码路径一字不改。
polyrepo 模式的**唯一开关**是纪律根下的 `.nonllis/repos.json`：文件缺失即单仓模式（总回滚点），文件存在才启用多仓视图、线推断、spec 线覆盖、任务按线分。

## Manifest：`.nonllis/repos.json`

声明样例（字段名即契约）：

```json
{
  "root": ".",
  "repos": [
    { "id": "backend",  "path": "backend",  "label": "后端" },
    { "id": "frontend", "path": "frontend", "label": "前端" }
  ],
  "lines": {
    "dir": "lines",
    "env": "NONLLIS_LINE",
    "repos": [{ "id": "backend", "path": "backend" }, { "id": "frontend", "path": "frontend" }]
  }
}
```

- `root` 可选：各仓 `path` 的基准（相对纪律根），缺省 `"."`。成员仓根 = `resolve(纪律根, root, path)`，合成后必须仍在纪律根之内（`root` 自己逃出纪律根同样拒绝）。样本里成员仓就在纪律根之下，所以写 `"."`。
- `repos` 非空数组；`id` 匹配 `^[a-z0-9-]+$` 且唯一；`label` 可选，缺省 = `id`。
- `path` 必须是相对纪律根的路径，规范化后**落在纪律根之内**（与 `worktree.json` 的 `root` 必须在外正好相反——成员仓路径逃到纪律根外等于声明了另一个平台）。
- `lines` 可选（没有 = 多仓但无线）；`lines.dir` 非空相对路径；`lines.env` 可选环境变量名；`lines.repos[].id` 必须引用已声明仓。
- 未知顶层字段、未知 `repos[i]` 字段：**忽略**（向前兼容）。

### 校验错误文案表（逐字契约，测试按子串断言；改文案前先改本表）

| 字段 | 规则 | 违反时错误文案（契约） |
|---|---|---|
| 顶层 | 必须是 JSON 对象 | `repos.json must be a JSON object` |
| `repos` | 非空数组 | `repos.json: "repos" must be a non-empty array` |
| `repos[i].id` | `^[a-z0-9-]+$`，唯一 | `repos.json: repos[<i>].id must match ^[a-z0-9-]+$` / `repos.json: duplicate repo id "<id>"` |
| `repos[i].path` | 非空、相对、规范化后**不在纪律根之外** | `repos.json: repos[<i>].path must resolve inside the discipline root` |
| `repos[i].label` | 可选字符串 | — |
| `root` | 可选相对路径（各仓 path 的基准），合成后的成员仓根必须仍在纪律根之内 | `repos.json: "root" must resolve inside the discipline root` |
| `lines.dir` | 非空相对路径 | `repos.json: "lines.dir" must be a non-empty relative path` |
| `lines.env` | 可选字符串（环境变量名） | — |
| `lines.repos` | 非空数组，`id` 必须引用已声明仓 | `repos.json: lines.repos[<i>].id "<id>" is not declared in repos` |
| 文件缺失 | `missing:true`（不是错误） | — |
| `root` 非字符串 / 空 / 绝对 / 含反斜杠 | 必须是非空相对路径 | `repos.json: "root" must be a non-empty relative path` |
| `lines` 非对象 | 必须是 JSON 对象 | `repos.json: "lines" must be an object` |
| `lines.repos` 缺失 / 非数组 / 空数组 | 必须是非空数组 | `repos.json: "lines.repos" must be a non-empty array` |
| `lines.repos[<i>].path` 缺失 / 非字符串 / 空 / 绝对 / 含反斜杠 | 必须是非空相对路径 | `repos.json: lines.repos[<i>].path must be a non-empty relative path` |
| `lines.dir` 规范化后落在纪律根之外 | 必须落在纪律根之内 | `repos.json: "lines.dir" must resolve inside the discipline root` |
| `lines.repos[<i>].path` 落在线目录之外 | 必须落在 `<lines.dir>/<line>` 之内 | `repos.json: lines.repos[<i>].path must resolve inside the line directory` |

所有相对路径字段拒绝反斜杠（归入既有两类错误，不另设文案）；`lines.dir` 在校验期规范化为 posix 相对路径。

读盘入口 `loadReposConfig(disciplineRoot): ReposConfigResult`，与 `loadWorktreeConfig` 同形。缺文件时 `missing:true`，文案 `no .nonllis/repos.json in <disciplineRoot> (single-repo mode)`；JSON 损坏文案 `repos.json is not valid JSON: <msg>`。**解析失败不抛异常**，由调用方降级：注入里出 `[nonllis-warning]`，工具返回 `{ok:false, error}`。

### 启用方式

两种等价：① 手写 `.nonllis/repos.json`（schema 见上）；② `nonllis_init` 传 `repos`（可选 `lines`）参数，init 补缺（`label`→id、`lines.dir`→`"lines"`、`lines.repos`→全部成员仓、`lines.repos[i].path`→同 id 成员仓 path）后经 `validateReposConfig` 校验，写盘的是**规范化后的 manifest**。校验失败零写盘并透传文案；文件已存在则 skipped（不覆盖手改过的 manifest）。`nonllis_init` 不传 `repos` 时 AGENTS.md 托管块按盘上 `.nonllis/repos.json` 的形态重写（缺失/非法 → 单仓块），幂等重跑不降级。返回文本与托管块的 `Repos:` 行形态固定为 `<n> repo(s)`（不做单复数）。落地步骤见 `docs/polyrepo-rollout.md`。

## Workspace 新字段

```ts
interface RepoView {
  id: string;          // manifest 里的 id
  label: string;       // manifest 的 label，缺省 = id
  root: string;        // 绝对路径（canonicalPath 之后）
  rel: string;         // 相对纪律根的 posix 路径（注入与错误文案用）
  fallback: boolean;   // true = 线检出目录不存在，回退到了主检出
}
interface Workspace {
  // …既有 4 字段 checkoutRoot / repoRoot / isWorktree / sessionKey 不变…
  cwd?: string;                  // canonicalPath(ctx.cwd)
  line?: string | null;          // 线名；无线 null；单仓 undefined
  lineSource?: "env" | "cwd" | "none";
  repos?: RepoView[];            // polyrepo 才有
  configError?: string;          // manifest 非法时的错误文本
  lineWarning?: string;          // env 指向不存在的线目录时的可见告警（state 段首行 `Line ignored:`），与 configError 分开
}
```

**全部可选**的理由：`fallbackWorkspace` / `resolveWorkspace` 既有 return 与测试里所有 `wsFor()` 字面量都不必改；TypeScript 结构类型保证兼容。

## 线判据（`resolveLine`）

优先级从高到低，**无默认线兜底**：

1. `lines` 为 undefined → `{line:null, source:"none"}`。
2. `env[lines.env]` 非空：env 值先 `trim` 再过线名白名单 `^[A-Za-z0-9._-]+$`（排除 `.`/`..`/`.git`），不过白名单或目录不存在都走同一条 warning → `{line:null, source:"none", warning:`<lines.env>=<value> is not a line directory under <lines.dir>/`}`；合法且目录 `<纪律根>/<lines.dir>/<value>` 存在 → `{line:value, source:"env"}`。**不回退到 cwd 推断**——用户显式指定了错误的线，静默改用 cwd 等于掩盖错误。warning 里的变量名用 `lines.env` 的实际值，不硬编码 `NONLLIS_LINE`。
3. cwd 相对纪律根的路径以 `<lines.dir>/<name>/` 开头且 `<lines.dir>/<name>` 是目录 → `{line:name, source:"cwd"}`。
4. 否则 `{line:null, source:"none"}`。

线名只接受 `^[A-Za-z0-9._-]+$`（防路径穿越）。cwd 不在纪律根之下（相对路径以 `..` 开头）时走不到 cwd 分支 → 无线。

## 成员仓视图（`repoViewsFor`）

- `line === null` → 每个 `repos[i]` 的根 = `resolve(disciplineRoot, config.root, repos[i].path)`，`fallback:false`。
- `line !== null` → 在 `lines.repos` 里找同 id 的项，根 = `resolve(disciplineRoot, lines.dir, line, linesRepos[i].path)`；目录存在 → `fallback:false`；不存在 → 回退主检出路径并 `fallback:true`。`lines.repos` 里没有该 id → 直接用主检出，`fallback:false`（这条线本来就不含该仓）。

`resolvePolyWorkspace` 先跑既有 `resolveWorkspace`（根仓仍是 RUNTIME / journal 的家），再叠加 manifest：manifest 缺失 → 原样返回（只多 `cwd`）；配置非法 → 返回并把错误塞进 `workspace.configError`（可见降级，不让会话启动失败）；合法 → 计算 `line` / `repos`。

## 注入契约

### startup 段（首轮）

单仓**逐字节不变**：

```
Checkout: main
Branch: feat/x | dirty: 3 paths
Journal: …
Spec index: .nonllis/spec/index.md
Workflow: package default
```

polyrepo：

```
Checkout: main
Line: hy (from cwd)                                  ← 新增，Checkout 之后
Repo backend: DMS/HY/main | dirty: 20 paths          ← 替代 Branch 行，每仓一行，按 manifest 顺序
Repo frontend: dev/stand-alone-obio | dirty: 5 paths
Journal: …
Spec index: .nonllis/spec/index.md
Spec layers: .nonllis/spec/shared/** → .nonllis/spec/lines/hy/**   ← 仅当 spec/lines/<line> 存在
Workflow: package default
```

- `Line:` 三态：`hy (from cwd)` / `hy (from NONLLIS_LINE)` / `(none — all lines' tasks are operable; starting one adopts its line; set NONLLIS_LINE to pin one)`。未定线是**受支持的形态**（任务根覆盖全部线目录，prd：polyrepo-unbound-line-tasks），不再表述为错误用法；`lines.env` 未配置时括号里不提 `set` 提示。
- `Repo <id>:` 行的 branch：detached → `detached`；非 git / 查询失败 → `n/a`；`fallback:true` → 行尾追加 ` (main checkout fallback)`。
- `Spec layers:` 只列**存在**的层：`shared` 目录不存在则省略它；形态 `a → b`，无线时不出现本行。只做指针层，不做文件级合并。
- manifest 非法：不出 `Line:` / `Repo:` 行，改在 state 段出 warning（见下）。

### state 段（每轮）

- `Task:` 行的 `(in worktree X)` / `(in the main checkout)` 判定改为：任务目录在 `ws.repos` 任一根之下 → `(in <repoId>)`；否则沿用既有 checkout 判定。单仓（`repos` undefined）逻辑不变。
- `Others:` 行形态 `12-10-x (in_progress, main, hy)`：线标签来自该任务 `task.json.line`，不是本会话的线；任务无 `line` 字段时不加标签。任务在别的仓时 `(in_progress, backend)`。
- 未定线会话（`line === null`）的 active 任务带线（`ActiveTask.line` 是字符串）→ `Status:` 之后、`Task:` 之前加一行 `Line: <line> (from active task)`——**会话身份跟随 active 任务**（prd：polyrepo-unbound-line-tasks R8）。有线会话 / 无 active / 平铺任务不出现本行（state 段字节不变）；finish 清指针后行自然消失，不引入回退语义。
- manifest 非法 → state 段整段替换为：

```
[nonllis-warning]
repos.json is invalid: <error>
Fix or remove .nonllis/repos.json — until then nonllis runs in single-repo mode.
```

- 线环境变量指向不存在的目录 → state 段**首行**加 `Line ignored: NONLLIS_LINE=<v> is not a line directory under lines/`（与 `Stale pointer cleared:` 同级的提示行）。

### 稳定性

同一盘上状态 + 同一 cwd → 两次构造字节一致。`Repo:` 行的 dirty 数来自实时查询，与既有 `Branch:` 行口径一致（同一 fixture 不改动时成立）。

## 任务目录契约

- 任务根候选序（纯函数 `taskRootsFor(ws)`）：有线 → `[tasks/lines/<line>, tasks]`；未定线（`line === null`）→ `[tasks, tasks/lines/<l1>, …]`——平铺第一（`create` 落点不变），线目录按名排序、过线名白名单（未定线会话可操作**所有线**的任务）；单仓（`line === undefined`）→ `[tasks]`，字节不变。`create` 只写第一个候选（未定线落平铺，`task.json` 无 `line` 键、指针 `line: null`）；所有查找（`locateTaskDir`、`collectWorkspaceTasks`、`journal` 的 `resolveTaskDir`）按序探，取第一个存在。
- 同名冲突：任两个候选根下**目录都存在**（不论 task.json 是否可读）→ `start`/`archive`/`finish` 拒绝并列两条路径；`list` / `status` 报 anomaly。`readActiveTask` 取第一个存在的目录（不报错）。拒绝文案：`task <name> exists in both <rel1>/<name> and <rel2>/<name>; remove or rename one`；anomaly 文案：`duplicate task dir: <name> in <rel1> and <rel2>`——rels 按候选序：有线时逐字节等于旧形态 `in tasks/lines/<line> and tasks`，未定线的平铺-线 / 跨线同名是新形态。`create` 的查重范围 = 全部候选根（未定线跨平铺+所有线目录，撞名加 `-2` / 显式 slug 报 conflict）。
- `archive/YYYY-MM/` 全局唯一，**不按线分**。
- `create` 在有线时给 `task.json` 追加 `"line": "<line>"`（`notes` 之后；仅 polyrepo 且有线时写，单仓字节不变）；`TaskJson` 追加可选 `line?: string`。
- `list` 条目在线目录下时 status 后加 ` [line]`；anomaly 行紧跟 `(active: …)` 之后。
- `start` 记录分支：polyrepo 下取**第一个成员仓**的分支写入顶层 `branch`（与 `twt.sh` 口径），返回文本追加每个仓的分支行 `Repo <id>: <branch>`。
- `lines` 目录名：polyrepo（`ws.line !== undefined`，含未定线）时 `collectWorkspaceTasks`（`readTasksInDir` 的 skipLines 参数）与 `buildDirName` 跳过 `tasks/` 下名为 `lines` 的一级目录（它是容器不是任务）；单仓下不跳过，避免误伤。`readCheckoutTasks` 不跳过——它只读平铺一级（worktree 段展示），线任务展示属既有 P0 边界外。

## 指针契约

`SessionPointer` 追加可选 `line?: string | null`、`cwd?: string | null`（cwd 相对纪律根；绝对路径 → null）。`writeOwnPointer(ws, task, branch, checkoutOverride?, extra?)`——既有调用点不传 `extra` 行为不变。`start`（含收养）写指针的 `line`：有线写**会话线**（既有行为）；未定线写任务的 `task.json.line`（建档时写入的 authoritative 线；平铺任务无该键 → null）——后续轮次 `readActiveTask` 与 doctor 的指针候选序都用这个值。`readActiveTask` 候选目录顺序：

1. `taskDirsFor(ws, own.task)`（当前会话的候选根：有线=当前线+平铺；未定线=平铺+全部线目录）；
2. 指针带 `line` 且 ≠ `ws.line` → `tasks/lines/<pointer.line>/<task>`；
3. 既有 worktree 候选（`own.checkout`、`repoRoot`）不变。

`readActiveTask` 返回的 `ActiveTask.line`：命中目录所在的线（`tasks/lines/<line>/` 下为该线名；平铺 / stale 为 `null`）。供 doctor 与测试判断任务归属。

旧 4 字段文件读出两字段为 null；新指针字段写盘顺序稳定。

## doctor（`nonllis_task status`）

`ws.repos` 存在时，`checkouts:` 之后追加 `repos:` 段：

```
repos:
  backend  DMS/<LINE>/main  6 worktrees  *lines/hy/backend   ← * 标 cwd 所在
  frontend dev/stand-alone-<x>  6 worktrees
```

每行：id、主检出分支（detached → `detached`）、linked worktree 数、cwd 命中的检出相对路径。成员仓目录缺失 → 行写 `backend  (missing)`，并记 anomaly `repo dir missing: backend (<rel>)`。成员仓主检出 detached **不算异常**（样本常态）；成员仓非 git 不报异常。`checkouts:` / `tasks:` / `pointers:` / `anomalies:` 段保持根仓视角语义，不混入成员仓 worktree。

行与 anomaly 的完整降级形态（文案逐字与实现一致）：

- 行尾 ` (fallback)`：线检出目录缺失、主检出仍在；对应 anomaly 两种形态——manifest 可读 →
  `repo dir missing: <id> (<lines.dir>/<line>/<path> of line <line>; showing main checkout)`；
  manifest 不可读（退化）→ `repo dir missing: <id> (<rel>; showing main checkout for line <line>)`
  （`<rel>` 为 RepoView.rel，即主检出根相对纪律根的 posix 路径）；
- `n/a worktrees`：成员仓非 git 或 `git worktree list` 失败（后者另出 `warning: worktree list failed for <id>`）；`0 worktrees`：只有主检出；
- anomaly `repo dir missing: <id> (<rel>)`：主检出也不在（行写 `(missing)`，与 fallback 互斥）；
- anomaly `pointer target missing` 的候选序（任一存在即不报）：① 指针带 `line` → `tasks/lines/<line>/<task>`；② `taskDirsFor` 候选根（当前会话的候选根：线目录+平铺 / 未定线时平铺+全部线目录）；③ 既有单仓拼法 `repoRoot/<checkout>` + `tasks/<task>`。单仓分支沿用 ③，不进候选序。

## journal 跨仓 oid

`ws.repos` 存在时，oid 解析对 `[ws.checkoutRoot, ...ws.repos.map(r => r.root)]` 逐个尝试 `commitSubject`，**任一命中即通过**，证据表记 `{oid, subject, repo: id | null}`；全部失败才报错（错误文案列出尝试过的仓）。`Git Commits` 表每行追加 ` @<repoId>` 后缀（纪律根命中时不加）。

## ExecFn 适配器契约（index.ts `makeExecFn`）
task 12-11-fix-exec-cwd-override 的教训。上面「逐仓尝试」与注入 `Repo:` 行、doctor `repos:` 段、`start` 记录的 branch 全部依赖同一件事：**`exec` 真的在调用方指定的目录里跑**。整个扩展只有 `index.ts` 的 `makeExecFn` 一处把 `pi.exec` 包成 `ExecFn`，它是所有跨仓查询的单一注入点，语义是：

- **per-call `cwd` 优先**：调用方传了 `opts.cwd` 就用它的，这是指令不是建议；
- 没传才回落到**会话 cwd**（`ctx.cwd`）。不要交给 pi 自己兜底——pi 的缺省是**扩展加载时**的目录，比工具调用现场的 `ctx.cwd` 旧；
- `timeout` / `signal` 原样透传。

```ts
// Wrong：cwd 放在 ...opts 之后 → 调用方每次传的目录都被覆盖成会话 cwd
//   → polyrepo 里所有 git show 都在纪律根跑，成员仓的 oid 永远 "not found in ., backend, frontend"
//   → 注入 Repo: 行 / doctor repos: 段 / start 写进 task.json 的 branch 全是会话 cwd 所在仓的值（静默错）
return (command, args, opts) => piExec(command, args, { ...opts, cwd });

// Correct：展开顺序就是契约
return (command, args, opts) => piExec(command, args, { ...opts, cwd: opts?.cwd ?? cwd });
```

**所有 `exec(` 调用点必须显式传 `cwd`**（`git.ts` 的 `query`、`workspace.ts` / `tasks.ts` / `worktree.ts` 的直接调用均如此），不依赖回落；回落只给未来新增的、确实以会话目录为语义的调用留口。

**测试纪律**：业务单测里把 `fx.exec` 直接喂给 `runJournal` / `runTaskAction` 时，适配器被绕过——它能全绿而真实链路是坏的（这正是本 bug 潜伏一个任务周期的方式）。改动 `makeExecFn` 或新增 exec 适配器时，必须在 `test/unit/index.test.ts` 用 mock `ExtensionAPI` 走一遍 `session_start → tool.execute` 的整链路（现有 polyrepo journal 用例即为锚点），并把 pi.exec 收到的 `cwd` 记下来断言落在成员仓。

## 单仓 ↔ polyrepo 行为差异

| 场景 | 行为 |
|---|---|
| 无 `repos.json` | 所有新分支以 `ws.repos === undefined` / `ws.line === undefined` 短路；注入、task.json、指针、工具返回文本逐字节同改造前 |
| `repos.json` 非法 | 单仓模式 + warning；工具调用不受影响（manifest 只影响视图，不影响任务 CRUD） |
| 新指针字段被旧代码读 | `readSessionPointer` 只挑已知键，忽略未知键 |
| 旧指针被新代码读 | `line`/`cwd` 缺失 → null |
| `tasks/lines/<line>/` 被旧代码读 | 旧代码只扫 `tasks/` 一级，`lines` 是目录但无 `task.json` → 标 broken（接受）；回滚删 `repos.json` 即回到单仓模式（新代码把 `lines/` 当普通目录名跳过） |
| `worktree.json` + `repos.json` 同时存在 | P0 不处理编排；`nonllis_worktree` 行为不变（在根仓上操作），编排属 P1 |

## 错误矩阵增量

| 场景 | 结果 |
|---|---|
| `repos.json` 缺失 | 单仓模式，无任何提示 |
| `repos.json` 非法 | 单仓模式 + state 段 `[nonllis-warning] repos.json is invalid: …` |
| `NONLLIS_LINE` 指向不存在的线目录 | 视为无线 + state 段首行 `Line ignored: …` |
| 成员仓目录缺失 | 视图 `fallback:true`；注入行尾 `(main checkout fallback)`；doctor 报 anomaly |
| 成员仓非 git | `Repo:` 行 `n/a`；不报异常 |
| 同名任务在任两个候选根（含未定线跨线同名） | `start`/`archive`/`finish` 拒绝并列两条路径；`list` / `status` 报 anomaly |
| cwd 不在纪律根之下（如在 `~/` 启动却指向别处） | `resolveLine` 走不到 cwd 分支（相对路径以 `..` 开头）→ 无线 |
| journal 的 oid 在纪律根与所有成员仓都解析不了 | `Cannot resolve commit <oid>: git show failed or commit not found in <tried>. Nothing was written.`（`<tried>` = `.` + 各成员仓主检出 rel） |
| 成员仓 oid 明明存在（`git -C <repo> show` 好）却报上面这条 | 不是对象缺失，是 exec 没在成员仓跑：查 `makeExecFn` 是否把调用方 `cwd` 覆盖了（见 §ExecFn 适配器契约） |

## Why

样本 `~/Projects/biohub-platform`：根仓纳管 `.trellis/`/`scripts/`，`backend/`/`frontend/` 是独立仓（非 submodule，被根仓忽略），每条客户线在 `lines/<line>/{backend,frontend}` 有成员仓的 linked worktree。6 条线在根仓眼里是同一个仓，线身份只体现在 cwd 路径。

nonllis 现状是「单仓双根」：`ctx.cwd` 只用于 `findRoot` 之后被丢弃 → 在 `lines/hy/backend` 开会话时线身份丢失；首轮注入的 `Branch:`/`dirty:` 只查一个目录 → 看不到业务仓的分支与脏文件；指针 `checkout` 字段不能表达线。根因是「一个 root 装三种作用域」（纪律根 / 成员仓 / 线）。把这三样显式建模后，线身份不再丢失，多仓状态可见，且单仓项目零退化。

### 两种会话形态都是受支持的（任务 12-11-polyrepo-unbound-line-tasks 的教训）

polyrepo 下有两种合法的会话形态，**不存在"错误的那种"**，给 polyrepo 加任何新能力时两种都要顾及：

| 形态 | 启动位置 | `ws.line` | 任务根候选序 | spec 分层 | 用途 |
|---|---|---|---|---|---|
| 线会话 | `lines/<line>/…` | 字符串 | `[lines/<line>, tasks]` | `shared → lines/<line>` | 专注一条线的实现 |
| 未定线会话 | 纪律根 | `null` | `[tasks, lines/<l1>, lines/<l2>…]` | 仅 `shared`；start 线任务后 state 段 `Line: <l> (from active task)` 跟随 | 统管所有线的事务（派发、归档、journal） |

P0 设计时只考虑了线会话，把"从根目录开会话"当成需要纠正的用法（注入文案 `start the session under lines/<line>/`），导致未定线会话对 `tasks/lines/*` 全盲、用户被告知"换目录重开"。这是**隐式假设**类缺陷：代码没有写下来的前提，被注入文案"实现"成了对用户的指令。

**预防**：任何按 `ws.line` 分支的逻辑，`null`（polyrepo 未定线）与 `undefined`（单仓）必须分开处理，且 `null` 分支的语义是"所有线"而非"无线"；注入文案只能描述能力，不能把某一种形态表述为错误。

## Wrong vs Correct

```ts
// Wrong：在 lines/hy/backend 开会话，只靠 findRoot 找根仓 → cwd 被丢弃，线身份丢失
//   → 注入没有 Line: 行，看不到 backend/frontend 的分支与脏文件
const ws = await resolveWorkspace(exec, disciplineRoot, sessionKey); // cwd 不参与

// Correct：先把 cwd 和 env 传进来，显式推断线与成员仓视图
const ws = await resolvePolyWorkspace(exec, disciplineRoot, ctx.cwd, sessionKey, process.env);
// → ws.line === "hy", ws.lineSource === "cwd", ws.repos 含两个成员仓
```

```ts
// Wrong：env 指定 NONLLIS_LINE=nonexistent 却静默改用 cwd 推断的线
//   → 掩盖用户拼错的线名，悄悄换到别的线工作
// Correct：env 指向不存在的线目录 → 视为未定线 + 可见告警，不回退 cwd
// → state 段首行 Line ignored: NONLLIS_LINE=nonexistent is not a line directory under lines/
```

```ts
// Wrong：把成员仓的 linked worktree 混进 checkouts: 段
//   → 那些检出没有 .nonllis/，列出来只是噪音
// Correct：checkouts: 保持根仓视角，成员仓单列 repos: 段并标 cwd 命中
```

```ts
// Wrong：按 ws.line 真值分支，把 null 当成"没有线"直接收口
if (!ws.line) return [{ root: tasksRoot, rel: "tasks", line: null }];
// → polyrepo 未定线会话（line === null）与单仓（undefined）走同一条路，线任务全盲

// Correct：三态分开，null 的语义是"所有线"
if (typeof ws.line === "string") return [lineRoot, flatRoot];     // 线会话
if (ws.line === null) return [flatRoot, ...allLineRootsSorted()]; // 未定线：平铺 + 全部线目录
return [flatRoot];                                                  // 单仓：字节不变
```

## 相关文件

- 新增实现：`extensions/nonllis/repos-config.ts`（manifest 解析与校验，叶模块，只 import `node:fs` / `node:path`）
- 新增测试：`test/unit/repos-config.test.ts`（校验矩阵，表格驱动，错误文案子串断言）
- 夹具：`test/fixtures/polyrepo.ts`（仅临时目录，禁止用于真实项目）
- 设计：`docs/design.md` §2（RUNTIME 作用域）、§3（注入）、§4（任务目录）、§5（指针）、§6（doctor）、§7（journal）、§9（错误矩阵）
- 既有对照：`extensions/nonllis/worktree-config.ts`（结构与错误风格范本）、`.nonllis/spec/worktree.md`（文案即契约的规矩）
