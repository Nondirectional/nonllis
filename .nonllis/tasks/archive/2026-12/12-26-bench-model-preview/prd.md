# P0.1 统一使用 light-models 并预览评测清单

Tier: large

## Goal

让所有真实基准统一请求本地 Magpie 的 `group/light-models`，并能在发起推理前核对题目、宿主、轮次、请求上限和计费依据。

## Requirements

- 父任务为 `12-26-evaluation-first-roadmap`。本项执行 P0.1，底层模型由 Magpie 选择。后续题库、基线和提示词优化分别推进。
- 修改 `bench/run.mjs:146–211` 和 `bench/plan.mjs:19–106` 的计划生成与运行入口。统一 CLI、`runSuite` 和 `attempt` 真实请求的路由与档位。新增 `--dry-run`，共用真实计划计算，禁止创建运行目录、启动评测会话或请求推理。
- 对齐 `bench/hosts.mjs:10–117` 中 Pi、Codex 及其受测角色的隔离配置。依照本地目录选择 high。检查 `bench/provider.mjs:93–107,228–250,294–301` 中的出站请求与流式响应，分开处理请求路由和响应模型名。
- 在 `bench/meter.mjs:4–30`、`bench/report.mjs:645–724,870–915` 中保留脱敏证据和费用边界。更新测量协议，旧版报告仍能读取，禁止跨协议误配。接口和兼容方案见[设计](design.md)。
- 只改上述文件及相应 `bench/test/` 用例、`bench/README.md`、必要的 `.nonllis/spec/benchmark.md` 和本任务材料。保留已有未提交改动。实际试跑安排在 P0.3，本项用隔离的模拟服务验收。不改网关、全局模型偏好、产品工作流、题目与旧数据。

## Acceptance Criteria

- [ ] `node bench/run.mjs --live --pilot --dry-run` 显示正确路由、high、3 个题目分组、4 个对照组、1 轮、12 次尝试及合计最多 960 个模型请求。不同轮次、筛选条件与 `--limit` 可复算。预览绝不发起推理或写运行记录。
- [ ] Pi Chat 和 Codex Responses 在隔离测试中核对主子请求。错误路由、档位、意外子角色和串组均能检出。不得静默改用其他路由。
- [ ] 响应回显组名、返回具体模型名、未提供模型名、同一尝试中后端变化及流式事件重复均有测试。不能凭回显宣称识别了底层模型。未知费用不计零，不输出敏感字段。
- [ ] 原三题、协议 3–5 报告和离线矩阵仍可用。新旧结果不做错误配对，旧清单不被新路由覆盖。通过全量相关检查及独立只读评审。

## Plan

每片最多 45 分钟。含 `--dry-run` 的命令在实现后可用。

| 顺序 | 交付 | 复验 |
|---|---|---|
| 1 | 冻结旧计划、默认值及报告样例，增加新路由和预览测试 | `node --test bench/test/plan.test.mjs bench/test/report.test.mjs` |
| 2 | 统一运行前配置校验与预览，核对无写入、无推理 | `node --test bench/test/plan.test.mjs` 及 `node bench/run.mjs --live --pilot --dry-run` |
| 3 | 对齐两宿主的受测角色和实际出站请求 | `npm run build && node --test bench/test/codex.test.mjs bench/test/pi.test.mjs bench/test/provider.test.mjs` |
| 4 | 验证响应归属、用量、脱敏、协议和断点恢复 | `node --test bench/test/plan.test.mjs bench/test/provider.test.mjs bench/test/meter.test.mjs bench/test/report.test.mjs` |
| 5 | 更新手册与规范，回归离线矩阵和旧入口 | `node bench/run.mjs --offline --matrix && node bench/review-modes.mjs && node bench/context-probe.mjs && node bench/skill-probe.mjs` |
| 6 | 全量复验，独立评审，按需修复和再次评审 | `node --test bench/test/*.test.mjs && npm run typecheck && npm test && git diff --check` |
