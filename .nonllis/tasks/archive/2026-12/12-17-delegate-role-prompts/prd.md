# 重构五个派发角色提示词并对齐 Pi 与 Codex

## Goal

让五个角色按职责独立判断、交付可核验证据，两端的默认提示词随 nonllis 更新，保留本机偏好和明确的自定义正文。

## Requirements

- 共享守则统一权限、范围、证据和四种交付状态。状态描述本次分工完成度，独立于评审结论。消除只读和有副作用验证之间的冲突（agents/reviewer.md:15）。
- Worker 明确最小修改、自检与失败处理，Researcher 核实真实生效路径，Planner 给出可派发依赖与写入边界，Reviewer 分级报告可复现影响，Oracle 检验假设并解释取舍。简单问题简答。
- 两端沿用 agents/ 作为默认正文源（codex/delegate/source.mjs:30）。Pi 新建模型偏好避免固定正文（cli/pi.ts:82、extensions/delegate/submodel.ts:220），保留自定义角色、项目优先级和工具限制。
- 同步本机两端的已核实默认角色，保留模型和等级。不得覆盖未知自定义文件，不改模型路由、调度机制和任务流程。

## Acceptance Criteria

- [x] 五个角色和通用守则在两端生成结果一致，检查各角色专属方法、四态、只读和交付规则。
- [x] Pi 两种写入入口新建偏好后使用当前包正文及守则。旧自定义正文和工具收紧不丢，reset 和项目覆盖仍生效。
- [x] 本机 Pi 实际加载结果、Codex 托管校验及偏好与预期一致，Planner 保留 Sol high。
- [x] 通过类型检查、单元测试、构建与两端隔离回归，独立只读评审。

## Plan

1. 共享守则和五个角色重写，核对宿主注入与模板测试（≤45 分钟，npm test -- delegate-roles delegate-install）。
2. Pi 双入口复用内置正文、保留覆盖，补文档与回归（≤45 分钟，npm test -- cli-pi delegate-runner，npm run typecheck）。
3. 全量构建、宿主验证和本机同步（≤45 分钟，npm test、npm run build、npm run test:pi、npm run test:delegate 和安装检查）。

## Decisions

沿用用户确认的五角色优化方案。仅对本机逐份比对已知旧模板后做一次性迁移，不按文件名猜测其他用户的定制意图。

## 验收记录

- 类型检查、构建、699 项单测、安装、Pi、Codex 派发和插件回归通过。隔离副本中互换 Oracle 和 Planner 正文，恰好两条职责断言失败。
- 独立只读评审通过。按评审建议追加了五角色职责断言，随后复跑类型与全量单测。
- 本机 Codex 托管文件检查通过，Pi 的五个有效提示词与包内一致。Pi 注册来源为本仓，使用 `node dist/cli.mjs doctor pi` 验证。全局安装与源码所在路径不同，全局 doctor 会把源码注册报告为冲突。未改 Pi 注册路径。
- 宿主集成测试使用本地模拟服务，未比较不同在线模型的回答质量。

## 发布

用户追加授权提交并发布 npm 新版本。将 npm、锁文件、Codex 插件和 MCP 的版本对齐到 0.2.1。打包与校验阶段限 45 分钟，使用 npm run build、npm test、宿主回归、npm publish --dry-run 验证白名单 tgz。仅发布校验过的 tgz，核对 npm latest 和完整性。保留无关的本地修改，不推送 Git。
