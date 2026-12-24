---
name: nonllis-brainstorm
description: "Only in projects with a .nonllis/ directory. Runs requirements discovery during the planning phase: batches independent decisions, researches the codebase before asking the user, updates prd.md after every answer, writes design.md only when trigger conditions are met, and calls nonllis_task start only after the user approves prd.md. Use when Status is planning or requirements are unclear."
---

# nonllis-brainstorm：规划期需求澄清

把用户的一句需求变成一份可批准的 `prd.md`（必要时加 `design.md`）。在 `Status: planning` 时使用；`Status: no_task` 时先检查是否要接续已有任务。接续时读取指定任务的原 PRD。只有新工作需要改文件且不符合小改条件时才调用 `nonllis_task create`。

`no_task` 下范围明确、单仓单层、至多两个文件、无契约或不变量改动且项目未要求建任务的小改，可直接实现与验证，跳过本流程；提交须另有用户授权。中途超界时停下，保留改动并转正式任务。已有任务（含显式 `trivial`）按当前阶段继续。项目明确要求建任务时遵守项目规则。

## 不可协商的规划契约

- "帮我做 X"、"可以开始"都**不是**对 prd 内容的批准。只有用户明确批准 `prd.md` 之后，才能调用 `nonllis_task` 的 `start`。批准覆盖需求范围内必要的本地提交。
- 只要还有属于用户的产品决策（范围、交互、兼容性、风险容忍、验收行为）未定，就一次列出所有独立问题并结束回合，不要开工。
- planning 阶段**禁止修改产品代码**。可以写的只有任务目录内的文件：`prd.md`、`design.md`、`research/*.md`。

## 证据规则：能查代码就不要问用户

向用户提问之前，先检查答案是否已经在仓库里：

- 代码、测试、配置、文档、`.nonllis/spec/`、历史任务的 prd / Decisions
- `Delegation: off` 和 `Delegation: review` 时主会话自行调研和规划。仅在 `on` 模式下，计入交接和复核开销后预计能降低总成本时，主会话用 `acp_delegate` 主动派 `researcher` 查证据，单项调研也适用。按需派 `planner` 拆解步骤、`oracle` 比较取舍。三者只读，禁止写文件、再派发和操作任务生命周期。主会话按需把报告写入当前任务的 `research/`。
- 派发首行用本轮 `Active task:` 路径，并附 PRD、已有设计、规范索引、实际代码根的绝对路径及客户线，写明目标、只读范围和验收证据。

只有产品意图、偏好、范围边界、风险取舍才问用户。仓库能回答的事实（现状行为、技术约束）自己查。已有的代码模式只是选项与建议证据，不等于用户已经做过决策。

## 规划流程

1. 用户提出需求且需要建任务：`nonllis_task create`（title 从用户原话提炼），进入 planning。多仓项目中，单次指定客户线时直接传 `line`。设置会话默认线时先用 `nonllis_line use`，继续原需求。仅在客户线有歧义时集中询问一次，按返回的任务目录写 PRD。
2. 把已知信息先写进实际任务目录的 `prd.md`（模板已由 create 生成）：Goal、Requirements、Acceptance Criteria。
3. 按上面的证据规则调研，把发现分成三类：已确认事实（写进 prd 对应节）、仍需用户拍板的决策、判定为范围外的事项。
4. 若还有需要用户拍板的问题：**按下方批量问答规则提问**，附你的建议与取舍，然后结束回合。同一回合不做实现。
5. 用户回答后：**立即更新 prd.md**，重新盘点未决问题，回到第 3 步。
6. 未决问题清零后：检查是否满足 design.md 触发条件（见下），满足才在同目录写 `design.md`。
7. 通读一遍 prd.md 收敛：去掉重复事实、清掉已解决的临时讨论、确认每条验收标准可观测可测试、保留 file:line 锚点。
8. 把 prd.md（及 design.md 摘要）展示给用户，说明批准后按范围默认一次工作提交，可按逻辑拆分或为补修追加，不再审批笔数，请求批准，结束回合。
9. 用户在后续消息里明确批准：主会话调用 `nonllis_task` 的 `start`（不传 `commits`）。批准之后 prd 又发生实质变化或工作超出批准范围时，重新展示并请求批准。

## 批量问答

规划期的未决问题**一次问完**，不要一轮一个。旧规则曾是“每条消息最多一个问题”——往返次数等于决策数，每问都要等一轮，是周期长的主因之一。编号、回答语法、推荐置首、门禁不编号——全部以 [`.nonllis/spec/interaction.md`](../../.nonllis/spec/interaction.md) 为准，本节只列执行要点：

- 一次给出全部未决问题，`Q1` `Q2` `Q3` 连续编号；每题含决策点、为什么重要、候选项、每项代价。
- **推荐项恒定排在第一位**并标 `(推荐)`——用户回 `all A` 即全部采纳。
- 用户回 `Q1A Q2B` / `all A` 后，**先复述对应关系再执行**。
- 门禁确认（是否批准 PRD 或范围变更）**不编号**，直接问“确认后我就执行”。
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

普通任务范围和验收明确时，填完模板三节就展示 PRD 请求批准。只追问真正未决的取舍，不为凑篇幅增加问题或空节。已有任务保留原文和档位，显式 `trivial` 也要批准。按上述条件补设计，按下列要求追加计划和决策。

- `## Goal`：一句话，要达成什么
- `## Requirements`：写明改动范围和排除项，保留 file:line 锚点
- `## Acceptance Criteria`：可观测、可测试的验收标准
- `## Plan`（`large` 必写）：分片列出执行顺序，`large` 每片 ≤45 分钟且自带验证命令
- `## Decisions`（可选）：做过的取舍与理由

## 完成标准（start 之前自查）

- [ ] Requirements 与 Acceptance Criteria 各有实质内容（start 门禁会校验空壳）
- [ ] 范围内 / 范围外都明确
- [ ] 用户决策全部解决，没有遗留的阻塞问题
- [ ] 触发条件满足时 design.md 已写
- [ ] 用户已明确批准最新版 prd.md
