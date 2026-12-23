# nonllis 技术设计

> 输入：`docs/prd.md`（需求定稿）、`docs/design-notes.md`（pi 行为探针结论 F1–F5）。
> 本文定义：package 布局、extension 结构、数据格式、workflow.md 全文、skills 与 prompts 正文、错误处理、测试策略。

## 0. 设计原则

1. **一个 extension、一个数据目录**：所有代码在 package 里；项目里只有 `.nonllis/` 数据，由 `/nonllis-init` 生成。
2. **workflow.md 是唯一事实源**：面包屑正文只从 `[workflow-state:*]` 块解析，代码不内置兜底文案；缺块可见报错。
3. **每轮重算、pi 负责 diff**：`before_agent_start` 每次读盘、构造完整 section 文本、赋值（F1）；不在扩展里缓存"上次文本"。
4. **文件即状态**：task.json / active-task / journal 都是普通文件，模型可用 read/write 直接操作；`nonllis_task` 工具提供的是**校验 + 原子写**，不是唯一入口。
5. **可见降级**：找不到 `.nonllis/` → 完全静默；找到但数据损坏 → 注入一段 `<nonllis-warning>`，让用户看见并修。
6. **无 Python、无子进程**：只用 `node:fs` / `node:path` / `node:child_process`（仅 `git` 查询）。

## 1. Package 布局

```
nonllis/                               ← ~/Projects/nonllis，pi install ~/Projects/nonllis
├── README.md                           ← 安装、五个工具、关键约定、文档指针
├── package.json
├── CHANGELOG.md                        ← 可选；pi 读它显示 "Extension Updates"
├── extensions/
│   └── nonllis/
│       ├── index.ts                    ← 装配：事件绑定、注册 tool/command（~120 行）
│       ├── context.ts                  ← 注入文本构造：startup / state / warning
│       ├── workflow.ts                 ← workflow.md 定位与 [workflow-state:*] 解析
│       ├── tasks.ts                    ← 任务 CRUD、指针读取、归档、status doctor
│       ├── pointers.ts                 ← 仓库级 + 会话级 active 指针（RUNTIME/sessions/*.json + 镜像）
│       ├── workspace.ts                ← 双根解析（checkoutRoot / repoRoot / isWorktree / sessionKey）+ polyrepo 视图（cwd / line / repos）
│       ├── repos-config.ts            ← .nonllis/repos.json 解析与校验（polyrepo 开关，叶模块）
│       ├── worktree.ts                 ← nonllis_worktree：up / merge / down / status
│       ├── worktree-config.ts          ← .nonllis/worktree.json 解析、校验、模板渲染
│       ├── journal.ts                  ← journal 追加、轮转、index.md 区块
│       ├── git.ts                      ← branch / dirty / log / worktree 查询
│       ├── atomic.ts / task-name.ts    ← 叶模块（原子写、任务名校验），避免循环 import
│       └── init.ts                     ← /nonllis-init 骨架生成 + AGENTS.md 标记块
├── workflow.md                         ← 默认工作流（package 内置，§6）
├── skills/
│   ├── nonllis-brainstorm/SKILL.md
│   ├── nonllis-before-dev/SKILL.md
│   ├── nonllis-check/SKILL.md
│   └── nonllis-update-spec/SKILL.md
├── prompts/
│   ├── nonllis-init.md
│   ├── nonllis-start.md
│   ├── nonllis-status.md
│   └── nonllis-finish.md
├── templates/                          ← /nonllis-init 复制的骨架（非 pi 资源目录）
│   ├── spec-index.md
│   ├── workspace-index.md
│   ├── workspace-journal.md
│   └── prd.md
├── docs/
│   ├── prd.md / design.md / design-notes.md / polyrepo-rollout.md / research/
└── test/
    ├── unit/                           ← vitest：解析器、task/journal 纯函数
    ├── fixtures/                       ← polyrepo 夹具（临时目录里搭根仓 + 成员仓 + 线检出）
    └── probe/                          ← design-notes 的探针脚本（回归用）
```

### package.json

```json
{
  "name": "nonllis",
  "version": "0.1.0",
  "description": "个人工程工作流：每轮状态注入 + 任务目录 + spec 索引 + journal（pi coding agent 专用）",
  "type": "module",
  "license": "MIT",
  "keywords": ["pi-package", "pi-extension"],
  "pi": {
    "extensions": ["./extensions/nonllis/index.ts"],
    "skills": ["./skills"],
    "prompts": ["./prompts"]
  },
  "peerDependencies": {
    "@earendil-works/pi-ai": "*",
    "@earendil-works/pi-coding-agent": "*"
  },
  "engines": { "node": ">=20" },
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": {
    "typescript": "^5.7",
    "vitest": "^3"
  }
}
```

`peerDependencies` 按 pi 文档 "Declare dependencies" 节：宿主提供的包用 `"*"` 且不打包。`pi.extensions` 显式声明路径，便于按模块拆文件。

## 2. 项目数据目录 `.nonllis/`

```
.nonllis/
├── workflow.md                 ← 可选：整体覆盖默认
├── workflow.local.md           ← 可选：追加项目特例
├── repos.json                  ← 可选：polyrepo 声明（纪律根 + 多成员仓 + 客户线），缺失 = 单仓；见 .nonllis/spec/polyrepo.md
├── spec/
│   ├── index.md                ← Pre-Dev Checklist + Quality Check
│   └── *.md                    ← 项目规范
├── tasks/
│   ├── lines/<line>/MM-DD-slug/  ← 有线时的任务落点（polyrepo，见 spec/polyrepo.md）
│   ├── MM-DD-slug/
│   │   ├── task.json
│   │   ├── prd.md
│   │   ├── design.md           ← 可选
│   │   └── research/*.md       ← 可选
│   └── archive/YYYY-MM/MM-DD-slug/
├── workspace/
│   └── non/
│       ├── index.md            ← 三个 @@@auto 区块
│       └── journal-N.md
└── RUNTIME/                    ← 仓库级运行时状态（.gitignore）；worktree 共享主 checkout 的这一份
    ├── active-task             ← legacy 镜像：最近一次写入的任务目录名（无尾随换行）
    └── sessions/<sessionKey>.json  ← 会话指针（多窗口 / 多 worktree 互不覆盖）
```

**RUNTIME 的作用域是仓库，不是 checkout**（worktree 支持，任务 `12-10-worktree-p0p1`）：

- `checkoutRoot` = 离 cwd 最近的 `.nonllis/`；`repoRoot` = `git worktree list --porcelain` 首条（主工作树）。
- 会话指针写在 `<repoRoot>/.nonllis/RUNTIME/sessions/<sessionKey>.json`，`sessionKey` 来自 `ctx.sessionManager.getSessionId()`（净化后；缺失 → `default`）：
  ```json
  {"task":"12-10-add-login","checkout":".","branch":"feat/x","updated_at":"2026-12-10T03:11:00.000Z"}
  ```
  `checkout` 是相对 `repoRoot` 的路径（主 checkout 为 `"."`）；`task` 为 `null` 时是「本会话已清空」的墓碑，用于阻止回退到镜像。
- 读取链：本会话文件 → `active-task` 镜像 →（worktree 时）本 checkout 的镜像。
- `archive` 清掉所有指向该任务的会话文件 + 镜像；`finish` 只清本会话。
- 非 git 项目：`repoRoot === checkoutRoot`，行为与改造前等价（多一层 `sessions/`）。

- `RUNTIME/` 加入 `.gitignore`（`/nonllis-init` 写入 `.nonllis/.gitignore`，内容 `RUNTIME/`）。
- 目录名规则：`MM-DD-slug`，`MM-DD` 取本地日期，`slug` 为 `[a-z0-9-]+`，由 title 生成或调用方指定。显式 slug 若已带 `MM-DD-` 前缀（模型按目录名惯例传 `12-12-foo`，甚至把双前缀事故产物 `12-12-12-12-foo` 原样传入）会先剥掉**所有**连续前缀再拼当天日期；剥完为空（`"12-12-"`）视为未传，回退 title 派生。title 路径不剥（title 是自然语言）。
- 根目录定位：从 `ctx.cwd` 向上找第一个含 `.nonllis/` 的目录（以目录存在为准，不看 `.pi`，避免撞全局配置——沿用 Trellis 的教训 `index.ts.txt:973-976`）。

**polyrepo（任务 12-11-polyrepo-support）**：`Workspace` 新增可选字段 `cwd / line / lineSource / repos / configError / lineWarning`。全部可选是为了让 `fallbackWorkspace` / `resolveWorkspace` 的既有 return 与测试里的 `wsFor()` 字面量一个不改——单仓项目零退化。新入口 `resolvePolyWorkspace` 先跑既有 `resolveWorkspace`（根仓仍是 RUNTIME / journal 的家），再叠加 manifest；无 manifest 时与 `resolveWorkspace` 只差一个 `cwd`（总回滚点：删 `repos.json` 即回单仓）。schema、线判据、注入行形态、错误文案的逐字契约见 `.nonllis/spec/polyrepo.md`。

### task.json（字段顺序固定，写盘时 2 空格缩进 + 尾随换行）

```json
{
  "name": "12-10-add-login",
  "title": "加登录页",
  "status": "planning",
  "created_at": "2026-12-10",
  "completed_at": null,
  "branch": null,
  "parent": null,
  "notes": ""
}
```

polyrepo 且有线时，`notes` 之后多一个可选键 `"line": "<line>"`（任务所在的线；平铺任务与单仓项目没有这个键，字节不变）。`line` 之后还有两个可选键 `"tier"` / `"tier_base"`（任务档位与基线，见 `.nonllis/spec/tier.md`）；旧 task.json 与从未 start 的任务没有这两个键，读取方一律等价 `normal`，**不迁移**。历史 `commit_plan` 按未知字段原样保留，启动和归档均忽略其内容。

| 字段 | 类型 | 写入时机 | 说明 |
|---|---|---|---|
| `name` | string | create | 目录名，不可改 |
| `title` | string | create | 非空 |
| `status` | `planning` \| `in_progress` \| `completed` | create / start / archive | |
| `created_at` | `YYYY-MM-DD` | create | 本地日期 |
| `completed_at` | `YYYY-MM-DD` \| null | archive | |
| `branch` | string \| null | start | `git rev-parse --abbrev-ref HEAD`；非 git 仓库为 null |
| `parent` | string \| null | create（可选 `parent` 参数） | 父任务目录名；v0.1 只记录，不做级联 |
| `notes` | string | 任意 | 自由备注 |
| `tier` | `trivial` \| `normal` \| `large` | create（显式参数）/ start（推断） | 档位；只能升不能降（见 `spec/tier.md`） |
| `tier_base` | 同上 | start | start 时定下的基线；`archive` 用它兜底拦降级 |

读盘时缺字段按默认值补齐（`notes`→`""`，其余 null），`status` 不在枚举内视为损坏。

### prd.md 模板（`templates/prd.md`）

```markdown
# <title>

## Goal

<一句话：要达成什么>

## Requirements

- 

## Acceptance Criteria

- [ ] 

## Plan（可选）

<执行步骤 / 派发顺序；多步任务才写>

## Decisions（可选）

<做过的取舍与理由>
```

`start` 门禁校验：`## Requirements` 与 `## Acceptance Criteria` 下各至少一条**顶层**非空、非占位的列表项（行首 `- ` 且后面有字；标题允许尾随后缀如 `## Requirements（需求）`；嵌套子项不计）。

## 3. Extension 结构

### 3.1 模块与依赖

```
index.ts ──→ workspace.ts   （双根解析：checkoutRoot / repoRoot / isWorktree / sessionKey）
   │            ↑
   ├──→ context.ts ──→ workflow.ts
   │        │      ──→ tasks.ts ──→ pointers.ts ──→ atomic.ts / task-name.ts
   │        │                  ──→ git.ts / workspace.ts
   │        └──────→ journal.ts（复用 tasks 的 writeFileAtomic / localDate）
   ├──→ worktree.ts ──→ worktree-config.ts
   │        │        ──→ pointers.ts / tasks.ts / workspace.ts / git.ts
   ├──→ init.ts
   └──→ tasks.ts（nonllis_task 工具）

全部为纯函数 + 显式 `Workspace` 参数（`{checkoutRoot, repoRoot, isWorktree, sessionKey}`），I/O 集中在各自模块；便于 vitest 用临时目录测试。
`atomic.ts` / `task-name.ts` 是叶模块：`tasks.ts` 与 `pointers.ts` 互相需要这两个符号，放叶模块避免循环 import（`tasks.ts` 仍 re-export，既有调用方不变）。

### 3.2 事件绑定（`index.ts`）

| 事件 | 行为 |
|---|---|
| `session_start` | `root = findRoot(ctx.cwd)`；`workspace = await resolveWorkspace(exec, root, sessionKey)`（`git worktree list --porcelain` 首条 = 主工作树；失败降级为单根）；置 `firstTurn = root !== null`；`registerTool(nonllis_init)` **无条件注册**（未 init 项目也要能调）；`root` 非 null 时再 `registerTool(nonllis_line)`、`registerTool(nonllis_task)`、`registerTool(nonllis_journal)` 与 `registerTool(nonllis_worktree)`（文档：此处注册即时生效，无需 reload）。`root` 为 null 时 `before_agent_start` 直接返回 |
| `before_agent_start` | 每轮：`ctx.systemPromptOptions.sections.nonllis_state = buildStateSection({ws, workflow})`；若 `firstTurn` 再追加 `sections.nonllis_startup = buildStartupSection(ws, …)`（journal 统计读 `ws.repoRoot`）并置 `firstTurn = false` |
| 模块级 | `registerCommand("nonllis-journal", …)`：用户手动入口，解析参数后调同一 `runJournal`；不依赖 root |
| `tool_call`（bash） | 不做 env 注入（v0.1 无 Python 脚本需要会话身份） |

`session_start` 在 `reload` / `new` / `resume` 时都会触发并重置 `firstTurn`（F4）。

### 3.3 Section 构造（`context.ts`）

两个 section key，值均为**裸文本**（不含外层 XML 标签，F3）：

**`nonllis_state`（每轮）**

```
Stale pointer cleared: <name>     ← 仅当本轮清掉了失效指针
Stale pointer ignored: <name> (its task directory lives in another checkout)  ← 镜像指向别的 checkout 的活任务时
Status: no_task | planning | in_progress
Task: <name> (<title>) [(in worktree <rel> | in the main checkout)]  ← no_task 时省略；任务目录在别的 checkout 时带括号注
Code root: <绝对路径 | id=<abs>, …>   ← 任务根 ≠ 会话 checkout（单仓）或 task.json.worktree_path（polyrepo）时；紧跟 Task 行
Others: <task> (<status>, <checkout>), …     ← 其他会话的活任务，按任务名排序，最多 3 条 +N more；无则省略
Artifacts: prd.md, design.md, research   ← 任务目录实际存在的产物（research 为目录）
Next: <一行下一步>               ← 来自 workflow.md 面包屑块首行

<面包屑块正文（[workflow-state:STATUS] 内容）>
<本会话派发摘要，on 提供自有任务路径，review 仅在实施期提供>
<workflow.local.md 内容，若存在>
```

**`nonllis_startup`（仅首轮）**

```
Checkout: main | ../<parent>/<slug> (worktree of <repo 目录名>)
Branch: <branch> | dirty: <n> paths
Journal: .nonllis/workspace/non/journal-<N>.md (<lines> lines, <sessions> sessions in this part)
Spec index: .nonllis/spec/index.md
Workflow: package default | .nonllis/workflow.md
```

`Checkout:` 是固定第一行的**事实行**：注入告诉模型「我在哪个工作区」，收口纪律则由 `archive`/`journal` 的代码守卫兜底（见 §3.5）。

polyrepo 形态（纪律根下有 `.nonllis/repos.json` 时；逐字契约见 `.nonllis/spec/polyrepo.md` §注入契约）：

```
Checkout: main
Line: hy (from cwd)                                  ← 新增，Checkout 之后
Repo backend: DMS/HY/main | dirty: 20 paths          ← 替代 Branch 行，每仓一行，按 manifest 顺序
Repo frontend: dev/stand-alone-obio | dirty: 5 paths
Journal: .nonllis/workspace/non/journal-<N>.md (<lines> lines, <sessions> sessions in this part)
Spec index: .nonllis/spec/index.md
Spec layers: .nonllis/spec/shared/** → .nonllis/spec/lines/hy/**   ← 仅当 spec/lines/<line> 存在
Workflow: package default
```

单仓形态逐字节不变：无 `repos.json` 时仍走上面 5 行的既有代码路径（删 `repos.json` 即回滚）。

构造规则：
- 文本**只由盘上状态决定**，同一状态字节一致；不含时间戳、随机值。
- state 段的**档位行**：`Tier: <tier>` 紧跟在 `Task:` 行之后，**只在 `task.json` 带 `tier` 字段时出现**（旧任务不迁移，缺省按 normal）。它让每回合的面包屑块能按档位分支（`workflow.md` 的 `[workflow-state:*]` 块）。
- state 段的 polyrepo 增量：`configError`（manifest 非法）→ 整段替换为 `[nonllis-warning]`（见下）；`lineWarning`（env 指向不存在的线目录）→ 只在段**首行**加 `Line ignored: …`；`Others:` 行的线标签（`12-10-x (in_progress, main, hy)`）来自该任务自己的 `task.json.line`，不是本会话的线，任务无 `line` 字段时不加标签。
- 读取失败（文件缺失/JSON 损坏）→ section 文本为 `<nonllis-warning>` 段，说明哪个文件、什么问题、建议命令。
- review 与 on 共用 workflow.md 的独立评审门槛。review 渲染内置状态块时去掉各行从 `On only:` 开始的可选调度指引，保留项目覆盖和本地追加。
- 关闭派发时使用 workflow-solo.md 的三个状态块，保留项目覆盖、任务和规范信息，省略派发摘要。
- workflow.md 缺当前 status 的块 → `Next:` 行写 `[missing workflow-state:<status> block in <file>]`，其余照常。

两端通过 `runtime.ts` 的 `renderState` 读取 `delegate/context.ts` 的只读快照。派发摘要从 `Active task:` 开始，带绝对 PRD、可选设计、规范入口、客户线和独立的 `Dispatch paths:` 代码根列表。该列表不改变原有 `Code root:` 行的出现条件。单仓使用实际任务所在 checkout。多仓的任务和规范留在纪律根，代码优先取任务树，否则按有效客户线解析成员仓，与规范路由共用路径。路径超长时提示核实，禁止截断后使用。仅主会话补充目标、独占写入文件、验收标准和证据。镜像不产生派发摘要，其他会话持有的镜像不能授权接管。

### 3.4 workflow.md 解析（`workflow.ts`）

- 定位顺序：`.nonllis/workflow.md` → `<packageRoot>/workflow.md`。`workflow.local.md` 只在项目根找。
- 块正则：`[workflow-state:([A-Za-z0-9_-]+)]` … `[/workflow-state:\1]`，DOTALL 匹配正文。
- `Next:` 取块正文第一个非空行。内置块只在 `Next:` 显示这行，`in_progress` 中以 `- ` 和反引号档位名开头的单行规则只展示当前档，缺档按 `normal`。项目覆盖和本地追加内容保持完整。
- 返回 `{ source: 'project' | 'package', blocks: Map<status, string>, missing: status[] }`。
- 纯函数 `parseWorkflowBlocks(text): Map<string, string>` 单测覆盖：正常块、嵌套标签、重复块（取第一个）、未知状态名。

### 3.5 `nonllis_task` 与 `nonllis_line`

两端共享 `tools.ts` 的参数和分发。每次工具调用和注入都从宿主工作区解析 `session-line.ts` 的有效视图。活动任务优先，其次是本会话的选择和启动时绑定。用 `nonllis_line` 的 `list`、`current` 只读查询，用 `use`、`clear` 设置和清除 `.nonllis/RUNTIME/lines/<sessionKey>.json`。只有 create 可以用 line 指定一次性归属，其他动作核对任务实际归属。

> 实现备注：pi v1.9.0 的 `@earendil-works/pi-ai` 不再 re-export `Type`，从 `typebox` 导入；`StringEnum` 仍从 pi-ai 导入，其返回类型放进 `Type.Object` 后 `params.action` 推断为 `unknown`，execute 内收窄一次（运行时校验由 pi schema 保证）。

```ts
parameters: Type.Object({
  action: StringEnum(["create", "start", "finish", "archive", "close", "list", "current", "status"]),
  line: Type.Optional(Type.String({ description: "仅 create 可指定客户线" })),
  title: Type.Optional(Type.String({ description: "create 时必填" })),
  name: Type.Optional(Type.String({ description: "start/finish/archive/close 目标任务目录名；finish/current 可省略（取 active）" })),
  slug: Type.Optional(Type.String({ description: "create 可选：目录名 slug（不含日期，MM-DD- 前缀由工具自动加），默认由 title 生成" })),
  parent: Type.Optional(Type.String()),
})
```

| action | 行为 | 返回 `content[0].text` |
|---|---|---|
| `create` | 生成 `MM-DD-slug`；目录已存在 → 错误；写 task.json(status=planning) + prd.md 模板；写本会话指针 + 镜像。polyrepo 有线时落 `tasks/lines/<line>/` | `Created .nonllis/tasks/<name>`（有线时 `tasks/lines/<line>/<name>`）+ 下一步提示（brainstorm） |
| `start` | 校验 prd 非空壳 → status=in_progress、branch（任务根在别的 checkout 时取 worktree 自己的分支，不拿本会话 checkout 的分支覆盖 `task.json.branch`）；**档位**（首次 start 推断或采纳显式 `tier`，写 `tier` + `tier_base`；已 in_progress 时只在显式传 `tier` 时升档，且不因收养而给旧 task.json 追加字段）；写本会话指针。**收养**：status 已 `in_progress` 但本会话无指针 → 只写指针，返回 `Adopted <name>`（不覆写 task.json.branch；branch 不一致给 `Branch note:`；别人也持有 → `Note: also active in session <key8>`）。任务根在别的 checkout 时，普通 / 收养 / 幂等三条路径的返回文本都带 `Code root:` 行与绝对路径纪律说明 | `Started <name>` / `Adopted <name>`（档位已知时加 `Tier:` 行，`Next:` 提供实际 PRD 路径与暂缓收尾要求） |
| `finish` | 清本会话指针（写墓碑，防回退到镜像）；仅当指向 name 或省略 name | `Finished <name>` |
| `archive` | **只在主 checkout**（`isWorktree` → 拒绝：给当前分支、主 checkout 路径，并用 `git ls-files` 区分「任务目录已提交/未提交」两种条件行）；**档位降级 → 拒绝且零写盘**；**未 squash 的 `wip:` 检查点 → 拒绝且零写盘**；列出匹配 `Task: <name>` 的工作提交数量、OID 和标题，无匹配、查询部分或全部失败分别说明，均不按数量拦截；status=completed、completed_at；移入 `archive/YYYY-MM/`；清所有指向它的会话指针。目录只在某个 worktree → 提示先合流，不搬副本 | `Archived <name> → archive/YYYY-MM/<name>` |
| `close` | 主检出按名核实在办任务、客户线、已合入的工作提交及复核依据，归档、追加一次日志并仅提交收尾路径 | 工作 OID、收尾 OID、归档与日志路径、Session、索引结果，失败时给出阶段与恢复提示 |
| `list` | 扫本 checkout `tasks/`，按 created_at 倒序；标 `*`（本会话）/`(session <key8>)`；有 linked worktree 时追加 `Worktrees:` 段 | 每行 `<name>  <status>  <title>` |
| `current` | 读本会话指针 → 读 task.json | `<name> (<status>) <title>` 或 `No active task` |
| `status` | doctor：`checkouts:` / `tasks:` / `pointers:` / `anomalies:` 四段（双副本分叉、未跟踪、in_progress 无指针、指针目标缺失、目录不在任何分支历史）；采集失败降级为 `warning:` 行 | 见任务 design.md §4.4 |

`close` 另需 `summary`、非空 `tests` 列表和 `review`（`kind` 为 self 或 independent、`outcome` 为 passed、详细 `conclusion`、全部工作 OID 列表 `commits`，独立评审须附 `source`）。可传 `decisions` 和 `next`。主会话核对真实身份与原文。工具通过检出级锁与 Git 忽略的 `.nonllis/RUNTIME/` 记录串行分配 Session。同参重试先核对文件和历史，匹配已完成的提交时返回原回执。详见 `.nonllis/spec/commit-workflow.md`。

错误一律 `isError: true` + 文本说明 + 建议命令，不抛异常。
所有写盘用 tmp 文件 + `rename` 原子替换（继承 Trellis filesystem-safety 原则）。

`promptGuidelines`（写进 `<rules>`，每条自带工具名）：
- "Follow the project workflow for task-free small edits. Create a task before other edits."
- "Use nonllis_task with action start only after the user has approved prd.md."

### 3.6 初始化（`init.ts`，tool `nonllis_init`）

做成 **tool** 而非命令：pi 的扩展命令只能由用户输入触发（`docs/extensions.md:315`，模型在 run 中无调用入口），而 init 需要被 `/nonllis-init` prompt 指引模型调用、也可能在会话中被模型自主触发（如用户说"把这个项目接上 nonllis"）。除可选的 `repos`（可选 `lines`）参数（见下）外无参数。

- **polyrepo 参数**：可选 `repos`（成员仓声明数组，可选 `lines` 配置）。init 把参数补缺后经 `repos-config.ts` 的 `validateReposConfig` 校验，写盘的是规范化后的 `.nonllis/repos.json`；不传 `repos` 则行为与单仓时代逐字节不变。补缺规则与两种启用方式的等价性见 `.nonllis/spec/polyrepo.md` §启用方式。

1. 在 `ctx.cwd` 创建 §2 骨架（已存在的文件不覆盖）。
2. 写 `.nonllis/.gitignore`（`RUNTIME/`）。
3. 在 `ctx.cwd/AGENTS.md` 插入或更新标记块：
   ```
   <!-- NONLLIS:START -->
   ## nonllis
   - Workflow: `.nonllis/workflow.md` if present, else package default; see /nonllis-status.
   - Specs: `.nonllis/spec/index.md` — read before coding.
   - Tasks: `.nonllis/tasks/<name>/` — create via nonllis_task before modifying files when no small-edit exception applies; formal close via nonllis_task close.
   - Journal: `.nonllis/workspace/non/journal-*.md`.
   <!-- NONLLIS:END -->
   ```
   文件不存在则创建；块存在则替换块内；块外内容不动。旧项目可显式运行新版 `nonllis init` 刷新受管块，块外内容、定制工作流与已存项目数据保留。polyrepo（传 `repos`）时在 `- Journal:` 前插一行 `- Repos: .nonllis/repos.json — <n> repo(s)…`；upsert 是「找到完整块就整块替换」，已有块也会被换成新形态。不传 `repos` 时块字节不变。块内容与盘上 manifest 同源：传 `repos` 用本次规范化 config，不传则读 `.nonllis/repos.json`（缺失或非法 → 单仓块）——幂等重跑不会把 polyrepo 行降级掉。
4. 返回创建的文件清单（polyrepo 时 `.nonllis/repos.json` 出现在 created/skipped，返回文本追加一行 `Repos: .nonllis/repos.json — <n> repo(s)<, lines under <dir>>`），提示 `/reload` 不需要（extension 在下一轮 `before_agent_start` 自动识别）。
5. 工具在 `session_start` 时**无条件注册**（即使 cwd 下尚无 `.nonllis/`），否则未 init 的项目里模型调不了它；`nonllis_task` 则仍只在 root 找到后才注册。执行时以 `ctx.cwd` 为项目根（不 `findRoot`——未 init 的项目也要能调）。工具描述写明“在项目根目录调用”。

### 3.7 `nonllis_worktree` 工具（`worktree.ts` + `worktree-config.ts`）

前置：项目在主 checkout 放 `.nonllis/worktree.json`；没有这个文件时工具仍注册（否则模型连「为什么没有」都看不到），
动作返回 `no .nonllis/worktree.json …`。`status` 在配置缺失/损坏时照样能跑——它本身就是用来看这种状态的。

| action | 前置 | 行为 | 拒绝条件（全部零写盘） |
|---|---|---|---|
| `up` | 主 checkout | 建 worktree（`create:"nonllis"` 自己 `git worktree add -b`；`create:"hook"` 跑 `hooks.up` 后核验 `git worktree list`）→ **rename** 任务目录进 worktree → 写 `task.json.branch` → 本会话指针改指 worktree 的任务根（checkout = 相对 repoRoot 的 worktree 路径，不再清空） | 在 worktree 内；路径已注册；分支已存在；分支名过不了 `git check-ref-format`；任务目录不在本 checkout；任务目录已在别的 worktree；base 上已提交同名任务目录；目标路径非空（`force` 只放行空目录；是普通文件直接拒绝） |
| `merge` | 主 checkout | `hooks.merge` 或 `git merge --no-ff --no-edit <branch>` → 核验任务目录回到主 checkout（缺则首行报 anomaly，**不写指针**）→ 目录在时把本会话指针指向该任务 | 在 worktree 内；无该 worktree；注册了但目录不在盘上；task 非 `in_progress`；worktree 有未提交改动（`allow_dirty` 放行）；任务目录只在 worktree 且未提交到分支；主 checkout 处于合并中间态（`MERGE_HEAD`） |
| `down` | 主 checkout | `hooks.down` 或 `git worktree remove --force` + `prune` → 核验目录消失 → 报告分支是否还在（**nonllis 不删分支**）；本会话指针正指向被拆 worktree 时清掉。主仓已归档时视 worktree 副本的 `in_progress` 为过期视图，照常放行 | 在 worktree 内；task `in_progress`（`force` 放行；已归档不算）；worktree 有未提交改动（`force`；任务目录**整体未跟踪**时才忽略，一旦目录里有跟踪文件，新增/修改/删除全算脏）；任务目录在 worktree 里未提交（`force`）；未注册残留（`force` 清目录） |
| `status` | 任意 checkout（只读） | `config:` / `worktrees:` / `checks:` / `anomalies:` 四段：配置摘要、每个 worktree 的分支/脏文件/持有任务；checks 含分支与 `task.json` 一致性、未提交任务目录、**hook 命令是否可执行**、同内容双副本（合流后未拆除）；anomalies 含路径缺失、未注册路径、内容不同的双副本、worktree 内的会话指针 | — |

**配置**（`worktree-config.ts`，校验错误文案即契约）：

```json
{
  "create": "nonllis | hook",
  "root": "../{repo}-wt/{slug}",
  "branch": "feat/{slug}",
  "hooks": {
    "up":    { "command": ["python3", "scripts/workflow/wt_up.py", "{slug}"], "timeout_seconds": 900 },
    "merge": { "command": ["python3", "scripts/workflow/wt_merge.py", "{slug}"] },
    "down":  { "command": ["python3", "scripts/workflow/wt_down.py", "{slug}"] }
  }
}
```

- 占位符：`{repo}` `{slug}` `{task}` `{base}` `{branch}`；`{slug}` = 显式参数 → 否则任务名去 `^\d{2}-\d{2}-`，不合法就要求显式传（不猜）。
- `root` 渲染后必须落在 repoRoot **之外**（否则会把工作树建进自己的工作树）；绝对路径直接拒绝。
- `create:"hook"` 必须有 `hooks.up`；未知 hook 名、未知占位符、空 `command`、`timeout_seconds` 越界都在校验期拒绝。
- hook 契约见 §5；`create:"hook"` 时 nonllis 只在 hook 成功后搬任务目录（顺序不能反：hook 失败必须零搬运）。

**为什么不合并进 `nonllis_task status`**：两者回答不同问题——`nonllis_task status` 答「任务与指针跨 checkout 是否一致」，
`nonllis_worktree status` 答「worktree 装配得对不对（配置、hook、分支、未提交任务目录）」；合并后输出过长且 prompt 面积翻倍。

## 4. Journal（`journal.ts`）

提供 tool `nonllis_journal`（模型在 finish 流程中自主调用）与命令 `/nonllis-journal`（用户手动入口），**两者复用同一实现** `runJournal(params, root, exec)`：

```ts
// tool 参数（TypeBox）
{ title: string; commits?: string; summary: string;
  decisions?: string[]; tests?: string[]; next?: string[]; task?: string }
// commits 为逗号分隔 oid；task 省略时取 active 指针，无 active 则用 title
// 命令行形式：/nonllis-journal -t <title> -c <oid,oid> -s <summary> [-d <decision>]... [-T <test>]... [-n <next>]... [--task <name>]
```

命令的价值是保证格式与轮转正确，同时给人一个不经过模型的入口。

### 条目模板

```markdown
## Session <N>: <title>
<!-- nonllis:session <N> -->

**Date**: <YYYY-MM-DD>
**Task**: <task name 或 title>
**Branch**: `<branch>`

### Summary

<summary>

### Decisions

- <decision>            ← 仅当有 -d 时出现

### Git Commits

| Hash | Message |
|------|---------|
| `<oid>` | <git show -s --format=%s oid 解析；失败则整条命令报错不写> |

### Testing

- [OK] <test>           ← 仅当有 -T

### Status

[OK] **Completed**

### Next Steps

- <next>                ← 仅当有 -n
```

无 commit 时 Git Commits 节写 `(No commits - planning session)`。

`Task` 行取值：显式 `task` 参数 > active 指针 > title；任务目录已归档时到 `tasks/archive/*/` 下查找。`Branch` 行：task.json 记录的 branch 优先（它是 start 时的分支，比执行时刻准确），否则当前分支，非 git 仓库省略该行。

### 轮转与 index.md

- 当前 journal 行数 ≥ 2000 → 新建 `journal-(N+1).md`，头部：
  ```
  # Journal - non (Part <N+1>)
  
  > Continuation from `journal-<N>.md` (archived at ~2000 lines)
  > Started: <YYYY-MM-DD>
  
  ---
  ```
- `index.md` 三个区块（与 Trellis 字节一致，便于你现有工具/习惯延续）：
  - `<!-- @@@auto:current-status -->` … `<!-- @@@/auto:current-status -->`：Active File / Total Sessions / Last Active
  - `@@@auto:active-documents`：`| File | Lines | Status |` 表，按文件号倒序
  - `@@@auto:session-history`：`| # | Date | Title | Commits | Branch |` 表，**新条目插在表头之后**（最新在上）
- Session 号 = max(index.md 历史表最大号, 所有 journal 文件里 `## Session N` 的最大值) + 1。取两者最大是为了 index 被人为回滚时不写出重复的 Session 号（review-v0.1 D6）。
- 不做 auto-commit（D5）：簿记文件由 `/nonllis-finish` 执行收尾提交时一并纳入（范围已随 PRD 批准）。

## 5. Git 查询（`git.ts`）

- `branch(dir)`：`git rev-parse --abbrev-ref HEAD`，非仓库返回 null。
- `dirtyCount(dir)`：`git status --porcelain` 行数。
- `commitSubject(dir, oid)`：`git show -s --format=%s <oid>`。
- 全部通过 `pi.exec`（无 shell），`timeout: 3000`；失败降级为 null，不阻塞注入。

### 5.5 worktree hook 执行

- argv 数组、不经 shell；每个元素渲染占位符；cwd 固定主 checkout；`timeout_seconds` 默认 600、上限 3600；透传 `signal`（`/stop` 能杀掉长跑 hook）。
- **不注入 `NONLLIS_*` 环境变量**：`pi.exec` 的 `ExecOptions` 只有 `cwd/timeout/signal/maxBuffer`；需要环境变量的项目自己用 `bash -c`。
- 输出 stdout/stderr 各截尾 4KB 回传（`… (truncated)` 前缀），非 0 退出 → `ok:false` + 退出码 + 输出尾部。
- hook 失败**不回滚**已创建的 worktree：`git worktree remove --force` 可能删掉 hook 写进去的 slot/env，保留现场 + `status` 报出 + `down` 指令更安全。

## 6. workflow.md（package 内置默认，全文）

```markdown
# nonllis workflow

## Core Principles

1. For formal tasks, get approval for `prd.md` before implementation. See the small-edit exception below.
2. Specs are read, not recalled — open `.nonllis/spec/index.md` and the files it points to before editing.
3. Keep formal task decisions in the task directory and reusable lessons in `spec/`.
4. Finish the active task before starting another. Old `finish`/`archive`/`nonllis_journal` stay for manual recovery.
5. Capture learnings — run `nonllis-update-spec` before the work commit so the deposits travel with the code.
6. Repo-level actions live in the main checkout. In a git worktree you implement and commit only. Check the injected `Checkout:` line to know where you are. The task root and the code root are separate: when `Code root:` is injected (a worktree task held by a main-checkout session, or a polyrepo task tree via `task.json.worktree_path`), use absolute paths under it for file tools and `git -C <Code root>` for git. The session cwd never changes.
7. With `.nonllis/worktree.json`, use `nonllis_worktree up|merge|down` from the main checkout. Single repo: leave a new task uncommitted until `up` moves it and updates the pointer. Use `Code root:` for specs and edits. With `members`, keep the task, pointer and specs at the project root. Edit member worktrees and merge each into its line checkout. Never copy a task directory by hand. Check `Worktree env:` for slot/ports/project/env, `Specs to read:` for matches and `nonllis_worktree status` for partial setup.

## Phase Index

Plan     → create task → write prd.md (+ design.md if needed) → user approves → start
Execute  → implement and validate → self-check (delegation off, trivial or below threshold) or independent read-only review (on or review, normal threshold hit or large) → implementer fixes and retests → repeat required review until clean → spec deposits (nonllis-update-spec)
Finish   → commit work → merge in main (`nonllis_worktree merge` with worktree.json, else `git merge --no-ff`) → /nonllis-finish runs `nonllis_task` `action: "close"` once → `nonllis_worktree down` when retiring the tree

If the user defers commit or archive, also defer the journal. Otherwise show the close-out scope before calling the tool in main.
### Gates

- **start gate**: `nonllis_task start` only after the user has read and approved `prd.md`.
- **close gate**: `nonllis_task` `action: "close"` after work commits, required review and merges. `review` needs `outcome: "passed"`, detailed `conclusion`, complete `commits` (all work OIDs) and `source` when independent; main verifies reviewer identity, tool does not. Missing, failed or stale review blocks close-out. Ambiguous paths, incomplete commits, `wip:`, non-main checkout and close-out path conflicts are refused. Retry on interruption.
- **Local commits**: PRD approval authorizes necessary local commits within scope. Get approval for scope changes. Stage only task paths and show the intended changes before committing.
  - Default to one work commit for implementation, task artifacts and related spec updates. Combine coupled changes, split independently reversible changes or add follow-up fixes as needed. Recheck changes and repeat required reviews. No count approval is needed.
  - **Every work commit body carries a line `Task: <task-dir-name>`.** `archive` reports matching work commits and flags incomplete queries. Verify the actual OIDs for `journal`.
  - Keep the close-out commit separate (archive move, journal and workspace index, message `chore(task): <name> 归档与 journal`).
  - **Checkpoints**: mark them `wip:` with the same `Task: <name>` line. Squash before merging or archiving. Remaining checkpoints block archive. Never amend or push.

### Task tiers

`task.json` 的 `tier` 决定仪式轻重。`start` 时写入，之后**只能升不能降**（降档等于尾段省掉该有的 review）：

| tier | 判据 | `design.md` | on 和 review 模式下的独立 reviewer | 切片 |
|---|---|---|---|---|
| `trivial` | 单层、≤2 文件、无契约变更、无注入/指针改动 | 不写 | 不派：主模型逐行复核 diff + 跑全量校验，结论进 journal | — |
| `normal` | 默认；推断不确定也落这里 | 按既有触发条件 | 命中阈值才派（见 `### Sub-agent dispatch`） | 建议 |
| `large` | 跨**可执行**层（≥2 个顶层目录且含 `extensions/`）/ 碰不变量 / 新增接口 / 预估 diff > 300 行 | 按既有触发条件 | 派（判据即阈值，恒命中） | 强制，每片 ≤45 分钟且自带验证命令 |

- **推断（`start`）**：prd 里的 `Tier: <档>` 声明 > `design.md` 存在（→ `large`）> `normal`。纯文档改动（只碰 `skills/` / `prompts/` / `docs/` / `.nonllis/spec/`）按意图落 `normal`，但**跨层仍命中 reviewer 阈值**因为文档接缝真会漏。**永不自动推断 `trivial`**，缺少证据（没写 design.md）不等于证据表明改动简单。
- **注入**：`Tier:` 行只在 `task.json` 带该字段时出现。旧任务不迁移，缺省按 normal。
- **「碰不变量」白名单**：`pointers.ts`、`context.ts` 注入段构造、`makeExecFn` 适配器、`worktree.ts` 路径解析。
- **所有档位采用同一提交规则**。工作提交按逻辑拆合，收尾独立，便于 `journal` 引用已落地的工作提交 OID。

### Task-creation rule
Answer questions and investigate without a task. Verify explicit handoffs first. For new edits outside the exception, call `nonllis_task create` before editing.
**Small-edit exception (no active task)**. Only clearly scoped, low-risk changes to ≤2 files in one repo and one layer can skip PRD, approval, archive and journal. Respect project rules and requests for tracking. Exclude contracts, public APIs, invariants and all large-tier triggers. Read specs first, verify actual scope, review every line and run full checks. Git commit needs separate authorization. If uncertain or expanding, stop, preserve and explain changes, then create a task and get approval. Existing tasks, including `trivial`, follow their original flow. Never split to bypass review.

### Sub-agent dispatch
- With Delegation: review, handle research, planning, implementation and verification directly. Only dispatch an independent read-only `reviewer` for required reviews. Keep the same thresholds as on. Skip the rest of each line after “On only:” in the built-in state blocks.
- With explicit Delegation: off, use workflow-solo.md instead of the dispatch rules and state blocks below. Work directly at every tier, review every change, run full checks, fix and retest, then record self-check results. Unavailable agents do not switch the mode.
- Main session alone manages tasks, worktrees, journal and git writes. No nested dispatch. No sub-agent may commit, push, merge or amend. Never adopt another window’s task from a mirror. With no project, delegation needs no initialization.
- On only: Count handoff and verification costs. When a capable configured role lowers expected total cost, proactively delegate even one self-contained task via acp_delegate. Handle simple questions and inexpensive edits directly. Verify evidence and take over only unresolved work. Read-only roles return findings without writing files. `researcher` traces facts with file:line, `planner` proposes steps and verification, `oracle` advises on trade-offs and `reviewer` checks evidence and reports defects. The main session saves useful findings under the task’s `research/`. Only `worker` may implement as a sub-agent after approval. Parallelize independent work with one writer per file.
- With an active task, start each dispatch with its `Active task:` path (including `lines/<line>/` when present) and provide absolute paths to the PRD, optional design and spec index. Always include actual code roots, applicable customer line, goal, allowed files (default read-only), acceptance checks and expected evidence. Refresh after task, customer line or worktree changes. Point to files once. Agents read the relevant sections themselves.
- `trivial` self-checks. `normal` requires independent review for ≥2 top-level directories (including docs), invariants, a new public interface/tool signature, diff > 300 lines or no added test coverage (see `skills/nonllis-check/SKILL.md`). `large` always requires independent review.
- Implementers run lint/typecheck/tests. Send one brief with boundary, changed files, commands, results and gaps to the independent `reviewer`. Verify the evidence and resolve only gaps. Reuse approval only for unchanged scope, diff, dependencies and evidence. After changes, implementers retest and resubmit for fresh independent review. Missing, failed or cancelled reviews stay pending and block commits. For self-check, the main session reviews every diff line and records the conclusion in the journal.

[workflow-state:no_task]
No active task.
Answer simple questions directly. No task creation needed. On only: For read-only work, delegate even one lookup to `researcher` when it saves total cost.
For an explicit handoff, verify the named task and PRD before start. 仅无任务、项目允许且明确低风险的小改可免建任务、审批、归档和日志。限单仓单层、至多两文件，不改契约和核心不变量，不触发大改。先读规范，逐行自检并全量验证，提交须另获授权。存疑或超界先停，保留并说明改动，建任务获批再继续。禁止拆单。 For other edits, call nonllis_task create first, load nonllis-brainstorm and write prd.md. Use only the requested output format. Omit extra commentary.
[/workflow-state:no_task]

[workflow-state:planning]
Planning only. Main session writes task artifacts. No product edits. Use nonllis-brainstorm for open questions and save reports in research/. On only: When it saves total cost, delegate even one investigation to read-only `researcher` via acp_delegate. Use `planner` for steps or `oracle` for trade-offs as needed.
`trivial`: PRD Goal, Requirements and Acceptance Criteria only. Otherwise add design.md for a new interface, data structure change or trade-off across ≥3 modules. For `large`, slice ## Plan into ≤45-minute units with verification commands.
Show the PRD and get approval before nonllis_task start. Approval covers necessary local commits within scope.
[/workflow-state:planning]

[workflow-state:in_progress]
Implementation allowed. Main session owns lifecycle and git writes. Load nonllis-before-dev first, then nonllis-check. Only raise tiers.
Implementers run lint/typecheck/tests. On only: When it saves total cost, delegate even one approved implementation or test to `worker` via acp_delegate.
Self-check: review every diff line and new file, run full checks, fix defects and journal the conclusion.
- `trivial`: no design or independent review.
- `normal` (default if Tier is missing): require independent read-only `reviewer` for ≥2 top-level directories, invariants, new public interfaces/tool signatures, diff > 300 lines or no added test coverage. Otherwise self-check as above.
- `large`: verify each ≤45-minute Plan slice. Always require independent read-only `reviewer`.
Send scope, files, check results and gaps once. Reviewers report only. Implementers fix, retest and resubmit for fresh review. Missing, failed or cancelled reviews stay pending and block commits.
Squash `wip:` before merge. Never amend or push. After checks pass, run nonllis-update-spec. Include task files in one work commit by default, split by logical change or add fixes as needed. Use `Task: <name>` in each body. Get approval for scope changes. Use absolute code roots. If asked to defer, stop before commit, archive and journal. Otherwise merge worktrees in main (nonllis_worktree merge or git merge --no-ff). Check clean task paths and full work OIDs (%H). Run `nonllis_task` `action: "close"` once in main with name, summary, tests and review (see /nonllis-finish). Separate archive and journal for manual recovery only.
[/workflow-state:in_progress]
```

**行数预算按注入面算，不按全文算**：三个 `[workflow-state:*]` 块正文合计 ≤15 行——它们每轮真进上下文，需要控制长度；块以外的段落按需读取，全文预算 ≤80 行。曾按「全文 ≤70 行」表述，导致给常驻注入面加规则时被误判为越界。项目覆盖时只需保留三个块；`workflow.local.md` 内容追加在面包屑之后，适合放"本项目提交前必须跑 `pnpm lint:py`"之类规则。

## 7. Skills

off 与 review 由主会话调研、规划、实现与验证。下文的可选派发仅适用于 on。review 与 on 都执行分档独立评审，评审失败或缺失会阻止提交和收尾。

所有 description 以 "Only in projects with a `.nonllis/` directory." 开头（PRD 验收 9）。

### nonllis-brainstorm
批量询问独立决策；能从代码/配置/文档查到的不要问用户；每次回答后立即更新 `prd.md`；满足 design.md 触发条件时写 design.md；主会话取得 PRD 批准后调用 `nonllis_task start`。预计能降低总成本时，单项调研也主动派给只读 `researcher`。按需派 `planner`、`oracle`，主会话按需写入 `research/`。禁止在 planning 阶段改产品代码。

### nonllis-before-dev
读 `prd.md` → `design.md`（若有）→ 按将要改动的文件路由 `.nonllis/spec/*`（各 spec front matter 的 `applies-to`；`index.md` 是路由表，**不全量读**）。非平凡任务（跨多文件/跨层/改公共接口）先写下变更边界：行为差距、改动文件及理由、明确不做什么。预计能降低总成本时，主会话主动派 `worker` 完成已获批的实现或验证，单项也适用。指定独占的可写文件，要求返回验证命令和结果。

### nonllis-check
对 diff 做五类检查：正确性、测试、spec 同步（代码契约变了要写回 spec）、scope 纪律（只动任务范围内文件）、跨层影响。实现者跑 lint / typecheck / test。用户关闭派发时所有档位逐行自检并完整验证。review 与 on 模式下 `trivial` 与未命中阈值的 `normal` 由主会话逐行自检。命中任一阈值的 `normal` 和全部 `large` 交独立只读 `reviewer` 核验文件、边界与证据并报告缺陷。实现者修复、复验后交回复审。独立评审缺失、失败或取消时保持待独立评审，阻止提交和收尾。


### nonllis-update-spec
触发时机：发现新的模式/约定、修了本可由规范预防的 bug、同一 bug反复修（吸收 break-loop：根因类别 / 上次为何没修好 / 预防机制 / 是否系统性扩展 / 落盘到哪个 spec 文件）、做了技术决策。写入 `.nonllis/spec/` 对应文件并在 `index.md` 登记；即使结论是"无需更新"也要走一遍判断。

## 8. Prompts

| 文件 | 作用 | 正文要点 |
|---|---|---|
| `nonllis-init.md` | 初始化 | 调用 `nonllis_init` 工具（模型可自主调用）；列出生成文件；提示下一步用 `/nonllis-status` 确认；说明旧项目显式运行新版 init 刷新受管块且保留块外内容与数据 |
| `nonllis-start.md` | 手动恢复上下文 | 核实本会话指针和实际任务目录 → task.json → prd/design → spec/index.md；汇报 Status / Task / Artifacts / Next；按当前模式的工作流状态块行动，review 只派发独立评审 |
| `nonllis-status.md` | 查看状态 | 调 `nonllis_task current` + `list`；读 journal 最新一条；数 `.nonllis/spec/` 下除 `index.md` 外的文件数（只报数量）；汇报 |
| `nonllis-finish.md` | 收尾 | 主路径：工作提交与按需合并后，在主检出一次调用 `nonllis_task` `action: "close"`，传 `name`、`summary`、`tests` 和 `review`（`outcome: "passed"` 必填、`commits` 为全部工作提交完整 OID、`conclusion` 详细、独立评审必填可追溯 `source`；主会话核对真实评审身份，工具不独立认证）。review 与 on 使用相同的评审门槛。工具归档、写一次日志和索引并单独提交收尾文件。分步 `archive` / `nonllis_journal` / 收尾提交仅用于异常手动恢复，不重复已完成步骤，不得绕过评审 |

`nonllis-finish.md` 只执行收尾提交。PRD 批准后，范围内的工作默认一次提交，允许按逻辑拆合和追加修复。相关 spec 随工作提交，仅事后补写的内容随收尾提交。

## 9. 错误处理矩阵

| 场景 | 行为 |
|---|---|
| cwd 下无 `.nonllis/` | 不注入任务状态，开启派发时可单独使用，模型管理始终保留，不自动初始化 |
| `.nonllis/` 存在但 `tasks/`、`workspace/` 缺失 | 注入 warning 段，建议 `/nonllis-init` |
| task.json 损坏 | 该任务在 `list` 中标 `broken`；active 指向它时注入 warning |
| active-task 指向不存在目录 | 视为 `no_task`，并在 section 中加一行 `Stale pointer cleared: <name>`，同时删除指针 |
| workflow.md 缺当前 status 块 | `Next:` 行提示缺块；不中断 |
| prd.md 未通过 start 校验 | 工具返回 isError + 缺哪一节 |
| journal 命令的 oid 无法解析 | 整条命令报错，不写文件 |
| 非 git 仓库 | branch/dirty 显示 `n/a`，start 时 branch=null，journal 省略 Branch 行 |
| worktree 内调用 `archive` / `journal` | `ok:false` + 主 checkout 绝对路径与下一步；零写盘（worktree 只做实现与提交） |
| `archive` 时任务目录只在某个 linked worktree | `ok:false`，提示 `git merge --no-ff <branch>` 后再归档；不自动搬副本 |
| 同一任务目录在多个 checkout 且 task.json 不一致 | `status` 报 `duplicate task dir: …; task.json differs: <fields>` |
| 任务目录未被任何 commit 跟踪 | `status` 报 `untracked task dir:`；`in_progress` 时另报 `task dir not in any branch history:` |
| 指针目标目录不存在 | `readActiveTask` 判 stale 并清本会话指针 + 注入 `Stale pointer cleared`；镜像指向别的 checkout 的活任务时只注入 `Stale pointer ignored: …`、不动共享镜像；`status` 报 `pointer target missing` |
| 主工作树不可解析（非 git / prune / bare） | 降级单根（`repoRoot = checkoutRoot`），注入不出现 worktree 标记，守卫不触发 |
| `.nonllis/worktree.json` 缺失 | `nonllis_worktree` 的动作返回 `no .nonllis/worktree.json …` + schema 位置；`status` 仍可跑并只报告配置缺失 |
| `worktree.json` 非法（JSON/字段/占位符/路径逃逸） | `ok:false` + 点名出错的字段；不跑 hook、不写盘 |
| worktree 动作在 worktree 内调用 | `ok:false` + 「must run in the main checkout: <repoRoot>」（先于配置检查，避免误导为配置问题） |
| `up` 的 hook 失败 | `ok:false` + 退出码与输出尾部；任务目录**未**搬迁，已创建的 worktree 保留由 `status`/`down` 处理 |
| `up` 目标路径非空 | `ok:false`；`force` 只放行空目录残留（不覆盖任何文件） |
| `up` 时任务目录已提交在基线分支 | `ok:false`（新 worktree 会自带第二份）；提示 up 前保持未提交、首次提交放任务分支 |
| `merge` 时任务目录只在 worktree 且未提交 | `ok:false`；untracked 不参与 merge，合流后目录回不到主 checkout |
| `merge` 时主 checkout 处于合并中间态 | `ok:false` + 「先收尾或 git merge --abort」；走项目 hook 时由 hook 负责 |
| `up` 分支已存在 | `ok:false`，要求换 slug 或先删分支；不自动复用分支 |
| `down` 时任务目录在 worktree 未提交 | `ok:false`（down 会删掉它）；提交/合流或 `force` 才继续 |
| `down` 后分支是否还在 | nonllis 不删分支，只报告现状（删分支是项目脚本的保险丝） |
| `repos.json` 缺失 | 单仓模式，无任何提示 |
| `repos.json` 非法 | 单仓模式 + state 段 `[nonllis-warning] repos.json is invalid: …` |
| `NONLLIS_LINE` 指向不存在的线目录 | 视为无线 + state 段首行 `Line ignored: …`（不回退 cwd） |
| 成员仓目录缺失 | 视图 `fallback:true`；注入行尾 `(main checkout fallback)`；doctor 报 anomaly |
| 成员仓非 git | `Repo:` 行 `n/a`；不报异常 |
| 同名任务在两个候选根 | `start`/`archive`/`finish` 拒绝并列两条路径；`list` 报 anomaly |
| cwd 不在纪律根之下（如在 `~/` 启动却指向别处） | `resolveLine` 走不到 cwd 分支（相对路径以 `..` 开头）→ 无线 |
| journal 的 oid 在纪律根与所有成员仓都解析不了 | `Cannot resolve commit <oid>: git show failed or commit not found in <tried>. Nothing was written.`（`<tried>` = `.` + 各成员仓主检出 rel） |

## 10. 测试策略

- **单元（vitest）**：`workflow.parseWorkflowBlocks`、`tasks.*`（临时目录）、`journal.*`（轮转、index 区块替换、session 号推断）、`context.buildStateSection`（给定目录树 → 期望文本，快照）。
- **探针回归**：把 `design-notes.md` 的 RPC/TUI 驱动脚本移入 `test/probe/`，改成加载真实 nonllis 扩展，断言：首轮含 `nonllis_startup`、状态变化后模型自述变化、`/new` 后首轮重现、compact 后仍在。
- **验收对照**：PRD §6 的 9 条各对应一个 probe 用例或手动检查项。

## 11. 实施顺序

1. `workflow.md` + `workflow.ts` + 单测
2. `tasks.ts` + `git.ts` + 单测
3. `context.ts` + `index.ts`（session_start / before_agent_start）+ probe 验证注入
4. `init.ts` + `templates/` + `/nonllis-init`
5. `journal.ts` + `/nonllis-journal` + 单测
6. 四个 skill + 四个 prompt 正文
7. 在一个真实项目（建议 nonllis 自身）走一遍完整闭环
