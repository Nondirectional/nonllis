# polyrepo 归档扫描覆盖成员仓全部 ref——未定线会话归档线任务不再漏数、wip 守卫不再漏检

## Goal

polyrepo 下 `archive` 统计本任务提交（笔数核对 + `wip:` 守卫）时，成员仓不再只看当前会话线那一个检出的 HEAD，而是覆盖该仓的**全部 ref**——未定线会话（纪律根开会话）归档线任务与线会话归档得到同样的结果。

## 背景证据

现场：`biohub-platform`（6 条线），用户在纪律根开会话收尾 yt 线任务 `12-14-dms-volume-scan-fact-in-detail`，`commit_plan: 2`，实际 2 笔（根仓 `f6b7cb4d` + `lines/yt/backend` 的 `4f9b8a3a87`），被 `Commit plan mismatch ... planned 2, found 1` 拦下。

- `taskCommitStats`（`extensions/nonllis/tasks.ts:1030-1062`）扫 `[ws.checkoutRoot, ...ws.repos.map(r => r.root)]`；未定线时 `repoViewsFor(…, null)`（`workspace.ts:283-287`）把成员仓根指向**主检出** `backend/`。
- 主检出 `backend/` 是 detached HEAD at `b4fb5baa0a`，`4f9b8a3a87` 在 `DMS/YT/main` 上，`git merge-base --is-ancestor 4f9b8a3a87 HEAD` 为假；`taskCommitsFor`（`git.ts:104-146`）的 `git log` 不带 `--all`，只走 HEAD → 数到 0。
- 实测（主检出 `backend/`，254 个 ref）：无 `--all` 的归属 grep 命中 0，带 `--all` 命中 1（`4f9b8a3a87 DMS/YT/main`）；`--all` 全史 grep 耗时 0.1s。
- 所有线检出是成员仓的 linked worktree，`git rev-parse --git-common-dir` 都是 `backend/.git`——对象库共享，只是 HEAD 不同。
- `spec/polyrepo.md` §两种会话形态 把未定线会话定位为「统管所有线的事务（派发、**归档**、journal）」；`A3` 用例只验证了「目录能移进 archive」，没有验证带归属行提交的笔数核对。这是隐式假设类缺陷：按 `ws.line` 算出的 `ws.repos` 只对「代码落点」正确，被当成了「git 历史查询范围」。
- 同一扫描结果也喂给 `wip:` 守卫（`tasks.ts:1119-1146`）——未定线会话里线分支上未 squash 的 `wip:` 提交**看不到**，守卫被静默绕过。这是放行方向的漏检，比 mismatch 更该修。
- `journal` 的 oid 解析用 `git show <oid>`（`journal.ts:565-610`），对象库共享，主检出能命中线分支的 oid（实测通过）——**不需要改**。

## Requirements

- R1 `git.ts` 新增 `taskCommitsForAll(exec, dir, task)`：与 `taskCommitsFor` 同一输出形状与归属判定（`--grep` 预筛 + 正文逐行精确匹配 `Task: <name>`），只是 `git log` 带 `--all`。`taskCommitsFor` 签名与行为不变。
- R2 `taskCommitStats`（`tasks.ts`）：**成员仓**（`ws.repos[*].root`）改用 `taskCommitsForAll`；纪律根（`ws.checkoutRoot`）与单仓（无 manifest）仍用 `taskCommitsFor`（按 HEAD）。无 manifest 的回归锚点逐字节不变。
- R3 去重口径不变：同一路径只查一次（纪律根与成员仓重合时）。
- R4 `archive` 的 mismatch 文案里的复核命令与**判定同口径**：polyrepo（`ws.repos` 存在）带 `--all`，单仓不带。polyrepo 用户照抄时不加 `--all` 看不到线分支上那一笔；单仓若带 `--all` 会把备份分支上同任务的作废提交列出来，出现「found 1 却列出 2 笔」的困惑（reviewer 建议，采纳）。
- R5 `.nonllis/spec/commit-workflow.md` §任务归属 的「polyrepo 逐成员仓累加」处补一句扫描范围；`spec/polyrepo.md` 错误矩阵加一行（未定线会话归档线任务 → 与线会话同结果）。
- R6 `biohub-platform/.nonllis/workflow.local.md` 里「线任务的 archive 必须在 lines/<line>/ 下的会话里做」那条是本项目外的文档，本任务**不改**；收尾时在 journal 的 Next Steps 记一笔，由用户在 biohub 侧删掉这条已失效的规则。

## 范围外

- `journal.ts` 不改（见背景证据）。
- 不按检出枚举 worktree 逐个扫（方案 B）：慢，且 `twt.sh` 的任务树 `wt/<line>/<task>/` 不在 `repos.json` 里仍会漏。
- `task.json.branch` 记成 `"HEAD"`（在 detached 检出里 start 的历史遗留）不在本任务处理。
- 根仓（纪律根）不引入 `--all`：根仓是 `main` 永不 switch，按 HEAD 才是正确范围；根仓别的分支上的东西不该被算进来。

## Acceptance Criteria

- [ ] 单测（`test/unit/tasks.test.ts` polyrepo 未定线会话组，真 git 夹具）：在 `lines/yt/backend` 的线分支上做一笔带 `Task: <name>` 的工作提交（主检出 HEAD 不可达），未定线会话 `archive` 报 `Commit plan: 1/1 (confirmed)`；修复前是 mismatch。
- [ ] 单测：同样的 `wip:` 检查点在线分支上，未定线会话 `archive` 被 wip 守卫拦下（`un-squashed checkpoint commit(s)`）且零写盘。
- [ ] 单测（`test/unit/git.test.ts`）：`taskCommitsForAll` 对「只在非 HEAD 分支上的归属提交」能命中，`taskCommitsFor` 对同一场景返回空；两者对 `--grep` 子串预筛的精确行匹配口径一致（前缀同名任务不串）。
- [ ] 单测：无 manifest 的单仓 archive 路径仍调用不带 `--all` 的 log（回归锚点：既有 commit_plan / wip 用例全绿且不改断言）。
- [ ] `npm test` + `npm run typecheck` 全绿；`docs.test.ts` 的 spec 行数与登记断言不退化。
- [ ] 真实验证：`/reload` 后在 `biohub-platform` 纪律根会话对 `12-14-dms-volume-scan-fact-in-detail` 跑 `archive` → `Commit plan: 2/2 (confirmed)`（由用户执行，不在本任务内写盘）。

## Plan

1. `git.ts`：加 `taskCommitsForAll`（抽公共的记录解析，避免两份解析代码）。
2. `tasks.ts`：`taskCommitStats` 成员仓走 `taskCommitsForAll`；mismatch 文案补 `--all`。
3. 测试：`git.test.ts` +1 组；`tasks.test.ts` 未定线会话组 +2（笔数核对、wip 守卫）。
4. spec：`commit-workflow.md`、`polyrepo.md` 各补一处。
5. 自检（tier 推断：改 `tasks.ts` + `git.ts` + 两份 spec，不跨仓，无 design.md → `normal`）。

## Decisions

- 2026-12-14（用户选 A）：成员仓用 `git log --all` 而不是逐检出枚举。`--all` 会覆盖 `wt/*` 任务树分支（`twt.sh merge --keep` 保留时），可能比线会话**更严**（旧的未 squash `wip:` 在已合并分支上也会拦）——方向正确，接受。
- 2026-12-14：journal 不改——`git show` 走对象库，主检出能命中线分支 oid（实测）。
- 2026-12-14：纪律根不加 `--all`——根仓永久 `main`，别的分支不是「本任务工作提交」的合法落点。
