# 执行环瘦身：切片 + 自检 + 条件派发 reviewer

## Goal

砍掉执行阶段的两笔最大开销：子代理重复冷启动、以及无差别派发 `reviewer`；让校验责任前移到已持有上下文的执行者身上。

## Requirements

- R1 **切片硬规则**：`large` 档必须在 prd 的 `## Plan` 里切成每片 ≤45 分钟可闭环的单元，每片自带验证方式（跑哪条命令 / 看哪个断言）；`normal` 建议但不必强制；`trivial` 不要求。
- R2 **reviewer 条件派发**——满足任一条才派：

  | 触发条件 | 理由 |
  |---|---|
  | 跨层（≥2 个顶层目录） | 接缝处最容易漏 |
  | 碰不变量（指针 / 注入 / `ExecFn` / worktree 路径解析） | 静默污染，单测易绕过 |
  | 新增对外接口或工具签名 | 契约变更 |
  | diff > 300 行 | 人工复核容易疲劳 |
  | 无新增测试覆盖 | 自检证据缺失 |

  不满足则：执行者自检 + 主模型复核 diff，不派 `reviewer`。

- R3 **worker 自检契约**：派发 `worker` 的 task 里必须写明"跑项目 lint / typecheck / test 并报告结果"，不得把校验全部甩给 `reviewer`。
- R4 **上下文传递**：派 `reviewer` 时附上「已跑过的校验命令与结果」+「主模型的变更边界声明」+「改动文件清单」，避免它从零重建——这是省时的关键，而不是减少它的工作。
- R5 **按档位裁剪阅读顺序**：`trivial` 只读 `prd.md` + 命中的 spec 文件，不读 `spec/index.md` 全量；`normal` / `large` 维持六步。
- R6 **可度量**：journal 条目记录本任务派发了几次 `worker` / `reviewer`、各耗时多少，用于事后校准 R2 的阈值。

## Acceptance Criteria

- [ ] `skills/nonllis-check/SKILL.md:10`「派发 reviewer」段改为条件派发 + 上方阈值表
- [ ] `skills/nonllis-before-dev/SKILL.md:16`「阅读顺序」按档位分支（trivial 走短路径）
- [ ] `skills/nonllis-before-dev/SKILL.md:44`「派发 worker 时」含自检要求与上下文传递清单
- [ ] `workflow.md:28`「### Sub-agent dispatch」同步条件派发规则
- [ ] 用一条 `normal` 任务验证：子代理派发次数 ≤1，且最终 diff 质量未降（无遗漏的类型/测试问题）；journal 记录派发次数
- [ ] 反向验证：故意造一个满足"碰不变量"条件的改动，确认规则会要求派 `reviewer`（避免规则把该派的也省掉）
- [ ] `npm test` + `npm run typecheck` 全绿

## Plan

1. 先写阈值表到 `skills/nonllis-check/SKILL.md`（规则文本）
2. 改 `before-dev` 的阅读顺序分支与 worker 契约
3. 改 `workflow.md` 的派发段
4. 用一条真实 normal 任务验证并记录派发次数

## 已完成的实现（2026-12-14）

| 文件 | 内容 |
|---|---|
| `skills/nonllis-check/SKILL.md` | 「决定派不派 reviewer」（档位 + 5 条阈值表 + 一条都不命中走自检）；「派发 reviewer」改为带证据交接（已跑校验结果 / 变更边界 / 改动清单 / 先核实再找新问题） |
| `skills/nonllis-before-dev/SKILL.md` | worker 契约加入「自带校验」；主模型自己实现同一条适用 |
| `workflow.md` `### Sub-agent dispatch` | 条件派发、校验不外派、交接已付成本的证据 |
| `workflow.md` `### Task tiers` 与 `[workflow-state:in_progress]` 块 | reviewer 列与注入块改成条件派发——原「then reviewer」「独立 reviewer: 派」与阈值表直接冲突（reviewer 复核时补） |
| `docs/design.md` §6 | 逐字同步（`docs.test.ts` 断言通过） |
| `prompts/nonllis-finish.md` | journal 必记派发次数（含 0），作为校准阈值的唯一数据源 |

**本次是规则自身的第一次应用**：改动跨 3 个顶层目录 → 命中「跨层」→ 派出 `reviewer`，而不是以「只是文档」为由豁免。

## Decisions

- 2026-12-14：不是"减少 reviewer"，而是"让 reviewer 一次就够"——R4 的上下文传递比 R2 的阈值更能省时间。若只做 R2 不做 R4，质量风险大于收益。
- 2026-12-14：阈值（300 行 / 45 分钟）是初值，以 R6 的实测数据校准；写进 spec 时标注"初值，待校准"。
- 待定：与 `12-14-decision-model-advice` 场景 2（review 必要性）的关系——该任务用 classifier 做同类判断。本任务先用确定性规则，若该任务落地后被证明更准，再替换 R2 的判据（而非并存两套）。
