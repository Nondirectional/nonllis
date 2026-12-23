# 轻量化重构 nonllis 和 acp-delegate，降低上下文、评审与收尾成本

Tier: large

## Goal

在现有权限、审批与质量要求下，减少 Pi 和 Codex 在同一项工作中发送给模型的内容和往返次数，降低每个成功任务的消耗。

## Requirements

- 先测量后改动。分开计量请求数、输入（含缓存）、输出、首请求各部分字节、耗时与按价表估算的费用。保持四组隔离，区分开启派发和实际启动子代理。见 bench/provider.mjs:156-210、bench/meter.mjs:71-130、bench/plan.mjs:12-39。
- 精简内置规则、工具描述和状态，保持两端共用的任务、路径、客户线、审批和评审语义，保留自定义工作流。见 extensions/nonllis/context.ts:327-360、extensions/nonllis/runtime.ts:132-164、codex/hooks.ts:21-52、extensions/nonllis/index.ts:247-285。
- 缩短读规范、验收、评审与收尾的交接。针对日常单仓任务合并独立的只读查询，项目特例按需加载。主会话保留验收和写入控制。见 skills/nonllis-check/SKILL.md:10-54、delegate/context.ts:63-93、prompts/nonllis-finish.md:10-72。
- 保留必须评审与可选派发的区别，主子角色沿用原配置。独立交接只传必要边界和证据。评审触发、启动、结论分别处理。缺失不能视为通过。见 delegate/guidance.ts:1-16、agents/reviewer.md:10-30、bench/phases.mjs:66-78。
- 以 [设计](design.md) 和 [测量记录](research/cost.md) 为依据。先用相同计量协议冻结旧版，再对比候选。正式复测拟沿用上一轮 Ollama DeepSeek 的模型、价格、题目、宿主与预算，不调用其他模型兜底。

## Acceptance Criteria

- [x] 能按题、组、阶段和角色对账。两端首请求体积分项可复算。旧数据缺失项保持未知。原始对话、工具参数和凭据不落盘。
- [x] 覆盖仅查阅、建任务、批准与接续、暂停收尾、升档、恢复与压缩、切线和工作树。保留项目覆盖、异常警告与原生角色隔离。改变描述不改变工具参数或校验。
- [x] 覆盖必须评审、修复后复审、明确关闭派发、配置异常及收尾部分失败。核实工作提交、归档、日志和独立收尾提交。测试、两端真实宿主离线回归、独立只读评审均通过。
- [ ] 每题每组严格通过数不降，不新增违规或以未知代替合规。失败、超时保留成本。报告每成功任务用量和费用。双开三题合计 Token、估算费用的配对降幅中位数分别以 40%、25% 为目标。功能题收尾与首请求另按设计核查。达不到则标明缺口，不把局部收益当作整体达标。

## 验收记录

实现、两端离线回归和独立只读复审通过。实测记录保存在仓库根的 `bench/lightweight-results.md`。旧版与同一修正版各完成 36 次，首版候选 12 次单列，中断 1 次另计已知消耗。严格通过 28/36 → 32/36，12 个格子均未下降。两版各 6 次必需评审只确认启动，结论均列未知。

第四项保留未勾选。离线首请求增量 Pi 降低 29.1%，Codex 降低 15.3%。双开每次成功估价降低 17.8%，三题合计 Token 配对变化中位数增加 11.8%，估价降低 7.1%，功能题收尾请求中位数 10 次且收尾 Token 增加 8.4%。整体成本与收尾目标未达成。冻结后对提示、配置校验及报告解释的修正完成离线验证，不纳入三轮真实构建。

## Plan

每片最多 45 分钟，先完成计量和旧版基线。真实测量仅在本 PRD 获批后执行。每次只跑一个版本、一道题、一个轮次的四组，使用同一冻结清单按记录续跑，保持配对顺序。

| 片 | 工作 | 验证 |
|---|---|---|
| 1 | 两种协议的长度计量、隐私和请求去重 | `node --test bench/test/provider.test.mjs bench/test/meter.test.mjs` |
| 2 | 分项报告、流程证据、协议版本、缺失数据和旧记录 | `node --test bench/test/{phases,report,plan}.test.mjs` |
| 3 | 在隔离目录用新计量器构建旧框架，核验模型、宿主、清单与原生代理对照 | `npm run build:codex && node cli/build.mjs && node bench/run.mjs --offline --matrix` |
| 4 | 精简工具说明、技能与内置工作流，保持项目覆盖 | `npm test -- context workflow docs codex-skills codex-mcp` |
| 5 | 共用状态渲染与接续结果，核对两端线程和多仓恢复 | `npm test -- runtime tasks workspace codex-hooks codex-session index` |
| 6 | 按变更交接评审，验证通过、失败、重审及派发关闭 | `npm test -- delegate codex-handoff && npm run test:delegate` |
| 7 | 收尾核验、简短正常路径和异常处理，保留写入边界 | `npm test -- tasks journal git docs codex-skills` |
| 8 | 重建候选，复测首请求，执行双端与离线矩阵回归 | `npm run build:codex && node cli/build.mjs && npm run test:pi && npm run test:codex && node bench/run.mjs --offline --matrix` |
| 9 | 两版分片配对测量，按相反先后顺序交替跑各轮。核对每轮三题四组及运行指纹 | `node bench/report.mjs <候选目录> --baseline <基线目录>` |
| 10 | 汇总逐题、主子成本及质量差异，独立评审、复验、规范同步和本地收尾 | `npm run typecheck && npm test && node --test bench/test/*.test.mjs` |

复测用两版各 3 轮 × 3 题 × 4 组，共 72 次计划尝试。沿用 `bench/run.mjs` 的运行接口显式指定 `ollama/deepseek-v4.1-flash:1214`、low、seed 42，每次最多 480 秒、80 个请求，计入子角色。命令行默认是另一模型，不能直接以默认 live 命令替代。价格沿用基线版本，只作估价。无可用路由或配置不符时报告不可比，不悄悄换模。

## Decisions

用户已批准实施。12 月 23 日确认追加 12 次真实尝试。首个候选的 12 次保留并单列，双开关组合的三轮正式对照使用同一修正版，旧版 36 次与修正版 36 次不变。总计 84 次。

沿用 `trivial / normal / large`。不增任务档位，不调低评审门槛，不自动降档，不改判题器或题面，不将归档与写日志合成不可恢复的操作。保留显式委派开关和自定义工作流。用户安装、设备全局配置、发布与推送均在范围外。
