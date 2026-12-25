# 接入 omp 独立评审与安全收尾

Tier: large

## Goal
用真实独立只读 reviewer 完成 omp 的必需评审，并在工作提交和收尾提交中精确保留用户及其他代理的变化。

## Requirements
- 父任务：[omp 原生支持](../12-25-omp-support/prd.md)。依赖[宿主探针](../12-25-omp-host-probe/prd.md)与[工作流适配](../12-25-omp-workflow/prd.md)。负责首发的 reviewer、受管派发约束、omp 专属 finish 提示及回归；不实现其他四角色或用户管理 CLI。
- 从 `agents/reviewer.md` 与共享守则生成唯一的 `nonllis_reviewer`。复用 omp 原生 `task`，只传显式任务上下文；按宿主可验证的来源、实际子会话 ID 和最终结果判定评审，不按角色名、过程消息或完成标志放行。
- 默认 `review` 仅引导必需评审；不接管 omp 其他原生代理。在受管 reviewer 上限制只读内建工具，禁嵌套、MCP 和可写路径；在生命周期工具调用处再次按主会话身份拒绝。文件角色被遮蔽、无法核实隔离或派发不可用时，保持待评审。
- 对齐 `workflow.md:21–27`、`prompts/nonllis-finish.md:17` 与现有 close 证据契约。工作提交带 `Task: <name>`；close 一次、失败按原证据恢复；工作提交与归档/journal/index 提交分开。
- omp 的工作和收尾提交使用 `eval commit` 的选择性草稿。工具生成但未归属的准确改动须先核证才选入；只收本任务范围。禁止普通暂存/提交快捷路径。

## Acceptance Criteria
- [ ] 真 omp 的 reviewer 独立收到任务路径、实际代码根、变更/验证证据；看不到主会话工作流写工具或可扩大权限的工具。覆盖项目同名角色、子会话直接调用、禁用和取消。
- [ ] 未通过、结果截断、证据变化和无法核实来源均不能进入提交/close。仅用户明确 `off` 才出现自检路径，保留错误配置警告。
- [ ] 临时仓满足有效评审后，可得到独立的工作 OID 与收尾 OID；含用户暂存项、同文件其他修改及工具生成归档文件的用例，最终无关内容保持原状；close 中断后重试不重复日志。

## Plan
1. **≤45 分钟**：生成 reviewer，接派发判定与上下文隔离。验收：`npm test -- omp-review`；`node test/omp/review-close.mjs review`。
2. **≤45 分钟**：接 omp finish、选择性提交与 close 证据链。验收：`npm test -- omp-close close`；`node test/omp/review-close.mjs close`。
