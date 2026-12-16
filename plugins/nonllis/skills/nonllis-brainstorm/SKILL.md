---
name: nonllis-brainstorm
description: "Only in projects with a .nonllis/ directory. Runs requirements discovery during the planning phase: asks one highest-value question at a time, researches the codebase before asking the user, updates prd.md after every answer, writes design.md only when trigger conditions are met, and calls nonllis_task start only after the user approves prd.md. Use when Status is planning or requirements are unclear. ($nonllis:nonllis-brainstorm)"
---

# $nonllis:nonllis-brainstorm：规划期需求澄清

把用户的一句需求变成一份可批准的 `prd.md`（必要时加 `design.md`）。在 `Status: planning` 时使用；`Status: no_task` 时先检查是否要接续已有任务。接续时读取指定任务的原 PRD。只有新工作需要改文件时才调用 `nonllis_task create`。

## 不可协商的规划契约

- "帮我做 X"、"可以开始"都**不是**对 prd 内容的批准。只有用户明确批准 `prd.md` 之后，才能调用 `nonllis_task` 的 `start`。
- 只要还有属于用户的产品决策（范围、交互、兼容性、风险容忍、验收行为）未定，就以一个问题结束回合，不要开工。
- planning 阶段**禁止修改产品代码**。可以写的只有任务目录内的文件：`prd.md`、`design.md`、`research/*.md`。

## 证据规则：能查代码就不要问用户

向用户提问之前，先检查答案是否已经在仓库里：

- 代码、测试、配置、文档、`.nonllis/spec/`、历史任务的 prd / Decisions
- 需要大范围调研时派 Codex 可用的 `researcher`，产物落到 `.nonllis/tasks/<name>/research/`

只有产品意图、偏好、范围边界、风险取舍才问用户。仓库能回答的事实（现状行为、技术约束）自己查。已有的代码模式只是选项与建议证据，不等于用户已经做过决策。

## 规划流程

1. 用户提出需求且需要建任务：`nonllis_task create`（title 从用户原话提炼），进入 planning。
2. 把已知信息先写进 `.nonllis/tasks/<name>/prd.md`（模板已由 create 生成）：Goal、Requirements、Acceptance Criteria。
3. 查证据（自己查或派 researcher），把发现分成三类：已确认事实（写进 prd 对应节）、仍需用户拍板的决策、判定为范围外的事项。
4. 若还有需要用户拍板的问题：**只问一个最高价值的问题**，附你的建议与取舍，然后结束回合。同一回合不做实现。
5. 用户回答后：**立即更新 prd.md**，重新盘点未决问题，回到第 3 步。
6. 未决问题清零后：检查是否满足 design.md 触发条件（见下），满足才写 `.nonllis/tasks/<name>/design.md`。
7. 通读一遍 prd.md 收敛：去掉重复事实、清掉已解决的临时讨论、确认每条验收标准可观测可测试、保留 file:line 锚点。
8. 把 prd.md（及 design.md 摘要）展示给用户，请求批准，结束回合。
9. 用户在后续消息里明确批准：调用 `nonllis_task` 的 `start`。批准之后 prd 又发生实质变化时，重新展示并请求批准。

## 批量问答

规划期的未决问题**一次问完**，不要一轮一个。旧规则曾是“每条消息最多一个问题”——往返次数等于决策数，每问都要等一轮，是周期长的主因之一。编号、回答语法、推荐置首、门禁不编号——全部以 [交互规范](references/interaction.md) 为准，本节只列执行要点：

- 一次给出全部未决问题，`Q1` `Q2` `Q3` 连续编号；每题含决策点、为什么重要、候选项、每项代价。
- **推荐项恒定排在第一位**并标 `(推荐)`——用户回 `all A` 即全部采纳。
- 用户回 `Q1A Q2B` / `all A` 后，**先复述对应关系再执行**。
- 门禁确认（是否 start / 是否提交）**不编号**，直接问“确认后我就执行”。
- **建议不是默认值**：推荐项置首只是排序约定，不是预授权。用户没点头前当未定，不得按推荐项继续推进。
- 不问流程问题（“要不要我继续调研”这类自己直接做）。
- 需求与证据已经能回答一切时，不要硬造问题，直接进入第 7 步。

**强依赖例外**：仅当后题无法在前题未定时提出（例如“是否要做 X”决定“怎么做 X”的选项集），才退回单问，并说明为什么不能批量。

## design.md 触发条件

满足任一条才写 `design.md`，否则不写（轻量任务只有 prd.md 就够）：

- 任务会**新增接口**（对外命令 / API / 工具签名）
- **数据结构变更**（schema、文件格式、字段含义）
- 需要在 **≥3 个模块之间做取舍**

design.md 记录：方案与模块边界、数据流与契约、兼容性影响、关键取舍及理由。

## prd.md 结构（与模板保持一致）

- `## Goal`：一句话，要达成什么
- `## Requirements`：条目化需求，保留 file:line 锚点
- `## Acceptance Criteria`：可观测、可测试的验收标准
- `## Plan`（可选）：多步任务才写执行顺序
- `## Decisions`（可选）：做过的取舍与理由

## 完成标准（start 之前自查）

- [ ] Requirements 与 Acceptance Criteria 各有实质内容（start 门禁会校验空壳）
- [ ] 范围内 / 范围外都明确
- [ ] 用户决策全部解决，没有遗留的阻塞问题
- [ ] 触发条件满足时 design.md 已写
- [ ] 用户已明确批准最新版 prd.md

## Codex 宿主约束

- 使用 MCP 工具 `nonllis_init`、`nonllis_task`、`nonllis_journal` 和 `nonllis_worktree`。仅根线程执行任务操作，子代理不得代行生命周期写入。
- 使用 Codex 可用的子代理。无法委派时可在主线程调研和实现。若项目要求独立评审却没有可用的独立上下文，标记为「待独立评审」，说明原因，保持评审门禁，不得伪称通过。
- 新线程先检查当前任务。用户指定已有任务时先读原 PRD，规划获批后或接管进行中任务时使用 `nonllis_task` 的 `start` 和明确的 `name`。避免同时在两个窗口编辑。
