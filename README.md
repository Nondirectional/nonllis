# nonllis

在 Pi、Codex CLI 和 omp 之间共享任务、工程规范、工作树、日志和五个子代理角色。在没有 `.nonllis/` 的目录也能调研、评审或管理模型。已有项目无需重新初始化，切换窗口时显式选择要接续的任务。

本地评估版 0.8.0 新增三条只读命令。用 [`nonllis explain` 和 `nonllis check`](#解释评审要求与预检收尾) 查看评审要求和收尾阻碍，用 [`nonllis stats`](#查看交付统计) 汇总项目日志或评测明细。已有项目无需重新初始化。

用 `nonllis context codex --json` 查看指引和来源，也可将宿主换成 `pi` 或 `omp`。七类任务建议由用户按需选择。仓库中的 `bench/` 可对照六种配置，查看交付、评审和用量明细。

## 快速上手

需要 Node.js 20+、npm、Git 和所选宿主。只需安装你要使用的宿主。运行 `npm install -g nonllis` 安装 npm 上的最新版 CLI。安装本地版时，将构建好的包复制到目标设备，改用 `npm install -g --offline ./nonllis-0.8.0.tgz`。

安装 CLI 后，选择要接入的宿主。以下以 Codex 为例。

```sh
nonllis --version
nonllis install codex --dry-run
nonllis install codex
nonllis doctor codex
```

重启 Codex，在 `/hooks` 中审阅并信任需要的 Hook，再打开新会话。安装器不代为授权。Pi 用户运行 `nonllis install pi` 后重启 Pi。同时安装 Pi 和 Codex 用 `nonllis install all`。omp 需单独运行 `nonllis install omp`。

在要初始化的项目根目录执行以下命令，无需启动宿主。

```sh
nonllis init
```

该命令在**当前目录**创建 `.nonllis/`，列出新建和跳过的文件，并更新 `AGENTS.md` 中的受管块。再次执行会补齐缺失内容，保留已有任务、规范、日志和多仓清单。新建多仓清单继续使用 `nonllis_init` 的 `repos` 参数，见 [多仓接入](docs/polyrepo-rollout.md)。

## omp 原生插件

实测 Linux x64、`omp/19.8.14`。从 0.4.0 起，npm 包内含 omp 插件和五个角色。确保 PATH 中有 `omp`。从 npm 的 0.3.0 升级时，先运行 `npm install -g nonllis@latest`，再按下列步骤首次安装插件。用离线包安装 CLI 后也可执行相同步骤。

```sh
nonllis install omp --dry-run
nonllis install omp
nonllis doctor omp
nonllis workflow status omp
nonllis delegate status omp
```

安装器将白名单内的插件复制到所选 profile，通过原生 `omp plugin link` 注册，五个角色随插件提供，不写入用户的 agents 目录。用 `--profile work` 指定命名 profile，例如 `nonllis install omp --profile work`，用 `omp --profile work` 启动。省略时依次读取 `OMP_PROFILE`、`PI_PROFILE`，缺省为 default。保持各次命令的环境一致。使用相对 HOME 的 `PI_CONFIG_DIR`（默认 .omp）。默认 profile 可用绝对路径 `PI_CODING_AGENT_DIR` 覆盖代理目录，命名 profile 使用自己的 agent 目录。请为 omp 单独设目录，避免指向项目、链接或其他宿主。旧命令的 `all` 仍只操作 Pi 和 Codex。

- 重启后，在已有项目中用 `/nonllis-status` 查任务，核对原 PRD 和批准范围，再用 `/nonllis-start <任务目录名>` 接续。返回 Pi 或 Codex 也要按名接续，无需重新 init。新项目用 `/nonllis-init`。
- 默认 Workflow 开启，派发为 review。用 `/nonllis-finish` 预览、评审和选择性提交。实测使用回环 OpenAI Completions。角色被遮蔽、请求隔离或评审来源无法核实时，停止提交和收尾，运行 `nonllis doctor omp`，检查项目同名角色和宿主设置，修复后重新验证和评审。
- `/nonllis-check verify` 按档位做常规验证。omp 的 `review` 和 `on` 对每笔正式工作提交都要求预览并由 `nonllis_reviewer` 独立评审，包括 `trivial` 和未命中常规评审阈值的 `normal`。仅明确 `off` 时在预览中提供 `self` 逐行自检结论。项目要求更严格时也要满足。
- `nonllis workflow off omp` 只保留 Core 查询，`nonllis workflow on omp` 恢复。仅用户明确选择 `nonllis delegate off omp` 时改为逐行自检，`nonllis delegate review omp` 恢复。修改后重启。原生 task 及其他角色保留。
- 显式运行 `nonllis delegate on omp` 并重启后，在活动任务检出根用原生 `task`，一次派发一个角色并等待结果。调研、规划、比选分别使用 `nonllis_researcher`、`nonllis_planner`、`nonllis_oracle`。在 `task` 字段写目标，`solutionSpace` 传 JSON 字符串，例如 `{"read":["/repo/src/a.ts"],"acceptance":"列出调用链"}`。工具只能读取交接清单和任务材料。
- 实施阶段用 `nonllis_worker` 时，主会话核对用户授权并补上 `approvedTask`（任务目录名）和 `write`（可写文件的绝对路径数组）。只开放 read 和 write，目录须已存在。可写路径须能用于当前检出的选择性提交，不能含空格、被 Git 忽略或属于其他独立仓。独立成员仓可按清单只读调研。受管角色绑定当前检出，不支持另传 `isolated: true` 或自定义工具集，遇到这些请求会拒绝派发。主会话检查实际差异并执行验证，预览提交时用 `grep` 明确选择 worker 的行。独立评审仍由 `/nonllis-finish` 绑定候选补丁。
- 已有本地 omp 集成时，在原 npm 全局前缀下通过 npm 或离线包升级 CLI，再执行 `nonllis update omp` 和 `nonllis doctor omp`。回退到仅有 reviewer 的本地构建版前，先用新版切回 `nonllis delegate review omp`（已选 off 时保留 off），运行 `nonllis uninstall omp`，再安装旧版 CLI 并执行 `nonllis install omp`。遇手改或链接冲突，先备份并检查报告的路径，恢复原受管文件后重试。用 `nonllis uninstall omp` 移除注册和受管文件，保留开关及项目数据。命名 profile 的各条命令均加同一个 `--profile`。
- 构建后运行 `npm run test:omp` 验证真实宿主。单跑 `npm run test:omp -- handoff` 检查四向接续和收尾，测试机需要三个宿主。

## 只使用项目上下文

在含 `.nonllis/` 的目录或子目录中，Core 自动识别项目。只放 `.nonllis/spec/index.md` 也能用。想在 Codex 只查规范、代码位置和任务状态，可以这样设置。

```sh
nonllis workflow status codex
nonllis delegate status codex
nonllis workflow off codex
nonllis delegate off codex
```

下表适用于 Pi 和 Codex。两个开关相互独立，按当前用户和宿主保存，影响该宿主的所有项目。省略宿主或用 `all` 同时设置两端。切换后重启宿主并新开会话。恢复用 `nonllis workflow on codex`，派发按原值单独恢复。未设置时两者都为 on。只关闭 Workflow 仍能保留 review 或 on 的代理协作，项目外也可以单独使用派发。

| Workflow | Delegate off | Delegate review | Delegate on |
|---|---|---|---|
| off | Core 只读 | Core 与独立只读评审 | Core 与代理协作 |
| on | 正式流程，主会话自检 | 正式流程，按门槛独立评审 | 完整流程与协作 |

Workflow 关闭时，框架停止要求建任务、写 PRD 和记日志。可用 `nonllis_task status` 查看状态，加 `name` 可定位已有任务的 PRD 和代码根。可查客户线和工作树。旧技能仍可见，流程工具拒绝写入。即使获准提交业务改动，也不能绕过工具代写 `.nonllis/` 下的任务、归档和日志。只读提示不会限制宿主自身的文件权限。终端命令 `nonllis init` 仍会显式创建项目文件。

项目强制规则、已有任务、审批和评审要求继续生效。旧版 AGENTS.md 可能要求先建任务，冲突时先恢复 Workflow。接续前核对原 PRD 和客户线，再按名启动。若上次收尾中断，保留恢复记录并从主检出用原始证据重试 close。开关不会迁移项目、修改模型偏好或限制宿主本身的 shell 权限。

## 查看交付统计

```sh
nonllis stats
nonllis stats --run dist/bench/my-run --json
```

从项目根目录运行。默认按卷读取 `.nonllis/workspace/non/journal-N.md`（每卷至多 4 MiB），按 Session 编号去重。只统计含提交记录的会话和明确标注的复核类型。旧版 `Decisions` 首项的复核标注单列。JSON 列出各卷对应的会话编号。手写说明、派发次数和最终复核记录无法证明首审通过或推算费用。

`--run` 单独读取当前目录下一个评测目录的 `results.jsonl`（至多 32 MiB），按总量和轮次显示协议 7 的真实尝试。拒绝链接、不同运行混用、冲突记录和重复终态。相同尝试只计一次。业务与严格交付的分母包括超时，首次必审通过率只用首轮结论已知的必审样本。缺回执和不适用另列。请求、Token 和费用计入失败、中断和重试，缺失时仅列已知部分。JSON 里的 `cost.perSuccess` 用有效终态的消耗除以严格交付成功数，缺失或分母为零时未知。只有已确认的本机 Qwen 零价明细计零实付。

统计只描述现有记录，不判断运行是否完整。用仓库的 `node bench/report.mjs 候选目录 --baseline 基线目录` 核对配置、判题与配对差异。避免直接相减不同时间、模型或题集的总数。

## 解释评审要求与预检收尾

```sh
nonllis explain pi --session "$SESSION_ID" --path src/main.ts --path test/main.test.ts
nonllis check codex --session "$THREAD_ID" --json
nonllis check omp --profile work --session "$SESSION_ID"
```

两条命令共用只读检查，显示工作流来源、客户线、任务目录、代码根、档位和正式工作提交的评审要求。传入宿主原始会话 ID。不传时按新窗口处理，不接管其他窗口的任务。用 `context` 看完整指引，用 `spec doctor` 查诊断细节与历史。

`--path` 和 PRD 中的计划文件合并，按成员仓内路径判断跨层、文件数和不变量。实际补丁可能不同。尤其是 `normal`，即使计划有测试文件，也仍须核实新增覆盖、接口和改动行数。omp 在 review 和 on 模式下每笔正式工作提交均要求受管独立评审。

`check` 遇到已识别的阻碍（例如未绑定任务、工作流关闭、档位降低或待恢复收尾）退出 2。`explain` 成功生成说明时退出 0。解析或读取失败均退出 1。JSON 分列 `blockers`、`unknown`、`warnings` 和规范问题 `issues`。退出 0 不能证明已获审批、补丁已验证或可以提交。命令不执行收尾，也不更改 Git 或任务状态。

## 预览当前指引

在项目目录检查本机 CLI 这份包会给主会话生成的内容。命令只读，离线运行，不创建会话或触发入口操作。

```sh
nonllis context pi --phase start
nonllis context codex --session "$THREAD_ID" --phase compact --json
nonllis context omp --profile work --entry status
```

默认预览新会话的普通输入，忽略共享镜像。传入宿主原始会话 ID 才会查对应窗口的指针。Pi 仅接受可原样用作标识的 ID。其他窗口仍可能列在 `Others`。阶段可选 `start`、`turn`（默认）、`compact`。Codex 的启动与压缩对应 SessionStart，普通输入对应 UserPromptSubmit。Pi 压缩后看下一轮状态，omp 每轮重建。

普通输入可用 `--entry start` 等短名查看无参数模板和实际附带的兼容章节。Pi 的 journal 是原生命令。输出区分系统段和入口正文，列出使用的规则文件、覆盖与追加项。JSON 的 `sources` 记录实际读取的工作流块文件和入口，`bytes` 汇总 `sections` 和入口正文的 UTF-8 字节，不计标签和外部提示。项目正文与绝对路径可能敏感，分享前先检查。预览无法获取运行中宿主的旧设置、用户历史、其他扩展或工具描述。

工作流关闭或设置异常时不展开写入指引，保留项目约束和诊断。Pi 和 Codex 在项目外或关闭时仍可查看只读 `status` 模板。omp 关闭时只显示宿主的只读提示。绑定失败返回非零状态。Git 查询禁用索引刷新、外部过滤器和子模块目录递归，特殊仓库的脏文件数量可能与交互终端不同。检测到分离索引文件时，为保留时间戳，会跳过索引及差异查询并提示规范命中可能不完整。

### 预览项目知识草稿

在项目根运行 `nonllis spec draft`，无需初始化。默认输出 Markdown 草稿，加 `--json` 查看逐条依据和警告。草稿不会写入规范或加载到会话。合并前请检查已有规则、脚本正文和适用路径。

只检查当前目录和 `.nonllis/repos.json` 前 16 个常规主检出成员，不推断会话或客户线。要核对某个分支，请直接在对应成员目录运行。预览探测常见目录、入口文件和包的 JS/TS 主入口，从 `package.json` 提取 test、lint、typecheck、check、build 的 npm 命令候选。README 中的常见开发标题和独立命令行提供复查位置。只读取这三类文本，每份最多 128 KiB，跳过链接和特殊文件。不会递归扫描、回显脚本正文或运行命令。

### 在首次修改前查规范

知道要改哪些文件时，可在 PRD 增加一个可选小节。列表中每行只写一个反引号包裹的项目相对路径。也可用标题 `## 计划路径`。

```md
## Planned Paths
- `src/checkout/order.ts`
- `test/checkout/new case.ts`
```

文件尚未创建也能匹配。`nonllis_task start` 回执会列出计划命中的规范，下一轮状态会合并 Git 改动。`Specs to read` 最多列六项。包含计划命中时，`Spec reasons` 按相同顺序列出首条依据。`planned`、`changed`、`both` 分别表示计划、实际改动、二者重合。`exact`、`directory`、`glob` 表示精确、目录和通配规则。

需要完整路径和命中规则时，在项目内执行只读查询。

```sh
nonllis spec match pi --path src/checkout/order.ts --path "test/checkout/new case.ts"
nonllis spec match codex --session "$THREAD_ID" --json
nonllis spec match omp --profile work --session "$SESSION_ID" --path backend/src/new.ts
```

未传会话只查显式路径。指定当前宿主的原始会话 ID 时，需要该会话已绑定有效任务。命令合并该任务 PRD 的计划、命令行补充路径和 Git 改动，JSON 的 `matches[].hits` 列出来源、原路径、命中规则及必要的成员内路径。不会打开待改文件或持久化参数。

- 单仓使用任务所在检出的相对路径。多仓使用纪律根下的逻辑成员前缀（含清单的 `root`），例如 `backend/src/new.ts`。客户线与任务树由会话绑定，不要加物理检出前缀。
- 路径只能是具体文件或目录，不展开目录。通配符写在规范的 `applies-to` 中。拒绝绝对路径、上级路径和控制字符。无命中或有警告时继续查 `.nonllis/spec/index.md`。规范推荐不会扩大任务批准范围。

### 检查规范并回查历史

```sh
nonllis spec doctor pi
nonllis spec doctor codex --path extensions/nonllis/session-line.ts --json
nonllis spec doctor omp --profile work --session "$SESSION_ID"
```

在已初始化的项目中运行。无路径时检查当前可见的规范索引是否存在、路由字段、已声明的行数上限和非通配规则的目标。未找到目标也可能是可选配置或尚未创建的文件，请核实再处理。检查结果供参考，成功完成查询时退出码为零。路径和会话约定同 `spec match`，诊断只查显式路径和会话计划，不自动合并工作区改动。

- `matches` 给出规范和命中规则，`issues` 标出待核实项和未覆盖的计划路径。多仓请使用逻辑成员前缀。旧指针丢失客户线且清单缺失时，先恢复原清单并核实任务归属。
- `history` 在对应检出 HEAD 最近 128 笔提交中找同路径文件，按独立的 `Task:` 行和唯一同线完成归档关联。若最近八卷日志能核实任务和提交，还会标出 Session。多仓还须有日志中的工作提交作证。同名活动任务或归档、跨线、改名前路径和无归属记录可能没有结果。
- 每笔历史先列仍存在的同名测试，再列同次改动的其他测试候选，最多显示五项。`--json` 保留全部及当前存在状态。历史仅供复查，不代表当前要求或测试结果。命令不执行历史指令，不建索引，不修改会话。

### 按任务选择本轮指引

在项目主会话里，第一行单独写类型，下一行写请求。比如排查一个配置问题时可以输入

```text
[nonllis:research]
只读检查导出任务实际使用了哪份超时配置。请给出调用路径和生效位置。
```

| 类型 | 建议关注的内容 |
|---|---|
| `fix` 修复 | 最小反例、根因与回归 |
| `feature` 开发 | 阶段、行为边界和兼容 |
| `refactor` 重构 | 调用方、结果和副作用等价 |
| `performance` 性能 | 成本随规模的变化、实测依据 |
| `research` 调研 | 只读追踪与因果证据 |
| `architecture` 架构 | 约束冲突及必要决策 |
| `review` 评审 | 只读核对影响与反证 |

每次只选一种。普通输入不自动选择。只有工作流开启、项目有效且设置正常时，才会在该轮追加建议。建议遵循用户的格式与授权，不会替你批准任务、切换角色或完成独立评审。宿主可能保留先前消息。Codex 优先保留项目快照，长度不足时省略建议。

用 `nonllis context pi --guide research --json` 检查效果，宿主也可换成 `codex` 或 `omp`。仅普通输入支持 `--guide`，不能与 `--entry` 合用。实际加载时 `sources` 的 `guide` 项标明包内源文件和类型，其余情况可查看 `warnings`。

### 验证本次改动

获准实施后，`nonllis-check prepare` 会提示按实际风险选反例，`verify` 核对改前、改后和未测边界。优先用项目已有测试，不需要新增配置。修复时用同一输入复现旧错，再测正常输入。改公开接口时从真实调用方核对。涉及写入或重试时，用隔离夹具检查中断恢复、重复调用和并发。

例如修复重复写入时，先让第一次操作在写入成功后丢失回执。重试同一请求，检查记录数和最终结果。报告实际运行的测试、改前和改后各写了几次，以及哪些条件还没验证。旧版不可得时保留这一缺口。完整校验与评审要求照常执行。

需要独立评审时，把验收项、基点、具体补丁、相关依赖和测试结果一次交给评审员。部分暂存时要区分选中行和其他改动。同一文件的工作区内容不变，暂存内容也可能变化。收到回执和提交前都要核对，任何一项变化后均需复验和独立复审。Pi 与 Codex 由主会话核对身份与实际候选。omp 还会核对受管预览、验收资料及实际提交。`close` 会拒绝“测试通过，复审缺失”一类明确矛盾的结论。

## 选择派发模式

| 模式 | 调研、规划、实现与验证 | 评审 |
|---|---|---|
| `on`（默认） | 主会话按预期成本决定分工 | 按风险独立评审 |
| `review` | 主会话完成 | 仅派发必需的独立只读评审 |
| `off` | 主会话完成 | 所有档位逐行自检并运行完整检查 |

在任意目录运行。省略宿主或指定 `all` 同时操作 Codex 和 Pi。设置按用户和宿主保存，切换后请重启相应宿主并新开会话。正在运行的任务不会被取消。

```sh
nonllis delegate status
nonllis delegate review
nonllis delegate review codex
nonllis delegate off pi
nonllis delegate status codex
nonllis delegate on
```

Pi 和 Codex 的 `review` 与 `on` 保留相同门槛。免任务小改与 `trivial` 自检。`normal` 跨层、触及不变量、新增公共接口或工具签名、变更超过 300 行或没有新增测试覆盖时须独立评审。`large` 始终必审。内置流程在启动回执中就提示当前档位的验证要求。暂缓提交时仍须在交付前完成必需评审。缺失、失败或过期的必需评审会阻止提交和收尾。修正后须复验、复审。临时额度不足不会自动切换模式。

Pi 在 `review` 下只接受受管的只读 reviewer，在 `off` 下关闭派发工具、通知和 Fleet。Codex 通过受管技能与提示引导原生角色，宿主自身的权限和显式指令仍生效。项目规则、审批要求和模型偏好保留。

设置目录为 `$CODEX_HOME`（默认 `~/.codex`）或 `$PI_CODING_AGENT_DIR`（默认 `~/.pi/agent`）。旧的 `nonllis-delegate.disabled` 仍代表 off，`nonllis-delegate.review` 代表 review。两者同时存在、内容异常或无法读取时，检查报错列出的文件，先解决冲突再重启。使用 review 前请一并升级 CLI 和宿主集成，旧版无法识别新标记。

## 配置全局子代理模型

```sh
nonllis submodel codex
nonllis submodel pi
```

在终端中用方向键和回车选择角色及操作。选择「修改模型」后，直接键入关键词筛选，用 ↑↓ 选中模型并回车，再选择思考等级。预览后确认写入，Esc 取消。非交互运行时只列出全局配置。脚本可以显式指定操作。

列表汇总 Codex 的 `models_cache.json` 或 Pi 的 `models.json` 与对应宿主全局角色已配置的模型，标记当前值。Pi 显示完整的 `provider/id`。本地列表可能不完整，可选「手动输入其他模型」。没有候选时直接进入输入框。命令只做格式校验，模型是否可用由宿主确认。

```sh
nonllis submodel codex list
nonllis submodel codex set reviewer gpt-6.2-sol high --dry-run
nonllis submodel codex set reviewer gpt-6.2-sol high
nonllis submodel pi set worker provider/model-id medium
nonllis submodel pi thinking all high
nonllis submodel codex set all auto auto --strategy balanced --max-thinking high
nonllis submodel pi set worker provider/model-id auto --strategy quality
nonllis submodel pi set reviewer auto high
nonllis submodel codex reset reviewer thinking
nonllis submodel pi reset worker
```

两端都支持 `list`、`set`、`thinking` 和 `reset`。请把示例 ID 换成本机可用模型。省略等级会保留原值。`reset` 可指定 `model` 或 `thinking`，省略时清除两项。修改可加 `--dry-run` 预览。

模型、思考等级都能单独设为 `auto`，每次由主 Agent 按任务风险、上下文和成本从宿主可用组合中选取。省略策略默认 `balanced`，`economy` 优先低开销，`quality` 优先可靠性。`--max-thinking inherit` 清除本层上限。完整重置同时清除策略。旧模型 ID 恰为 `auto` 时请在升级前改为无歧义的 ID。

项目可在 `.nonllis/agents.json` 写入 `{"worker":{"pi":{"model":"auto","thinking":"auto","auto":{"strategy":"economy","maxThinking":"medium"}}}}`。共享自动字段对 OMP 不生效。更新项目配置后重新安装项目级 Codex 角色。

Pi 主会话用 `subagent_models list` 获取候选，通过 `acp_delegate.selection` 提交自动项和简短理由。Codex 通过角色描述和技能引导，须经用户明确授权且宿主允许覆盖，无法在宿主内强制执行策略。无合法组合或无法保证上限时停止派发。只有能保留约束时才回退宿主默认，并说明原因。选择结果不写回偏好，缺少宿主回执时标为未确认。

**CLI 只管理当前用户的全局偏好**，不接受 `--project`。Codex 更新 `$CODEX_HOME/acp-delegate.json` 和受管角色（默认 `~/.codex`），新开会话生效。Pi 更新 `$PI_CODING_AGENT_DIR/agents/` 中的角色（默认 `~/.pi/agent/agents/`），下次派发生效。自定义用户目录请使用绝对路径。已有项目覆盖仍可能影响实际派发，详见[模型偏好](#模型偏好)。

## 安装管理与升级

| 操作 | 示例 |
| --- | --- |
| 安装集成 | `nonllis install codex` |
| 检查注册和角色文件 | `nonllis doctor pi` |
| 刷新已安装的集成 | `nonllis update all` |
| 移除集成，保留偏好和项目 | `nonllis uninstall codex` |

四个命令都需要明确指定 `codex`、`pi`、`omp` 或 `all`，都支持 `--dry-run`。双端操作先预检两端。执行中途失败时，用 `doctor` 分别检查，再重试未完成的部分。

- 升级 CLI 时，在原 npm 全局前缀下运行 `npm install -g nonllis@latest` 或离线安装新版 tgz。对已安装的宿主分别运行 `nonllis update <宿主>` 和 `nonllis doctor <宿主>`。`all` 只包含 Pi 和 Codex。`update` 只刷新已有集成，不下载新版 CLI。
- 宿主会引用全局包里的 Pi 扩展和 Codex marketplace。移除 CLI 前，先对已安装的宿主分别运行 `nonllis uninstall <宿主>`。若用 `nonllis uninstall all` 卸载 Pi 和 Codex，已安装的 omp 仍需单独运行 `nonllis uninstall omp`。最后执行 `npm uninstall -g nonllis`。
- 从旧解压目录切换时，先从原目录运行 `node install.mjs uninstall <宿主>` 解除旧注册，再使用新命令安装。检测到其他来源时不会自动接管。

## 构建与旧入口

从源码构建需要 npm 和 tar。运行 `npm ci`、`npm run build`，分发 `dist/nonllis-<版本>.tgz` 即可，无需发布到注册表。另保留 `dist/nonllis.tar.gz`，可解压到固定目录后使用 `node install.mjs codex`、`node install.mjs pi` 或 `node install.mjs all`。使用旧脚本的设备需保留解压目录。旧版项目级角色和 Skill 仍由原脚本的 `--project` 模式维护。

## 从独立扩展迁移

- **Pi**　先运行 `pi list`。旧 `pi-acp-delegate` 与集成版使用同名工具，不能同时加载。确认切换后，使用 `pi remove <旧包来源>` 移除旧注册。若已从其他来源安装 nonllis，选择更新原来源或先移除其注册再安装新来源。安装器检测到冲突时会报告来源并停止。保留自定义角色和旧版本，方便回退。
- **Codex**　安装前运行 `nonllis install codex --dry-run`。可接管校验通过的 `codex-acp-delegate` v0.2 生成物并保留偏好。手改文件需先移到受管目录之外，核实差异后再装。若 `nonllis-local` 指向其他路径，先从原目录管理或按下文的手动卸载步骤移除旧来源。
- **回退**　先按项目、后按宿主卸载集成版。卸载保留项目任务、非托管文件和模型偏好。需要回到独立版时，在原位置重新安装原版 nonllis 和对应的旧 delegate 包。不要混用两个版本的卸载脚本。

## 子代理协作（on 模式）

| 分工 | Pi | Codex |
|---|---|---|
| 只读追踪调用链与证据 | researcher | acp_researcher |
| 只读规划、拆分步骤和验证 | planner | acp_planner |
| 只读比较方案、解释取舍 | oracle | acp_oracle |
| 按授权文件范围实现并验证 | worker | acp_worker |
| 独立只读评审 | reviewer | acp_reviewer |

主会话根据已知的模型成本、交接和复核开销判断分工。角色能胜任且预计能降低总成本时，即使只有一项工作也会主动派发。例如让调研员只读追踪一条调用链，或让执行者为已获批的模块补测试。简单问答和低开销小改通常直接处理。并行实现时，每个文件只交给一个写入者。主会话核对证据，必要时接手未完成的部分。实际派发受宿主权限、用户要求和项目审批约束。调度提示沿用已有模型配置，不自动切换模型或计算账单。

Pi 把调度规则加入主会话系统提示和工具指引。Codex 在已初始化项目的会话启动、恢复和压缩后通过 Hook 提供规则，在会话内首次调用 `nonllis_init` 初始化项目时，工具结果会补充指引。若从外部终端初始化，重开或恢复会话即可加载完整指引。未初始化目录仍可显式使用 `$acp-delegate`。

主会话收到 `DONE` 后核对证据，收到 `PARTIAL` 后补齐缺口，遇到 `BLOCKED` 时核实阻塞，遇到 `NEEDS_DECISION` 时处理取舍。评审员完成检查后仍可判定验收不通过。

Pi 和 Codex 的评审员默认首行用 `DONE PASS` 或 `DONE FAIL` 单独给出完成度和验收结论，后续列证据。缺关键证据时用 `BLOCKED 无法验证`。omp 受管评审只接受与任务、预览和宿主回执一致的 `DONE PASS` 以及核验依据。只有状态词或缺少独立身份与范围证据时，必需评审仍待完成。

在 Codex 对话中可输入以下内容。

```text
$acp-delegate 并行派两个只读子代理，一个梳理入口和调用链，一个检查测试缺口。按文件和行号汇总结论。
$submodel list
$submodel models
$submodel set reviewer gpt-6.2-sol high
$submodel thinking all medium --dry-run
$submodel reset reviewer thinking
```

Codex 通过原生线程派发，CLI 可用 `/subagents` 查看。短名 Skill 由安装器单独管理，工作流 Skill 保留 `$nonllis:` 前缀。能否按角色使用指定模型取决于宿主支持，角色的只读约束不能替代权限隔离。

Pi 继续提供 `acp_delegate`、`acp_delegate_wait`、`acp_delegate_cancel` 和 `subagent_models`。TUI 与 RPC 下异步派发，`/acp-fleet` 或 Ctrl+Alt+D 查看运行列表。完成通知指向临时目录下的结果文件。取消后可用 `resumeFrom` 在同一角色下续跑保留了会话的任务。独立评审需启动新会话。一次性调用同步返回。默认同步时限 5 分钟、异步空闲时限 5 分钟、异步总时限 30 分钟。可用 `PI_ACP_DELEGATE_MAX_CONCURRENT` 控制并发，其他设置见 `extensions/delegate/config.ts`。子进程不注册嵌套派发或任务管理工具。

```text
/submodel list
/submodel set bc:reviewer provider/model-id high
/submodel set bc:worker thinking high
/submodel set bc:thinking medium
/submodel reset bc:reviewer model
```

项目内派发遵守档位与审批。主会话将当前任务路径、客户线、代码根、写入范围和验收方式传给子代理。调研报告由主会话按需保存。评审只报告问题，由实现者修复和复验。必需的独立评审未完成时保持待评审状态。

Pi 1.9 在等待子代理收尾时没有提供可用的 RPC 中止信号。扩展仅在 RPC 等待期间临时监听宿主已在读取的标准输入，识别顶层 `abort` 后解除等待，退出时移除监听。

## 模型偏好

可选的 `.nonllis/agents.json` 按字段覆盖角色。示例里的 Pi 和 omp 模型 ID 是占位值，需替换为本机可用值。配置只存标识和思考等级，不存凭据。

```json
{
  "reviewer": {
    "thinking": "high",
    "pi": { "model": "provider/model-id" },
    "omp": { "model": "provider/model-id" },
    "codex": { "model": "gpt-6.2-sol" }
  }
}
```

- 项目偏好中宿主专属字段优先，其次共享字段。共享等级为 `minimal / low / medium / high / xhigh / max`。专属值应放进 `pi`、`omp` 或 `codex`，并核实所选模型支持。
- omp 无项目偏好时沿用宿主路由。显式模型要求精确的 `provider/model-id`，由原生 `task.perCallModel` 和操作者授权控制。思考等级还受 `task.maxEffort`、`task.capEffortAtParent` 和模型能力限制。仅指定等级时核对原生继承结果，无法证明一致便拒绝派发。当前核验范围为 OpenAI Completions 请求，非 off 等级须能核对 `reasoning_effort`。通过 omp 自身调整全局设置，nonllis 不写 `modelRoles`，不提供 `submodel omp`。
- Pi 在派发时重读配置。沿用 `.pi/agents/`、用户角色目录和内置模板，`/submodel` 显示生效文件。显式派发参数按 Pi 规则优先。内置角色默认思考等级为 max。
- Pi 首次通过 `/submodel` 或 `nonllis submodel pi` 设置内置角色时，用户文件的正文只保存 `<!-- nonllis:use-builtin -->`。保留这一行即可随包更新角色描述、正文和守则，模型与思考等级仍取自配置。要定制提示词，把标记换成自己的正文。旧文件不会自动改写。要让旧副本跟随更新，先备份并核对定制内容，再仅将头部结束线下方的正文替换为这行标记。
- Codex 项目级解析在上述项目偏好之后，按字段回退到 `.codex/acp-delegate.json`、本机 `$CODEX_HOME/acp-delegate.json`（默认 `~/.codex/acp-delegate.json`）及宿主默认。用户级只读本机偏好和宿主默认。更改共享设置、本机偏好或用户级 Skill 安装状态后，对已有项目重新运行 `node install.mjs codex --project /path/to/project`，再新开会话。项目生成物可能含本机模型选择，跨设备只同步共享配置即可。
- Codex 两级共存时复用已托管的用户级 Skill。项目偏好脚本可用 `node /path/to/project/.agents/skills/submodel/scripts/submodel.mjs list` 显式调用。用户级用 `node ~/.agents/skills/submodel/scripts/submodel.mjs list`。项目覆盖的字段要在项目配置中调整。

## 手动管理 Codex 工作流插件

以下命令只安装工作流插件。需要五角色和两个短名 Skill 时请使用前面的统一安装器。

在 nonllis 仓库根目录执行以下命令。

```bash
npm ci
npm run build:codex
codex plugin marketplace add "$PWD/dist/codex"
codex plugin add nonllis@nonllis-local
```

在项目里打开新的 `codex` 会话，使用 `/hooks` 审阅并信任 nonllis 的 `SessionStart` 与 `UserPromptSubmit`。重开会话后用 `/mcp` 检查 `nonllis`，输入 `$nonllis:nonllis-start status` 查看状态。首次安装或 Hook 命令改变后需要再次检查信任状态。工具调用遵守 Codex 的审批设置，worktree 操作可能运行项目声明的脚本，请只在可信项目使用。

日常使用四个入口。命令后可补充任务名、操作或具体要求。

| 用途 | Codex | Pi | 选择操作 |
|---|---|---|---|
| 初始化 | `$nonllis:nonllis-init` | `/nonllis-init` | 仅显式初始化 |
| 状态与规划 | `$nonllis:nonllis-start` | `/nonllis-start` | 默认恢复上下文，`status` 只读，`plan` 规划，`resume` 接续指定任务 |
| 开发与检查 | `$nonllis:nonllis-check` | `/skill:nonllis-check` | `prepare` 准备，默认 `verify` 验证与评审，`spec` 判断规范更新 |
| 收尾与日志 | `$nonllis:nonllis-finish` | `/nonllis-finish` | 默认正式收尾，`journal` 只记录日志 |

例如用 `/nonllis-start status` 查看状态，用 `$nonllis:nonllis-check prepare` 读取开发规范。恢复上下文不会替用户批准 PRD。单独记日志不提交、不归档，也不改变当前任务。

旧项目和定制工作流可以继续使用下表中的名称，无需迁移。

| 操作 | Codex 兼容入口 | Pi 兼容入口 |
|---|---|---|
| start status | `$nonllis:nonllis-status` | `/nonllis-status` |
| start plan | `$nonllis:nonllis-brainstorm` | `/skill:nonllis-brainstorm` |
| check prepare | `$nonllis:nonllis-before-dev` | `/skill:nonllis-before-dev` |
| check spec | `$nonllis:nonllis-update-spec` | `/skill:nonllis-update-spec` |
| finish journal | `$nonllis:nonllis-journal` | `/nonllis-journal` 直接执行，保留原参数 |

### 本地提交

批准 PRD 后，代理可以在批准范围内完成必要的本地提交。默认一次工作提交，独立改动可以拆开，相关改动可以合并，遗漏可以追加修复。范围变化需重新批准。每个工作提交正文都要写 `Task: <任务目录名>`。完成工作提交与合并后，主会话在主检出调用一次 `nonllis_task` `action: "close"`，传 `name`、`summary`、`tests` 和 `review`（`outcome: "passed"`、详细 `conclusion`、全部工作提交完整 OID，独立评审另需可追溯 `source`；主会话核对真实评审身份与内容，工具不独立认证身份）。工具归档、写一次日志和索引并单独提交收尾文件。旧 `finish`、`archive`、`nonllis_journal` 与分步命令仅用于异常手动恢复，不重复执行 `close` 已完成步骤，不得绕过评审。

无活动任务、单仓单层、至多两个明确文件、无契约或不变量改动、无要求建任务的项目规则时，明确低风险小改可直接实现和校验，免 PRD、流程审批、归档与日志；提交须另有用户授权。范围扩大或不确定时停下，保留改动并建任务获批后继续。已有任务（含显式 `trivial`）仍按原流程执行。

例如，只改一处按钮文案，读完相关规范后可直接修改并验证，默认不提交。若还要改公共接口、涉及第三个文件、跨层或修改任务指针，先建正式任务。不能拆成多次小改来规避评审。

升级后，调用 `nonllis_task` 时去掉 `start` 的 `commits` 和 `archive` 的 `confirmCommits` 参数，正式任务改用 `close` 收尾。旧项目可显式运行新版 `nonllis init` 刷新 `AGENTS.md` 受管块，块外内容、定制工作流与已存项目数据保留，升级不扫描改写其他项目。旧任务无需迁移。`nonllis_journal` 的 `commits` 仍接收工作提交 OID。若项目自定义了 `.nonllis/workflow.md`，请同步调整其中的提交规则。

### 切换窗口

1. 在新窗口让代理调用 `nonllis_task` 的 `list`，核对任务名称、分支和工作目录。
2. 明确告诉代理要继续哪个任务，例如“继续 12-16-demo，先读 PRD 和设计”。规划中的任务先确认 PRD，再按名称 `start`。已开始的任务用 `start` 加 `name` 接管，保留原分支。
3. 原窗口仍可能持有同一任务。接管前停止原窗口的编辑，避免同时修改文件。恢复线程会保留其指针，分叉生成独立指针。双方均需使用本版或更新版本，旧 pi 仍可能继承镜像中的任务。

### 客户线和故障排查

- 在目标项目目录启动 Codex。工具使用会话工作目录，单独在 shell 切换目录不会更改工具的项目。
- 默认向两个进程传递 `NONLLIS_LINE`。用环境变量选线时，项目 `repos.json` 的 `lines.env` 需声明相同变量名。若项目在 `repos.json` 中指定 `lines.env` 为 `CUSTOMER_LINE`，构建时使用 `npm run build:codex -- CUSTOMER_LINE`。只传变量名。构建后按下面的说明重新安装。
- 提示 `Ambiguous task` 时，先切回原客户线并重新打开会话。遇到同名目录，核对 `tasks/lines/` 和 `task.json`。旧指针未记录客户线时，在目录唯一的情况下按名称 `start` 可补齐。不同线的同名任务共享工作树状态文件名，请使用不同的任务名并行建树。
- 提示 `No verified turn` 时检查 `/hooks`，信任后发送新消息。提示 `mismatch` 时核对会话目录、客户线、插件版本和 `CODEX_HOME`。多窗口使用相同安装位置。如需自定义 `CODEX_HOME`，请指定绝对路径。
- `codex exec` 默认可能拒绝需要交互审批的写入。在交互式 Codex 中审阅工具请求即可。需要独立评审时，若当前宿主缺少对应能力，任务将标记为待评审。

### 升级和卸载

本地源保留在 `dist/codex`。更新源码后重新构建，再运行 `codex plugin remove nonllis@nonllis-local` 和 `codex plugin add nonllis@nonllis-local`，重开 Codex 并检查 `/hooks`。卸载插件及本地源可运行以下命令，项目中的 `.nonllis/` 与 pi 配置会保留。

```bash
codex plugin remove nonllis@nonllis-local
codex plugin marketplace remove nonllis-local
```

## 手动安装 Pi 包

```bash
pi install ~/Projects/nonllis        # 或 pi install git:github.com/Nondirectional/nonllis@main
```

然后在项目里运行 `/nonllis-init` 生成 `.nonllis/` 骨架。切换到本地源码版本时检查 `pi list`，避免同时加载两份扩展。

## 工具

| Tool | 用途 |
|---|---|
| `nonllis_init` | 生成 `.nonllis/` 骨架；在 `AGENTS.md` 写入受管区块；polyrepo：传 `repos`（可选 `lines`）生成 `.nonllis/repos.json`，落地步骤见 `docs/polyrepo-rollout.md` |
| `nonllis_line` | 查看可用线 `list`、当前线和代码路径 `current`、设定会话默认线 `use`、清除偏好 `clear` |
| `nonllis_task` | 任务生命周期：`create` / `start` / `finish` / `archive` / `list` / `current` / `status`（多 checkout doctor） |
| `nonllis_journal` | 追加 journal 条目并更新 `index.md`（`/nonllis-journal` 同源） |
| `nonllis_worktree` | worktree 编排：`up` / `merge` / `down` / `status`（需 `.nonllis/worktree.json`） |

### 在项目根目录切换客户线

配置了 `.nonllis/repos.json` 的 `lines` 后，可在 Pi 或 Codex 里直接说“设置 NONLLIS_LINE=sf”。Agent 调用 `nonllis_line` 的 `{"action":"use","line":"sf"}`，同一轮就能继续建任务。恢复原会话会沿用选择，其他窗口和分叉独立。用 `clear` 恢复启动时的环境变量或目录推断。

只想给一个任务指定客户线时，向 `nonllis_task` 传入 `{"action":"create","title":"修复草稿路径","line":"sf"}`。任务落到 `.nonllis/tasks/lines/sf/`，期间工具、成员仓和规范跟随 sf。结束或归档后恢复原来的默认线。跨线开发前先收尾当前任务。选线不会修改 shell 的工作目录或环境变量，请按工具返回的成员仓绝对路径操作。

## 关键约定

- 一个任务一个目录：`.nonllis/tasks/<MM-DD-slug>/`（`task.json` + `prd.md` + 可选 `design.md` / `research/`）。
- 状态分作用域：任务目录与 spec 随分支；会话指针、`active-task` 镜像、`archive/`、`journal` 属仓库（主 checkout）。
- git worktree：`git worktree list --porcelain` 首条 = 主工作树（`repoRoot`）；`archive` / `journal` 在 worktree 里会被拒绝。
- 旧项目零迁移：`RUNTIME/active-task` 旧格式继续可读；非 git 项目行为与单根时代一致。
- **polyrepo（纪律根 + 多个独立 git 成员仓 + 客户线）**：纪律根下放 `.nonllis/repos.json` 即启用，文件缺失 = 单仓模式（删文件即回滚）。默认线依次取会话选择、配置的环境变量、cwd（`lines/<line>/…`）。未选线时可跨线查询或创建平台级任务；有线时任务落 `tasks/lines/<line>/`。契约见 `.nonllis/spec/polyrepo.md`。

## 文档

- 设计与模块边界：`docs/design.md`
- 默认工作流：`workflow.md`（项目可用 `.nonllis/workflow.md` 覆盖，`workflow.local.md` 追加）
- worktree 契约与错误矩阵：`.nonllis/spec/worktree.md`（本仓库自身的 spec 示例）
- polyrepo 契约：`.nonllis/spec/polyrepo.md`
- 本地提交授权与归档规则：`.nonllis/spec/commit-workflow.md`
- polyrepo 落地清单：`docs/polyrepo-rollout.md`

## 来源与开发

集成的运行器和角色源自 `pi-acp-delegate` 的 `f3ac6b2`，Codex 角色管理与安装逻辑源自 `codex-acp-delegate` 的 `c470c41`，两者均采用 MIT 许可，见 LICENSE。构建不依赖两个来源仓库。


```bash
npm test         # vitest
npm run typecheck
npm run build                # 同时生成 marketplace 和可复制的发布包
npm run test:install         # 两个隔离 HOME，需有 Pi、Codex CLI 和 tar
npm run test:pi              # 本地回环服务、真实 Pi 子进程，可用 NONLLIS_TEST_PI_CLI 指定 cli.js 绝对路径
npm run test:delegate        # 真实 Codex 子线程，需 Python 3.11+
npm run test:codex -- install   # 原始发行配置的独立安装和卸载
npm run test:codex             # 隔离 HOME + 真实 CLI + 回环模型服务，包含临时 Git 提交
```
