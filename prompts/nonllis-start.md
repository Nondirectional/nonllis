---
description: 恢复 nonllis 上下文：读当前任务与规范，汇报状态并按工作流行动
---
恢复 nonllis 工作上下文。项目里没有 `.nonllis/` 目录时，直接告知用户尚未初始化，建议先运行 `/nonllis-init`，不要继续。

按序读取（都是普通文件，直接读）：

1. 先读本轮状态和 `Active task:` 路径，没有派发摘要时核对 `nonllis_task current`。禁止从旧消息、其他窗口或共享镜像自行接管。用户指定接续时，先核对名称、客户线和原 PRD，再由主会话按名称 `start` 接管进行中任务或启动已获批任务。
   - 不确定自己在哪个工作区时，`git worktree list` 首条是主 checkout；worktree 里的任务目录归分支所有。
   - 多会话并存时，别的会话的任务看 `nonllis_task` 的 `list` / `status`，不要抢着改。
   - 用户说“设置 NONLLIS_LINE=sf”时，用 `nonllis_line` 的 `use` 选择 sf，按返回路径继续原需求。需要核对可用线或代码位置时用 `list` 或 `current`，不要求重启或重发需求。
   - 注入里有明确的 `Line:` 值时，本会话在一条客户线上（polyrepo 项目）：线任务落 `.nonllis/tasks/lines/<line>/`，实际目录以本轮摘要为准，spec 两层各读各的——`.nonllis/spec/lines/<line>/`（本线业务契约）与 `.nonllis/spec/shared/`（与分支无关的通用规范），不是覆盖关系；成员仓的分支与脏文件看 `Repo <id>:` 行，**不要**用纪律根的分支推断业务代码状态。启动时未定线但当前任务带线时，核对本轮 `Customer line:` 和 `Dispatch paths:`，单模型模式依据当前任务、`Line:`、`Repo` 与 `Code root:` 核实，不能按启动时的成员仓分支猜测任务落点。
2. 活动任务实际目录中的 `task.json` — status、title、branch、notes。
3. 任务产物：`prd.md`，以及 `design.md`（若存在）。
4. `.nonllis/spec/index.md`。
5. `.nonllis/worktree.json`（若存在）——worktree 路径/分支模板与三段 hook；不存在就跳过，不要自己猜路径。

然后向用户汇报（信息来自刚读的文件，缺项标注 n/a）：

- **Status**: `no_task` / `planning` / `in_progress`
- **Task**: `<name> (<title>)`
- **Artifacts**: 任务目录下实际存在的产物（prd.md、design.md、research/…）
- **Line**: `<line>` / `(none)`（来自注入的 `Line:` 行；单仓项目 n/a）
- **Next**: 依据下方状态块给出一行下一步

最后按 `.nonllis/workflow.md`（不存在则用 package 内置默认，关闭派发时使用 workflow-solo.md）中与当前 status 匹配的 `[workflow-state:*]` 块行动：

- `no_task` 时先检查是否要接续已有任务。纯问答不建任务；符合小改边界（单仓单层、至多两个明确文件、无契约或不变量改动、无要求建任务的项目规则）的明确低风险改动可直接实现、逐行自检并跑项目校验，免 PRD、归档与日志，提交须另有用户授权；其他需要改文件的新工作调用 `nonllis_task create`。范围扩大或存在任何不确定就停下，保留已有改动并建任务获批后继续。已有任务（含显式 `trivial`）仍按原流程执行，禁止拆单规避评审。
- `planning`：需求不清就加载 nonllis-brainstorm 继续澄清；prd 已完整则请用户批准 PRD 的范围，然后不带笔数参数调用 `nonllis_task start`。批准后按范围默认一次工作提交，可按逻辑拆分或为补修追加；无需审批笔数，范围外变更需重新审批。
- `in_progress`：按 nonllis-before-dev → 实现 → nonllis-check（`Delegation: off` 时各档均逐行自检并完整验证。`Delegation: review` 时主会话负责调研、规划、实现与验证。review 与 on 模式下全部 `large` 和命中阈值的 `normal` 须通过独立只读评审，其余自检）→ nonllis-update-spec → 按批准的 PRD 范围完成工作提交（实现 + 任务产物 + spec 沉淀，每笔正文带 `Task: <name>` 归属行）→ /nonllis-finish（主会话在主检出一次调用 `nonllis_task` `action: "close"` 完成归档、日志、索引与独立收尾提交）的顺序继续。工作提交默认一次，需要时按逻辑拆分或为补修追加；不要再问笔数，也不要为凑数量重写历史或误删其他改动。范围外变更先重新审批。在 worktree 里（`Checkout:` 不是 `main`）先在本 checkout 做工作提交，再回主 checkout `nonllis_worktree merge`（没有 worktree.json 时 `git merge --no-ff`）。暂缓时停止提交、归档和日志；拆 worktree 用 `nonllis_worktree down`。
