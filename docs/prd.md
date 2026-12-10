# nonllis PRD

> 状态：v0.1 需求定稿（D1–D5 已确认）。本文只写需求、约束、验收标准；技术设计见 `docs/design.md`。
> 蓝本调研：`docs/research/`（trellis-features / pi-platform-and-env / workflow-and-data-models）。

## 1. 目标

以 Trellis 为蓝本，做一个**只服务一个人、只跑在 pi coding agent 里**的工程工作流工具。

保留 Trellis 被验证有效的内核——每轮状态注入、任务目录、spec 索引、journal 记忆、workflow.md 单一事实源——砍掉为"多用户群体"付出的全部架构成本：22 个平台、发布升级管线、多 agent 运行时、跨平台会话检索、团队协作字段。

### 1.1 一句话

**一个全局 pi package + 每个项目一个 `.nonllis/` 数据目录**，把"现在该干嘛"每轮压进上下文，让任务、规范、日志都以文件形式留在仓库里。

### 1.2 非目标

- 不支持 pi 以外的任何 AI 编码平台
- 不发布到 npm，不写 CLI 二进制
- 不做多用户、多开发者、团队协作
- 不做跨进程多 agent 通信
- 不做跨平台会话历史检索（v0.1）
- 不兼容 Trellis 的 `.trellis/` 数据

## 2. 已确认决策

| # | 决策 | 结论 |
|---|---|---|
| Q1 | 任务存储 | **本地文件目录** `.nonllis/tasks/`，extension 直接读写 |
| Q2 | 实施语言 | **TypeScript 单语言**，零 Python 依赖 |
| Q3 | 每轮注入强度 | **Trellis 式强注入**：面包屑 + 当前任务状态每轮进 systemPrompt |
| Q4 | 兼容范围 | **只做 pi** |
| D1 | 安装形态 | **全局 pi package**，本地路径安装（`pi install ~/Projects/nonllis`），项目侧只留 `.nonllis/` 数据目录；`.nonllis/` 不存在时扩展完全静默 |
| D2 | 建任务门禁 | **去掉确认**，改为硬规则"改文件前必须 create"；只保留 start 与 commit 两道确认 |
| D3 | 规划产物 | **prd.md 必有**；design.md 可选（触发：新接口 / 数据结构变更 / 跨 ≥3 模块取舍）；**implement.md 砍**；research/ 可选保留 |
| D4 | workflow.md 位置 | **package 内置默认**；项目可用 `.nonllis/workflow.md` 整体覆盖、`.nonllis/workflow.local.md` 追加项目特例；init 不复制 workflow |
| D5 | journal 与记忆 | **journal 保留 Trellis 原结构**（journal-N.md 2000 行轮转 + index.md 三个 @@@auto 区块 + 原条目模板），去掉多开发者层级与 auto-commit；**mem 砍**；条目模板加可选 Decisions 节 |

## 3. 能力清单

### 3.1 注入层（extension，唯一必须写的代码）

| 能力 | 需求 |
|---|---|
| 激活条件 | cwd 向上查找 `.nonllis/` 目录；找不到则本会话不注入任何内容、不注册任何工具 |
| 每轮状态注入 | `before_agent_start` 时把 `[workflow-state:<status>]` 面包屑 + 当前任务概要写入 systemPrompt（优先用 `systemPromptOptions.sections`，由 pi 自动 diff）；status 取值 `no_task` / `planning` / `in_progress` |
| 会话开始注入 | 同一事件内，新 session 首轮追加：当前任务（含产物清单）、git 分支与脏文件数、spec 索引路径、journal 位置与行数 |
| workflow 解析 | 读 workflow.md 的 `[workflow-state:STATUS]...[/workflow-state:STATUS]` 块；标签正则 `[A-Za-z0-9_-]+`；缺标签时可见报错，**不做静默兜底** |
| 项目覆盖 | `.nonllis/workflow.md` 存在则整体替换默认；`.nonllis/workflow.local.md` 存在则作为一段追加 |
| 注入稳定性 | 每轮 `before_agent_start` **重新赋值**完整 section 文本（`sections` 每轮从空开始，见 design-notes F1）；文本内容由当前状态决定，状态不变则文本不变，diff 与前缀缓存由 pi 负责；section 值写裸内容，不自带 XML 标签（F3） |

### 3.2 任务系统（extension 注册 tool）

| 能力 | 需求 |
|---|---|
| `nonllis_task` tool | action：`create` / `start` / `finish` / `archive` / `list` / `current` |
| create | 建 `.nonllis/tasks/MM-DD-slug/`，写 task.json（status=planning）与 prd.md 模板，设 active 指针；不弹确认 |
| start | 校验 prd.md 非模板空壳（Requirements / Acceptance Criteria 各至少一条顶层非占位 `- ` 列表项，标题允许尾随后缀）；status → in_progress；记 branch；设 active 指针 |
| finish | 清 active 指针（status 不变） |
| archive | status → completed，写 completed_at，移入 `tasks/archive/YYYY-MM/`，清指向它的 active 指针 |
| list / current | 列任务（含状态）/ 显示当前任务及来源 |
| 数据模型 | task.json 固定 8 字段：`name` `title` `status` `created_at` `completed_at` `branch` `parent` `notes`（字段顺序固定，见 design） |
| 任务目录 | `task.json` + `prd.md` + `design.md`（可选）+ `research/`（可选） |
| active 指针 | `.nonllis/RUNTIME/active-task`，内容为任务目录名；单会话单指针（多窗口并行不在 v0.1 范围） |
| 归档目录 | `.nonllis/tasks/archive/YYYY-MM/MM-DD-slug/` |

### 3.3 工作流定义（workflow.md，目标 ≤150 行）

- 三阶段：**Plan → Execute → Finish**
- 内容只含：Core Principles、Phase Index、三个 `[workflow-state:*]` 块、门禁规则、子代理派发契约
- **不含**：每步 walkthrough、`--mode phase --step X.Y` 机制、平台条件块语法
- 门禁两道：
  - **start 门禁**：prd.md 写好后必须用户确认才能 `start`
  - **commit 门禁**：提交前给出批量 commit 计划，一次性确认；禁 amend、禁 push
- 硬规则：会改动仓库文件的回合必须先 `create` 任务；纯问答/查询/只读调研不建任务；用户明说"不建任务"则本轮跳过
- 子代理契约：research→researcher、implement→worker、check→reviewer（acp_delegate）；派发参数首行 `Active task: <path>`，附 prd/design/spec 路径；worker 禁 commit/push/merge；不得嵌套派发

### 3.4 skills（随 package 全局加载）

| skill | 去留 | 改动 |
|---|---|---|
| brainstorm | 留 | 一次一问；能查代码就不问；答题即更新 prd.md；触发条件满足时写 design.md |
| before-dev | 留 | 读 prd/design → spec/index.md → 相关规范文件；非平凡任务先声明变更边界 |
| check | 留 | 五类清单（代码/测试/spec 同步/scope 纪律/跨层）；执行者为 reviewer |
| update-spec | 留 | 吸收 break-loop 的"反复修同一 bug"触发场景 |
| start / continue / finish-work | → prompts | `/nonllis-start`、`/nonllis-finish`、`/nonllis-status`、`/nonllis-init` |
| meta / channel / spec-bootstrap / session-insight / break-loop | 砍 | — |

skill description 注明"仅当项目存在 `.nonllis/` 时使用"。

### 3.5 spec 与 journal

- `.nonllis/spec/index.md`：保留 Pre-Development Checklist + Quality Check 双段结构；其它规范文件按需增加
- 会话开始只注入 spec 索引路径，不注入正文（"索引注入、内容按需"）
- journal 结构见 D5：`.nonllis/workspace/non/{index.md, journal-N.md}`；条目模板 Session N / Date / Task / Branch / Summary / **Decisions（可选）** / Git Commits / Testing / Status / Next Steps；2000 行轮转
- journal 录入由 `/nonllis-finish` 触发，commit OID 必须能在本地解析出 subject，否则报错不写占位

### 3.6 初始化

- `/nonllis-init` prompt：在当前项目生成 `.nonllis/` 骨架（workflow 可选覆盖文件不生成、spec/index.md 模板、tasks/、workspace/non/index.md + journal-1.md、RUNTIME/）
- 在项目 `AGENTS.md` 中插入或更新 `<!-- NONLLIS:START -->…<!-- NONLLIS:END -->` 标记块（路标：指向 workflow/spec/tasks/workspace），块外内容不动
- 不写 `.pi/settings.json`，不复制 extension

## 4. 闭环

```
/nonllis init                      → .nonllis/ 骨架 + AGENTS.md 标记块
"帮我做 X"                          → 面包屑 no_task：改文件前先 create
nonllis_task create                 → planning，prd.md 自动建
brainstorm → 写 prd.md → 用户确认    → nonllis_task start → in_progress
acp_delegate(worker) 带路径派发      → 改代码
acp_delegate(reviewer)              → 检查修复
/nonllis finish                     → commit 计划确认 → archive → journal 追加 → no_task
```

确认次数：**2**（start、commit）。

## 5. 裁剪清单

### 5.1 砍掉

channel 多 agent runtime；mem 全模块（7 adapter + sqlite + 5 子命令）；update / upgrade / template-hash / 149 migration manifests / managed-paths；远程模板市场（template-fetcher / registry-config）；ablate / restore；uninstall / scrubbers；workflow 变体切换；21 个非 pi 平台 configurator 与模板；bootstrap / joiner 引导任务；statusline；Linear hooks；developer identity；task.py 的 rename / create-pr / worktree / set-scope / set-priority / add-subtask；journal 幂等指纹与 safe_commit；worktree 并行处理；trellis-meta / channel / spec-bootstrap / session-insight skill；Python 运行时。

### 5.2 简化保留

| 项 | Trellis | nonllis |
|---|---|---|
| task.json | 24 字段 | 8 字段 |
| 规划产物 | prd + design + implement + 2 jsonl | prd + design（可选） |
| active 指针 | session 维度 + 21 平台 key 解析链 + shell ticket | 单文件 |
| workflow.md | 721 行，含 walkthrough 与平台块 | ≤150 行，三阶段 + 三状态块 |
| 注入 hook | Python 3,277 行 + pi ext 2,124 行 | 单 extension 7 模块，实际 ~2,000 行（含 init/journal 的 tool 与命令） |
| 子代理 | trellis_subagent 自实现 spawn | acp_delegate |
| journal | add_session.py 1,545 行 + safe_commit | TS ~600 行（含 `/nonllis-journal` 命令解析） |

## 6. 验收标准

1. 在含 `.nonllis/` 的项目启动 pi，首轮系统提示包含会话开始注入段；无 `.nonllis/` 的项目启动 pi，无任何注入、无 `nonllis_task` 工具
2. 任务状态在 `no_task → planning → in_progress → no_task` 任意切换后，下一轮注入的面包屑随之变化；状态不变时注入文本字节不变
3. `workflow.md` 删掉任一 `[workflow-state:*]` 块后，下一轮注入出现可见的缺标签提示
4. `.nonllis/workflow.md` 与 `workflow.local.md` 分别生效（整体替换 / 追加）
5. `nonllis_task` 六个 action 全部可用，task.json 字段与顺序符合 design，归档后目录出现在 `archive/YYYY-MM/`
6. `/nonllis-init` 生成的骨架可被扩展立即识别；重复执行不破坏已有任务与 journal
7. `/nonllis-finish` 一次完成：commit 计划确认 → archive → journal 追加 → index.md 三个区块更新；journal 超 2000 行时正确轮转
8. 全部代码为 TypeScript，运行时无 Python 依赖；`/reload` 后扩展可热加载
9. 4 个 skill 与 4 个 prompt 在未 init 的项目里可见，但 description 明示仅在 `.nonllis/` 存在时使用

## 7. pi 行为验证结果（已完成，详见 `docs/design-notes.md`）

| 行为 | 结论 |
|---|---|
| `sections` diff 在 compact / resume / `/new` 后保持 | ✅ 保持；compact 后模型仍看到段落 |
| `/new` 后 `before_agent_start` 重新触发首轮注入 | ✅ 触发；扩展内首轮标记需按 `session_start` 重置 |
| `before_agent_start` 内同步读本地文件耗时 | ✅ 0.03–0.9 ms，可忽略 |
| 本地路径 package `/reload` 重载源码 | ✅ 生效 |

附带发现：`sections` 每轮从空开始必须每轮重设（F1）；diff 落盘为独立 system 消息、只含变化项（F2）；section 值不自带标签（F3）。
