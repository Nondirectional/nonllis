# nonllis

个人工程工作流，做成一个 pi coding agent package：每轮注入工作流状态、任务目录、spec 索引、journal，
以及 git worktree 的解析与编排。

```bash
pi install ~/Projects/nonllis        # 或 pi install git:github.com/Nondirectional/nonllis@main
```

然后在项目里运行 `/nonllis-init` 生成 `.nonllis/` 骨架（spec/、tasks/、workspace/、workflow 覆盖）。

## 工具

| Tool | 用途 |
|---|---|
| `nonllis_init` | 生成 `.nonllis/` 骨架；在 `AGENTS.md` 写入受管区块；polyrepo：传 `repos`（可选 `lines`）生成 `.nonllis/repos.json`，落地步骤见 `docs/polyrepo-rollout.md` |
| `nonllis_task` | 任务生命周期：`create` / `start` / `finish` / `archive` / `list` / `current` / `status`（多 checkout doctor） |
| `nonllis_journal` | 追加 journal 条目并更新 `index.md`（`/nonllis-journal` 同源） |
| `nonllis_worktree` | worktree 编排：`up` / `merge` / `down` / `status`（需 `.nonllis/worktree.json`） |

命令：`/nonllis-init`、`/nonllis-start`、`/nonllis-status`、`/nonllis-finish`、`/nonllis-journal`。

## 关键约定

- 一个任务一个目录：`.nonllis/tasks/<MM-DD-slug>/`（`task.json` + `prd.md` + 可选 `design.md` / `research/`）。
- 状态分作用域：任务目录与 spec 随分支；会话指针、`active-task` 镜像、`archive/`、`journal` 属仓库（主 checkout）。
- git worktree：`git worktree list --porcelain` 首条 = 主工作树（`repoRoot`）；`archive` / `journal` 在 worktree 里会被拒绝。
- 旧项目零迁移：`RUNTIME/active-task` 旧格式继续可读；非 git 项目行为与单根时代一致。
- **polyrepo（纪律根 + 多个独立 git 成员仓 + 客户线）**：纪律根下放 `.nonllis/repos.json` 即启用，文件缺失 = 单仓模式（删文件即回滚）。线身份由 `NONLLIS_LINE` > cwd（`lines/<line>/…`）> 无线 推断；有线时任务落 `tasks/lines/<line>/`。契约见 `.nonllis/spec/polyrepo.md`。

## 文档

- 设计与模块边界：`docs/design.md`
- 默认工作流：`workflow.md`（项目可用 `.nonllis/workflow.md` 覆盖，`workflow.local.md` 追加）
- worktree 契约与错误矩阵：`.nonllis/spec/worktree.md`（本仓库自身的 spec 示例）
- polyrepo 契约：`.nonllis/spec/polyrepo.md`
- 提交形态契约（一个任务两次提交）：`.nonllis/spec/commit-workflow.md`
- polyrepo 落地清单：`docs/polyrepo-rollout.md`

## 开发

```bash
npm test         # vitest
npm run typecheck
```
