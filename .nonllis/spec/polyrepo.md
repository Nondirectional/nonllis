---
applies-to:
  - extensions/nonllis/context.ts
  - extensions/nonllis/journal.ts
  - test/unit/context.test.ts
  - test/unit/journal.test.ts
  - .nonllis/repos.json
  - extensions/nonllis/workspace.ts
  - extensions/nonllis/tasks.ts
read-when: 改动 Workspace 解析、注入行形态、任务根候选序、指针、doctor 的 repos 段、journal 跨仓 oid；manifest 与 ExecFn 分别见拆出的两份文件
max-lines: 260
---
# Polyrepo 契约（纪律根 + 多成员仓 + 客户线）

> 来源：任务 12-11-polyrepo-support（PRD/design 在同名任务目录）。

## What

把 `Workspace` 从「纪律根 + 一个仓」推广为「纪律根 + **cwd** + **N 个成员仓视图** + **线**」。
单仓项目 = 没有成员仓视图（`repos` 为 `undefined`）、线为 `undefined` 的退化情形——既有代码路径一字不改。
polyrepo 模式的**唯一开关**是纪律根下的 `.nonllis/repos.json`：文件缺失即单仓模式（总回滚点），文件存在才启用多仓视图、线推断、spec 分层（判据见 [`polyrepo-spec-layers.md`](./polyrepo-spec-layers.md)）、任务按线分。

## Manifest：`.nonllis/repos.json`

> 已拆到 [`polyrepo-manifest.md`](./polyrepo-manifest.md)：schema、校验错误文案表（逐字契约）、读盘入口 `loadReposConfig`、启用方式（手写 / `nonllis_init` 的 `repos` 参数）。改动 `repos-config.ts` / `init.ts` / `.nonllis/repos.json` 时读那份文件；本文件其余章节引用 manifest 时只提字段名，不重复规则。

## Workspace 新字段

```ts
interface RepoView {
  id: string;          // manifest 里的 id
  label: string;       // manifest 的 label，缺省 = id
  path: string;        // manifest 的 path 相对纪律根（config.root + path 规范化；任务树 Code root 拼接用）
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
- `Spec layers:` 只列**存在**的层：`shared` 目录不存在则省略它；形态 `a → b`，无线时不出现本行。只做指针层，不做文件级合并。两层是**分工**不是覆盖（判据见 [`polyrepo-spec-layers.md`](./polyrepo-spec-layers.md)）：shared = 与分支无关的规范，line = 该线业务契约。箭头只表示枚举顺序，不代表优先级或读取顺序；索引文件（`index.md`）可以两层并存、各列各的，同一份内容不要两层各写一份。
- manifest 非法：不出 `Line:` / `Repo:` 行，改在 state 段出 warning（见下）。

### state 段（每轮）

- `Task:` 行的 `(in worktree X)` / `(in the main checkout)` 判定改为：任务目录在 `ws.repos` 任一根之下 → `(in <repoId>)`；否则沿用既有 checkout 判定。单仓（`repos` undefined）逻辑不变。`Code root:` 行：`task.json.worktree_path` 非空且可信（相对、无 `..`、无反斜杠/控制字符）时，在 `Task:` 之后输出 `Code root: <id>=<纪律根>/<worktree_path>/<成员仓 path>, …`（按 manifest 顺序，只列 [已建树成员](./worktree-provision.md)）。路径不可信或成员缺失时禁止派发。单仓的 Code root 行见 `worktree.md` §任务根 vs 代码根。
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

- 任务根候选序（纯函数 `taskRootsFor(ws)`）：有线 → `[tasks/lines/<line>, tasks]`；未定线（`line === null`）→ `[tasks, tasks/lines/<l1>, …]`——平铺第一（`create` 落点不变），线目录按名排序、过线名白名单（未定线会话可操作**所有线**的任务）；单仓（`line === undefined`）→ `[tasks]`，字节不变。`create` 只写第一个候选（未定线落平铺，`task.json` 无 `line` 键、指针 `line: null`）；查找按序探。`resolveTaskTarget` 要求命中唯一活动目录，`journal` 与 polyrepo 工作树仅在没有活动目录时回退到最新同名归档。声明线、目录线、会话线、自有指针线冲突时拒写。归档回退仍须核对指针线。
- 同名冲突：任两个候选根下**目录都存在**（不论 task.json 是否可读）→ `start`/`archive`/`finish` 拒绝并列两条路径；`list` / `status` 报 anomaly。`readActiveTask` 在当前线与原指针线有同名任务时返回冲突并保留指针。pi 仍可只读查看仅在原线存在的任务，写入前须回原线。拒绝文案：`task <name> exists in both <rel1>/<name> and <rel2>/<name>; remove or rename one`；anomaly 文案：`duplicate task dir: <name> in <rel1> and <rel2>`——rels 按候选序：有线时逐字节等于旧形态 `in tasks/lines/<line> and tasks`，未定线的平铺-线 / 跨线同名是新形态。`create` 的查重范围 = 全部候选根（未定线跨平铺+所有线目录，撞名加 `-2` / 显式 slug 报 conflict）。
- `archive/YYYY-MM/` 全局唯一，**不按线分**。归档前从线目录补齐旧任务缺失的 `line`，归档后仍有同名活动目录的其他线保留指针。见 [Codex CLI](./codex-cli.md)。
- **工具只管会话 cwd 所在的项目**（`nonllis_task` 没有 `cwd` / `root` 参数，`Workspace` 由 `ctx.cwd` 解析）。在 A 项目的会话里 `bash cd B && …` 只是子进程切目录，工具看到的根仍是 A——`create` 会把任务建到 A，而 `write` 到 B 的路径会成功，结果是**两个仓各半份任务**（2026-12-14 实际发生过：prd 落在 biohub，task.json 落在 nonllis，`start` 读到的是 nonllis 的模板）。要操作另一个项目就在那个项目目录开新会话；跨项目的 prd 先写进目标项目的任务目录并在文首写明接手步骤，不要给工具加 `cwd` 参数——那会鼓励在错误的根下写盘。
- `create` 在有线时给 `task.json` 追加 `"line": "<line>"`（`notes` 之后；仅 polyrepo 且有线时写，单仓字节不变）；`TaskJson` 追加可选 `line?: string`。
- `list` 条目在线目录下时 status 后加 ` [line]`；anomaly 行紧跟 `(active: …)` 之后。
- `start` 记录分支：polyrepo 下取**第一个成员仓**的分支写入顶层 `branch`（与 `twt.sh` 口径），返回文本追加每个仓的分支行 `Repo <id>: <branch>`。
- `lines` 目录名：polyrepo（`ws.line !== undefined`，含未定线）时 `collectWorkspaceTasks`（`readTasksInDir` 的 skipLines 参数）与 `buildDirName` 跳过 `tasks/` 下名为 `lines` 的一级目录（它是容器不是任务）；单仓下不跳过，避免误伤。`readCheckoutTasks` 不跳过——它只读平铺一级（worktree 段展示），线任务展示属既有 P0 边界外。

## 指针契约

`SessionPointer` 追加可选 `line?: string | null`、`cwd?: string | null`（cwd 相对纪律根；绝对路径 → null）。`writeOwnPointer(ws, task, branch, checkoutOverride?, extra?)`——既有调用点不传 `extra` 行为不变。`start`（含收养）写指针的 `line`：有线写**会话线**（既有行为）；未定线取实际命中的线目录，平铺任务回退到 `task.json.line` 或 null——后续轮次 `readActiveTask` 与 doctor 的指针候选序都用这个值。`readActiveTask` 候选目录顺序：

1. `taskDirsFor(ws, own.task)`（当前会话的候选根：有线=当前线+平铺；未定线=平铺+全部线目录）；
2. 指针带 `line` 且 ≠ `ws.line` → `tasks/lines/<pointer.line>/<task>`；
3. 既有 worktree 候选（`own.checkout`、`repoRoot`）不变。

`readActiveTask` 返回的 `ActiveTask.line`：命中目录所在的线（`tasks/lines/<line>/` 下为该线名；平铺 / stale 为 `null`）。供 doctor 与测试判断任务归属。

旧 4 字段文件读出两字段为 null。幂等 `start` 在目录唯一时为自有旧指针补线，保留分支、时间与镜像。跨线同名且仍有无法归属的旧指针时，归档前拒写。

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

> 已拆到 [`polyrepo-execfn.md`](./polyrepo-execfn.md)：per-call `cwd` 优先、所有 `exec(` 显式传 `cwd`、改适配器必走 `test/unit/index.test.ts` 整链路。
> 改动任何 git 查询或 exec 调用点时读那份文件。

## 单仓 ↔ polyrepo 行为差异

| 场景 | 行为 |
|---|---|
| 无 `repos.json` | 所有新分支以 `ws.repos === undefined` / `ws.line === undefined` 短路；注入、task.json、指针、工具返回文本逐字节同改造前 |
| `repos.json` 非法 | 单仓模式 + warning；工具调用不受影响（manifest 只影响视图，不影响任务 CRUD） |
| 新指针字段被旧代码读 | `readSessionPointer` 只挑已知键，忽略未知键 |
| 旧指针被新代码读 | `line`/`cwd` 缺失 → null |
| `tasks/lines/<line>/` 被旧代码读 | 旧代码只扫 `tasks/` 一级，`lines` 是目录但无 `task.json` → 标 broken（接受）；回滚删 `repos.json` 即回到单仓模式（新代码把 `lines/` 当普通目录名跳过） |
| `worktree.json` + `repos.json` 同时存在 | 涉及成员仓时以 [任务树装配](./worktree-provision.md) 为准 |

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
| 成员仓 oid / 归属提交明明存在（`git -C <lines/<line>/<repo>> log` 好）却在根会话里找不到 | 对象库是共享的（各线检出是同一成员仓的 linked worktree），问题必在查询范围：journal 的 `git show` 在任一检出都能命中→是 exec 没在该仓跑，查 `makeExecFn` 是否覆盖了 `cwd`（§ExecFn 适配器契约）；`archive` 的归属扫描→成员仓已按 `--all` 扫（`taskCommitsForAll`），仍找不到则是提交真的不在任何 ref 上（如被 reset 掉） |

## Why

样本 `~/Projects/biohub-platform`：根仓纳管 `.trellis/`/`scripts/`，`backend/`/`frontend/` 是独立仓（非 submodule，被根仓忽略），每条客户线在 `lines/<line>/{backend,frontend}` 有成员仓的 linked worktree。6 条线在根仓眼里是同一个仓，线身份只体现在 cwd 路径。

nonllis 现状是「单仓双根」：`ctx.cwd` 只用于 `findRoot` 之后被丢弃 → 在 `lines/hy/backend` 开会话时线身份丢失；首轮注入的 `Branch:`/`dirty:` 只查一个目录 → 看不到业务仓的分支与脏文件；指针 `checkout` 字段不能表达线。根因是「一个 root 装三种作用域」（纪律根 / 成员仓 / 线）。把这三样显式建模后，线身份不再丢失，多仓状态可见，且单仓项目零退化。

### 两种会话形态都是受支持的（任务 12-11-polyrepo-unbound-line-tasks 的教训）

polyrepo 下有两种合法的会话形态，**不存在"错误的那种"**，给 polyrepo 加任何新能力时两种都要顾及：

| 形态 | 启动位置 | `ws.line` | 任务根候选序 | spec 分层 | 用途 |
|---|---|---|---|---|---|
| 线会话 | `lines/<line>/…` | 字符串 | `[lines/<line>, tasks]` | `lines/<line>` 业务契约 + `shared` 通用规范 | 专注一条线的实现 |
| 未定线会话 | 纪律根 | `null` | `[tasks, lines/<l1>, lines/<l2>…]` | 仅 `shared`（无线即无业务契约）；start 线任务后 state 段 `Line: <l> (from active task)` 跟随 | 统管所有线的事务（派发、归档、journal） |

P0 设计时只考虑了线会话，把"从根目录开会话"当成需要纠正的用法（注入文案 `start the session under lines/<line>/`），导致未定线会话对 `tasks/lines/*` 全盲、用户被告知"换目录重开"。这是**隐式假设**类缺陷：代码没有写下来的前提，被注入文案"实现"成了对用户的指令。

**预防**：任何按 `ws.line` 分支的逻辑，`null`（polyrepo 未定线）与 `undefined`（单仓）必须分开处理，且 `null` 分支的语义是"所有线"而非"无线"；注入文案只能描述能力，不能把某一种形态表述为错误。同族缺陷 #2（任务 12-14-polyrepo-archive-scan-all-refs）：`ws.repos` 是按会话线算出的**代码落点**视图，却被 `archive` 当成了**git 历史查询范围**——未定线会话拿到的是 detached 在旧提交上的主检出，线分支上的实现提交从它 HEAD 不可达 → 笔数误报 mismatch、`wip:` 漏检。**推广**：`ws.repos` 只能回答"代码在哪"，不能回答"历史在哪"——历史按对象库走，与检出无关（修法与扫描范围见 `commit-workflow.md` §任务归属，排查见错误矩阵末行）。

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
