# design — nonllis_worktree 接管 worktree 管理 + spec/工作流注入

## 1. 方案总览与模块边界

```
extensions/nonllis/
├── worktree-config.ts    (改) schema 扩展 + 校验（纯函数）
├── provision.ts          (新) slot 分配 / env 渲染 / steps 执行 / 状态文件读写
├── worktree.ts           (改) up/merge/down/status 编排：单仓声明式 + polyrepo 任务树
├── spec-routing.ts       (新) 改动文件采集 + spec front matter 路由（纯函数 + exec）
├── context.ts            (改) state 段新增 `Worktree env:` / `Specs to read:` 两行
└── index.ts              (改) before_agent_start 采集注入输入（async），传给 buildStateSection
```

依赖方向（保持现有单向）：`worktree-config` ← `provision` ← `worktree`；`spec-routing` 独立（只依赖 `git.ts` 的 `ExecFn`）；`context` 不 import 新模块（只收字符串/数组输入，保持纯函数可测）。

`provision.ts` 的四个导出（都可单测）：

```ts
allocateSlot(ws, config, exec, opts): Promise<{ ok: true; slot: number; occupied: string[] } | { ok: false; error: string }>
renderEnvFiles(wtRoot, mainRoot, config, vars): { ok: true; written: string[] } | { ok: false; error: string }
runSteps(phase, steps, vars, cwdRoot, exec, options): Promise<{ ok: true; reports: string[] } | { ok: false; error: string }>
readWorktreeState(repoRoot, task) / writeWorktreeState(repoRoot, state) / removeWorktreeState(repoRoot, task)
```

## 2. 配置 schema（`.nonllis/worktree.json` 扩展）

现有字段 `create` / `root` / `branch` / `hooks` 不变。新增可选字段：

```jsonc
{
  "create": "nonllis",
  "root": "../{repo}-wt/{slug}",
  "branch": "feat/{slug}",

  // polyrepo 任务树：成员仓 id（非空 = 启用 polyrepo 模式；root 可在纪律根之内）
  "members": ["backend", "frontend"],

  // 端口组 / slot 分配（可选）
  "slots": {
    "range": [1, 64],
    "ports": { "pg": 5432, "api": 8080, "web": 8088, "vite": 5173 },
    "project": "{repo}-wt-{slug}",
    "occupied": { "command": ["python3", "scripts/workflow/slots_occupied.py"], "timeout_seconds": 30 }
  },

  // 环境文件渲染（可选，按序执行）
  "env": [
    {
      "template": "deploy/.env.example",
      "target": "deploy/.env",
      "inherit": { "from": "deploy/.env", "keys": ["DB_PLATFORM", "GOPROXY"] },
      "set": {
        "HTTP_PORT": "{port.api}",
        "POSTGRES_PORT": "{port.pg}",
        "WEB_PORT": "{port.web}",
        "COMPOSE_PROJECT_NAME": "{project}"
      }
    }
  ],

  // 声明式步骤（可选）
  "steps": {
    "up":    [ { "name": "db", "command": ["docker", "compose", "up", "-d", "--wait", "db"], "cwd": "deploy", "timeout_seconds": 300 } ],
    "merge": [ { "name": "gate", "command": ["python3", "scripts/workflow/gate.py", "check"] } ],
    "down":  [ { "name": "compose-down", "command": ["docker", "compose", "down", "-v"], "cwd": "deploy" } ]
  },

  "hooks": { "up": { "command": [...] } }   // 保留；同一相位不能与 steps 同时配置
}
```

### 占位符

| 占位符 | 值 | 说明 |
|---|---|---|
| `{repo}` `{slug}` `{task}` `{base}` `{branch}` | 现有 | 不变 |
| `{root}` | 渲染后的 worktree 绝对路径 | 新 |
| `{line}` | polyrepo 线名 | 新；单仓 / 无线任务渲染到 `{line}` → 运行期报错（不产出字面量路径） |
| `{slot}` | 分配到的 slot 号 | 新；无 `slots` 配置时渲染 → 报错 |
| `{project}` | `slots.project` 渲染值（未配则 `{repo}-wt-{slug}`？不：未配则报错） | 新 |
| `{port.<name>}` | `slots.ports[name] + slot` | 新；`<name>` 必须已在 `slots.ports` 声明 |

`renderTemplate` 的字符类加 `.`（`[A-Za-z0-9_-.]`）；`unknownPlaceholders` 对 `port.*` 做白名单（名字必须在 `slots.ports` 中），其余未知名照旧拒绝。

### 校验错误矩阵（新增，文案即契约）

| 输入 | 错误 |
|---|---|
| `members` 不是非空字符串数组（出现时） | `worktree.json: "members" must be a non-empty array of repo ids` |
| `members` 含重复 / 空串 | 同上 |
| `root` 落在 repoRoot 之内且 `members` 未配置 | 既有 `"root" must resolve outside the main checkout` |
| `steps.<phase>` 与 `hooks.<phase>` 同时出现 | `worktree.json: steps.<phase> and hooks.<phase> are mutually exclusive` |
| `steps.<phase>` 非数组 / 空数组 | `worktree.json: "steps.<phase>" must be a non-empty array` |
| step 缺 `command` / 非字符串数组 | `worktree.json: steps.<phase>[i].command must be a non-empty array of strings` |
| step `cwd` 绝对路径或含 `..` | `worktree.json: steps.<phase>[i].cwd must be a relative path without ".."` |
| step `timeout_seconds` 越界 | 既有同款 `must be an integer 1..3600` |
| `slots.range` 非 `[lo, hi]` 整数对 / lo>hi / lo<1 | `worktree.json: "slots.range" must be [lo, hi] with 1 <= lo <= hi` |
| `slots.ports` 空 / 值非正整数 / 键非法 | `worktree.json: "slots.ports" must map names to positive integers` |
| `slots.project` 非字符串 | `worktree.json: "slots.project" must be a string` |
| `slots.occupied.command` 非法 | 与 hooks 同款文案 |
| `env` 非数组 / 项缺 template/target | `worktree.json: "env" entries need "template" and "target"` |
| env 路径绝对 / 含 `..` | `worktree.json: env "template"/"target" must be a relative path without ".."` |
| env `set` 值非字符串 | `worktree.json: env "set" values must be strings` |
| env `inherit.keys` 非非空字符串数组 | `worktree.json: env "inherit.keys" must be a non-empty array of strings` |
| 未知占位符（含未知 `{port.x}`） | 既有 `uses unknown placeholder {x}` |

## 3. Provision（`provision.ts`）

### 3.1 slot 分配

```
occupied = {}
① occupied.command（若配置）: cwd=main checkout，超时 timeout_seconds（默认 600）；stdout 按空白/逗号切出整数 → occupied
   （非零退出 / 超时 → ok:false，失败关闭：不知道占用就不分配）
② 其他 worktree 的 env 文件: git worktree list 的每条（排除 main 与目标路径）→ 读 <wt>/<env.target>
   对每个 env.set 的 (key, template) 中形如 "{port.<group>}" 的项 → 值 parse 为整数 → slot = value - ports[group]
   落在 range 内 → occupied（证据文本带 worktree 路径与键）
③ 端口探测: 对 range 内每个未占用 slot，逐个端口 ports[name]+slot 做 TCP bind 测试（net.createServer，host 127.0.0.1，
   独占绑定）；EADDRINUSE → 占用；其它错误保守视为占用
返回 range 内最小空 slot；全占用 → ok:false
```

TCP 探测实现为 `probePortFree(port): Promise<boolean>`，单测用 `net.createServer().listen(0)` 占一个随机端口验证返回 false。

### 3.2 env 渲染

对每条 env（按序）：

1. `templatePath = <wt>/<template>` 读文本（缺失 → 报错）。
2. `targetPath = <wt>/<target>` 已存在 → 报错（`env target already exists: <rel> — refusing to overwrite`）。
3. 生效键值 = `set`（值经 `renderTemplate` 渲染）+ `inherit`（从 main checkout `<from>` 解析 `KEY=VALUE`，只取 `keys` 列出的键；`set` 同名键优先）。
4. 逐行处理模板：行首 `KEY=` 且 KEY 在生效键值里 → 换成 `KEY=<value>`；其余原样保留。
5. 生效键值里未出现在模板的键 → 文件末尾按插入顺序追加 `KEY=<value>`。
6. 写盘（atomic）。

值解析只认 `KEY=VALUE` 行（跳过 `#` 注释行与空行）；`export KEY=` 前缀剥掉（与 compose dotenv 对齐，沿用 wt_up 的实测口径）。

### 3.3 steps 执行

- `runSteps(phase, steps, vars, cwdRoot, exec, options)`：
  - 每个 step：`argv = command.map(renderTemplate)`；`cwd = resolve(cwdRoot, step.cwd ?? ".")`（校验期已拒 `..`/绝对路径）；
  - 用与 `runHook` 相同的执行与报告格式（`Hook <phase>: exit N (Xs)` + stdout/stderr 尾 4KB；steps 报告标签 `Step <name or phase[i]>`）；
  - 失败 → 立即返回 `ok:false`，错误文本含失败 step 名、exit code、输出尾部与恢复建议。
- 相位与根目录：`up` → worktree 根；`merge` → main checkout；`down` → worktree 根（拆之前）。

## 4. worktree.ts 编排变化

### 4.1 up（单仓，create:"nonllis"）

顺序（每步失败即停，失败时**不搬任务目录**）：

1. 现有守卫（配置、任务、plan、注册、分支已存在、base 上已有同名任务目录、目录残留）。
2. `git worktree add -b <branch> <path> <base>`（现有）。
3. 若 `slots`：`allocateSlot` → vars 增加 `slot` / `port.<name>` / `project`。
4. 若 `env`：`renderEnvFiles(wtRoot, mainRoot, ...)`。
5. 若 `steps.up`：`runSteps("up", ..., cwdRoot=wtRoot)`。
6. 写状态文件 `.nonllis/RUNTIME/worktrees/<task>.json`。
7. 搬任务目录（现有 rename）、写 `task.json.branch`、改本会话指针（现有）。

`create:"hook"` 分支保持现状（hook 调用 + 核验 + 搬目录 + 指针）；hooks 与 steps 互斥已在配置校验期保证。

### 4.2 merge

- 现有守卫不变；新增：若 `steps.merge` 且 `no_hook !== true` → 先 `runSteps("merge", ..., cwdRoot=main checkout)`，失败 → `ok:false`，**零 git 写**。
- 之后走现有 `hooks.merge` 或内建 `git merge --no-ff --no-edit <branch>`。

### 4.3 down

- 现有守卫不变；新增 `steps.down`（cwd = worktree 根）在拆除前执行；失败 → `ok:false`，worktree 保留。
- 拆除后（仅 `create:"nonllis"`）：对分支做保险丝删除 —— `git branch -d <branch>`；失败（未合流）→ 报告 `Branch: <b> not merged; left untouched (force deletes)`；`force: true` → `git branch -D <branch>`。`create:"hook"` 维持只报告。
- 成功后删状态文件。

### 4.4 polyrepo 任务树（`members` 非空）

判定：`config.members !== undefined`。所有 polyrepo 动作要求 `ws.repos !== undefined`（否则 `ok:false`：`worktree.json declares members but .nonllis/repos.json is missing`）。

**up**：

1. 线：`task.json.line` → 否则任务目录路径 `tasks/lines/<line>/<task>` 推导；无 → `ok:false`（`task <name> has no line; polyrepo task trees need one`）。
2. 成员：`config.members` 按 manifest 顺序映射 RepoView（缺 id → `ok:false`）。
3. 每成员：线常驻检出 `<checkoutRoot>/<lines.dir>/<line>/<repo.path>` 必须存在（否则 `line checkout missing: … (create the line checkout first)`）；`git -C <lineCheckout> rev-parse --abbrev-ref HEAD` 得基底（`HEAD`/失败 → 报错）。
4. 守卫：分支在任一成员仓已存在 → 拒；目标路径已存在 → 拒（`force` 只放行空目录）；`task.json.worktree_path` 已设 → 拒（`task already has a worktree bound: …`）。
5. 创建：按成员序 `git -C <memberMainCheckout> worktree add -b <branch> <wtPath>/<repo.path> <base>`；失败 → 回滚已建成员（`worktree remove --force` + `branch -D` + `rmdir` 空目录）后 `ok:false`。
6. `slots` / `env` / `steps.up` 若配置同样执行（vars 含 `{line}`；cwd 相对 `wtPath`）。
7. 写 `task.json`（不改任务目录位置）：`branch`；extra 增 `worktree_path`（相对纪律根 posix）、`base_branch`（首个成员基底）、`worktree_bases`（`{ repoId: base }`）。
8. 写状态文件；**不动指针**（任务根仍在纪律根）。

**merge**：

1. 任务 `in_progress`；`worktree_path` 可信（`safeWorktreePath` 语义：相对、无 `..`、无反斜杠/控制字符）或按模板渲染得到；每成员 worktree 存在且已注册。
2. 每成员 worktree 未提交改动检查（`allow_dirty` 放宽）；任务目录未提交检查不适用（任务目录不在 worktree）。
3. `steps.merge` 门禁（cwd = 纪律根）。
4. 逐成员：`git -C <lineCheckout> merge --no-ff --no-edit <branch>`；失败 → `git -C <lineCheckout> merge --abort`，报告已合成员与失败成员（已合成员重跑幂等）。
5. 报告：每成员合入结果；下一步 `/nonllis-finish`（archive/journal 在纪律根做）。

**down**：

1. 任务状态守卫（同单仓，归档后视为 completed）。
2. 每成员 worktree 脏检查（force 放宽）。
3. `steps.down`（cwd = `wtPath`）。
4. 逐成员 `git -C <memberMainCheckout> worktree remove --force <wtPath>/<repo.path>` + `worktree prune`。
5. 分支保险丝删除（同 4.3，每成员各判一次）。
6. 清 `task.json.worktree_path` 与 `worktree_bases`（`branch` / `base_branch` 保留）；删状态文件；若路径是空目录则 `rmdir`。

**status**：

- 现有四段 + 每成员仓 worktree 行（`  <label> <branch> <dirty> task <name>` 或 polyrepo 的成员行 `  <repoId>: <branch> <dirty>`）；检查分支与 `task.json.branch` 一致、worktree 是否已合入（`merge-base --is-ancestor`）；anomaly：`worktree_path` 指向缺失目录、成员 worktree 未注册、状态文件指向不存在的路径。

## 5. 状态文件与注入

### 5.1 状态文件

路径：`<repoRoot>/.nonllis/RUNTIME/worktrees/<task>.json`（repo 级，跨 checkout 共享；`RUNTIME/` 已在 .gitignore 惯例内）。

```json
{
  "task": "12-16-foo",
  "slug": "foo",
  "path": "../non-erp-wt/foo",
  "branch": "feat/foo",
  "slot": 2,
  "ports": { "pg": 5434, "api": 8082, "web": 8090, "vite": 5175 },
  "project": "erp-wt-foo",
  "env": ["deploy/.env"]
}
```

- 写入：声明式 `up` 成功后（atomic）；hook 模式可由 hook 写（文档化）。
- 读取：注入（每轮）、`status`。损坏 → 注入静默跳过，`status` 报 anomaly。
- 删除：`down` 成功后。

### 5.2 `Worktree env:` 行（context.ts）

位置：state 段 `Code root:` 之后、`Tier:` 之前。形态（字段固定顺序，缺省跳过）：

```
Worktree env: slot=2 ports=pg:5434,api:8082,web:8090,vite:5175 project=erp-wt-foo env=deploy/.env
```

- 仅当活动任务有可读状态文件且至少一个字段非空时输出；否则整行省略（注入字节不变）。
- 端口按 `ports` 对象插入顺序（配置顺序），值确定、无时间戳。

### 5.3 `Specs to read:` 行（spec-routing.ts + context.ts）

采集（index.ts `before_agent_start`，仅当有活动任务时）：

1. 代码根：
   - 单仓：任务根所在 checkout（`<repoRoot>/<pointer.checkout>` 的 canonical 路径）——spec 是分支作用域。
   - polyrepo：`task.json.worktree_path` 可信 → 每成员 `<checkoutRoot>/<worktree_path>/<repo.path>`；否则 `ws.repos` 的 `root`；外加纪律根（`checkoutRoot`）自身。
2. 改动文件（每代码根，`prefix` = 成员仓 path，纪律根为 ""）：
   - `git status --porcelain` → 解析每行路径（rename 取 `->` 后半；去引号；目录尾 `/` 保留）；
   - `git diff --name-only <base>...HEAD`：base 候选 = `task.json.worktree_bases[repoId]` → `base_branch` → `main` → `master`，取第一个 `rev-parse --verify` 成功的；全失败则跳过；
   - 产出候选匹配串：`relPath` 与（prefix 非空时）`prefix + "/" + relPath`。
3. spec 扫描：`<spec 根>/.nonllis/spec/` 递归所有 `.md`；解析 front matter（与 docs.test 同款极简解析：`applies-to` 列表 + `read-when` 字符串，结束分隔符独占一行）。
4. 匹配：候选串对某条 applies-to 条目：
   - 完全相等；或
   - 条目为目录前缀（`path.startsWith(entry + "/")`）；或
   - 条目含 `*`：`*` → `[^/]*`，`**` → `.*` 的正则匹配。
5. 输出：命中的 spec 相对 spec 根的路径（posix），排序去重，最多 6 条，超出追加 `+N more`。

注入位置：state 段 `Tier:` 之后、`Others:` 之前：

```
Specs to read: .nonllis/spec/worktree.md, .nonllis/spec/tier.md
```

零命中 → 整行省略。

性能护栏：只在活动任务存在时做；每次 git 调用超时 3000ms（与 workspace.ts 同）；单根最多 2 条 git 调用；失败一律降级（不出行），不阻塞注入。

## 6. 兼容性与回滚

- 新字段全部可选；旧 `worktree.json` 校验与行为不变（`create:"hook"` 是既有回归锚点）。
- 无 `Worktree env:` / `Specs to read:` 数据时，state 段字节与改造前一致（既有 context.test.ts 快照是护栏）。
- 回滚点：schema 校验（`worktree-config.ts`）是纯函数；provision/spec-routing 是新增模块，可整文件移除而不影响既有路径。

## 7. 关键取舍

1. **不猜项目语义**：slots 只内建通用占用源（其他 worktree 的 env 文件 + 本机端口 bind 探测）；docker 容器/卷这类项目知识留给 `slots.occupied.command`（声明命令，不内建语义）。
2. **polyrepo 基底取线常驻检出当前分支**：不在 worktree.json 复制 `lines.conf` 的 `backend_branch`/`frontend_branch`（同一事实两处维护必漂移）；`line.sh` 负责把线检出对齐到线分支。
3. **polyrepo 不搬任务目录**：任务目录在纪律根（`.nonllis/tasks/lines/<line>/<task>`），任务树只含成员仓 worktree；指针不动。
4. **down 的分支保险丝**：`create:"nonllis"` 下 `git branch -d` 删已合流分支（未合流保留报告，`force` 才 `-D`）——hook 模式过去由项目脚本做这件事，接管后由 nonllis 做，语义对齐。
5. **`Specs to read:` 只给路径不贴正文**：spec 哲学是「路由表不是必读清单」，注入路径让模型自己按 `read-when` 判断；正文注入会膨胀上下文。
6. **注入保持确定性**：新行只由盘上状态决定（无时间戳），并遵守「无数据不出行」的字节稳定约定。

## 8. 实施切片（每片 ≤45 分钟，自带验证命令）

| # | 内容 | 验证命令 |
|---|---|---|
| S1 | `worktree-config.ts` schema 扩展（members/slots/env/steps/新占位符）+ 校验矩阵 | `npx vitest run test/unit/worktree-config.test.ts && npx tsc --noEmit` |
| S2 | 新增 `provision.ts`（allocateSlot / renderEnvFiles / runSteps / 状态文件）+ 单测 | `npx vitest run test/unit/provision.test.ts` |
| S3 | `worktree.ts` 单仓声明式 up/merge/down（env/steps/状态文件/分支保险丝） | `npx vitest run test/unit/worktree.test.ts` |
| S4 | `worktree.ts` polyrepo 任务树（up/merge/down/status） | `npx vitest run test/unit/worktree.test.ts` |
| S5 | 新增 `spec-routing.ts`（front matter 解析 + applies-to 匹配 + 改动文件采集）+ 单测 | `npx vitest run test/unit/spec-routing.test.ts` |
| S6 | `context.ts` + `index.ts` 注入两行（`Worktree env:` / `Specs to read:`）+ 测试 | `npx vitest run test/unit/context.test.ts test/unit/index.test.ts` |
| S7 | spec 文档（拆 `worktree.md`、登记 index.md、workflow.md 口径）+ 全量 | `npm test && npm run typecheck` |
