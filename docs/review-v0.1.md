# nonllis v0.1 完工检查报告

> 评审时间：实现完成、闭环验证进行中（仓库根已有 `12-10-nonllis-status-spec` 任务）。阻塞项 B1–B3 与 M3/M5/M6/M7 已在 fix-1 修复，详见 `docs/design.md` 修订记录。


**评审对象**：`/Users/non/Projects/nonllis` 全部工作区改动（extensions/nonllis/*.ts、test/unit/*.ts、workflow.md、templates/、skills/、prompts/、package.json）
**基线**：`tsc --noEmit` 通过；`vitest run` 50/50 全绿；pi v1.9.0 文档与 `dist/` 类型声明逐项核对
**方法**：通读 PRD/design/design-notes → 逐文件读源码与上下游 → 在 `/tmp` 临时目录用探针脚本实证边界（仓库零写入）

---

## 1. 结论

**可闭环，但建议先修 3 处阻塞项**（均为小改动，估 30 分钟内）。核心机制（F1 每轮重赋、F3 裸文本、session_start 重置、workflow 解析、task.json 顺序、原子写、index 三区块）实现正确且有测试。阻塞项集中在**错误路径的健壮性**与**finish 闭环的数据完整性**，不影响 happy path 演示，但在真实使用中会很快撞到。

---

## 2. 阻塞问题（必须修才能闭环）

### B1. archive 在 rename 之前就写 status=completed——rename 失败会留下“幽灵 completed”任务
- **位置**：`extensions/nonllis/tasks.ts:462-466`（先 `writeTaskJson` 写 completed）→ `:470-479`（后 `existsSync(dest)` 检查 + `renameSync`）
- **实证**（探针）：把 `tasks/archive` 做成普通文件后调用 archive → `mkdirSync` 抛 `ENOTDIR`，**异常直接冒出 `runTaskAction`**（违反“错误一律 `{ok:false}` 不抛”原则，index.ts:113-122 的 `!result.ok` 分支根本接不到），此时 task.json 已是 `completed`、任务目录仍在 `tasks/` 下、指针仍指向它。下一轮注入变成 `Status: completed`——而 workflow.md 没有这个状态的块，模型看到 `[missing workflow-state:completed block ...]`。
- **另一条路径**：`:470` 的“目标已存在”检查也在写 task.json **之后**，返回 ok:false 时任务同样已被标 completed（探针验证）。
- **建议**：把顺序改为 ①读 task.json → ②`existsSync(dest)` 检查 → ③`mkdirSync(archiveDir)` → ④**先把 task.json 写到临时位置或先 rename 再写**：最简单是 **先 `renameSync(dir, dest)` 再 `writeTaskJson(join(dest, "task.json"), …)`**——rename 成功后写 json 几乎不可能失败；或至少把 `mkdirSync`/`renameSync` 包进 try/catch 返回 `{ok:false}` 并回滚 status。补一个“rename 失败”单测。

### B2. `/nonllis-finish` 规定的顺序（archive → journal）让 journal 拿不到 task 名与 branch
- **位置**：`prompts/nonllis-finish.md:25-31`（先 archive 再 journal，且 `nonllis_journal` 不传 `task`）；`extensions/nonllis/journal.ts:479-497`（`taskLineFallback` 只查 `tasks/<name>`，不查 `archive/`）
- **实证**（探针）：按 finish.md 顺序走完 → journal 条目 `**Task**: 加登录页`（退化成 title）、**无 Branch 行**；若模型按 finish.md 的提示显式传 `task=<name>` → `Task directory not found … Nothing was written` **整条报错**（目录已移进 archive）。
- 这使 PRD §3.5“journal 条目 Task/Branch 有意义”在正常收尾流程中失效；task.json 里 start 时记录的 branch（最有价值的字段）完全用不上。
- **建议**（二选一，推荐 a）：
  - a. `taskLineFallback` 在 `tasks/<name>` 不存在时回退查 `tasks/archive/*/<name>`（一次 `readdirSync(archive)` + `existsSync`），读到归档后的 task.json 即可拿到 branch。
  - b. 把 finish.md 顺序改为 journal → archive（但 archive 清指针后 journal 的“省略 task”也会退化，仍需 a）。
  - 同时 finish.md 第 4 步明确写“传 `task: <name>`”。

### B3. `rebuildIndex` 的 session-history 插入依赖精确的 `|---|` 分隔行——分隔行缺失或格式不同则**新条目静默丢失**
- **位置**：`extensions/nonllis/journal.ts:335-355`
- **实证**（探针）：①用户把分隔行改成 `|:---|:----:|…|`（Markdown 对齐语法，合法）→ 返回 `ok:true`，但 history 区块只剩表头，**新行没插入**；②分隔行被删 → 同样 `ok:true` 且新行丢失。两种情况 journal 正文都写了，只有 index 悄悄漏记录，用户看不到任何提示。
- **建议**：分隔行正则放宽为 `/^\|[\s:|-]+\|\s*$/`（允许 `:`）；找不到分隔行时**回退为“直接插在表头行之后”**（`:historyHeaderWritten` 逻辑改为：遇到第一条非表头、非分隔的数据行前插入），而不是静默丢弃。补两个单测。

---

## 3. 非阻塞问题

### 中

**M1. `countRealItems` 标题正则过严，带后缀标题无法通过 start 门禁**
- `tasks.ts:181` — `^##\s+Requirements\s*$`。实证：`## Requirements（需求）`、`## Requirements ##`（闭合 ATX）→ `ok:false`；`* ` 星号列表、`1.` 数字列表 → `ok:false`。
- design §2 只约定 `- ` 列表，所以星号/数字不通过是**符合设计**的；但带后缀标题在中文项目里极常见（brainstorm skill 让用户自由写 prd），门禁会误报。
- 建议：`^##\s+Requirements\b` （允许尾随文字），或至少允许 `（…）`/`(…)`/`##` 结尾。低风险。

**M2. `validatePrd` 把嵌套子项也算作“真实条目”**
- `tasks.ts:181-187` — 探针：`- real\n  - sub` 算 2 条，`- \n  - sub`（主项空、只有子项）算 1 条通过。影响小，但语义上“一条需求”应只数顶层。建议 `^-\s` 前加 `^(?!\s)`。

**M3. 路径拼接未校验 `name`，`..`/绝对路径可指向 tasks 目录之外**
- `tasks.ts:147`（`taskDir`）、`:184`（`readActiveTask` 的 `existsSync(join(root, TASKS_DIR, name))`）。实证：`name: "../outside-task"` 解析到 `.nonllis/outside-task`；绝对路径解析到 `.nonllis/tasks/var/folders/...`（join 对绝对路径**不会**重置，所以绝对路径反而安全）。探针里 `../outside-task` 因目录不存在而失败，但若恰好存在就会被 finish/archive。
- `create` 的 `slugify` 已过滤（`../../evil` → `evil`），所以 **create 路径安全**；风险仅在 start/finish/archive 的 `name` 参数与指针文件内容（指针可被模型直接写）。
- 建议：在 `runTaskAction` 入口加 `if (name.includes("/") || name.includes("\\") || name === ".." || name === ".") return {ok:false, error:"invalid task name"}`；`readActiveTask` 对 `..` 同样判为 stale。3 行代码。

**M4. `nonllis_init` 以 `ctx.cwd` 为根，在子目录调用会建出“孤儿骨架”**
- `index.ts:151`、`init.ts:45`。实证：`runInit(proj/sub)` 在 `proj/sub/.nonllis` 建骨架，`proj/.nonllis` 不存在。之后 pi 在 `proj/` 启动 → 静默；在 `proj/sub/` 启动 → 激活，但 git 命令的 cwd 是 `proj/sub`（branch/dirty 语义正确，`dirtyCount` 数的是整个仓库的 porcelain 行，也正确）。
- design §3.6 明说“以 ctx.cwd 为项目根”，所以**实现符合设计**；但“用户在 monorepo 子包里 init”是真实场景。建议：`runInit` 先 `findRoot(ctx.cwd)`，找到已有 root 则在该 root 上幂等补缺并返回提示；或至少在工具描述里写明“在项目根目录调用”。**判断：design 该补一句，代码可选改**。

**M5. `findRoot` 用 `existsSync` 判断——`.nonllis` 是普通文件时也返回该目录**
- `index.ts:48`。实证：`.nonllis` 为文件 → 返回 proj 作为 root → 后续 `readActiveTask` 等全走 catch 分支，`resolveWorkflow` 读 package 默认，注入 `Status: no_task`，工具 `list` 报 “tasks/ does not exist”——**不会崩，但行为怪异**。悬空符号链接 → `existsSync` 为 false → null（正确）。
- 建议：`existsSync(p) && statSync(p).isDirectory()`，一行。

**M6. `runInit` 模板缺失时报错文案“Nothing was created”不准确——已建了目录与前两个文件**
- `init.ts:83-90`。实证：缺第 3 个模板 → 已留下 `spec/`、`tasks/`、`RUNTIME/`、`workspace/` 目录 + `spec/index.md` + `workspace/non/index.md`，但 AGENTS.md 未写。注释 `:41` 说“不写半套骨架”，与事实不符。
- 建议：先把 4 份内容全部读入内存，再统一落盘；或改文案。单测 `init.test.ts:158-165` 只断言了第 1 个模板缺失，没覆盖这个。

**M7. `AGENTS.md` 只有 START 没 END（或 END 在 START 前）时，会追加出第二个 START 块**
- `init.ts:127-135`。实证：`intro\n<!-- NONLLIS:START -->\nold block\n` → upsert 后出现**两个** `<!-- NONLLIS:START -->`，且“old block”留在第一个块里。再次执行会继续累积。
- 建议：只要 `startIdx !== -1` 就替换 `startIdx` 到 `min(endIdx>startIdx ? endIdx+len : 原文末尾)`；或在找不到合法 END 时报错让用户手修。

### 低

**L1. `escapeMarkdownCell` 把 `\` 双写后 `|` 转义顺序正确**（`journal.ts:43`：先折叠空白 → 转义 `\` → 转义 `|`），与 Trellis `escape_markdown_cell` 一致。无需改。

**L2. `commitSubject` 的 oid 注入**：`git.ts:71` 用 `exec("git", [...args], {cwd})` 数组传参、无 shell（docs/extensions.md:1914 “Execute a command without a shell”）。实证 `commits: "abc; rm -rf /,def --output=x"` → git 收到 `["show","-s","--format=%s","abc; rm -rf /"]`，`--output=x` 作为**位置参数**传给 `git show` 不会当选项（在 `--` 之前但 git show 对未知位置参数按 revision 解析会失败）。安全；但建议 oid 预校验 `/^[0-9a-f]{7,40}$/` 或在 args 里加 `--` 分隔，顺带给用户更清晰的错误。

**L3. `tokenize` 未闭合引号**：`journal.ts:456-460` 照样收下片段，`-t "unclosed title -s summary` → 整串当 title → 报 `missing -s`。可接受；`-t ''` 空串 → `missing -t`（正确）。`--task ''` → `task: ""` → `Task:` 行为空（探针实证），建议 `parseJournalArgs` 把空串视为未提供。

**L4. 轮转条件 `>= 2000 || 写入后 > 2000`**（`journal.ts:541`）：当前 1999 行 + 50 行条目 → 轮转（Trellis 的 `当前行数 + 条目行数 > 2000` 等价）；当前正好 2000 行 + 1 行条目 → 轮转（Trellis 同样）。**语义一致，无需对齐**。边界：当前 1999 行 + 1 行条目 → 写入后 2000，不轮转，下一次必轮转——与 Trellis 一致。

**L5. `readJournalInfo` 的 sessions 统计**（`context.ts:232`）只数**最新一个** journal 文件里的 `## Session N`，而 index 的 Total Sessions 是累计数。轮转后 startup 段显示 `journal-2.md (12 lines, 1 sessions)` — 语义上“本 Part 的条目数”，与 design §3.3 `<sessions> sessions` 的意图（总条目数？）有歧义。建议改读 index 的 Total Sessions，或改文案为 `1 sessions (this part)`。**判断：design 该明确**。

**L6. `readActiveTask` 在 `before_agent_start` 每轮调用且有副作用（stale 时 `rmSync` 指针）**：`context.ts:73`、`tasks.ts:165-166`。pi 串行调度 handler，无并发问题；只读期望被打破但 design §9 明确要求“同时删除指针”，符合设计。注意：`actionList`（`tasks.ts:497`）也会顺手删 stale 指针，`/nonllis-status` 的“不做任何写入”承诺（`nonllis-status.md:3`）在这个分支上被打破——可接受，但可在 prompt 里注明。

**L7. `index.ts:113` 的 `params as TaskActionParams`**：StringEnum 返回 pi-schema 的 `Schema`，design §3.5 已记录此收窄，运行时有 schema 校验。可接受。`(e as Error).message`（`init.ts:118`）与 `parsed as Record<string, unknown>`（`tasks.ts:116`）都是合理的 unknown 收窄。**无 `any`、无非空断言**（源码范围内）。

**L8. `git status --porcelain` timeout 3000**：大仓库（>10 万文件、未建 index 缓存）首次可能超 3 s → `killed:true, code:143` → `query` 返回 null → 显示 `dirty: n/a`。降级路径正确，但会误导用户“不是 git 仓库”。建议 branch 查询成功而 dirty 为 null 时显示 `dirty: (timeout)`；或 dirty 单独给 8000 ms（只在首轮跑一次，不影响每轮）。

**L9. `package.json`**：`pi` 字段、`peerDependencies` 宿主包 `"*"`、`typebox` 已声明、无 `dependencies`——完全符合 packages.md “Declare dependencies” 规则。`CHANGELOG.md` 缺失（design §1 布局列了它），不阻塞。

**L10. 源码 2000 行**，design §5.2 预估“≤400 行”、journal “≤200 行”（实际 585）。非缺陷，但 design 预估已失真，建议更新。

---

## 4. PRD §6 逐条核对表

| # | 验收标准 | 实现位置 | 测试 | 结论 |
|---|---|---|---|---|
| 1 | 有 `.nonllis/` 首轮含 startup 段；无 `.nonllis/` 无注入、无 `nonllis_task` | `index.ts:231-249`（session_start 判 root、条件注册）、`:252-276`（before_agent_start 首轮写 startup） | 单测：`context.test.ts` 的 `buildStartupSection`（12 用例）；`index.ts` 事件绑定**无单测**（需 probe） | **满足**（静态核对 + pi 文档 1586 行“registerTool in session_start 即时生效”）。注意：`nonllis_init` 是无条件注册的，与验收 1 “无 `nonllis_task` 工具”不冲突（验收只点名 `nonllis_task`），design §3.2 已如此修订。实机：主会话已在真实 pi 里 init 成功（仓库根 `.nonllis/` + AGENTS.md 块正确） |
| 2 | 状态切换后面包屑随之变化；状态不变字节不变 | `context.ts:63-125`（纯盘上状态构造，无时间戳）；`index.ts:262`（每轮无条件赋值） | `context.test.ts` 对 no_task/planning 做了**完整字符串断言**（字节级）；in_progress 只 `toContain` | **满足**。F1 遵守：无“上次文本”缓存 |
| 3 | 删块后下一轮出现可见缺标签提示 | `context.ts:107-110`（`[missing workflow-state:<status> block in <file>]`） | `context.test.ts:136-158` | **满足**。缺块时 `Next:` 行可见、其余照常，符合 design §3.3 |
| 4 | `.nonllis/workflow.md` 整体替换 / `workflow.local.md` 追加 | `workflow.ts:73-101`；`context.ts:117-122` | `workflow.test.ts` resolveWorkflow 3 用例；`context.test.ts:122-134` local 追加顺序 | **满足** |
| 5 | 六 action 可用；task.json 字段顺序；归档到 `archive/YYYY-MM/` | `tasks.ts:279-583` | `tasks.test.ts` 全链路 + 顺序断言（`:88-91`）+ 归档路径（`:139-141`） | **基本满足**；B1（archive 半状态）、M3（name 路径）需修 |
| 6 | init 骨架可被立即识别；重复执行不破坏已有任务与 journal | `init.ts:45-120` | `init.test.ts` 二次执行幂等（`:128-156`）、模板缺失（`:158-165`）、AGENTS 四形态 | **满足**（骨架幂等、不覆盖）；M6/M7 是边缘形态 |
| 7 | finish 一次完成 commit 确认 → archive → journal → index 三区块；>2000 行轮转 | `prompts/nonllis-finish.md`；`journal.ts:513-585` | `journal.test.ts` 首条三区块、第二条最新在上、轮转、index 损坏回退 | **部分不满足**：index 三区块与轮转正确（13 用例全绿）；但 **B2** 导致按 finish 顺序 journal 拿不到 Task/Branch，**B3** 导致分隔行变体时 index 漏记录 |
| 8 | 全 TypeScript，运行时无 Python；`/reload` 热加载 | 全部源码只 import `node:fs/path/url`、`@earendil-works/pi-*`、`typebox`；无 child_process 直接调用 | — | **满足**。`git` 经 `pi.exec`，符合 design §0 原则 6。热加载依赖 design-notes F4 的 session_start 重置，`index.ts:235` 正确实现 |
| 9 | 4 skill + 4 prompt 在未 init 项目可见，description 明示 | `skills/*/SKILL.md` 四个 frontmatter 均以 `Only in projects with a .nonllis/ directory.` 开头；`prompts/*.md` 四个都有“没有 .nonllis/ 则建议 /nonllis-init 并停止” | — | **满足**。SKILL.md frontmatter `name` 用小写+连字符、description <1024 字符，符合 skills.md:81 规则 |

---

## 5. 测试覆盖缺口清单

| 模块 | 缺口 | 对应问题 |
|---|---|---|
| `index.ts` | **整文件无单测**：`findRoot`、session_start 的条件注册、before_agent_start 的 firstTurn 消费、`/nonllis-journal` 命令 handler、三个 tool 的 execute（isError 映射）。design §10 说靠 probe 覆盖，但 `test/probe/` 目录不存在 | 验收 1/8 的实机验证只能靠主会话手动走 |
| `tasks.ts` | archive 的 rename 失败 / 目标已存在后 task.json 状态（B1）；`name` 含 `..`（M3）；start 对已 completed 任务的拒绝（`:407-412` 有代码无用例）；create 时 `parent` 参数写入；`loadPrdTemplate` 为 null 的分支（`:359-364`） | B1、M3 |
| `tasks.ts` | `validatePrd` 对带后缀标题、星号/数字列表、闭合 ATX、嵌套子项（M1/M2）；`localDate` 的时区（测试用 `toLocaleDateString("sv-SE")` 与实现的 `getFullYear/getMonth` 在跨日边界可能不一致） | M1、M2 |
| `journal.ts` | 分隔行变体 / 缺失（B3）；`--task ''`（L3）；archive 后 journal（B2）；`taskLineFallback` 对 `task` 指向不存在目录的错误路径（有代码 `:483-485` 无用例）；index 有行但 journal 更大时的 session 号（探针：取 index 的 5+1=6，而 journal 里已有 Session 9 → **会写出重复的 Session 6**，与轮转回退语义不一致，待确认是否接受）；`tokenize` 未闭合引号 | B2、B3、L3 |
| `init.ts` | 第 2/3/4 个模板缺失时的半套残留（M6）；AGENTS.md 只有 START 无 END / END 在前（M7）；AGENTS.md 是目录（有 catch 但无用例）；在子目录执行（M4）；`.nonllis` 是文件时 `mkdirSync(spec)` 抛 ENOTDIR → 是否被 catch？`init.ts:57-61` **不在 try 内**，会直接抛出 → index.ts:151 的 execute 无 try → **pi 会报 extension error 而非 isError 结果**（新发现，归入 B1 同类“错误路径抛异常”） | M4、M6、M7 |
| `git.ts` | 整文件无用例：`code !== 0`、exec 抛异常、timeout `killed`、空 stdout | L8 |
| `workflow.ts` | `packageFile` 不存在时回退空文本（`:91`）无用例 | — |

---

## 6. 设计偏差记录

| # | 偏差 | 位置 | 判断 |
|---|---|---|---|
| D1 | design §3.2 写 `registerTool(nonllis_task)` 与 `nonllis_journal`；实际还注册了 design 未提及的 `/nonllis-journal` **命令**（design §4 有写，§3.2 漏列） | `index.ts:198-229` | **design 该改**（§3.2 表格补一行） |
| D2 | design §3.3 startup 段 `Workflow: <package 内置 \| .nonllis/workflow.md>`；实现输出 `package default` | `context.ts:207` | 语义一致，**design 该改**为实际字面值（测试断言的是 `package default`） |
| D3 | design §3.3 state 段未提 `Stale pointer cleared:` 行的位置；实现放在**段首、Status 之前** | `context.ts:99-101` | 实现合理，**design 该改**（§3.3 形态图补第一行） |
| D4 | design §3.3 `Artifacts: prd.md, design.md`；实现把 `research/` 目录也计入并显示为 `research` | `context.ts:27`、`:91-97` | 更有用，**design 该改** |
| D5 | design §4 journal `Branch` 行“非 git 省略”；实现：有任务时优先用 task.json.branch（即使当前非 git） | `journal.ts:498-506` | 比 design 更好（记录的是任务开始时的分支），**design 该改**并注明优先级 |
| D6 | design §4 “Session 号 = index 历史表最大号 + 1；index 损坏时回退”；实现：index **存在但历史表无数据行**也回退（`resolveNextSession:148`），且 index 与 journal 号不一致时取 index | `journal.ts:128-171` | 符合 design；但 index=5、journal=9 时写 Session 6 会与已有 Session 6 重复——**待确认**是否应取两者最大值 |
| D7 | design §1 布局列了 `CHANGELOG.md`、`test/probe/`；实际都没有 | 仓库根 | 非阻塞；CHANGELOG 影响“Extension Updates”显示，probe 缺失意味着 design §10 的“探针回归”未落地 |
| D8 | design §5.2 预估注入 hook ≤400 行、journal ≤200 行；实际 2000 / 585 | — | 预估失真，**design 该改**（不影响功能） |
| D9 | PRD §3.1 说 status 取值 `no_task/planning/in_progress`；但 task.json 允许 `completed`，且 archive 失败（B1）会让模型看到 `completed` 状态 + 缺块提示 | `tasks.ts:462` | 修 B1 即消除 |
| D10 | `nonllis-finish.md` 第 4 步“用 `git log --oneline` 找出本任务的工作提交 oid”——模型需要自己判断哪些 commit 属于本任务；start 时记录的 branch 可用于 `git log <start-oid>..HEAD`，但 start 没记录 start-oid | `prompts/nonllis-finish.md:27` | 可选改进：task.json 的 `notes` 字段在 start 时写入当前 HEAD short oid，finish 时 `git log <that>..HEAD` 更可靠。**建议项，非缺陷** |

---

## 总结

实现质量整体扎实：核心约束（F1/F3/F4）严格遵守，原子写、错误矩阵、task.json 顺序、index 三区块这些“数据正确性”部分有完整的字节级测试，pi API 用法（`registerTool` in `session_start`、`registerCommand` 的 `ExtensionCommandContext`、`pi.exec` 无 shell、`typebox` 依赖声明）与 v1.9.0 文档和类型声明逐项吻合。

**最该先修的一处是 B1**（archive 的写盘顺序）——它是唯一会把“错误路径抛异常”和“状态污染”同时引入的问题，而且修法只需把 `renameSync` 提到 `writeTaskJson` 之前。B2/B3 决定了 journal 这个“记忆层”在真实收尾流程里是否可信，建议同批修。主会话在真实 pi 里的闭环验证已自动开始（仓库根出现了 `12-10-nonllis-status-spec` 任务），建议修完 B1–B3 后用这个任务走完 finish 全程，重点观察 journal 条目的 Task/Branch 行与 index 的 history 区块。