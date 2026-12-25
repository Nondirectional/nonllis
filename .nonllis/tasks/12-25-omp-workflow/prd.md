# 接入 omp Core 与任务工作流

Tier: large

## Goal
让 omp 主会话从当前检出读取和执行共享的 nonllis 生命周期，并让指针、状态及开关在切换和恢复后保持正确。

## Requirements
- 父任务：[omp 原生支持](../12-25-omp-support/prd.md)。依赖[宿主探针](../12-25-omp-host-probe/prd.md)提供的身份、工具、注入和 profile 契约。负责 `omp/` 生命周期适配及必要的共享边界；不做安装器、原生 reviewer 和模型配置。
- 基于 `extensions/nonllis/tools.ts:195` 和 `runtime.ts:132` 接通 `nonllis_init/task/line/worktree/journal`、Core 只读工具及逐轮状态。新项目无活动状态，显式 init 后无需重启即可使用其余工具；按探针结果实现同轮续调。
- 当前 OMP 主会话 ID 生成带 `omp-` 前缀且无碰撞退化的键，使用共享指针规则，禁止模型注入身份或项目根。用调用时 `cwd`、客户线与最新设置解析真实工作区，ExecFn 尊重 per-call `cwd`；绑定变化或不可信时拒写。
- 从 `delegate/skills.mjs:5` 入口表生成 omp 工作流入口和兼容别名，复用正文与项目覆盖，保留参数及包内引用。不能因为相似宿主接口而复制 Pi 绑定或注入协议。
- `Workflow: off` 只开放既有 Core 查询，保留项目规则和 pending close 警告。运行中的旧会话在设置变化后不保留旧写权限。首发尚无已核实 reviewer 时不可表示评审通过。

## Acceptance Criteria
- [ ] 真 omp 从空目录显式初始化并接着建任务；常用工作流入口展开实际内容，不夹带 `acp_delegate` 或 Codex 命令。
- [ ] 主会话恢复识别自己的任务；新会话/分叉不继承已有任务；同客户线同名冲突、`/move`、坏 manifest 或非法路径时拒绝错误写入。状态渲染不修改指针。
- [ ] CLI 编排测试覆盖单仓、成员仓 `cwd`、任务树、客户线；首轮与压缩后状态不复用旧任务。子会话工具、命令和提示均不含主会话生命周期写能力。
- [ ] 关闭 Workflow 后状态仍可读，init/start/切线/close/journal 的旧入口均无写入；Pi、Codex 已有行为不变。

## Plan
1. **≤45 分钟**：接会话/工作区/ExecFn 和只读门禁。验收：`npm test -- omp-session workspace`。
2. **≤45 分钟**：接工具、init、实时状态和会话事件。验收：`npm test -- omp-tools index codex-contract`；`node test/omp/workflow.mjs lifecycle`。
3. **≤45 分钟**：接工作流入口、别名、项目覆盖和模式变化。验收：`npm test -- omp-skills docs`；`node test/omp/workflow.mjs entries`。
