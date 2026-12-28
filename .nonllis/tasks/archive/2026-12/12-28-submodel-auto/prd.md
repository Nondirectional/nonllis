# submodel 与 delegate 支持按任务自动选择子代理模型和思考强度

Tier: large

## Goal

用户按角色开启自动选择后，主 Agent 能在每次派发前根据任务和宿主能力选择合适的模型与思考强度，保留用户指定的固定项。

## Requirements

- Codex 和 Pi 的 submodel 命令、菜单与宿主内入口支持 model、thinking 独立设为 auto、固定值或通过 reset 恢复继承。支持 set all auto auto、set worker <模型> auto、set reviewer auto high。预览、确认、读回显示各字段来源和生效策略。沿用原有作用域，批量操作必须明确指定 all。见 cli/menu.ts:48–121、codex/delegate/installer.mjs:188–276、.nonllis/spec/delegation.md:49–74。
- 在角色偏好中支持可选 auto.strategy（economy、balanced、quality，默认 balanced）和 auto.maxThinking（可选上限）。策略只影响自动选择，不改变现有配置默认值。项目和宿主覆盖逐字段解析，校验未知字段与非法组合。见 delegate/models.mjs:14–58。
- 主 Agent 根据职责、难度、风险、上下文量和成本，从宿主当前可用且相互兼容的组合中按次选择。固定字段和明确单次指定优先，继承字段沿用宿主行为。不得把示例模型名写成固定路由。见 extensions/delegate/index.ts:337–340、480–481，codex/delegate/skills/acp-delegate/SKILL.md:34。
- 在派发结果或主会话报告中区分请求值、选择值与宿主确认值，简述原因和回退情况。能力、权限或候选不足时遵循设计中的回退规则。单次选择不写回偏好，不变更角色权限。
- 保留 on、review、off 和强制独立评审门槛。首版不增加 OMP 自动派发、不切换主模型、不做运行中换模、自动重试或金额计费。同步帮助、技能、安装资源、规范与测试。

## Acceptance Criteria

- [ ] 隔离目录验证两端五个角色的固定、自动、继承九种字段组合及批量设置、单项重置、项目覆盖、取消、预览和非法输入。未开启自动的旧配置行为不变。
- [ ] 同一角色面对简单检索和高风险分析可作出不同选择。用受控候选验证三种策略指引、思考上限、固定等级筛选、显式覆盖和不支持的组合。更换候选 ID 不影响规则。
- [ ] 验证无清单、空交集、角色锁定、禁止覆盖和宿主未报告实际值的分支。有明确原因，绝不向执行端传入占位符、伪造已生效或静默越过上限。派发前后偏好文件内容一致。
- [ ] 在隔离 Pi 实例和新 Codex 会话验证可用路径与受限路径，分别记录宿主证据。仅模拟成功不得宣称真实覆盖成功。若目标能力受阻导致范围变化，先更新 PRD 再审批。
- [ ] OMP 读取同一项目配置无回归。off 禁派、review 仅独立只读评审、子代理禁再派发均保持。类型检查、全量单测、构建和宿主回归通过，提交前完成独立评审。

## Plan

| 分片 | 预计 | 产出与验证 |
| --- | --- | --- |
| 宿主能力核实 | 25 分钟 | 核对原生工具 schema、角色锁定与授权，隔离安装验证生成物。npm run test:delegate，真实派发仅在模式允许时进行 |
| 配置解析 | 35 分钟 | 字段优先级、上限与 OMP 隔离。npm test -- test/unit/delegate-models.test.ts test/unit/omp-models.test.mjs |
| CLI 与菜单 | 40 分钟 | 单项、批量和预览。npm test -- test/unit/cli-menu.test.ts test/unit/cli-args.test.ts |
| Codex 适配 | 40 分钟 | 角色生成、策略可见性与受限回退。npm run build:codex && npm run test:codex |
| Pi 偏好入口 | 30 分钟 | 命令和角色文件往返。npm test -- test/unit/delegate-roles.test.ts |
| Pi 派发 | 40 分钟 | 候选、校验和结果反馈。npm test -- test/unit/delegate-runner.test.ts，隔离实例核对工具输入输出 |
| 文档与交付 | 35 分钟 | 更新技能、规范、示例并验证打包。npm run build && npm run test:install |
| 回归与评审 | 40 分钟 | npm run typecheck && npm test && npm run test:pi && npm run test:omp，核实新会话证据，交独立 reviewer 评审 |
