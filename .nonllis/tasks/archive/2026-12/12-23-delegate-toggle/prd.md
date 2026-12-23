# 为 acp-delegate 增加可逆的派发开关

Tier: large

## Goal

让用户能只用主模型完成 nonllis 工作流，需要时恢复派发，无需卸载或重新配置子模型。

## Requirements

- 提供 `nonllis delegate <on|off|status> [codex|pi|all]`，省略宿主同时操作两端，查询按宿主分别显示。设置仅作用于当前用户，可在项目外使用（cli/args.ts:6-15、cli/home.ts:7-17）。
- 未设置时默认开启。切换后在新会话生效，升级保留选择。保留模型偏好、角色、任务管理与审批，重新开启恢复原有分工（README.md:87-106）。
- 关闭后由主模型独立调研、规划、实现、验证和收尾。移除 nonllis 主动派发提示和派发专用上下文，覆盖 Codex 启动、逐轮状态、首次初始化和短名技能，以及 Pi 工具与提示（codex/hooks.ts:30-37、codex/mcp.ts:47-49、codex/delegate/skills/acp-delegate/SKILL.md:3-11、extensions/delegate/index.ts:366-452、extensions/nonllis/runtime.ts:141-154）。
- 关闭时所有档位均由主模型逐行复核变更并运行完整验证，记录自检结论，通过后可正常提交和收尾。开启时维持独立评审阈值，评审不可用不触发自动降级（workflow.md:49-54、skills/nonllis-check/SKILL.md:10-35）。
- 更新帮助、工作流、技能、规范和使用文档。说明生效时机和外部派发指令可能产生的影响。范围仅限 nonllis 管理的行为，不改用户自定义文件、宿主原生能力或现有运行中的子任务。

## Acceptance Criteria

- [x] 隔离用户目录中验证默认开启、单端切换互不影响、双端切换、只读查询、重复操作、重新开启与更新保留。非法参数和不安全路径不覆盖已有文件。
- [x] Codex 与 Pi 覆盖未初始化目录、首次初始化及无任务、规划、开发三种状态。关闭后无主动派发指令，显式调用受管派发入口也不会启动子任务。恢复与压缩后旧提示不会重新要求派发。
- [x] 关闭后 Pi 不注册派发、等待、取消和 Fleet 入口。两端保留模型管理、原偏好、任务状态、审批、代码根与规范信息。开启后原有派发和子线程隔离回归通过。
- [x] 验证各档位两种模式的评审与收尾指引。关闭时自检通过可提交，失败须修复复验，日志区分自检和独立评审。开启时必需评审缺失仍阻止提交。
- [x] 帮助、README 和发行包行为一致，类型检查、单测、构建、安装与两端隔离宿主回归通过。

## Plan

每片不超过 45 分钟，按依赖顺序实施。

| 切片 | 交付 | 验证 |
|---|---|---|
| 1 | 用户级开关读写、路径及异常处理 | `npm test -- delegate-toggle` |
| 2 | CLI 参数、状态展示和发行资源 | `npm run build && npm test -- cli-` |
| 3 | 共享状态渲染与单模型工作流 | `npm test -- workflow context tier` |
| 4 | Codex Hook、MCP、短名技能与生成规则 | `npm run build:codex && npm test -- codex` |
| 5 | Pi 工具注册、模型管理与提示隔离 | `npm test -- index delegate && npm run test:pi` |
| 6 | 评审、提交、收尾规则及文档规范同步 | `npm test -- docs workflow codex-skills` |
| 7 | 隔离安装、升级和 Codex 宿主回归 | `npm run build && npm run test:install && npm run test:codex && npm run test:delegate` |
| 8 | 全量校验与本任务独立评审 | `npm run typecheck && npm test`，核查变更清单与评审结论 |

## Decisions

- 按用户分宿主控制，可同时切换，不设项目覆盖。默认开启，兼容现有使用习惯。
- 关闭时采用完整自检，接受缺少独立视角的代价。保留任务分级、审批、验证与日志要求。
