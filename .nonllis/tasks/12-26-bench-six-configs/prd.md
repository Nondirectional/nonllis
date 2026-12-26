# P0.5 增加 Core 和 review 并支持六种对照

Tier: large

## Goal

保留旧四组，新协议增加 Core 和 review 对照，明确六组适用范围与跨版本配对。

## Requirements

- 接续 P0.4。关联父任务 `12-26-evaluation-first-roadmap`，按 2026-12-26 用户授权的迭代路线推进。
- 以 0.4.0 的 bench/plan.mjs:79、bench/hosts.mjs:10、bench/provider.mjs:93、bench/review-modes.mjs:111 为定位起点。范围限本项bench/、相应测试和规范、脱敏报告。
- 保持 00、01、10、11 语义。引入仅 Core、工作流加 review 两组，按模式明确匹配注入、工具和角色。
- 对每道题固定宿主、模式和组集合，种子控制次序。夹具独立且各组业务目标相同。保留旧协议结果。
- 保留用户改动和既有项目门槛。真实评测仅用本地 Magpie 的 `group/light-models`，不改全局设置，不发布或推送。

## Acceptance Criteria

- [ ] 逐组核实实际工具、指令和派发。不能隔离的组合单列。Pi/Codex 先验证，omp 接入同等隔离与计量后单列。
- [ ] 检查工作流关闭仍能读项目、review 不做普通派发、错误派发可识别且未知不计通过。
- [ ] 校验通过，独立复核有证据，记录可复制的验证命令和局限。

## Plan

每片最多 45 分钟。长测按批次保存和复核进度，先核对当前入口再执行。

| 切片 | 内容 | 验证 |
|---|---|---|
| 1 | 核对前序结果、建立本项基线和反例 | `node --test bench/test/plan.test.mjs bench/test/provider.test.mjs` |
| 2 | 保持 00、01、10、11 语义。引入仅 Core、工作流加 review 两组，按模式明确匹配注入、工具和角色。 | `node --test bench/test/plan.test.mjs bench/test/provider.test.mjs` |
| 3 | 对照正反例及必要的宿主验证 | `node bench/review-modes.mjs` |
| 4 | 复验、独立评审与本地交付 | `npm run typecheck && npm test && git diff --check` |
