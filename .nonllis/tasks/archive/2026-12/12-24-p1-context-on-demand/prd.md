# P1 精简每轮上下文，按需加载工作流规则和工具

Tier: large

[父任务](../12-24-lightweight-roadmap/prd.md) · 原方案第 4 项 · 与 P0 的评审策略对齐

## Goal

减少每轮重复发送的指令和低频工具定义，同时让新会话、切换宿主和上下文压缩后的会话都能安全接续。

## Requirements

- 在 `extensions/nonllis/context.ts:291` 和 `extensions/nonllis/runtime.ts:132` 将内置状态摘要与阶段说明分离。无任务时只保留项目、状态、规范入口和必要边界。有任务时补充档位、任务路径、实际代码根、客户线、下一步和限制。
- 准备进入规划、开发、评审、收尾或派发时再加载对应细节。异常、禁止写入、审批状态和工作树重定向始终可见。保留项目工作流覆盖与本地追加规则。
- 核实 `codex/mcp.ts:26` 及 `extensions/nonllis/index.ts:258` 的工具发现能力。宿主能可靠刷新时才延后暴露低频工具，其他宿主保留静态工具表并精简说明。保留初始化和恢复入口。
- 对齐 `codex/hooks.ts:46` 和 `extensions/nonllis/index.ts:278` 的只读状态渲染。保留 Codex 的线程和轮次绑定、Pi 的首次启动提示及两端的跨线刷新。上下文读取不得清理过期指针。
- 沿用 P0 的 on、review、off 和异常配置行为。保留审批、小改边界、必需评审和用户暂缓要求。本项不改任务格式、评审阈值、技能数量、安装状态或本机偏好。

## Acceptance Criteria

- [x] Pi、Codex 分别验证无任务、规划、开发、待评审、工作树、多仓客户线和异常状态。相同状态输出一致，关键限制不会因压缩或切换会话丢失。
- [x] 自定义工作流、工作流缺块、指针过期和用户暂缓场景均有回归。读取上下文不写入任务状态。
- [x] 固定路径长度、宿主、模式和输入，分别对照首请求、后续请求及工具定义字节。两端普通无任务与开发态的重复正文均减少，并列出无法动态加载的工具和原因。按[离线基线](research/baseline.md)分别报告当轮规则、累计指令和工具大小，计入获取细节增加的请求，避免将正文转移到其他字段后误报收益。

## Plan

每片预计不超过 45 分钟。

1. 固定上下文与字节基线。保留 `node bench/probe.mjs` 的原有首请求对照，补充 review 下两端连续三轮的离线复测，运行 `npm test -- context workflow`。
2. 拆分共享摘要与按阶段加载的内容，运行 `npm test -- context tier session-line worktree`。
3. 验证两端工具发现与压缩恢复，运行 `npm test -- codex-hooks codex-mcp codex-handoff index`。
4. 构建后复测 `npm run test:pi`、`npm run test:codex`、`node bench/probe.mjs`、`node bench/review-modes.mjs` 及连续三轮对照，核对分项结果并运行全量校验和独立评审。
