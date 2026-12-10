# 调研报告：Trellis 的 pi 平台适配层 与 用户本机 pi 环境

> 调研时间：2026-12-05（只读调研）。调研对象：`/Users/non/Projects/Trellis`（源码）、pi 官方文档（本机安装副本 `~/.nvm/versions/node/v24.11.1/lib/node_modules/@earendil-works/pi-coding-agent/docs/`，下文简称 `pi-docs/`）、`~/.pi/`（用户本机配置）、`~/Projects/*`（Trellis 使用痕迹）。
> 所有结论带 file:line；无法核实的标注"未核实"。

---

## 结论摘要

1. Trellis 对 pi 的适配核心是**一个 2124 行的 TypeScript extension**（`.pi/extensions/trellis/index.ts`），它一个人包办了会话启动注入、每轮 workflow 面包屑注入、bash 环境变量注入、子代理派发与子代理上下文注入；Trellis 的 Python 脚本只被 extension 以 `spawnSync python3` 方式调用两个只读脚本（`get_context.py`），**shared-hooks 的 Python hook 体系完全不用于 pi**（`shared-hooks/index.ts:95-150` 平台表中无 pi）。
2. Trellis 适配 pi 时补的最大缺口：**pi 的 `session_start` 事件不能修改模型上下文**（`packages/cli/src/configurators/pi.ts:16-18` 注释明说），所以强注入挪到 `before_agent_start`，并保留 `/trellis-start` prompt template 作手动 fallback。
3. pi 原生**没有子代理机制**（`.pi/agents/*.md` 只是 Trellis / 官方 subagent 示例的约定，frontmatter 由扩展自行解析）；pi 原生有：AGENTS.md 层级、skills、prompts、extension 事件（`input`/`before_agent_start`/`tool_call`/`tool_result` 等）、`before_agent_start` 里 `systemPromptOptions.sections` 的**自动 diff 补丁机制**（`pi-docs/extensions.md:657-659`）——这是比 Trellis 手工 system-prompt 快照更原生的"每轮状态注入"方案。
4. 用户本机已有完整替代生态：pi-acp-delegate 扩展（researcher/worker/reviewer/planner/oracle 五角色）已替代 trellis-research/implement/check；work-dispatcher MCP 已承担任务/工单管理；pi-btw 承担会话侧写。用户是 Trellis 重度用户：16 个项目装了 Trellis（多为 v0.6.17），9 个项目生成了 `.pi/` 产物，最深项目 journal 5181 行。
5. 给 nonllis 的建议：**不要走 Trellis 的"CLI init 生成多平台文件 + Python 脚本"路线**。nonllis 单人自用、只跑在 pi 里，应做成 **一个 pi extension（覆盖每轮注入/会话注入/子代理上下文）+ `.pi/skills`（流程指令）+ `.pi/prompts`（斜杠命令）+ 复用 acp_delegate 与 work-dispatcher MCP** 的纯 pi 原生方案；pi 原生做不到、必须靠 extension 的点见 §F.3。

---

## A. Trellis pi 适配层清单

### A.1 init 产物全集

入口：`collectPiTemplates()`（`packages/cli/src/configurators/pi.ts:41-71`），注释明确"The Pi file set — written at init and diffed by `trellis update`"（pi.ts:40-41），即全部产物纳入 update 的 diff/覆盖管理。

| 产物 | 作用 | 关键源码位置 | 依赖 Python 脚本 | managed |
|---|---|---|---|---|
| `.pi/prompts/trellis-start.md` | 手动 SessionStart fallback（读 get_context.py 两级上下文） | pi.ts:44-48 + `resolvePiCommands` pi.ts:13-24 | `get_context.py`（无参 / `--mode phase` / `--mode packages`） | 是 |
| `.pi/prompts/trellis-continue.md` / `trellis-finish-work.md` | 恢复 / 收尾流程指令 | 同上（resolveCommands 通用解析） | 同上 | 是 |
| `.agents/skills/trellis-*/SKILL.md` | 共享 skills，写到 `.agents/skills/`——**pi 原生发现这个跨平台目录**（pi.ts:51-60 注释：与 Codex/Gemini 字节一致避免 #447 重复安装） | pi.ts:50-60 + `configurators/shared.ts` | skills 正文内引用脚本 | 是 |
| `.pi/agents/trellis-research.md` | 只读调研子代理定义（frontmatter: name/description/tools） | `templates/pi/agents/trellis-research.md:1-5`；生成循环 pi.ts:62-65 | `task.py current --source`（正文指令） | 是 |
| `.pi/agents/trellis-implement.md` | 实现子代理（含 Recursion Guard、禁 git commit） | `templates/pi/agents/trellis-implement.md` | `task.py`、implement.jsonl（正文指令） | 是 |
| `.pi/agents/trellis-check.md` | 检查子代理（只读评审+就地修复） | `templates/pi/agents/trellis-check.md` | `task.py`、check.jsonl | 是 |
| `.pi/extensions/trellis/index.ts` | 2124 行 extension（§B） | pi.ts:67 + `templates/pi/index.ts:22-24` | `get_context.py`（spawnSync） | 是 |
| `.pi/settings.json` | `{"enableSkillCommands": true, "extensions": ["./extensions/trellis/index.ts"], "prompts": ["./prompts"]}` | `templates/pi/settings.json:1-7`；写入 pi.ts:69-73 | — | 是 |

注意点：`resolvePiCommands()`（pi.ts:13-24）对 pi 有特殊逻辑——通用 resolver 因"有 hooks"会过滤掉 `start` 命令，但 pi 的 `session_start` 事件**不能改模型上下文**，故强制按 `hasHooks:false` 再算一次把 `start` 保留为手动 fallback（pi.ts:14-18 注释原文）。

### A.2 pi 在 Trellis 能力类型中的声明

`packages/cli/src/types/ai-tools.ts:433-453`：

- `configDir: ".pi"`、`templateDirs: ["common", "pi"]`（ai-tools.ts:438-439）
- `supportsAgentSkills: true`（ai-tools.ts:441）
- `hasPythonHooks: false`（ai-tools.ts:443）——不装 shared-hooks 的 Python hook 配置
- `templateContext.hasHooks: true`、`cmdRefPrefix: "/trellis-"`、`agentCapable: true`（ai-tools.ts:445-452）——这里的 hasHooks 指"平台有扩展事件"，而非 Python hooks

### A.3 shared-hooks 与 pi 的关系

`packages/cli/src/templates/shared-hooks/index.ts:95-150` 的 `SHARED_HOOKS_BY_PLATFORM` 表列出 claude/cursor/codex/gemini/qoder/copilot/codebuddy/droid/kiro/trae/zcode——**没有 pi**。4 个共享脚本（session-start.py 34.5K、inject-workflow-state.py 19K、inject-subagent-context.py 38.6K、inject-shell-session-context.py 9.9K）都不写给 pi；pi 的对应能力全部由 extension 的 TypeScript 实现承担（extension 内注释自证：`index.ts.txt:757` "Notice text and behavior mirrored byte-for-byte from the shared-hooks Python sub-agent context injection hook"，即同一逻辑两份实现，pi 走 TS 版）。

### A.4 Trellis 仓库自身的 `.pi/`（被 init 后的真实产物）

`/Users/non/Projects/Trellis/.pi/`：`settings.json`（与模板逐字一致）、`agents/trellis-{research,implement,check}.md`、`extensions/trellis/index.ts`（66.3K）、`prompts/trellis-{start,continue,finish-work}.md`、`skills/trellis-*/`。与 templates/pi 一一对应，另有本地定制（如 `.pi/prompts/trellis-start.md:3` "This platform has no session-start hook, so manually load the equivalent compact context"——该文件头与模板一致的措辞）。

### A.5 managed 判定

`packages/cli/src/utils/managed-paths.ts` 中 grep 不到 pi 相关条目；pi 产物走 `collectPiTemplates` 的通用 init/update diff 机制（pi.ts:40-41），`agent-refs.ts`/`workflow-resolver.ts` 中未见 pi 专属路径。**结论：pi 产物整体为 managed，用户可改的主要是 `.trellis/workflow.md`、`config.yaml`、任务目录内容与 journal**（"未核实"update.ts 细节，未精读该文件）。

---

## B. pi extension 能力明细（`templates/pi/extensions/trellis/index.ts.txt`，2124 行）

文件结构（段注释）：Types L21-115 → pi-tui 懒加载 L63-87 → 常量 L89-114 → 卡片状态 L166-411 → 工具函数 L413-625 → **pi CLI 路径解析 L627-717** → 上下文注入预算 L755-969 → **Trellis 上下文/根解析 L971-1122** → workflow 面包屑 L1124-1152 → **get_context.py 调用 L1154-1295** → 事件解析 L1297-1421 → 权限转发父会话 L1423-1508 → runPi 子进程 L1510-1621 → runSubagent 编排 L1623-1768 → **扩展注册体 L1770-2124**。

### B.1 注册项总表

| 类型 | 名称 | 触发时机 | 行为 | 调用脚本/文件 |
|---|---|---|---|---|
| registerShortcut | `alt+o` | 按键 | 切换最新子代理进度卡的展开态（L1776-1780） | — |
| registerTool | `trellis_subagent` | 模型调用 | 单/parallel(≤6)/chain 三模式派发子代理；校验 `.pi/agents/<agent>.md` 存在（L1880-1898），否则报错并指路社区包 pi-subagents；子代理=独立 `pi --mode json` 子进程 | `runPi` L1511；`resolvePiCli` L633-666 |
| tool promptSnippet/promptGuidelines | — | 系统提示 | 强制派发协议：dispatch prompt 首行必须 `Active task: <task path>`（L1869-1875） | `task.py current`（模型自己跑） |
| on `session_start` | — | 会话启动/恢复/重载 | 仅 `ui.notify` 提示可用 `/trellis-start`（L2028-2033）——**不能注入上下文**（见 §F） | — |
| on `session_shutdown` | — | 会话结束 | 清理卡片状态（L2035-2037） | — |
| on `tool_call`（bash） | — | 每次 bash 执行前 | 命令不含 `TRELLIS_CONTEXT_ID` 时原地改写为 `export TRELLIS_CONTEXT_ID=<key>; <cmd>`（L2039-2050），让 shell 子进程里的 `task.py` 知道当前任务（判定函数 `cmdHasTrellisCtx` L473） | — |
| on `tool_result` | — | 子代理结果返回后 | 检测进度 details 中 failed/cancelled run → 返回 `{ isError: true }`（L2052-2064） | — |
| on `before_agent_start` | — | 每轮 run 开始（核心注入点，L2066-2119） | ① systemPrompt 追加 startup context + 任务上下文快照；② 变化的 runtime 状态作为持久 custom message（`customType: "trellis-runtime-context"`, `display:false`）注入历史 | `get_context.py`、`.trellis/workflow.md`、task 目录 |
| on `context` | — | 上下文重建 | 仅刷新 session key（L2121-2123） | — |

### B.2 before_agent_start 注入的完整机制（L1793-1819, L2066-2119）

- **startup context**（`buildStartupContext` L1190-1205）：`<session-context>` 说明 + `FIRST_REPLY_NOTICE`（L98-113，要求首轮回复确认 SessionStart 已加载）+ `<session-overview>`（`get_context.py` 无参输出，`runContextScript` L1155-1173，`spawnSync python3`，1.5s 超时，env `TRELLIS_CONTEXT_ID`）+ `<trellis-workflow>`（`get_context.py --mode phase --platform pi`，L1180-1188）+ `<ready>`。**每 context key 只构建一次、进程内缓存字节不变**（`startupCtxCache` L1807-1819，注释：保护 provider prefix cache）。
- **任务上下文**（`buildContext` L1207-1266）：prd.md → design.md → implement.md 依次内联 + `{implement,check}.jsonl` 列出的 spec/research 文件（`readJsonlEntries` L947-969），每文件过字节预算（`ContextBudget` L840-848；默认 max_file 32KB / max_artifact 64KB / max_total 128KB，可由 `.trellis/config.yaml` 的 `context_injection:` 段覆盖，`readContextInjectionLimits` L817-859；二进制拒绝、截断加提示，L861-943）。**首轮快照进 systemPrompt 后不再重建**（`taskCtxSnapshot` L1821-1829，注释：保持 systemPrompt 前缀稳定）。
- **每轮变化**：`workflowBreadcrumb`（L1127-1152，正则解析 `.trellis/workflow.md` 的 `[workflow-state:<status>]...[/workflow-state]` 段 + task.json 状态）+ 会话概览拼成 runtimeContext；内容与上次不同或项目根切换时，作为 `<trellis-runtime-context>` / `<trellis-task-context-update>` 持久消息注入（L2098-2115，"This supersedes the Trellis Task Context in the system prompt"）。1.5 秒 turnCache 去重避免同轮重复 spawn python（L1793-1806）。
- **session key 解析**（`contextKey` L1062-1081）：优先 `ctx.sessionManager.getSessionId()`，退化 `PI_SESSION_ID` 环境变量 → transcript 路径哈希 → 进程级随机 key。
- **根解析**（`findRoot` L972-990）：向上找 `.trellis` 目录为根；注释（L973-976）解释**不能**拿 `.pi` 当标记——`.pi` 会撞上 pi 全局配置目录。

### B.3 子代理派发链路（registerTool `trellis_subagent` L1868-2001 → `runSubagent` L1624-1768 → `runPi` L1511-1621）

1. `normalizeAgent` 补 `trellis-` 前缀（L1268-1271），校验 `.pi/agents/<agent>.md` 存在（`isTrellisAgent` L1273-1275）。
2. `parseAgentFM`（L1012-1060）手写解析 frontmatter：`model` / `thinking` / `fallbackModels` / `tools`（小写化）。
3. `resolveRunCfg`（L668-695）：input 覆盖 > agent frontmatter > 继承父会话的 thinking/model（`pi.getThinkingLevel()` / `ctx.model`）。
4. `buildPrompt`（L1277-1295）：`## Trellis Agent Definition`（agent md 去掉 frontmatter 的正文）+ `buildContext(...)`（完整任务上下文，同 §B.2）+ `## Delegated Task`（dispatch prompt）——**子代理上下文注入全靠拼 prompt，不靠 pi 的任何钩子**。
5. `runPi`：spawn `pi --mode json`（`resolvePiCli` L633-666 依次找 `process.execPath` 同目录 pi、node 脚本、PATH `pi`），stdin 喂 prompt，逐行解析 JSON 事件流更新进度卡（`applyEvent` L1311），abort 走 kill+SIGKILL 宽限（L1531-1539）。
6. 子进程 env（`buildChildEnv` L1491-1508，issue #610）：`TRELLIS_SUBAGENT_CHILD=1`（extension 内部递归保护，L1773-1774 直接 return）、`PI_SUBAGENT_CHILD=1`、`TRELLIS_CONTEXT_ID`、`PI_SUBAGENT_PARENT_SESSION=<serving 父会话 id>`（`servingSessionId` L1460-1486 读 `~/.pi/agent/sessions/permission-forwarding/serving/*.json` 心跳），并删除继承的 `PI_SESSION_ID`——供 `@gotgenes/pi-permission-system` 把子代理的权限询问转发回父 TUI。
7. UI：`renderCall` 置空 + `renderResult` 自绘进度卡（L1963-2001），`rememberNativeCard` 支持 alt+o 展开；parallel 用 `Promise.all`、chain 把上一环输出拼进下一环 prompt（L1656-1740）。

### B.4 "pi 不支持、extension 补齐"清单（源码注释自证）

| 缺口 | Trellis 的补法 | 证据 |
|---|---|---|
| `session_start` 不能改模型上下文 | 强注入挪到 `before_agent_start`；`/trellis-start` 作手动 fallback | configurators/pi.ts:14-18 |
| 无原生子代理 | extension 自实现 spawn `pi --mode json` + prompt 拼装 + 进度卡 | index.ts.txt:1868-2001 |
| shell 子进程拿不到会话身份 | `tool_call` 改写 bash 命令注入 `TRELLIS_CONTEXT_ID` | index.ts.txt:2039-2050（shared-hooks/index.ts:57-63 注释称"21 平台审计无一例外"） |
| 无 Python hook 体系 | 全部逻辑 TS 重写，与 Python 版逐字节同步（双实现维护） | index.ts.txt:757-759 |
| 子代理无权限 UI | env 约定 `PI_SUBAGENT_PARENT_SESSION` + serving 心跳文件转发 | index.ts.txt:1423-1508 |

---

## C. pi 原生能力速查表

依据：`pi-docs/configuration.md`（全文 59 行）、`extensions.md`、`skills.md`、`prompt-templates.md`、`settings.md:152-167`、`codemode.md:3-58`。

| 机制 | 能做什么 | 项目级放置位置 | 加载规则 | 对 nonllis 的可用性 |
|---|---|---|---|---|
| AGENTS.md 层级 | 持久指令。全局 `<agent-dir>/AGENTS.md`（或 AGENTS.override.md / CLAUDE.md）+ 目录树上下文文件 | 全局 `~/.pi/agent/AGENTS.md`；项目 `AGENTS.md`（cwd 及父目录向上找） | 上下文文件发现**不需要 project trust**（configuration.md:51-58）；同目录 `AGENTS.override.md` 只替换同目录同名文件 | 直接用 |
| `.pi/` 项目目录 | settings/mcp.json/SYSTEM.md/APPEND_SYSTEM.md/extensions/skills/prompts/themes | `.pi/*` | trust 授予后才加载（configuration.md:4-5）；`SYSTEM.md`/`APPEND_SYSTEM.md` 项目级**替换**而非合并全局（configuration.md:36-38） | 直接用 |
| settings.json | defaultModel/thinking、steeringMode、defaultProjectTrust、resources 路径数组（packages/extensions/skills/prompts/themes，支持 glob 与 `+`/`-` 精选）、`builtin:mcp|codemode|...` 增删（settings.md:152-167） | `.pi/settings.json`（路径相对 `.pi` 解析） | 用户级与项目级 resources 都加载 | 直接用 |
| skills | `SKILL.md` 目录（name/description frontmatter）；启动只把 name+description 注入系统提示，用到才读全文；`/skill:name` 强制加载、可带参数；`disable-model-invocation` 隐藏自动路由（skills.md 全文） | `.pi/skills/`、`~/.pi/agent/skills/`，及跨平台别名 `~/.agents/skills/`、`.agents/skills/`（从 cwd 向上到仓库根递归发现，skills.md "Add it to Pi" 节） | 名字冲突保留第一个并警告 | 直接用（Trellis 自己也依赖这个机制写 `.agents/skills/`） |
| prompts | `.md` 文件名 → `/命令`；frontmatter `description`/`argument-hint`；`$1`/`$@`/`$ARGUMENTS`/`${1:-default}`/`${@:N:L}` 占位符，shell 式引号（prompt-templates.md 全文） | `.pi/prompts/`、`~/.pi/agent/prompts/` | trust 后注册；`/reload` 热更 | 直接用（对应 Trellis 的 `/trellis-start` 等） |
| extension 事件 | `input`（transform/handled）→ `before_agent_start`（**可改 systemPrompt 整段或改 `systemPromptOptions.sections`/selectedTools/promptGuidelines，pi 对 sections 做 diff、只给模型补丁保住缓存**，extensions.md:644-659）→ `tool_call`（**可改 `event.input`、可 block**，extensions.md:975-995）→ `tool_result`（可补丁结果，链式中间件，extensions.md:1040-1062）→ `turn_end`/`agent_before_settle`（可追加持久 entry + `continue:true` 触发续轮，extensions.md:694-753）；`session_start`（reason: startup/reload/new/resume/fork，extensions.md:473-483）；`resources_discover`（可追加 skill/prompt/theme 路径，extensions.md:446-457）；`project_trust`（extensions.md:427-444） | `.pi/extensions/`（项目）、`~/.pi/agent/extensions/`（全局），或 settings `extensions` 数组 / `packages` npm/git 包 | trust 后加载；`/reload` 热更 | **核心**：每轮注入/工具拦截/状态注入全在这层 |
| API 方法 | `registerTool`（含 promptSnippet/promptGuidelines/renderCall/renderResult）、`registerCommand`、`registerShortcut`、`registerFlag`、`registerMessageRenderer`、`appendEntry`（跨重启持久状态）、`sendUserMessage`、`setActiveTools`（extensions.md:204-207、1342+） | 同上 | — | 直接用 |
| agents（子代理） | **pi 原生没有**。`~/.pi/agent/agents/*.md` 与 `.pi/agents/*.md` 只是社区约定，frontmatter（name/description/tools/model/thinking）由扩展自行解析（官方示例 `pi-docs/../examples/extensions/subagent/agents.ts:24-31` 自述） | `.pi/agents/`（示例约定；官方 subagent 示例默认只加载用户级、项目级需 `agentScope:"both"` 并确认） | 无原生加载 | **需扩展补齐**——但用户已有 pi-acp-delegate |
| MCP | 全局 `~/.pi/agent/mcp.json`、项目 `.pi/mcp.json`；默认 deferred 曝光经 codemode 调用（codemode.md:53） | 同左 | — | 直接用（work-dispatcher/dbx 已挂） |
| codemode | QuickJS 沙箱脚本并行调用全部工具+非 LLM 模型，只有输出进上下文（codemode.md:3-9） | — | builtin:codemode | 直接用（任务生命周期查询可走它调 MCP） |

### 加载顺序与注入时点（一次用户输入的生命周期）

`extensions.md:311-326`：extension 命令（`/cmd`）→ `input` 事件（raw text）→ skill 命令/prompt template 展开 → **`before_agent_start`** → `agent_start` → turns（每 turn：模型响应 → `tool_call` → 执行 → `tool_result`）→ `turn_end` → `agent_before_settle`/`agent_settled`。`session_start` 只在会话启动/恢复/重载时触发且不能改上下文。

---

## D. 功能重叠矩阵

| Trellis 能力 | pi 原生等价物 | 用户本机已有提供方 | 结论 |
|---|---|---|---|
| trellis-research / implement / check 子代理（`.pi/agents/*.md` + `trellis_subagent` tool） | 无（需扩展） | **pi-acp-delegate**：`acp_delegate`/`acp_delegate_wait`/`acp_delegate_cancel` 工具 + `/acp-fleet`、`/submodel` 命令 + researcher/worker/reviewer/planner/oracle 五角色（`~/.pi/agent/git/github.com/Nondirectional/pi-acp-delegate/acp-delegate/index.ts:364-416,451,532,545,625,676,699,705`；README"一个扩展，提供"表） | ✅ 已完全替代，AGENTS.md:11-14 明确映射禁用 trellis-* |
| SessionStart 注入（session-start.py / extension startup context） | `before_agent_start` 可注入（session_start 不行） | 无现成扩展做业务注入；机制本身 pi 原生支持 | ⚠️ nonllis 若需要，写一个小 extension；或靠 AGENTS.md+skills 让模型自己跑脚本 |
| 每轮 workflow-state 面包屑（inject-workflow-state.py / before_agent_start 持久消息） | **`before_agent_start` + `systemPromptOptions.sections` 自动 diff**（extensions.md:653-659），比 Trellis 的快照+supersede 消息更原生 | 无 | ⚠️ 需 extension，但可用 sections diff 简化 |
| bash 注入会话身份（TRELLIS_CONTEXT_ID） | `tool_call` 改 `event.input`（extensions.md:975-995） | 无 | ⚠️ 需 extension（若 nonllis 需要 shell 侧任务身份） |
| 子代理上下文注入（prd/design/implement.md + jsonl spec 预算内联） | 无钩子 | pi-acp-delegate 走另一条路：**task 参数自包含**（AGENTS.md:16-17："task 参数必须自包含…附 active task 路径及 prd/design/implement 文档路径"）+ 结果落盘文件回传 | ✅ 不需要 Trellis 式注入：主会话组装 task + 子代理自己 read；不需要字节预算内联 |
| `/trellis-start` / continue / finish-work | `.pi/prompts/` 原生 prompt templates | 无（各项目里是 Trellis 装的） | ✅ pi 原生直接用 |
| 共享 skills（`.agents/skills/trellis-*`） | `.pi/skills/` + `.agents/skills/` 原生发现 | 用户 `~/.pi/agent/skills/` 已有 wd-mcp/dbx-mcp/eli-noob/grill-me/tunnl-use 等（符号链接到 magpie library） | ✅ pi 原生直接用 |
| 任务/工单生命周期（`.trellis/tasks/`、task.py、journal） | 无 | **work-dispatcher MCP**（task_* / feedback_* / daily_report_* / my_workbench，本会话已挂 mcp__work_dispatcher） | ✅ 用户已有自建工单平台，nonllis 不必重造任务存储 |
| 会话侧写/旁路讨论 | — | **pi-btw**（`/btw` 子会话，`~/.pi/agent/npm/node_modules/pi-btw/extensions/btw.ts:3190-3235`） | ✅ 已有 |
| 多代理编排/群聊 | — | alma-lead / alma-swarm / alma-legion skills | ✅ 已有 |
| statusLine / 进度卡 UI | extension `renderCall`/`renderResult`/widget | pi-acp-delegate 已有 widget + `/acp-fleet` | ✅ 已有 |

**总结论**：nonllis 需要自己实现的只剩两块——①每轮/会话开始的状态注入（一个小 extension）；②工作流指令本身（skills/prompts/AGENTS.md）。子代理、任务存储、会话侧写全部复用现有设施。

---

## E. 用户实际使用画像

### E.1 Trellis 使用广度与深度（`find ~/Projects -maxdepth 3 -name .trellis -type d`，排除 Trellis 仓库本身）

16 个项目装有 Trellis；版本 0.3.10~0.6.17，主流 0.6.17（8 个）。developer 名多为 `non`（tunnl 为 `Nondirectional`）。

| 项目 | Trellis 版 | 活跃任务 | 归档任务 | journal 行数 | 平台目录 |
|---|---|---|---|---|---|
| work-dispatcher | 0.6.17 | 0 | 3 | **5181** | .pi .codex .agents |
| ai-translator | 0.6.17 | 3 | 4 | 2451 | .claude .codex .agents |
| nontica | 0.6.17 | 2 | 2 | 1742 | .pi .codex .agents |
| biohub-platform | 0.6.17 | 1 | 7 | 1460 | .pi .codex .agents |
| nonchain | 0.6.7 | 0 | 4 | 1563 | .pi .claude .codex .agents |
| tunnl | 0.6.17 | 8 | 1 | 164 | （无 .pi/.claude/.codex） |
| ppt-generator | 0.6.15 | 3 | — | — | （无） |
| 其余（nontrace/wenjin/non-erp/ruankao-sections/test-generate/nondocx/non-ui-kit-react/zhiyu） | 0.3.10~0.6.17 | 1~2 | — | — | 混合 |

- 9/16 项目生成了 `.pi/`（pi 是用户第二常用的 Trellis 平台，仅次于 `.codex` 的 10 个；`.claude` 4 个；`.agents` 16 个全有——共享 skills 覆盖率 100%）。
- 深度：journal 最深 5181 行（work-dispatcher，3 个归档任务）；单项目活跃任务 0~8；tunnl 是唯一保持多活跃任务的项目。journal 不在 `.trellis/journal.md` 而在 `.trellis/workspace/<dev>/journal*.md`（分卷，work-dispatcher 有 3 卷）。
- 习惯：大量归档（archive 机制用得勤），任务粒度小（多项目仅 1 个活跃任务），配合 work-dispatcher 做跨项目派工。

### E.2 本机 pi 环境

- `~/.pi/agent/settings.json`：defaultModel `magpie/remote/group/main-group`、defaultThinkingLevel `xhigh`、`defaultProjectTrust: "always"`（项目级资源免确认）、packages：pi-web-fetch / **pi-btw** / pi-cache-graph / **pi-acp-delegate**。
- `~/.pi/agent/AGENTS.md`（1.5K）：中文回复；work-dispatcher MCP 写操作先读 wd-mcp skill 并需用户确认；子代理禁用 trellis-*，改用 acp_delegate 映射 research→researcher、implement→worker、check→reviewer；acp_delegate 子代理上下文自包含要求。
- `~/.pi/agent/agents/`：researcher/worker/reviewer/planner/oracle 五角色。frontmatter：全部 `thinking: max`；researcher 与 worker `model: magpie/remote/group/light-models`；reviewer/planner/oracle 无 model 字段（继承全局 main-group）。tools 限制：researcher/reviewer/planner/oracle 只读（read, bash, grep, find, ls），worker 全工具（`~/.pi/agent/agents/*.md:1-8`）。
- `~/.pi/agent/extensions/`：alma-live.ts、magpie.ts、otty-integration.ts、rtk.ts（4 个自用扩展，未逐一精读，"未核实"各自注册项）。
- `~/.pi/agent/skills/`：alma-lead/alma-legion/alma-send-file/alma-swarm/_shared + 符号链接 wd-mcp/dbx-mcp/eli-noob/grill-me/tunnl-use。
- MCP：mcp.json 挂 dbx / work_dispatcher / magpie_artifacts（本会话可见）。
- `/Users/non/Projects/nonllis`：**当前为空目录**（本次调研新建了 `docs/research/`）。

---

## F. 给 nonllis 的建议

### F.1 两种路线对比

| 方案 | 做法 | 改动面 | 风险 |
|---|---|---|---|
| A. Trellis 式：CLI init + 多平台模板 + Python 脚本 | 照抄 Trellis 架构：CLI、configurators、shared-hooks、get_context/task.py | **极大且无必要**：CLI+多平台模板占 Trellis 绝大部分代码量，服务的是"Trellis 要支持 21 个平台"，nonllis 只服务一个平台（pi）一个人 | Python 双运行时依赖；脚本与 extension 双实现同步负担（Trellis 自己都在 §B.4 吃这个苦头）；update/managed 机制全部要自造 |
| B. 纯 pi 原生：一个 extension + `.pi/skills` + `.pi/prompts` + 复用现有设施 | 单个 TS extension（或直接放进 nonllis 仓库 `.pi/extensions/`）覆盖注入与状态；流程指令写成 skills/prompts；子代理用 acp_delegate；任务存 work-dispatcher 或本地 md | 小：一 TS 文件 + 数个 md；全部走 pi 原生发现/热更 | 单点：extension 挂了注入失效——但可 fallback 到 skill 指令；vendor lock 在 pi 事件 API 上（用户是 pi 深度用户，可接受） |

**建议方案 B**。理由：① 用户 16 个项目的 Trellis 产物中真正被"用掉"的只有 skills、prompts、子代理定义、journal/tasks 数据——前三样 pi 原生就有，后一样与 work-dispatcher 职能重叠；② Trellis 为 pi 写的 2124 行 extension 中，子代理派发+权限转发约占 900 行，而 acp_delegate 已提供更好的异步体验（runId/等待/取消/模型切换）；③ pi 的 `systemPromptOptions.sections` diff（extensions.md:653-659）让"每轮注入"从 Trellis 的"快照+supersede 消息"手艺活变成声明式配置。

### F.2 五个环节的实现映射（方案 B）

| 环节 | Trellis（pi 版）做法 | nonllis 建议做法 | 是否需要 extension |
|---|---|---|---|
| ① 每轮状态注入 | `before_agent_start`：systemPrompt 快照 + 变化作为 `<trellis-runtime-context>` 持久消息（index.ts.txt:2066-2119） | extension `before_agent_start` 里改 `event.systemPromptOptions.sections["nonllis-state"]`，pi 自动 diff 只补变化段；状态源读本地状态文件（md/json） | **是** |
| ② 会话开始注入 | `session_start` 只能 notify；真注入在 `before_agent_start` + `/trellis-start` 手动 fallback（pi.ts:14-18） | 同一 extension：`before_agent_start` 对新 context key 注入一次 startup 段（首轮即会话开始效果）；无需手动命令 fallback，因为每轮都会触发 | **是**（同一处代码） |
| ③ 任务上下文给子代理 | `trellis_subagent` 拼 prompt：agent 定义 + prd/design/implement + jsonl spec 内联（index.ts.txt:1277-1295） | 不做注入：沿 acp_delegate 约定——主会话在 task 参数里写明目标+范围+**任务文档绝对路径**，子代理自己 read（AGENTS.md:16-17 已是这个习惯）。省掉整个字节预算/内联机器 | 否 |
| ④ 任务生命周期脚本 | Python task.py（31K）+ get_context.py + bash/tool_call 注入 TRELLIS_CONTEXT_ID | 三个可选：a) 状态就是一个 md/json 文件，模型直接 read/write（pi 原生工具）；b) 查询走 work-dispatcher MCP（已有 task_* 全家桶）；c) 确需 shell 身份再补 `tool_call` 注入（几行代码）。**不需要 Python** | 通常否；选 c) 则是 |
| ⑤ spec 注入 | jsonl 清单 + 预算内联进子代理 prompt | 静态规范放 `AGENTS.md`/`.pi/skills/*/references/`（pi 原生：AGENTS.md 全局生效、skills 按需加载）；任务相关 spec 由主会话在 task 参数给路径 | 否 |

### F.3 pi 原生做不到、必须靠 extension 的点（ exhaustive）

1. **任何程序化的模型上下文修改**：skills/prompts 只能静态注入或靠模型自觉加载；`AGENTS.md` 是静态文本。凡"每次轮询自动注入最新状态"都需要 extension 的 `before_agent_start`（且注意 `session_start` 事件**明确不能**改上下文，extensions.md 事件签名 + Trellis pi.ts:14-18 实证）。
2. **工具调用拦截/改写**（如 bash 前置环境变量、危险命令拦截）→ `tool_call`。
3. **工具结果后处理**（标 isError、改写输出）→ `tool_result`。
4. **自定义 tool 注册**（LLM 可直接调用的结构化接口）→ `registerTool`。
5. **子代理机制本体**：pi 无原生实现 → 已由 pi-acp-delegate 提供，nonllis 不必做，只需约定 task 参数格式。
6. **边界续轮/落盘通知**（agent_before_settle 的 `entries + continue:true`）——若 nonllis 要"任务完成自动注入下一步"，需要它。

除此之外（流程指令=skills、斜杠命令=prompts、全局规则=AGENTS.md、状态数据=普通文件、查询=MCP/codemode）全部 pi 原生覆盖。

### F.4 nonllis 形态草图（供主会话讨论，非实施方案）

```
nonllis/
├── .pi/
│   ├── extensions/nonllis/index.ts      # 唯一代码：before_agent_start 状态注入（约 100-200 行）
│   ├── settings.json                    # extensions/skills/prompts 声明
│   ├── skills/nonllis-flow/SKILL.md     # 工作流指令（何时建任务/何时派子代理/何时归档）
│   ├── prompts/nonllis-*.md             # /nonllis-start 等斜杠命令
│   └── agents/                          # （可选）如需 Trellis 式固定角色
├── AGENTS.md                            # nonllis 项目自身的规则
└── docs/research/                       # 本次调研产出
状态存储：work-dispatcher（跨项目工单）或 nonllis/state/*.md（轻量本地）；
子代理：acp_delegate（researcher/worker/reviewer）；
查询：MCP task_* / codemode。
```

---

## 待确认（未核实项）

1. `trellis update` 对 pi 产物的 managed/diff 具体规则（`utils/managed-paths.ts` 无 pi 条目，推断走通用 collect diff；未精读 update.ts）。
2. `~/.pi/agent/extensions/` 下 4 个自用扩展（alma-live/magpie/otty-integration/rtk）各自的注册项，未逐一精读。
3. Trellis extension 的进度卡渲染段（index.ts.txt:166-411、330-411）为纯 UI，与 nonllis 决策无关，未逐行核实。
4. pi `registerFlag` 的具体签名（extensions.md:207 提及，未展开读）。
5. 用户其它 8 个 Trellis 项目的 journal 深度未统计（已统计 6 个代表性项目）。
