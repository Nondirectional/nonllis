# omp 宿主契约：实测记录

## 基线与复跑

Linux x64、Node 24.24.0、`omp/19.8.14`。用真实 `omp --mode rpc --no-ui --offline`，显式扩展和回环 OpenAI Completions 夹具。子进程只传测试环境；项目、HOME、profile、认证文件和 Git 对象均在临时目录。没有使用在线模型；配置隔离不是操作系统网络或进程沙箱。命名 profile 的 `plugin link` 也在该临时 HOME 执行。

```sh
node test/omp/probe.mjs runtime
node test/omp/probe.mjs session
node test/omp/probe.mjs safety
```

用 `NONLLIS_TEST_OMP_CLI=/absolute/path/to/omp` 验证另一个二进制。`fail` 是探针失败，返回非零；`unsupported` 是成功复现的能力缺口，仍阻断依赖该能力的发布门禁。这里只验证了一个版本；**不声明最低支持版本**。

## runtime：5 通过

| 路径 | 宿主证据 | 对接结论 |
|---|---|---|
| 工具 schema | `loadMode: "essential"` 的扩展工具出现在首请求 `tools`，保留 `required`、enum 与 `additionalProperties: false` | 关键入口明确设为 essential。默认 discoverable 的工具未进首请求，注册成功不能代替模型可见 |
| ExecFn | 主仓分支为 `main`，扩展调用 `pi.exec` 指定成员仓 cwd，模型收到分支 `member` | 调用点显式传真实 cwd，不依赖扩展加载目录 |
| 超时、取消 | 500 ms 的 exec timeout 终止原计划运行 4 s 的进程，启动标志写入后返回 `killed`；另一次 RPC `abort` 传到 `execute` 的 AbortSignal，exec 返回 `killed`，prompt 结果为 `aborted` | timeout 单位为毫秒；Signal 正常传到子进程 |
| 插件注册 | `omp --profile probe plugin link <path>` 后只在该 profile 的模型请求看到插件工具；默认 profile 看不到 | 原生本地链接是可用的安装路径。不等价于已验证 npm/tgz 更新、卸载或手改冲突处理 |
| 用户目录 | 默认 profile 能读 `PI_CODING_AGENT_DIR` 下独有模型；命名 profile 在同一环境下仍只读自己的独有模型 | 不用 Pi 用户目录或全局 cwd 猜测 OMP profile；发行任务仍需验证 `PI_CONFIG_DIR` 和实际安装路径规则 |

## session：6 通过

| 操作 | 实际观察 |
|---|---|
| 首轮、init 类工具续轮 | `before_agent_start` 返回完整 `systemPrompt`，请求出现当前状态；`tool_result` 内晚注册的 essential 工具及 `additionalContext` 在同一个用户回合的下一次请求生效，模型当轮调用成功 |
| Skill 和重复状态 | `/skill:probe-skill` 的实际正文到达 `before_agent_start` 和模型请求；相同状态多轮的系统标记一致，未改探针项目状态文件 |
| 手动压缩 | RPC `compact` 调回环模型生成摘要并触发 `session_compact`；下一次请求按磁盘事实显示新状态，不保留旧的系统标记 |
| 新建、切回、分叉 | `session_switch.reason` 依次为 `new`、`resume`、`fork`；new 与 fork 使用不同会话 ID，切回复用原 ID。分叉文件与原文件不同。注入不从旧会话复用 |
| 跨进程恢复 | 同一保存会话经 `--resume` 恢复原 `getSessionId()`；另外设置的 provider 会话 ID 与非会话文件字段不是指针身份 |
| `/move` | RPC 处理 `/move`，下一次扩展和模型请求使用新 cwd，会话 ID 保持不变，状态按新 cwd 计算 |

工作流适配建议：用 `ctx.sessionManager.getSessionId()` 加每次调用时的 `ctx.cwd`，按 `ctx.agent.kind` 拒绝子会话写入。不要在 `session_start` 缓存 cwd；不要用文件名或 provider ID 作指针。`before_agent_start` 适合注入用户回合快照；init 后的同轮续调还需显式刷新工具和提供状态上下文。历史中的工具附加上下文不是当前权威状态。本探针未涵盖实际 nonllis 指针、客户线或自动 mid-turn compaction。

## safety：5 通过、2 项不支持

- **通过：原生子会话。** `task`、eval 的 `agent()` 都触发 `before_subagent_spawn`。实测 `ctx.agent.kind` 区分 main/sub，子会话 ID 不等于主会话 ID，实际请求包含所传交接而无主会话状态标记，终态结果回到主会话。hook 显式拒绝或 RPC 中止等待中的派发时，模型没有收到子会话请求。
- **通过：可从模型工具表移除自定义工具。** 角色声明 `tools: [read]` 本身不会排除扩展工具；子会话的 `session_start` 调用 `setActiveTools` 后 `probe_action` 从实际请求移除。测试仍提交一次被排除工具的正常工具请求，未生成项目写入。适配器还需独立按 `ctx.agent.kind` 在工具执行处拒写。
- **发布阻断：不能以角色名证明来源。** 同名 `.omp/agents` 项目角色遮蔽用户角色，实际模型收到不同正文；两个情形的 `before_subagent_spawn.agent` 都是名字字符串。实测字段为 `agent/invocationKind/itemIndex/modelRole/parentToolCallId/patterns/spawnKey/type`，没有解析后文件路径。评审任务需另证可信的角色来源；只看名称、`task` 完成标志或扫描一次文件都不能放行。
- **发布阻断：尚未证实精确的只读工具集。** 设为只保留 `read` 后，真实 reviewer 请求仍有 `report_issue`。测试没有调用此工具，也没有证明它能被禁止。不能用角色 frontmatter 或 `setActiveTools` 单独宣称工具隔离；需对实际请求工具和调用权限做验证，不能满足则保持待评审。
- **通过：选择性工作提交和收尾。** 临时 Git 仓中，`commit.draft()` 对本例 eval 文本写入初次未自动勾选。显式挑选核实过的 `owned=` hunk 后，提交只含该行，同文件用户未暂存变化保留。扩展工具生成的归档移动、追加日志按精确路径选入另一个草稿，收尾 OID 与工作 OID 分离，用户原暂存 diff 一致。不能假设 `only()` 会自动纳入未归属文件，也不应整文件纳入混合 hunks。

## 交接

- **工作流子任务**可使用已验证的会话、状态、技能和 `ExecFn` 契约；仍需接共享业务验证真实 Core/Workflow、工作树和客户线。
- **评审/收尾子任务**可基于已验证的原生派发生命周期和选择性提交；必须解决两个 `unsupported`，或把该版本的必需独立评审保持待评审。夹具的归档写盘和 `commit.draft()` 不等于验证了真实 `nonllis_task close`：`extensions/nonllis/close.ts` 的 `finishCommit` 已对真实索引运行 `git add -A -- <paths>`、再用 `git commit --only` 完成收尾。不能在它成功后再做一次 omp 草稿提交。实现需提供兼容原恢复记录、路径清单和回执核验的宿主提交路径，否则真实 close 仍未接通。该结果不构成发布通过。
- **发行子任务**可基于隔离 profile 的原生 link 路径设计安装，发布物清单、回滚、跨宿主四向接续均不在本次实测范围。

## 2026-12-26 归档复验

原工作提交 `9ae6a2a` 与当前探针在同一版本上分别复跑，均为 runtime 5 项、session 6 项、safety 5 项通过，2 项原生能力仍为 unsupported。复核发现跨进程恢复的工作目录标签原先固定为 repo，缺少对该次真实目录的独立检查。现在只取恢复后本轮新增的 before_agent_start，核对主会话身份、原 ID、工作目录与模型请求中的唯一状态标记。临时副本在恢复后插入 `/move` 切到另一个没有状态文件的目录，目录断言按预期失败。

这两项原生缺口仍须由适配器处理。后续[评审与收尾](../../12-25-omp-review-close/prd.md)和[五角色派发](../../12-25-omp-delegation/research/omp-delegation.md)分别验证角色来源、实际子请求和工具执行权限。完整回归由父任务汇总，探针本身不作发布声明。
