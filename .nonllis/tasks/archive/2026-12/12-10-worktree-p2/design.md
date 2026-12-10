# worktree P2 设计

## 1. 配置：`.nonllis/worktree.json`

```ts
export interface HookConfig {
  /** argv，不经 shell；每个元素渲染占位符。非空字符串数组。 */
  command: string[];
  /** 超时秒数，默认 600，上限 3600。 */
  timeout_seconds?: number;
}

export interface WorktreeConfig {
  /** 谁创建 worktree：nonllis 自己 or 项目 hook。默认 "nonllis"。 */
  create: "nonllis" | "hook";
  /** worktree 路径模板，相对 repoRoot；支持 {repo} {slug} {task} {base}。必填。 */
  root: string;
  /** 分支模板，默认 "feat/{slug}"；支持 {slug} {task} {base}。 */
  branch?: string;
  hooks?: { up?: HookConfig; merge?: HookConfig; down?: HookConfig };
}
```

### 1.1 占位符

| 占位符 | 值 |
|---|---|
| `{task}` | 任务目录名（如 `12-10-sales-delivery`） |
| `{slug}` | `slug` 参数 → 否则任务名去掉 `^\d{2}-\d{2}-`；必须匹配 `^[a-z0-9][a-z0-9-]*$`，否则报错要求显式 `slug` |
| `{repo}` | `basename(repoRoot)` |
| `{base}` | `up` 的基线分支：`base` 参数 → 当前分支（主 checkout）→ `main` |
| `{branch}` | 渲染后的分支名（仅 hook 里可用于文案，不参与递归渲染） |

渲染器是纯函数 `renderTemplate(template, vars)`：未知占位符原样保留，由校验期拒绝（`{repo}`/`{task}`/`{slug}`/`{base}`/`{branch}` 之外出现 `{...}` → 报错，避免拼出 `{slugx}` 之类的半成品路径）。

### 1.2 校验矩阵（全部返回 `ok:false`，零写盘）

| 输入 | 错误文本（测试按子串断言） |
|---|---|
| 文件不存在 | `no .nonllis/worktree.json in <repoRoot> — create it first (schema: .nonllis/spec/worktree.md)` |
| JSON 解析失败 | `worktree.json is not valid JSON: <message>` |
| `root` 缺失/非字符串/空 | `worktree.json: "root" must be a non-empty relative path` |
| `root` 绝对路径或以 `..` 逃出后落在 repoRoot 内/同 | `worktree.json: "root" must resolve outside the main checkout` |
| `create` 非法 | `worktree.json: "create" must be "nonllis" or "hook"` |
| `hooks.*.command` 非非空字符串数组 | `worktree.json: hooks.up.command must be a non-empty array of strings` |
| `timeout_seconds` 非正/超 3600 | `worktree.json: hooks.up.timeout_seconds must be 1..3600` |
| 未知占位符 | `worktree.json: "root" uses unknown placeholder {foo}` |

> `root` 判定用 `resolve(repoRoot, rendered)` 后的绝对路径：必须是 repoRoot 的并列目录或更深但**不在** repoRoot 之内；落在 repoRoot 内一律拒绝（防止 `git worktree add` 建进自己的工作树）。

## 2. 模块

```
extensions/nonllis/
  worktree-config.ts   # 类型 + loadWorktreeConfig(exec? 不需要) + 校验 + renderTemplate（纯，单测密集）
  worktree.ts          # runWorktreeAction(params, ws, exec) → up/merge/down/status
  index.ts             # 注册工具；新增 makeFreeExecFn(pi.exec, defaultCwd)（尊重显式 cwd）
  git.ts               # 新增 worktreeList(exec, dir)（复用 workspace.parseWorktreeList）+ worktreeRemove/prune? 直接在 worktree.ts 里调 exec
```

依赖方向：`worktree.ts → worktree-config.ts / workspace.ts / pointers.ts / tasks.ts（taskDir/readTask/writeTask 复用）`。
`workspace.ts` 已有 `parseWorktreeList`、`checkoutRelPath`、`repoLevelActionError` 可复用，不重复实现。

## 3. 动作契约

所有动作的返回统一 `{ ok: true, text } | { ok: false, error }`（与 tasks/journal 一致）。
所有动作先跑同一段前置：`loadWorktreeConfig(ws.repoRoot)`、`ws.isWorktree`（`status` 例外，允许在 worktree 里只读调用）、
任务解析（`task` 参数 → 本会话指针 → 报 `no active task; pass task: <name>`）。

### 3.1 `up`

参数：`task?`, `slug?`, `base?`, `force?`（已存在时不做用，见下）。

状态机：

1. 拒绝：`ws.isWorktree` → `up must run in the main checkout (<repoRoot>)`。
2. 解析任务目录：必须在 `ws.checkoutRoot` 存在（`<main>/.nonllis/tasks/<name>`）；不存在 → 错误附「任务可能在别的 checkout，用 nonllis_task list 查」。
3. 渲染路径/分支。`force` 只放行「路径存在但不在 `git worktree list` 里且为空目录」一种情况，其它一律拒绝。
4. 拒绝：`git worktree list` 已含该路径；分支已存在（`git rev-parse --verify refs/heads/<branch>` 成功）。
5. `create: "nonllis"`：`git worktree add -b <branch> <path> <base>`（超时 60s；失败 → 原样回传 stderr）。
   `create: "hook"`：跑 `hooks.up`（必须有，否则配置校验期就报 `create=hook requires hooks.up`）；
   成功后重新 `git worktree list` 核验：路径存在且 `branch` 字段等于分支名，否则报 `hook finished but git worktree list has no <path> (<branch>) — inspect the worktree, then nonllis_worktree down`。
6. **搬任务目录**：`renameSync(<main>/.nonllis/tasks/<name>, <path>/.nonllis/tasks/<name>)`；目标已存在 → 拒绝（在搬之前检查）；rename 跨设备失败 → 报错并提示 `mv`。
7. 写 `task.json.branch = <branch>`（仅当原值为 `null` / `main` / 同值；其它 → 不写，输出 `Branch note:`）。
8. 清本会话指针（墓碑），输出：

```
Up <name>
Worktree: <绝对路径>
Branch: <branch> (<create 模式>)
Task dir: moved to the worktree
This session's pointer was cleared — the task now lives in the worktree.
Next: cd <绝对路径> && start a session there, then nonllis_task start (it will adopt).
```

hook 输出（若有）附在末尾：`Hook up: exit 0 (12.3s)` + 尾部 4KB。

### 3.2 `merge`

参数：`task?`, `allow_dirty?`, `no_hook?`（跳过项目 hook，用默认 git merge）。

1. 拒绝：`ws.isWorktree`；task 不存在；`task.json.status !== "in_progress"` → `merge needs an in_progress task (status: <s>)`。
2. 定位 worktree：渲染路径 → `git worktree list` 找条目；无 → `no worktree for <task> at <path>`
3. 拒绝：worktree 目录不在盘上 → 报 stale（附 `git worktree prune` 提示）；`dirtyCount > 0` 且非 `allow_dirty` → 错误列前 5 个脏文件。
4. 分支：以 `git worktree list` 的条目为准；与 `task.json.branch` 不一致时输出 `Branch note:`（不阻断）。
   前置：任务目录只在 worktree 且未提交到分支 → 拒绝（untracked 不参与 merge，合流后目录回不来，archive 会找不到）；
   主 checkout 有 `MERGE_HEAD` → 拒绝并提示先收尾/`git merge --abort`。
5. 跑 `hooks.merge`（cwd = 主 checkout；无 hook 且非 `no_hook` → 默认 `git merge --no-ff --no-edit <branch>`）。
6. 成功后核验任务目录回到 `<main>/.nonllis/tasks/<name>`：缺 → 首行输出 anomaly `task dir NOT in the main checkout after merge …`，仍 `ok:true`（合流本身成功）但**不写指针**。
7. 目录在 → 本会话指针指向该任务（checkout `.`）。输出：

```
Merged <name>
Branch: <branch> → main (hook: wt_merge.py, exit 0)
Task dir: present in the main checkout
Next: /nonllis-finish — archive in the main checkout (journal too).
```

### 3.3 `down`

参数：`task?`, `force?`。

1. 拒绝：`ws.isWorktree`。
2. 定位 worktree（同 merge）；不存在（已回收）→ `ok:true`：`No worktree for <name> (already down)`（幂等）；路径在但未注册（hook 半装配）→ 非 force 报错，`force` 删目录并返回 `Removed unregistered leftover`。
3. 拒绝（非 force）：task `in_progress`（**主仓已归档则不拦**——`tasks/archive/*/<name>` 存在时把 worktree 副本的 in_progress 当过期视图）；
   worktree 脏（列前 5 个；任务目录里的未跟踪项忽略，**已跟踪文件的修改算脏**，否则 `remove --force` 会丢改动）；
   worktree 内任务目录存在但未提交（`git -C <path> ls-files --error-unmatch .nonllis/tasks/<name>` 失败）→ 点明「down 会删掉未提交的任务目录」。
4. 跑 `hooks.down`（cwd = 主 checkout）；无 hook → `git worktree remove <path>`（脏时加 `--force` 若 force）+ `git worktree prune`。
5. 核验 `<path>` 已消失（hook 可能没删）；未消失 → 错误 `worktree still present after down: <path>`。
6. 输出分支是否仍存在（`rev-parse --verify`）+ 提示容器/端口归 hook。不删分支。

### 3.4 `status`

```
config: .nonllis/worktree.json (create: hook, root: ../non-erp-wt/{slug}, branch: feat/{slug})
hooks: up=python3 scripts/workflow/wt_up.py {slug} (900s), merge=…, down=not configured
worktrees:
  ../non-erp-wt/x   feat/x   3 dirty   task 12-10-x
checks:
  ok   ../non-erp-wt/x branch matches task.json
  warn ../non-erp-wt/x task dir is untracked (down would delete it)
anomalies:
  none
```

- 配置缺失时 `config: no .nonllis/worktree.json` + `anomalies: none`（不是崩溃）。
- 五类 worktree anomaly：路径缺失、未注册、分支与 `task.json.branch` 不符、任务目录在 worktree 里未提交、任务目录双副本（主 checkout 与某 worktree 同名）。
- 另加一条：worktree 里出现 `RUNTIME/sessions/*.json` → 报 `session pointer inside a worktree: <rel>`（P1 契约：RUNTIME 只在 repoRoot）。

## 4. hook 执行器

```ts
interface HookResult { code: number; killed: boolean; stdout: string; stderr: string; seconds: number }

async function runHook(exec: ExecFn, hook: HookConfig, vars, cwd, signal): Promise<HookResult>
```

- `exec(hook.command[0], rendered.slice(1), { cwd, timeout: timeout_seconds * 1000, signal })`；
- `ExecFn` 扩展 `signal?: AbortSignal`（`git.ts` 现有调用不传，行为不变）；
- 头部输出（如有）:`Hook <name>: exit <code> (<s>)`；stdout/stderr 各截尾 4096 字符，超长前加 `… (truncated)`；
- `killed` → 错误里写明「超时或取消」，不回滚。

## 5. 与 P1 的接缝

- `ws.isWorktree` 判定用 `workspace.ts` 现成字段，不新造。
- 任务目录读写复用 `tasks.ts` 的 `taskDir()`；`readTask/writeTask` 若未导出则导出（不改语义）。
- 指针写清复用 `pointers.ts`（`writeOwnPointer` / `clearOwnPointer`），不直接碰文件。
- `merge` 后指针指向任务 → 下一轮注入直接显示 in_progress，`archive` 可用。

## 6. 测试计划（`test/unit/worktree-config.test.ts` + `worktree.test.ts`）

| 组 | 用例 |
|---|---|
| 配置 | 缺文件/坏 JSON/坏 create/绝对 root/root 落在 repoRoot 内/空 command/坏 timeout/未知占位符/默认 branch/占位符渲染（{repo} {slug} {task} {base} {branch}） |
| up | 默认模式 happy path（真 git：worktree 在、分支在、任务目录只在 worktree、task.json.branch 更新、指针清空、输出含路径与 cd）；hook 模式（假脚本 + 核验）；hook 失败（任务目录未搬、worktree 未注册时错误）；拒绝矩阵 ×4 + 每条 treeHash 双侧零写盘 |
| merge | 默认 merge 产生 merge commit；任务目录回到主 checkout；指针指向任务；脏 → 拒绝零写盘 + allow_dirty 放行；非 in_progress 拒绝；hook 模式透传 {slug} |
| down | 默认模式删 worktree 留分支；幂等（已 down）；in_progress 拒绝；任务目录未提交拒绝；force 放行；拒绝零写盘 |
| status | 四种异常各一条；配置缺失不崩溃；worktree 内只读调用 |

真 git 用例沿用 `workspace.test.ts` 的 `GIT_AVAILABLE` 守卫与 `git init` + 提交夹具；hook 用 `bash -c '...'` 写标记文件，避免依赖 python。
