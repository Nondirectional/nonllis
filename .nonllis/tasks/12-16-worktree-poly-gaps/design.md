# design — nonllis_worktree polyrepo 三个缺口

## 背景

`nonllis_worktree` 的 polyrepo 任务树（`worktree.json.members`）接管 biohub 任务树之前，交接单
（biohub `.nonllis/RUNTIME/handoff-biohub-worktree-migration.md` §1）列出三个必须补的缺口。
根因都在 `extensions/nonllis/worktree.ts` 的 polyrepo 段：

| 缺口 | 根因 | 后果 |
|---|---|---|
| 1. 归档后 `down` 找不到任务 | `polyTaskJson` 只走 `taskDirsFor`（`taskRootsFor` 不含 `archive/`） | 收尾顺序 `merge → archive → down` 在 `down` 报 `has no line`，任务树清不掉 |
| 2. `merge` 丢了线检出分支漂移守卫 | `planPoly` 把线检出**当前分支**当基底，`merge` 拿它当目标（自证式比对） | 线检出一旦漂到别的分支，任务被合进错分支 |
| 3. `merge` 不查线检出是否干净 | 只查成员仓**任务树**的脏 | 线检出里的 tracked 未提交改动会被卷进 merge 提交 |

## 设计

### 缺口 1：`polyTaskJson` 回落归档目录

```
polyTaskJson(ws, name)
  ├─ taskDirsFor(ws, name) 里第一个存在的 task.json（既有：线目录 → 平铺）
  └─ 都没有 → archivedTaskJson(ws.checkoutRoot, name)
        <checkoutRoot>/.nonllis/tasks/archive/<YYYY-MM>/<name>/task.json（月份排序取首个命中）
```

- `loadPolyTask` 返回值加 `archived: boolean`（按路径是否落在 `tasks/archive/<month>/<name>/` 判）。
- `actionPolyUp`：任务已归档 → 拒 `task <n> is archived (<file>) — nonllis_worktree up needs a live task`。
  不加这条会把「`up` 报 not found」的既有保护变成「静默往归档 task.json 里写 worktree_path」。
- `down` 的 `isArchivedInMain` 判定、状态守卫（归档视为 completed）、末尾解绑 `worktree_path` /
  `worktree_bases` 都靠同一个 `polyTaskJson`，因此自动跟着落到归档那份 task.json 上。
- `merge` 的 `status !== "in_progress"` 守卫拦不住 archive 半状态（目录已移、json 仍 `in_progress`），所以另加一条 `is archived` 守卫（`task <n> is archived (<file>) — nothing merged`）。

### 缺口 2：`member.base` = 权威基底，`member.currentBase` = 实测分支

`MemberPlan` 拆两个字段：

- `currentBase`：线检出 `rev-parse --abbrev-ref HEAD` 的实测值（detached / 缺失照旧拒）。
- `base`：**权威基底**。`task.json.extra.worktree_path` 非空（任务仍绑定 worktree）时取
  `extra.worktree_bases[id]`，否则 = `currentBase`。

为什么只在绑定 worktree 时采信记录：`down` 会清掉 `worktree_bases`，残留旧值若被 `up` 采信，
新任务树会从旧基底切出而不是线检出当前分支。

下游影响（都自然成立，无需各写一遍）：

- `up`：`recordedBases` 为空（`up` 拒已绑定任务），`base === currentBase`，行为不变。
- `merge`：守卫段逐成员比对 `currentBase !== base` → 汇总成一条
  `line checkout branch drifted since nonllis_worktree up — nothing merged:` + 每成员
  `align <lineCheckout> back to <base> first`，**在任何 git 写与 `steps.merge` 之前**（整次拒绝，
  不是逐成员部分合并）。合并循环里原有的分支比对现在比对的是记录的基底（不再自证）。
- `down`：`retireBranch(..., member.base, ...)` 自动优先用记录的基底（保险丝指向 up 时的真基底）。

### 缺口 3：线检出脏检查（只算 tracked）

在 `merge` 守卫段（与任务树脏检查同一循环）对每个 `member.lineCheckout` 跑
`git status --porcelain --untracked-files=no`，非空 → 汇总拒：
`line checkouts have tracked uncommitted changes: <id> (n) — ... ; nothing merged`。

- 只算 tracked、untracked 放行：沿用旧 `twt.sh` 口径（untracked 不会被 merge 卷进提交）。
- `allow_dirty` 只管任务树，不绕过这条。
- 与漂移检查同处守卫段 → 零 git 写、零 hook 副作用。

## 切片（large，每片自带验证）

| 片 | 内容 | 验证 |
|---|---|---|
| S1 | `worktree.ts`：归档回落 + `archived` 守卫；`currentBase/base` 拆分 + merge 漂移/脏守卫 | `npx vitest run test/unit/worktree-poly.test.ts` |
| S2 | 回归用例 4 条 + `spec/worktree-provision.md` 同步 | `npx vitest run && npx tsc --noEmit` |

S1/S2 同一笔工作提交（`Task: 12-16-worktree-poly-gaps`）。

## 评审后的修正（reviewer runId del_pqfwl5_j3kx）

- **fail-closed**：`actionPolyMerge` 守卫段 `uncommittedFiles === null` / 线检出 `git status` 非零 → 直接拒
  （`cannot read git status in <path> — nothing merged`）；守卫自己失效不能当「干净」放行。
- `archivedTaskJson` 月份按 `.sort().reverse()` 取最新（同名跳月归档合法，archive 只拦当月重名）。
- `merge` 额外加 `is archived` 守卫（archive 半状态：目录已移、json 仍 `in_progress`）。
- 守卫顺序未变（`planPoly` 仍在前）：否则既有契约「members 配置但无 repos.json → repos.json is missing」失效；
  spec 措辞改成如实描述这个顺序。
- 已知风险（未改，低概率）：线会话下「别线有同名活任务 + 本线归档目录有同名归档」时
  `polyTaskJson` 会挂到归档那份。彻底解法需要跨线同名冲突口径，不在本任务范围。

## 风险与回滚

- 风险 1：归档回落让 `up` 也「看见」归档任务 → 已加 `archived` 守卫与用例。
- 风险 2：`currentBase !== base` 在 `worktree_bases` 缺失（旧任务）时恒等 → 不会误拒旧任务。
- 回滚：单笔工作提交，`git revert` 即可；无数据迁移、无状态文件格式变更。

## 明确不做

- 不改 `worktree.md` 的单仓 up/merge/down 语义（只动 polyrepo 段）。
- 不改 merge 提交信息（`--no-edit` 的 git 默认，交接单 §1「可选」项）。
- 不改冲突时抓冲突文件清单的旧 `twt.sh` 行为（同上）。
