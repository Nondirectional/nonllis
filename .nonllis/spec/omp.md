---
applies-to:
  - omp
  - test/omp
  - cli/omp.mjs
  - test/unit/omp-roles.test.mjs
  - test/unit/omp-delegate.test.mjs
  - test/unit/omp-models.test.mjs
  - test/unit/omp-install.test.ts
  - test/unit/omp-review.test.mjs
  - test/unit/omp-close.test.mjs
  - test/unit/omp-session.test.ts
  - test/unit/omp-tools.test.mjs
  - test/unit/omp-skills.test.mjs
read-when: 改动 omp 宿主绑定、工具、命令、会话状态或真实宿主测试时
max-lines: 80
---
# omp 宿主契约

## 加载和权限

- 从仓库执行 `node omp/build.mjs`，使用 `dist/omp.mjs`。打包共享运行时和 TypeBox，保留宿主 SDK 外部导入。直接让 omp 加载源码时，宿主的模块解析可能使 schema 无法序列化。资源从入口所在目录的上一级读取。
- 通过宿主 `getAgentDir()` 读取当前 profile，默认开启 Workflow，派发默认 review。设置异常或权限收紧后，旧实例保持只读，恢复写入需重启。子会话不注册主会话命令，工具和命令执行时再核实身份。
- Workflow 关闭时只接受共享 `coreTools` 的查询。坏清单等绑定错误须保留关闭提示、待恢复收尾和可安全读取的项目规则，禁止借单仓降级写入。缺少独立评审证据时保持待评审。close 只允许宿主附带已核验证据，单独 archive 不开放。

## 会话与工作区

- 只认 `ctx.agent.kind === "main"` 和 `ctx.sessionManager.getSessionId()`。键为 `omp-` 加完整 ID 的 UTF-16LE 字节序列的 SHA-256 小写十六进制摘要，避免文件名净化和截断冲突。缺失身份拒写。`sessionOnly` 禁止从共享镜像接管。恢复读取原指针，新建和分叉需按名接续。
- 在每轮和工具调用时解析当前 cwd、检出、客户线和会话选择。执行前比对绑定，包括主仓 worktree.json 的内容及缺失状态。例如发出 up 请求前配置从旧目录换到新目录，应拒绝执行，两个目录和指针均保持原状。关联检出无法核实 Git 登记时禁止把本检出当作主仓。
- init 写入前用候选清单检查成员路径和选线，核实 AGENTS.md 是普通文件或缺失。客户线环境变量来自项目配置，报错不得回显无效变量值。偏好损坏时仅提供安全的选线恢复操作，活动任务冲突仍然拒写。
- 复用 [ExecFn 约定](./polyrepo-execfn.md)，逐次传 cwd、超时和取消信号。成员仓查询须能看见各自的分支。

## 状态与入口

每轮通过 before_agent_start 重新渲染共享状态。init 和其他成功的工具操作在 tool_result 刷新同轮工具及状态。提示渲染不清理指针。生命周期命令从 delegate/skills.mjs 的入口清单生成，只展开被显式调用的包内正文或固定章节，保留参数、引用路径和项目覆盖。

## 五角色和模型偏好

- 构建入口保持 Node 20 可直接执行。从共享守则和五份角色正文生成插件内的 `agents/nonllis_*.md` 和预期定义。原始模板放进发现目录也会注册角色，只发布带前缀的定义。插件和用户角色都可能显示 user，必须用 discoverAgents 核对实际文件路径、普通文件身份和正文。升级只迁移收据、指纹和原包内容都吻合的旧 reviewer，保留用户手改并报冲突。
- 状态、同轮启动与命令展开统一使用受管角色名 `nonllis_*`。空闲时自行调查。只转换包内角色引用，保留项目正文、本地追加、用户参数和 journal 统计字段。测试注册回执时须隔离 HOME，单改 agent 目录仍可能读到其他 profile 的插件回执。
- 默认 review 只引导受管评审，显式 on 才附共享分工和四个新增角色，off 仅关闭受管派发。原生 task 的描述也会列出角色，测试必须同时检查主提示、工具说明和实际调用。保留其他原生角色。用单项 task 等待原生结果，拒绝无法兑现的 isolated 和工具覆盖。
- 从当前会话绑定解析交接，规划期只读。主会话核实用户授权，为 worker 在 solutionSpace 中填写 approvedTask、read、write、acceptance。只开放内建 read 和按清单授权的 write。派发、模型请求、工具调用和交付时复核任务、客户线、检出、模型与模式。
- 共享成员可以是纪律根，前缀匹配会把其他客户线及自定义任务树误授给 worker。排除其他线、回退仓、未声明的下级 .git 和 .nonllis。宿主会把不换行空格改成普通空格，拒绝会被重新解释的路径。可写路径须通过草稿选择器和 Git 归属、索引、忽略检查。例如独立成员仓可读取，但它的改动不在根仓补丁中，不能交给受管 worker 写入。
- `.nonllis/agents.json` 逐字段用 omp 覆盖共享值。显式模型只使用原生逐项 model 和 task.perCallModel 授权。仅声明等级时核对原生继承结果。父会话可能把 high 限制为 off，须核验实际 provider、模型 ID 和明确指定的等级与请求字段，不符即拒绝。禁止写用户 modelRoles 或静默回退。

## 受管评审和选择性提交

- worker 的改动由主会话用 grep 显式选行并核对补丁。已删除文件只在补丁中评审，不能给后续同名文件读权限，也不能要求已删除目录仍存在。
- 原生 task 派发钩子只给角色名。用一次性票据关联父调用、独立子会话、有效角色正文及最终结果中的来源与注册 ID。仅传显式交接，核对模型请求只含 read，执行时只准读取清单中的普通文件。仅缩小活动工具列表仍会暴露 report_issue。未知请求结构、越权调用、取消、截断或失败均保持待评审。
- 在任务检出根用 /nonllis-finish。eval 的 // nonllis:preview 逐项列出路径、标题和通过的测试。同文件有他人改动时用 grep 选行并检查补丁。review 和 on 模式下每笔正式工作提交都须单独派发 nonllis_reviewer，首行 `DONE PASS` 并另起行附结论与依据。常规自检不能替代。用 trivial 和同层有新增覆盖的 normal 检查无评审直接提交的拒绝路径。仅明确 off 时提供 self 自检结论。用 // nonllis:commit 重建并比较草稿，禁止直接暂存和提交。
- 提交前后以相同父版本核对依赖和暂存区。只检查路径和工作区会漏掉同路径的错误提交，须用补丁还原预期内容并核对实际 Git blob 和模式。无法展开的整文件预览拒绝提交。每笔工作提交均须独立取得对应证据。
- 原会话合入主检出后用最终测试记录调用 close。工作树接续须核对项目、客户线、祖先关系、文件树和未提交变化。由宿主合并各笔凭据。待收尾时用 // nonllis:archive 核对归档、日志、索引，再用 // nonllis:seal 独立提交。预检前核对路径和主检出 HEAD，生成收尾草稿前复核依赖。原计划只记录文件内容，恢复时还须从原提交核对可执行位，避免误收权限变化。中断后用原会话和参数恢复，禁止改用普通提交或重写日志。
- 对 Git 忽略或索引隐藏的改动，另核对交给评审员的普通文件与固定验收资料。缺失、空文件、内容和可执行位分开判断。每笔回执绑定本次选择，后续提交仅附带同一文件不能覆盖前一笔的评审。只有再次显式选中该路径才能更新它。旧回执按实际保存的证据核对。
- 终态正文仍要通过[共享证据检查](./commit-workflow.md#评审和测试的证据边界)，重复判定或冲突结论均须重新预览、复验和独立复审。收尾时用计划内移动前的材料摘要和日志原文，另验实际落盘及模式。测试覆盖只改固定资料、部分暂存、多次提交及中断恢复。

## 插件交付与用户目录

- `npm run build:omp` 生成 dist/omp/nonllis/。按 delegate/release.mjs 的 ompFiles 清单打包插件及包内引用，注册入口为 ./dist/omp.mjs。完整 `npm run build` 将同一份产物放入离线 tgz 和旧压缩包。构建后用 `npm run test:omp`，单测接续用 `npm run test:omp -- handoff`。
- 只有显式 omp 参数操作该宿主。all 仍为 Pi 和 Codex。CLI 和扩展都用 cli/home.ts 的 ompHome 校验目录。默认代理目录可由 PI_CODING_AGENT_DIR 覆盖，命名 profile 取自己的 agent。插件注册还受 XDG_DATA_HOME 影响。相对 XDG 路径会因进程 cwd 不同指向另一棵目录，必须在探测前拒绝。
- 在对应 agent 目录独立读取 nonllis-omp-workflow.disabled 和 nonllis-omp-delegate.disabled。默认 Workflow on 和派发 review。只有明确创建 nonllis-omp-delegate.enabled 才启用五角色，派发标记并存时拒绝。异常时保留警告和评审门禁。禁止通过配置别名继承另一 profile 的自检授权。
- 只对已核准名称和路径调用原生 plugin link 和 uninstall，读回实际链接、插件清单和角色。原生操作可能覆盖同名手装插件或丢弃用户锁文件字段，必须预检归属和冲突。再次核对原生调用前后的受管内容，回滚遇到并发手改保留备份并报告路径。
- 原生 list 可能迁移 XDG 注册表，预演只做本地检查。原生卸载会优先解析同名市场插件，也可能删除同名开发依赖。生成清单与入口、注册范围、目录稳定性、市场 ID 和各类依赖都应在写入前检查。旧文件移入备份后仍可能被编辑器写入，清理前复核指纹。

## 验证

运行 `npm test -- omp index workspace docs` 和 `npm run typecheck`。用 `node test/omp/workflow.mjs lifecycle` 及 `node test/omp/workflow.mjs entries` 检查真实请求中的工具表、命令正文、状态和写入结果。测试使用隔离 HOME、回环模型和临时 Git 仓。涉及共享边界时补跑 Pi 和 Codex 的真实 CLI 回归。宿主版本变更时用 test/omp/probe.mjs 的 runtime、session、safety 三组探针重新核实契约。

用 `node test/omp/review-close.mjs review` 和 `node test/omp/review-close.mjs close` 验证拒绝路径、独立只读请求、多次工作提交、工作树合入、暂存保护及中断恢复。当前实测为 omp/19.8.14 回环 Completions。主会话的命令拦截只防常见快捷操作，不能隔离任意 shell 或 eval 代码。

构建后用 `npm run test:omp -- roles modes models` 验证五角色和实际模型请求。用 `node test/omp/release.mjs upgrade /绝对路径/旧版.tgz` 验证旧 reviewer 迁移、设置保留和回退。回退前用新版卸载插件，再用旧版安装，旧 CLI 直接 update 会找不到用户目录副本。
