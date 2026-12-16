# nonllis_worktree polyrepo 三个缺口：归档定位 / 线分支漂移守卫 / 线检出脏检查

## Goal

`nonllis_worktree` 接管 biohub 的 polyrepo 任务树之前，补掉三个在真实收尾流程（archive 后 down、线检出漂移、线检出脏）里会踩到的缺口：归档后 `down` 找不到任务的线、`merge` 不校验线检出分支是否漂移（会合进错误分支）、`merge` 不查线检出是否干净（会把别人的未提交改动卷进 merge 提交）。

## Requirements

1. **归档任务定位**：`polyTaskJson` 在活任务候选（`taskDirsFor`）都没命中时，回落到归档目录
   `<checkoutRoot>/.nonllis/tasks/archive/<YYYY-MM>/<name>/task.json`；已归档任务的线名从这份
   `task.json.line` 读。`loadPolyTask` 的 not found 文案补一句 archive 也查过。
   （依据：交接单 §1 缺口 1；遗留现场 `lines/yt/wt/dms-destroy-audit-merged-per-batch` 任务已归档、任务树还在。）
2. **线检出分支漂移守卫**：`merge` 合并前逐成员比对线检出**当前分支**与
   `task.json.extra.worktree_bases[id]`（`up` 写入；只在任务已绑定 worktree 即 `extra.worktree_path`
   非空时认）；不一致 → `ok:false`，文案含 `align <lineCheckout> back to <recorded> first`
   并声明 nothing merged，零 git 写。
3. **`down` 的分支保险丝上游**优先用 `worktree_bases[id]`（缺失才回退到 plan 现算的当前分支），
   这样漂移时文案仍指向 up 时的真基底。
4. **线检出脏检查**：`merge` 合并前对每个成员仓线检出跑
   `git status --porcelain --untracked-files=no`（只算 tracked，untracked 放行，沿用旧 `twt.sh` 口径），
   非空 → 拒绝；`allow_dirty` 不绕过这条；文案区分「任务树脏」与「线检出脏」。
5. **回归用例**（`test/unit/worktree-poly.test.ts`）：
   - 真归档（任务目录真移到 `tasks/archive/<month>/`）后 `down` 成功、分支保险丝仍生效；
   - up → 把线检出切到别的分支 → `merge` 被拒且线分支 HEAD 不动；`down` 仍按记录的基底判定；
   - 线检出改一个已跟踪文件 → `merge` 被拒、HEAD 不动；只有 untracked 文件时放行。
6. **spec 同步**：`.nonllis/spec/worktree-provision.md` 的 polyrepo 任务树表 / 错误矩阵补这三条口径。
7. **校验**：`npx vitest run`（基线 18 files / 537 tests）与 `npx tsc --noEmit` 全绿。

## Acceptance Criteria

- [x] 归档后的任务 `nonllis_worktree down` 成功（不再是 `has no line`），分支保险丝按记录的基底判定
- [x] 线检出切到别的分支后 `merge` 被拒（`align … back to … first`），线分支 HEAD 不动
- [x] 线检出只有 tracked 改动时 `merge` 被拒；只有 untracked 文件时放行
- [x] `npx vitest run && npx tsc --noEmit` 全绿
- [x] `.nonllis/spec/worktree-provision.md` 与实现一致

## Decisions

- 记录基底只在任务已绑定 worktree（`extra.worktree_path` 非空）时采信：`down` 之后 `worktree_bases`
  会被清掉，`up` 建新任务树时必须取线检出当前分支，不能被残留的旧基底带偏。
- 漂移检查提到合并循环之前的守卫段（与任务树脏检查并列），保证「nothing merged」不是逐成员部分合并。
