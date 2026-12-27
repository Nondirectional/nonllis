---
applies-to:
  - extensions/nonllis/close.ts
  - extensions/nonllis/pointers.ts
  - extensions/nonllis/worktree.ts
  - .nonllis/worktree.json
  - test/unit/worktree.test.ts
  - extensions/nonllis/tasks.ts
  - extensions/nonllis/workspace.ts
read-when: 改动 checkout 根解析、会话指针、start 收养、archive/journal 收口守卫，或 nonllis_worktree 的 up/merge/down/status 编排与 hook 契约；声明式装配（slots/env/steps/polyrepo 任务树）见 worktree-provision.md
max-lines: 160
---
# Worktree 契约（checkout 根 vs 仓库主工作树）

> 来源：任务 `12-10-worktree-p0p1`（PRD/design 在同名任务目录）。起因是 non-erp 在专属 worktree 里开发时踩到的死锁与双副本分叉。
> 本文件只管 checkout 根 / 指针 / 收口守卫 / hook 契约；`worktree.json` 的声明式部分（slots / env / steps / polyrepo 任务树）
> 与 `Worktree env:` / `Specs to read:` 注入行在 [`worktree-provision.md`](./worktree-provision.md)。

## What

`git worktree` 下 nonllis 的一切状态按**作用域**分家，不是一股脑塞进「离我最近的 `.nonllis/`」：

| 数据 | 作用域 | 落点 |
|---|---|---|
| `tasks/<name>/{task.json,prd.md,design.md,research}` | 分支 | 当前 checkout（随分支合流） |
| `spec/`、`workflow.md` | 分支 | 当前 checkout |
| 会话 active 指针 | 仓库 + 会话 | `<repoRoot>/.nonllis/RUNTIME/sessions/<sessionKey>.json` |
| `active-task` 镜像 | 仓库 | `<repoRoot>/.nonllis/RUNTIME/active-task`（旧格式，无尾随换行） |
| `archive/` 移动、`journal-*.md` 追加 | 仓库（主 checkout 独占） | 主 checkout |

- `checkoutRoot`：`findRoot` 找到的最近 `.nonllis/`。
- `repoRoot`：`git worktree list --porcelain` **首条** `worktree <path>`；非 git / 首条失效 → 降级 `repoRoot = checkoutRoot`、`isWorktree=false`。
- 路径一律 realpath 规范化：macOS 上 `/tmp` → `/private/tmp`，不统一会把同一个目录判成两个 checkout（`workspace.ts canonicalPath`）。

## 会话指针

```json
{"task":"12-10-add-login","checkout":".","branch":"feat/x","updated_at":"2026-12-10T03:11:00.000Z"}
```

- `checkout` 是**相对 `repoRoot`** 的路径（主 checkout 为 `"."`；worktree 通常形如 `../<repo>-wt/<slug>`，`..` 是正常值）。读取时只拒绝绝对路径与反斜杠，其余原样使用。
- 读取链：本会话文件 → `active-task` 镜像 →（worktree 时）本 checkout 镜像。
- Codex 使用 `cx-` 加线程 ID 的完整 SHA-256 小写十六进制摘要，pi 沿用原键。镜像指向其他会话持有的任务时，两个宿主都按无任务处理，须显式指定名称接管。无持有者的旧镜像保持兼容。见 [Codex CLI](./codex-cli.md)。
- `task: null` 是**墓碑**：本会话已清空，禁止再回退到镜像（否则 `finish` 后会继承别的会话刚写的任务）。
- `archive` 清掉指向该任务的会话文件与镜像，保留其他客户线仍有同名活动目录的会话文件。`finish` 只清本会话。
- Pi 与 Codex 渲染快照时不写墓碑或删除镜像。用 `readActiveTask(ws, { readOnly: true })`，直接调用 `readActiveTask(ws)` 可能写盘。失效指针清理由工作区校验通过的工具调用处理。
- 边界：worktree 会话的 stale 清理会往 `<repoRoot>/.nonllis/RUNTIME/` 写自己的墓碑（只写自己的 key，不改别人的）——这是「仓库级 RUNTIME + 会话级分片」的预期行为，不是越界写主 checkout 的工作树。

## 任务根 vs 代码根

pi 的会话 cwd 在构造时定死、没有 setter（`newSession` / `fork` 也不接受目标 cwd）——**会话 = cwd**。nonllis 不试图切 cwd，而是把「任务根」（任务目录/工件在哪）与「代码根」（实现代码在哪）分开表达：

| 概念 | 来源 | 单仓 worktree（non-erp） | polyrepo 任务树（biohub） |
|---|---|---|---|
| 会话 cwd | pi，不可变 | 主 checkout | `lines/<line>/` |
| 任务根 | 指针 `checkout` | worktree（`up` 后指针指过去） | 纪律根 `.nonllis/tasks/lines/<line>/`（不动） |
| 代码根 | 注入 `Code root:` 行 | 任务根所在 checkout 的绝对路径 | `task.json.worktree_path` + 成员仓 path |

- `up` 成功**不再清本会话指针**：改为 `writeOwnPointer(..., checkoutOverride = 相对 repoRoot 的 worktree 路径)`。`readActiveTask` 按 `own.checkout` 找到 worktree 里的任务目录，主仓会话继续持有任务；新开会话降为可选项。
- 注入：任务根 ≠ 会话 checkout（单仓），或 `task.json.worktree_path` 非空且可信（polyrepo：相对、无 `..`、无反斜杠）时，`Task:` 行后、`Tier:` 行前加一行 `Code root:`：
  - 单仓：`Code root: <任务根 checkout 绝对路径>`
  - polyrepo：`Code root: backend=<纪律根>/<worktree_path>/<path>, frontend=…`（manifest 顺序，限任务树实际成员，详见 [成员范围](./worktree-provision.md)）
  - 两者都不成立时不出本行（注入字节不变）。
- `start`（幂等 / 收养路径）在任务根 ≠ 会话 checkout 时返回文本同样带 `Code root:` 与一句绝对路径纪律说明（文件工具用绝对路径、git 用 `git -C <Code root>`）；不拦（pi 无法机器拦截内置工具落点）。
- spec 是分支作用域：单仓下任务在 worktree 时 spec 的权威副本在任务根 checkout，读/写用 `<Code root>/.nonllis/spec/...`；polyrepo 的 spec 恒在纪律根，不随任务树移动。

### 启动与重入的归属检查

- `start` 定位任务前记录原检出，定位后核对目标目录和实际任务树成员。即使旧任务没有分支信息，也要观察任务树的检出，不能只检查常驻成员。跨检出发现任务时从目标取分支，在主检出与关联检出之间双向核实。
- `branch` 只从完整引用去掉 `refs/heads/`，保留分离头 `HEAD`。分支与标签都叫 `main` 时，Git 的缩写可为 `heads/main`，而 `heads/main` 本身也可以是真实分支名。
- 两棵关联工作树都有同名任务时，按会话已持有的任务目录重入。缺少唯一依据，或当前检出与指针目标各有同名副本时，先消除歧义。合流后的接续要核实原检出登记和原任务目录的缺失。查询超时或读到悬空链接都不能当作已清理。不能按枚举顺序任选其一，否则可能在甲仓升档却推荐乙仓规范。
- 写任务或指针前复核记录、计划、成员和原会话。返回工具回执前再次核对。写入后才观察到切换时，保留已完成操作的事实，撤回旧指引并提示重新核实。无锁检查不能保证任意瞬时变化都可见。

## 错误矩阵

| 场景 | 结果 |
|---|---|
| worktree 里 `archive` / `journal` | `ok:false` + 主 checkout 绝对路径 + 下一步；**零写盘** |
| worktree 里 `close` | 写入前拒绝，先合入再到主检出执行。参见 [自动收尾](./commit-workflow.md#自动收尾)。 |
| `archive` 时任务目录只在某个 linked worktree | `ok:false`，要求 `git merge --no-ff <branch>` 后重试；不自动搬副本 |
| `start` 遇到已 `in_progress` 但本会话无指针 | **收养**：写指针，返回 `Adopted <name>`，不覆写 `task.json.branch`；任务根在别的 checkout 时文本带 `Code root:` 与绝对路径纪律 |
| 主仓会话持有 worktree 任务（`up` 后常态） | 指针 `checkout` 指向 worktree，注入 `Task: (in worktree <rel>)` + `Code root: <绝对路径>`；`start` 幂等返回也带 `Code root:` |
| polyrepo task.json 带 `worktree_path` | 注入 `Code root: <id>=<纪律根>/<worktree_path>/<path>, …`；绝对路径 / 含 `..` → 不出本行 |
| 同一任务已被别的会话持有 | 收养成功 + `Note: also active in session <key8>` |
| 指针目标目录在两个 checkout 都找不到 | 判 stale，注入 `Stale pointer ignored` 并提示编辑前核实。只读时保留会话文件与共享镜像 |
| 注入里的任务目录在别的 checkout | `Task:` 行追加 `(in worktree <rel>)`；在主 checkout 则写 `(in the main checkout)` |
| 主工作树不可解析（非 git / prune / bare） | 降级单根，注入不出 `Checkout:` worktree 标记，守卫不触发 |
| 裸仓（bare + linked worktree） | 无主工作树 → 同样降级单根（否则收口指令指向一个没有工作树的路径） |

## worktree 生命周期（`nonllis_worktree`）

配置 `<repoRoot>/.nonllis/worktree.json`（主 checkout 一份，worktree 只读同一份）：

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

| 规则 | 说明 |
|---|---|
| 占位符 | `{repo}` `{slug}` `{task}` `{base}` `{branch}`（声明式部分另有 `{root}` `{line}` `{slot}` `{project}` `{port.<name>}`，见 `worktree-provision.md`）；`{slug}` = 显式参数 → 否则任务名去 `^\d{2}-\d{2}-`；不合法就要求显式传，不猜 |
| `root` | 渲染后必须落在 repoRoot **之外**；绝对路径、未知占位符、空值都在校验期拒绝 |
| `create:"hook"` | 必须有 `hooks.up`；hook 成功且 `git worktree list` 核验通过后，nonllis 才搬任务目录（顺序不可反） |
| hook 执行 | argv 数组、不经 shell、cwd = 主 checkout、默认 timeout 600s（上限 3600）；输出各截尾 4KB；**不注入环境变量**（`pi.exec` 无 `env`，需要就用 `bash -c`） |
| `up` | rename 任务目录（**不复制**）→ 写 `task.json.branch`（原值为空/`main`/同值时）→ 本会话指针改指 worktree（checkout = 相对 repoRoot 的 worktree 路径，不再清空）；拒绝 base 上已提交同名目录、非法分支名、非空路径（`force` 只清空目录，文件直接拒） |
| `merge` | 合流后核验任务目录回到主 checkout：缺则首行报 anomaly 且**不写指针**（写一条指向不存在目录的指针等于制造 stale）；任务目录只在 worktree 且未提交 → 合流前就拒绝 |
| `down` | 主仓已归档 → worktree 副本的 `in_progress` 视为过期视图，放行；分支处置：`create:"hook"` 只报告现状（**不删**，归项目脚本），`create:"nonllis"` 走分支保险丝（已合流删 / 未合流留 / `force` 删，见 `worktree-provision.md`）；拒绝 in_progress / 脏 / 未提交任务目录（`force` 放行）；未注册残留用 `force` 清目录 |
| 「脏」的口径 | 任务目录**整体未跟踪**时整块忽略（up 刚搬进来的形态）；一旦目录里有任何已跟踪文件，目录内的新增/修改/删除**全部算脏**——否则 `remove --force` 会静默丢掉「已跟踪 task.json + 新增 design.md」这种半提交状态 |
| 已知限制 | `locked` worktree 需要 `git worktree unlock` 后单次 `--force` 才删得掉；status 目前不预警 locked |
| 失败回滚 | hook 失败**不回滚**已创建的 worktree（避免删掉 hook 写的 slot/env）；任务目录保证未搬，`status` 会报出半装配状态 |
| 与 `nonllis_task status` 分工 | `nonllis_worktree status` 答「装配对不对」，`nonllis_task status` 答「任务与指针跨 checkout 是否一致」 |

## 性能代价

`list` 的 `Worktrees:` 段与 `status` 的 tasks 段会对每个 checkout 的每个任务跑一次 `git ls-files`（3s 超时上限/次）。worktree × 任务数多时会变慢，但只在显式调用时发生。每轮注入在有活动任务时会跑 `Specs to read:` 的采集（改动采集每根最多 3 次 Git 查询，登记与检出检查另计，见 `worktree-provision.md`）。

## Why

non-erp 的现场：主仓 `start` 过任务后，worktree 侧 `start` 永远报 `already in_progress` → worktree 指针建不起来 → 注入显示 `no_task`；同时任务目录在两处各有一份未跟踪副本、`task.json.branch` 分叉，合流时 untracked 冲突。根因是「一个 root 装三种作用域」。归属分家后，这些症状从结构上不会出现。

## Wrong vs Correct

```ts
// Wrong：worktree 里就地归档 + 就地记 journal
//   → 分支上多出 rename 提交；两个 worktree 并行追加同一 journal → 稳定冲突
await runTaskAction({ action: "archive" }, wtWs, …);
await runJournal({ … }, wtWs, exec);

// Correct：worktree 只实现 + 提交；合流后回主 checkout 收口
await runTaskAction({ action: "archive" }, mainWs, …);   // wtWs.isWorktree === true 时会被拒绝
await runJournal({ … }, mainWs, exec);
```

```ts
// Wrong：手工把任务目录从主仓 mv 进 worktree（non-erp 旧 workflow 的临时对策）
//   → 两边 task.json 分叉，靠人记住谁是最新
// Correct：`up` 后本会话指针已指向 worktree 的任务根（不清空）；在主仓会话里 start 收养，
// 按注入的 Code root 用绝对路径改代码（`git -C <Code root>` 做 git）
await runTaskAction({ action: "start", name }, mainWs, packageRoot, exec); // → Started / Adopted + Code root
```

## 相关文件

- 实现：`extensions/nonllis/workspace.ts`、`pointers.ts`、`tasks.ts`（`readActiveTask` / `locateTaskDir` / `actionStatus`）、`worktree.ts`、`worktree-config.ts`；声明式部分 `provision.ts` / `spec-routing.ts` 见 `worktree-provision.md`
- 设计：`docs/design.md` §2（RUNTIME 作用域）、§3.1–3.3、§3.5（action 表）、§3.7（`nonllis_worktree`）、§5.5（hook 契约）、§9（错误矩阵）
- 注入表现：`context.ts` 的 `Checkout:` / `Others:` / `Code root:` 行
