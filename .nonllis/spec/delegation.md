---
applies-to:
  - agents
  - delegate
  - cli
  - package.json
  - test/unit/cli-args.test.ts
  - test/unit/cli-codex.test.mjs
  - test/unit/cli-init.test.ts
  - test/unit/cli-menu.test.ts
  - test/unit/cli-package.test.mjs
  - test/unit/cli-pi.test.mjs
  - extensions/delegate
  - codex/delegate
  - install.mjs
  - test/pi
  - test/install.mjs
  - test/codex/delegate-smoke.py
  - workflow-solo.md
  - test/unit/delegate-toggle.test.ts
  - test/unit/delegate-context.test.ts
  - test/unit/delegate-install.test.ts
  - test/unit/delegate-models.test.ts
  - test/unit/delegate-auto.test.mjs
  - test/unit/delegate-roles.test.ts
  - test/unit/delegate-runner.test.ts
read-when: 改共享角色、派发上下文、Pi 子进程、Codex 角色安装、偏好文件或分发流程时
max-lines: 100
---
# 子代理契约

## 职责与证据

- `agents/` 是五份正文与通用守则的唯一维护源。Pi 注入运行协议，Codex 生成 `acp_` 原生角色，[omp](./omp.md) 生成插件内的 `nonllis_` 角色。不要将一个宿主的通知或角色名写入共享正文。
- `on` 的角色选择和调度策略统一维护在 `delegate/guidance.ts`。Pi 分别使用工具 guidelines 和主会话 section，Codex 经 SessionStart 注入，首次初始化由工具补齐。主会话提示不可拼进五个角色正文。用真实请求核对父子隔离，避免只测试源码片段。
- 修改派发条件时，同步检查 `acp-delegate` 的 description、正文和 `workflow.md` 的三个状态块。逐轮提示可能抵消启动指引。例如 `no_task` 要求只读工作一律直答，会跳过值得下放的单项检索。简单问答直接处理，单项调研和获批实现也按含交接与复核的预计总成本决定。提示注入测试不能证明实际派发率或节省金额。
- DONE、PARTIAL、BLOCKED、NEEDS_DECISION 只表示分工完成度。评审结论独立判断，不能凭 DONE 放行。未指定严格格式时，评审者首行仅写 `DONE PASS` 或 `DONE FAIL`，另起行列证据。缺必要证据写 `BLOCKED 无法验证`。宿主仍按终止原因和最后一条完整回复确认交付。
- 只有主会话派发、管理任务、落盘调研报告和提交。worker 按指定文件写入。其他四个角色只读。工具清单和角色指令无法隔离任意 shell 操作。
- `delegate/context.ts` 只读当轮工作区与会话指针。Pi 和 Codex 未初始化时可独立派发。omp 的受管派发须绑定活动任务。没有本会话任务时不从其他窗口的镜像接管。客户线、任务或检出位置变化后重取上下文。
- `Code root:` 只标记工作树重定向，普通派发路径使用 `Dispatch paths:`。提供实际 PRD、可选设计、规范入口、客户线、代码根和验收证据。主会话按任务补齐目标与允许写入的文件。共享调度规则只附一次，路径段保留规划只读限制。按固定样例比较策略和路径总字节，另测实际请求。
- `on` 和 `review` 的常规验证按档位。trivial 自检，normal 依 `skills/nonllis-check/SKILL.md` 的阈值，large 始终独立评审。内置 `start` 回执按当前档位提醒，未新增测试即使已有测试通过也命中 normal 阈值，暂缓提交仍须在交付前完成必需评审。保留项目覆盖及 [omp 的正式提交门禁](./omp.md#受管评审和选择性提交)。评审者只报告问题，实现者修复并复测后再次交审。一次列清范围、改动、校验结果和未验证项。主会话核证后只补缺口。仅范围、改动、依赖和验证证据都未变化时复用有效通过结论。修复或证据失效后复验，用新上下文独立复审，不让 worker 评审自己的改动。

## 宿主与工作流

- `nonllis delegate <on|off|review|status> [codex|pi|all]` 默认作用于两端当前用户。宿主用户目录内的 `nonllis-delegate.disabled` 表示 off，`nonllis-delegate.review` 表示 review，均无为 on。两个标记并存、非独立普通文件、内容异常或读错时告警，禁止覆盖或降为自检。跨宿主先预检，拒绝目录与标记路径重叠。切换先独占创建并读回新标记，再删旧标记，回滚前复核现状。分次探测隐含了状态稳定的假设。复查单个标记仍可能跨越切换与回滚而误判为 on。两端从同一份目录清单按小写名称计数，避免存在性判断漏掉大小写变体。计数大于一时写前拒绝，用 `cli-review.test.ts` 覆盖回滚和重名。
- `review` 只裁掉内置状态块中 ` On only: ` 起的行尾，保留项目规则和分档门槛，明确报告冲突。共享模式指引直接使用可调用的宿主角色名。Codex 的 `acp_reviewer` 只出现一种写法，避免恢复时同时给出裸 `reviewer`。用 `codex-hooks.test.ts` 核对。只在实施期附评审路径，同轮启动时用 current 与 start 的 PRD 路径核实任务。Pi 注册与执行时都核对包内 reviewer 或仅引用该模板的偏好，允许收紧工具，拒绝替换正文、额外片段、批量与续跑。review 模式的 Pi 工具定义要求提供 task，不公开 resumeFrom。执行入口仍须独立检查。取消后通知和 wait 都提示重新派发。正常完成的提示放在评审正文外，不代判结论。
- Workflow 开启且 Delegate 为 `off` 或异常时使用 `workflow-solo.md`。仅明确关闭允许全档位自检，配置异常用 `review_pending` 保留评审门禁。保留审批、任务根、代码根和规范路由，跳过调度与派发摘要。非派发阶段仍用 `Code paths:` 显示自有任务的实际代码根，`Code root:` 重定向规则不变。Pi 两个入口共用 `nonllis_delegation` 段，Codex 还须核对项目外、首次初始化、恢复和压缩。用户自定义工作流及宿主原生能力不归开关管理。Workflow 独立关闭时，按 [Core 与 Workflow](./codex-cli.md#core-与-workflow) 复核旧会话、排队任务和实际派发目录。
- 只创建临时目录无法隔离隐式读取进程环境的写入。偏好测试显式传入 `setDelegation("off", "all", packageRoot, { CODEX_HOME: tempCodex, PI_CODING_AGENT_DIR: tempPi })`，子进程同时隔离 HOME。测试前检查所有写入路径。

## 模型与作用域

- 可选的 `.nonllis/agents.json` 按角色、按字段解析。宿主专属值（pi、codex、omp）覆盖共享字段。未知角色、字段、非法等级或空 ID 拒绝，不能静默降级或记录凭据。
- Pi 显式调用优先，其后为项目宿主设置、共享设置和原有角色文件。子进程带 `PI_ACP_DELEGATE_DEPTH`，不注册派发与生命周期工具。
- Pi 首次设置内置模型时，两种入口均保留头部并用 `builtinPreference` 生成引用。仅同名内置角色且正文去空白后完整等于 `<!-- nonllis:use-builtin -->` 时跟随包内描述、正文与守则。保留额外片段和工具收紧。旧文件按自定义正文处理，禁止按角色名批量替换。
- Codex 项目先读宿主设置和共享设置，再回退到项目和用户的 `acp-delegate.json`、宿主默认。用户级不读某个项目。生成的 TOML 只在相应作用域生效，变更后重新生成并新开会话。
- 单字段重置保留另一字段，完整重置清除策略。Pi 生成单行 YAML 映射，手写多行字段只读，避免按行修改误吞相邻字段。模型可用性由宿主确认，语法检查无法验证在线可用性。
- Codex、Pi 的 model 与 thinking 分别支持固定、继承与 `auto`。批量自动设置须明确指定 all。按字段合并 `auto.strategy`（默认 balanced，另有 economy 和 quality）和 `auto.maxThinking`。OMP 忽略共享自动项。派发开关、任务授权与必需评审独立生效。
- 主会话依据实时清单按次选择，不回写偏好。Codex 描述与技能只能提示，须获授权且角色允许覆盖，省略自动字段的 TOML 赋值。Pi 仅用 selection 为自动字段填具体 model 与 thinkingLevel（不传 auto 字面量），核对固定或继承等级与上限。无法满足时停止，缺宿主回执须标未确认。
- Pi 自动路径用 `--model p/a --thinking low`，禁止拼为 `--model p/a:low`。宿主优先匹配完整 ID，可能命中同名模型并丢失等级。用真实请求核对两项，保留 `p/id:auto` 作为模型 ID。

```js
// 错误。子进程切换 cwd 后相对路径可能指向另一台设备的发行目录或错误的用户目录。
execFileSync(bin, args, { cwd: root });
// 正确。在调用方解析并固定两个宿主的数据目录。
execFileSync(bin, args, { cwd: root, env: { ...process.env, CODEX_HOME: codexHome, PI_CODING_AGENT_DIR: piHome } });
// 不要复制模板全文固化旧版提示词。仅新建偏好时引用模板，保留手写正文。
edits.push({ path, before, after: before === null ? builtinPreference(after) : after });
```

## 独立 CLI

- `nonllis init` 将调用目录和包根分别传给 `runInit`。npm 的 bin 可以是链接，资源路径从实际入口计算。
- `nonllis submodel codex|pi` 仅操作当前用户层。拒绝 `--project`。预览、确认和读回均使用相同作用域，不调用项目脚本。已有项目覆盖只在宿主派发时生效。无操作参数时仅在输入和输出均为终端时进入菜单，管道中只读。
- 宿主管理命令要求明确给出 codex、pi、[omp](./omp.md) 或 all，all 仍只含 Codex 和 Pi。适配旧安装脚本时只传校验过的参数，防止缺参触发旧版默认的双端操作。
- `npm run build` 同时交付离线 tgz 和旧压缩包。CLI 不依赖宿主 SDK。ESM 打包时保留 Codex 资源模块的原始文件位置，并为 YAML 的 CommonJS 依赖提供 createRequire。仅检查构建成功无法发现运行期加载错误。

```ts
// 错误。项目里的同名角色会被选为编辑目标。
const roles = discoverAgents(process.cwd());
// 正确。独立入口只给 Pi 适配器传入包根和已校验的用户目录。
const models = piModels(root, modelHome("pi"), applyChanges);
```

## 安装与失败处理

| 情形 | 处理 |
|---|---|
| 发行物生成 | `delegate/release.mjs` 按文件列清单。新增运行时资源同步登记，禁止复制本机配置和跟随链接 |
| Pi 同名工具或旧注册 | 预检报告来源，由用户明确切换。保留自定义角色和旧包 |
| 旧 Codex 校验标记 | 仅显式 install 可迁移。update 不接管，卸载保留旧版和偏好 |
| 目标手改、链接或跨作用域 | 写盘前报错。受管文件更新失败时回滚，并报告未恢复的文件 |
| 评审缺失、中止、截断或无交付 | 保持待评审，禁止把过程消息或自检当作通过 |

## 回归

- `npm run typecheck && npm test` 检查跨宿主角色、路由、偏好、回滚和单仓、工作树、客户线。
- `npm run build && npm test -- cli- && npm run test:install` 在空缓存、临时 npm 前缀和隔离用户目录检查发行物、重装、冲突、更新和卸载。
- `npm run test:pi` 覆盖 Pi 生命周期和真实进程。`npm run test:delegate` 检查真实 Codex 的角色和两个短名 Skill。
- 插件、Hook 与 MCP 按 [Codex CLI 契约](./codex-cli.md) 运行真实宿主测试。测试只使用隔离目录和本地模拟服务。
