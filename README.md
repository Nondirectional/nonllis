# nonllis

在 pi 和 Codex CLI 之间共享任务、项目规范、工作树和开发日志。已有 `.nonllis/` 项目可以直接打开，无需迁移。新窗口先选择要继续的任务。

## Codex CLI

本地插件已在 macOS、Codex CLI 0.172.0 下验证。构建和运行需要 Node.js 20 以上及 Git。运行插件不需要启动 pi。

在 nonllis 仓库根目录执行以下命令。

```bash
npm ci
npm run build:codex
codex plugin marketplace add "$PWD/dist/codex"
codex plugin add nonllis@nonllis-local
```

在项目里打开新的 `codex` 会话，使用 `/hooks` 审阅并信任 nonllis 的 `SessionStart` 与 `UserPromptSubmit`。重开会话后用 `/mcp` 检查 `nonllis`，输入 `$nonllis:nonllis-status` 查看状态。首次安装或 Hook 命令改变后需要再次检查信任状态。工具调用遵守 Codex 的审批设置，worktree 操作可能运行项目声明的脚本，请只在可信项目使用。

| 目的 | Codex 技能 | pi 命令 |
|---|---|---|
| 新项目初始化 | `$nonllis:nonllis-init` | `/nonllis-init` |
| 恢复工作上下文 | `$nonllis:nonllis-start` | `/nonllis-start` |
| 检查当前任务 | `$nonllis:nonllis-status` | `/nonllis-status` |
| 归档和收尾 | `$nonllis:nonllis-finish` | `/nonllis-finish` |
| 手动记录日志 | `$nonllis:nonllis-journal` | `/nonllis-journal` |

另有 `$nonllis:nonllis-brainstorm`、`$nonllis:nonllis-before-dev`、`$nonllis:nonllis-check`、`$nonllis:nonllis-update-spec` 四个流程技能。项目定制的工作流仍可使用原来的 `/nonllis-*` 入口名称，Codex 按表中对应技能执行。

### 切换窗口

1. 在新窗口让代理调用 `nonllis_task` 的 `list`，核对任务名称、分支和工作目录。
2. 明确告诉代理要继续哪个任务，例如“继续 12-16-demo，先读 PRD 和设计”。规划中的任务先确认 PRD 和工作提交笔数，再按名称 `start`。已开始的任务用 `start` 加 `name` 接管，保留原分支。
3. 原窗口仍可能持有同一任务。接管前停止原窗口的编辑，避免同时修改文件。恢复线程会保留其指针，分叉生成独立指针。双方均需使用本版或更新版本，旧 pi 仍可能继承镜像中的任务。

### 客户线和故障排查

- 在目标项目目录启动 Codex。工具使用会话工作目录，单独在 shell 切换目录不会更改工具的项目。
- 默认向两个进程传递 `NONLLIS_LINE`。用环境变量选线时，项目 `repos.json` 的 `lines.env` 需声明相同变量名。若项目在 `repos.json` 中指定 `lines.env` 为 `CUSTOMER_LINE`，构建时使用 `npm run build:codex -- CUSTOMER_LINE`。只传变量名。构建后按下面的说明重新安装。
- 提示 `Ambiguous task` 时，先切回原客户线并重新打开会话。遇到同名目录，核对 `tasks/lines/` 和 `task.json`。旧指针未记录客户线时，在目录唯一的情况下按名称 `start` 可补齐。不同线的同名任务共享工作树状态文件名，请使用不同的任务名并行建树。
- 提示 `No verified turn` 时检查 `/hooks`，信任后发送新消息。提示 `mismatch` 时核对会话目录、客户线、插件版本和 `CODEX_HOME`。多窗口使用相同安装位置。如需自定义 `CODEX_HOME`，请指定绝对路径。
- `codex exec` 默认可能拒绝需要交互审批的写入。在交互式 Codex 中审阅工具请求即可。需要独立评审时，若当前宿主缺少对应能力，任务将标记为待评审。

### 升级和卸载

本地源保留在 `dist/codex`。更新源码后重新构建，再运行 `codex plugin remove nonllis@nonllis-local` 和 `codex plugin add nonllis@nonllis-local`，重开 Codex 并检查 `/hooks`。卸载插件及本地源可运行以下命令，项目中的 `.nonllis/` 与 pi 配置会保留。

```bash
codex plugin remove nonllis@nonllis-local
codex plugin marketplace remove nonllis-local
```

## pi

```bash
pi install ~/Projects/nonllis        # 或 pi install git:github.com/Nondirectional/nonllis@main
```

然后在项目里运行 `/nonllis-init` 生成 `.nonllis/` 骨架。切换到本地源码版本时检查 `pi list`，避免同时加载两份扩展。

## 工具

| Tool | 用途 |
|---|---|
| `nonllis_init` | 生成 `.nonllis/` 骨架；在 `AGENTS.md` 写入受管区块；polyrepo：传 `repos`（可选 `lines`）生成 `.nonllis/repos.json`，落地步骤见 `docs/polyrepo-rollout.md` |
| `nonllis_task` | 任务生命周期：`create` / `start` / `finish` / `archive` / `list` / `current` / `status`（多 checkout doctor） |
| `nonllis_journal` | 追加 journal 条目并更新 `index.md`（`/nonllis-journal` 同源） |
| `nonllis_worktree` | worktree 编排：`up` / `merge` / `down` / `status`（需 `.nonllis/worktree.json`） |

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
npm run build:codex
npm run test:codex -- install   # 原始发行配置的独立安装和卸载
npm run test:codex             # 隔离 HOME + 真实 CLI + 回环模型服务，包含临时 Git 提交
```
