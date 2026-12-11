# polyrepo 支持 P0：纪律根 + 多成员仓 + 客户线（只读视图）

## Goal

让 nonllis 能在「纪律根 + 多个独立 git 成员仓 + 跨仓客户线」的项目结构上工作（样本：`~/Projects/biohub-platform`），
同时保证既有单仓项目（含 git worktree 项目）的盘上数据、注入文本、测试断言**逐字节不变**。

## Background（已核实的事实）

- 样本结构：`biohub-platform/` 根仓（`main`，纳管 `.trellis/`、`scripts/`、`AGENTS.md`）；`backend/`、`frontend/` 各自是**独立 git 仓**（非 submodule，无 `.gitmodules`），被根仓 `.gitignore` 忽略；每条客户线在 `lines/<line>/{backend,frontend}` 有一份常驻检出——它们是 **backend 仓 / frontend 仓的 linked worktree，不是根仓的**。
- 「客户线」= 跨三仓的分支组合（根仓 `main` + backend `DMS/<LINE>/main` + frontend `dev/stand-alone-<x>`）。6 条线在根仓眼里是同一个仓，**线身份只体现在 cwd 路径**。
- nonllis 现状是「单仓双根」：`Workspace = {checkoutRoot, repoRoot, isWorktree, sessionKey}`（`extensions/nonllis/workspace.ts:114-122`），`ctx.cwd` 只用于 `findRoot`，**之后被丢弃**（`extensions/nonllis/index.ts:307-318`）→ 在 `lines/hy/backend` 开会话时线身份丢失。
- 首轮注入的 `Branch:` / `dirty:` 只查一个目录（`index.ts:349`）→ 看不到业务仓的分支与脏文件。
- 会话指针的 `checkout` 字段只能表达「相对 repoRoot 的一个路径」，绝对路径被归一为 `.`（`pointers.ts:89-98`）。
- journal 在主 checkout 独占写入（worktree 里拒绝）→ 这条在 polyrepo 下恰好成立（根仓是唯一的纪律根），**不改**。
- 完整调研与分步计划：`research/plan-draft.md`（planner 产物，带 file:line）。
- 基线：`main` 分支，176 个测试全绿，`tsc --noEmit` 零错误（2026-12-11 实测）。

## Requirements

### R1 manifest：`.nonllis/repos.json` 是 polyrepo 模式的唯一开关

- 文件**缺失 = 单仓模式**，走现有全部逻辑，这是本任务的**总回滚点**；文件存在才启用多仓视图、线推断、spec 线覆盖、任务按线分。
- schema（字段名即契约）：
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
      "repos": [
        { "id": "backend", "path": "backend" },
        { "id": "frontend", "path": "frontend" }
      ]
    }
  }
  ```
  - `root` 可选，各仓 `path` 的基准（相对纪律根），默认 `"."`。样本里成员仓就在纪律根之下，所以是 `"."`；`".."` 会把成员仓解析到纪律根之外，被下一条规则拒绝。（勘误 2026-12-11：初版示例误写成 `".."`，来源是 Trellis `worktree.yaml` 的 `worktree_dir: ../…`——那是 worktree 营地而不是成员仓基准，不适用。）
  - `repos` 非空数组；`id` 匹配 `^[a-z0-9-]+$` 且唯一；`label` 可选。
  - `path` 必须是相对纪律根的路径，规范化后**落在纪律根之内**（与 `worktree.json` 的 `root` 必须在外正好相反）。
  - `lines` 可选（没有 = 多仓但无线）；`lines.dir` 非空相对路径；`lines.env` 可选环境变量名；`lines.repos[].id` 必须引用已声明的仓。
- 校验失败 → `{ok:false, error}`，错误文案即契约，先写进 `.nonllis/spec/polyrepo.md` 再实现。

### R2 Workspace 携带 cwd、线与成员仓视图

- `Workspace` 追加**可选**字段：`cwd`、`line`、`repos: RepoView[]`（`{id, label, root, rel, fallback}`）。全部可选 → 既有构造点与所有测试里的 `wsFor()` 字面量无需改动。
- 线判据（优先级从高到低，**无默认线兜底**）：`NONLLIS_LINE`（值须过线名白名单且对应目录存在）> cwd 在 `<纪律根>/<lines.dir>/<line>/` 之下 > 无线。环境变量指向不存在的线 → 视为未定线并**可见告警**，不阻断。
- 成员仓根：有线时 = `<纪律根>/<lines.dir>/<line>/<lines.repos[i].path>`；目录不存在时**回退主检出**并在视图标 `fallback:true`；无线时 = `<纪律根>/<repos[i].path>`。
- 新增 `resolvePolyWorkspace(exec, disciplineRoot, cwd, sessionKey, env)`：先跑既有 `resolveWorkspace`（根仓仍是 RUNTIME / journal 的家），再叠加 manifest；manifest 缺失 → 原样返回既有结果。

### R3 注入：多仓 Branch/dirty、`Line:` 行、spec 线覆盖

- 首轮 startup 段对每个成员仓各输出一行：`Repo <id>: <branch> | dirty: <n> paths`（detached 显示 `detached`；回退主检出时追加 ` (main checkout fallback)`；非 git → `n/a`）。单仓形态的 `Branch:` 行**保持不变**。
- 新增 `Line:` 行（置于 `Checkout:` 之后）：`Line: hy (from cwd)` / `Line: hy (from NONLLIS_LINE)` / `Line: (none — start the session under lines/<line>/ or set NONLLIS_LINE)`。
- `Spec index:` 行在有 `spec/lines/<line>` 时追加一行 `Spec layers: .nonllis/spec/shared/** → .nonllis/spec/lines/<line>/**`（只列存在的层）。只做**指针层**，不做文件级合并。
- 注入稳定性：状态不变则字节不变（同一 fixture 两次构造结果一致）。

### R4 任务目录按线分

- 任务根候选序：有线 `[tasks/lines/<line>, tasks]`，无线 `[tasks]`。`create` 只写第一个候选；所有查找（`locateTaskDir`、`readCheckoutTasks`、journal 的 `resolveTaskDir`）按序探。
- 同名任务同时出现在两处 → `start`/`archive` 拒绝并列出两条路径；`list` 报 anomaly。不静默取其一。
- `archive/YYYY-MM/` 全局唯一，**不按线分**。
- `create` 在有线时给 `task.json` 追加 `line` 字段（仅 polyrepo 且有线时写；单仓项目的 task.json 字节不变）。
- `start` 记录分支：polyrepo 下取**第一个成员仓**的分支写入顶层 `branch`（与 `twt.sh` 的 `branch` = backend 分支同口径），返回文本追加每个仓的分支行。

### R5 指针记录线与 cwd

- `SessionPointer` 追加可选 `line`、`cwd`（cwd 相对纪律根；绝对路径归一为 null）。旧 4 字段文件读出两字段为 null。
- `readActiveTask` 的候选目录按「指针的 line → 当前 ws.line → 平铺」。
- `Others:` 行有线时追加线标签：`12-10-x (in_progress, hy)`。

### R6 doctor（`nonllis_task status`）多仓化

- `checkouts:` 段之后追加 `repos:` 段，逐成员仓一行，行形如 `backend  DMS/HY/main  6 worktrees  *lines/hy/backend`（id、主检出分支、linked worktree 数；`*` 标当前 cwd 所在的检出）。成员仓目录缺失 → `(missing)` + anomaly；线检出缺失 → `(fallback)` + anomaly；主检出 detached 不算异常。`checkouts:` / `tasks:` / `pointers:` / `anomalies:` 保持根仓视角，不混入成员仓 worktree。（勘误 2026-12-11：初稿写的「`checkouts:` 段逐成员仓列出 + `20 dirty`」在 design/spec 阶段改为独立的 `repos:` 段——成员仓检出没有 `.nonllis/`，不是 nonllis 的 checkout，混进 `checkouts:` 语义不清；实现按 spec。）
- 成员仓主检出 detached **不算异常**（样本常态）；只报事实不报异常。

### R7 既有行为零退化

- 既有 8 个测试文件的既有断言**一行不改**仍全绿；新增回归锚点：无 manifest 的临时目录下 `resolvePolyWorkspace` / `taskRootsFor` / `buildStartupSection` / `writeTaskJson` 的输出与改造前字节一致。

## Acceptance Criteria

- [ ] `npm test` 全绿，既有 176 个断言不改一字；新增用例覆盖 manifest 校验矩阵、线判据三来源、任务根候选序、同名冲突、指针新字段、多仓注入快照与稳定性。
- [ ] `npm run typecheck` 零错误。
- [ ] 在 polyrepo fixture（临时目录：根仓 + 两个子仓 + 至少一条线检出）里以 `lines/hy/backend` 为 cwd 构造 Workspace，`buildStartupSection` 的文本含 `Line: hy (from cwd)`、`Repo backend: …`、`Repo frontend: …`、`Spec layers:`。
- [ ] 同一 fixture 删除 `.nonllis/repos.json` 后，全部工具行为回到单仓模式（feature flag 验证）。
- [ ] 无 manifest 的临时目录下，四个回归锚点的输出与改造前字节一致。
- [ ] `.nonllis/spec/polyrepo.md` 存在并被 `spec/index.md` 登记；`docs/design.md` §2/§3.3/§9、`README.md`、`prompts/nonllis-start.md`、`skills/nonllis-before-dev/SKILL.md` 与实现一致。
- [ ] **全程未对真实 `biohub-platform` 执行任何写操作**（不 init、不建/删 worktree、不提交）。

## Plan

本任务 = P0（只读视图）。后续任务：P1 polyrepo worktree 编排（hook 驱动 + `task.json.repos` 绑定）、P2 init 感知 polyrepo + 落地清单。

1. Step 0.1 spec 先行：`.nonllis/spec/polyrepo.md`（schema、线判据、任务根候选序、注入行形态、单仓↔polyrepo 差异表）+ `index.md` 登记。
2. Step 0.2 `repos-config.ts`：manifest 解析与校验（纯函数）+ `test/unit/repos-config.test.ts`。
3. Step 0.4 `test/fixtures/polyrepo.ts`：最小 polyrepo 夹具（可与 0.2、0.3 并行）。
4. Step 0.3 `workspace.ts`：`Workspace` 新字段 + `resolveLine` + `repoViewsFor` + `resolvePolyWorkspace`；`index.ts` session_start 传入 cwd 与 env。
5. Step 0.5 `context.ts` + `index.ts`：多仓 Branch/dirty、`Line:` 行、`Spec layers:` 行、`Others:` 线标签；`taskCheckoutRel` 改为按成员仓根判断。
6. Step 0.6 `tasks.ts` + `journal.ts`：`taskRootsFor` / `taskDirsFor`、create/list/start/locate 多根感知、同名冲突、`line` 字段。
7. Step 0.7 `pointers.ts` + `tasks.ts`：指针新字段、`readActiveTask` 候选序。
8. Step 0.8 `tasks.ts` + `git.ts`：doctor 多仓化。
9. Step 0.9 文档同步（README / design §2 §3.3 §9 / prompts / skills）。
10. 更新 spec（nonllis-update-spec）→ commit 门禁 → finish。

每步一次 worker 派发，派发后 reviewer 验收；步骤 2–4 可在同一条消息里并行派发。

## Decisions

用户于 2026-12-11 认可 planner 计划（`research/plan-draft.md`）的推荐路线，以下按推荐值落定：

- **D1 声明方式**：独立文件 `.nonllis/repos.json`，缺失即单仓模式。否决「扩展 `worktree.json`」（结构声明与编排策略耦合）与「自动探测」（会扫到 `lines/**` 下的 12 个 `.git` 文件，歧义大）。单仓**不分叉**成两套逻辑，统一为「成员仓列表」的退化情形。
- **D2 线身份**：`NONLLIS_LINE` > cwd 推断 > 无线，无默认线。线元数据**只读 nonllis 自己的 manifest**，不复用 `scripts/lines.conf`（它携带端口/租户域名等编排知识，且是 YAML 子集，解析它违反「无 Python」「不猜」）。线的分支由注入时的实测给出。
- **D3 任务目录**：有线 `tasks/lines/<line>/<MM-DD-slug>/`，无线 `tasks/<MM-DD-slug>/`，与 Trellis 现状逐字一致；archive 不分线。
- **D4 任务目录不随分支流转**：polyrepo 模式下任务目录恒在纪律根。本任务（P0）不涉及编排；P1 用 `task.json.repos` 记录各仓分支/营地。单仓 worktree 的 rename 语义一字不改。
- **D5 spec 线覆盖**：`spec/lines/<line>/**` > `spec/shared/**` > `spec/*.md`，nonllis 只做指针层，不复制文件。
- **D6 指针 schema**：保留 4 字段不动，新增可选 `line`、`cwd`，双向兼容。
- **D8 Trellis 数据**：不迁移，不做自动脚本；旧任务想保留由用户人工整目录拷进 `.nonllis/tasks/lines/<line>/`（读者缺字段补默认，已具备）。

范围外：biohub-platform 仓库的任何文件；单仓 worktree 语义（`worktree.ts` 的 rename / 脏口径 / 守卫）；`.trellis` 数据自动迁移；`task.json` 既有 8 字段的顺序与含义；P1/P2 的内容。

## Open Questions（不阻塞 P0，留给 design.md / P1）

- **Q3（R3 风险）**：polyrepo 下 journal 的 commit oid 校验只在纪律根跑 `git show`，业务提交在子仓 → 会解析失败。P0 的 design.md 需定口径（逐成员仓尝试，任一命中即可，`Git Commits` 表标仓 id）；实现可随 P0 的 Step 0.6 一起做，或明确记为 P1 首项。**倾向随 P0 做**——否则 polyrepo 下 journal 工具直接不可用。
- **R1（pi 行为）**：`ctx.cwd` 是否随会话内 `cd` 变化未验证。若不变，线以会话启动时的 cwd 为准，文档写明「换线请开新会话或设 `NONLLIS_LINE`」。
- **Q1**：文件名 `repos.json` 与字段名（`repos` / `lines.dir` / `lines.env`）——按计划推荐值执行，用户如要改名在 start 前提出。
