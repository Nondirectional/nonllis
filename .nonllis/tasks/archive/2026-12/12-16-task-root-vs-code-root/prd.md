# 任务根与代码根分离：worktree 下会话 cwd 不随任务树迁移

Tier: large

## Goal

让 nonllis 把「任务工件在哪（任务根）」和「代码在哪（代码根）」当成两个独立的坐标，而不是都等同于会话 cwd；由此 (a) 单仓 worktree 项目（non-erp）`up` 之后不必新开会话就能继续工作，(b) polyrepo 任务树项目（biohub-platform）`twt.sh` 写进 task.json 的绑定不再被 nonllis 抹掉、并自动进入注入与派发。

## 背景与已确认事实

### 平台约束（pi）

- 会话 cwd 在构造时定死、无 setter：`agent-session.js:226` `this._cwd = config.cwd`；内置 read/edit/bash 工具全部绑定该 cwd（`agent-session.js:3113` `createAllToolDefinitions(this._cwd, …)`）；bash 工具参数只有 `{command, timeout}`（`bash.js:199`）。
- `newSession` / `fork` / `switchSession` 都用 `this.cwd`，不接受目标 cwd（`agent-session-runtime.js:174/182`）。
- 结论：**「会话 cwd」与「会话」是同一个东西**。nonllis 不能、也不应该试图在一个会话里切 cwd；能做的是让 nonllis 的所有任务级解析**不再假设 任务根 == 代码根 == 会话 cwd**。

### nonllis 现状

- `activeWs` 在 `session_start` 一次性解析（`index.ts:390-405`），所有工具复用；`ws.checkoutRoot` 来自 `ctx.cwd`。
- `up` 结束时 `clearOwnPointer`（`worktree.ts:465-466`）并提示新开会话（`worktree.ts:472`）。
- 主仓会话里对 worktree 内任务调 `start` 会走收养路径并写 `checkout: ../x-wt/slug` 的指针（`tasks.ts:899-931`），但 read/edit/bash 仍落主仓——「假收养」，无守卫拦截。
- `readTaskJson` 只挑已知键（`tasks.ts:172-198`），`writeTaskJson` 按固定顺序重建对象（`tasks.ts:125-148`）：**task.json 里任何非 nonllis 字段在 start/finish/archive 时被静默丢弃**。
- 注入层已能把任务目录与 cwd 分开显示：`Task:` 行带 `(in worktree <rel>)` / `(in the main checkout)`（`context.ts:165-190`）。

### biohub-platform 现状

- polyrepo：根仓（`.nonllis/`，永在 main）+ backend / frontend 两个独立 git；`repos.json` 有 `lines` 段，任务目录 `.nonllis/tasks/lines/<line>/`。
- `scripts/twt.sh open` 在 `lines/<line>/wt/<task>/{backend,frontend}` 开成员仓 worktree，**任务目录与根仓不动**，并向 task.json 写入 `branch` / `base_branch` / `worktree_path`（相对平台根，如 `lines/hy/wt/foo-bar`）/ `meta.twt {line, backend_base, frontend_base}`；`merge` / `status` / `close` 都读这些字段（`twt.sh:519-537, 677-688`）。
- `workflow.local.md` 明确：`nonllis_worktree` 在本仓库不可用（只操作根仓）；派发 worker 时主会话**手工**在 `Active task:` 后加一行 `Code root: <纪律根>/lines/<line>/<repoId>`。
- 线身份由 cwd 推断（`Line: hy (from cwd)`），会话从 `lines/<line>/` 启动；会话 cwd 在任务树生命周期内**不变**——这正是 non-erp 缺的形态。

### 两个模型

| | A. 纪律根 worktree（non-erp） | B. 任务树（biohub-platform） |
|---|---|---|
| 仓库 | 单仓 | polyrepo，成员仓各有 git |
| 进 worktree 的东西 | 整仓（含 `.nonllis/tasks/<name>`，rename 过去） | 只有成员仓检出；任务目录留在根仓 |
| 会话 cwd | 当前设计要求搬到 worktree | 不变（`lines/<line>/`） |
| 谁创建 worktree | `nonllis_worktree up`（hook `wt_up.py` 管 slot/端口） | `scripts/twt.sh open`（nonllis 不参与） |
| 代码根 | `<worktree 绝对路径>` | `<纪律根>/<task.json.worktree_path>/<repoId>` |
| 任务根 | `<worktree>/.nonllis/tasks/<name>` | `<纪律根>/.nonllis/tasks/lines/<line>/<name>` |

## Requirements

### R1 task.json 保留非 nonllis 字段（修 bug，两个模型都依赖）

- `readTaskJson` 读入并保留未知顶层键与嵌套对象（原样作为 `extra`），`writeTaskJson` 在固定字段之后按原键名原顺序写回。
- 已知可选字段（`line` / `tier` / `tier_base` / `commit_plan`）行为不变。
- 验收锚点：biohub 一个带 `worktree_path` / `meta.twt` 的 task.json，经 nonllis `start`（收养路径）→ `finish` → `archive` 后这些键仍在；`twt.sh merge` 能读到 `meta.twt.line`。

### R2 指针的 `checkout` 升级为任务根的权威来源

- `readOwnPointer` / `readActiveTask` 已按 `own.checkout` 探测（`tasks.ts:245-248`）；补齐：指针 `checkout` 指向 linked worktree 且目录存在时，`ActiveTask.dir` 解析到 worktree 内的任务目录，`status` 不再是 stale。
- `nonllis_worktree up` 成功后**不再 `clearOwnPointer`**，改为 `writeOwnPointer(ws, name, branch, "../<wt>/<slug>")`——本会话继续持有该任务，`Task:` 行显示 `(in worktree ../non-erp-wt/<slug>)`。
- 注入新增一行 `Code root: <绝对路径>`（仅当任务根 ≠ 会话 cwd 所在 checkout，或 task.json 带 `worktree_path` 时出现；单仓无 worktree 时注入字节不变）。

### R3 主仓会话里的假收养防呆

- `actionStart` 命中 `located.checkout !== checkoutRelPath(ws)`（任务在别的 checkout）且 `ws.isWorktree === false` 时，仍然收养（R2 的目标就是允许这个），但返回文本必须带 `Code root:` 行和一句纪律说明：「本会话 cwd 固定在主 checkout；所有文件操作用绝对路径落到 Code root；`git` 操作用 `git -C <Code root>`」。
- 去掉 `worktree.ts:472` 的 `start a session there` 提示，改为给出 `Code root` 与「新开会话是可选项（想要独立上下文时用 `cd <wt> && pi`）」。

### R4 polyrepo 任务树（模型 B）只读接入

- 注入层与 `before-dev` 的派发说明读取 `task.json.worktree_path`：`Code root:` 行按成员仓给出（`backend: <纪律根>/<worktree_path>/backend`、`frontend: …/frontend`），替代 `workflow.local.md` 里「主会话手工加一行」的做法。
- `worktree_path` 为空/null 时不出现该行，polyrepo 既有注入字节不变。
- `nonllis_worktree up/merge/down` 继续拒绝 polyrepo（现状），不在本任务实现 `twt.sh` 的等价物。

### R5 spec 与 workflow 同步

- `.nonllis/spec/worktree.md`：新增「任务根 vs 代码根」节与错误矩阵行（主仓会话收养 worktree 任务 → 允许，注入 `Code root`）。
- `workflow.md` 第 6/7 条与 Tier 节末段的「worktree 里 finish 意味着…」改写为新语义；`nonllis_worktree` 工具描述（`index.ts:325-327`）同步。
- `skills/nonllis-before-dev/SKILL.md:68` 的 polyrepo 派发段改为「注入有 `Code root:` 行就直接用，没有再按旧规则推」。
- `skills/nonllis-before-dev/SKILL.md:66/70/72`：worktree 判据从「`Checkout:` 行不是 main」改为「`Task:` 行带 `(in worktree …)` / 注入有 `Code root:`」；`up` 不再「清掉本会话指针」的描述同步。

### R6 spec 读写按任务根解析（非会话 cwd）

- `skills/nonllis-before-dev`、`skills/nonllis-update-spec`、`skills/nonllis-check` 里 spec 路径（`.nonllis/spec/...`）的口径按项目形态分开：
  - **单仓（含 worktree）**：spec 是分支作用域，权威副本在**任务根所在 checkout**（`Code root` 指向的 checkout）。注入有 `Code root:` 行时，读/写 spec 一律用绝对路径 `<Code root>/.nonllis/spec/...`，不能用相对 cwd 的 `.nonllis/spec/...`（主仓会话 cwd 在主仓，相对路径会读错/写错到 main）。
  - **polyrepo**：spec 恒在纪律根 `.nonllis/spec/{shared,lines/<line>}`，不随成员仓任务树移动；`Code root:` 只是成员仓代码落点，不含 spec。
- 单仓无 worktree 时行为不变（既有路径写法不改）。


## Acceptance Criteria

- [x] `test/unit/tasks.test.ts`：带 `worktree_path` + `meta.twt` 的 task.json 经 `start`（收养）/ `finish` 后字段逐字节保留；旧 task.json（无额外键）写盘字节与现在完全一致。
- [x] `test/unit/worktree.test.ts`（真 `git worktree` 夹具）：`up` 之后本会话指针仍指向该任务且 `checkout` 为 worktree 相对路径；同一会话 `readActiveTask` 得到 `stale:false`、`dir` 在 worktree 内。
- [x] `test/unit/context.test.ts`：任务在 worktree 时 state 段出现 `Code root: <wt 绝对路径>`；任务在主 checkout 且无 `worktree_path` 时 state 段字节与现在一致（既有完整快照不变）。
- [x] 主仓会话对 worktree 内 in_progress 任务 `start` → `Adopted` / 幂等 `Started`，返回文本含 `Code root:` 与绝对路径纪律说明；不再出现「start a session there」。
- [x] polyrepo 夹具（`test/fixtures/polyrepo.ts`）：task.json 带 `worktree_path: "lines/hy/wt/foo"` 时注入 `Code root:` 行按成员仓列出；不带时注入不变。
- [x] skills 口径（R6）：before-dev / update-spec / check 在注入有 `Code root:` 时用 `<Code root>/.nonllis/spec/...` 绝对路径读/写 spec；polyrepo 仍指纪律根；无 `Code root:` 时原文不变。
- [x] `npm test` 全绿；`.nonllis/spec/index.md` 路由与 `test/unit/docs.test.ts` 锚点一致。
- [x] 现场验证：non-erp 主仓会话对真实任务 `12-16-customer-excel-import` 收养 → 注入显示 `Code root`（非破坏性，验证后清理临时指针、任务未动）；完整 `up → 收养 → 绝对路径改文件 → commit → merge → archive` 单会话链路在隔离临时仓（真 git）跑通。

## Plan

每单元 ≤45 分钟，按顺序执行；每单元结束跑对应验证命令再进入下一单元。

| # | 单元 | 改动点 | 验证命令 |
|---|---|---|---|
| S1 | R1 task.json extra 透传（biohub 止血） | `tasks.ts`：`TaskJson.extra`、`readTaskJson` 收集未知顶层键（原顺序）、`writeTaskJson` 末尾按原键名写回；`tasks.test.ts` 新增有/无 extra 往返字节用例 | `npx vitest run test/unit/tasks.test.ts` |
| S2 | R2 `up` 后指针指向 worktree | `worktree.ts` actionUp 末尾：`writeOwnPointer(ws, name, plan.branch, relativeCheckout(ws.repoRoot, plan.path))` 替代 `clearOwnPointer`；`Next:` 文案改 Code root + 可选新会话；`worktree.test.ts` 新增 up 后 `readOwnPointer`/`readActiveTask` 非 stale 用例 | `npx vitest run test/unit/worktree.test.ts` |
| S3 | R2/R4 注入 `Code root:` 行 | `context.ts`：单仓任务在别的 checkout → `Code root: <abs>`；polyrepo `task.json.extra.worktree_path` 非空 → `Code root: backend=<abs>, frontend=<abs>`（含 `..`/绝对路径不出现）；`workspace.ts` 新增纯函数；`context.test.ts` 新增用例 + 既有快照不动 | `npx vitest run test/unit/context.test.ts` |
| S4 | R3 收养返回文本 + 工具描述 | `tasks.ts` 收养分支：`located.checkout !== checkoutRelPath(ws)` 时追加 `Code root:` 行与绝对路径纪律说明；`index.ts` `nonllis_worktree` 工具 description/promptGuidelines 去掉「start a session in the new worktree」改为 Code root 语义；`tasks.test.ts` 用例 | `npx vitest run test/unit/tasks.test.ts test/unit/index.test.ts` |
| S5 | R5/R6 spec / workflow / skill 同步 | `.nonllis/spec/worktree.md` 新增「任务根 vs 代码根」节 + 错误矩阵行；`workflow.md` 第 6/7 条与 Tier 段末句；`skills/nonllis-before-dev/SKILL.md:66/68/70/72`；`skills/nonllis-update-spec/SKILL.md:22` 与 `skills/nonllis-check/SKILL.md:52` 的 spec 路径按 Code root / 纪律根分口径（R6）；检查 `max-lines: 160` | `npm test`（含 `test/spec.test.ts`） |
| S6 | 现场验证（D5） | biohub：带 `worktree_path`/`meta.twt` 的 task.json 经 `start` 收养后 `jq` 仍在；non-erp：单会话 `up → start（收养）→ 派 worker 绝对路径改一处 → merge` | `jq '.meta.twt.line' <task.json>`；non-erp 现场走完一遍 |

## Decisions

- **D1（Q1-A）task.json 未知字段原样透传**：nonllis 只「拥有」固定 10 个字段 + 4 个已知可选字段；其余顶层键（含嵌套对象）读写都保留，固定字段顺序不变、额外键按原键名原顺序跟在后面。twt.sh 等项目脚本再加字段不需要改 nonllis。
- **D2（Q2-A）`up` 后本会话指针改为指向 worktree**：`writeOwnPointer(ws, name, branch, "../<wt>/<slug>")` 替代 `clearOwnPointer`；主仓会话继续持有任务，注入显示 `(in worktree …)` + `Code root:`。新开会话降级为可选项。
- **D3（Q3-A）主仓会话操作 worktree 任务只提示不拦**：三处提示——`Adopted` 返回文本、注入 `Code root:` 行、before-dev 派发说明——写清绝对路径纪律；不加 `status` anomaly。理由：pi 下无法机器拦截内置工具的落点，守卫只能靠可见性；`archive` 的 commit 核对是最后一道防线。
- **D4（Q4-A）polyrepo `Code root:` 一行汇总**：`Code root: backend=<abs>, frontend=<abs>`，按 manifest 顺序；`worktree_path` 为空/null 时整行不出现，polyrepo 既有注入字节不变。
- **D5（Q5-A）non-erp 现场验证纳入本任务**：实现完成后在 non-erp 主仓会话里对真实任务 `up → start（收养）→ 派 worker 用绝对路径改一处 → merge`，全程单会话；结果写进 journal 的 tests。
- **D6 档位 large**：触及 `tasks.ts` / `pointers.ts` / `worktree.ts` / `context.ts` + spec/workflow/skill 五处，且改了两个数据契约（task.json 读写、指针 checkout 语义）；按 ≤45 分钟切片。
