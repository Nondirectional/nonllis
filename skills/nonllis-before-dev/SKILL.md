---
name: nonllis-before-dev
description: "Only in projects with a .nonllis/ directory. Loads task context and routes project specs before writing code: reads prd.md, design.md if present, then only the .nonllis/spec/* files whose front matter applies-to matches the files you are about to change (index.md is the routing table; never read all specs), and states a change boundary for non-trivial tasks. Use when about to edit code yourself (Status in_progress), or to brief a dispatched worker."
---

# nonllis-before-dev：动手写代码之前

把"规范要读了才生效"落在动作上：按顺序读完上下文与规范，再写第一行代码。写代码前**必须**执行本流程；也用于给派发的 worker 准备上下文说明。规范靠回忆等于没有规范——每次都要真读。

## 何时加载本 skill

- `Status: in_progress` 且准备**自己**改代码：先走完阅读顺序与变更边界。
- 准备派发 `worker`：主模型自己读完（便于审查产出），并按下方契约写派发参数。
- `Status: planning`：不要加载本流程——planning 阶段禁止改产品代码，用 nonllis-brainstorm。

## 阅读顺序（按序执行，不要跳）

先看注入的 `Tier:` 行（缺失即 `normal`）。`trivial` 走短路径：只做第 1 步与第 3 步命中的文件，不写变更边界声明。

1. 读本轮 `Active task:` 指向的 `prd.md`（线任务保留 `lines/<line>/`）：需求与验收标准。这是"做什么"的唯一依据。任务根不在本会话 checkout 时（注入 `Task:` 行带 `(in worktree …)`，或注入有 `Code root:` 行）：单仓从 `<Code root>` 所在 checkout 的 `.nonllis/tasks/<name>/` 读，polyrepo 任务目录恒在纪律根——都用绝对路径。
2. 若同目录存在 `design.md`：方案、模块边界、契约、取舍。这是"怎么做"的既定结论，不要自行另起方案。
3. **按改动路径路由 spec，不要全量读。** 列出你要改的文件（已动手的用 `git diff --name-only HEAD`），对照 `.nonllis/spec/index.md` 的「按改动路由」表，**只读命中的那几份**；每份 spec 的 front matter `applies-to` 是精确 glob，表是人读版。零命中时按 index 的「零命中」段兜底。**不要为了保险把全部 spec 读一遍**——那正是路由表要消灭的固定税（本仓 spec 已约 1000 行、71KB，全读等于每个任务先付 30 分钟）。**单仓（无成员仓配置）且注入有 `Code root:` 行时**，spec 是分支作用域、权威副本在任务根 checkout：index 与命中的 spec 都从 `<Code root>/.nonllis/spec/...` 读，不要用相对 cwd 的 `.nonllis/spec/...`（那是主 checkout 的副本）；polyrepo 的 spec 恒在纪律根，不受 `Code root:` 影响。
4. 命中的 spec 要**读到正文**——index 是指针不是目标，只读 index 等于没读。
5. polyrepo 按本轮 `Customer line:` 读共享层和对应线层的规范（无客户线只读共享层，目录不存在就跳过）——`lines/<line>/index.md` 是本线业务契约，`shared/index.md` 是通用规范（编码规范、思维 guide、平台脚本手册）。两层是**分工**：无先后要求、无优先级，`lines/<line>/` 里没有的契约就是本线没有，不要用别的线的 spec 推断本线行为。平铺的 `spec/*.md` 是 legacy，仍按路由表读，只是新内容不再往那里写。任务目录以本轮实际路径为准。
6. 任务目录有 `research/*.md` 时一并读，里面常有前置调研的 file:line 结论。

**纯文档改动的落档**：只碰 `skills/` / `prompts/` / `docs/` / `.nonllis/spec/` 的改动没有可执行面，按 `workflow.md` 的 Task tiers 落 `normal`——`large` 要求跨**可执行**层（含 `extensions/`）。但开启派发时跨层文档改动**仍然命中 reviewer 阈值**（文档接缝真会漏：T1 漏过 `design.md` §6）。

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

## 主会话派发

`Delegation: off` 时跳过本节，主模型自行实现和验证。所有档位按单模型模式自检。

- 计入交接和复核开销后预计能降低总成本时，即使只有一项工作也要主动用 `acp_delegate` 派发。由 `researcher` 查事实，按需派 `planner` 拆步骤、`oracle` 分析取舍。三者只读，返回带 file:line 的证据或建议。主会话按需将报告写入当前任务的 `research/`。
- 将边界明确且已获批的实现、测试或验证交给 `worker`。独立工作可并行，每个文件只交给一个写入者，保留其他窗口的改动。
- 首行复制本轮 `Active task:` 路径，附 `prd.md`、可选 `design.md`、`.nonllis/spec/index.md` 和目标成员仓代码根的绝对路径、客户线、目标、变更边界、可写文件清单（默认只读）、验收方式和交付证据。让子代理自行读文件。任务或工作树变更后重新核实路径。
- 明确告知子代理禁止再派发、操作任务生命周期和 git 写操作（含 `git commit` / `push` / `merge` / `--amend`）。子代理遇到本流程只执行分配的阅读、实现和验证步骤。
- 实现者先跑 lint / typecheck / test，返回改动文件、命令、关键结果及未验证项。主会话汇总后进入 nonllis-check。

## 完成标志

本流程完成 = 阅读顺序六步全部读过（`trivial` 档为短路径：prd + 按改动路径命中的 spec 文件；**任何档位都不要求全量读 spec**）+ （非平凡任务）变更边界已声明。此时才算准备好写代码；跳过阅读直接动手是违反工作流，不是节省时间。

只认当前会话的活动任务。不得凭 `Others:`、共享镜像或旧消息接管。没有派发摘要时先核对 `nonllis_task current` 和接管授权，再确认任务目录及代码根。

单仓任务根在 worktree（注入的 `Task:` 行带 `(in worktree …)`，或 `Code root:` 行与 `Checkout:` 行不一致）：实现与提交在任务根所在 checkout；若本会话 cwd 就在 worktree 里（`Checkout:` 不是 `main`），`archive` / `journal` 会被工具拒绝——那是仓库级动作，回主 checkout 执行。主仓会话持有 worktree 任务时（`Checkout: main` + `Code root:` 行）：文件操作一律用 `Code root` 下的绝对路径、git 用 `git -C <Code root>`。

polyrepo 的任务目录和规范恒在纪律根。以本轮摘要中解析的客户线和 `Dispatch paths:` 成员仓绝对路径为准，任务树优先于常驻线检出。遇到 `main checkout fallback` 先核实检出，不能按仓名猜路径或直接改主检出。

主会话在项目有 `.nonllis/worktree.json` 时，worktree 的建/合/拆不要手工做：开工前 `nonllis_worktree up`（它会把任务目录搬进新 worktree，并把本会话指针指向那里——不用新开会话，直接 `nonllis_task start` 确认，已 `in_progress` 时幂等返回），收口时在主 checkout `nonllis_worktree merge`，拆掉时 `nonllis_worktree down`。只读诊断用 `nonllis_worktree status`（配置/装配问题）与 `nonllis_task status`（任务与指针问题），两者回答的问题不同。

`up` 之前别把新任务目录提交到基线分支（提交了它就会随 worktree 出现第二份，`up` 会拒绝）；任务目录在任务分支上首次提交。任务目录里的改动：只有整体未跟踪时才被当作「正常」，一旦有文件被跟踪，目录内的新增/修改都算脏，`merge`/`down` 会拦。

## 读完之后

- 规范与 prd 冲突时，先向用户指出冲突，不要自行裁决。
- 发现 spec 缺失本任务需要的约定时，记下来；完成后由 nonllis-update-spec 决定是否补写。
- `.nonllis/spec/index.md` 缺失或没有 Pre-Development Checklist 段时，如实告知用户并继续（不要因此阻塞实现），建议用户用 nonllis-update-spec 补建。
- 然后按变更边界动手，或按上面的契约派发。
