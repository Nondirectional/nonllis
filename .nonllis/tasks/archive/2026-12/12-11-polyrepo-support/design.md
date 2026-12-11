# design：polyrepo 支持 P0（纪律根 + 多成员仓 + 客户线）

> 输入：`prd.md`（R1–R7）、`research/plan-draft.md`（planner 分步计划）。
> 本文定义：模块边界、数据流与契约、兼容性、关键取舍。实现以本文为准，与 plan-draft 冲突时以本文为准。

## 0. 一句话模型

把 `Workspace` 从「纪律根 + 一个仓」推广为「纪律根 + **cwd** + **N 个成员仓视图** + **线**」。
单仓项目 = 没有成员仓视图（`repos` 为 undefined）、线为 null 的退化情形——既有代码路径一字不改。

## 1. 模块与依赖

```
index.ts ──→ workspace.ts ──→ repos-config.ts（新，纯函数 + 一个 loadReposConfig）
   │              │
   │              ├──→ git.ts（不变；新增薄查询 worktreeListOf(exec, dir)）
   │              │
   ├─→ context.ts ──→ tasks.ts（taskRootsFor / taskDirsFor / RepoView 感知）
   ├─→ tasks.ts  ──→ pointers.ts（SessionPointer 新增可选 line / cwd）
   ├─→ journal.ts（resolveTaskDir 多根 + oid 跨仓解析）
   └─→ worktree.ts（**本任务不改**：polyrepo 下没有 worktree.json 时行为不变）
```

- **新增** `extensions/nonllis/repos-config.ts`：仿 `worktree-config.ts` 的结构与错误风格。
- **新增** `test/fixtures/polyrepo.ts`：测试夹具（非产品代码）。
- **不改** `worktree.ts` / `worktree-config.ts` / `init.ts` / `atomic.ts` / `task-name.ts` / `workflow.ts`。
- 依赖方向不变：`repos-config.ts` 是叶模块（只 import `node:fs` / `node:path`），避免与 `workspace.ts` 循环。

## 2. 数据契约

### 2.1 `.nonllis/repos.json`（R1）

```json
{
  "root": ".",
  "repos": [
    { "id": "backend",  "path": "backend",  "label": "后端" },
    { "id": "frontend", "path": "frontend", "label": "前端" }
  ],
  "lines": { "dir": "lines", "env": "NONLLIS_LINE", "repos": [{ "id": "backend", "path": "backend" }, { "id": "frontend", "path": "frontend" }] }
}
```

| 字段 | 规则 | 违反时错误文案（契约） |
|---|---|---|
| 顶层 | 必须是 JSON 对象 | `repos.json must be a JSON object` |
| `repos` | 非空数组 | `repos.json: "repos" must be a non-empty array` |
| `repos[i].id` | `^[a-z0-9-]+$`，唯一 | `repos.json: repos[<i>].id must match ^[a-z0-9-]+$` / `repos.json: duplicate repo id "<id>"` |
| `repos[i].path` | 非空、相对、规范化后**不在纪律根之外** | `repos.json: repos[<i>].path must resolve inside the discipline root` |
| `repos[i].label` | 可选字符串 | — |
| `root` | 可选相对路径（各仓 path 的基准），缺省 `"."`；成员仓根 = `resolve(纪律根, root, path)`，合成后必须仍在纪律根之内 | `repos.json: "root" must resolve inside the discipline root` |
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

读取入口 `loadReposConfig(disciplineRoot): ConfigResult`，与 `loadWorktreeConfig` 同形。**解析失败不抛异常**，由调用方降级：注入里出 `[nonllis-warning]`，工具返回 `{ok:false, error}`。

### 2.2 `Workspace` 新字段（R2）

```ts
interface RepoView {
  id: string;           // manifest 里的 id
  label: string;        // manifest 的 label，缺省 = id
  root: string;         // 绝对路径（canonicalPath 之后）
  rel: string;          // 相对纪律根的 posix 路径（注入与错误文案用）
  fallback: boolean;    // true = 线检出目录不存在，回退到了主检出
}
interface Workspace {
  // …既有 4 字段不变…
  cwd?: string;                 // canonicalPath(ctx.cwd)
  line?: string | null;         // 线名；无线 null；单仓 undefined
  lineSource?: "env" | "cwd" | "none";
  repos?: RepoView[];           // polyrepo 才有
  configError?: string;         // manifest 非法时的错误文本
  lineWarning?: string;         // env 指向不存在的线目录时的可见告警（state 段首行 `Line ignored:`），与 configError 分开
}
```

**全部可选**的理由：`fallbackWorkspace` / `resolveWorkspace` 的 4 个 return、测试里所有 `wsFor()` 字面量都不必改；TypeScript 结构类型保证兼容。

`lineWarning` 与 `configError` 分开：前者只在 state 段首行出一行提示，后者整段替换为 warning（§3.3），同一字段无法区分。

### 2.3 线判据（R2）——纯函数 `resolveLine`

```ts
resolveLine(disciplineRoot, cwd, lines: LinesConfig | undefined, env: Record<string, string | undefined>)
  : { line: string | null; source: "env" | "cwd" | "none"; warning?: string }
```

1. `lines` 为 undefined → `{line:null, source:"none"}`。
2. `env[lines.env]` 非空：env 值先 `trim` 再过线名白名单 `^[A-Za-z0-9._-]+$`（排除 `.`/`..`/`.git`），不过白名单或目录不存在都走同一条 warning → `{line:null, source:"none", warning:`<lines.env>=<value> is not a line directory under <lines.dir>/`}`；合法且目录 `<纪律根>/<lines.dir>/<value>` 存在 → `{line:value, source:"env"}`。**不回退到 cwd 推断**（用户显式指定了错误的线，静默改用 cwd 等于掩盖错误）；warning 里的变量名用 `lines.env` 的实际值，不硬编码 `NONLLIS_LINE`。
3. cwd 相对纪律根的路径以 `<lines.dir>/<name>/` 开头且 `<lines.dir>/<name>` 是目录 → `{line:name, source:"cwd"}`。
4. 否则 `{line:null, source:"none"}`。

线名只接受 `^[A-Za-z0-9._-]+$`（防路径穿越；与 `isValidTaskName` 同精神）。

### 2.4 成员仓视图——纯函数 `repoViewsFor`

```ts
repoViewsFor(disciplineRoot, config: ReposConfig, line: string | null): RepoView[]
```

- `line === null` → 每个 `repos[i]` 的根 = `resolve(disciplineRoot, config.root, repos[i].path)`，`fallback:false`。校验期已保证合成路径在纪律根之内，运行期不再复查。
- `lines.dir` 已在校验期规范化为 posix 相对路径（消掉 `./` 与尾斜杠），运行期不再容错。
- `line !== null` → 在 `lines.repos` 里找同 id 的项，根 = `resolve(disciplineRoot, lines.dir, line, linesRepos[i].path)`；目录存在 → `fallback:false`；不存在 → 回退主检出路径并 `fallback:true`。`lines.repos` 里没有该 id → 直接用主检出，`fallback:false`（这条线本来就不含该仓）。

### 2.5 `resolvePolyWorkspace`

```ts
async resolvePolyWorkspace(exec, disciplineRoot, cwd, sessionKey, env): Promise<Workspace>
```

1. `base = await resolveWorkspace(exec, disciplineRoot, sessionKey)`——**根仓仍是 `repoRoot`**（RUNTIME / journal 的家，R「journal 不改」）。
2. `loadReposConfig(disciplineRoot)`：`missing` → 返回 `{...base, cwd}`（单仓；只多了 cwd，不影响任何既有分支）。
3. 配置非法 → 返回 `{...base, cwd}` 并把错误塞进 `workspace.configError`（新可选字段，string）——注入层据此出 warning，而不是让会话启动失败（可见降级原则）。
4. 合法 → 计算 `line` / `repos`，返回完整对象。

`index.ts` 的 `session_start` 改为调用 `resolvePolyWorkspace(..., ctx.cwd, ..., process.env)`；两处 fallback 也改为 `resolvePolyWorkspace` 同步版或直接复用会话启动时的 `workspace`（现有代码已有 `workspace ?? fallbackWorkspace(root)` 的兜底，保持）。

## 3. 注入契约（R3）

### 3.1 startup 段（首轮）

单仓（**逐字节不变**）：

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

- `Line:` 三态：`hy (from cwd)` / `hy (from NONLLIS_LINE)` / `(none — start the session under lines/<line>/ or set NONLLIS_LINE)`。`lines.env` 未配置时括号里只写前半句。
- `Repo:` 行的 branch：detached → `detached`；非 git / 查询失败 → `n/a`；`fallback:true` → 行尾追加 ` (main checkout fallback)`。
- `Spec layers:` 只列**存在**的层：`shared` 目录不存在则省略它；形态 `a → b`，无线时不出现本行。
- manifest 非法：不出 `Line:` / `Repo:` 行，改在 state 段出 warning（见 3.3）。

### 3.2 state 段（每轮）

- `Task:` 行的 `(in worktree X)` / `(in the main checkout)` 判定改为：任务目录在 `ws.repos` 任一根之下 → `(in <repoId>)`；否则沿用既有 checkout 判定。单仓（`repos` undefined）逻辑不变。
- `Others:` 行形态 `12-10-x (in_progress, main, hy)`：线标签来自该任务 `task.json.line`，不是本会话的线；任务无 `line` 字段时不加标签。任务在别的仓时 `(in_progress, backend)`。

### 3.3 warning（可见降级）

manifest 非法 → state 段整段替换为：

```
[nonllis-warning]
repos.json is invalid: <error>
Fix or remove .nonllis/repos.json — until then nonllis runs in single-repo mode.
```

线环境变量指向不存在的目录 → state 段**首行**加 `Line ignored: NONLLIS_LINE=<v> is not a line directory under lines/`（与 `Stale pointer cleared:` 同级的提示行）。

### 3.4 稳定性

同一盘上状态 + 同一 cwd → 两次构造字节一致。`Repo:` 行的 dirty 数来自实时查询，与既有 `Branch:` 行的口径一致（既有测试已接受 dirty 随查询变化，稳定性断言在同一 fixture 不改动时成立）。

## 4. 任务目录契约（R4）

### 4.1 任务根候选序——纯函数

```ts
taskRootsFor(ws: Workspace): { root: string; rel: string; line: string | null }[]
```

- `ws.line` 有值 → `[{tasks/lines/<line>, rel:"tasks/lines/<line>", line}, {tasks, rel:"tasks", line:null}]`。
- 否则 → `[{tasks, rel:"tasks", line:null}]`。

所有「按名字找任务目录」的入口统一走 `taskDirsFor(ws, name): string[]`（按候选序映射），**按序取第一个存在**。受影响入口：`tasks.ts` 的 `readActiveTask`（本 checkout 候选）、`locateTaskDir`（here 候选）、`buildDirName`（查重）、`actionArchive`（源目录）；`journal.ts` 的 `resolveTaskDir`。

### 4.2 同名冲突

两个候选根下**目录都存在**（不论 task.json 是否可读）→ `start` / `archive` / `finish` 返回 `{ok:false, error:"task <name> exists in both tasks/lines/<line>/<name> and tasks/<name>; remove or rename one"}`；`list` 报 anomaly `duplicate task dir: <name> in tasks/lines/<line> and tasks`（紧跟 `(active: …)` 之后）。`readActiveTask` 取第一个存在的目录，不报错（指针指向哪个目录由 `checkout` 字段决定，和 worktree 双副本的既有口径一致）。存在判据与 `list`（按目录名判重）同口径：目录在就算，不看 task.json 可读性，避免「一处损坏、一处正常」时工具静默操作正常那份而 list 报冲突的矛盾。显式 `name` 的 `start`/`finish`/`archive` 只探当前线 + 平铺两个候选根；任务只在指针记录的另一条线时，通过 active 指针路径（`finish` 省略 name）操作。

### 4.3 create / start

- `create`：目录建在 `taskRootsFor(ws)[0]`；`line` 有值时 `task.json` 追加 `"line": "<line>"`。
- `start`：`branch` 取 `ws.repos[0]` 的分支（polyrepo）或既有 `branch(exec, ws.checkoutRoot)`（单仓）；返回文本在 polyrepo 下追加每仓一行 `Repo <id>: <branch>`。

### 4.4 `task.json` 字段

`TaskJson` 追加**可选** `line?: string`。`writeTaskJson` 仅在 `line !== undefined` 时在 `notes` 之后追加键——单仓项目的 task.json 字节不变。`readTaskJson` 读到字符串 `line` 才赋值，否则 undefined。

## 5. 指针契约（R5）

`SessionPointer` 追加可选 `line?: string | null`、`cwd?: string | null`（cwd 相对纪律根的 posix 路径；纪律根之外或绝对路径 → null）。`writeOwnPointer(ws, task, branch, checkoutOverride?, extra?: {line?: string | null; cwd?: string | null})`——既有调用点不传 `extra` 行为不变。

`readActiveTask` 候选序：

1. `taskDirsFor(ws, own.task)`（当前线的候选根，含平铺）；
2. 指针带 `line` 且 ≠ `ws.line` → 该线目录 `tasks/lines/<pointer.line>/<task>`；
3. 既有 worktree 候选（`own.checkout`、`repoRoot`）不变。

`readActiveTask` 返回的 `ActiveTask.line`：命中目录所在的线（`tasks/lines/<line>/` 下为该线名；平铺 / stale 为 `null`）。供 doctor 与测试判断任务归属。

## 6. doctor（R6）

`actionStatus` 在 `ws.repos` 存在时追加 `repos:` 段（放在 `checkouts:` 之后）：

```
repos:
  backend  DMS/<LINE>/main  6 worktrees  *lines/hy/backend    ← * 标 cwd 所在
  frontend dev/stand-alone-<x>  6 worktrees
```

- 每行：id、主检出分支（detached → `detached`）、linked worktree 数、cwd 命中的检出相对路径。
- 成员仓目录不存在 → 行写 `backend  (missing)`，并记 anomaly `repo dir missing: backend (<rel>)`。
- `checkouts:` / `tasks:` / `pointers:` / `anomalies:` 段保持既有语义（根仓视角），**不**混入成员仓的 worktree——它们没有 `.nonllis/`，列出来只是噪音。

## 7. journal 跨仓 oid（Q3，随 P0 做）

`runJournal` 的 oid 解析：`ws.repos` 存在时，对 `[ws.checkoutRoot, ...ws.repos.map(r => r.root)]` 逐个尝试 `commitSubject`，**任一命中即通过**，证据表记 `{oid, subject, repo: id | null}`；全部失败才报错（错误文案列出尝试过的仓）。`Git Commits` 表每行追加 ` @<repoId>` 后缀（纪律根命中时不加）。

## 8. 兼容性

| 场景 | 行为 |
|---|---|
| 无 `repos.json` | 所有新分支以 `ws.repos === undefined` / `ws.line === undefined` 短路；注入、task.json、指针、工具返回文本逐字节同改造前 |
| `repos.json` 非法 | 单仓模式 + warning；工具调用不受影响（manifest 只影响视图，不影响任务 CRUD） |
| 新指针字段被旧代码读 | `readSessionPointer` 只挑已知键，忽略未知键 |
| 旧指针被新代码读 | `line`/`cwd` 缺失 → null |
| `tasks/lines/<line>/` 被旧代码读 | `readCheckoutTasks` 只扫 `tasks/` 一级，`lines` 是目录但无 `task.json` → 标 broken。**接受**：旧代码不该读新布局；回滚时删 `repos.json` 即回到新代码的单仓模式（新代码把 `lines/` 当作普通目录名跳过——见 8.1） |
| `worktree.json` + `repos.json` 同时存在 | P0 不处理编排；`nonllis_worktree` 行为不变（在根仓上操作），PRD 已把 P1 列为后续任务 |

### 8.1 `lines` 目录名的处理

`isValidTaskName("lines")` 返回 true（`task-name.ts` 只拒绝含 `/`、`\`、空字符及 `.`/`..` 的名字），所以 `lines` 理论上可以是单仓里的任务目录名。规则：**仅在 `ws.line !== undefined`（manifest 含 `lines` 段）时**，`readCheckoutTasks` / `buildDirName` 跳过 `tasks/` 下名为 `lines` 的一级目录（此时它是容器不是任务）；单仓下不跳过，避免误伤。已核实 `task-name.ts`。

## 9. 错误矩阵增量（docs/design.md §9 追加）

| 场景 | 结果 |
|---|---|
| `repos.json` 缺失 | 单仓模式，无任何提示 |
| `repos.json` 非法 | 单仓模式 + state 段 `[nonllis-warning] repos.json is invalid: …` |
| `NONLLIS_LINE` 指向不存在的线目录 | 视为无线 + state 段首行 `Line ignored: …` |
| 成员仓目录缺失 | 视图 `fallback:true`；注入行尾 `(main checkout fallback)`；doctor 报 anomaly |
| 成员仓非 git | `Repo:` 行 `n/a`；不报异常 |
| 同名任务在两个候选根 | `start`/`archive`/`finish` 拒绝并列两条路径；`list` 报 anomaly |
| cwd 不在纪律根之下（如在 `~/` 启动却指向别处） | `resolveLine` 走不到 cwd 分支（相对路径以 `..` 开头）→ 无线 |

## 10. 测试策略

- `test/unit/repos-config.test.ts`：校验矩阵（表格驱动），每条错误文案子串断言。
- `test/unit/workspace.test.ts` 追加 describe「polyrepo」：`resolveLine` 三来源 + env 不存在目录 + cwd 在纪律根外；`repoViewsFor` 有线/无线/回退/线不含该仓；`resolvePolyWorkspace` 无 manifest 时与 `resolveWorkspace` 深相等（**回归锚点**）。
- `test/fixtures/polyrepo.ts`：`makePolyrepo(tmp)` 搭根仓（`git init -b main` + 提交 + `repos.json`）+ `backend/`、`frontend/` 子仓 + `lines/hy/{backend,frontend}` 线检出；返回路径句柄。文件头注释写明**禁止对真实项目使用**。
- `test/unit/context.test.ts` 追加：polyrepo startup 快照、无线快照、fallback、spec layers、`Others:` 线标签、稳定性；既有两个完整快照不改。
- `test/unit/tasks.test.ts` 追加 describe「polyrepo：任务根」：create 落线目录、无线落平铺、同名冲突三动作拒绝 + 零写盘、`list` anomaly、`start` 多仓分支行、doctor `repos:` 段。
- `test/unit/journal.test.ts` 追加：oid 在子仓可解析且带 `@backend`；三仓都无 → 报错列仓。
- `test/unit/pointers` 相关：旧 4 字段读出 null；新字段写盘顺序稳定。
- 回归锚点四条：无 manifest 临时目录下 `resolvePolyWorkspace`、`taskRootsFor`、`buildStartupSection`、`writeTaskJson` 输出与改造前一致（快照或深相等）。

## 11. 关键取舍

- **manifest 缺失 = 单仓，而不是「自动探测」**：探测会扫到 `lines/**` 下 12 个 `.git` 文件；且「不猜」是既有先例（`worktree-config.ts` 的 slug 不猜）。
- **线不复用 `lines.conf`**：它是 YAML 子集 + 携带编排知识；nonllis 只需要「线目录存在哪些」，文件系统已回答。分支实测，不靠静态映射。
- **env 指错不回退 cwd**：显式指定优先于隐式推断；回退会掩盖用户的错误。
- **doctor 不混列成员仓 worktree 到 `checkouts:`**：那些检出没有 `.nonllis/`，不是 nonllis 的 checkout；单列 `repos:` 段语义更清楚。
- **`Task:` 行用 `(in <repoId>)` 而不是路径**：polyrepo 下任务目录恒在纪律根，`repoId` 足以定位，路径反而长。
- **Q3 随 P0**：不做则 polyrepo 下 journal 工具直接不可用（oid 全在子仓）。
