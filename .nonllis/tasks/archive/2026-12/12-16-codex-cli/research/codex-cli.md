# Codex CLI 接入证据

## 本机探测

2026-12-16，macOS，Codex CLI 0.172.0，Node 24.11.1。`codex features list` 显示 hooks 已启用。使用独立临时 HOME、CODEX_HOME 和空工作目录，运行真实 `codex exec`、`exec resume`、`exec fork` 以及第二个新会话。模型服务是回环地址上的 Responses 模拟服务，首次回复要求调用只读 `inspect`，第二次回复结束。stdio MCP 测试服务仅记录当前目录、指定测试变量和协议标识，两个测试 Hook 各返回一个带会话标识的 `additionalContext` 标记。未连接真实模型或修改用户配置。下表用 A、B 代替真实 ID。

| 场景 | Hook 与 MCP 的标识 | 发给模拟服务的上下文 |
|---|---|---|
| 首次启动 | `SessionStart.source=startup`，两个 Hook 的 `session_id`、`thread.started.thread_id`、`tools/call.params._meta.threadId` 与 `sessionId` 均为 A | 看到两个独立的 developer 消息，各含一个标记 |
| 恢复 A | `source=resume`，上述值仍为 A，`turn_id` 已变 | 两类标记各出现两次，旧文本仍在历史里 |
| 从恢复后的 A 分叉 | `source=fork`，Hook 和 MCP 同步换为 B | 两类标记各出现三次，历史中仍有 A 的消息 |
| 独立新会话 | 新 ID，各通道相同 | 每类标记一次 |

- `UserPromptSubmit.turn_id` 对应 MCP `params._meta["x-codex-turn-metadata"].turn_id`。初始化协商、列工具时没有可用于绑定会话的 ID。Hook 和 MCP 进程的 `CODEX_THREAD_ID` 均为空。不能从进程环境或连接初始状态推断所属线程。
- 默认 stdio 进程工作目录与 Hook 的 `cwd` 一致。从子目录恢复的测试仍使用原工作目录。这个结论只覆盖本次 CLI 配置，插件打包后还要重新验收。
- 测试环境指定 `NONLLIS_LINE=qa` 时，Hook 可见，MCP 默认不可见。在本次直接配置的 MCP 服务上显式加入 `env_vars=["NONLLIS_LINE"]` 后，两边均为 `qa`。插件路径和自定义变量尚未实测。
- 未信任的测试 Hook 未注入标记。受控自动化仅对临时环境内自行编写的测试 Hook 使用一次性信任选项，常规安装应由用户在 `/hooks` 审阅。已验证启动、恢复、分叉和实际 MCP 调用，没有验证交互式 TUI、压缩、真实插件安装、子代理或 nonllis 端到端行为。

## 仓库核对

- 工作目录 `main` 与本地远端跟踪引用均停在 `1deee3b`。`gh api repos/Nondirectional/nonllis/commits/main --jq .sha` 和 pi 安装副本的 HEAD 都是 `1a8966345b9a5e225bf011bfbd71560b21ce291c`。在安装副本验证 `git merge-base --is-ancestor 1deee3b 1a89663` 成功，`git rev-list --count 1deee3b..1a89663` 返回 29。两任务目录均不在这批提交的改动中。安装副本有本地锁文件改动，不能拿它的工作树直接覆盖项目。
- 下列行号均指向 `1a89663`。`extensions/nonllis/index.ts:16-18,52,100-157,457-503` 将 pi 注册、项目定位、按改动路由 spec、worktree 环境与注入编排放在一起。可抽离无 pi 依赖的部分。`extensions/nonllis/tasks.ts:107-168,204-235` 读写档位、提交计划并保留未知字段，旧副本缺失这些能力。
- `extensions/nonllis/pointers.ts:152-168` 会从本会话文件回退至共享镜像。`extensions/nonllis/tasks.ts:278,850-1053` 包含读取、接管和 PRD 内容校验。`extensions/nonllis/journal.ts:516,551` 和 `extensions/nonllis/worktree.ts:175-192` 也会使用默认任务，须一起检查。`extensions/nonllis/worktree.ts:684-686,843` 在 up 与 merge 后更新指针。
- 另一个本地规划任务 `12-12-borrowed-pointer` 专门处理共享镜像归属。其 PRD 不是已上线的行为。本任务只承诺覆盖含 Codex 的场景，保留独立任务文件和原有 pi 对 pi 行为。已升级的两个宿主才受新规则保护。

## 参考

- [Codex Hooks](https://developers.openai.com/codex/hooks/) 给出事件、信任、额外上下文和压缩后的 `SessionStart` 契约。
- [Codex MCP](https://developers.openai.com/codex/mcp/) 说明 stdio 配置与环境变量。这里记录的 `_meta` 字段只作为实测版本行为，需要回归测试。
- [Codex 插件构建](https://developers.openai.com/codex/plugins/build/) 与本机 `codex plugin marketplace add --help`、`codex plugin add --help` 确认本地插件分发入口。

## 实施复验

- `codex exec` 通过本地 marketplace 安装版本化缓存。兼容清单保留会话 cwd，`env_vars` 可传客户线，但 stdio 参数中的 `${PLUGIN_ROOT}` 会作为普通字符串原样传入。采用兼容清单及安装缓存中的版本路径启动。另测的 portable 清单会把 MCP 工作目录设成插件目录，无法据此核对项目。
- 模型请求的技能索引显示 `nonllis:nonllis-status`。实测只有 `$nonllis:nonllis-status` 会注入技能正文，短名只会作为用户文本出现。回归检查 `<name>` 标签。
- 默认和自定义 CODEX_HOME 均测试了独立安装。`npm run test:codex` 使用回环模拟模型，在测试副本允许调用 nonllis 工具，发行配置不设置自动审批。已触发真实自动压缩，检查压缩后摘要里的状态从 planning 更新至 in_progress。恢复、分叉、坏配置、同轮初始化、提交与归档日志均有断言。额外构建 `npm run build:codex -- CUSTOMER_LINE` 验证自定义客户线。
- 在隔离 HOME 用 pi 的 RPC 模式从本仓库加载扩展，`get_commands` 可见 `nonllis-journal`。自动测试覆盖 pi 的事件注册与工作流输出、跨宿主双向接管和特殊路径。未改动已有的全局 pi 安装或用户 Codex 配置。
- 独立评审发现的冲突场景采用临时仓先复现，覆盖两进程线变量不一致、旧指针与拟建 manifest 冲突、失效指针只读注入、显式指定跨线同名任务、无 `line` 的旧任务接管及另一线归档时的工作树保护。`force` 也不能跳过任务归属核验。

## 最终验收

- `npm run typecheck` 与 `npm test` 通过，24 个测试文件共 599 项。补充覆盖失效指针不能借同名归档写日志或拆树、pi 换线恢复拒绝误认、已存在的旧指针补线及 `steps.down` 写入扩展字段的保留。原有 pi 只读查看唯一跨线目标的测试保持不变。独立评审复验通过。
- Node 24.11.1 下执行默认构建和 `test:codex` 的 `install`、`probe`、完整流程。在干净临时目录用离线 `npm ci`、自定义 `CUSTOMER_LINE` 构建和真实 CLI 完整流程复验。另用校验过包完整性的临时 Node 20.19.5 构建并跑通真实 CLI 完整流程。
- 额外在 CLI 测试仓卸载插件后加载 pi 扩展，驱动 `session_start` 与 `before_agent_start`，确认四个工具注册成功、日志统计为 1 条且未接管其他线程的任务。没有用外部模型或交互式 TUI 做验收。
