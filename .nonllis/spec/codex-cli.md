---
applies-to:
  - codex
  - test/codex
  - test/unit/codex-contract.test.ts
  - test/unit/codex-handoff.test.ts
  - test/unit/codex-hooks.test.ts
  - test/unit/codex-mcp.test.ts
  - test/unit/codex-session.test.ts
  - test/unit/codex-skills.test.ts
  - extensions/nonllis/capabilities.ts
  - extensions/nonllis/runtime.ts
  - extensions/nonllis/tools.ts
read-when: 改 Codex 插件、Hook、stdio MCP、跨宿主工具或注入编排时
max-lines: 100
---
# Codex CLI 宿主契约

## 共享边界

`extensions/nonllis/runtime.ts` 提供 `findRoot`、`renderStartup` 和 `renderState`。`tools.ts` 同时提供 pi 和 MCP 的参数定义与 `executeTool`。这些模块不可从 pi 入口反向导入 SDK。工具入参不接受会话身份或项目根。Codex 侧对嵌套对象也关闭额外字段。

## Core 与 Workflow

- 向上找到 `.nonllis/` 就能读取规范、任务和代码位置。Core 无开关。项目外仍可独立派发，受宿主和项目授权约束。
- `nonllis workflow <on|off|status> [codex|pi|all]` 默认选择两端当前用户。缺省 on，off 使用宿主用户目录的 `nonllis-workflow.disabled`，内容精确为 `nonllis workflow off\n`。先预检两端，写入中途出错回滚本次已写项。损坏或链接只报告修复路径，禁止覆盖和授权写入。
- 两宿主的 `coreNotice` 在关闭或设置损坏时均要说明业务提交授权不允许代写 `.nonllis/` 的任务、归档和日志。工具拒写无法拦截任意 shell 操作。用 `cli-context.test.mjs` 同时核对这两种提醒和开启时的正常对照，保留项目覆盖。
- off 时保留项目规则、审批、独立评审和待恢复的 close。启用后新开会话，核对原 PRD 和客户线再显式接续。切换不改变 Delegate 偏好，不重放旧操作。
- 两端调用时传入最新 `capabilities`。在 init 和切线分支前按只读 schema 放行 `nonllis_task status`、`nonllis_line list/current` 和 `nonllis_worktree status`，其余拒绝。Pi 原生日志和兼容入口同样受限。

```ts
// 错误。current 可能清理过期指针。
await executeTool("nonllis_task", { action: "current" }, ctx);
// 正确。按名定位已有任务，不接管。
await executeTool("nonllis_task", { action: "status", name }, { ...ctx, capabilities });
```

### 旧权限与路径失效

根因是跨层契约不清和隐式假设。早期校验只覆盖工具注册、入队和表面路径，遗漏了等待期间的设置变化、目录链接改指及 Git 向上发现外层仓库，也没覆盖过期工作树登记。所有延迟执行和只读定位入口都要在使用时核实权限与目标，回归统一遵循本节。

- Codex 轮次快照含 `readOnly` 和 `delegate`。MCP 同时核对连接初值、当轮绑定和调用时设置。Pi 工具执行和排队取得名额时均复核。权限变化时停止旧写入并提示重新开会话。用单并发暂停首个 worker，改变设置、仓库清单或目录指向，断言第二个 worker 取消且未产生子请求。
- 按名查看须唯一命中，和会话快照同样校验任务及文档路径。单仓按 Git 顶层目录和公共目录识别关联检出，嵌套项目不跨根。多仓核对客户线、共享成员实际目录和任务树归属。测试同时覆盖其他客户的真实检出、链接跳转、合法任务树和同名子项目。

## 工作区校验

Codex CLI 0.172.0 的 Hook 输入和 MCP 的 `tools/call` 带有同一线程与轮次。连接初始化和列工具时没有这些值。`UserPromptSubmit` 将本轮 `turn`、规范化 `cwd`、项目根、仓库根、客户线和已声明线变量的摘要 `lineFingerprint` 写入 Codex 用户数据目录的 `plugins/data/nonllis-nonllis-local/turns/<key>.json`。按线程替换，保留最新一轮。空项目也要记录，便于显式 init。

```ts
// 错误示例。stdio 进程可能服务多个请求，环境里也未必有该字段。
const key = process.env.CODEX_THREAD_ID ?? "default";

// 正确示例。先独立解析当前工作区，再交叉核验。不要从记录里取 cwd 来执行命令。
const turn = mcpTurn(params._meta);
const bound = await bind(host.cwd, turn.key, host.env);
verifyTurn(host.dataDir, turn, bound);
```

- `session_id` 对应 `_meta.threadId`、`sessionId` 及 `x-codex-turn-metadata` 的根线程标识。`turn_id` 只供当轮校验。恢复沿用指针，分叉用新键。见 [指针契约](./worktree.md)。
- 记录缺失、过期、目录或客户线冲突时在 `readActiveTask` 之前拒绝。两端的 `renderState` 一律只读，连同附加信息采集都不得清理指针。
- `snapshot` 保留宿主推断线与原始环境摘要。通过验证后才叠加会话选择与活动任务，`nonllis_line use/clear` 不重写轮次。多仓每次输入刷新 Git 与规范。单次跨线建任务后，下一次绑定检查须先核对自有指针指向的唯一任务，允许有效任务线不同于宿主默认。
- 首次 init 前也核对线变量摘要，使用 `buildManifestInput`、`validateReposConfig` 及 `resolveLine` 检验拟创建的配置。未声明的自定义变量、无效线目录或与拟建工作区冲突的旧指针需要在落盘前拒绝。成功 init 后重新绑定，允许同轮建任务。
- 有线指针在未定线会话恢复时，如果同名目录命中多条线或命中的线与指针冲突，输出警告并拒写。显式指定名称的任务、日志和工作树操作也须用 `resolveTaskTarget` 核对目标。
- Codex CLI 0.178.0 的原生子线程也会触发 UserPromptSubmit，共用主线程的 session_id，却有独立 turn_id。只要带非空值（非 null / undefined）的 `agent_id` 或 `agent_type`，在绑定与 recordTurn 前返回空结果，否则会覆盖主线程的最新轮次。不可只在拼接提示时过滤。
- `review` 通过 Hook、首次 init 的 MCP 返回和技能限定只派独立只读 `acp_reviewer`，支持时用 `fork_context=false`。同时核对项目外、恢复、分叉、压缩和普通输入。原生工具仍受宿主权限约束，收尾时单独核实评审证据。
- `additionalContext` 会累积。恢复、分叉会带入旧消息。每次输入发送完整的当前状态，包括 `no_task`，标明新状态优先。压缩后 `SessionStart` 额外提供状态。
- 兼容清单的 MCP 保留会话 cwd，`args` 不展开 `${PLUGIN_ROOT}`。插件版本、marketplace 名和缓存入口保持一致。`env_vars` 只传 CODEX_HOME、NONLLIS_LINE 和构建时列出的自定义线变量名。不要打包变量值。升级 CLI 时用真实安装回归，特别检查 cwd、环境及 `_meta`。
- 插件的真实技能调用名带命名空间，例如 `$nonllis:nonllis-status`。只检查说明文字会漏掉短名无法加载正文的问题，集成测试须断言请求中有 `<name>nonllis:nonllis-status</name>`。

## 工作流入口

- `delegate/skills.mjs` 同时供两端与发行清单使用。核心正文为 init、start、check、finish。新增操作先确定所属章节。兼容入口只选择对应操作，保留参数，禁止反向或多级转发。Pi 的 journal 保持原生命令，不能再注册同名 prompt。
- 仅匹配当前输入开头的显式兼容调用。按固定表从包内取一节，用户参数和路径不进入系统指引。不从历史消息、安装目录外或项目同名文件加载。任务状态、项目指引优先。无章节或长度超限时使用入口内相对链接。核对实际展开、链接、参数和落盘，不能以命令已登记代替。
- 查询状态用当轮快照和 `nonllis_task status`。显式 current 或 list 可能清理过期指针，不用于只读查询。回归见 `test/unit/tasks.test.ts` 的 stale 用例。
- 两端的默认引导、任务回执和交付文档均指向核心入口。保留旧名称和项目覆盖。交互规范与 check 的参考文档必须能脱离源码仓访问。发行包复建只读包内资源。

## 验证

`npm run build:codex` 后执行 `npm run test:codex -- install` 验证原始发行配置，再用 `npm run test:codex` 运行临时仓流程。测试会让本地响应服务报告高于阈值的 token 用量，触发 CLI 自动压缩。核对压缩后的请求带有更新后的任务状态。只允许在隔离 HOME 的测试副本对本插件授权，构建产物保留默认审批。`npm test -- codex index` 同时覆盖 SDK 协议、pi 注册、镜像归属、拒写、worktree 和成员仓。
