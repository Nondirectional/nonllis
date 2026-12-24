# P4 能力组合与写入边界

## 用户可见行为

项目识别沿用 `findRoot`。已有 `.nonllis/spec/index.md` 的仓库可以只读接入，无须创建任务目录或日志。未初始化时保留项目外代理协作，不自动创建目录。

| 项目内 Workflow | Delegate | 用户得到的能力 |
|---|---|---|
| off | off | Core 只读上下文 |
| off | review | Core，可按要求独立只读评审，无日常派发 |
| off | on | Core，按原权限协作，无任务仪式 |
| on | off | Core 与正式工作流，按原单模型规则验证 |
| on | review | Core 与正式工作流，达到门槛必须独立评审 |
| on | on | 完整工作流与协作，未配置时沿用此组合 |

`nonllis workflow off codex` 仅影响当前用户的 Codex，作用于该宿主的所有项目。要在该宿主仅用 Core，再执行 `nonllis delegate off codex`。恢复时按原值分别设置。关闭 Workflow 从不改动 Delegate 偏好。无需为 Core 增加第三个开关或安装其他包。

## 解析与切换

- CLI 复用 `cli/delegate.ts:20–96` 的安全写入和双宿主预检、复核、回滚策略。宿主用户目录只增加 `nonllis-workflow.disabled`，内容为 `nonllis workflow off` 加换行。缺省或恢复 on 时无标记。损坏、重名、链接或读取失败时给出路径和修复办法，拒绝覆盖及流程写入。Delegate 自身的异常继续按 P0 处理。
- CLI status 只读报告宿主偏好和来源。项目内状态另列 Core 根、Workflow 实效、项目覆盖、Delegate 模式及限制。首轮、恢复、压缩和显式状态请求能查到，避免每轮重复长说明。
- 切换后新会话生效。旧会话不得沿用缓存权限写入。调用前核对最新设置，权限收紧立即拒写，无法确认会话与当前设置一致时提示重新开会话。恢复 on 不执行积压操作。
- Pi 和 Codex 共享同一份判定。先校验宿主身份、目录、会话和客户线，再组合只读视图、工作流状态与派发规则。Codex 保留 `codex/hooks.ts:24–31` 的宿主轮次记录和 `codex/mcp.ts:38–44` 的验证。该记录在宿主数据目录，项目只读要求覆盖项目内的 `.nonllis/RUNTIME`。

## 工具和提示

| Workflow 关闭时的入口 | 处理 |
|---|---|
| 状态、规范与已有任务 | 读取当前会话快照及 `nonllis_task status`。新会话只按名称核对原 PRD、任务、客户线及工作树，存在歧义时停止，不写入接管指针 |
| 仓库和客户线 | 允许 `nonllis_line list/current` 和 `nonllis_worktree status`。拒绝 use、clear 及工作树变更 |
| 任务、日志、初始化 | 拒绝任务其余动作、日志工具、Pi 手动日志和宿主内的 `nonllis_init`。显式终端命令 `nonllis init` 仍是独立的项目管理操作，不由框架自动调用 |
| 核心技能与旧名 | 状态入口仍可读。其他入口按能力提示如何恢复，禁止通过旧名加载写入步骤或用 shell 代行被拒绝的流程 |
| Delegate | 保留角色、模型偏好、项目外行为和原生宿主权限。review 不启动日常派发。任务受限或路径不明时禁止委派代写 |

读取任务避开可能清理过期指针的 current 和 list。检查所有入口，包括 `extensions/nonllis/tools.ts:195–197` 的提前返回和 `extensions/nonllis/index.ts:241` 的手动命令。共享执行入口按动作放行只读调用，未知动作默认拒绝。P1 已验证工具发现存在限制，静态技能或工具名可见不代表允许执行。测试应直接调用并核对落盘结果。

## 项目约束和恢复

- 仅关闭包内流程。保留 `.nonllis/workflow.md`、`.nonllis/workflow.local.md`、AGENTS.md 及宿主要求。新初始化的托管说明标明适用条件。旧版托管块可能要求先建任务，见 `extensions/nonllis/init.ts:55–64`。发现强制要求与当前能力冲突时展示来源并停止相关改动，提示恢复 Workflow，禁止静默改写旧文件。
- 遇到正式任务或收尾中断时，保留状态、审批边界及恢复路径。项目外或其他窗口的任务不能自动收养。恢复后核对原 PRD 和客户线，按名接续。收尾中断走已有恢复记录与原 close 重试路径。切换本身不作为审批或评审证据。
- 权限检查覆盖 nonllis 管理的动作。项目规则和任意 shell 操作仍受宿主与用户约束。验证分别记录框架实际拒写和提示中的约束。

## 对照方法

隔离 HOME、宿主目录与临时 Git 仓库。用相同版本的探针、相同路径长度、固定响应和同题，先比较 P3 与 P4 在 review 下的默认工作流。另固定 Delegate 比较 Workflow 开关的只读请求。现有 `bench/context-probe.mjs:16–45` 假定有工作流和五个工具，新增只读场景应单独断言，保留原断言。报告新增读取与完整请求，不推算真实费用。
