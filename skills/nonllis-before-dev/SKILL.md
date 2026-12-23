---
name: nonllis-before-dev
description: "Only in projects with a .nonllis/ directory. Before editing code, read the active task's prd.md, design.md if present, only specs matched by .nonllis/spec/index.md, and research/*.md for non-trivial work. Declare a change boundary for non-trivial work. Use for Status in_progress or to brief a dispatched worker."
---

# nonllis-before-dev：动手写代码之前

写代码前**必须真读**上下文和命中规范，靠回忆等于没读。本流程也用于给派发的 `worker` 准备上下文。规划期禁止改产品代码，用 nonllis-brainstorm。

无活动任务且符合小改边界（单仓单层、至多两个文件、范围明确、无契约或不变量改动、不触及受保护逻辑、无项目规则要求建任务）时，先读命中规范，直接实现、逐行自检并跑项目校验；免 PRD、流程审批、归档和日志，提交须另有用户授权。范围扩大或任何条件不确定时停下，保留已有改动并转正式任务。已有任务（含显式 `trivial`）仍按本流程执行，禁止通过拆单规避评审。

## 默认顺序（同轮可并读相互独立的正文）

先看注入的 `Tier:` 行（缺失即 `normal`）。`trivial` 走短路径，只做第 1 步和第 2 步命中的文件，不写变更边界。

1. 按本轮 `Active task:` 路径读任务目录的 `prd.md`（唯一「做什么」依据），同目录有 `design.md` 一并读（既定「怎么做」）。只认当前会话活动任务，不得凭 `Others:`、镜像或旧消息接管。无摘要先核对 `nonllis_task current`。
2. 列出待改文件（已动手用 `git diff --name-only HEAD`），读 `.nonllis/spec/index.md` 路由表，**只读 `applies-to` 命中的 spec 正文**，零命中按 index 的「零命中」段兜底。index 是指针不是目标，**任何档位都不全量读 spec**。已在当前上下文读过且确认未变的材料可引用，压缩丢失、目标或内容变化则重读。
3. 非 `trivial` 档时，任务目录有 `research/*.md` 一并读（前置调研的 file:line 结论）。polyrepo 按本轮 `Customer line:` 读共享层与对应线层规范，两层分工、无先后或优先级，`lines/<line>/` 里没有的契约就是本线没有。
4. 读完后若规范与 prd 冲突，向用户指出，不自行裁决。发现 spec 缺失约定时记下，交给 nonllis-update-spec 决定补写。`.nonllis/spec/index.md` 缺失时如实告知并继续，建议补建。

路径与特例见 [references/paths.md](references/paths.md)，仅在命中单仓 `Code root:`、polyrepo 分层、worktree、纯文档落档时读。`trivial` 超出单层、≤2 文件、无契约变更、无注入/指针改动的判据时，按实际范围升到 `normal` 或 `large`。

## 非平凡任务：先声明变更边界

非平凡 = 跨多文件、跨层、改公共接口，或修改不是你刚写的代码。动手前在回复或派发参数里写明最小行为差距、行为真正所在的位置、预期改哪些文件及原因、明确不做什么。顺带重构要说明如何证明行为未变。`trivial` 免写，`large` 先把工作切成 ≤45 分钟一片，每片自带验证方式。小而清晰的任务直接做。发现真实范围明显大于声明时停下说明证据，扩大范围是用户决策。

合并独立的只读查询。完整执行校验，成功只回传命令、退出状态和计数。失败保留位置及原始证据，注明未执行项。

## 主会话派发（仅限 on 模式）

`Delegation: off` 和 `Delegation: review` 均由主会话直接调研、规划、实现和验证，跳过本节分工。review 模式在 nonllis-check 阶段按原门槛派独立只读评审。

- 计入交接和复核开销后预计能降低总成本时，即使单项也主动用 `acp_delegate` 派发。由 `researcher` 查事实，按需 `planner` 拆步骤、`oracle` 分析取舍。三者只读，返回带 file:line 的证据或建议，主会话按需把报告写入当前任务的 `research/`。
- 已获批的边界明确实现、测试或验证交给 `worker`。独立工作可并行，每个文件只交给一个写入者，保留其他窗口改动。
- 交接首行复制本轮 `Active task:` 路径，附 `prd.md`、可选 `design.md`、`.nonllis/spec/index.md` 和目标代码根绝对路径、客户线、目标、变更边界、可写文件清单（默认只读）、验收方式与交付证据。让子代理自行读文件，任务或工作树变更后重新核实路径。
- 明确禁止子代理再派发、操作任务生命周期和 git 写操作（含 `git commit` / `push` / `merge` / `--amend`）。实现者先跑 lint / typecheck / test，返回改动文件、命令、关键结果及未验证项。主会话汇总后进入 nonllis-check。

完成标志 = 上述读取完成（命中规范读到正文）+ 非平凡任务已声明变更边界，然后按边界动手或派发。
