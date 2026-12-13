# 压缩 nonllis 开发周期（父任务：路线图与度量）

## Goal

把本仓库实测的「27 行源码修复耗 3 小时 36 分」级别的周期压到 1~1.5 小时，且**不降低**测试与 spec 沉淀的质量水位；通过 6 个可独立验收的子任务落地，逐个推进。

## 实测证据（2026-12-10 ~ 12-11，7 个已归档任务）

| 任务 | 时间跨度 | 实际代码量 |
|---|---|---|
| `12-10-nonllis-status-spec` | 2 分钟 | 小 |
| `12-10-worktree-p0p1` | 3h29m | 双根解析 + 指针 |
| `12-10-worktree-p2` | 56 分钟 | worktree.json + 4 个 action |
| `12-11-polyrepo-support` | ≥2h | 3 步、4 提交 |
| `12-11-polyrepo-p2-init` | 2h | — |
| `12-11-polyrepo-unbound-line-tasks` | 1h34m | — |
| `12-11-fix-exec-cwd-override` | **3h36m** | **源码 27 行**（`git.ts` 8 + `index.ts` 19） |

提交时间戳显示：产物集中在最后 20 秒落盘（`fix-exec` 的 4 个提交在 18:13:01–18:13:23），即**过程中零检查点**。
契约「一个任务两次提交」实测被绕过：`worktree-p2` 5 次、`fix-exec` 4 次（含一次独立的 `规划产物（prd）`）。

## 诊断（按贡献排序）

1. **固定仪式成本与改动规模脱钩**——无任务分级，27 行改动照样走完整链路。
2. **上下文重复加载**——主模型 / `worker` / `reviewer` 各自重读 `prd.md` + `spec/index.md` 指向的全部文件（本仓库 34KB）。
3. **全靠串行 + 人类在关键路径**——`prd 批准` 与 `commit 审批` 两个硬停止点，brainstorm「一次一问」使往返次数 = 决策数。
4. **产物堆到最后落盘**——长任务无中间检查点，门禁要求返工时 reviewer 结论全部作废。
5. **spec 单调膨胀成固定税**——`polyrepo.md` 已 25KB，每任务全量读，越用越慢。

## Requirements

- R1 **拆成 6 个子任务**，每个独立可验收、可单独归档；本任务只承载路线图与最终度量，不直接改产品代码。
- R2 **依赖顺序**：T1（分级）是 T3/T4/T5 的前提；T2（问答规范）与 T6（spec 分层）独立，可随时插入。
- R3 **每项都要同时改「规范文本」与「可执行约束」**——只改文档不生效；每个子任务的 AC 必须落到 `workflow.md` 的 `[workflow-state:*]` 块 / `skills/*/SKILL.md` / 扩展层校验（`extensions/nonllis/`）三者至少其一。
- R4 **不降质量水位**：每个子任务必须 `npm test` + `npm run typecheck` 全绿；现有 12657 行测试不得因流程瘦身而删减覆盖。
- R5 **向后兼容**：新增档位 / 字段缺失时降级为当前行为（等价 `normal`）；无 `.nonllis/workflow.md` 的项目读包默认时，行为变化必须在子任务 prd 里显式声明，不得静默改变既有用户流程。
- R6 **不破坏注入不变量**：任何进入注入文本的内容仍须满足 `docs/design.md:274`——只由盘上状态决定、同一状态字节一致、不含时间戳/随机值。
- R7 **度量闭环**：每个子任务归档后在 journal 记录「本任务派发次数 / 门禁往返次数 / 实测耗时」，父任务收尾时汇总成前后对比。

## 子任务路线图

| # | 任务目录 | 内容 | 依赖 |
|---|---|---|---|
| T1 | `12-14-tier-task-flow` | 任务三级分流 trivial / normal / large | — |
| T2 | `12-14-decision-qa-format` | 决策批量问答 + 全 ASCII 编号规范（`Q1` / `A`） | — |
| T3 | `12-14-batch-gates` | 门禁批量化：一次批准覆盖整个提交计划 | T1 |
| T4 | `12-14-slim-exec-loop` | 执行环瘦身：切片 + worker 自检 + 条件派发 reviewer | T1 |
| T5 | `12-14-wip-checkpoints` | 中间落盘：WIP 检查点 + 收尾 squash | T1 |
| T6 | `12-14-spec-layering` | spec 分层加载：路由表 + 体积上限 | — |

**推进顺序**：T1 → T2 → T3 → T4 → T5 → T6。

## Acceptance Criteria

- [ ] 6 个子任务全部实现并归档（`.nonllis/tasks/archive/`）
- [ ] 每个子任务的 `npm test` + `npm run typecheck` 在归档时全绿
- [ ] 父任务收尾时产出一张「改造前后对比表」：同一类任务（如 27 行级 bug 修复）的步骤数 / 门禁往返次数 / 子代理派发次数 / 实测耗时
- [ ] 至少用 1 条真实任务验证 trivial 档全程零 commit gate 往返
- [ ] 至少用 1 条真实任务验证 large 档的 WIP → squash 路径，最终提交形态与契约一致
- [ ] journal 中记录改造前后 spec 读取字节数（T6 效果度量）

## Plan

逐个推进：每个子任务走自己的 planning（补全 prd）→ 批准 → start → 实现 → check → 门禁 → archive → journal。父任务不提前 start，等第一个子任务开工时再决定是否同时 start（待 T3 门禁批量化落地后可合并）。

## Decisions

- 2026-12-14：合并重复项——原 A3 与 B3 都是决策处理，合并为 T2；原 A4 与 B5 都是中间落盘，合并为 T5。故原 A/B 两条路线的 10 项合并为 6 个子任务。
- 2026-12-14：`12-14-decision-model-advice`（决策模型建议）是**另一条独立线**，有自己的未定决策 D1–D4，不并入本父任务；其「场景 2：review 必要性」与本任务 T4 的阈值表有交集，T4 实现时需回看该 prd 避免冲突。
- 2026-12-14：不改动 `12-14-decision-model-advice` 的 task.json（保持 planning 状态与既有指针语义）。
