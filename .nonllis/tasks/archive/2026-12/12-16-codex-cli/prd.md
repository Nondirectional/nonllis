# 让 pi 与 Codex CLI 共享 nonllis 工作流

Tier: large

## Goal

在已有 `.nonllis/` 项目中，用户可以从 pi 切换到本地 Codex CLI，继续指定任务，再回到 pi 检查和收尾。整个过程只维护一份任务、规范和日志。

## Requirements

- **本地安装**　首版以本机 Codex CLI `0.172.0` 为验收版本。同仓构建可安装、可移除的本地插件，包含 Hooks、stdio MCP、Skills 和运行资源。安装后无需额外运行 pi。写明安装、信任、验证和卸载步骤。现有项目无需迁移或重新 init。
- **会话状态**　启动、恢复、压缩后提供项目摘要。每次用户输入时重读状态，保留任务档位、代码根、worktree 环境、规范路由、项目覆盖和警告。新快照应明确取代历史状态。未初始化时不注入，仍可调用 init。依据为 `extensions/nonllis/index.ts:100-157,457-503`。
- **操作一致**　两端共用 `nonllis_init`、`nonllis_task`、`nonllis_journal`、`nonllis_worktree` 的业务逻辑。保留参数、拒写条件和旧数据，包括未知字段、提交计划、客户线、跨仓提交校验以及主工作树收尾约束。见 `extensions/nonllis/tasks.ts:107-168,204-235`。
- **显式接续**　涉及 Codex 的新窗口不能自动认领其他会话的任务。用户指定任务后，可读取原规划，获批后按名称启动。已开始任务按名称接管，保留原分支并提示共同持有。恢复原线程继续原任务，分叉独立。身份或工作区有冲突时拒绝写入。见 `extensions/nonllis/pointers.ts:152-168`、`extensions/nonllis/tasks.ts:850-1053`。
- **工作流一致**　保留四个工作流技能和初始化、开始、状态、收尾、记日志五种操作入口。Codex 使用本地能力完成执行与评审，不要求安装 `acp_delegate`。保留 PRD 审批、任务分级、独立评审条件、提交授权和归档规则。pi 的既有命令继续有效。

## Acceptance Criteria

- [x] 在隔离的 `CODEX_HOME` 中安装构建产物，脱离源码目录加载，确认技能、两个 Hook 和四个工具可用。卸载后项目文件不变，pi 仍可使用。
- [x] 空目录无状态注入。Codex 初始化后下一轮可识别项目。临时仓中完成建任务、PRD 校验、启动、工作提交、归档、日志和收尾，pi 能读回结果。空 PRD 和无效提交 ID 均被拒绝。
- [x] pi 规划 → Codex 读同一 PRD 并在获批后启动 → pi 接回进行中任务，反向也通过。旧字段、未知字段、分支和提交计划按既有契约保留，无重复任务目录。
- [x] 两个独立线程以及 pi 与 Codex 并行时，镜像不会使另一窗口显示可开发或隐式写错任务。覆盖接管、finish、归档、恢复和分叉。缺少可信身份、目录或客户线冲突时，拒绝请求且项目零写入。
- [x] 本机 CLI 实测新状态进入模型请求。覆盖历史状态仍在、项目覆盖、压缩事件、坏配置和未信任 Hook。默认 Codex 提示不引导调用 pi 专属工具。子代理不可用时说明受限步骤，不能虚报独立评审。
- [x] 临时 worktree 验证 up 后代码根、merge 后指针、非主工作树归档和日志拒写。多仓夹具验证客户线、成员仓分支、规范路由和跨仓日志。
- [x] `npm run typecheck`、`npm test`、插件构建和本机 CLI 集成验证通过。pi 原有注入快照及未初始化、旧镜像和纯 pi 多窗行为保持兼容。

## Plan

以下按依赖顺序执行。每项最多 45 分钟，测试随实现落地。`build:codex`、`test:codex` 和 `codex-*` 测试为拟新增入口。

| 步骤 | 工作与验证 | 分钟 |
|---|---|---:|
| 1 | 核对未提交目录，获取并仅快进到已核对的 `1a89663`。`git rev-parse HEAD`、`git status --short`、`npm run typecheck && npm test` | 25 |
| 2 | 将临时 CLI 探测固化为隔离测试，覆盖线程、上下文、工作目录和环境。`npm run test:codex -- probe` | 40 |
| 3 | 抽出无 pi 依赖的工作区解析和注入编排，保留 pi 事件入口。`npm test -- index context workspace` | 40 |
| 4 | 共享四个操作的参数契约及执行入口。`npm test -- index init codex-contract` | 40 |
| 5 | 实现 Codex 线程映射、目录核验和 Git 执行器。`npm test -- codex-session codex-exec index` | 40 |
| 6 | 处理跨宿主镜像归属、显式接管和默认写入目标。`npm test -- codex-handoff tasks context journal worktree` | 45 |
| 7 | 接入启动和用户输入 Hook，处理上下文重复与降级。`npm test -- codex-hooks workflow` | 40 |
| 8 | 接入 stdio MCP 与初始化、任务服务。`npm test -- codex-mcp init tasks` | 40 |
| 9 | 接通 journal 和 worktree，验证成员仓、客户线与路径守卫。`npm test -- codex-mcp journal worktree-poly` | 40 |
| 10 | 适配技能、工作流、入口文案与评审流程。`npm test -- docs workflow codex-skills` | 40 |
| 11 | 构建自包含插件，编写安装和卸载文档。`npm run build:codex && npm run test:codex -- install` | 45 |
| 12 | 临时仓双向接续和全流程验收。`npm run test:codex && npm run typecheck && npm test`，独立评审并复验修正 | 45 |

## Decisions

- 本地 `1deee3b` 落后远端和 pi 安装版本 29 个提交。以上行号以 `1a89663` 为准。批准后再快进，只使用已提交内容，保护本地两个未跟踪任务目录。见 [探测记录](research/codex-cli.md)。
- 首版只支持本地 CLI。暂不发布公共插件、不支持其他宿主、不做并发编辑锁、不改变纯 pi 镜像规则，保留 `12-12-borrowed-pointer` 独立任务。旧 pi 安装未升级时无法享受跨宿主误认保护。
- 计划 1 笔工作提交和 1 笔归档收尾提交。工作提交带 `Task: 12-16-codex-cli`，不推送。用户批准 PRD 和提交计划后才开始实施。
