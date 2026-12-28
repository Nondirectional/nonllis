# 修正 Pi 自动模型 selection 的误导文案与报错

Tier: normal

## Goal

让主 Agent 在 Pi 自动模型（`model=auto` / `thinking=auto`）派发时，一次就能看懂 `selection` 要填什么，不再把「自动项」误读成 `auto` 字面量或因漏填字段反复试错。

## Requirements

- 保持 `acp_delegate.selection` 契约与校验语义不变：仍必须由主会话从 `subagent_models list` 的候选里填入具体 `model` 与 `thinkingLevel` 及简短 `reason`；`auto` 只作为角色偏好字段的保留值，不接受在调用参数中传字面量。
- 修正描述与提示：`extensions/delegate/index.ts` 的 `selection` 参数描述、`extensions/delegate/submodel.ts` 的候选输出提示，明确写出「填具体 model 与 thinkingLevel，不要传 auto」。同步 `README.md` 与 `.nonllis/spec/delegation.md` 中同一口径的措辞。
- 修正报错：`extensions/delegate/auto.ts` 中拒绝 `selection.model === "auto"` 的文案指明是 selection 不接受 `auto` 字面量、应从候选填具体值，不再表述为「向 Pi 传递 auto」；移除 schema 已禁止、不可达的两个 `thinkingLevel === "auto"` 判断；当角色同时开启模型和思考自动选择而 `selection` 漏填其中一项时，给出指向缺失字段的明确报错，替代「模型或等级不在可用组合中」的误报。
- 不新增策略实现、不改候选筛选/上限/回退逻辑、不新增或改写任何参数签名，单次选择仍不写回偏好。

## Acceptance Criteria

- [ ] 单测覆盖：传 `selection.model: "auto"` 得到指向 selection 具体值的报错；`model` 与 `thinking` 均为 auto 时漏填 `thinkingLevel` 得到指向缺失字段的报错；原有合法组合、上限、显式单次指定与继承校验行为不变。
- [ ] `npm run typecheck && npm test` 通过；`npm run test:pi` 覆盖 Pi 工具 schema 与实际返回值。
- [ ] 在隔离 Pi 实例用新工具 schema 与实际派发返回值核对：提示不含「自动项」歧义，三次误填路径不再出现，成功路径报告仍含请求、策略、选择与「未确认」。
- [ ] 逐行核对 diff，确认未改契约、校验规则与偏好文件。

## Plan

| 分片 | 预计 | 产出与验证 |
| --- | --- | --- |
| 文案与报错定位 | 20 分钟 | 改 `auto.ts`、`index.ts`、`submodel.ts`、文档与规范口径 |
| 单测与宿主核对 | 25 分钟 | 补 `delegate-auto.test.mjs` 断言，跑 typecheck、全量单测与 Pi 回归 |
| 逐行自检与收尾 | 15 分钟 | 核对 diff、独立评审门槛与提交范围 |
