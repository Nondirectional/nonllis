---
description: 收尾当前任务：校验 commit 门禁、沉淀 spec、归档任务并记录 journal
---
收尾 nonllis 当前任务。按顺序执行以下五步；**finish 本身不执行任何 git commit**——提交只在 commit 门禁发生。

## 1. Commit 门禁检查

```bash
git status --porcelain
```

把脏文件与本任务的改动范围（prd.md / design.md 提到的文件、本会话改过的文件）对比：

- 存在**属于本任务但未提交**的文件 → 停在 commit 门禁：展示批量 commit 计划（按 commit 分组的文件与提交信息），等用户一次性确认后执行 commit；禁 `--amend`、禁 `push`。提交完成后再回到本步重查。
- 脏文件都属于本任务范围之外 → 列出并说明"留给另一个窗口"，继续。

## 2. spec 沉淀检查

回顾本任务：是否命中 nonllis-update-spec 的触发场景（新模式/约定、修了本可由规范预防的 bug、同一 bug 反复修、技术决策、代码契约变更）？

- 命中且本任务还没跑过 → 先加载 nonllis-update-spec 执行，写入 `.nonllis/spec/` 并登记 index.md。
- 未命中或已做过 → 走一遍判断并说明"无需更新"，继续。

## 3. 归档任务

调用 `nonllis_task` 工具的 `archive`（省略 name 取当前 active 任务）。

## 4. 记录 journal

用 `git log --oneline` 找出**本任务的工作提交** oid（归档本身不产生 commit），然后调用 `nonllis_journal` 工具：

- **必须传 `task: <刚归档的任务目录名>`**（第 3 步 archive 返回的 `Archived <name>` 里的 `<name>`，
  如 `task: 12-10-add-login`）。任务已归档后，省略 `task` 会让 Task 行退回用 title、Branch 行退回当前分支；
  显式传 `task` 才能让条目取到 start 时记录的任务名与分支。
- `title`：任务标题；`summary`：一句话摘要；`commits`：逗号分隔的 oid；`decisions` / `tests` / `next`：可选清单。
- 每个 oid 必须能解析出真实 commit subject，解析失败工具会整条报错不写文件——这时停下报错，不写占位。
- 本任务没有 commit（纯规划会话）时省略 `commits`。
- journal 文件超过 2000 行时工具会自动轮转，无需干预。
- 用户也可手动运行 `/nonllis-journal -t <标题> -c <oid,oid> -s <摘要> [--task <name>] [-d <决策>]... [-T <测试>]... [-n <下一步>]...`，效果相同；手动时同样建议传 `--task`。

## 5. 汇报

向用户汇报：

- 归档路径：`.nonllis/tasks/archive/YYYY-MM/<name>`
- journal 条目位置：文件路径与 Session 号
- index.md 三个区块已更新
