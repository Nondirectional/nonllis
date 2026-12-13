# 门禁批量化：一次批准覆盖整个提交计划

## Goal

把每个任务的两次硬性人类往返（`prd` 批准、`commit` 审批）压缩到一次，同时保留"实现前必须批准需求"的安全底线。

## Requirements

- R1 **不可合并的部分**：`prd` 批准必须发生在实现前（安全底线，不合并）。
- R2 **可合并的部分**：`prd` 批准时**顺手预授权提交形态**——用户批准 prd 的同时声明本任务允许几笔提交、各笔的范围；实现完成后不再单独问 commit gate。
- R3 **预授权必须落盘**：写进 `task.json`（新字段 `commit_plan`，形如 `{"commits": 2, "shape": ["work", "close-out"]}`），来源是 start 时的用户批准。
- R4 **一致性校验**：`archive` 时比对实际提交数与 `commit_plan.commits`；不一致则**要求一次补充确认**（不是静默通过，也不是直接拒绝）。
- R4b **可统计的任务归属（本任务新增契约）**：`commit_plan` 的价值依赖「哪些提交属于本任务」能被机器判定。现行提交消息里的 `Task: <name>` trailer 是唯一候选依据，但它**从未被文档化**，属于隐性惯例。
  - 立约：工作提交的正文**必须**含一行 `Task: <任务目录名>`（正文即可，不必是 git trailer 语法的最后一段）。
  - 统计：`git log --fixed-strings --grep="Task: <name>"` 的条数。
  - 兼容：**零匹配**（旧任务没有 trailer）→ 跳过校验并明确报告「无法统计，已跳过」，不报错、不阻断归档。这是唯一不制造假阳性的降级方式。
- R5 **trivial 档保持两笔提交**（2026-12-14 `Q1=A` 修正）：原 prd 写的「trivial 1 笔（工作+收尾合一）」在 `spec/commit-workflow.md` 下**不可能成立**——`nonllis_journal` 的 `commits` 要求 oid 可解析，而承载 journal 的提交无法引用自己的 oid。
  - 因此 trivial 的收益**不是少一笔提交，而是少一次往返**：prd 批准时即预授权两笔，实现完成直接执行，全程不触发 commit gate。
- R6 **large 档保留门禁但允许分批**：按切片逐次批准，而不是一次性批准全部改动。
- R7 **安全底线不变**：`--amend` 与 `push` 仍永久禁止；对 `.nonllis/spec/` 之外的跨层改动（`extensions/` + `skills/` + `prompts/` 同时改）即使有预授权也需显式确认一次。
- R8 **同步落点**：`workflow.md:19-22`（`### Gates`）、`prompts/nonllis-finish.md`、`prompts/nonllis-start.md` 的 state 指引、`skills/nonllis-check/SKILL.md` 的收尾段。

## Acceptance Criteria

- [ ] `task.json` 支持 `commit_plan`；`start` 时写入，`archive` 时校验
- [ ] 校验不一致时 `archive` 返回明确错误文案，指出"实际 N 笔 vs 预授权 M 笔"，并要求补充确认后重试
- [ ] 无 `commit_plan` 的既有任务归档行为与今天逐字节一致（回归用例）
- [ ] trivial 档真实任务全程零 commit gate 往返（journal 记录往返次数 = 0），**提交笔数仍为 2**
- [ ] `git log --fixed-strings --grep="Task: <name>"` 对任一 12-14-* 任务返回恰好 1 条（工作提交），可作为统计依据
- [ ] 零匹配的旧任务归档：不报错，返回含「无法统计，已跳过」的提示
- [ ] `workflow.md` 的 `### Gates` 段改写：明确"一次批准覆盖两次提交"与"预授权落盘"两件事
- [ ] `/nonllis-finish` 的 5 步里，第 1 步不再要求"回 commit 门禁"——改为"预授权已覆盖则直接执行收尾提交"
- [ ] `npm test` + `npm run typecheck` 全绿

## Plan（`large` 档，按 45 分钟切片）

| 切片 | 内容 | 验证 |
|---|---|---|
| S1 | `TaskJson.commit_plan` + 读写 + `commitPlan` 参数校验 | `test/unit/tasks.test.ts` 新增用例 |
| S2 | `git.ts` 加 `countTaskCommits`（grep trailer），纯函数优先 | 新用例 + 真实仓自测 |
| S3 | `archive` 校验（一致通过 / 不一致要求确认 / 零匹配跳过） | 三种路径各一例，断言零写盘 |
| S4 | `workflow.md` `### Gates`、`prompts/nonllis-finish.md`、`spec/commit-workflow.md` 同步 trailer 契约 | 文档自查 |
| S5 | 全量回归 + 用一条真实任务验证零往返 | `npm test` / `typecheck` |

## 已完成的实现（2026-12-14）

| 文件 | 内容 |
|---|---|
| `extensions/nonllis/commit-plan.ts`（新） | `CommitPlan` / `shapeFor` / `buildCommitPlan` / `parseCommitPlan` / `commitPlanVerdict`，全纯函数 |
| `extensions/nonllis/git.ts` | `countTaskCommits`（`git log --fixed-strings --grep="Task: <name>"`，超时放宽到 10s） |
| `extensions/nonllis/tasks.ts` | `commit_plan` 字段读写；`start` 写预授权（已记录不可改）；`archive` 三态核对 + `confirmCommits` |
| `extensions/nonllis/index.ts` | `commits` / `confirmCommits` 参数 |
| `workflow.md` · `docs/design.md` §6 | `### Gates` 改写为「门禁在 prd 批准时开」+ 归属行契约；§6 逐字同步 |
| `.nonllis/spec/commit-workflow.md` | 新增 §预授权、§任务归属、§三态核对表；影响面补三项 |
| `prompts/nonllis-finish.md` · `prompts/nonllis-start.md` · 两个 SKILL | 门禁措辞改为「工作提交之前」；finish 第 2 步加入三态处理 |
| `docs/design.md` §2 / §3.5 | `commit_plan` 字段行、start / archive 行 |
| 测试 | `commit-plan.test.ts`（14）、`git.test.ts`（4）、`tasks.test.ts` +10、`docs.test.ts` +2（§6 防漂移） |

**回归发现**：T1 改 `workflow.md` 时漏同步 `docs/design.md` §6（那份副本标题写着「全文」）。本任务修复，并加断言把它钉住——改一边不改另一边，`npm test` 立刻失败。

## Decisions

## Decisions

- 2026-12-14：预授权而不是"事后自动通过"——门禁的价值在于"人看过范围"，不在于"人多点一次"。把批准提前到 prd 阶段并携带提交形态，等价保护强度、少一次往返。
- 2026-12-14：不一致时要求"补充确认"而非硬失败——真实工作常有合理的计划偏离（多出一个 spec 提交），硬失败会逼用户绕过工具。
- 2026-12-14（用户 `Q1=A`）：**trivial 不再追求单笔提交**。单笔与 `nonllis_journal` 的 oid 可解析性直接冲突（自我引用），要它就得废掉 `--amend` 禁令；而「预授权 + 一次性执行」已经能省掉往返这个主要成本，提交笔数不是瓶颈。
- 2026-12-14：把 `Task: <name>` trailer 从隐性惯例升为契约。不做这一步，`commit_plan` 的核对就只能靠人复述，预授权退化成空头承诺。
- 2026-12-14：**`commits` 的口径定为「工作提交笔数」，不含收尾提交**。端到端推演发现原设计（含收尾）必然 100% 误报——`archive` 在收尾提交**之前**执行，那一刻尾提交不存在。顺带与 journal 的 `commits` 口径（只填工作提交 oid）对齐。
- 2026-12-14：**零匹配视为「跳过」而非「不符」**。旧任务没写归属行、非 git 仓库、grep 超时都会落到零匹配；判成不符会制造假阳性，逼人绕过工具。宁可不查，不可误判——`commitPlanVerdict` 的四条分支顺序即此决策的编码。
- 2026-12-14：`docs/design.md` §6 的漂移用**断言**而不是流程约束来防。§6 标题写明「全文」，漂移就是契约违约；靠「记得同步」已经失败过一次（T1）。
