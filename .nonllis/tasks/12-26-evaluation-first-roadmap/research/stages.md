# 各阶段决定与证据

按[执行顺序](sequence.md)核实 23 项。阶段链接指向子任务的验收记录或 PRD。每项的测试命令、结果和独立评审来源见 [journal-2.md](../../../../../workspace/non/journal-2.md) 对应 Session。工作和收尾均列短号，完整工作号见日志，运行 [verify.py](verify.py) 可核对 Git。表中前后数字只比较该行所述试验，分母为每侧样本数。P1–P3.1 真实试验走早期路由，P3.2 起按各份记录区分路由。

| 阶段 | Session | 工作提交 | 收尾 | 决定与证据 |
|---|---:|---|---|---|
| [P0.1](../../12-26-bench-model-preview/prd.md) | 55 | `9ea0975` | `3ab5651` | 保留统一主子路由、档位与无推理预览。历史协议 6 试跑计划 12 次，协议 3–5 分开读取。后续切换 Qwen 后不再执行旧路由。 |
| [P0.2](../../12-26-bench-batch-budget/prd.md) | 56 | `3a56317` | `c037a4c` | 保留批次上限、单写、待写终态与恢复。并发抢写、外来断点和断流有反例。无序号累计包不能可靠识别迟到更正。 |
| [P0.3](../../12-26-bench-routed-pilot/research/results.md) | 57 | `b568b37` | `2b445ba` | 保留为通路证据。原三题 10/12 严格通过，定位调用链错两项，响应仅回显。 |
| [P0.4](../../12-26-bench-behavior-evidence/prd.md) | 58 | `438001c` | `cca5da4` | 保留首次交付、审批、暂缓、复审分离。乱序、回放与取消有反例，单凭回执不能证明正文属实。 |
| [P0.5](../../12-26-bench-six-configs/prd.md) | 59 | `1d9ade2` | `fb4de7a` | 保留协议 7 的六种配置和暴露面检查。Pi 可拒绝越界派发，Codex 原生入口仍可用，分别计请求与执行。 |
| [P0.6](../../12-26-bench-scenario-library/research/results.md) | 60 | `250b691` | `66fb269` | 保留八类 43 题及外部判题。三批 14、21、8 题，逐题正反例，最后 8 题仅供全量验收。开发试跑不作收益依据。 |
| [P0.7](../../12-26-bench-paired-report/research/results.md) | 61 | `7dae705` | `0473ab2` | 保留按清单分层、完整区组配对。历史 6 份明细共 28 个终态，固定 1,165 对为模拟。缺组、跨协议不做差。 |
| [P0.8](../../12-26-bench-product-baseline/research/validation.md) | 62 | `76d39d7` | `9e8648e` | 保留 0.4.0 原始全量参照。1,165 项齐全，3 次无效另列。用当时的报告器复算。 |
| [P1.1](../../12-26-host-review-prompts/research/validation.md) | 63 | `2aecdb2` | `1fb25f7` | 修订启动回执的评审阈值提示，保留 omp 严格限制。补测严格均 54/54，必审派发和回执 13→18/18，候选仅 3 项明确通过，增加 13 请求。 |
| [P1.2](../../12-26-prompt-sources-preview/research/validation.md) | 64 | `11e5aa9` | `4e5ce84` | 保留共享解析和只读 context。重复预览、项目覆盖、异常设置与压缩恢复已验，未单测模型收益。 |
| [P1.3](../../12-26-task-type-guidance/research/results.md) | 65 | `9af7fce+8a725ab` | `4f6df0c` | 撤回初版架构和评审文字，修订开发提示。7 类全部按需。初版目标组严格 200→197/216，同期对照也少 3 项，未证明常驻有益。两次提交含告警误判修复。 |
| [V0.5](../../12-26-local-release-050/research/validation.md) | 66 | `cc01792` | `32f2556` | 保留 0.5.0 本地包，MCP 版本改为构建时注入，核实离线升级和实际握手。 |
| [P2.1](../../12-26-planned-spec-routing/research/validation.md) | 67 | `7b4ced6` | `4e60057` | 保留计划路径与 Git 合并推荐及 spec match。受控正例命中 4→15/15，两个负例均未命中。修复跨线、链接和成员归属问题。未单测真实收益。 |
| [P2.2](../../12-26-focused-context/research/validation.md) | 68 | `71805e7` | `ee20962` | 保留按档位筛选，项目覆盖不裁剪。固定回放完整请求字节 Pi 降 0.23%、Codex 降 1.78%。90 对严格 88→89，业务均 90，流程未知 9→11。 |
| [P3.1](../../12-26-risk-counterexamples/research/validation.md) | 69 | `2dc2e6a` | `4be57ed` | 保留风险反例、接续目标核验和关停边界，撤去重复提醒。同名分支 4 个旧错和 3 个正常样例均验。接续目标子集 23→27/27，实施首次交付均 108/108。 |
| [P3.2](../../12-26-review-evidence-refresh/research/README.md) | 70 | `01320fd` | `2a23944` | 保留证据绑定、冲突与过期拒绝。撤去两条常驻说明，不采用等长提示。Qwen 第 2 与第 39 次送审版 90 对严格 67→71，业务 77→76，误报 1→2/18。 |
| [V0.6](../../12-26-local-release-060/research/validation.md) | 71 | `bc0d1c9` | `f684c6d` | 保留 0.6.0 本地包。0.4、0.5 升级及三端旧会话通过。 |
| [P4.1](../../12-26-project-knowledge-draft/prd.md) | 72 | `ee712fe` | `c9b67c7` | 保留只读 spec draft，空项目、现有项目、多仓和链接边界通过。限定常见入口和 npm 脚本，未验证生产项目采纳率。 |
| [P4.2](../../12-26-spec-history-doctor/prd.md) | 73 | `53fcbaf` | `cc1aa77` | 保留 spec doctor。session-line.ts 查得 5 项历史，含 Session 45 和回归测试。只检查最近 128 笔提交，未证明能减少重复缺陷。 |
| [V0.7](../../12-26-local-release-070/research/validation.md) | 74 | `ea5a800` | `19eaa24` | 保留 0.7.0 本地包。三版升级、旧会话与知识查询通过。 |
| [P5.1](../../12-26-explain-context-check/prd.md) | 75 | `72d0340` | `1a5a462` | 保留 explain 和 check 共用预检。修复缺成员、未合入、同名歧义和 omp 子目录。计划路径不能替代实际补丁和审查。 |
| [P5.2](../../12-26-stats-final-comparison/research/comparison.md) | 76 | `95c74a7` | `f0f0f28` | 保留 stats 的分来源统计，旧标注单列。修复重试成本与超时分母，63 份对账一致。独立保留 context、spec doctor 和跨版本报告入口。 |
| [V0.8](../../12-26-local-release-080/research/validation.md) | 77 | `9c03a41` | `ba2ae67` | 保留 0.8.0 本地评估包。128 个白名单文件，四版升级、CLI、MCP、Codex 和 omp 版本一致。 |
