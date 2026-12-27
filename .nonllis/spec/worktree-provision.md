---
applies-to:
  - extensions/nonllis/provision.ts
  - extensions/nonllis/spec-routing.ts
  - extensions/nonllis/spec-advice.ts
  - extensions/nonllis/worktree-config.ts
  - .nonllis/worktree.json
read-when: 改动 worktree.json 的 schema（members / slots / env / steps）、slot 分配、env 渲染、steps 执行、状态文件、polyrepo 任务树的 up/merge/down、或 `Worktree env:` / `Specs to read:` 注入行
max-lines: 200
---
# Worktree 声明式装配与 polyrepo 任务树

> 从 [`worktree.md`](./worktree.md) 拆出：那份讲 checkout 根 / 指针 / 收口守卫 / hook 契约，这份讲 `worktree.json` 的声明式部分
> （`create:"nonllis"` 下由 nonllis 自己跑的装配）与 polyrepo 任务树。两份文件的边界：**谁执行**——hook 执行的归那份，nonllis 执行的归这份。

## What

`worktree.json` 在 `create` / `root` / `branch` / `hooks` 之外新增四个可选字段，全部只在 `create:"nonllis"`（或 polyrepo 任务树）下生效：

```jsonc
{
  "members": ["backend", "frontend"],          // 非空 = polyrepo 任务树模式
  "slots": { "range": [1, 64], "ports": { "pg": 5432, "api": 8080 }, "project": "{repo}-wt-{slug}", "occupied": { "command": [...] } },
  "env":   [{ "template": "deploy/.env.example", "target": "deploy/.env", "set": { "HTTP_PORT": "{port.api}" }, "inherit": { "from": "deploy/.env", "keys": ["GOPROXY"] } }],
  "steps": { "up": [{ "name": "db", "command": ["docker","compose","up","-d","--wait","db"], "cwd": "deploy" }], "merge": [...], "down": [...] }
}
```

| 占位符 | 值 | 说明 |
|---|---|---|
| `{repo}` `{slug}` `{task}` `{base}` `{branch}` | 既有 | 不变 |
| `{root}` | worktree / 任务树绝对路径 | 新 |
| `{line}` | polyrepo 线名 | 单仓模板用到它 → 运行期报错，不产出字面量 |
| `{slot}` `{project}` `{port.<name>}` | `slots` 渲染值 | `port.<name>` 的名字必须在 `slots.ports` 声明，否则**校验期**按未知占位符拒；`{slot}` `{project}` `{line}` 是静态名、校验期放行，运行期缺值时 `renderStrict` 报错（`placeholder {slot} has no value in steps.up[0].command — configure it in worktree.json`），**不写字面量、不搬任务目录** |

## 校验矩阵（新增；文案即契约，`worktree-config.test.ts` 按子串断言）

| 输入 | 错误 |
|---|---|
| `members` 非非空字符串数组 / 含重复或空串 | `"members" must be a non-empty array of repo ids` |
| `root` 落在 repoRoot 内且无 `members` | 既有 `must resolve outside the main checkout`；有 `members` 放行（任务树本就在纪律根 `lines/` 下） |
| `steps.<phase>` 与 `hooks.<phase>` 同时出现 | `steps.<phase> and hooks.<phase> are mutually exclusive` |
| `steps.<phase>` 非非空数组 / step 缺 `command` | `"steps.<phase>" must be a non-empty array` / `steps.<phase>[i].command must be a non-empty array of strings` |
| step `cwd` 绝对路径或含 `..` | `steps.<phase>[i].cwd must be a relative path without ".."` |
| `slots.range` 非 `[lo,hi]` 且 `1 <= lo <= hi` | `"slots.range" must be [lo, hi] with 1 <= lo <= hi` |
| `slots.ports` 空 / 值非正整数 / 键含非 `[A-Za-z0-9_]` | `"slots.ports" must map names to positive integers` |
| `max(ports) + range[1] > 65535` | `"slots.ports" base + "slots.range"[1] must stay below 65536`（越界端口让 `net.listen` 同步 throw，校验期挡住） |
| env 项缺 `template` / `target`；路径绝对或含 `..` | `"env" entries need "template" and "target"` / `env "<field>" must be a relative path without ".."` |
| env `set` 值非字符串 / `inherit.keys` 非非空字符串数组 | `env "set" values must be strings` / `env "inherit.keys" must be a non-empty array of strings` |
| 任何模板里未知占位符（含未声明的 `port.x`） | 既有 `uses unknown placeholder {x}` |

## 装配顺序（`up`，`create:"nonllis"`）

1. 守卫（既有：注册 / 分支已存在 / base 上已提交同名目录 / 路径残留）。
2. `git worktree add -b <branch> <path> <base>`。
3. **slot**：`range` 内最小空号。占用来源三条：① `slots.occupied.command`（stdout 空白/逗号分隔的整数；非零退出 → **失败关闭**，不分配）；② 其他 worktree 的 env 目标文件——对 `set` 里值为 `{port.<group>}` 的键读出端口，`slot = port - ports[group]`；③ 本机端口 bind 探测（`127.0.0.1` 独占 bind，EADDRINUSE 或其它错误都视为占用）。
4. **env**：按序读 `<wt>/<template>` → 生效键值 = `inherit`（主 checkout 的 `from` 文件，只取 `keys`）∪ `set`（渲染后，优先）→ 模板里 `KEY=` 行原位替换（保留缩进；允许 `export ` 前缀与两侧空白）、未出现的键追加到末尾（顺序 = 生效键值构造顺序：inherit 先、set 后）→ 写 `<wt>/<target>`。**目标已存在即拒绝**（防覆盖手改）。多条 env 先全部校验再写盘。
5. **steps.up**：按序执行，cwd 相对 worktree 根；失败即停，错误里含已成功 step 的报告。
6. 写状态文件（下节）。
7. 搬任务目录 / 写 `task.json.branch` / 改指针（既有）。

3–5 任一失败：**任务目录未搬**，worktree 保留现场（`down force` 清），不回滚已创建的 worktree（避免删掉 step 写的容器/卷）。

## 状态文件与 `Worktree env:` 行

路径 `<repoRoot>/.nonllis/RUNTIME/worktrees/<task>.json`，字段（顺序即写盘顺序，全部确定值）：`task` `slug` `path`（相对 repoRoot）`branch` `slot?` `ports?` `project?` `env?`。

- 写：声明式 `up` 成功后（atomic）；`create:"hook"` 可由项目脚本按同一格式写（nonllis 只读）。
- 读：每轮注入；损坏 / 缺字段 → 注入静默跳过，`status` 报 anomaly。
- 删：`down` 成功后（含「worktree 已不在、顺手清」的幂等路径）。
- 注入行（state 段，`Code root:` 之后、`Tier:` 之前）：`Worktree env: slot=2 ports=pg:5434,api:8082 project=erp-wt-foo env=deploy/.env`——字段固定顺序，缺省跳过，全空不出行（无数据时注入字节不变）。

polyrepo 的状态文件在所有客户线之间共享文件名，读取前须核对 `task` 与 `task.json.worktree_path`。绑定不符时跳过环境注入，拒绝覆盖、合流和清理。`planPoly` 解析唯一目标后沿用同一份任务和路径。`down` 只有在该目标本身已归档时才可按归档处理，其他线的同名归档不能跳过 `in_progress` 守卫。`force` 不跳过归属核对。`steps.down` 执行后须重读目标文件并复核绑定，保留项目脚本追加的字段。

## `Specs to read:` 行

### 何时读哪些路径

- PRD 可选 `## Planned Paths` 或 `## 计划路径`，每行用一个短横线、空格和反引号包裹的路径，如 `` - `src/file.ts` ``。只取显式的逻辑相对路径，忽略代码围栏里的例子。通配符属于规范规则。路径只参与字符串比较，不探测目标是否存在，不扩大批准范围。
- `start` 首次成功、收养或重入的回执只匹配计划。每轮有活动任务时，`specAdvice` 再合并实际变更。两者共用成员归属和规范过滤。按会话查询与无任务预查的差别见 [inspection.md](./inspection.md)。
- 单仓的规范和代码跟随任务检出。多仓的规范留在纪律根，代码用任务实际成员检出。核对清单、选线和登记，分别比较逻辑路径、线成员 ID 与实际检出。拒绝歧义，不在失效时悄悄换到其他仓。
- 逻辑路径取最长成员前缀。根成员 `.` 也可位于另一检出。纪律根的 `.nonllis` 仍由纪律根采集。只合并同一个实际检出的查询，过滤其他成员、客户线元数据、线检出及任务树的物理前缀。
- 每个有效代码根先执行一次 `rev-parse` 核对仓顶与精确引用，再取 `status --porcelain --untracked-files=all -z`，有基线才加 `diff --name-only -z <完整引用>...HEAD`。基线依次试 `worktree_bases[repoId]`、`base_branch`、`main`、`master`，同名优先本地分支。注册、会话与只读保护另有核验。Git 失败时标记不完整。
- 采集后复核布局并重读计划。Git 的 NUL 分隔能保留中文、换行和名字里的箭头。禁止按展示文本分割重命名，也不能直接向缺少 `.git` 的成员发起状态查询，Git 可能向上找到另一仓库。

### 如何判断命中

- `.nonllis/spec/**/*.md` 的 front matter `applies-to` 参与匹配。跳过根 `index.md`，保留子目录索引。多仓的 `lines/**` 中只读取当前线，未定线不进入线目录。`shared/**` 和旧版未分层的规范沿用共享规则。单仓全收。分层依据见 [polyrepo-spec-layers.md](./polyrepo-spec-layers.md)。
- 支持完全相等、目录前缀、glob（`*` 不跨目录，`**` 跨目录，`a/**/b` 允许零层）。以完整逻辑路径去重，区分 `planned`、`changed` 和 `both`。未限定成员的规则也可对成员内路径匹配，保留来源。
- 例如 `backend/x.ts` 和 `frontend/backend/x.ts` 都可以命中 `**/*.ts`。规则 `backend/x.ts` 只命中前者，不能把后者去掉 `frontend/` 再匹配。
- 宿主按规范文件排序去重，`Specs to read:` 最多 6 条，多余显示 `+N more`。零命中省略。有计划命中在展示范围内时，`Spec reasons:` 按同序列出首条依据，计划优先。保持标签固定，不注入规则正文、计划或 Git 文件名。

## polyrepo 任务树（`members` 非空）

| 动作 | 行为 |
|---|---|
| `up` | 线 = `task.json.line` → 任务目录路径 `tasks/lines/<line>/` 推导（两级都过线名白名单 `^[A-Za-z0-9._-]+$`，防手改 task.json 逃出线目录）；都没有 → 拒。任务目录查找：活任务候选（`tasks/lines/<line>/`、平铺）都没有时回落到归档目录 `tasks/archive/<YYYY-MM>/<name>/task.json`（同名跨月取最新月份；`down` 靠它读回线名；`up` 对归档任务直接拒 `is archived`）。manifest 无 `lines` 段 → 拒（不猜目录名）。每成员仓：基底 = 该线常驻检出 `lines/<line>/<repo.path>` 的**当前分支**（detached / 缺失 → 拒）；`git -C <成员主检出> worktree add -b <branch> <root>/<repo.path> <base>`；分支同名（模板如 `wt/{line}/{slug}`）。守卫顺序：planPoly（manifest / 线 / 成员仓 / 基底 / 分支名校验，只读）→ 已归档 → 已绑定（`task.json.worktree_path` 非空）→ 分支已存在 → 路径残留（`force` 只放行空目录）。任一成员失败 → 回滚已建成员（`worktree remove --force` + `branch -D`）。**任务目录不搬、指针不动**。写 `task.json`：`branch`、extra `worktree_path`（相对纪律根）/ `base_branch`（首成员基底）/ `worktree_bases`（`{repoId: base}`）；写状态文件 |
| `merge` | 任务须 `in_progress` 且非归档（archive 半状态下 json 仍 `in_progress`，单独一条 `is archived` 守卫）；每成员 worktree 已注册且存在；任务树未提交改动拒（`allow_dirty` 放行）；**线检出脏**（`status --porcelain --untracked-files=no`，只算 tracked；`allow_dirty` 不绕过）拒；**线检出分支漂移**（当前分支 ≠ 记录的 `worktree_bases[id]`）拒，整次声明 `nothing merged` 并给 `align <lineCheckout> back to <base> first`；脏检查或 `git status` 失败（fail-closed）也在这一层拒；`steps.merge` 在合流前跑（cwd 纪律根）。逐成员：线检出须在其基底分支上 → `git -C <线检出> merge --no-ff --no-edit <branch>`；失败 → `merge --abort`，报告已合成员。重跑幂等：HEAD 未前进的成员报 `Already merged … (idempotent)`（用 HEAD 前后判，不解析随 locale 变的 git 文案） |
| `down` | 任务状态守卫同单仓（归档后视为 completed；归档任务定位回落 `tasks/archive/*/`，解绑写回归档 task.json）；每成员脏检查；`steps.down`（cwd 任务树根）；逐成员 `worktree remove --force` + `prune` + 分支保险丝（每成员各判一次，`upstream` 优先取记录的 `worktree_bases[id]`）；删状态文件；清 `task.json.worktree_path` / `worktree_bases`（`branch` / `base_branch` 保留为历史） |

**成员范围**以任务绑定时的 `worktree_bases` 为准。`Code root:`、`Dispatch paths:` 和规范路由共用 `taskTreeRepos`，按 manifest 顺序只列参与建树的成员。已绑定成员缺少检出标记时给出警告，禁止回退到常驻检出。仅旧任务缺基底表时，按树内的 `.git` 文件或目录识别成员。

**基底取线检出当前分支**而不是复制 `lines.conf`：同一事实两处维护必漂移；`line.sh` 负责把线检出对齐到线分支。这是 `up` 的口径（写入 `worktree_bases`）；`merge` / `down` 以 `task.json.extra.worktree_bases[id]` 为准（只在任务仍绑定 worktree、即 `worktree_path` 非空时采信）：线检出一旦漂移，`merge` 拒而不是合进错分支，`down` 的保险丝仍指向 up 时的真基底。

## 分支保险丝（`down`，`create:"nonllis"`）

拆除后对任务分支：`merge-base --is-ancestor <branch> <upstream>`（`upstream` = up 时的基线）判已合流 → `branch -D`（`-d` 只认 HEAD 所在分支 / 上游，在主检出上删「合入了别的分支」的分支会被误拒，所以自己判完直接 `-D`）；未合流 → 保留并报告；`force` → `-D`。`create:"hook"`：只报告现状（分支归项目脚本）。

## 错误矩阵（新增）

| 场景 | 结果 |
|---|---|
| `steps.up` / env / slot 失败 | `ok:false`；任务目录未搬；worktree 保留；无状态文件 |
| env 目标已存在（基线自带） | `ok:false` `env target already exists: <rel> — refusing to overwrite`；不搬任务目录 |
| `steps.merge` 失败 | `ok:false` `nothing was merged by nonllis`；零 git 写 |
| `steps.down` 失败 | `ok:false`；worktree 保留 |
| `down` 时分支未合流 | 报告 `not merged into <upstream>; left untouched`，不算失败 |
| `down` 时 worktree 已不在但分支 / 状态文件还在 | 幂等路径：再走一次分支处置 + 删状态文件 |
| `members` 配置但无 `repos.json` | `ok:false` `worktree.json declares members but .nonllis/repos.json is missing` |
| `repos.json` 无 `lines` 段 | `ok:false` `polyrepo task trees need a "lines" section in .nonllis/repos.json` |
| `task.json.line` 或路径推导的线名不过白名单 | 视为无线 → `task <n> has no line` |
| polyrepo 任务无线 | `ok:false` `task <n> has no line; polyrepo task trees need one` |
| 归档任务跑 `up` | `ok:false` `task <n> is archived (<file>) — nonllis_worktree up needs a live task` |
| `merge` 时线检出分支漂移 | `ok:false` `line checkout branch drifted since nonllis_worktree up — nothing merged` + 每成员 `align <lineCheckout> back to <base> first`；零 git 写 |
| `merge` 时线检出有 tracked 改动 | `ok:false` `line checkouts have tracked uncommitted changes: <id> (n) — commit or stash them in the line checkout first; nothing merged`；`allow_dirty` 不绕过；只有 untracked 文件时放行 |
| `merge` 时 `git status` 读不出（任务树或线检出） | `ok:false` `cannot read git status in <path> — nothing merged`（fail-closed）；零 git 写 |
| 归档 task.json 仍 `in_progress`（archive 半状态）时跑 `merge` | `ok:false` `task <n> is archived (<file>) — nothing merged`；零 git 写（正常 completed 归档跑 merge 得到的是 `merge needs an in_progress task (status: completed)`） |
| 状态文件指向缺失 / 未注册的 worktree | `status` anomaly：`state file points at a missing worktree` / `an unregistered worktree` |

## Why

non-erp 的 `wt_up.py`（775 行）里与项目无关的部分——算端口、填 env、按序跑命令、记住装配结果——每个项目都在重写。收进 nonllis 后项目只写配置；docker 容器 / 卷这类项目语义不内建，由 `slots.occupied.command` 以命令声明。biohub 的 `twt.sh`（871 行）同理：任务树的建 / 合 / 拆是通用编排，差异只在成员仓清单与分支模板。

## Wrong vs Correct

```ts
// Wrong：在 slots 里内建「docker 容器占用」的语义
//   → nonllis 要认识 compose project 命名、容器 label；换个项目就不成立
// Correct：通用源（其他 worktree 的 env、端口 bind）内建，项目源用 occupied.command 声明
{ "slots": { "occupied": { "command": ["python3", "scripts/slots_occupied.py"] } } }

// Wrong：polyrepo 基底从 worktree.json 里再抄一份 backend_branch / frontend_branch
//   → lines.conf 改了这里没改，任务树从错误基底切出
// Correct：基底 = 线常驻检出当前分支（line.sh 保证它与 lines.conf 对齐）

// Wrong：注入命中 spec 的正文
//   → 每轮几百行进上下文，且与「路由表不是必读清单」的分层哲学冲突
// Correct：只注入路径，模型按 read-when 自己决定读哪几份
```

## 相关文件

- 实现：`provision.ts`（slot / env / steps / 状态文件）、`spec-routing.ts`（front matter / 匹配 / 采集）、`worktree-config.ts`（schema）、`worktree.ts`（编排 + polyrepo）、`context.ts` + `runtime.ts`（注入）
- 母文件：[`worktree.md`](./worktree.md)（checkout 根 / 指针 / hook 契约）
