# 扩展 omp 五角色派发与模型偏好

Tier: large

## Goal
让 omp 用户显式启用完整五角色派发，并用 omp 原生方式管理模型和思考等级，不改变首发评审门槛。

## Requirements
- 父任务：[omp 原生支持](../12-25-omp-support/prd.md)。依赖[评审与收尾](../12-25-omp-review-close/prd.md)、[插件首发](../12-25-omp-release/prd.md)。此任务为第二批，不阻断首发。
- 从 `agents/` 生成 `nonllis_researcher/planner/oracle/worker/reviewer`，复用首发 reviewer，不复制角色正文。通过 `delegate/guidance.ts`、`delegate/context.ts` 发放实际任务/代码根/客户线及已获批准范围；用原生 `task` / 等待机制，不维护第二套队列。
- 三种模式：默认和既有设置继续 `review`；用户明确 `on` 才获得五角色指引；`off` 只关闭 nonllis 管理的派发，不全局禁 omp 原生工具。配置未知、跨任务/跨客户线或运行中设置变化时，不继续受管派发。
- 复用 omp 原生模型选择和思考等级。通过受支持的声明读取 `.nonllis/agents.json` 的共享值和 `omp` 字段覆盖，保留未授权用户设置；不实现 `nonllis submodel omp` 的第二个写入口。宿主选不到或不接受显式项目值时报告来源和错误，不悄悄替换模型。
- reviewer 保持只读和独立；worker 只接用户已批准且边界明确的实现。三种研究角色只读，无子代理能执行生命周期写操作。保留首发选择性提交和既有 Pi/Codex 模型偏好语义。

## Acceptance Criteria
- [x] 真实 omp 能分别启动五角色；模型请求显示相应角色正文、仅当次交接上下文、实际代码根、预期工具集和解析后模型。子会话不出现主会话指引，不能管理任务或再派发。
- [x] `review` 只引导受管 reviewer；`off` 不派受管角色；`on` 才引导四个新增角色。升级不改现有偏好；切模式和换线后旧上下文不得继续派发。
- [x] 项目 `omp` 覆盖、共享值、原生角色默认的选择按设计可复现；非法/不可用模型、等级或同名角色给出诊断，无隐式降级。Pi/Codex 原有角色和模型命令不变。

## Plan
1. **≤45 分钟**：生成五角色并复用原生派发。验收：`npm test -- omp-roles delegate-roles`；`node test/omp/delegate.mjs roles`。
2. **≤45 分钟**：接 `on/review/off`、实际任务上下文和执行时门禁。验收：`npm test -- omp-delegate delegate-context delegate-toggle`；`node test/omp/delegate.mjs modes`。
3. **≤45 分钟**：接偏好字段及宿主配置和模型选择，验证升级回归。验收：`npm test -- omp-models delegate-models`；`node test/omp/delegate.mjs models`。
