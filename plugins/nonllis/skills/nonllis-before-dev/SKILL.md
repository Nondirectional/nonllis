---
name: nonllis-before-dev
description: "Only in projects with a .nonllis/ directory. Loads task context and routes project specs before writing code: reads prd.md, design.md if present, then only the .nonllis/spec/* files whose front matter applies-to matches the files you are about to change (index.md is the routing table; never read all specs), and states a change boundary for non-trivial tasks. Use when about to edit code yourself (Status in_progress), or to brief a dispatched worker. ($nonllis:nonllis-before-dev)"
---

# $nonllis:nonllis-before-dev：动手写代码之前

把"规范要读了才生效"落在动作上：按顺序读完上下文与规范，再写第一行代码。写代码前**必须**执行本流程；也用于给派发的 worker 准备上下文说明。规范靠回忆等于没有规范——每次都要真读。

## 何时加载本 skill

- `Status: in_progress` 且准备**自己**改代码：先走完阅读顺序与变更边界。
- 准备派发 `worker`：主模型自己读完（便于审查产出），并按下方契约写派发参数。
- `Status: planning`：不要加载本流程——planning 阶段禁止改产品代码，用 $nonllis:nonllis-brainstorm。

## 阅读顺序（按序执行，不要跳）

先看注入的 `Tier:` 行（缺失即 `normal`）。`trivial` 走短路径：只做第 1 步与第 3 步命中的文件，不写变更边界声明。

1. 读当前任务的 `.nonllis/tasks/<name>/prd.md`：需求与验收标准。这是"做什么"的唯一依据。任务根不在本会话 checkout 时（注入 `Task:` 行带 `(in worktree …)`，或注入有 `Code root:` 行）：单仓从 `<Code root>` 所在 checkout 的 `.nonllis/tasks/<name>/` 读，polyrepo 任务目录恒在纪律根——都用绝对路径。
2. 若存在 `.nonllis/tasks/<name>/design.md`：方案、模块边界、契约、取舍。这是"怎么做"的既定结论，不要自行另起方案。
3. **按改动路径路由 spec，不要全量读。** 列出你要改的文件（已动手的用 `git diff --name-only HEAD`），对照 `.nonllis/spec/index.md` 的「按改动路由」表，**只读命中的那几份**；每份 spec 的 front matter `applies-to` 是精确 glob，表是人读版。零命中时按 index 的「零命中」段兜底。**不要为了保险把全部 spec 读一遍**——那正是路由表要消灭的固定税（本仓 spec 已约 1000 行、71KB，全读等于每个任务先付 30 分钟）。**单仓（无 `Line:` 行）且注入有 `Code root:` 行时**，spec 是分支作用域、权威副本在任务根 checkout：index 与命中的 spec 都从 `<Code root>/.nonllis/spec/...` 读，不要用相对 cwd 的 `.nonllis/spec/...`（那是主 checkout 的副本）；polyrepo 的 spec 恒在纪律根，不受 `Code root:` 影响。
4. 命中的 spec 要**读到正文**——index 是指针不是目标，只读 index 等于没读。
5. 注入里有 `Line:` 行（polyrepo 项目）：读注入的 `Spec layers:` 列出的那几层（列了但目录不存在就跳过）——`lines/<line>/index.md` 是本线业务契约，`shared/index.md` 是通用规范（编码规范、思维 guide、平台脚本手册）。两层是**分工**：无先后要求、无优先级，`lines/<line>/` 里没有的契约就是本线没有，不要用别的线的 spec 推断本线行为。平铺的 `spec/*.md` 是 legacy，仍按路由表读，只是新内容不再往那里写。任务目录在线下（`.nonllis/tasks/lines/<line>/<name>/`），别去平铺区找。
6. 任务目录有 `research/*.md` 时一并读，里面常有前置调研的 file:line 结论。

**纯文档改动的落档**：只碰 `skills/` / 提示模板 / `docs/` / `.nonllis/spec/` 的改动没有可执行面，按 `workflow.md` 的 Task tiers 落 `normal`——`large` 要求跨**可执行**层（含 `extensions/`）。但跨层文档改动**仍然命中 reviewer 阈值**（文档接缝真会漏：T1 漏过 `design.md` §6）。

## 非平凡任务：先声明变更边界

非平凡 = 跨多文件、跨层、改公共接口，或修改不是你刚写的代码。动手前先写下：

`trivial` 档不需要这一步（判据见 `workflow.md` 的 Task tiers）；`large` 档必须先把工作切成 ≤45 分钟一片，每片自带验证方式。

- **最小行为差距**：现在实际发生什么 vs 应该发生什么，一句话
- **行为真正所在的位置**：在行为发生处修，而不是在最好下手处修
- **预期改哪些文件**：每个文件为什么必须改
- **明确不做什么**：本任务范围外的事项，防止顺手扩大
- 如需顺带局部重构：如何证明它没有改变行为（例如重构前后跑同一组测试）

小而清晰的任务不需要这一步，直接做。动手过程中发现真实范围明显大于声明时：停下来说明原因和证据，不要自行扩大改动——扩大范围是用户的决策。

边界声明的样子（写在回复或派发参数里即可，不用建文件）：

> 最小行为差距：`archive` 后 active-task 指针未清除，`current` 仍返回已归档任务。
> 行为所在处：`tasks.ts` 的 archive 分支（不在调用侧事后补删）。
> 预期改动：`tasks.ts`（清指针）、`test/tasks.test.ts`（回归用例）。
> 不做：多任务级联归档、指针文件格式变更。

## 派发 worker 时

- 用 Codex 可用的 `worker`，`task` 首行写 `Active task: .nonllis/tasks/<name>`
- 附上 prd.md、design.md（若有）、`.nonllis/spec/index.md` 的**绝对路径**；子代理运行在干净上下文里，自己会读文件，不要粘贴文件内容
- 告知 worker 禁止 `git commit` / `push` / `merge` / `--amend`，不得嵌套派发子代理
- **要求 worker 自带校验**：实现完跑项目的 lint / typecheck / test 并报告结果。把校验全甩给 `reviewer`，等于让同一件事付两次上下文成本
- 需要前置调研时派 `researcher`，要求产物落 `.nonllis/tasks/<name>/research/`

主模型自己实现时同一条适用：**先跑校验，再进 $nonllis:nonllis-check**。

## 完成标志

本流程完成 = 阅读顺序六步全部读过（`trivial` 档为短路径：prd + 按改动路径命中的 spec 文件；**任何档位都不要求全量读 spec**）+ （非平凡任务）变更边界已声明。此时才算准备好写代码；跳过阅读直接动手是违反工作流，不是节省时间。

多任务并存时只读当前**本会话**的 active 任务（注入的 `Task:` 行 / `nonllis_task current`；原始文件在 `.nonllis/RUNTIME/sessions/*.json`，读不到再退 `.nonllis/RUNTIME/active-task` 镜像）；不要把别的任务的产物当成约束。

任务根在 worktree（注入的 `Task:` 行带 `(in worktree …)`，或 `Code root:` 行与 `Checkout:` 行不一致）：实现与提交在任务根所在 checkout；若本会话 cwd 就在 worktree 里（`Checkout:` 不是 `main`），`archive` / `journal` 会被工具拒绝——那是仓库级动作，回主 checkout 执行。主仓会话持有 worktree 任务时（`Checkout: main` + `Code root:` 行）：文件操作一律用 `Code root` 下的绝对路径、git 用 `git -C <Code root>`。

在 polyrepo 项目里（注入的 `Repo <id>:` 行存在）：注入的 `Repo <id>:` 行告诉你每个成员仓的分支与脏文件；`(main checkout fallback)` 表示这条线的检出目录不存在，此刻看到的是主检出——动手前先向用户确认是不是漏了 `line.sh add`。任务目录恒在纪律根，不随成员仓分支流转；注入有 `Code root:` 行（任务树已绑定 `task.json.worktree_path`）时直接按行里的成员仓绝对路径派发（task 里写 `Code root: <要改的那个仓的绝对路径>`）；没有该行时按旧规则推：`Code root: <纪律根>/lines/<line>/<repoId>`，行带 `(main checkout fallback)` 时改用主检出路径 `<纪律根>/<manifest 里该仓的 path>`。

项目有 `.nonllis/worktree.json` 时，worktree 的建/合/拆不要手工做：开工前 `nonllis_worktree up`（它会把任务目录搬进新 worktree，并把本会话指针指向那里——不用新开会话，直接 `nonllis_task start` 确认，已 `in_progress` 时幂等返回），收口时在主 checkout `nonllis_worktree merge`，拆掉时 `nonllis_worktree down`。只读诊断用 `nonllis_worktree status`（配置/装配问题）与 `nonllis_task status`（任务与指针问题），两者回答的问题不同。

`up` 之前别把新任务目录提交到基线分支（提交了它就会随 worktree 出现第二份，`up` 会拒绝）；任务目录在任务分支上首次提交。任务目录里的改动：只有整体未跟踪时才被当作「正常」，一旦有文件被跟踪，目录内的新增/修改都算脏，`merge`/`down` 会拦。

## 读完之后

- 规范与 prd 冲突时，先向用户指出冲突，不要自行裁决。
- 发现 spec 缺失本任务需要的约定时，记下来；完成后由 $nonllis:nonllis-update-spec 决定是否补写。
- `.nonllis/spec/index.md` 缺失或没有 Pre-Development Checklist 段时，如实告知用户并继续（不要因此阻塞实现），建议用户用 $nonllis:nonllis-update-spec 补建。
- 然后按变更边界动手，或按上面的契约派发。

## Codex 宿主约束

- 使用 MCP 工具 `nonllis_init`、`nonllis_task`、`nonllis_journal` 和 `nonllis_worktree`。仅根线程执行任务操作，子代理不得代行生命周期写入。
- 使用 Codex 可用的子代理。无法委派时可在主线程调研和实现。若项目要求独立评审却没有可用的独立上下文，标记为「待独立评审」，说明原因，保持评审门禁，不得伪称通过。
- 新线程先检查当前任务。用户指定已有任务时先读原 PRD，规划获批后或接管进行中任务时使用 `nonllis_task` 的 `start` 和明确的 `name`。避免同时在两个窗口编辑。
