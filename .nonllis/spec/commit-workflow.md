---
applies-to:
  - extensions/nonllis/tools.ts
  - extensions/nonllis/git.ts
  - prompts/nonllis-finish.md
  - test/unit/tasks.test.ts
  - test/unit/git.test.ts
  - extensions/nonllis/tasks.ts
  - workflow.md
  - extensions/nonllis/journal.ts
read-when: 改动提交授权、Task 归属行、wip 检查点、归档清单，或改 workflow.md / finish prompt 的提交相关段落
max-lines: 160
---
# 本地提交与归档

## 授权范围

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

## 部分写入与恢复

目录已移动后元数据写入可能失败。追加日志后索引也可能失败。必须核对任务源目录、归档目录、指针、实际日志与索引，报告已完成步骤和剩余工作。禁止盲目再次调用 archive 或 journal。故障注入见 `test/unit/finish-failures.test.ts`。

## 执行规则

- 明确关闭派发时，所有档位凭逐行自检和完整验证通过的结论提交并收尾，日志记录自检。缺失、失败或取消的必需评审不能自动切换成此模式。
- 开启派发时，完成实现与校验后，large 和命中阈值的 normal 须通过独立只读评审。实现者修复并复验后交回评审。其余任务自检，收尾时把结论写入 journal。追加修复也须复验并满足相同评审要求。
- 运行 `nonllis-update-spec`，展示本次提交范围并按已获授权执行。finish 只做收尾提交，发现遗漏先返回实现阶段。已知无关改动留在原处。
- 按 `git status --porcelain` 的实际路径暂存。禁止裸 `git add -A` 和 `git add .`。线任务源目录为 `.nonllis/tasks/lines/<line>/<name>/`。例如单仓收尾使用以下命令。

```bash
git add -A -- ".nonllis/tasks/<name>" ".nonllis/tasks/archive/YYYY-MM/<name>" \
  ".nonllis/workspace/<user>/journal-N.md" ".nonllis/workspace/<user>/index.md"
git commit -m "chore(task): <name> 归档与 journal"
```

## 影响面

提交契约变化时同步检查任务工具 schema、`tasks.ts`、`workflow.md`（含状态注入块）、`docs/design.md` §6 逐字副本及 §7–8、brainstorm / check / update-spec 技能、start / finish 提示和两端宿主测试。
