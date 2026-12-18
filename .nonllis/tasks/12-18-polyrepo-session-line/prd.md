# 支持按客户线创建任务与会话内动态切线（P0 + P1）

Tier: large

## Goal

用户在多仓项目根目录说“设置 NONLLIS_LINE=sf”后，Agent 可以在原会话继续已有需求、创建 sf 任务并完成后续流程，收尾后还能切到 hy，无需重启、重发需求或手改任务文件。

## Requirements

- **P0 按线创建**。Pi 和 Codex 的 `nonllis_task` 仅在 `action=create` 接受可选 `line`。显式指定时校验项目配置、实际线目录、任务冲突和重名，再写入 `.nonllis/tasks/lines/<line>/<name>/`、`task.json.line` 与本会话任务指针，返回实际路径和归属。沿用原有 slug、档位、PRD 和审批流程。见 `extensions/nonllis/tools.ts:60`、`extensions/nonllis/tasks.ts:649,802,843,852`。
- **P1 会话选择**。两端新增 `nonllis_line`。用 `list` 查看合法可用线，`current` 查看有效线及来源，`use` 携带 `line` 设置会话默认，`clear` 清除选择并显示恢复结果。同项目同会话跨轮、恢复后沿用，其他窗口、分叉及其他项目隔离。见 `extensions/nonllis/workspace.ts:201,215,288`、`extensions/nonllis/pointers.ts:66,174`。
- **默认与归属**。无活动任务时，显式创建参数仅决定该任务归属，会话默认优先于原有环境变量和目录推断。活动线任务期间，操作和上下文跟随该任务。任务结束后恢复会话默认或原推断。根目录未选线仍可跨线查询、启动已有线任务、创建平台级平铺任务。
- **冲突处理**。不可通过切线、清除、建任务或启动其他任务绕过已有活动任务的线归属。切换会造成冲突时拒绝，指出当前任务、所属线与解决办法。非法、缺失或失效的线不得静默回退建错任务，列出可用线及恢复方式。保留原有环境校验、同名歧义拒绝和只读保护。
- **上下文同步**。成功后同一轮下一次工具调用立即生效，工具结果提供当前有效线、来源与代码位置。后续注入同步客户线、成员仓路径、Git 状态、规范层和活动任务工作树。保持工作树、派发和日志按实际任务归属解析。见 `extensions/nonllis/context.ts:314,451,478`、`extensions/nonllis/runtime.ts:71,130,161`、`extensions/nonllis/worktree.ts:1149`。
- **使用指引**。更新工具说明、上下文提示、相关技能和文档。用户说“设置 NONLLIS_LINE=sf”时调用 use，单次指定任务用 create 的 line。线明确时直接继续，客户线有歧义时集中询问一次。保留 PRD 审批。
- **范围外**。不修改进程环境、宿主 cwd、全局配置或其他项目，不新增客户线检出，不迁移旧任务，不处理示例中的 DMS 业务或生产数据。

## Acceptance Criteria

- [x] 在隔离的多仓根目录，初始无选线。显式 `create(line="sf", tier="normal")` 只创建一份 sf 任务，路径、JSON、指针和 current 一致。无平铺副本，既有 sf 任务不变。按流程验证 start、worktree up/status、收尾和 journal 归属。
- [x] 同一轮 `use sf → current → create` 不传创建线也落到 sf。新一轮和恢复仍可用。另一个会话独立选择 hy，分叉不继承会话选择。list、current 只读。重复选择同线结果稳定。
- [x] 默认 hy 时单次指定 sf，任务期间上下文指向 sf，结束后恢复 hy。clear 恢复原环境变量、目录推断或未选线。未选线启动已有 sf 任务同样能跟随，结束后恢复未选线。
- [x] sf 任务活动时尝试跨线切换、建任务、启动任务或清除后转到 hy 均失败且无副作用。非法名、越界路径、不存在的目录、选择后目录被移除、跨根同名冲突都有可验证的报错和恢复路径。失败不改变原任务、指针或默认值。
- [x] Pi 和 Codex 实际宿主验证同轮切换、跨轮状态、成员仓 Git 与规范路由。Codex 保持线程、轮次、目录、环境摘要校验和只读 Hook。不得因切线复用旧轮次或覆盖新轮次。见 `codex/session.ts:92,112,122`、`codex/mcp.ts:34`、`extensions/nonllis/index.ts:233`。
- [x] 单仓和未配置客户线的项目旧调用不变，显式选线有清晰提示。原未定线跨线查询、平铺建任务和重名保护通过回归。更新指引后不再要求为正常选线重启宿主。

## Plan

每片最多 45 分钟，按以下顺序执行。测试只用隔离夹具，真实宿主使用临时项目。

1. 35 分钟，统一可用线枚举、校验及默认解析。验证 `npm test -- workspace repos-config`。
2. 40 分钟，实现 P0 参数、创建路径、查重和指针。验证 `npm test -- tasks codex-contract`。
3. 40 分钟，实现 P1 会话存储、四个动作及跨线冲突保护。验证 `npm test -- line tasks workspace`。
4. 40 分钟，接入共享上下文、成员仓、工作树与规范路由。验证 `npm test -- context delegate-context spec-routing worktree-poly journal`。
5. 40 分钟，接入 Pi 注册、缓存刷新和同轮调用。验证 `npm test -- index && npm run test:pi`。
6. 45 分钟，接入 Codex 校验、MCP 与 Hook，覆盖恢复和分叉。验证 `npm test -- codex && npm run build:codex`。
7. 40 分钟，更新提示、技能、规范与说明，补真实宿主场景。验证 `npm test -- docs workflow && npm run test:codex -- install && npm run test:codex`。
8. 40 分钟，集成验收，执行 `npm run typecheck && npm test && git diff --check`，完成独立评审，按反馈复验、复审后收尾。

## Decisions

- P0 和 P1 合并交付。显式 line 只归属任务，use 才持久化偏好，避免单次处理影响下一项工作。
- 客户线是 nonllis 的会话选择，实际 shell 目录不变。Agent 按工具返回的代码根执行操作，工作树已就绪时使用工作树路径。
