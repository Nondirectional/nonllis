# 验证 omp 宿主契约与最低支持版本

Tier: large

## Goal
用真实 omp 和回环模型确认接入所依赖的宿主契约，给出可复现的最低验证版本和阻断项。

## Requirements
- 父任务：[omp 原生支持](../12-25-omp-support/prd.md)。无前序依赖。只新增 `test/omp/` 探针夹具并在本任务 `research/omp-contract.md` 记录证据；不实现生产适配，不写 `package.json`。
- 参照 `test/pi/test.mjs:16` 和 `test/codex/cli.mjs:14` 建隔离临时 HOME、工作目录、profile 与回环模型；用 `NONLLIS_TEST_OMP_CLI` 选择实际二进制。记录精确 `omp --version`、启动方式、观察结果；不接触用户认证或外部模型。
- 探测工具 schema、注册后活跃工具、init 类工具完成后的下一次模型请求、`cwd`/timeout/AbortSignal 透传，主 session ID 在恢复、`/new`、分叉、`/move` 下如何变化；区分真实身份、文件路径和 provider ID。
- 探测状态注入、模板技能输入、工具续轮、压缩和退出恢复；以回环捕获的请求为证据，不以事件触发或注册成功代替。
- 探测 `ctx.agent.kind`、受限工具集、`before_subagent_spawn` 对可用派发入口及定义来源的可见信息、工作树命令落盘/归档移动能否由选择性提交机制准确纳管。区分文档保证、实测版本与未证实项。

## Acceptance Criteria
- [ ] 探针可由后来者针对指定 omp 重跑，报告命令、精确版本、观测值与明确的 pass / fail / unsupported；不修改现有 omp 配置。
- [ ] 输出会话事件/ID/cwd 矩阵，及 init、压缩、角色隔离和提交归属的实际模型请求或隔离仓证据。
- [ ] 给后续任务明确交付：工具绑定/注入接口、profile 用户目录来源、独立 reviewer 判定途径、工作和收尾提交边界。关键路径未通过则阻断相关任务的发布验收，不称为支持。

## Plan
1. **≤45 分钟**：探测扩展注册、工具 schema、子进程契约和 profile。验收：`node test/omp/probe.mjs runtime`。
2. **≤45 分钟**：覆盖会话切换、续轮及压缩注入。验收：`node test/omp/probe.mjs session`。
3. **≤45 分钟**：探测 reviewer 来源/隔离和选择性提交。验收：`node test/omp/probe.mjs safety`。
