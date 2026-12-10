# Worktree 契约（checkout 根 vs 仓库主工作树）

> 来源：任务 `12-10-worktree-p0p1`（PRD/design 在同名任务目录）。起因是 non-erp 在专属 worktree 里开发时踩到的死锁与双副本分叉。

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
- `task: null` 是**墓碑**：本会话已清空，禁止再回退到镜像（否则 `finish` 后会继承别的会话刚写的任务）。
- `archive` 清掉所有指向该任务的会话文件与镜像；`finish` 只清本会话；不自动删别人的指针。
- 边界：worktree 会话的 stale 清理会往 `<repoRoot>/.nonllis/RUNTIME/` 写自己的墓碑（只写自己的 key，不改别人的）——这是「仓库级 RUNTIME + 会话级分片」的预期行为，不是越界写主 checkout 的工作树。

## 错误矩阵

| 场景 | 结果 |
|---|---|
| worktree 里 `archive` / `journal` | `ok:false` + 主 checkout 绝对路径 + 下一步；**零写盘** |
| `archive` 时任务目录只在某个 linked worktree | `ok:false`，要求 `git merge --no-ff <branch>` 后重试；不自动搬副本 |
| `start` 遇到已 `in_progress` 但本会话无指针 | **收养**：写指针，返回 `Adopted <name>`，不覆写 `task.json.branch` |
| 同一任务已被别的会话持有 | 收养成功 + `Note: also active in session <key8>` |
| 指针目标目录在两个 checkout 都找不到 | 判 stale，清本会话指针，注入 `Stale pointer cleared`；若该任务被别的会话认领，只注入 `Stale pointer ignored: …`、不动共享镜像 |
| 注入里的任务目录在别的 checkout | `Task:` 行追加 `(in worktree <rel>)`；在主 checkout 则写 `(in the main checkout)` |
| 主工作树不可解析（非 git / prune / bare） | 降级单根，注入不出 `Checkout:` worktree 标记，守卫不触发 |
| 裸仓（bare + linked worktree） | 无主工作树 → 同样降级单根（否则收口指令指向一个没有工作树的路径） |

## 性能代价

`list` 的 `Worktrees:` 段与 `status` 的 tasks 段会对每个 checkout 的每个任务跑一次 `git ls-files`（3s 超时上限/次）。worktree × 任务数多时会变慢，但只在显式调用时发生，注入路径没有 git 查询。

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
// Correct：在 worktree 里 start（收养）即可，指针按 checkout 记账
await runTaskAction({ action: "start", name }, wtWs, packageRoot, exec); // → Adopted
```

## 相关文件

- 实现：`extensions/nonllis/workspace.ts`、`pointers.ts`、`tasks.ts`（`readActiveTask` / `locateTaskDir` / `actionStatus`）
- 设计：`docs/design.md` §2（RUNTIME 作用域）、§3.1–3.3、§3.5（action 表）、§9（错误矩阵）
- 注入表现：`context.ts` 的 `Checkout:` / `Others:` 行
