# 将 Pi 和 Codex 子代理派发与模型管理整合进 nonllis

Tier: large

## Goal

在新设备上只分发 nonllis 即可使用五个角色、模型管理和任务协作。Pi 使用独立进程，Codex 使用原生子线程。在没有初始化 nonllis 的目录也能单独派发和管理模型。

## Requirements

- 以 nonllis 为五份角色正文、共享守则与派发规则的维护源。保留 researcher、planner、oracle、worker、reviewer 的职责。Codex 角色名保留 acp_ 前缀。见两个来源仓库的 agents.ts:76-156 和 source.mjs:5-28，版本见设计。
- 保留 Pi 派发、等待、取消、续跑、完成通知与去重、并发队列、超时、Fleet 和模型管理。保留 Codex 的原生委派、独立上下文、简短汇报、$acp-delegate 和 $submodel。Codex 安装与运行不依赖 Pi。见 workflow.md:47-53、codex/skills.mjs:12-20,40-42。
- 按任务档位和既有评审阈值决定派发。主线程提供当前任务、PRD、设计、规范入口、代码根、写入范围与验收证据。只读调研由主线程按需写入 research/。评审只报告问题，由实现者修复和复验，再交回独立评审。见 skills/nonllis-before-dev/SKILL.md:50-56、skills/nonllis-check/SKILL.md:10-41。
- 支持可选的项目角色配置 .nonllis/agents.json 和宿主差异。保留既有 Pi 角色定制、Codex 本机偏好与继承语义。修改模型时明确作用域，保留未指定字段，避免把本机模型设置或凭据打进分发包。
- 提供安装、更新、诊断与卸载流程，覆盖 Pi、Codex 和两端同装。检测旧扩展、重复注册和手改文件，明确提示迁移或回退步骤。已有 .nonllis/ 项目不需要重新初始化。见 codex/build.mjs:11-45、.nonllis/spec/codex-cli.md:14-38。
- 保留 PRD 审批、分级、独立评审、提交、工作树、客户线与归档契约。仅主会话管理任务生命周期。无任务时不凭目录镜像接管其他窗口的任务。

## Acceptance Criteria

- [x] 修改一份角色源后两端均能看到变化。两端按各自格式应用模型偏好，覆盖批量调级、单字段重置、无配置继承与无效配置拒写。
- [x] 隔离环境中 Pi 覆盖异步成功、失败、取消续跑、通知去重、超时、队列、一次性同步和 Fleet 展示。工具与命令各注册一次，子代理不继续派发。
- [x] 隔离 HOME 用真实 Codex CLI 和本地模拟服务验证五个角色、两个快捷 Skill、原有工作流技能和模型设置。两个子线程独立，指定角色使用指定模型，另一角色继承。缺少独立上下文时保留待评审状态。
- [x] 空目录可派发且不自动创建 .nonllis/。已初始化项目覆盖 trivial 自检、normal 按阈值、large 独立评审。验证单仓、工作树和客户线下的路径、证据传递与只读角色职责。
- [x] 在两套临时用户目录中验证安装、重复安装、旧版迁移、手改冲突、更新、卸载与回退。卸载保留偏好、项目数据和非托管文件。拷贝分发物后不依赖三个源码目录。
- [x] 类型检查、单元测试、Pi 回归、Codex 构建和真实 CLI 集成测试通过。完成独立只读评审并复核修复结果。

## Plan

每片最多 45 分钟，新增测试及命令随对应实现交付。

| 顺序 | 交付内容 | 验证 |
| --- | --- | --- |
| 1 | 五角色源、守则分层与两端渲染 | npm test -- delegate-roles |
| 2 | 项目配置、宿主覆盖、偏好迁移与重置 | npm test -- delegate-models |
| 3 | 接入 Codex 原生角色、快捷 Skill 和兼容安装 | npm test -- codex-skills delegate-install |
| 4 | 验证 Codex 派发、模型选择与线程隔离 | npm run build:codex && npm run test:codex |
| 5 | 接入 Pi 角色加载、派发与子进程生命周期 | npm test -- delegate-runner index |
| 6 | 接入 Pi 通知、Fleet、看门狗与 submodel | npm run test:pi |
| 7 | 统一任务上下文、工作流派发和评审修复分工 | npm test -- workflow context delegate-context docs |
| 8 | 多设备分发、安装诊断、冲突保护与回退说明 | npm test -- delegate-install && npm run test:codex -- install |
| 9 | 全量回归、独立评审和规范沉淀 | npm run typecheck && npm test && npm run test:pi && npm run build:codex && npm run test:codex |

## Decisions

- 保留两种执行机制，优先复用已有实现。沿用 nonllis 当前目录结构，不整体搬迁任务引擎。
- 本期仅修改 nonllis。两个来源仓库保留作兼容基准和回退来源。不会删除或归档旧仓库、推送远程、自动卸载用户已有扩展或替用户信任 Hook。
- 提议一次工作提交和一次归档日志提交。工作提交包含实现、测试、文档与任务规划。
