---
applies-to:
  - extensions/nonllis/close.ts
  - extensions/nonllis/close-files.ts
  - extensions/nonllis/close-evidence.ts
  - test/unit/close.test.ts
  - test/unit/close-poly.test.ts
  - test/unit/close-recovery.test.ts
  - test/unit/close-evidence.test.ts
  - extensions/nonllis/tools.ts
  - extensions/nonllis/git.ts
  - prompts/nonllis-finish.md
  - test/unit/tasks.test.ts
  - test/unit/git.test.ts
  - extensions/nonllis/tasks.ts
  - workflow.md
  - extensions/nonllis/journal.ts
  - test/unit/journal.test.ts
read-when: 改动提交授权、Task 归属行、wip 检查点、归档清单，或改 workflow.md / finish prompt 的提交相关段落
max-lines: 160
---
# 本地提交与归档

## 授权范围

免任务小改见 [档位契约](./tier.md)。仅正式任务走以下流程，小改不能借用正式任务的提交授权。

用户批准 PRD 后，主会话可以在该范围内执行必要的本地提交。工作提交默认一次。紧密相关的实现、规划产物与 spec 一起提交，能独立验证和回滚的改动可以拆开，发现遗漏可以追加修复。范围变化先更新 PRD 并重新取得批准。禁止 push 和 amend。

- 用户要求暂缓提交或归档时，只汇报交付与验证，同时暂停工作提交、归档和 journal。自检要求记录结论的时点在归档后。不能为了即时记录自检而提前请求日志工具。
- `nonllis_task start` 无需笔数。新任务不写 `commit_plan`，旧任务将它作为未知顶层字段原样写回。归档无需偏差确认。
- 所有档位都保留独立的收尾提交。`nonllis_journal` 的 `commits` 为逗号分隔的实际工作提交 OID，必须能解析出 subject。journal 文件无法引用承载它自己的提交 OID。
- 多仓按各仓改动拆合，收尾只在纪律根进行。worktree 中先在任务分支完成工作提交，再回主 checkout 合入、归档、写 journal 和提交收尾。

实施中可能发现两个改动必须一起回滚，也可能需要单独修复。由 PRD 界定授权范围，按实际历史记录结果。以启动和日志参数为例。

```ts
// 错误，启动时预填笔数
{ action: "start", name, commits: 2 }
// 正确，nonllis_task 启动任务
{ action: "start", name }
// 正确，nonllis_journal 记录实际工作提交
{ task: name, title, summary, commits: workOids.join(",") }
```

## 任务归属

每笔工作提交和检查点的正文必须有独立一行 `Task: <任务目录名>`。合并提交和收尾提交不加归属行。示例见下。

```text
fix(task): 保留项目自定义字段

Task: 12-14-preserve-fields
```

`git log --fixed-strings --grep` 仅预筛，按正文逐行精确匹配，避免任务名前缀重合。单仓和纪律根只查 HEAD。成员仓查全部 ref（`--all`），因为未定线会话下的主检出 HEAD 可能看不到线分支。相同根路径只查一次。

## 中间检查点

任一实施分支都可以用 `wip:` 保存检查点。前缀忽略大小写，允许冒号前空白和全角冒号，必须有冒号以免误伤普通标题。合并或归档前仅整理本任务的检查点，保留其他提交和工作区改动。不要为凑笔数重写历史。

## 归档输出

| 归属查询 | 操作 |
|---|---|
| 任一仓发现本任务未整理检查点 | 写盘前拒绝，列出检查点 OID 和标题 |
| 完整 | 展示 `Work commits: N` 和各工作提交的 OID、标题，零匹配说明未找到归属行 |
| 部分失败 | 展示已知清单，标明 partial 和检查点检查不完整 |
| 全部失败 | 报告 unknown 和检查点检查已跳过 |

没有匹配记录或查询失败时仍允许归档，兼容历史任务和非 Git 仓库。对照各仓实际历史核实工作提交，再写 journal。不能把部分清单当成完整记录，也不能把查询失败当成零提交。

## 自动收尾

主会话核对用户授权、工作提交、按需合入及真实评审结论后，在主检出调用一次 `nonllis_task close`。用户暂缓时不调用。示例中的变量来自本次已核实的交付证据。

```ts
// 错误。缺少评审范围、来源和实际结论
{ action: "close", name, summary, tests, review: "passed" }
// 正确。只提交归档移动、日志与索引。自检用 kind: "self"，可省略 source
{ action: "close", name, summary, tests,
  review: { kind: "independent", outcome: "passed", source: threadId, commits: workOids, conclusion } }
```

- 调用前确认本任务目录已随工作提交纳入，归档和日志路径无冲突。逐仓用 `git log --all --fixed-strings --grep="Task: <name>" --format=%H%n%B` 预筛，精确核对归属行和 HEAD 可达性。匹配前缀不足以证明归属。全部工作提交的完整 OID 放在 `review.commits`。
- 通过宿主 schema 后，一次列出可独立判断的入参问题。只给字段名、索引及修正方式，禁止填造通过证据。预检拒绝先修正原因，写入中断按恢复记录处理，状态不明则停下核实。
- 主会话核实宿主中的身份与结论。每个校验项和复核结论都要写明检查内容和通过结果，例如“npm test 通过”。命令名、单独的 PASS 或评审启动消息均不足以收尾。程序核对当前档位、宿主派发模式、可判定的评审触发项、来源字段与完整工作 OID 集合。它无法自行认证宿主线程或代替人工判断评审内容。改动后必须重新验证并按原规则复审。
- 自动提交比单独归档多一步核实。根仓和各成员仓查询全部 ref，逐笔验证对应目标 HEAD 包含该工作提交。零匹配、部分结果、未合入、未清检查点、非主检出、同名歧义或收尾路径有非预期改动时停止。只用明确文件路径暂存与提交，保留无关暂存。旧动作按原有范围供手动操作。
- 同一仓库的收尾串行执行。先确认 Git 忽略 `.nonllis/RUNTIME/`，记录包含本次参数和日志原文。`.nonllis/RUNTIME/close-pending.json` 固定请求摘要、任务、线、日期、原 HEAD、文件状态与日志序号。中断后先核对报错阶段，修复外部条件再原参重试。已暂存并被 Git 钩子拦下时先比对暂存内容，不能重复暂存已删除的源路径。提交后返回的回执可用于同参重放。
- 临时线归档移动后若指针尚未清除，宿主绑定先核对恢复记录中的任务、原线和目标归档，再恢复操作。普通过期指针不借用同名归档。原子写使用唯一且独占创建的临时文件，保留同名文件和链接。
- 不一致时保留现场，核对工作区、暂存区、归档、日志、索引和历史。禁止直接删除恢复记录或绕过评审。恢复测试见 `test/unit/close-recovery.test.ts`。

## 评审和测试的证据边界

- 收到回执和提交前，分别对照同一基点、所选补丁、新增文件、依赖、验收项和实测结果。只看工作区全文会漏掉暂存区变化。若测试依赖未选中行，先在隔离检出验证实际候选。Pi 与 Codex 由主会话核实真实线程和最终正文。仅有角色名、自检说明、启动或完成通知均不足以证明独立通过。
- 共享校验只筛查已知格式中的缺项和矛盾。先识别命令筛选参数，再按完整字段核对数量、状态和检查对象。曾把筛选名当结果、把相邻字段的零借给下一项，或只在句号后拒绝零项。改动时交叉测试正反语序、相邻计数、括号和表格。例子中 `npm test -- -t "passed"` 没有结果，`npm test passed (0 tests)` 没有实际覆盖，`npm test passed (0 tests skipped)` 可以保留。工具不会执行证据里的命令。未识别的自由文本仍由主会话核实。
- 对照共享收尾的测试与评审、omp 预览与终态，用 `npm test -- close-evidence omp-close omp-review close-recovery`。核对规范化只用于判断，原始证据必须能按原参数恢复和重放。新计划从完整本地引用去掉 `refs/heads/`，避免同名标签影响分支名。旧计划按原简写恢复。

## 日志追加与兼容

- `prepareJournal` 保留 `## Session N:` 和紧随其后的 `<!-- nonllis:session N -->`。仅改变新增条目的排版。自由文本续行缩进，防止日志编号和启动统计误认标题。单笔单仓保留 OID 和标题，多仓或多笔保留逐笔证据表。
- 复核信息由 close 单独传入。不要从 `decisions[0]` 猜测评审结果，手动记录可能只有计划和待办。无提交标注规划，验证结果保留原文，不加固定成功标记。
- 重试旧版收尾用 `plan.journal` 中原有的 before 和 after 核对原文，不能用当前模板重算。新旧混排、轮转和跨版本重放见 `journal.test.ts`、`close-recovery.test.ts`。

## 分步操作的部分写入与恢复

目录已移动后元数据写入可能失败。追加日志后索引也可能失败。必须核对任务源目录、归档目录、指针、实际日志与索引，报告已完成步骤和剩余工作。禁止盲目再次调用 archive 或 journal。故障注入见 `test/unit/finish-failures.test.ts`。

## 执行规则

- 明确关闭派发时，所有档位凭逐行自检和完整验证通过的结论提交并收尾，日志记录自检。缺失、失败或取消的必需评审不能自动切换成此模式。
- `on` 和 `review` 使用同一门槛。完成实现与校验后，large 和命中阈值的 normal 须通过独立只读评审。实现者修复并复验后交回评审。其余任务自检，收尾时把结论写入 journal。追加修复也须复验并满足相同评审要求。
- 运行 `nonllis-check spec`，展示本次提交范围并按已获授权执行。finish 只做收尾提交，发现遗漏先返回实现阶段。已知无关改动留在原处。
- 按 `git status --porcelain` 的实际路径暂存。禁止裸 `git add -A` 和 `git add .`。线任务源目录为 `.nonllis/tasks/lines/<line>/<name>/`。例如单仓收尾使用以下命令。

```bash
git add -A -- ".nonllis/tasks/<name>" ".nonllis/tasks/archive/YYYY-MM/<name>" \
  ".nonllis/workspace/<user>/journal-N.md" ".nonllis/workspace/<user>/index.md"
git commit --only -m "chore(task): <name> 归档与 journal" -- <本次收尾路径>
```

## 影响面

提交契约变化时同步检查任务工具 schema、`tasks.ts`、`workflow.md`（含状态注入块）、`docs/design.md` §6 逐字副本及 §7–8、brainstorm / check / update-spec 技能、start / finish 提示和两端宿主测试。
