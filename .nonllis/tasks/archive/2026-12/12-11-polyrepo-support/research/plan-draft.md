我已完成只读核实，下面是完整计划。

---

# nonllis「polyrepo 平台兼容」分步实施计划

> 只读规划产物。所有事实均来自两个仓库的实际文件，带 `file:line`；标「推测」的未经运行验证。
> 规划期间**未修改任何文件、未执行任何写操作**。

## 1. 结论摘要

1. **可行，且不需要分叉成两套逻辑**。nonllis 现有模型是「纪律根（`checkoutRoot`）+ 仓库主工作树（`repoRoot`）」；polyrepo 只需把「一个 repoRoot」推广为「纪律根 + N 个成员仓」，单仓即「成员仓列表长度为 1 且等于纪律根」的退化情形。
2. **biohub-platform 的真实结构比任务描述更简单一层**：6 条客户线在根仓眼里就是**同一个 git 仓库**（根仓 `main`，`git worktree list --porcelain` 只含根仓自己和一个 `.claude/worktrees/agent-*`）。客户线身份**只体现在 cwd 路径**（`lines/<line>/…`），业务仓的分支差异落在 backend / frontend 两个独立仓里。因此「线」是一个由路径推断的标签，不需要新造 git 概念。
3. **必须放弃的能力只有一条**：「任务目录随分支流转」（`nonllis_worktree up` 把任务目录 rename 进 worktree，`worktree.ts:539`）。在 polyrepo 下它天然不成立——纪律根不是业务仓，任务目录无处可搬；biohub-platform 的现行口径也是「`.trellis/` 永不进业务仓、任务工件留在根仓」（`AGENTS.md` 规则 2、`scripts/twt.sh:3-13` 头注释）。
4. **推荐路线**：新增一个声明文件 `.nonllis/repos.json` 作为**唯一 feature flag**——文件缺失即走现有全部逻辑（天然回滚点）；文件存在则启用多仓视图、线推断、spec 线覆盖层、任务目录按线分、hook 驱动的任务树编排。不引入 Python，不改 `task.json` 既有 8 字段（新字段只增不改）。
5. **规模估计**：3 个阶段、约 17 个可独立派发的步骤；新增代码约 900–1300 行 TypeScript，新增测试约 60–80 例；**对既有代码的修改面小**（`workspace.ts` / `context.ts` / `tasks.ts` 各改 3–6 处，`worktree.ts` 不改只增新文件），既有单测与 worktree 测试应保持全绿。

## 2. 已核实的事实

### 2.1 nonllis 现状（改造对象）

| # | 事实 | 证据 |
|---|---|---|
| N1 | 根定位 = 离 cwd 最近的 `.nonllis/` 目录，向上找 | `extensions/nonllis/index.ts:49-66`（`findRoot`） |
| N2 | 工作区 = `{checkoutRoot, repoRoot, isWorktree, sessionKey}`；`repoRoot` 取 `git worktree list --porcelain` **首条**；失败降级 `repoRoot = checkoutRoot` | `workspace.ts:114-122`（接口）、`152-198`（`resolveWorkspace`）、`134-137`（`fallbackWorkspace`） |
| N3 | checkoutRoot 既不是主工作树也不在 porcelain 列表里 → 降级单根（monorepo 子目录场景） | `workspace.ts:180-190`；测试 `test/unit/workspace.test.ts:225-237` |
| N4 | 首轮注入的 `Branch:` / `dirty:` **只查一个目录** `root`（= checkoutRoot） | `index.ts:349`（`branch(exec, root)` / `dirtyCount(exec, root)`） |
| N5 | startup 段 5 行固定形态；`Checkout:` 行只有 `main` 与 `… (worktree of X)` 两态 | `context.ts:240-260`（`buildStartupSection`） |
| N6 | state 段 `Task:` 行用「任务目录是否在 `checkoutRoot` 之下」判断归属，否则用「向上三级」反推 checkout | `context.ts:111-114, 128-139` |
| N7 | `Others:` 行用 `join(repoRoot, pointer.checkout)` 找别的会话的任务目录 | `context.ts:169-190`（`buildOthersLine`） |
| N8 | 会话指针 4 字段，`checkout` 只能表达「相对 repoRoot 的一个路径」；绝对路径被归一为 `.` | `pointers.ts:26-33`（`SessionPointer`）、`89-98`（`safeCheckout`，`isAbsolute(value) → "."`） |
| N9 | `task.json` 固定 8 字段，字段顺序即写盘顺序；`readTaskJson` 缺字段补默认 | `tasks.ts:50-60`（`TaskJson`）、`83-100`（`writeTaskJson` 显式重建对象）、`102-140`（`readTaskJson`） |
| N10 | 任务目录固定 `tasks/<MM-DD-slug>/`；`create` 在 `ws.checkoutRoot` 下建目录；`list` 只扫 `ws.checkoutRoot` 的 `tasks/` 一级（跳过 `archive`） | `tasks.ts:208`（`taskDir`）、`290-313`（`buildDirName`）、`390-444`（`actionCreate`）、`704-735`（`readCheckoutTasks`）、`758`（`actionList`） |
| N11 | `archive` 把目录 rename 进 `tasks/archive/YYYY-MM/`；有 `ws.isWorktree` 守卫 | `tasks.ts:576-660`，`622`（archiveDir） |
| N12 | `start` 用 `branch(exec, ws.checkoutRoot)` 记录**单个**分支到 `task.json.branch` | `tasks.ts:541`（`actionStart` 内 `branchName = await branch(exec, ws.checkoutRoot)`） |
| N13 | `nonllis_task status` doctor 的 `checkouts:` 段只列根仓的 worktree | `tasks.ts:841-847`（`listWorktrees(exec, ws)`）、`869-900` |
| N14 | `nonllis_worktree up` 在 `ws.repoRoot` 上 `git worktree add -b`，随后 `renameSync(sourceDir, targetDir)` 把任务目录搬进 worktree；`merge` 核验目录回到主 checkout | `worktree.ts:523`（worktree add）、`539`（rename）、`581-717`（`actionMerge`） |
| N15 | `worktree.json`：`create` / `root` / `branch` / `hooks{up,merge,down}`；`root` 渲染后**必须落在 repoRoot 之外**；占位符 `{repo}{slug}{task}{base}{branch}`；`create:"hook"` 必须有 `hooks.up` | `worktree-config.ts:17-56`（类型）、`147-224`（`validateWorktreeConfig`）、`30`（`PLACEHOLDERS`） |
| N16 | hook 执行：argv 不经 shell、cwd 固定主 checkout、透传 `signal`、**无 env 注入** | `worktree.ts:253-275`（`runHook`）；pi `ExecOptions` 只有 `signal/timeout/cwd/maxBuffer`（`pi-coding-agent/dist/core/exec.d.ts:7-21`） |
| N17 | 设计原则：一个 extension 一个数据目录；workflow.md 唯一事实源；可见降级；失败返回 `{ok:false,error}` 不抛；section 裸文本；每轮重算；无 Python | `docs/design.md` §0 第 1–6 条 |
| N18 | 「文案即契约，测试按子串断言，改文案先改 spec」 | `.nonllis/spec/worktree.md:1-3` 及 `worktree-config.ts:145-146` 注释 |
| N19 | `nonllis_init` 骨架清单（spec/tasks/workspace/RUNTIME + `.nonllis/.gitignore` + AGENTS.md 托管块），幂等不覆盖 | `init.ts:40-51`（常量）、`65-131`（`runInit`） |
| N20 | 测试风格：临时目录 + 注入假 `ExecFn` + 真 git 端到端用 `GIT_AVAILABLE` 守卫 + `treeHash` 断言零写盘 | `test/unit/workspace.test.ts:34-46, 243-332`；`test/unit/worktree.test.ts:43-64, 139-166` |
| N21 | **`npm test` / `npm run typecheck` 当前跑不了**：仓库里没有 `node_modules/`（`vitest: not found`、`tsc: not found`）。我无权 `npm install`，所以本计划的「基线全绿」是**待确认项**，不是已验证事实 | 实测输出；`package.json:19-22`（scripts） |

### 2.2 biohub-platform 现状（目标样本，只读）

| # | 事实 | 证据 |
|---|---|---|
| B1 | 根目录是 git 仓（`main`），无 `.gitmodules`；`.gitignore` 忽略 `/backend/` `/frontend/` `/lines/` | `git rev-parse --abbrev-ref HEAD` → `main`；`ls .gitmodules` → 不存在；`.gitignore:1-6` |
| B2 | 根仓 porcelain 只含根仓自己（main）+ `.claude/worktrees/agent-a0ceb…`（分支 `worktree-agent-…`）。**六个 `lines/<line>/` 检出不在根仓的 worktree 列表里** | `git worktree list --porcelain` 实测 |
| B3 | `backend/`、`frontend/` 各自是独立仓（`.git` 是目录）；主检出 **detached HEAD**；各有 6 个 linked worktree 在 `lines/<line>/{backend,frontend}`，分支分别为 `DMS/<LINE>/main` 与 `dev/stand-alone-<x>` | `git -C backend rev-parse --git-dir` → `.git`；两条 `worktree list --porcelain` 实测 |
| B4 | `lines/hy/backend/.git` 是**文件**（`gitdir: …/backend/.git/worktrees/backend`）→ 它是 backend 仓的 linked worktree，不是根仓的 | `cat lines/hy/backend/.git` |
| B5 | 线检出处没有 `.nonllis/`、没有 `.trellis/`；`lines/hy/frontend/AGENTS.md` 存在（属于 frontend 仓自身） | `ls -d …/.nonllis …/.trellis` 均不存在 |
| B6 | 线元数据唯一事实源 `scripts/lines.conf`（YAML 子集）：每线 `workdir: lines/<line>`、`backend_branch`、`frontend_branch` | `scripts/lines.conf:1-24, 68-150` |
| B7 | 线身份判据：`BIOHUB_LINE` 环境变量 > cwd 在 `lines/<line>/` 下 > 无线；**无默认线兜底** | `.trellis/spec/shared/guides/line-scope.md` §2；`AGENTS.md` 规则 1 |
| B8 | 任务目录布局：`tasks/lines/<line>/<MM-DD-slug>/`（主线）+ `tasks/<MM-DD-slug>/`（旧兼容）；`archive/YYYY-MM/` 全局不按线分 | `.trellis/tasks/`、`tasks/lines/hy/` 实测；`line-scope.md` §4；`AGENTS.md` 规则 8 |
| B9 | Trellis `task.json` 由 `twt.sh open` 回写 `branch` / `base_branch` / `worktree_path` / `meta.twt{line,backend_base,frontend_base}`；`close` 清 `worktree_path` 与 `meta.twt`，保留 `branch` | `scripts/twt.sh:34-41, 281-300, 305-320`；样本 `.trellis/tasks/lines/hy/12-09-hy-form-protection-port/task.json`（`worktree_path: null`，常驻检出模式） |
| B10 | 任务树：`lines/<line>/wt/<task-short>/{backend,frontend}`，分支 `wt/<line>/<task-short>` 两仓同名；基底显式读 `lines.conf` | `twt.sh:10-13, 434-440` |
| B11 | merge 语义：先 backend 后 frontend，各自独立成败；冲突即 `merge --abort`；前置校验两仓常驻检出分支 == 声明基底且干净；「脏」**不含 untracked** | `twt.sh:203-206, 665-812`；`.trellis/spec/shared/guides/task-worktree-parallel.md` §5 |
| B12 | spec 解析顺序 `legacy → shared → lines/<line>`；`tasks/lines/<line>/` 为主、平铺为兼容 | `line-scope.md` §4；`.trellis/spec/lines/hy/…` 实测存在 |
| B13 | 子代理靠 dispatch prompt 里的 `Code root: <平台根>/<worktree_path>/{backend,frontend}` 一行切换代码根 | `.trellis/workflow.md:182, 506`；`.pi/agents/trellis-implement.md` Step 3 |
| B14 | 纪律目录只属根仓；根仓永不 switch；不开 feat/fix 分支（一线一分支） | `AGENTS.md` 规则 1、2 |
| B15 | 此刻 `lines/hy/backend` 有 20 个脏路径、`lines/hy/frontend` 有 5 个（未提交改动留在该线检出里是**正常状态**） | `git status --porcelain` 实测 |
| B16 | biohub-platform 目前没有 `.nonllis/`；pi 的 nonllis 包安装情况**未确认** | `ls -d .nonllis` → 不存在 |

### 2.3 对任务描述中「初始假设」的修正

- **假设 A（冲突点 A）需修正措辞**：在 `lines/hy/backend` 里开会话时，`findRoot` 确实向上找到根仓的 `.nonllis/`，但随后 `resolveWorkspace` 在根仓上跑 `git worktree list`，`checkoutRoot`（= 根仓）就是首条 → `isWorktree=false`、`repoRoot=checkoutRoot`。**不是「主 checkout 视角」出错，而是 `ctx.cwd` 根本没参与 `Workspace` 解析**：`Workspace` 只记录「纪律根在哪」，不记录「用户此刻站在哪」（`index.ts:307-318` 只把 `ctx.cwd` 用于 `findRoot`）。所以线身份丢失的根因是 **cwd 信息在 `session_start` 后被丢弃**，修复点是把它带进 `Workspace`。
- **冲突点 B 成立**：`index.ts:349` 只查 `root` 一个目录。
- **冲突点 C 成立且更严重**：在 biohub-platform 上 `nonllis_worktree up` 会在**根仓**上 `git worktree add`（开出的是 `.trellis/scripts` 那棵树，没有业务代码），再把任务目录 rename 进去；而根仓的规矩是「根仓永不 switch、一线一分支」。
- **冲突点 D 成立**：全代码库无「line」概念（`grep -rn "line" extensions/` 仅出现在线性行号文案里）。
- **冲突点 E 成立且方向正确**：journal 主 checkout 独占写入在 polyrepo 下恰好对（根仓是唯一纪律根）。
- **冲突点 F 成立**：`pointers.ts:89-98` 的 `safeCheckout` 把绝对路径归一为 `.`，无法表达「backend 在 `lines/hy/backend`、frontend 在 `lines/hy/frontend`」。

## 3. 设计决策清单（需用户拍板）

每条给候选、推荐、取舍。标 **[推荐]** 的是我建议的默认答案；用户不认可时步骤里给出了替代路径。

### D1 polyrepo 的声明方式（manifest）

| 候选 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| a | 新文件 `.nonllis/repos.json`，缺失 = 单仓模式 | 单一 feature flag；回滚 = 删文件；与 `worktree.json` 同风格 | 多一个文件 |
| b | 扩展 `.nonllis/worktree.json`，加 `repos` 字段 | 不加文件 | 把「结构声明」和「编排策略」耦在一起；没有 worktree 需求的 polyrepo 也得写它；`validateWorktreeConfig` 的错误文案要全部重审 |
| c | 自动探测（扫纪律根下的 `.git`） | 零配置 | biohub-platform 的 backend/frontend 被根仓 ignore，自动探测会扫到 `lines/**`（12 个 `.git` 文件）与 `node_modules`，歧义大；违反「不猜」原则（`worktree-config.ts:262-266` 的 slug 不猜先例） |

**推荐 a**。单仓**不分叉**：`Workspace` 增加可选的 `repos` 字段，所有既有代码读 `repos ?? [{id:"main", root: repoRoot}]` 这一退化视图；单仓项目的磁盘数据、注入文本、测试断言逐字节不变。

建议 schema（校验文案即契约，先写进 `.nonllis/spec/polyrepo.md`）：

```json
{
  "root": "..",                       // 可选：各仓 path 的基准，相对纪律根；默认 "."
  "repos": [
    { "id": "backend",  "path": "backend",  "label": "后端" },
    { "id": "frontend", "path": "frontend", "label": "前端" }
  ],
  "lines": {                          // 可选：没有 lines 段 = 多仓但无线
    "dir": "lines",                   // 线检出的父目录，相对纪律根
    "env": "NONLLIS_LINE",            // 可选：显式指定线的环境变量名
    "repos": [                        // 每条线在 <dir>/<line>/ 下的子目录名
      { "id": "backend", "path": "backend" },
      { "id": "frontend", "path": "frontend" }
    ]
  }
}
```

要点：`path` 必须是相对纪律根的路径，规范化后**落在纪律根之内或其子目录**（与 `worktree.json` 的 `root` 必须在外正好相反——理由同样是防呆：成员仓路径逃到纪律根外等于声明了另一个平台）；`id` 必须是 `[a-z0-9-]+` 且唯一。

### D2 线（line）的身份

| 候选 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| a | 仅由 cwd 推断：cwd 在 `<纪律根>/<lines.dir>/<line>/…` 下即取 `<line>` | 零配置、与 biohub-platform 现行判据一致 | 从纪律根开会话时无线 |
| b | 仅环境变量 `NONLLIS_LINE` | 显式 | 每个终端都要设；pi 的 bash 工具环境与会话环境不是一回事 |
| c **[推荐]** | `NONLLIS_LINE`（须在 manifest 登记或目录存在）> cwd 推断 > 无线；**无默认线** | 与 `line-scope.md` §2 的优先级同构；未定线时可见降级而不是猜 | 需要读 `process.env`（见风险 R3） |

- **线元数据从哪读**：**只读 nonllis 自己的 manifest**，不复用 `scripts/lines.conf`。理由：① `lines.conf` 携带端口/租户域名等服务编排知识，与 nonllis 无关；② 它是 YAML 子集，解析它要写解析器（biohub-platform 自己用内联 Python 读），违反「无 Python」与「不猜」；③ nonllis 需要的只有「线目录名存在哪些」，由文件系统给出（`<lines.dir>/<line>/` 是目录即是一条线）。线的 git 分支由注入时的实际查询给出（「说真话」），不靠静态映射。
- **未定线时的行为**：注入加一行 `Line: (none — start the session under lines/<line>/ or set NONLLIS_LINE)`；`create` 任务落 `tasks/`（平铺兼容区），`list` 同时列平铺与当前线的任务。这与 Trellis 现状「根目录工作区仍要能用」一致（`line-scope.md` §2 表）。
- **登记校验**：`NONLLIS_LINE` 指向不存在的线目录 → 视为**未定线并可见告警**，不报错阻断（可见降级原则）。

### D3 任务目录布局

| 候选 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| a | 保持 `tasks/<MM-DD-slug>/` 扁平，`task.json` 加 `line` 字段 | 改动最小 | 目录里看不出线；`readCheckoutTasks` 要读每个 task.json 才能按线过滤；与 biohub-platform 现有 `.trellis/tasks/lines/<line>/` 习惯相反 |
| b **[推荐]** | 有线时 `tasks/lines/<line>/<MM-DD-slug>/`；无线时 `tasks/<MM-DD-slug>/`；`archive/YYYY-MM/` 全局不分线 | 与 Trellis 现状逐字一致，用户肌肉记忆零成本；按线过滤是目录级操作 | `taskDir()` / `buildDirName()` / `readCheckoutTasks()` / `locateTaskDir()` / `resolveTaskDir()`（journal）五处要感知「任务根」 |

推荐 b，实现上引入一个纯函数 `taskRootsFor(ws, line)` 返回**有序候选列表** `[线目录, 平铺目录]`，所有查找按序探；`create` 只写第一个候选。同名任务同时出现在两处 → `list` 报 anomaly、`start`/`archive` 拒绝并列出两条路径（对齐 `line-scope.md` §4「同名任务两处都有 → 报错退出不静默取其一」）。

### D4 是否放弃「任务目录随分支流转」

**[推荐] 放弃，且只在 polyrepo 模式下放弃。** 单仓 + worktree.json 的既有语义（`worktree.ts:539` rename）一字不改。

- polyrepo 模式下任务目录恒在纪律根；`task.json` 记录每个仓的分支/营地：新增可选字段 `repos: { backend: {branch, base, path}, frontend: {…} }`（`path` 相对纪律根）。顶层 `branch` 字段保留，polyrepo 下写**当前线主仓的分支**或 `wt/<line>/<slug>`（任务树模式），保持 journal 的 `Branch:` 行与既有读法不退化。
- 与 `twt.sh` 的字段对齐关系：它的 `branch` ↔ 我们的 `repos[*].branch`；`base_branch` + `meta.twt.backend_base/frontend_base` ↔ `repos[*].base`；`worktree_path` ↔ `repos[*].path` 的公共前缀；`meta.twt.line` ↔ 我们的 `line`。
- **不改 8 字段的顺序与含义**（`writeTaskJson` 用显式字面量重建对象，`tasks.ts:83-100`——新增字段必须追加在 `notes` 之后，且仅在存在时写出，保证单仓项目的 task.json 字节不变）。

### D5 spec 的线覆盖层

| 候选 | 解析顺序 | 注入呈现 |
|---|---|---|
| a | 只有 `spec/index.md`，线差异写在同一文件里 | 零改动 | 与 biohub-platform 的 `spec/shared` + `spec/lines/<line>` 结构不匹配 |
| b **[推荐]** | `spec/lines/<line>/**` > `spec/shared/**` > `spec/*.md`（legacy 平铺）；同相对路径高层胜出 | `Spec index:` 行按线追加一条路径 |

推荐 b，但**nonllis 只做「指针层」**：注入里把三条路径按序列出，让模型/人自己读（索引注入、内容按需，`docs/prd.md` §3.5）。不做文件级合并——Trellis 的 `spec_layer_root()` 搬运逻辑（`line-scope.md` §4）是 Python 的活，nonllis 不复制。`nonllis-update-spec` skill 补一句「有线时线差异写 `spec/lines/<line>/`，同步债写 `spec/shared/`」。

### D6 RUNTIME 指针 schema

| 候选 | 做法 |
|---|---|
| a | 改 `checkout` 字段语义为「相对纪律根」 | 会与现有「相对 repoRoot」冲突，旧文件被误读 |
| b **[推荐]** | 保留 4 字段不动；新增可选字段 `line: string|null` 与 `cwd: string|null`（cwd 相对纪律根，绝对路径仍归一为 null）。`readSessionPointer` 读到旧文件时两字段取 null |

- `readActiveTask` 候选目录：本会话指针记录的 `line` → 当前 `ws.line` → 平铺。
- `Others:` 行追加线标签：`12-10-x (in_progress, hy)`。
- `writeOwnPointer` 签名加可选 `extra: {line?, cwd?}`，既有调用点不改。

### D7 worktree 编排（polyrepo 模式）

| 候选 | 做法 | 评价 |
|---|---|---|
| a | nonllis 内建多仓 `git worktree add` | 要内建「基底从哪读」「先 backend 后 frontend」「前端要 pnpm install」等项目知识——这些正是 `twt.sh` 的 38KB 内容 |
| b **[推荐]** | **完全 hook 驱动**：polyrepo 模式要求 `create:"hook"` + `hooks.up/merge/down` 齐全（缺任一 → 校验期拒绝）；nonllis 只做：① 守卫（在主纪律根、任务存在且 in_progress、线已定）；② 渲染占位符并跑 hook；③ **核验** hook 结果（见下）；④ 把绑定回写 `task.json.repos`；⑤ `status` 体检 | 复用现有 `runHook` / `hookReport`；项目知识留在项目脚本 |
| c | 把 `twt.sh` 接进来的同时保留 `create:"nonllis"` | biohub-platform 用不上；留作后续 |

- **新增占位符** `{line}`（其余 `{repo}` 在 polyrepo 下 = 纪律根目录名，`{slug}`/`{task}` 不变）。
- **up 的核验**：hook 成功后，对 `repos.json` 里每个成员仓在其**主检出**（`<纪律根>/<repos[i].path>`）跑 `git worktree list --porcelain`，断言存在路径前缀一致的 linked worktree 且分支 == 渲染分支；全部通过才回写 `task.json.repos[*] = {branch, base, path}`。**不搬任务目录**（与单仓模式的差异要写进 spec）。
- **merge 的语义**：逐仓独立成败（对齐 `twt.sh`）。nonllis 跑 `hooks.merge` 一次，由脚本负责顺序与冲突处理；nonllis 事后对每个成员仓核验：① 常驻检出无 `MERGE_HEAD`；② 任务分支已是基底的祖先（`merge-base --is-ancestor`）。任一不满足 → `ok:false` 并点名仓，**不自动重试**。
- **down 的脏检查口径**：polyrepo 下采用 `twt.sh` 的口径「untracked 不算脏」（`twt.sh:203-206`），与单仓模式「整体未跟踪的任务目录才算干净」不同——理由是 polyrepo 的任务目录不在业务仓里，`uncommittedFiles` 那套围绕 `.nonllis/tasks/` 的特赦（`worktree.ts:130-170`）没有意义。差异写进 spec。
- **与 `create:"hook"` 机制的关系**：完全复用。`biohub-platform` 只需写一份 `worktree.json`：`hooks.up = ["bash","scripts/twt.sh","open",".nonllis/tasks/lines/{line}/{task}"]` 之类；**但 `twt.sh` 读的是 `.trellis/` 路径与它自己的 `task.json` 字段**（`twt.sh:327-350`），直接接不上——见第 6 节开放问题 Q2，P1 之前需要项目侧一个薄适配（不在本计划范围）。

### D8 现有 `.trellis` 数据的迁移

| 候选 | 评价 |
|---|---|
| 不迁移 | 最省；`.trellis` 与 `.nonllis` 并存，各管各的 journal（两份记忆） |
| 只读引用 | nonllis 注入里加一行指针「Trellis 历史在 `.trellis/`」；成本一行代码 |
| 一次性迁移脚本 | 要转换 24 字段 task.json、`@@@auto` journal、`.runtime/sessions`（`platform/current_task` 格式）；工作量大、易错、且 PRD 非目标明确写「不兼容 Trellis 数据」（`docs/prd.md` §1.2） |

**推荐：先只读引用，不做迁移。** 任务工件（prd/design）以 Markdown 为主，用户想保留的旧任务目录可以**人工整目录拷贝**到 `.nonllis/tasks/archive/2026-12/`，nonllis 读时缺字段补默认（`readTaskJson` 已具备），不需要脚本。真正的迁移需求出现时再单开任务。

## 4. 分阶段计划

### 阶段划分与用户可见价值

| 阶段 | 内容 | 结束时用户得到什么 |
|---|---|---|
| **P0 多仓只读视图** | manifest + cwd 进 Workspace + 多仓 branch/dirty 注入 + 线推断 + spec 线覆盖指针 + 指针/任务目录的线维度（不含编排） | 在 `lines/hy/backend` 里开 pi：首轮注入显示 `Line: hy`、backend/frontend 两行分支与脏数；spec 索引列出线覆盖层；任务按线分目录、`list`/`status` 正确。**不改任何 git 状态** |
| **P1 polyrepo worktree 编排** | hook 驱动的 up/merge/down + `task.json.repos` 绑定 + 多仓 status 体检 | 一条 `nonllis_worktree up` 开出两仓任务树并回写绑定；`merge`/`down` 有守卫与核验；`status` 报出每个仓的营地健康 |
| **P2 迁移与收尾** | init 感知 polyrepo、文档/skill/prompt 同步、spec 沉淀、biohub-platform 落地清单 | `nonllis_init` 在 polyrepo 下生成正确的骨架与 AGENTS.md 块；文档自洽；可在 biohub-platform 上安全启用（启用步骤本身由用户在真实项目执行，不在任务内） |

每个阶段是一个 nonllis 任务目录（`prd.md` + `design.md`），阶段内的每一步是一次 worker 派发。**P0 与 P1 的「hook 适配调研」（Step 1.0）可并行**。

---

### P0 多仓只读视图

#### 前置核实（开工前必须完成）

- [ ] `npm install` 后 `npm test` 与 `npm run typecheck` 基线全绿，记录用例数（当前无法验证，N21）。
- [ ] 确认 pi `ctx.cwd` 在 `session_start` 与每次 `before_agent_start` 都可用（`docs/extensions.md:1179` 有 `ctx.cwd` 条目；需确认它是否随用户的 `cd` 变化——若不变，线的推断只能以会话启动时为准，文档要写明）。
- [ ] 确认 `before_agent_start` 的事件对象是否带 `cwd`（决定每轮重算线还是只在 `session_start` 算一次）。

#### Step 0.1 — spec 先行：`.nonllis/spec/polyrepo.md`

- **改**：新建 `.nonllis/spec/polyrepo.md`；`.nonllis/spec/index.md` 的 Pre-Development Checklist 增一行指针（仿 `index.md:10`）。
- **内容**：manifest schema 与校验错误文案表；线判据优先级；任务根候选序；注入行形态（D1–D6 全部）；「单仓 ↔ polyrepo」行为差异表（任务目录不随分支流转、脏口径、占位符）。
- **契约**：文案即契约（`worktree.md:1-3` 的规矩），后续每步实现前先对照本文件。
- **验证**：人工通读；`npm test` 不受影响。
- **完成标志**：spec 文件存在且被 index.md 登记。

#### Step 0.2 — `repos-config.ts`：manifest 解析与校验（纯函数，可并行于 Step 0.3）

- **新增** `extensions/nonllis/repos-config.ts`，仿 `worktree-config.ts` 结构：
  - `REPOS_CONFIG_FILE = ".nonllis/repos.json"`；`loadReposConfig(disciplineRoot): {ok:true, config, file} | {ok:false, missing:true, error} | {ok:false, missing:false, error}`（仿 `worktree-config.ts:226-262`）。
  - `validateReposConfig(raw, disciplineRoot)`（仿 `:147-224`）：`repos` 非空数组；`id` 匹配 `^[a-z0-9-]+$` 且唯一；`path` 非空、非绝对、规范化后不在纪律根之外（与 `worktree.json` 的「必须在外」相反，错误文案：`repos.json: "repos[i].path" must resolve inside the discipline root`）；`lines.dir` 非空相对路径；`lines.repos[].id` 必须引用已声明的仓。
- **测试**：新增 `test/unit/repos-config.test.ts`，用例名沿用 `worktree-config.test.ts` 风格：缺文件 → `missing:true`；坏 JSON；`repos` 空数组；`id` 重复；`path` 绝对/逃逸；`lines.repos` 引用未声明仓；合法最小配置；合法含 lines 配置。
- **验证**：`npm test -- repos-config`、`npm run typecheck`。
- **回滚**：删除两个新文件即可，零耦合。

#### Step 0.3 — `Workspace` 携带 cwd、线与成员仓视图

- **改** `extensions/nonllis/workspace.ts`：
  - `Workspace` 接口（`:114-122`）追加可选字段：`cwd?: string`（规范化后的 `ctx.cwd`）、`line?: string | null`、`repos?: RepoView[]`，其中 `RepoView = {id, label, root, rel}`（`root` 绝对路径，`rel` 相对纪律根的 posix 路径）。全部可选 → 既有构造点（`fallbackWorkspace:134`、`resolveWorkspace` 的 4 个 return `:177-197`）与所有测试里的 `wsFor()` 字面量无需改动。
  - 新增纯函数 `resolveLine(disciplineRoot, cwd, linesCfg, env): {line: string|null, source:"env"|"cwd"|"none", warning?: string}`（D2 判据；`env` 由调用方传入以便单测）。
  - 新增纯函数 `repoViewsFor(disciplineRoot, repos, line, linesCfg): RepoView[]`：有线时成员仓根 = `<纪律根>/<lines.dir>/<line>/<lines.repos[i].path>`，目录不存在时**回退主检出并在视图里标 `fallback:true`**；无线时 = `<纪律根>/<repos[i].path>`。
  - 新增 `resolvePolyWorkspace(exec, disciplineRoot, cwd, sessionKey, env)`：先跑既有 `resolveWorkspace`（根仓仍是 RUNTIME/journal 的家），再叠加 `repos-config`；manifest 缺失 → 原样返回既有结果（**这就是 feature flag**）。
- **改** `extensions/nonllis/index.ts:307-318`：`session_start` 里把 `ctx.cwd` 与 `process.env` 传入；新增的解析失败一律降级为既有单根（不阻塞）。
- **测试**：`test/unit/workspace.test.ts` 追加 describe「polyrepo：Workspace」：`resolveLine` 三来源 + 环境变量指向不存在目录 → `none` + warning；`repoViewsFor` 有线/无线/目录缺失回退；`resolvePolyWorkspace` 在无 manifest 时结果与 `resolveWorkspace` 深相等（**回归锚点**）。
- **验证**：`npm test`、`npm run typecheck`；既有 `workspace.test.ts` 全部用例不改一字仍绿。
- **完成标志**：polyrepo fixture 下 `ws.line === "hy"`、`ws.repos.length === 2`；无 manifest 的临时目录下 `resolvePolyWorkspace` 输出与旧函数一致。

#### Step 0.4 — 测试夹具：`test/fixtures/polyrepo.ts`

- **新增**：一个 helper，在临时目录搭最小 polyrepo：根仓（`git init -b main` + 一次空提交 + `.nonllis/repos.json`）+ `backend/`、`frontend/` 两个子仓（各一次提交、分支 `DMS/<LINE>/main` / `dev/stand-alone-<x>`）+ `git -C backend worktree add ../lines/hy/backend -b DMS/HY/main` 之类的两条线检处；可选制造脏文件。沿用 `worktree.test.ts:79-106` 的 `makeRepo` / `realExec` 写法与 `cleanedDirs` 清理模式。
- **明确禁止**：夹具只作用于 `mkdtempSync` 目录；**不得对真实 biohub-platform 执行 init 或任何写操作**（写进文件头注释）。
- **验证**：夹具自测一条（`git -C backend worktree list` 含 `lines/hy/backend`）。
- **可并行**：与 Step 0.2、0.3 互不依赖。

#### Step 0.5 — 注入：多仓 Branch/dirty、`Line:` 行、spec 线覆盖

- **改** `extensions/nonllis/context.ts`：
  - `buildStartupSection`（`:240-260`）签名改为可接收 `gitInfo: {branch, dirty} | RepoGitInfo[]`（联合类型，旧调用点传单对象仍合法）；polyrepo 时每个成员仓一行：`Repo backend: DMS/HY/main | dirty: 20 paths`（仓目录缺失回退时加 ` (main checkout fallback)`）。
  - 新增 `Line:` 行，置于 `Checkout:` 之后：`Line: hy (from cwd)` / `Line: hy (from NONLLIS_LINE)` / `Line: (none — …)`。
  - `Spec index:` 行（`:257`）在有 `spec/lines/<line>` 时改为三行：`Spec index: .nonllis/spec/index.md`、`Spec layers: .nonllis/spec/shared/** → .nonllis/spec/lines/hy/**`（只列存在的层）。
- **改** `extensions/nonllis/index.ts:347-353`：`Promise.all` 改为对 `ws.repos ?? [{root}]` 逐仓查询。
- **改** `context.ts:111-114`（`taskCheckoutRel`）与 `:169-190`（`buildOthersLine`）：任务目录判断改为「是否在 `ws.repos` 任一根之下」，不再向上三级反推；`Others:` 追加线标签。
- **测试**：`test/unit/context.test.ts` 追加：polyrepo startup 快照（两行 Repo + Line 行）；无线快照；脏数回退 `n/a`；spec 层三行；`Others` 线标签；**注入稳定性**（同一 fixture 两次 `buildStartupSection` 字节一致，沿用 `context.test.ts:333-345` 的断言方式）。既有 `buildStartupSection` 两个完整字符串快照（`context.test.ts:228-270`）**必须不改一字仍过**。
- **验证**：`npm test`；手工：按第 5 节的端到端步骤在夹具上跑探针脚本看注入文本。
- **回滚点**：删除 `.nonllis/repos.json` → 所有新分支不触发；代码回退到本步之前只需 revert `context.ts` 与 `index.ts` 两处。

#### Step 0.6 — 任务目录按线分（任务根候选序）

- **改** `extensions/nonllis/tasks.ts`：
  - 新增纯函数 `taskRootsFor(ws): string[]`（D3：有线 `[tasks/lines/<line>, tasks]`，无线 `[tasks]`）；`taskDir()`（`:208`）保留给「已知根」的调用方，新增 `taskDirsFor(ws, name): string[]`。
  - `buildDirName()`（`:290-313`）的 `exists()` 改为在**全部候选根**里查重（同名任务两处都有 → 视为冲突）。
  - `actionCreate`（`:390`）：目录建在 `taskRootsFor(ws)[0]`；`writeTaskJson` 追加 `line` 字段（仅 polyrepo 且有线时）。
  - `readCheckoutTasks()`（`:704-735`）改为接收根列表；`actionList`（`:737`）列全部候选根，行尾有线时标 `[hy]`，并报 anomaly `duplicate task dir: <name> in tasks/lines/hy and tasks`。
  - `locateTaskDir()`（`:365-388`）先探候选根再探 worktree。
  - `actionStart`（`:541`）记录分支：polyrepo 下取**第一个成员仓**的分支（与 `twt.sh` 的 `branch` = backend 分支同口径），返回文本追加每个仓的分支行。
- **改** `extensions/nonllis/journal.ts` 的 `resolveTaskDir()`（约 `:470-487`）：扫 `tasks/lines/*/<name>` 再扫 `tasks/<name>`，归档区不变。
- **测试**：`test/unit/tasks.test.ts` 追加 describe「polyrepo：任务根」：有线 create 落 `tasks/lines/hy/`；无线落 `tasks/`；同名两处 → `start` 拒绝并列两条路径、`list` 报 anomaly；`locateTaskDir` 命中序；journal 的 Task 行在归档后仍取到。
- **验证**：`npm test`；既有 tasks 用例全部不改。
- **回滚**：无 manifest → `taskRootsFor` 恒返回 `[tasks]`，行为等价。

#### Step 0.7 — 指针记录线与 cwd

- **改** `extensions/nonllis/pointers.ts`：`SessionPointer`（`:26-33`）追加可选 `line`、`cwd`；`readSessionPointer()`（`:100-132`）解析两字段（非字符串 → null）；`writeOwnPointer()`（`:159-182`）追加可选参数 `extra`；`clearOwnPointer` 墓碑同样带 `line`。
- **改** `tasks.ts:173-206`（`readActiveTask`）：候选目录按「指针的 line → ws.line → 平铺」。
- **测试**：`test/unit/tasks.test.ts` 或新 `pointers.test.ts`：旧 4 字段文件读出 `line:null`；新字段写入顺序稳定；`status` 的 `pointers:` 段带线标签。
- **验证**：`npm test`。
- **回滚**：旧读者读新文件会忽略未知字段（`readSessionPointer` 只挑已知键，`:110-131`），双向兼容。

#### Step 0.8 — doctor 与 git 查询的多仓化

- **改** `tasks.ts:841-1000`（`actionStatus`）：`checkouts:` 段在 polyrepo 下改为逐成员仓列出其 worktree（`git -C <repo.root> worktree list --porcelain`），行形如 `backend  lines/hy/backend  DMS/HY/main  20 dirty  *`（`*` 标当前 cwd 所在）；`anomalies` 增：成员仓主检出 detached 不算异常（biohub-platform 常态，B3），但**线检出的分支与 `repos.json` 无声明的差异无法判断**——只报事实不报异常。
- **新增** `git.ts` 一个薄查询 `worktreeList(exec, dir)`（复用 `parseWorktreeList`，`:216-227` 已有 `listWorktrees(exec, ws)`，此处需要按仓根而非 `ws.checkoutRoot` 跑）。
- **测试**：polyrepo fixture 下 `status` 含两仓各 7 行 worktree（1 主 + 6 线）；非 git 成员仓降级 `n/a`。
- **验证**：`npm test`、`npm run typecheck`。
- **P0 完成标志**：在夹具的 `lines/hy/backend` 下以 `cwd` 构造 Workspace → `buildStartupSection` / `nonllis_task list` / `status` 全部体现线与多仓；全部既有测试不改一字仍绿；文档（README/design §2 §3.3 §9、spec）同步完成（并入本步或 Step 0.9）。

#### Step 0.9 — P0 文档同步

- **改**：`README.md`（关键约定增「polyrepo：`.nonllis/repos.json`」一条）；`docs/design.md` §2（数据目录加 `repos.json`、任务根候选序）、§3.3（注入行）、§9（错误矩阵增 6 行：manifest 缺失/非法、线未定、`NONLLIS_LINE` 指向不存在目录、成员仓目录缺失、同名任务两处、成员仓非 git）；`prompts/nonllis-start.md`（读 `Line:` 行）；`skills/nonllis-before-dev/SKILL.md:54-60`（线会话开工第一步）；`skills/nonllis-update-spec/SKILL.md`（D5 的落点判断）。
- **验证**：人工对照 AC「文档一致」。

---

### P1 polyrepo worktree 编排

#### Step 1.0 — hook 适配调研（只读，可与 P0 并行）

- 产出：确认 `twt.sh open/merge/close` 能否被 `nonllis_worktree` 以 `["bash","scripts/twt.sh","open","<task-dir>"]` 的 argv 直接驱动；列出它对 Trellis `task.json` 字段 / `.trellis/` 路径的硬依赖（`twt.sh:224-240, 281-350, 409-508`）。
- 结论决定 P1 的核验策略：若项目侧需要一个薄适配脚本（把 nonllis 的任务目录与 `task.json.repos` 翻译成 twt.sh 的输入/输出），该脚本属于 **biohub-platform 仓库**，不在 nonllis 任务范围——在汇报里记为「需要用户决定的范围外事项」。

#### Step 1.1 — 配置：`{line}` 占位符与 polyrepo 下的 hook 强制

- **改** `worktree-config.ts`：`PLACEHOLDERS`（`:30`）追加 `"line"`；`sampleVars`（`:86-95`）补 `line:"sample-line"`；新增导出 `validateWorktreeConfigFor(raw, disciplineRoot, {polyrepo: boolean})`：polyrepo 时 `create` 必须为 `"hook"` 且 `hooks.up/merge/down` 齐全，错误文案 `worktree.json: polyrepo mode requires create "hook" and hooks.up/merge/down (see .nonllis/spec/polyrepo.md)`；`root` 的「必须在纪律根之外」校验在 polyrepo 下**跳过**（营地位置由 hook 决定；`root` 仅作为 `{repo}` 之外的可选模板，允许省略——省略时 `planWorktree` 不再渲染路径，改为从 `task.json.repos[*].path` 读）。
- **测试**：`worktree-config.test.ts` 追加：`{line}` 渲染；polyrepo 缺 hook → 拒绝；polyrepo 下 `root` 省略合法；单仓下 `{line}` 仍属未知占位符（**不破坏既有断言** `:115-118`——`{line}` 只在 polyrepo 校验路径里放行）。
- **验证**：`npm test`。

#### Step 1.2 — `task.json.repos` 绑定读写

- **改** `tasks.ts`：`TaskJson`（`:50-60`）追加可选 `repos?: Record<string, {branch: string; base: string; path: string}>` 与 `line?: string | null`；`writeTaskJson`（`:83-100`）仅在值非空时追加键（保证单仓 task.json 字节不变）；`readTaskJson` 解析形状不对的字段 → 置 undefined 并让 `status` 报 anomaly。
- **测试**：写→读往返；旧 8 字段文件读出 `repos:undefined`；单仓写入字节与旧实现一致（快照）。
- **验证**：`npm test`。

#### Step 1.3 — 新模块 `polyworktree.ts`：up / merge / down / status（不改 `worktree.ts`）

- **新增** `extensions/nonllis/polyworktree.ts`，在 `runWorktreeAction`（`worktree.ts:1029-1060`）之前分流：manifest 存在 → 走本模块。复用 `runHook` / `hookReport` / `tail`（需从 `worktree.ts` 导出，或抽到 `hook.ts` 叶模块——**推荐抽叶模块**，`worktree.ts` 只改 import 行）。
  - **up**：守卫（非纪律根会话拒绝；线未定拒绝：`cannot up without a line; start the session under lines/<line>/ or set NONLLIS_LINE`；task 必须 `in_progress` 且在纪律根；`task.json.repos` 已存在 → 拒绝「already bound; down first」）→ 跑 `hooks.up`（vars 含 `{line}`）→ **核验**：对每个成员仓的主检出跑 `git worktree list --porcelain`，要求存在分支 == 渲染分支的 linked worktree；全过 → 写 `task.json.repos` 与 `branch` → 返回营地路径与 `Code root:` 提示行（对齐 B13）。**不搬任务目录、不清本会话指针**。
  - **merge**：守卫（task `in_progress`；`repos` 已绑定）→ 跑 `hooks.merge` → 核验每仓：常驻检出无 `MERGE_HEAD`（`rev-parse -q --verify MERGE_HEAD`，同 `worktree.ts:648`）、任务分支是基底祖先（`merge-base --is-ancestor`）；失败仓点名，`ok:false`。
  - **down**：守卫（`task` 非 `in_progress` 或 `force`；各仓营地 `git status --porcelain` 排除 `??` 后为空或 `force`——D7 口径）→ 跑 `hooks.down` → 核验营地目录消失 → 清 `task.json.repos`（保留 `branch` 作历史，对齐 `twt.sh:302-316`）。
  - **status**：`config:` / `repos:`（每仓主检出分支 + detached 标记）/ `camps:`（按 `task.json.repos` 逐任务列营地是否存在、分支是否仍在、是否已并入基底）/ `anomalies:`（营地缺失、分支不在、未并入、`repos` 绑定指向不存在的目录）。
- **测试**：新增 `test/unit/polyworktree.test.ts`，用 Step 0.4 夹具 + `bash -c` 假 hook（沿用 `worktree.test.ts` 的 hook 模拟法）：
  - up happy path：假 hook 在两仓各 `git worktree add`；断言 `task.json.repos` 两条、任务目录**仍在纪律根**、`treeHash(纪律根的 .nonllis/tasks)` 仅 task.json 变化；
  - up 守卫矩阵：无线、非 in_progress、已绑定 → 每条 `treeHash` 零写盘；
  - up hook 失败 → 任务目录未动、`repos` 未写；
  - up 核验失败（假 hook 只建了一仓）→ `ok:false` 点名缺失仓；
  - merge：假 hook 真合并 → 核验通过；制造冲突（两仓同文件不同改动）→ 假 hook `merge --abort` → nonllis 报 `ok:false` 且常驻检出无 `MERGE_HEAD`；
  - down：营地有未提交改动 → 拒绝；仅 untracked → 放行；`force` 放行；成功后 `repos` 清空、`branch` 保留；
  - status 各 anomaly 一例。
- **验证**：`npm test`、`npm run typecheck`。
- **回滚**：删 `.nonllis/repos.json` 即回到 `worktree.ts`；或 revert 分流那一行。

#### Step 1.4 — 工具注册与文案

- **改** `index.ts:230-275`（`nonllis_worktree` 定义）：description 增一句 polyrepo 语义（「in polyrepo mode the task dir stays in the discipline root; hooks own the camp; nonllis verifies and records `task.json.repos`」）；`promptGuidelines` 增「In polyrepo mode, append `Code root:` from the up result to worker dispatches」。
- **改** `workflow.md` 原则 7（`workflow.md:15`）：加一句 polyrepo 差异（任务目录不随分支流转；`up` 后派发要带 `Code root:`）。注意 `docs/design.md §6` 内嵌了 workflow 全文，需同步。
- **验证**：`npm test`；人工对照 spec。

#### P1 完成标志

夹具上 `up → 在营地改代码并提交 → merge → down` 全链路可跑；守卫矩阵每条零写盘；既有 `worktree.test.ts` 全部不改一字仍绿。

---

### P2 迁移与收尾

#### Step 2.1 — `nonllis_init` 感知 polyrepo

- **改** `init.ts:65-131`：新增可选参数 `detect?: (cwd) => Promise<{polyrepo: boolean}>`，或在 `runInit` 内直接尝试「cwd 下存在多个独立 git 仓且被 cwd 的 `.gitignore` 忽略」——**推荐不做自动探测**（D1 候选 c 的否决理由同样适用），改为：`nonllis_init` 新增可选参数 `repos?: {id, path}[]`（TypeBox 数组），传了就写 `.nonllis/repos.json`；骨架其余不变；AGENTS.md 托管块（`init.ts:31-40`）增一行 `- Repos: .nonllis/repos.json — N repos, line from cwd.`（仅 polyrepo）。
- **测试**：`init.test.ts` 追加：带 `repos` 参数生成 manifest 且幂等；不带参数字节与旧实现一致。
- **验证**：`npm test`。

#### Step 2.2 — journal 的 Branch 行在 polyrepo 下的口径

- **改** `journal.ts:535-555`：`Branch:` 行取 `task.json.repos` 时写成 `backend: DMS/HY/main, frontend: dev/stand-alone-obio`（单仓仍单值）。
- **测试**：一条快照。
- **验证**：`npm test`。

#### Step 2.3 — biohub-platform 落地清单（文档，不执行）

- **新增** `docs/polyrepo-rollout.md`（或并入 README）：给用户的启用步骤——① 在根仓根目录 `pi` 会话里调 `nonllis_init` 并传 `repos`；② 手写 `.nonllis/worktree.json`（hook 指向项目适配脚本）；③ 把想保留的 `.trellis/tasks/lines/<line>/*` 整目录拷进 `.nonllis/tasks/lines/<line>/`（人工，可选）；④ 在 `lines/hy/` 下开会话验证注入。**明确写：这些是用户在真实项目里的手动动作，任何 nonllis 任务/子代理不得代为执行。**
- **完成标志**：用户按清单操作后注入出现 `Line: hy` 与两行 `Repo:`。

#### Step 2.4 — spec 沉淀与归档

- `nonllis-update-spec`：把 `.nonllis/spec/polyrepo.md` 与实现对账；`index.md` Quality Check 增「polyrepo 相关改动跑 `repos-config` / `polyworktree` / `workspace` 三套用例」。

---

## 5. 验证与验收总表

| 层 | 命令 / 动作 | 通过标准 |
|---|---|---|
| 单元 | `npm test` | 全绿；**既有 8 个测试文件的既有断言一行不改**；新增用例覆盖每步列出的矩阵 |
| 类型 | `npm run typecheck` | 零错误 |
| 回归锚点 | 无 manifest 的临时目录跑 `resolvePolyWorkspace` / `taskRootsFor` / `buildStartupSection` / `writeTaskJson` | 输出与改造前**字节一致**（各一条深相等/快照断言） |
| feature flag | 同一 fixture 删掉 `.nonllis/repos.json` 再跑全部工具 | 行为回到单仓模式，无异常 |
| 端到端（夹具） | `test/fixtures/polyrepo.ts` 搭根仓 + 两子仓 + 两线检出；以 `lines/hy/backend` 为 cwd 调 `buildStartupSection` | 文本含 `Line: hy`、`Repo backend: DMS/HY/main | dirty: N paths`、`Repo frontend: dev/stand-alone-obio | …`、`Spec layers:` |
| 端到端（编排） | 假 hook 驱动的 up/merge/down | 任务目录始终在纪律根；`task.json.repos` 写入/清空正确；冲突路径无半合并 |
| 真实环境（用户手动，P2 之后） | 在 biohub-platform 的 `lines/hy/` 下启动 pi | 首轮注入符合上面形态；`nonllis_task status` 列出两仓 worktree；**全程不在真实项目里跑任何写操作来「测试」**，首次启用前先 `git -C backend worktree list` / `git -C frontend worktree list` 留底 |
| 文档 | 人工对照 | README / design §2 §3.3 §9 / workflow / prompts / skills / spec 与实现逐条一致 |

**端到端夹具的搭建步骤（给 worker 的说明）**：全部在 `mkdtempSync` 下；根仓 `git init -b main` + 空提交；`backend/`、`frontend/` 各 `git init` + 提交 + 建线分支；`git -C backend worktree add -b DMS/HY/main ../lines/hy/backend main`（frontend 同理）；在 `lines/hy/backend` 里写一个未跟踪文件制造脏；写 `.nonllis/repos.json`。**禁止**：对 `/home/non/Projects/biohub-platform` 调用 `nonllis_init`、`nonllis_worktree`，或在任何真实仓 `git worktree add/remove`。

## 6. 回滚点

| 节点 | 回滚方式 | 安全性 |
|---|---|---|
| 任意时刻（运行态） | 删除项目里的 `.nonllis/repos.json` | 所有新代码路径以 manifest 存在为前提；删除即回单仓模式。这是整个计划的**总回滚点** |
| Step 0.1 后 | 删两个文件 | 零耦合 |
| Step 0.2 / 0.4 后 | 删新文件 | 零耦合 |
| Step 0.3 后 | revert `workspace.ts` / `index.ts` 的小改动；或保留代码（字段全可选，无 manifest 时不生效） | 安全；既有测试是护栏 |
| Step 0.5（注入）后 | revert `context.ts` / `index.ts`；`buildStartupSection` 的联合类型让旧调用点仍合法，可以只回退调用方 | 需跑 `context.test.ts` 两个��整快照 |
| Step 0.6 / 0.7（任务目录、指针）后 | 保留代码最安全：无 manifest 时 `taskRootsFor` 恒 `[tasks]`，指针新字段只在 polyrepo 写。**盘上已写的 `tasks/lines/<line>/` 目录与带 `line` 字段的指针文件**用旧代码读仍兼容（读者忽略未知键、缺字段补默认） | 双向兼容，无需数据回滚 |
| Step 1.1–1.3 后 | 删 `.nonllis/repos.json` 或 revert `runWorktreeAction` 的分流行；`task.json.repos` 已写的任务在单仓模式下被忽略 | 安全 |
| P2 Step 2.1 后 | `nonllis_init` 不传 `repos` 即旧行为 | 安全 |

**不可回滚的外部动作（本计划内一律不做）**：在 biohub-platform 里 init、建/删 worktree、提交。

## 7. 风险与开放问题

### 风险

| # | 风险 | 缓解 |
|---|---|---|
| R1 | **`ctx.cwd` 是否随会话内 `cd` 变化未经运行验证**。若不变，线只能在 `session_start` 推断一次；用户在同一会话里 `cd lines/yt/backend` 后注入仍显示 hy | Step 0.3 前用 pi RPC 探针验证（`docs/design-notes.md` 的 F5 有驱动方法）；无论结果如何，文档写明「线以会话启动时的 cwd 为准；换线请开新会话或设 `NONLLIS_LINE`」。`Workspace.cwd` 字段存在，后续可升级为每轮重算 |
| R2 | **`NONLLIS_LINE` 读的是 pi 进程的 `process.env`**，不是用户 shell 的临时变量（取决于 pi 启动方式） | 文档写明「在启动 pi 的同一个 shell 里 export」；读取失败/未设置时静默走 cwd；不让它成为唯一入口 |
| R3 | polyrepo 下 journal 的 commit oid 校验（`journal.ts:520-533`）只在纪律根跑 `git show`，而业务提交在子仓 → **oid 解析失败** | 开放问题 Q3；P2 Step 2.2 一并处理：polyrepo 下对每个成员仓根尝试解析，任一命中即可，并在 `Git Commits` 表里标仓 id。这是**必须在 P0 就写进 design 的已知缺口** |
| R4 | biohub-platform 的 backend / frontend 主检出是 detached（B3），`branch()` 对 detached 返回 `"HEAD"`（`workspace.ts:255-256` 注释已记录）→ 注入显示 `HEAD` 不直观 | 多仓行对 `HEAD` 显示 `detached`；线检出处正常显示分支 |
| R5 | 成员仓目录缺失（比如用户没跑 `line.sh add`）时 `repoViewsFor` 回退主检出，可能让模型误以为在线上 | 视图标 `fallback:true`，注入行加 `(main checkout fallback)`，`status` 报 anomaly |
| R6 | `twt.sh` 硬依赖 Trellis 布局（B9、`twt.sh:327-350`），**不能直接当 hook 用** | Step 1.0 先调研；P1 的 hook 契约只要求「argv + 退出码 + 事后可被 git 核验」，项目侧适配脚本留给用户决定（范围外） |
| R7 | 「放弃任务目录随分支流转」后，单仓与 polyrepo 的 `up` 语义不同，模型可能混淆 | 两份 spec 分开写；工具 description 与 workflow 原则 7 明示；`nonllis_worktree status` 首行打印模式 `mode: single-repo | polyrepo` |
| R8 | 测试面扩大（fixture 涉及 3 个仓 × 2 条线的真 git 操作），CI 变慢 | 用 `GIT_AVAILABLE` 守卫与 `skipIf`；线检出只搭 1–2 条；hook 用 `bash -c` 不依赖 python/pnpm |
| R9 | 既有快照断言被无意改动（`context.test.ts:228-270` 等） | 规矩写进每个 worker 的任务：「既有断言一行不改；要改先改 spec 并在汇报里说明」 |
| R10 | `npm test` 当前跑不起来（N21），基线未知 | 开工第一步 `npm install` 并记录基线用例数；若基线本身有红，先修基线再开 P0 |

### 开放问题（需用户拍板）

- **Q1** `repos.json` 的文件名与字段名是否接受（`repos` / `lines.dir` / `lines.env`）？备选名：`platform.json`、`polyrepo.json`。
- **Q2** P1 的 hook 由谁提供：① biohub-platform 新写一个 ~100 行的 `scripts/nonllis-wt.sh` 适配 `twt.sh`（推荐，属于 biohub-platform 仓库的任务）；② 改 `twt.sh` 兼容两种 task.json；③ nonllis 内建多仓 `git worktree add`（否决理由见 D7-a）。
- **Q3** polyrepo 下 journal 的 commit oid 跨仓解析口径（R3）：按成员仓逐一尝试、还是要求 oid 带 `backend@abc123` 前缀？
- **Q4** 线会话里的 `Line:` 行是否需要同时显示线的「声明分支」（需要 manifest 里多一张 `lines.<line>.branches` 表，与 `lines.conf` 重复）？**推荐不要**——注入只说实测分支，漂移由 `status` 报。
- **Q5** 是否要在 P0 就把 `spec/lines/<line>` 的**内容**纳入 `nonllis-before-dev` 的必读清单（现在只列路径指针）？
- **Q6** Trellis 旧任务（`.trellis/tasks/lines/hy/*` 三个 in_progress）要不要人工搬进 `.nonllis`？本计划默认不搬（D8）。

### 范围外（记下不顺手改）

- biohub-platform 仓库的任何文件（`scripts/twt.sh`、`.trellis/`、`AGENTS.md`、`.gitignore`）。
- 单仓 worktree 语义（`worktree.ts` 的 rename / 脏口径 / 守卫）。
- Trellis `.trellis` 数据的自动迁移。
- `task.json` 既有 8 字段的顺序与含义。