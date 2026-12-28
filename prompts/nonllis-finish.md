---
description: 正式收尾或按明确请求单独记录日志
---
Workflow 关闭时只提示如何恢复并停止。仅主会话执行。保留请求中的任务与参数。
请求参数 $ARGUMENTS

## journal

仅明确要求单独记录时执行本段并停止。主检出调用 `nonllis_journal` 一次，传 `title` 和 `summary`，保留显式 `task`、逗号分隔的 `commits`、`tests`、`decisions` 和 `next`。规划可无提交。手动记录不归档、不提交，不调用 close，不改变当前任务。核对 Session 和索引，成功后不要再记一次。

## close

仅正式收尾执行。用户暂缓提交或归档时停止，连同 journal 一起暂缓。PRD 批准涵盖范围内本地提交，无需再问笔数，范围变化重新审批。禁止 push 和 amend。

## 常规收尾

1. 在主检出确认工作已合入。工作提交含批准的实现、本任务目录（含 task.json、PRD、设计）和相关规范。逐仓核对 `git status --porcelain`，用 `git log --all --fixed-strings --grep="Task: <name>" --format=%H%n%B` 预筛，精确匹配归属行，用 `git merge-base --is-ancestor <OID> HEAD` 确认每个工作提交已合入。未提交的任务文件或冲突先处理。变更后重新验证，按原门槛复审。
   核对每笔工作提交与已核准的补丁，部分暂存时检查实际选中行。验收范围、依赖、内容或测试证据改变时，先复验并按原门槛复审。结论未知、互相矛盾或失效时保持待评审。测试通过不能代替复审通过。
2. 核实测试和复核结论，说明归档与提交范围。一次调用 `nonllis_task`，参数如下。只使用已核实的结果，缺证据先停下。

| 字段 | 填写内容 |
|---|---|
| `action`、`name`、`summary` | `"close"`、任务目录名、一句话摘要 |
| `tests` | 非空列表，每项写命令和明确通过结果，如 `["npm test 通过"]` |
| `review.kind`、`review.source` | 独立评审用 `"independent"`，`review.source` 必填可追溯的线程或报告标识，禁止用角色名或自检代替。明确关闭派发或无需独立评审用 `"self"` |
| `review.outcome`、`review.conclusion` | `review.outcome` 必填 `"passed"`。结论包含实际复核范围及明确通过结果，自检写逐行核对与全量验证结果 |
| `review.commits` | `review.commits` 必须是本次全部工作提交的完整 OID 列表，不含收尾提交，不放在顶层 |

`review` 是一个对象。主会话负责核对宿主中的真实评审身份和内容，工具不独立认证线程身份。用 `decisions` 记录修复、复验与派发次数和耗时，按需填 `next`。

3. 成功回执含 `Close-out`、归档路径和日志位置，直接按第 5 节汇报。预检拒绝时一次核对所有提示，补齐真实证据再试。中断时核对 `.nonllis/RUNTIME/close-pending.json` 与文件、Git 状态，消除冲突后用原参数恢复。状态不明或同错未解时停止，禁止降级绕过评审。

以下分步入口仅用于异常手动恢复，不得绕过评审，也不重复执行 `close` 已完成的步骤。

## 1. 复用交付证据

- 核对测试、实际变更和评审结论。`Delegation: review` 和 on 模式下 `large` 和命中阈值的 `normal` 必须通过独立只读评审。实现者修复复验后再交审。失败、取消或缺失均保持待独立评审，停止收尾。明确 `Delegation: off` 或无需独立评审时，主模型须逐行自检并完成全量校验。
- 一次只读查询核对 `git status --porcelain`、分支和 `git log` 中本任务工作提交的完整 OID、标题及 `Task: <name>` 归属行。已核实且未变的证据不重读。工作文件未提交或验证不全须先返回实施阶段。完成校验、评审、规范判断并展示范围后，实施阶段可用一次调用按 `git add -- <paths> && git commit ... -- <paths> && git log -1 --format=%H%n%s%n%b` 取得工作提交证据。默认一次工作提交，可按逻辑拆分或追加修复。无关改动列出并留在原处。
- 工作提交前完成 nonllis-check spec 判断。已沉淀或无需更新时直接说明。兜底补写的规范与索引随收尾提交。
- 工作树的工作提交留在分支。先整理本任务的 `wip:` 检查点，再回主检出合并（有 worktree.json 用 `nonllis_worktree merge`，否则 `git merge --no-ff`）。合并提交不计工作提交，收尾后按需 down。

## 2. 归档任务

在主检出调用 `nonllis_task archive`，核对返回的任务名、路径及 Work commits 清单。零匹配如实说明。`partial`、`unknown`、`incomplete`、`skipped` 原样报告限制，逐仓核实实际历史，未知不可报零。未整理检查点会阻断归档，禁止自行改写共享历史。

## 3. 记录 journal

- **必须传 `task: <刚归档的任务目录名>`**，采用归档的实际名称。
- 调用 `nonllis_journal`，传标题 `title`、一句话 `summary` 和已核实的工作提交 OID（`commits` 逗号分隔，不含收尾提交）。没有提交时省略。OID 解析失败停止，不填占位符。
- `tests` 写校验命令与结果。`decisions` 记自检或独立评审结论、修复复验、失败或取消情况及实际派发次数与时长，例如 `dispatch: worker=1(~3m) reviewer=1(~8m)`，未派填 0。按需填 `next`。核对返回的 Session、日志和索引。

## 4. 收尾提交

从实际状态取路径，仅允许任务目录的归档移动、journal、工作区索引及兜底规范。注意客户线源路径和日志轮转。发现其他新增变更先核实。展示范围后用显式路径 `git add -A -- <paths>` 和 `git commit -m "chore(task): <name> 归档与 journal" -- <paths>`，保留无关暂存项。禁裸 `git add -A` 或 `git add .`。用 `&&` 串联暂存、收尾提交、`git log -1` 和 `git status --porcelain`，任何一步失败即停。

## 5. 汇报

报告工作提交数量、逐笔 OID 与标题，单列收尾 OID、归档路径、日志文件与 Session 号，以及 index.md 三个区块是否更新。任一步失败先核对已移动目录、task.json、已写日志和索引，报告已完成与待恢复步骤，禁止盲目重放。
