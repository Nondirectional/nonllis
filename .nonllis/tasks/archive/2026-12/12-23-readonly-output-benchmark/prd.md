# 优化只读提示与基准分项诊断，复测 DeepSeek

Tier: large

## Goal

减少只读任务的多余上下文，让模型按用户指定格式交付。保留原有严格验收，区分内容、格式和可验证的流程问题。

## Requirements

- 精简内置工作流在无活动任务时重复注入的内容，派发开关两种模式均明确遵循用户指定的输出格式，不额外附加过程汇报。保持项目自定义指令、写入前建任务、审批、角色和独立评审规则。见 extensions/nonllis/context.ts:291-296,349-359、workflow.md:59、workflow-solo.md:6。
- 保留三道题、题面、标准答案与原严格判分。只读题额外区分 JSON 外层格式、入口、主调用链、签名函数、原因位置和候选句。额外说明可以导致格式失败，单个可识别的答案仍独立评估内容。多个候选不得择优。见 bench/cases.mjs:145-155,258-282。
- 报告分列严格通过率、业务正确率、格式遵循率和可观测流程合规率，明确分母、缺失和不适用项。只读题检查任务状态和文件，写入题使用适用的验收、评审与收尾证据。仅保存枚举原因和布尔值，不保存回答原文。兼容旧记录，未知项不反推。见 bench/phases.mjs:139-169、bench/report.mjs:405-524。
- 复用上轮 Ollama 模型 ollama/deepseek-v4.1-flash:1214，主子角色一致，low、种子 42、480 秒和 80 请求上限。原组合为 Codex 执行修复、Pi 执行定位、Pi 完整功能，四组各一次。按网关参考价估算，实付未知。独立目录保存并对比上轮，保留原结果。无全局配置或默认模型改动，不发布或推送。

## Acceptance Criteria

- [x] 两种内置无任务状态均缩短，指定格式约束生效，写入、交接、审批和派发规则保留。
- [x] 正确裸 JSON、允许的代码块、带前后说明、错误调用链、无效 JSON、多答案、只读越界及旧记录均有验证。分项诊断不改变原严格结果。
- [x] 分组报告可重建，分母与错误字段可核查。构建、类型、测试、离线矩阵与独立评审通过。
- [x] 真实复测 12 次，逐题对照严格结果、Token、耗时、费用及派发。新增指标仅报告有证据的数据，披露缺失和不可比条件。

## Plan

每片不超过 45 分钟，完成后核验。

1. 优化内置提示并核验注入。执行 npm test -- test/unit/context.test.ts test/unit/docs.test.ts。
2. 新增不含原文的诊断和流程证据。执行 node --test bench/test/cases.test.mjs bench/test/phases.test.mjs。
3. 汇总分项并验证新旧记录。执行 node --test bench/test/report.test.mjs。
4. 双端构建与回归。执行 npm run build:codex、node cli/build.mjs、npm run typecheck、npm test、node --test bench/test/*.test.mjs 和 node bench/run.mjs --offline --matrix。
5. 按上轮配置通过 bench/run.mjs 的运行接口执行一轮，每题独立核对。用 node bench/report.mjs 重建、核对基线，独立只读评审后提交并归档。

## Decisions

范围仅限上述工作流提示与基准诊断。真实效果以复测为准，不以通过率必须提高作为验收条件。

## 验收记录

- 构建、类型检查、项目测试 778/778、基准测试 70/70、Codex 和 Pi 回归及离线矩阵 16/16 通过。首轮评审指出的说明文字、特殊空白和中间快照三项边界均修复并通过独立复审。
- 真实对照见 bench/readonly-results.md。冻结清单 12 项一致，逐项核对总量、阶段和角色费用，报告重建一致。两版严格通过均为 10/12。新版定位题两次失败均为 chain。
- 复测后只修正诊断边界。未保存原始回复或重跑挑选样本。网关费用为估算，实付未知。
