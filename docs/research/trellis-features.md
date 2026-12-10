# Trellis 能力面调研（features surface）— 供 nonllis 裁剪讨论

> 调研对象：/Users/non/Projects/Trellis @ f089cb32（v0.6.17），pnpm monorepo，AGPL-3.0，TypeScript + Python。
> 调研方式：只读源码；所有结论带 file:line 或命令输出依据；"未核实"处已标注。
> 规模基线：cli/src 26,835 行 TS + templates 226 个文件（1.8MB）；core/src 11,203 行 TS；运行时 Python 模板 11,574 行；测试 103 个文件 51,250 行。

---

## 0. 顶层结构速览

```
Trellis/
├─ packages/core/     @mindfoldhq/trellis-core：task / mem / channel / testing 四个子模块
│   ├─ src/task/      task.json schema、records 读写、目录命名、phase 推断（~531 行）
│   ├─ src/mem/       跨平台会话记录检索（7 个 adapter + sqlite-readonly，~4,539 行）
│   └─ src/channel/   channel 事件日志 SDK（internal/store + api，~4,544 行）
├─ packages/cli/      @mindfoldhq/trellis：CLI（commander）
│   ├─ src/cli/index.ts         9 个命令注册
│   ├─ src/commands/            init 2079 行 / update 2924 行 / ablate 500 行 / mem 514 行 / channel/* 5302+3081 行
│   ├─ src/configurators/       22 个平台配置器（shared.ts 819 行是公共核心）
│   ├─ src/templates/           23 个平台目录 + common（skills/commands/bundled-skills）+ trellis（.trellis 骨架）+ shared-hooks（4 个 Python hook）
│   └─ src/migrations/manifests/ 149 个版本迁移清单 JSON
├─ .trellis/          Trellis 用在自己仓库上的实例（dogfood）：workflow.md 721 行、spec/、tasks/（15 active + archive/2026-01..08）、workspace/8 个开发者、scripts/（与模板同步）
├─ .pi/ .claude/ .codex/ 等平台适配目录（生成物）
└─ docs-site/ marketplace/ 两个 git submodule（文档站 + 模板/workflow 市场，本机未 checkout）
```

---

## A. 能力总表

「入口」= 用户实际触碰它的方式；「复杂度」= 相关源码行数（TS 主体，模板另注）。

| # | 能力 | 入口 | 落盘位置 | 关键源码 | 价值一句话 | 复杂度 | 单人单平台必要性 |
|---|------|------|----------|----------|-----------|--------|------------------|
| 1 | 项目初始化（选平台、模板、developer、bootstrap task） | `trellis init` | `.trellis/` 全套 + 平台目录 + `.template-hashes.json` + `.version` + AGENTS.md | `packages/cli/src/commands/init.ts:1103-2070` | 一条命令铺好全部工作流骨架 | 2079 行 + workflow.ts 配置器 ~600 行 | **核心**（可简化为几行拷贝） |
| 2 | 工作流宪法 + 状态面包屑 | `.trellis/workflow.md`；每轮 hook 注入 `<workflow-state>` | `.trellis/workflow.md`（721 行） | 模板 `templates/trellis/workflow.md:102-200`（面包屑契约）；hook `templates/shared-hooks/inject-workflow-state.py:1-40` | 把"现在该干嘛"每轮压进上下文，AI 不漂移 | workflow.md 721 行 + hook 488 行 | **核心**（这是 Trellis 灵魂） |
| 3 | 会话启动上下文注入 | 平台 SessionStart hook（claude）或 pi extension | hook 输出 `<current-state><trellis-workflow><guidelines><task-status><ready>` | `templates/shared-hooks/session-start.py:870-914`（五段输出）；pi 版 `templates/pi/extensions/trellis/index.ts.txt:1190-1213` | 每次开会话自动定位：身份/git/当前任务/规范索引 | 949 行 Python（含大量 Windows/平台兼容） | **核心**（pi 上用 extension 实现） |
| 4 | 任务系统（task.json + 目录 + 生命周期） | `task.py create/start/finish/archive/list/...` | `.trellis/tasks/<MM-DD-slug>/`：task.json(24 字段)、prd.md、design.md、implement.md、implement.jsonl、check.jsonl、research/；归档 `tasks/archive/<YYYY-MM>/` | Python 写入端 `templates/trellis/scripts/common/task_store.py:329(cmd_create),1257(cmd_archive)`；TS schema `packages/core/src/task/schema.ts:14-62` | 把一次开发变成文件化的 PRD→设计→实现→检查流水 | task_store.py 1936 行 + task.py 801 行 + task_context 470 行 + task_utils 498 行 | **核心** |
| 5 | session-scoped active task 指针 | hook 注入 context key；`task.py start/current/finish` | `.trellis/.runtime/sessions/<platform>_<session>.json`（含 platform/last_seen_at/current_task） | `templates/trellis/scripts/common/active_task.py:1-30, 253-267`；pi 注入 `templates/pi/extensions/trellis/index.ts.txt:2028-2035`(session_start) + `tool_call` 事件改写 bash 命令注入 TRELLIS_CONTEXT_ID | 多窗口并行各自有独立"当前任务"，不互相覆盖 | active_task.py 855 行（含 21 平台 env 探测、shell-ticket 桥） | **核心**（但单人可砍到 ~100 行：pi 只有 session_id 一种 key） |
| 6 | sub-agent 上下文注入（implement.jsonl / check.jsonl） | 平台 PreToolUse/SubagentStart hook 或 pi extension buildContext | hook 读取 `implement.jsonl`/`check.jsonl` + prd/design，拼 prompt | `templates/shared-hooks/inject-subagent-context.py`（1216 行）；pi 版 `templates/pi/extensions/trellis/index.ts.txt:1207-1240(buildContext)` + `TRELLIS_AGENT_JSONL:91-94` | 派发子代理时自动带上该任务的相关规范和研究文件，不必靠模型自己找 | 1216 行 Python（多平台）+ pi ext ~200 行 | **有用**（pi 上已有 acp_delegate 类似机制，可保留简化版） |
| 7 | 三个 sub-agent 定义 | `.pi/agents/trellis-{research,implement,check}.md`（平台各自目录） | `.pi/agents/`、`.codex/agents/*.toml` 等 | `templates/pi/agents/trellis-research.md`（全文见调研）；implement 含递归禁止条款 `templates/pi/agents/trellis-implement.md:9-16` | research 落盘、implement 禁 commit、check 修复+验证的分工契约 | 每个约 1-2KB md | **有用**（用户已有 researcher/worker/reviewer 映射，可只留定义文件） |
| 8 | 规范系统 spec | `.trellis/spec/<package>/<layer>/index.md` + 主题 md；`get_context.py --mode packages` 列包/层 | `.trellis/spec/`；init 写入 generic 模板（backend 6 文件/frontend 7 文件/guides 4 文件） | 配置器 `packages/cli/src/configurators/workflow.ts:186-198`（全文件 307 行）；列包 `templates/trellis/scripts/common/packages_context.py:29(_scan_spec_layers)`；索引样例 `.trellis/spec/cli/backend/index.md` | 规范按包×层组织，hook 注入索引、agent 按需读文件，"规范是注入的不是记忆的" | 模板 17 个 md.txt + packages_context 238 行 | **核心**（组织方式可简化） |
| 9 | journal 工作日志（记忆系统） | `add_session.py`（finish-work skill 调用） | `.trellis/workspace/<dev>/journal-N.md`（2000 行轮转）+ `index.md`（自动表格） | `templates/trellis/scripts/add_session.py:1-80`（幂等/指纹/分支解析契约）；轮转配置 `common/config.py:108` | 跨会话留下"做过什么"的可检索日志 | 1545 行（含 safe_commit/幂等收敛） | **有用**（可砍到几百行：无多开发者、无 worktree 特判） |
| 10 | developer identity | `init_developer.py` / init 时询问 | `.trellis/.developer`（name=non + initialized_at，gitignored）+ `workspace/<name>/` | `templates/trellis/scripts/init_developer.py:20-49`；`common/paths.py:36(FILE_DEVELOPER)` | 团队每人一个工作区；单人只需要一个固定名 | developer.py 192 行 | 可砍（单人写死一个名字） |
| 11 | 跨会话记忆检索 mem | `trellis mem list/search/context/extract/projects` | 只读：读各平台本地会话存储 | CLI `packages/cli/src/commands/mem.ts:494-509`；core `packages/core/src/mem/sessions.ts:259-325`、adapters 7 个（pi 363 行、claude 281、codex 429、opencode 490、devin 501、grok 263、zcode 516）、sqlite-readonly 1149 行 | "上次怎么解的"——从原始会话 JSONL/sqlite 里搜答案 | mem 模块合计 ~6,653 行 | 可选（只留 pi/claude 两个 adapter 也行；见 B-1） |
| 12 | 多 agent 通信 runtime channel | `trellis channel create/send/spawn/wait/interrupt/forum/...`（25 个子命令） | `~/.trellis/channels/<project>/<channel>/events.jsonl`（项目外用户目录） | CLI `packages/cli/src/commands/channel/index.ts:44-935`；supervisor `commands/channel/supervisor.ts:1-40`；core store `packages/core/src/channel/internal/store/`（2402 行） | 跨进程/跨 CLI 的多 agent 协作 + worker 监管 | CLI 层 8,383 行 + core 层 4,544 行 | 可砍（pi 内 acp_delegate 已覆盖子代理需求） |
| 13 | workflow 模板市场（tdd / channel-driven / marketplace） | `trellis init --workflow <id>`、`trellis workflow -t` | `.trellis/workflow.md`（单文件切换） | `packages/cli/src/commands/workflow.ts:1-30`；resolver `utils/workflow-resolver.ts:92-105` | 一键切换工作流变体 | workflow.ts 317 行 + resolver 394 行 | 可砍（native 一种就够） |
| 14 | spec 模板远程市场 | `trellis init --template electron-fullstack -r gh:...` | 下载到 `.trellis/spec/` | `utils/template-fetcher.ts:19-22`（GitHub raw index.json + giget） | 新项目套用现成规范包 | template-fetcher.ts 1396 行 + registry-config.ts 185 行 | 可砍 |
| 15 | update（模板升级 + 迁移 + 修改检测） | `trellis update [--migrate]` | 对比 `.template-hashes.json`、`.trellis/.version`、migrations/manifests/*.json | `packages/cli/src/commands/update.ts:2096-2200+`；hash 工具 `utils/template-hash.ts:1-50`；manifests 149 个 JSON | 装过的文件无痛升级到新版，保留用户修改 | update.ts 2924 行 + 149 manifest + hash 418 行 | 可砍（单人自用工具跟仓库走，无发布升级问题） |
| 16 | upgrade（CLI 自升级） | `trellis upgrade [--tag]` | npm 全局包 | `commands/upgrade.ts`（148 行） | 全局 CLI 升级 | 148 行 | 可砍 |
| 17 | ablate / restore（可逆整卸 + 精确恢复） | `trellis ablate` / `trellis restore` | 项目外事务目录（ABLATED_STATE_ROOT_ENV）+ backup/ + 指纹 | `commands/ablate.ts:1-100`；`utils/ablation-store.ts`（1001 行） | 临时把 Trellis 从项目里整个拿掉再原样恢复（做对照实验/交干净仓库） | 500 + 1001 行 | 可砍 |
| 18 | uninstall（清理托管文件） | `trellis uninstall` | 删除 managed dirs + 结构化配置 scrubber | `commands/uninstall.ts:162`；`utils/uninstall-scrubbers.ts`（476 行） | 干净卸载不伤用户自己的配置 | 300 + 476 + managed-removal 375 行 | 可砍 |
| 19 | 22 平台 configurators + 23 套模板 | init 时勾选平台 | `.claude/ .codex/ .cursor/ .pi/ .agents/ ...` 各平台文件 | `configurators/index.ts:210(configurePlatform)`；`configurators/shared.ts`（819 行）；`types/ai-tools.ts:181(AI_TOOLS)` 22 个平台 | 一套工作流适配所有主流 AI CLI | shared.ts 819 行 + 每平台配置器 0.5-8.8K | 可砍（只留 pi 一套，见 B-5） |
| 20 | 共享 Python hooks（4 个） | 平台 settings/hooks.json 注册 | `.claude/hooks/`、`.codex/hooks/` 等 | `templates/shared-hooks/index.ts:17-120`（分发表）；session-start.py 949 / inject-workflow-state.py 488 / inject-subagent-context.py 1216 / inject-shell-session-context.py 292 | 平台无关的上下文注入引擎 | 3,277 行 Python（多平台兼容占了近半） | **核心**（但 pi 上由 extension 承担，可砍成 JS/TS 版） |
| 21 | pi extension（原生工具+hook） | `.pi/extensions/trellis/index.ts`（settings.json 挂载） | 同左 | `templates/pi/extensions/trellis/index.ts.txt` 2124 行：`registerTool(trellis_subagent)` @1868、`session_start` @2028、`before_agent_start` @2004-2070（systemPrompt 注入）、`tool_call` 改写 bash 注入 TRELLIS_CONTEXT_ID @2036-2046、alt+o 快捷键 @1851 | pi 没有 SessionStart/UserPromptSubmit hook 体系，extension 补齐：启动注入、每轮状态、子代理派发（single/parallel/chain + 进度卡片 + JSONL 上下文） | 2124 行 | **核心参考**（nonllis 的 pi extension 就是它的简化版） |
| 22 | skills（5 个工作流 skill + 4 个 bundled skill） | `.agents/skills/`（跨平台）或平台 skills 目录 | `.agents/skills/{before-dev,brainstorm,break-loop,check,update-spec}/`、`trellis-{channel,meta,session-insight,spec-bootstrap}/` | `templates/common/skills/*.md`；bundled `templates/common/bundled-skills/*/SKILL.md` | 把"何时 brainstorm/何时写 spec/如何破 debug 循环"做成可发现指令 | 9 个 skill 合计 ~60KB md | **有用**（brainstorm/before-dev/update-spec/break-loop 值得留，channel/meta 可砍） |
| 23 | slash 命令（start/continue/finish-work） | 平台命令目录（pi: `.pi/prompts/`） | `.pi/prompts/trellis-{start,continue,finish-work}.md` | `templates/common/commands/{start,continue,finish-work}.md` | 无 hook 平台的拉取式启动/续接/收尾 | 3 个 md 共 ~8KB | **有用**（finish-work 是 journal 录入入口） |
| 24 | 任务生命周期 hooks + Linear 同步示例 | `.trellis/config.yaml` 的 `hooks: after_*` | shell 命令，TASK_JSON_PATH env | `templates/trellis/config.yaml:32-46`；示例 `templates/trellis/scripts/hooks/linear_sync.py:1-30` | 任务事件外挂（同步 Linear 等） | config 读取 + 243 行示例 | 可选（机制保留，示例删） |
| 25 | channel worker 运行时 agents | `trellis channel spawn --agent implement` | `.trellis/agents/{architect,plan,research,implement,check}.md`（provider: claude/codex） | `.trellis/agents/implement.md`（实际实例）；模板源在仓库 dogfood | channel spawn 的 worker 人格定义 | 5 个 md ~26KB | 可砍（随 channel 一起） |
| 26 | statusline（Claude Code） | `init --with-statusline` | `.claude/hooks/statusline.py` | `templates/claude/hooks/statusline.py:1-10` | 状态栏显示任务/模型/分支/额度 | 332 行 | 可选 |
| 27 | bootstrap / joiner 引导任务 | init 时自动建 `00-join-<dev>` 任务 | `.trellis/tasks/00-join-non/`（prd.md + task.json，实测存在） | `commands/init.ts:2014-2055`（三分支：creator/joiner/re-init） | 新人/新仓库第一条任务就是学工作流 | init.ts 内 ~150 行 | 可选（个人版可简化为 README） |
| 28 | 发布工程（双包发布/manifest 连续性/CI） | release scripts + publish.yml + husky pre-commit 跑全量测试 | packages/cli/scripts/*（release.js、release-preflight.js、create-manifest.js 等 8 个） | `scripts/release-preflight.js:1-30`；husky pre-commit（`pnpm test` + submodule 检查） | 保证 npm 双包版本一致、迁移清单不断链 | ~50KB scripts + CI | 可砍（nonllis 不发 npm） |

---

## B. 五大块深评

### B-1. mem（跨会话记忆检索）— 是什么 / 为何存在 / 砍掉的影响

**是什么**：`trellis mem` 把用户机器上各 AI CLI 已经落盘的原始会话记录当数据源：Claude Code `~/.claude/projects/`、Codex `~/.codex/sessions/`、Pi `~/.pi/agent/sessions/`（`packages/core/src/mem/adapters/pi.ts:1-15` 描述了 jsonl 树 + compaction 处理）、OpenCode/Devin/ZCode 的 sqlite（自带 1149 行零依赖 sqlite 只读实现 `mem/internal/sqlite-readonly.ts`）。core 侧做：对话清洗（剥掉 Trellis 自己的注入 tag，`mem/dialogue.ts:5-15`）、按 `task.py create|start` 边界切"brainstorm 窗口"（`mem/phase.ts:16-24,166`）、加权密度相关性排序（user 命中 ×3，`mem/search.ts:10-16`）。CLI 侧（`commands/mem.ts:1-17`）提供 list/search/context/extract/projects 五个子命令。

**为何存在**：skill `trellis-session-insight`（`templates/common/bundled-skills/trellis-session-insight/SKILL.md:5-9`）把它定位为"能力技能而非流程"——brainstorm 重跑风险、老 bug 复发、跨会话续接、决策找回时让 AI 自己查历史，不依赖用户记得。

**砍掉的影响**：失去"从过往会话里检索"的能力；替代方案是 pi 平台本身已有的会话文件（pi 的 session JSONL 是开放格式，`adapters/pi.ts` 只有 363 行，证明单平台 adapter 成本很低）+ 直接让 agent 用 grep 查 `~/.pi/agent/sessions/`。**若 nonllis 只要 pi + claude 两个 adapter，mem 可以从 6.6K 行裁到 ~800 行**（pi 363 + claude 281 + 共享 search/dialogue ~200）。风险点：各平台私有存储格式无稳定性承诺，升级即可能破坏（opencode 在 v0.6 已被标记 degraded，`trellis-meta SKILL.md:17`），这是长期维护税。

### B-2. channel（多 agent 协作 runtime）— 是什么 / 为何存在 / 砍掉的影响

**是什么**：本地多进程多 agent 协作运行时。核心抽象是**项目外的事件日志** `~/.trellis/channels/<project>/<channel>/events.jsonl`（`commands/channel/store/paths.ts:15`）。CLI 有 25 个子命令（`commands/channel/index.ts:44-935`）：create/send/wait/interrupt/spawn/run/rm/prune/list/messages/kill/post/forum/thread/rename/context/title + 两个内部命令。`spawn` 会起一个 worker 子进程（claude 或 codex，adapter `commands/channel/adapters/`），由 **supervisor**（`supervisor.ts:1-40`：stdout 泵、inbox watcher、SIGTERM 三段关停）桥接事件日志；带 OOM guard（`guard.ts` 19.1K）、空闲回收、worker 预算（config.yaml `channel.worker_guard`）。core/channel 提供 SDK（store/2402 行：事件 schema、seq、锁、投递、线程状态、worker 状态）。

**为何存在**：让不同 CLI（claude/codex）作为 peer 互相讨论、派工、评审；forum channel 当 issue board。它是 Trellis "channel-driven-subagent-dispatch" workflow 变体的基座。

**砍掉的影响**：单人在 pi 里干活，子代理需求已被 pi extension 的 `trellis_subagent` 工具（或用户自有的 acp_delegate）覆盖；channel 的独特价值是**跨 CLI 进程协作**和**worker 存活监管**，这两样个人工作流很少需要。这是 Trellis 里最大的一坨可砍代码：CLI 8.4K + core 4.5K + skill/docs ≈ **1.5 万行级**。砍掉后 workflow.md 的 channel-driven 变体、bundled-skill trellis-channel、`.trellis/agents/` 5 个 worker 定义、config.yaml channel 段全部连带删除。

### B-3. ablate / restore（可逆整卸）— 是什么 / 为何存在 / 砍掉的影响

**是什么**：把项目里所有 Trellis 托管面（managed dirs + `.trellis/`）整体移走，事务状态存**项目外**（env 指定根目录，`commands/ablate.ts:12-35`），每个文件记指纹（`expectedFileFingerprint`），restore 时逐文件精确恢复并处理冲突（`utils/ablation-store.ts` 1001 行：锁、事务状态机、回滚）。

**为何存在**：用户想临时"没有 Trellis"地跑对照（比如验证 AI 行为差异），或者把干净目录交给别人；和 uninstall 的区别是 ablate 可精确还原。

**砍掉的影响**：几乎为零。个人项目不需要"临时假装没装 nonllis"。uninstall 的 scrubber 逻辑（只删自己的字段）倒是写工具时值得借鉴的思想，但 476 行实现不需要带走。

### B-4. update / migrations（升级管线）— 是什么 / 为何存在 / 砍掉的影响

**是什么**：Trellis 是 npm 分发的、模板内嵌在 CLI 里的系统，所以需要：`.trellis/.version` 记项目用的模板版本（init.ts:1900 附近写入）；`.template-hashes.json` 记 init 时每个写入文件的 SHA256（LF 归一化，schema v2，`utils/template-hash.ts:1-50`），update 时三分类：未改→覆盖、用户改过→问/`.new`/跳；`migrations/manifests/*.json`（149 个）声明每个版本之间的改名/删除/config 注入（`migrations/index.ts:1-25`）；`update.ts` 2924 行串起版本比较、降级保护、Codex 遗留检测、孤儿 manifest 修剪、配置段插入（`applyConfigSectionsAdded`）等。

**为何存在**：Trellis 有外部用户群，模板随版本演进，必须无痛升级且不覆盖用户修改。

**砍掉的影响**：nonllis 若是"模板长在用户项目里 + 工具跟仓库走"的个人工具，没有"CLI 新版本 vs 项目旧模板"的错位问题——升级=git pull。**update/upgrade/manifests/template-hash/managed-paths 可以整条砍掉（合计 ~4,700 行 TS + 149 个 JSON + 418 行 hash）**，替代方案：nothing（首次 init 生成后，文件归 git 管）。注意坑：pi extension 是 init 写进 `.pi/extensions/trellis/index.ts` 的**拷贝**，没有 update 管线后，工具源码改了 extension 不会自动同步——nonllis 需要决定 extension 是"生成物"还是"手写维护文件"（建议后者，直接作为仓库源码的一部分）。

### B-5. 多平台 configurators（22 平台）— 是什么 / 为何存在 / 砍掉的影响

**是什么**：`types/ai-tools.ts:181` 的 `AI_TOOLS` 注册表 + 每平台一个 configurator 文件（`configurators/*.ts`）+ `shared.ts`（819 行：placeholder 替换、pull-based prelude、skill/命令解析、bundled-skills 分发）。每个 configurator 声明该平台写哪些文件（如 pi：`collectPiTemplates()` 写 `.pi/prompts/trellis-*.md` + `.agents/skills/*` + `.pi/agents/*.md` + `.pi/extensions/trellis/index.ts` + `.pi/settings.json`，`configurators/pi.ts:27-70`）。

**为何存在**：Trellis 的卖点就是"一套工作流，随处可用"。

**砍掉的影响**：nonllis 只留 pi（可选 claude/codex）后，这一整层（configurators 25 文件 + 23 个模板目录中的 20 个 + shared.ts 大半 + ai-tools 表 + registry-invariants 测试）都不需要。**保留思路：pi 一套"写文件清单"就够了——就是 `collectPiTemplates()` 那 40 行的逻辑 + `templates/pi/` 一个目录。** 若将来兼 Claude Code：加上 claude.ts（5.2K）+ shared-hooks 4 个 py + settings.json。`.agents/skills/` 这个"跨平台中性层"值得保留概念（pi/claude/codex 都认）。

---

## C. 三个必须回答的问题

### C-1. 从零实现"只面向 pi（可选兼 Claude Code/Codex）的个人版"：必须自己实现的核心机制清单

以下机制是 Trellis 价值的核心，**不能只参考，必须实现**（但都可以大幅简化）：

1. **每轮工作流状态注入**：pi 无原生 UserPromptSubmit hook，需要 extension 的 `before_agent_start` 钩子把当前任务状态/阶段提示注入 systemPrompt（Trellis 实现：`templates/pi/extensions/trellis/index.ts.txt:2004-2070`）。这是"AI 不漂移"的机制保证。
2. **SessionStart 上下文注入**：会话开始时注入身份/git/当前任务/规范索引五段式 `<current-state>...<ready>`（Python 版 `shared-hooks/session-start.py:870-914`；pi extension 版 `buildStartupContext` @1190-1213 + `session_start` 事件 @2028）。
3. **session-scoped active task 指针**：多窗口并行各干各的任务。Trellis 用 `.trellis/.runtime/sessions/<key>.json`（`common/active_task.py:253-267`）；pi 侧靠 extension 把 session id 变成 `TRELLIS_CONTEXT_ID` 注入每条 bash 命令（`index.ts.txt:2036-2046`）。**单人简化**：只支持 pi session_id 一种 key，855 行 → ~150 行。
4. **任务目录 + task.json 数据模型**：`tasks/<MM-DD-slug>/{task.json,prd.md,design.md,implement.md,implement.jsonl,check.jsonl,research/}` + 24 字段 schema（`core/src/task/schema.ts:14-62`）+ status 流转 planning→in_progress→review→completed（`core/src/task/phase.ts:5-31`）+ archive 归档。**这是可保留度最高的部分**：Python 的 `task_store.py` 可直接拿来删减。
5. **spec 系统 + 注入式规范**：`.trellis/spec/<pkg>/<layer>/index.md` 组织 + SessionStart 只注入索引路径（`session-start.py:893-905` "Available indexes (read on demand)"）、agent 按需读文件。**必须实现的是"索引注入、内容按需"这个模式**，文件组织可以简化。
6. **journal 记忆**：`add_session.py` 的核心行为——追加 journal-N.md + 更新 index.md 自动表格 + 可选 auto-commit（`add_session.py:1-80`）。单人版可砍幂等收敛/worktree 特判，保留"一条命令记一笔"。
7. **pi extension 骨架**：`registerTool`（子代理派发，若用 acp_delegate 可不要）、`session_start`、`before_agent_start`、`tool_call` bash 注入四个事件挂法（`index.ts.txt:1840-2124`）——这是 pi 平台补齐 hook 缺失的方式，必须自己持有。
8. **workflow.md 宪法文件**：Phase 划分 + `[workflow-state:*]` 面包屑块作为单一事实源（`templates/trellis/workflow.md:102-141` 契约 + inject hook 只解析不兜底 @inject-workflow-state.py:9-21）。机制必须保留（块结构 + 解析器），内容可按个人流程重写。

**可直接拿来改的（借鉴/移植）**：
- Python 运行时脚本整套目录结构（`templates/trellis/scripts/`）：task.py + common/task_store.py、paths.py、task_context.py、workflow_phase.py——单平台裁剪后预计 11,574 → ~3,500 行。
- spec 的 generic 模板（backend/frontend/guides 17 个 md.txt，`templates/markdown/spec/`）。
- 5 个工作流 skill 的文案（brainstorm/before-dev/check/update-spec/break-loop，`templates/common/skills/`）。
- start/continue/finish-work 三个 slash 命令（`templates/common/commands/`）。
- mem 的 pi adapter（363 行）+ search/dialogue 共享层，若要记忆检索。
- CLAUDE.md 行为准则（见 C-3）。

**应整体丢弃**：mem 其余 5 个 adapter + sqlite-readonly；channel 全部；ablate/restore/uninstall/upgrade；update + template-hash + 149 个 migration manifests + template-fetcher/registry；21 个平台的 configurators 与模板；monorepo 检测（project-detector.ts 759 行）；remote spec 市场；statusline；bootstrap/joiner 任务（改成一段 onboarding 文档）；linear_sync 示例；GitNexus 段落（AGENTS.md 里的第三方块）。

### C-2. 若走"fork Trellis 然后裁剪"路线

**要动的模块清单（估计工作量占比，按裁剪后剩余代码的百分比粗估）**：

| 模块 | 动作 | 占比（相对总裁剪工作量） |
|------|------|------|
| `packages/cli/src/templates/` 删 20/23 平台目录（保留 pi + trellis + common + markdown + shared-hooks） | 删目录 + 修各 index.ts 的 import | ~5%（机械但量大，模板间有交叉引用如 shared.ts 的分发表） |
| `configurators/` 删 20 个平台文件 + shared.ts 里多平台分支 | 删文件 + `ai-tools.ts` 收缩为 1-3 个平台 + `registry-invariants.test.ts` 重写 | ~10% |
| `commands/channel/*` + `core/src/channel` 整删 | 删 + cli/index.ts 去注册 + config.yaml channel 段 + bundled-skills/trellis-channel | ~3% |
| `commands/{update,upgrade,ablate,uninstall}.ts` + `utils/{template-hash,ablation-store,template-fetcher,managed-removal,uninstall-scrubbers,manifest-prune,registry-config,proxy,workflow-resolver}.ts` + `migrations/` | 整删；init.ts 里 initializeHashes/writeSpecRegistryConfig/remote-template 流程摘除 | ~15%（init.ts 2079 行里近半流程是模板市场/reinit/hash，摘除要小心） |
| `core/src/mem/adapters/` 留 pi(+claude) 删其余 | 删 + platforms.ts 表收缩 + mem.ts 平台参数校验收缩 | ~5% |
| Python scripts 多平台探测砍削：active_task.py 的 21 平台 env 表、cli_adapter.py 950 行 18 平台分支、session-start/inject-* 的 Windows/多平台兼容 | 逐文件删分支 | ~20%（**最大隐性工作量**：这些行数是"兼容性泥巴"，和逻辑缠在一起，删错就破坏 dogfood 一致性） |
| 测试改造：51,250 行中大量参数化覆盖 22 平台（platforms.test.ts 1710、pi.test.ts 1577、opencode.test.ts 1622、regression.test.ts 12456…） | 删平台用例 + 把 dogfood 一致性断言（模板 ↔ .trellis 双写同步）改成单平台 | ~30%（**占比最大**：regression.test.ts 是 Trellis 质量基石，裁剪后要重建一套小的） |
| workflow.md / spec / skills 文案去多平台化 | workflow.md 含平台 marker 语法 `[Claude Code, ...]`（workflow_phase.py:7-15 的 filter_platform），要决定是保留语法还是删 | ~5% |
| 双包→单包：core 并入或保留子路径导出 | package.json、release 脚本删 | ~2% |
| AGPL 合规（见下） | LICENSE 保留 + 声明衍生 | ~0%（法律动作） |

**坑**：
1. **update/manifest/template-hash 耦合**：init.ts 的 `initializeHashes`（init.ts:423）、workflow 命令的 hash 所有权约定（workflow.ts:4-10）、update 的分类逻辑三方耦合；只删 update 不删 init 里的 hash 写入会留下死状态文件。建议一次性把"版本追踪"整条线拔干净。
2. **dogfood 双写同步**：Trellis 仓库自己的 `.trellis/scripts/` 与 `packages/cli/src/templates/trellis/scripts/` 必须逐字节一致（spec/cli/backend/script-conventions.md 与 filesystem-safety.md 的 dogfood twin sync 约定，`.trellis/spec/cli/backend/index.md:29`）。fork 后 dogfood 目录要同步重生成，否则测试全红。
3. **测试对多平台的参数化覆盖**：如上，~30% 工作量在测试；且 `marketplace` submodule 被测试和 husky pre-commit 依赖（pre-commit 里 `git submodule update --init marketplace`），裁剪后要解除。
4. **AGPL-3.0**：LICENSE 为 GNU Affero v3（LICENSE:1）。个人本地使用/修改无义务公开（AGPL 的网络条款针对"对外提供网络服务"），但**一旦把 nonllis 分发或作为服务提供给他人，必须以同许可证开源且保留版权声明**；非商业个人项目通常可接受，但要意识到衍生作品无法改闭源。从零重写（只借鉴思想/文件格式）则不受约束——这是从零路线的一个实际优势。
5. **pi extension 是生成物**：`templates/pi/extensions/trellis/index.ts.txt` 以 `.txt` 后缀参与模板拷贝（`templates/pi/index.ts:19`），fork 裁剪后它仍按模板分发；想直接改行为要同时改模板和已装项目里的拷贝。
6. **Python 依赖**：Trellis 运行时是 Python 脚本（init 强制 ≥3.9，init.ts:87-118）。砍平台不砍语言的话 nonllis 仍要 Python；若想去 Python 化需把 task/journal/ctx 脚本移植成 Node（额外 ~15% 工作量，但换来零语言依赖）——**未核实** pi 用户环境 Python 占比，属用户决策项。

### C-3. Trellis 自带 AGENTS.md / CLAUDE.md / CONTRIBUTING 的参考方式

- **CLAUDE.md（5.0K）**：四条行为准则——Think Before Coding / Simplicity First / Surgical Changes / Goal-Driven Execution（CLAUDE.md:5-58）。**通用于任何项目、与 Trellis 功能无关，nonllis 可以直接采纳为生成的 CLAUDE.md/AGENTS.md 内容**（或并入 workflow.md 的 Core Principles）。Trellis 生成给用户项目的 AGENTS.md（`templates/markdown/agents.md` 1.0K → 实例 AGENTS.md:1-18）只是一个"指向 .trellis/ 各目录 + 优先用平台命令"的路标块，用 `<!-- TRELLIS:START/END -->` 包裹以便更新时保护用户内容——**这个"标记块保护用户编辑"的手法值得 nonllis 沿用**。
- **CONTRIBUTING.md（3.9K）**：标准贡献指南 + 开发环境（Node 18+/pnpm/Python 3）。对个人项目无直接价值；但其 **`.trellis/spec/` 才是真正的工程约定载体**：cli/backend 下 22 篇（index.md 索引，每篇 Done 状态、Pre-Development Checklist 路由，`.trellis/spec/cli/backend/index.md:9-40`）——包括 filesystem-safety（原子写/路径校验/破坏性操作门禁）、error-handling、quality-guidelines、workflow-state-contract。**nonllis 应参考的不是 CONTRIBUTING 而是"项目用 Trellis 管理 Trellis"这个 dogfood 模式**：给 nonllis 自己建 spec/，把实现约定（如"task.json 字段顺序固定""journal 幂等指纹"）写成规范文件，再用自己的工具管理自己的开发。
- **AGENTS.md 全局偏好**（用户 ~/.pi/agent/AGENTS.md）：nonllis 生成的 AGENTS.md 应兼容用户已有全局偏好（中文回复、acp_delegate 映射等），即**项目级 AGENTS.md 不要覆盖全局行为约定，只加工作流路由**。

---

## D. 裁剪决策清单（19 项，可独立决策）

| # | 能力项 | 砍掉失去什么 | 保留代价 | 替代方案 | 初判 |
|---|--------|------------|----------|----------|------|
| 1 | channel 多 agent runtime | 跨 CLI 进程协作/worker 监管/forum | CLI 8.4K+core 4.5K 行+skill+5 个 worker agents+config 段 | pi extension subagent / acp_delegate | **砍** |
| 2 | mem 的 5 个非核心平台 adapter | devin/grok/zcode/opencode/codex 会话检索 | ~2,700 行 + 私有格式跟随风险 | 只留 pi(+claude) adapter | **砍**（留 1-2 个） |
| 3 | mem 整体 | "上次怎么解的"检索 | ~6.6K 行 | agent 直接 grep `~/.pi/agent/sessions/` | **可选**（pi adapter 便宜，倾向留 pi 版） |
| 4 | update 升级管线 | 无痛升级已装模板 | 2,924 行 + 149 manifests + hash 418 行 | 文件归 git 管，升级=pull | **砍** |
| 5 | template-hash 修改检测 | update 时区分用户修改 | 418 行（随 update 一起） | 无 | **砍** |
| 6 | migration manifests 机制 | 老版本文件改名/删除 | 149 JSON + index 6.8K | 无（无版本跨度） | **砍** |
| 7 | 远程 spec/workflow 市场（template-fetcher + registry-config） | 套用社区模板 | 1,396+185+394 行 | 手动拷贝 | **砍** |
| 8 | ablate/restore | 可逆整卸实验 | 1,501 行 | git branch / 手动 | **砍** |
| 9 | uninstall + scrubbers | 干净卸载 | 776 行 | rm -rf + git checkout | **砍** |
| 10 | upgrade CLI 自升级 | 全局包升级 | 148 行 | npm i -g | **砍** |
| 11 | 21 个非 pi 平台 configurators + 模板 | 其他 CLI 可用性 | shared.ts 大半 + 20 目录 | 需要时按 pi 模式加 | **砍**（pi 必留；claude 可选留） |
| 12 | monorepo 检测/多包 spec | monorepo 支持 | project-detector 759 行 + init 分支 | 手动多目录 | **可选**（个人 monorepo 若有再留精简版） |
| 13 | developer identity 多开发者 | 团队工作区隔离 | developer.py 192 行 + init 询问流程 | 写死单人 | **砍**（保留 .developer 文件概念，值 10 行） |
| 14 | bootstrap/joiner 引导任务 | 新人 onboarding 任务 | init.ts 三分支 ~150 行 | onboarding 文档 | **砍** |
| 15 | statusline | Claude 状态栏 | 332 行 | 平台自带 | **可选** |
| 16 | task.py 冗余命令（rename/create-pr/worktree/linear hooks） | 改名/PR/外部同步 | task_store.py 内 ~800 行 | 手动 git/mv | **砍**（保留 create/start/current/finish/archive/list/add-context/validate） |
| 17 | journal 幂等收敛/safe_commit 复杂度 | 断电安全/敏感路径防护 | add_session.py 1545 行里的 ~800 行 | 简单 append + git add 明确路径 | **简化保留**（保留 journal 本体） |
| 18 | workflow 模板变体（tdd/channel-driven） | 流程变体切换 | workflow-resolver 394 + workflow.ts 317 | 单一 workflow.md | **砍** |
| 19 | Python 运行时语言 | — | 全部脚本需 Python≥3.9 | 移植 Node（~15% 额外工作量）或保留 | **待用户决策** |

---

## E. 关键调用链速查

**会话启动（pi 平台）**：
```
pi 启动 → .pi/settings.json extensions 加载 (templates/pi/settings.json:2-6)
  → extension session_start 事件 (index.ts.txt:2028) → 通知 + key 绑定
  → before_agent_start (index.ts.txt:2004-2070)：systemPrompt += buildStartupContext(<session-context>+overview+workflow) + buildContext(task)
  → buildContext 读 .trellis/.runtime/sessions/<key>.json → task 目录 → implement.jsonl + prd/design (index.ts.txt:1207-1240)
```

**任务生命周期**：
```
/trellis:finish-work 或 skill → task.py archive (task_store.py:1257) → status=completed + 移入 tasks/archive/<YYYY-MM>/ + 清 session 指针
add_session.py → journal-N.md 追加(2000 行轮转 config.py:108) + index.md @@@auto 表格 + auto-commit(safe_commit.py)
```

**每轮面包屑（claude 平台，pi 由 extension 等价实现）**：
```
UserPromptSubmit → inject-workflow-state.py (shared-hooks/, 488 行)
  → resolve_active_task (common/active_task.py) → task.status
  → 从 workflow.md 提取 [workflow-state:STATUS] 块 (workflow_phase.py) → stdout → 平台并入上下文
```

---

## F. 待确认（未核实项）

1. workflow 模板变体 `tdd` / `channel-driven-subagent-dispatch` 的正文内容在 marketplace submodule（未 checkout），仅确认 native bundled 存在（workflow-resolver.ts:92-105）。
2. `trellis channel spawn` 对 opencode/gemini provider 的支持程度：adapters 目录只有 claude.ts/codex.ts（`commands/channel/adapters/`），注释说"future: opencode, gemini"（adapters/index.ts:4）——即当前仅两 provider，**已核实**。
3. init --help 全文：来自 cli/index.ts:57-138 的选项注册，已覆盖；交互流程细节（statusline opt-in 提问、monorepo 每包模板选择）见 init.ts:985-1103、1310-1390。
4. Python 移植 Node 的工作量估计（C-2 坑 6）为推测，无实测依据。
5. AGPL 对"个人使用"的边界解读为常识性概述，非法律意见。
