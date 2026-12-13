---
applies-to:
  - extensions/nonllis/commit-plan.ts
  - extensions/nonllis/git.ts
  - prompts/nonllis-finish.md
  - test/unit/commit-plan.test.ts
  - test/unit/git.test.ts
  - extensions/nonllis/tasks.ts
  - workflow.md
  - extensions/nonllis/journal.ts
read-when: 改动提交笔数语义、Task 归属行、wip 检查点、commit_plan 核对，或改 workflow.md / finish prompt 的提交相关段落
max-lines: 160
---
# 提交形态契约：一个任务两次提交

## 契约

一个 nonllis 任务默认产生 **两次** 显式提交，由 **一次** commit 门禁批准：

| # | 消息 | 内容 | 时机 |
|---|---|---|---|
| 1 | `feat/fix/docs(<scope>): <实现>` | 实现代码 + 本任务规划产物（`prd.md` / `design.md` / `research/`）+ 门禁**前**已写完的 spec 沉淀 | archive 之前（worktree 里则在 worktree 分支上） |
| 2 | `chore(task): <name> 归档与 journal` | `tasks/<name>/` → `tasks/archive/YYYY-MM/<name>/` 的移动、`workspace/<user>/journal-N.md` 与 `index.md`、门禁**后**才兜底补写的 `.nonllis/spec/**` | `nonllis_task archive` + `nonllis_journal` 之后（主 checkout） |

规划产物与 spec 沉淀**不单独提交**。例外：spec 沉淀与实现无关（纯流程/约定类）时，可以额外有一个 `docs(spec)` 提交——可选，不是必做。

**polyrepo 限定**：这里的「两次」是**纪律根这一层**的显式提交。polyrepo 任务的实现在各成员仓各有一个工作提交（journal 的 `commits` 逐仓解析，见 `polyrepo.md` 的跨仓 oid 契约），收尾提交只在纪律根产生一次。

## 预授权：门禁在 `prd` 批准时开，不在实现之后

「实现完再问一次能不能提交」是纯延迟：人早就知道自己要批准什么，只是要多等一轮。所以提交形态**在 `prd` 批准时一起定**：

```bash
nonllis_task start <name> commits=1      # → task.json 的 commit_plan: {commits: 1, shape: ["work"]}
```

- **`commits` 是工作提交笔数，不含收尾提交。** `archive` 在收尾提交之前执行，那一刻尾提交还不存在——按「工作+收尾」计数会让任何计划 100% 误报不符。这也与 journal 的 `commits` 口径一致（只填工作提交 oid）。
- `commit_plan` 只在 start 时写一次；**改了就不再是预授权**，`start` 会拒绝改笔数。
- 计划与实现的偏离由 `archive` 核对（见下），不在实现后追问。
- 没有 `commit_plan` 的任务（旧任务 / 未预授权）归档行为与引入该字段前**逐字节一致**。

## 任务归属：工作提交正文必须带 `Task: <name>`

预授权要成立，收尾时必须能机器核对「这些提交属于这个任务」。唯一依据是正文里的归属行：

```
feat(task): 任务三级分流——tier/tier_base、start 推断、archive 拦降级、注入 Tier 行

...正文...

Task: 12-14-tier-task-flow
```

- 只对**工作提交**要求（收尾提交的消息已经含任务名，不需要再写一行）。
- 统计：`git log --fixed-strings --grep="Task: <name>"` 取候选，再**按正文逐行精确匹配** `Task: <name>`——`--grep` 是子串匹配，任务名互为前缀（`12-11-fix-exec` vs `12-11-fix-exec-cwd-override`）时会跨任务命中，所以它只当预筛；分类时排除 `wip:` 开头的 subject；polyrepo 逐成员仓累加（去重同一路径）。**扫描范围按仓分两种**：纪律根按 HEAD（根仓永久 `main`）；成员仓按全部 ref（`--all`，`taskCommitsForAll`）——`ws.repos` 是代码落点视图不是历史范围，未定线会话拿到的是主检出，线分支上的提交从它 HEAD 不可达（任务 12-14-polyrepo-archive-scan-all-refs；各线检出共享同一对象库，在任一检出 `--all` 一次即覆盖）。mismatch 文案里的复核命令与判定同口径（polyrepo 带 `--all`，单仓不带）。
- 这一行长期是**隐性惯例**（多个历史任务自发写了），从 `12-14-batch-gates` 起升为契约——不立约，`commit_plan` 就只能靠人复述，预授权退化成空头承诺。

### 核对结论三态（`archive` 输出）

| 情况 | 结论 | 行为 |
|---|---|---|
| 笔数与 `commit_plan` 一致 | `Commit plan: N/N (confirmed)` | 放行 |
| 不一致 | `Commit plan mismatch ... planned X, found Y` | **拒绝、零写盘**，要求重试时带 `confirmCommits=true` |
| 统计为 0 或查询失败 | `Commit plan: not verifiable (...); skipped` | 放行并如实报告 |
| 用户确认接受偏离 | `Commit plan: accepted N without re-checking (confirmCommits).` | 放行（不再统计） |
| 本任务还有未 squash 的 `wip:` 提交 | `N un-squashed checkpoint commit(s) belong to this task` + 每个 `oid subject` | **拒绝、零写盘**；`confirmCommits` **不能**绕过 |

第三行是刻意的：旧任务没写归属行、非 git 仓库、grep 超时都会落到这里。把它们判成「不符」会制造大量假阳性，逼人去绕过工具——**宁可不查，不可误判**。

## 中间检查点（`wip:` 提交）

长任务过程中要能落盘，否则一次中断就等于全部重来——实测 `12-11-fix-exec-cwd-override` 的 4 个提交全部挤在最后 20 秒，3.5 小时里零检查点。

- 任务分支上允许 `wip:` 开头的提交作为**可丢弃的检查点**，不受门禁约束（门禁管的是"契约里的那几笔"，检查点不是）。
- **检查点也必须带 `Task: <name>` 归属行**。守卫靠它判定"这个任务有没有未整理的检查点"；不带归属行的 `wip:` 提交是看不见的垃圾。
- 笔数核对**自动排除 `wip:` subject**（`countTaskCommits` 先取 subject 再过滤），所以检查点不会撑爆 `commit_plan`。
- **收尾前必须整理**：`archive` 发现本任务还有 `wip:` 提交 → 拒绝且零写盘。做法：`git reset --soft <第一个检查点之前的 oid>`，然后用工作提交消息重新 commit 一次。**不用 `--amend`**（既有禁令）。
- **分支边界**：检查点可以落在**任何正在实现本任务的分支上，包括 `main`**——它不是契约提交，不受"`main` 上禁止未批准提交"的约束（那条管的是工作/收尾提交）。**唯一硬约束是归档前必须 squash**，由 `archive` 强制。本仓实测 14 个任务里 13 个跑在 `main` 上，把检查点限制在 `feat/*` 等于让这条规则对主流流程不可用。
- **前缀是显式的**：只认 `wip:` / `wip：`。`wip 半成品`（无冒号）**不算**检查点——宁可漏识别（多算一笔工作提交，笔数核对会兜底）也不误伤形如 "wip the floor" 的正式提交（误伤会把正式提交当垃圾丢掉，没有兜底）。
- worktree 里 squash 在 worktree 分支内完成，再 `nonllis_worktree merge`（`--no-ff` 的 merge commit 不计入笔数）。

## 为什么不能合并成一次

`nonllis_journal` 的 `commits` 字段要求 oid 能在 git 里解析出真实 subject（解析失败整条不写盘）。承载 journal 文件的这次 commit 无法在自己的内容里引用自己的 oid，`--amend` 又被 `workflow.md` 的 commit gate 明令禁止。所以「工作提交 + 收尾提交」是下界，不是习惯。

反过来也不要退化回 3–4 次：`prd` 独立提交（`nonllis_worktree up` 之前本就不允许提交任务目录）、`docs(spec)` 必做提交（与实现同批文件）、以及「finish 不 commit、收尾再问一次」都只是流程冗余。

## 执行规则

- **门禁一次批准整个计划**：实现完成 + 校验通过（命中阈值的任务含 `reviewer` 干净；未命中则为自检结论已进 journal）+ `nonllis-update-spec` 跑过之后，一次性展示两个 commit 的分组文件与消息（收尾提交写「archive 移动 + journal + index + 门禁后兜底 spec（若有）」），等一次确认。
- **finish 只执行收尾提交，不再二次询问**；`prompts/nonllis-finish.md` 第 1 步 `git status --porcelain` 发现工作提交未落地时**停下回报、回门禁**，不在 finish 里补做工作提交。第 4 步只允许出现约定内容，出现计划外文件就停下报告，不夹带。
- **显式路径 add**（路径一律取 `git status --porcelain` 的实际输出，不要照抄模板——polyrepo 线任务的源目录是 `.nonllis/tasks/lines/<line>/<name>/`）：

  ```bash
  # Wrong —— 裸 -A 把并行窗口的未跟踪文件一起带进收尾提交
  git add -A

  # Correct —— 带 pathspec，只 add 本任务相关路径
  git add -A -- ".nonllis/tasks/<name>" ".nonllis/tasks/archive/YYYY-MM/<name>" \
    ".nonllis/workspace/<user>/journal-N.md" ".nonllis/workspace/<user>/index.md"
  # 门禁后有兜底 spec 产出时追加：".nonllis/spec"
  ```

  带 pathspec 的 `-A` 是正确写法（能处理归档移动的删除+新增）；要禁的是**无 pathspec** 的 `git add -A` / `git add .`。同一 checkout 里并行开多个窗口时，别的窗口的任务目录通常是未跟踪的，裸 add 会把它们一起提交。
- **worktree 场景**：工作提交留在 worktree 分支（随后 `nonllis_worktree merge`，`--no-ff` 的 merge commit 不计入这两次）；`archive` / `journal` / 收尾提交都必须在主 checkout 做——工具会拒绝在 worktree 里归档或写 journal。
- **journal 的 oid 口径不变**：`commits` 只填工作提交的 oid，不填收尾提交（它自己）。

## 影响面

改动提交时序的文档时必须同步这些地方，任何一处残留旧口径都算回归：

- `workflow.md`（Phase Index、Gates 的 commit gate、`[workflow-state:in_progress]` 注入块）
- `prompts/nonllis-finish.md`
- `prompts/nonllis-start.md` 的 in_progress 行
- `skills/nonllis-update-spec/SKILL.md`（触发时机与 description）
- `skills/nonllis-check/SKILL.md` 的 spec 同步检查项
- `docs/design.md` §6 的 workflow 副本（与 `workflow.md` 逐字一致——`test/unit/docs.test.ts` 已用断言钉住，漂移即失败）与 §8 Prompts 表的 finish 行
- `.nonllis/spec/commit-workflow.md` 本身（预授权 / 任务归属 / 三态核对）
- `extensions/nonllis/commit-plan.ts` 与 `tasks.ts` 的 `start` / `archive`（改动笔数语义时同步）
