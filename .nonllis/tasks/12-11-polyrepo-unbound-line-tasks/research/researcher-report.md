调研完成。以下按 A–H 汇报全部事实（均为只读核查，未改任何文件）。

# A. `taskRootsFor` / `taskDirsFor` 的所有调用方

实现本体：`extensions/nonllis/tasks.ts:252-263`（`taskRootsFor`）、`tasks.ts:265-268`（`taskDirsFor`）。无线（`ws.line` 为 null/undefined）时只返回 `[{root: <checkoutRoot>/.nonllis/tasks, rel: "tasks", line: null}]`（`tasks.ts:262`）。

| # | 调用点 | 所在函数 | 用返回值做什么 |
|---|---|---|---|
| 1 | `tasks.ts:206-209` | `readActiveTask` | 把每个候选根映射成 `{dir, line}` 候选目录，取第一个 `existsSync` 命中（`tasks.ts:225`），命中根的 `line` 写进 `ActiveTask.line`（`tasks.ts:236`） |
| 2 | `tasks.ts:296` | `pointerTargetExists`（doctor 专用，285-299） | `taskDirsFor(ws, task)` 作为候选序第 ② 组，任一存在即不报 `pointer target missing` |
| 3 | `tasks.ts:324` | `findTaskDir`（322-345） | 遍历候选根探测同名目录；**≥2 处目录存在即返回 conflict**（不论 task.json 可读性，`tasks.ts:331-335`） |
| 4 | `tasks.ts:453` | `buildDirName`（445-484） | 取全部候选根做 create 查重（`exists()` 对每个 root `existsSync`） |
| 5 | `tasks.ts:540` | `locateTaskDir`（528-561） | conflict 分支里 `taskDirsFor(ws, name)[0]` 作为返回的 `dir` —— **取 `[0]`** |
| 6 | `tasks.ts:573-574` | `actionCreate`（566-631） | `roots = taskRootsFor(ws); first = roots[0]` —— **取 `[0]` 作为唯一写入根**（`tasks.ts:583`），返回文本 `Created .nonllis/${first.rel}/${name}`（625） |
| 7 | `tasks.ts:978-981` | `collectWorkspaceTasks`（975-993） | 遍历候选根收集 list/status 条目；`isFlatRoot = ws.line !== undefined && candidate.rel === "tasks"` 决定是否跳过 `lines` 容器（980） |
| 8 | `journal.ts:484-487` | `resolveTaskDir`（journal.ts:483-497） | 遍历候选根找活任务目录，找不到再扫 archive |

**假设"无线 ⇒ 恰好 1 个候选根"的调用点（改后必碰）**：
- `tasks.ts:1055-1061`（`actionList`）：注释明确写死不变式"duplicates 非空 ⇒ 候选根有两个 ⇒ ws.line 必是字符串"，文案 `` `duplicate task dir: ${name} in tasks/lines/${ws.line!} and tasks` `` 用了非空断言 `ws.line!`（1061）。
- `tasks.ts:1359-1363`（`actionStatus`）：同样的 `ws.line!` 非空断言（1362）。
- `tasks.ts:980`（`collectWorkspaceTasks`）：`isFlatRoot` 依赖 `ws.line !== undefined` —— 无线（null）时为 false。
- `tasks.ts:574`（`actionCreate`）：`roots[0]` 即写入根。
- `tasks.ts:540`（`locateTaskDir`）：conflict 时 `dir` 取 `taskDirsFor(...)[0]`。
- `tasks.ts:456`（`buildDirName`）：跳过 `lines` 容器的条件 `name === "lines" && ws.line !== undefined`。

没有调用方用 `candidate.rel === "tasks"` 判断"是否为平铺根"除 `collectWorkspaceTasks:980` 外——再无别处。

# B. `tasks.ts` 中其他"无线 → 只看平铺"的分支

1. **`readActiveTask`（192-237）**：候选序 = ① `taskRootsFor(ws)` 全部根（206）；② 指针带 line 且 ≠ `ws.line` → 该线目录（210-213）；③ 指针 checkout、repoRoot 平铺（217-222）。当前无线时 ① 只有平铺，② 因 `"yt" !== null` 成立仍会追加线候选（210 条件只要求 `typeof own.line === "string" && own.line !== ws.line`）。若 `taskRootsFor` 无线时返回多根：① 变成 [平铺, lines/l1, lines/l2...]，同名目录**静默取第一个存在的**（225），不报 conflict；与 `findTaskDir` 的 conflict 口径不一致（这一点在有线时已存在，多根无线后会首次在未定线会话里可触发）。
2. **`pointerTargetExists`（285-299）**：`ws.repos === undefined` 走旧单仓拼法（290），否则候选 = 指针线目录（293-295）+ `taskDirsFor`（296）+ 旧拼法（297）。多根后候选更多，只会减少误报，无风险点。
3. **`locateTaskDir`（528-561）**：here 用 `findTaskDir`（533）；conflict 时 `dir = taskDirsFor(ws,name)[0]`（540）；worktree 扫描仍用单仓拼法 `taskDir(entry.path, name)`（548-560）。无线多根后：conflict 的 `dir` 取决于根顺序；若平铺排第一，`dir` 是平铺那份（当前有线时是线目录那份，见测试 1095-1121）。
4. **`actionList` 的 `isFlatRoot`/文案（1013-1090）**：`tasksRoot` 存在性检查只看平铺（1014-1020）——无线多根不影响它；`collectWorkspaceTasks` 的 `isFlatRoot`（980）在无线 polyrepo 下**不会跳过 `tasks/lines` 容器** → list 会把容器目录当 broken 任务列出（`readTasksInDir` 926-948 对无 task.json 的目录产 `broken` 条目）；duplicates 文案 `ws.line!`（1061）无线时输出 `tasks/lines/null`。
5. **`actionArchive` 的 `located.checkout !== "."`（832-840）**：`locateTaskDir` 对"本 checkout 命中"返回 `checkout = checkoutRelPath(ws)`（541/549）；未定线会话在纪律根时 `checkoutRoot === repoRoot` → `checkoutRelPath` 为 `"."`（workspace.ts:265-267 + relativeCheckout 253-256）→ 判定通过，`renameSync(dir, dest)`（864-866）把 `tasks/lines/<line>/<name>` 移到 `tasks/archive/YYYY-MM/<name>`，同盘原子。**若未定线会话的 checkoutRoot 是 worktree，则更早在 810-818 被 worktree 守卫拦下**，与线无关。
6. **`readCheckoutTasks`（966-968）**：硬编码只读平铺 `<root>/.nonllis/tasks` 且 `skipLines=false`，**不经 `taskRootsFor`**；仅被 `actionList` 的 worktree 段（1075）与 `actionStatus` 的单仓分支（1247）调用 → 本任务改动不影响它。⚠️ 注意 spec/polyrepo.md:164 说 "`readCheckoutTasks` 跳过 lines 容器"与实现不符（真正跳过的是 `collectWorkspaceTasks`→`readTasksInDir`），属既有文档漂移。
7. **`buildDirName`（445-484）**：查重范围 = 全部候选根（453）；`lines` 跳过条件 `ws.line !== undefined`（456）。无线 polyrepo 多根后：查重跨平铺+所有线目录；slug 恰为 `lines` 时不跳过容器。
8. **`actionStart`（649-776）/`actionFinish`（778-806）**：都经 `locateTaskDir`/`findTaskDir`，本身无"只看平铺"的独立分支；not-found 文案在 666-668 / 831-834。
9. **`actionStatus`（1219-1458）**：`isPoly = ws.repos !== undefined`（1233）短路一切；polyrepo 分支走 `collectWorkspaceTasks`（1287）；duplicates anomaly `ws.line!`（1362）。
10. **`actionCreate`（566-631）**：见 H。
11. **`relCwd`（353-365）**：未定线会话在纪律根时 `rel === ""` → 返回 null → 指针 `cwd: null`，合法。

# C. 测试里钉死"无线只看平铺"的用例

`test/unit/tasks.test.ts` describe **"polyrepo：任务根"（851-1218，`skipIf` 无 git 跳过）**，`polyWs` 助手默认 `line: "hy"`（862-875）：

- **it "无线（line:null，有 manifest）create → 目录在 tasks/…"（923-937）**：断言 `line:null` 的 ws 下 create 落平铺 `tasks/`、返回文本 `Created .nonllis/tasks/<name>`（930）、task.json 无 `line` 键（933）、指针 `line === null`（936）。**改动后**：若新根追加在平铺之后（`roots[0]` 仍是平铺），此用例全绿可保持；若线目录排在平铺前，全部断言崩。
- **it "buildDirName（经 create 间接验证）…"（1200-1217）**：**1216 行是唯一直接钉死候选序的断言**：`expect(taskRootsFor(polyWs(fx, { line: null })).map((r) => r.rel)).toEqual(["tasks"])` —— 改动后必须改成新期望（如 `["tasks", "tasks/lines/hy", "tasks/lines/yt"]` 视实现而定）；1215 行（有线 → `["tasks/lines/hy","tasks"]`）应保持。
- 其余 polyrepo 用例（899、970、1024、1049、1095、1122、1159、1200、以及 doctor describe 1224-1464）全部用 `polyWs(fx)`（line:"hy"），**不受无线分支影响，应保持**。特别注意 1443（"指针 line:hy 但任务只在 tasks/lines/yt → 报 pointer target missing"）依赖有线候选序不变。
- **非 polyrepo describe（112-849）**：用 `wsFor = fallbackWorkspace`（43-45、53-58），`ws.line === undefined`（单仓）。若改动把"扫 tasks/lines"仅限 polyrepo（`ws.repos !== undefined`），这些用例（113 全链路、207 撞名去重、267 list、312 archive 失败路径等）不受影响、应逐字保持——它们同时是 prd R7"无 manifest 字节一致"回归锚点（tasks.test.ts:938-969 精确字节比对）。
- **测试里没有任何用例断言"未定线 start 线任务报 not found"**（全文 grep `not found in this checkout` 只命中实现 tasks.ts:667/832）——这条负向行为没有被钉死，改掉不需要动既有断言。

`test/unit/context.test.ts`：
- it "Line: 三态 + env 未配置"（548-570）：**563/568 两行钉死 `(none — …)` 文案**（见 G）。与 taskRootsFor 无关，不应改。
- it "Spec layers:…"（605-626）：620 行断言 line:null 无 Spec layers 行，与任务根无关。
- it "state 段：Task 尾注…"（665-688）：有线 ws + 平铺任务/成员仓任务，无未定线用例；**没有**"未定线会话看 tasks/lines 下任务"的注入用例。
- **index.test.ts 与 taskRootsFor 无关**（只有 findRoot 30-56 与 init repos/lines 参数 103-131）。

`test/unit/workspace.test.ts`：钉的是 `resolveLine` / `repoViewsFor` 的"无线"产出（429-430 cwd 在根/外→none；440-453 穿越路径；363 repoViewsFor 无线），这些是 `ws.line === null` 的**来源**，不涉任务根，应保持。

`test/unit/journal.test.ts`："polyrepo：journal 任务目录"（709-802）用 line:"hy" 的 ws（744-755），无未定线用例；改动后 journal 未定线能取到线任务属新增行为，无既有断言阻挡。

`test/fixtures/polyrepo.ts`：夹具建 `lines/hy`、`lines/yt`（`lineDir/lineRepo` 字段，86-90；`makePolyrepo` 搭建两线），线目录天然存在——未定线 `taskRootsFor` 扫 `tasks/lines/*` 时在夹具里会得到 hy、yt 两条（排序按 `readdirSync` 字母序）。

# D. spec 契约文件

`.nonllis/spec/polyrepo.md`：

- **156-164「任务目录契约」**，其中直接相关：
  - **:158**：候选序句「有线 → `[tasks/lines/<line>, tasks]`；**无线 → `[tasks]`**」——改后必须重写无线分支表述（多根及顺序）。
  - **:159**：「显式 name 的 start/finish/archive **只探当前线 + 平铺两个候选根**」及 duplicate 文案 `… in tasks/lines/<line> and tasks`（`<line>` 插值）——无线多根下"两个候选根"与文案插值都失真，需同步。
  - :160（archive 全局唯一）、:161（create 有线才写 line 字段）——不直接相关，但 :161 的"仅 polyrepo 且有线"边界在改动后仍是约束。
  - **:164**：「`lines` 目录名仅在 `ws.line !== undefined` 时跳过」——若无线也要跳过容器，此句要改；且此句中 "`readCheckoutTasks` 跳过" 与实现（tasks.ts:966-968 从不跳过）本就不一致。
- **166-176「指针契约」**：:170-172 readActiveTask 候选序三条——改动不改这三条本身，但 :170「当前线的候选根，含平铺」在未定线时含义变化，措辞需复核。
- **:198（doctor 段内）**：`pointer target missing` 候选序 ②「`taskDirsFor` 候选根（当前线目录 + 平铺）」——无线时 ② 变多根，需同步。
- **:224 错误矩阵**：「同名任务在两个候选根 → 拒绝/anomaly」——未定线多根下同名可跨多条线，句子粒度需复核。

`.nonllis/spec/index.md`：
- **:13**：索引行点名「任务根候选序」并要求改 Workspace/注入/任务根时必读 polyrepo.md。
- **:23**：polyrepo 改动时相关测试文件清单 + 「无 manifest 的回归锚点不能退化」。

其余 spec 文件（`worktree.md`）与 `taskRootsFor` 无关联（grep 无命中）。

# E. journal 与 worktree 的任务目录解析

**journal.ts**：
- import `taskRootsFor`（journal.ts:22）；`resolveTaskDir`（483-497）：先按 `taskRootsFor(ws)` 候选序扫活区（484-488），再扫 `tasks/archive/<YYYY-MM>/<name>`（490-496）。**复用 taskRootsFor**——改后未定线 journal 自动可见线任务，无需另改。
- 调用链：`runJournal` → `taskLineFallback`（504-525：显式 task 509、active 指针 520）与 Branch 行读取（627-629）。
- 未定线当前行为：`task` 参数指向 `tasks/lines/<l>/<name>` 时 resolveTaskDir 活区 miss、archive 也 miss → 返回 null → `Task directory not found: .nonllis/tasks/<name>`（journal.ts:510-512），Task 行退化为 title。

**worktree.ts**：**完全不复用 taskRootsFor/locateTaskDir**，全部单仓拼法 `<root>/.nonllis/tasks/<name>`（`TASK_PREFIX = ".nonllis/tasks/"`，worktree.ts:70；`taskDir` 来自 tasks.ts:240-241）：
- `taskCommitted`（108-113）、`uncommittedFiles`（116-141）、`resolveTaskName`（163-180，指针取名但不找目录）、`locateTaskJson`（302-311）、`listTaskNames`（399-406，列 `<checkout>/.nonllis/tasks` 一级，跳过 archive）、up 的源/目标目录（430、533）、down 守卫（628、805）、merge 回归判断（693）、status 双副本检查（937-940）与半装配检查（963）。
- 结论：polyrepo 下 `nonllis_worktree` 对 `tasks/lines/*` 全盲（up 会因 `sourceDir` 不存在而拒绝搬线任务；status 不列线任务）。这与 spec/polyrepo.md:206「`worktree.json` + `repos.json` 同时存在：P0 不处理编排，`nonllis_worktree` 行为不变」一致；**本次改动不影响它，也不会被它影响**。

# F. 指针读写

- `writeOwnPointer` 签名（pointers.ts:177-190）：`(ws, task, branch, checkoutOverride?, extra?: { line?: string | null; cwd?: string | null })`；`extra` 传入才写 `line`/`cwd` 两键（184），键序在既有 4 字段后。
- `readSessionPointer`（109-145）：`line` 读取在 **132**：`typeof obj.line === "string" || obj.line === null ? obj.line : null`（只挑已知键，字符串或 null 合法）；`cwd` 135-137（绝对路径/反斜杠/空串 → null）。`readOwnPointer` 152-171 把 session 来源的 line 原样带出（159）。
- **确认**：未定线（`ws.line === null`）会话对 `task.json.line === "yt"` 的任务调 `writeOwnPointer(ws, name, branch, checkout, { line: "yt", cwd })` **完全合法**——`extra.line` 不与 `ws.line` 做任何校验。且 `readActiveTask` 候选序第 2 条（tasks.ts:210-213）条件是 `typeof own.line === "string" && own.line !== "" && own.line !== ws.line`，`"yt" !== null` 成立 → 追加 `tasks/lines/yt/<task>` 候选（212）→ 能找到。既有测试 tasks.test.ts:1159-1197（ws.line:"hy" + 指针 line:"yt"）已验证同一路径。未定线会话 start 线任务后用这条路径，**无需改 pointers.ts**。（实际实现若统一走 `taskRootsFor` 多根，候选 ① 已含该目录，候选 ② 变成冗余但无害。）
- 附带：`clearOwnPointer` 墓碑在 polyrepo（`ws.line !== undefined`）时也写 `line: ws.line ?? null`（pointers.ts:210-214）——未定线会话 finish 后墓碑 `line: null`，合法。

# G. `Line:` 注入文案与 Task 尾注

- `formatLine`（context.ts:309-319）`(none)` 完整文案：
  - env 已配置：`` `Line: (none — start the session under ${linesDir}/ or set ${linesEnv})` `` → 实测夹具下为 `Line: (none — start the session under lines/ or set NONLLIS_LINE)`
  - env 未配置：`Line: (none — start the session under lines/)`
  - 测试断言：context.test.ts:561-570（describe "polyrepo：注入" 内 it "Line: 三态 + env 未配置"，548 起）。formatLine 只被 `buildStartupSection`（context.ts:396）消费。
- `buildStateSection` 的 `Task:` 尾注（context.ts:163-176）：`ws.repos !== undefined`（polyrepo，含未定线）时，`taskWhere = 任务目录落在 ws.repos 任一 repo.root 之下 ? " (in <repoId>)" : null`（169-175）；单仓才走 `(in worktree X)` / `(in the main checkout)`（176-182）。
- **位于 `tasks/lines/yt/<name>` 的任务在未定线会话里的显示**：`tasks/lines/yt/<name>` 不在任何成员仓检出（`<root>/backend`、`<root>/frontend` 或 `lines/<l>/<repo>`）之下 → `inRepo === undefined` → `taskWhere = null` → 显示为 `Task: <name> (<title>)`，**无任何尾注**（改动让 readActiveTask 找到该目录后才走到这段；前提是 taskDirPath 在 checkoutRoot 之下，163-165 的 `taskCheckoutRel` 因 startsWith 成立而為 null，polyrepo 分支也不用它）。

# H. `create` 的落点

- `actionCreate`（tasks.ts:566-631）：`roots = taskRootsFor(ws)`（573）、`first = roots[0]`（574）、`dir = join(first.root, name)`（583）、返回文本 `Created .nonllis/${first.rel}/${name}`（625-626）。若未定线时把线目录**追加在平铺之后**，`roots[0]` 仍是平铺 → create 落点/文案不变；若**插在平铺之前**，create 会落进 `readdirSync` 字母序第一条线目录，返回文本也变。注释（571）与 spec:158 都写死"create 只写第一个候选"，顺序即契约。
- `buildDirName` 查重范围（445-484）：`roots = taskRootsFor(ws)` 全部根（453）。未定线多根后：查重覆盖平铺+所有线目录 → 任何线里已有同 `MM-DD-slug` 目录都会让平铺 create 追加 `-2`（或显式 slug 直接 conflict，467-470）；而当前未定线只查平铺。
- `lines` 容器跳过条件（456）：`name === "lines" && ws.line !== undefined` —— 未定线（null）不跳过 → slug 为 "lines" 的 create 会把容器当撞名。
- task.json `line` 字段（609）与指针 extra（616-618）：都以 `typeof ws.line === "string"` / `ws.line !== undefined` 为条件，未定线下保持 `task.json` 无 line 键、指针 `line: null` —— 与测试 923-937 一致，是必须守住的约束。
- 需守住的约束汇总：① 未定线 create 落点必须仍是平铺（或显式改契约+测试+spec 三处同步）；② task.json/指针字节形态不变（回归锚点 938-969 是单仓的，polyrepo 无线的字节锚在 923-937）；③ 查重范围扩大是行为变化，会改变 `-2` 后缀的出现条件，spec:158 "create 只写第一个候选（查重覆盖全部候选根）"句子要补无线多根语义。

# 改动风险清单（最容易出错的 5 个点）

1. **`ws.line!` 非空断言的两处 duplicate 文案**（tasks.ts:1061 `actionList`、tasks.ts:1362 `actionStatus`）：未定线多根后 duplicates 可非空而 `ws.line` 为 null，输出 `tasks/lines/null and tasks`；旁边注释（1057-1059）写死的不变式也失效。需按实际冲突的候选根 rel 列表生成文案，并同步 spec:159 的逐字文案与 tasks.test.ts:970-1023 等用例的期望字符串。
2. **`collectWorkspaceTasks` 的 `isFlatRoot` 条件**（tasks.ts:980）：`ws.line !== undefined` 在未定线（null）下为 false → 平铺根不跳过 `lines` 容器 → list/status 出现 broken 条目 `lines`；应改成按 polyrepo（`ws.repos !== undefined`）或 `candidate.line === null` 判定。
3. **候选根顺序决定 create 落点与 conflict 的 `dir`**（tasks.ts:574 `roots[0]`、tasks.ts:540 `taskDirsFor(...)[0]`）：平铺在前则 tasks.test.ts:923-937（无线 create 落平铺）与 1216 断言外全部保持；线目录在前则 create 会写进字母序第一条线、1216 与 923-937 全崩。必须在动 `taskRootsFor`（252-263）前定死顺序。
4. **`readActiveTask` 的"静默取第一个"与 `findTaskDir` 的"conflict 拒绝"口径差**（tasks.ts:225 vs 331-335）：未定线多根后，同名任务在平铺与某条线（或两条线之间）并存会首次在未定线会话触发——list 报 duplicate anomaly、start/archive 拒绝，而 current/finish（走 readActiveTask/active.dir）静默取第一个存在的目录；另外两条**不同线**同名（lines/yt 与 lines/hy）也会进 duplicates——这是新语义，需要决定是否报、怎么报。
5. **spec 与测试的双重同步**：spec/polyrepo.md:158（候选序句）、:159（"只探当前线+平铺两个候选根"+duplicate/anomaly 逐字文案）、:164（`lines` 跳过条件；且该句 `readCheckoutTasks` 与实现 tasks.ts:966-968 已有出入，顺手核实）、:198（doctor 候选序②）都要改；tasks.test.ts:1216 是唯一直接断言未定线候选序的用例必须重写，而 923-937（无线 create）与全部单仓回归锚点（938-969、context.test.ts:492-513）是必须保持的护栏——改动若不把"扫 tasks/lines"限定在 polyrepo（`ws.repos !== undefined`），单仓锚点有被 `readdirSync` 新根破坏的风险（单仓夹具无 `tasks/lines` 目录时需保证 `taskRootsFor` 不产生多余根或不抛错）。