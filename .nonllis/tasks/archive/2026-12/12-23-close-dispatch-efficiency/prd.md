# 减少自动收尾重试和派发、评审的重复开销

Tier: large

## Goal

让证据齐备的正式任务尽量首次调用 `close` 就完成收尾，减少可选派发和重复交接的开销，保留审批、验证、独立评审及恢复保证。

## Requirements

- 先诊断再优化。上轮 Pi 功能题的仅工作流组和双开组各发出 4 次 `close` 请求，均有最终成功证据。已存数据无法解释每次调用，见 [测量记录](research/baseline.md)。在 Pi 和 Codex 按次区分明确拒绝、运行故障、成功回执和未知，单列首次成功和重复请求。基准仅新增固定类别与计数，原始参数、消息、报错、路径和标识不得进入新增记录。沿用 `bench/provider.mjs:159` 和 `bench/phases.mjs:87` 的配对和提交校验。
- 根据可复现证据精简 `close` 填参、核对与纠错。两端都能看到最少必填项，尽量一次给出可一起修正的问题和下一步。只重试已查明并修正的问题或可恢复中断。兼容旧调用和分步恢复。保留 `extensions/nonllis/close-evidence.ts:70` 与 `extensions/nonllis/close-evidence.ts:246` 的真实提交、测试及复核证据要求，禁止自动补造通过结论。
- 在 `delegate/guidance.ts:10`、两端派发上下文和工作流中合并重复信息。可选派发要计算交接和复核成本。对同一份已验证变更，只交接一次范围、改动和验证结果，主会话只补证据缺口。保留实际路径、客户线、权限及未验证项。按 `skills/nonllis-check/SKILL.md:17` 的现有阈值独立评审，变更或证据失效后重新验证并以新上下文复审。

## Acceptance Criteria

- [x] 两端覆盖首调成功、拒绝后修正、重复请求、提前调用、流式分片、复用 ID、缺失回执与异常输入。计数可对账，无原文泄露，未知不算成功。旧数据可读，不跨协议算差值。
- [x] 临时仓库内，证据齐备的自检和独立评审样例均一次收尾。缺失、失败、过期或冲突证据仍阻断，重试只有一个归档、一条日志和一笔收尾提交。
- [x] 固定交接样例中相同上下文只传一次，双端重复部分的字节下降。父子隔离、单模型、自定义规则、必要评审与修复后复审均通过回归，不能凭启动记录或 DONE 放行。
- [x] 用同一测量协议复测两版。逐组报告交付质量、首次成功、失败原因、模型请求、主子用量与估价。目标为两组功能题均一次收尾、双开收尾请求与交接开销下降、质量不降。区分实测和推断，未达目标如实列出。
- [x] 全量校验、双宿主隔离回归和独立只读评审通过，更新相关规范与说明。

## Plan

每片不超过 45 分钟。真实测量按题、按组保存进度。

| 顺序 | 交付 | 验证命令 |
|---|---|---|
| 1 | 基准回执关联、失败分类与脱敏 | `node --test bench/test/{close,provider}.test.mjs` |
| 2 | 报告兼容、计量与冻结基线 | `node --test bench/test/*.test.mjs`、`node bench/run.mjs --offline --matrix` |
| 3 | 在原版记录可复现的拒绝原因和派发成本 | `node bench/probe.mjs ollama/deepseek-v4.1-flash:1214`、按设计调用 `runSuite` |
| 4 | 优化收尾参数和纠错，验证恢复边界 | `npm test -- close codex-mcp index` |
| 5 | 精简双端交接和评审提示，核对同步入口 | `npm test -- delegate workflow context tier docs codex-skills` |
| 6 | 验证构建、集成和全部回归 | `npm run typecheck`、`npm run build`、`npm test`、`npm run test:codex`、`npm run test:pi`、`npm run test:delegate`、`npm run test:install` |
| 7 | 新版同题复测与复算，独立评审和规范同步 | `node --test bench/test/*.test.mjs`、`node bench/run.mjs --offline --matrix`、`node bench/report.mjs <新版> --baseline <原版>`、`git diff --check` |

## Decisions

- [设计](design.md) 覆盖基准数据变更和宿主边界。真实对照限原版与新版各一轮、两题四组，共 16 次。沿用上轮模型及估价表，实付未知。不换模型或追加真实样本。
- 不改变派发默认值、模型偏好、档位和评审阈值，不升级本机插件、不推送。保留原有 package.json、package-lock.json 与 .openidea/。批准涵盖范围内必要本地提交，默认一笔工作提交，按需拆分或补修，收尾单独提交。

## 验收记录

两轮真实运行各 8 个样本均通过严格交付验收。Pi 两个工作流组都一次收尾。双开功能题收尾模型请求减少，双端固定交接字节减少。Codex 修复题的子代理开销和两端首请求字节未下降。各组数据、评审证据限制和冻结后的离线修订见 `bench/close-dispatch-results.md`。
