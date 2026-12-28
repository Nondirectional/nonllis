# 0.4 → 0.8 实施顺序

用户于 2026-12-26 明确授权主会话负责整个计划的决定、实施和验收，无需逐项向用户请求批准。各项沿用项目本地提交与独立复审规则，保留原有未提交改动。任一版本只在本地构建，不发布、推送或修改用户安装。

| 里程碑 | 包含内容 |
|---|---|
| 0.5.0 | P0 评测体系、P1 提示词及规则来源 |
| 0.6.0 | P2 精准上下文、P3 实施与评审质量 |
| 0.7.0 | P4 项目知识与历史经验 |
| 0.8.0 | P5 只读预检、可解释诊断和最终统计 |

编号确定顺序。各项完成后按名称查归档及日志。若前序已验收，按名启动下一项，2026-12-27 P3.2 期间起只使用 `immvira-ai/qwen4-35b-a3b`。保留此前 `group/light-models` 结果，P5.2 另验同模型的初始基线。版本包在隔离环境验证，旧项目接续不要求重新初始化。

| 顺序 | 阶段 | 任务目录名 | 交付 |
|---|---|---|---|
| 1 | P0.1 | `12-26-bench-model-preview` | 统一使用 light-models 并预览评测清单 |
| 2 | P0.2 | `12-26-bench-batch-budget` | 分批执行、用量核对与中断续跑 |
| 3 | P0.3 | `12-26-bench-routed-pilot` | 验证 Magpie 路由和三题试跑 |
| 4 | P0.4 | `12-26-bench-behavior-evidence` | 验证行为事件、首次交付与评审结论 |
| 5 | P0.5 | `12-26-bench-six-configs` | 增加 Core 和 review 并支持六种对照 |
| 6 | P0.6 | `12-26-bench-scenario-library` | 完成八类 43 道评测题及外部判题 |
| 7 | P0.7 | `12-26-bench-paired-report` | 提供分层统计、交付质量与配对差异报告 |
| 8 | P0.8 | `12-26-bench-product-baseline` | 建立 0.4.0 全题库真实评测基线 |
| 9 | P1.1 | `12-26-host-review-prompts` | 统一三宿主的检查与收尾指引 |
| 10 | P1.2 | `12-26-prompt-sources-preview` | 统一共享提示规则并预览最终指引 |
| 11 | P1.3 | `12-26-task-type-guidance` | 按任务类型验证和加载七类工作指引 |
| 12 | V0.5 | `12-26-local-release-050` | 构建和验收 nonllis 0.5.0 本地发行包 |
| 13 | P2.1 | `12-26-planned-spec-routing` | 首次修改前推荐相关规范及命中原因 |
| 14 | P2.2 | `12-26-focused-context` | 按阶段缩减重复上下文并验证恢复 |
| 15 | P3.1 | `12-26-risk-counterexamples` | 实现前后按风险验证反例与回归 |
| 16 | P3.2 | `12-26-review-evidence-refresh` | 增强评审交接、证据绑定与复验 |
| 17 | V0.6 | `12-26-local-release-060` | 构建和验收 nonllis 0.6.0 本地发行包 |
| 18 | P4.1 | `12-26-project-knowledge-draft` | 从项目入口和脚本生成可核对的知识草稿 |
| 19 | P4.2 | `12-26-spec-history-doctor` | 按路径检索历史经验并诊断规范健康度 |
| 20 | V0.7 | `12-26-local-release-070` | 构建和验收 nonllis 0.7.0 本地发行包 |
| 21 | P5.1 | `12-26-explain-context-check` | 提供只读规则解释、上下文与操作预检 |
| 22 | P5.2 | `12-26-stats-final-comparison` | 实现可追溯统计并全量复测最终版本 |
| 23 | V0.8 | `12-26-local-release-080` | 构建和验收 nonllis 0.8.0 本地发行包 |
