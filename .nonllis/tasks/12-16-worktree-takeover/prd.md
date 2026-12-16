# nonllis_worktree 接管项目 worktree 管理并增强 spec/工作流注入

## Goal

把 non-erp / biohub-platform 各自脚本承担的 worktree 编排（端口与环境装配、步骤编排、多成员仓任务树）收进 `nonllis_worktree`（声明式配置 + 内建编排），并让每轮注入直接告诉模型「本 worktree 环境怎么用、该读哪些 spec」。

## 现状（已确认事实）

### non-erp（单仓，`.nonllis/worktree.json` `create:"hook"`）

- `scripts/workflow/wt_up.py`（775 行）：`git worktree add ../non-erp-wt/{slug} -b feat/{slug}` → 四源核对分配 slot（PG=5432+N / API=8080+N / Web=8088+N / vite=5173+N）→ 生成 `deploy/.env`（含 DB_PLATFORM / GOPROXY 继承）→ docker compose up db → migrate + seed → `pnpm install --frozen-lockfile` → `non-erp-wt/non-ui-kit` shim 符号链接。
- `scripts/workflow/wt_merge.py`（442 行）：L3 门禁核对、main 同步、`git merge --no-ff`、依赖对齐。
- `scripts/workflow/wt_down.py`（451 行）：slot/容器/卷推导与清理、残留进程 kill、`git worktree remove` + `git branch -d`。
- 这些脚本经 `worktree.json` 的 `hooks.up/merge/down` 由 `nonllis_worktree` 调用（`extensions/nonllis/worktree.ts` `runHook`，argv 数组、cwd=主 checkout、默认 timeout 600s、输出各截尾 4KB）。

### biohub-platform（polyrepo：纪律根 + 2 成员仓 backend/frontend + 6 条客户线）

- `scripts/line.sh`（1893 行）：管理每线一份常驻检出 `lines/<line>/{backend,frontend}`（`git worktree`，宿主是主检出 `backend/`、`frontend/` 的 `.git`）。
- `scripts/twt.sh`（871 行）：任务树 `lines/<line>/wt/<task-short>/{backend,frontend}`，两仓同名分支 `wt/<line>/<task-short>`，基底是 `lines.conf` 声明的 `backend_branch` / `frontend_branch`（= 该线常驻检出当前分支）；写 `task.json` 的 `branch` / `base_branch` / `worktree_path` / `meta.twt`；`merge` 逐仓 `--no-ff` 合回线分支并清理。
- `.nonllis/workflow.local.md` 明确写「`nonllis_worktree` 在本仓库尚不可用（P0 只做只读视图，它只操作根仓）：任务树一律走 `twt.sh`」。
- `nonllis_worktree` 当前是单仓模型：`actionUp/Merge/Down` 只操作 `ws.repoRoot` 一个 git 仓、一条分支；`task.json.worktree_path` 只被注入读取（`context.ts` 的 `Code root:` 行），没有工具写入。

### 注入现状（`extensions/nonllis/context.ts`）

- startup 段：`Checkout:` / `Line:` / `Repo <id>:` / `Journal:` / `Spec index: .nonllis/spec/index.md` / `Spec layers: …` / `Workflow:`。
- state 段：`Status:` / `Task:` / `Code root:` / `Tier:` / `Others:` / `Artifacts:` / `Next:` + `workflow.md` 的 `[workflow-state:<status>]` 块 + `workflow.local.md` 全文。
- spec 只注入**指针行**，不按任务路由；worktree 环境信息（slot/端口/命令）没有任何注入位。

## 范围

- 只改 nonllis 包（`extensions/nonllis/`、`.nonllis/spec/`、`workflow.md`、`test/`）。
- 向后兼容：现有 `create:"hook"` 配置行为不变（既有 worktree 用例逐条仍绿）。
- non-erp / biohub-platform 的配置与脚本迁移**另开任务**（各自仓库）。

## Requirements

### R1 声明式配置（`worktree.json` 扩展，`extensions/nonllis/worktree-config.ts`）

- 新增可选字段：
  - `members: string[]` —— polyrepo 任务树的成员仓 id（非空才启用 polyrepo 模式；缺省 = 不启用）。
  - `slots: { range: [lo, hi], ports: Record<string, number>, project?: string, occupied?: { command: string[], timeout_seconds? } }` —— 端口组/slot 分配。
  - `env: Array<{ template, target, set?: Record<string,string>, inherit?: { from, keys: string[] } }>` —— 模板→目标渲染。
  - `steps: { up?: Step[], merge?: Step[], down?: Step[] }`，`Step = { name?: string, command: string[], cwd?: string, timeout_seconds? }`。
- 新增占位符：`{root}`（渲染后的 worktree 绝对路径）、`{line}`（polyrepo 线名）、`{slot}`、`{project}`、`{port.<name>}`（如 `{port.api}`）。
- 校验规则（错误文案为契约）：
  - 未知占位符仍拒（`port.<name>` 只接受 `slots.ports` 里声明的名字）。
  - 同一相位 `steps.<phase>` 与 `hooks.<phase>` 不能同时配置。
  - `root` 落在 repoRoot 之内：只在 `members` 非空（polyrepo）时放行；单仓维持「必须在主 checkout 之外」。
  - `env` 的 `template`/`target` 必须是相对路径（无绝对路径、无 `..`）。
  - `steps` 的 `command` 非空字符串数组；`cwd` 不得逃出该相位的根目录；`timeout_seconds` 1..3600，默认 600。

### R2 声明式装配（`up` / `merge` / `down`）

- `slots` 分配：从 `range` 最小端起找第一个空 slot；占用来源：
  1. 其他 worktree 的 `env` 目标文件（按 `set` 里值为 `{port.<group>}` 的键读出端口，`slot = port - ports[group]`，落在 range 内即占用）；
  2. 本机端口监听探测（对候选 slot 的每个端口做 TCP bind 测试，占用则跳过）；
  3. 可选的 `occupied.command`（在 main checkout 跑，stdout 每行/空格分隔的整数 slot 号即占用；非零退出 → 失败关闭）。
- `env` 渲染：按序对每条 env：读 `<worktree>/<template>` → 对 `set` 的每个键替换已存在的 `KEY=` 行（不存在则末尾追加）→ `inherit` 从 main checkout 的 `<from>` 读 `keys` 列出的键（`set` 优先于 `inherit`）→ 写 `<worktree>/<target>`；目标已存在则拒绝（防覆盖手改）。
- `steps`：`up` 在 worktree 建好之后、搬任务目录之前执行（cwd 相对 worktree 根，默认 `.`）；`merge` 在内建 `git merge` 之前执行（门禁；cwd 相对 main checkout）；`down` 在拆 worktree 之前执行（cwd 相对 worktree 根）。任一失败即停并回传输出尾部（与 hook 报告同形）。
- `down` 在 `create:"nonllis"` 下：任务分支已完整合入基线 → `git branch -d` 删除；未合入 → 保留并报告；`force: true` → `git branch -D`。`create:"hook"` 维持现状（分支归 hook 管，nonllis 只报告）。
- `create:"hook"` 全链路行为逐字节不变（既有测试是护栏）。

### R3 polyrepo 任务树（`members` 非空时）

- `up`：
  - 线名取自 `task.json.line`，否则从任务目录路径（`.nonllis/tasks/lines/<line>/<task>`）推导；取不到 → 报错。
  - 每个成员仓建一个 worktree：路径 `<root>/<repo.path>`，分支同名（模板渲染，如 `wt/{line}/{slug}`）；基底 = 该线常驻检出 `lines/<line>/<repo.path>` 的当前分支（detached/缺失 → 报错）。
  - 任务目录**不搬**（留在纪律根）；不写指针移动。
  - 写 `task.json`：`branch`、`worktree_path`（相对纪律根，posix）、`base_branch`（首个成员基底，兼容旧口径）、`worktree_bases`（`{ repoId: base }`）。
  - 中途失败回滚已建成员（`worktree remove --force` + `branch -D` + 清目录）。
- `merge`：逐成员仓把任务分支 `--no-ff` 合入其基底分支（在该线常驻检出里执行）；冲突立即 `merge --abort` 并报告；不搬任务目录（本来就在纪律根）。
- `down`：逐成员仓拆 worktree（守卫同单仓：脏 / in_progress 拒，`force` 放行）；清 `task.json.worktree_path` 与 `worktree_bases`（`branch` 保留为历史）。
- `status`：列出成员仓 worktree、检查（分支一致性、未提交、已合入）与 anomalies。

### R4 worktree 状态文件与 `Worktree env:` 注入

- 声明式 `up` 成功后写 `<repoRoot>/.nonllis/RUNTIME/worktrees/<task>.json`：`{ task, slug, path, branch, slot?, ports?, project?, env? }`（path 相对 repoRoot）；`create:"hook"` 模式下由 hook 自行写入（文档化契约，nonllis 只读）。
- state 段在 `Code root:` 之后注入一行 `Worktree env:`（字段固定顺序 `slot=` `ports=name:port,...` `project=` `env=...`；无任何字段则不出行）。
- `down` 成功后删状态文件；`status` 报告状态文件指向缺失 worktree 的 anomaly。

### R5 `Specs to read:` 注入

- 采集改动文件（每个代码根）：`git status --porcelain` 的路径 ∪ 分支相对基线的 `git diff --name-only <base>...HEAD`（base = `worktree_bases[id]` → `base_branch` → `main` → `master`，取第一个存在的）。
- 代码根：单仓 = 任务根所在 checkout（分支作用域，spec 读那边）；polyrepo = `task.json.worktree_path` 可信时 `<纪律根>/<worktree_path>/<repo.path>`，否则 `ws.repos` 的根，外加纪律根自身。
- 扫描 `<spec 根>/.nonllis/spec/**/*.md` 的 front matter `applies-to`（精确路径 / 目录前缀 / 简单 `*` `**` glob），命中任一改动文件即列入。
- state 段注入 `Specs to read: <路径列表>`（相对 spec 根，排序，上限 6 条 + `+N more`）；零命中不出行。

### R6 兼容与回归护栏

- 既有 `create:"hook"` 与无 `slots/env/steps/members` 配置的 `create:"nonllis"`：除 R2 的分支保险丝（仅限声明式）外行为不变；无新数据时 state 段注入字节与改造前一致。
- 注入稳定性：同一盘上状态两次构造字节一致（无时间戳/随机值）。
- spec 健康度守卫（`test/unit/docs.test.ts`）全绿：新 spec 已登记、行数不超 `max-lines`、`applies-to` 指向真实路径。

## Acceptance Criteria

- [ ] `worktree.json` 新字段校验矩阵有单测：`steps`/`hooks` 互斥、未知占位符（含未知 `{port.x}`）、polyrepo `root` 放行与单仓拒绝、env 路径穿越拒绝、step `cwd` 逃逸拒绝
- [ ] 声明式 up/merge/down 真 git 端到端：slot 分配（其他 worktree env 占用 + 端口占用 + `occupied.command`）、env 渲染（set/inherit/目标存在拒绝）、步骤失败即停、down 分支保险丝（已合流删 / 未合流留 / force 删）
- [ ] polyrepo 任务树端到端（`test/fixtures/polyrepo.ts`）：up 建两成员仓 worktree + `task.json` 绑定（branch/worktree_path/base_branch/worktree_bases）+ 任务目录不动；merge 合入线分支；down 拆除并清 worktree_path
- [ ] 注入：`Worktree env:` 与 `Specs to read:` 有测试（含零命中不出行、上限与 `+N more`）；无数据时注入字节与改造前逐字节一致
- [ ] `create:"hook"` 既有用例全部通过（向后兼容）
- [ ] `npm test`、`npm run typecheck` 全绿；`docs.test.ts` 的 spec 健康度断言通过

## Plan（可选）

（large 档；每片 ≤45 分钟，细节见 design.md §8）

| # | 切片 | 验证命令 |
|---|---|---|
| S1 | `worktree-config.ts` schema 扩展 + 校验矩阵 | `npx vitest run test/unit/worktree-config.test.ts && npx tsc --noEmit` |
| S2 | 新增 `provision.ts`（slot/env/steps/状态文件）+ 单测 | `npx vitest run test/unit/provision.test.ts` |
| S3 | `worktree.ts` 单仓声明式 up/merge/down | `npx vitest run test/unit/worktree.test.ts` |
| S4 | `worktree.ts` polyrepo 任务树 up/merge/down/status | `npx vitest run test/unit/worktree.test.ts` |
| S5 | 新增 `spec-routing.ts` + 单测 | `npx vitest run test/unit/spec-routing.test.ts` |
| S6 | `context.ts` + `index.ts` 注入两行 + 测试 | `npx vitest run test/unit/context.test.ts test/unit/index.test.ts` |
| S7 | spec 文档（拆 `worktree.md`、登记 index.md、workflow.md）+ 全量 | `npm test && npm run typecheck` |

## Decisions（可选）

- 2026-12-16：接管形态取「通用编排内建 + 声明式步骤」（Q1=A）；polyrepo 只做任务树、常驻线检出仍归项目（Q2=A）；注入做 `Specs to read:`（Q3=A）与 `Worktree env:`（Q4=A）；只改 nonllis 包、保持 `create:"hook"` 兼容（Q5=A）。
- 2026-12-16：slot 占用探测的通用源（其他 worktree env + 端口 bind）内建；docker 容器/卷这类项目语义留给 `slots.occupied.command` 声明——nonllis 不猜项目语义。
- 2026-12-16：polyrepo 基底取「线常驻检出当前分支」而不是复制 `lines.conf`——避免同一事实两处维护（`lines.conf` 的 `backend_branch`/`frontend_branch` 与线检出实际分支本就由 `line.sh` 对齐）。
