---
applies-to:
  - omp
  - test/omp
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
- Workflow 关闭时只接受共享 `coreTools` 的查询。坏清单等绑定错误须保留关闭提示、待恢复收尾和可安全读取的项目规则，禁止借单仓降级写入。缺少独立评审证据时保持待评审。安全收尾接通前不开放 omp 的 close 和 archive。

## 会话与工作区

- 只认 `ctx.agent.kind === "main"` 和 `ctx.sessionManager.getSessionId()`。键为 `omp-` 加完整 ID 的 UTF-16LE 字节序列的 SHA-256 小写十六进制摘要，避免文件名净化和截断冲突。缺失身份拒写。`sessionOnly` 禁止从共享镜像接管。恢复读取原指针，新建和分叉需按名接续。
- 在每轮和工具调用时解析当前 cwd、检出、客户线和会话选择。执行前比对绑定，包括主仓 worktree.json 的内容及缺失状态。例如发出 up 请求前配置从旧目录换到新目录，应拒绝执行，两个目录和指针均保持原状。关联检出无法核实 Git 登记时禁止把本检出当作主仓。
- init 写入前用候选清单检查成员路径和选线，核实 AGENTS.md 是普通文件或缺失。客户线环境变量来自项目配置，报错不得回显无效变量值。偏好损坏时仅提供安全的选线恢复操作，活动任务冲突仍然拒写。
- 复用 [ExecFn 约定](./polyrepo-execfn.md)，逐次传 cwd、超时和取消信号。成员仓查询须能看见各自的分支。

## 状态与入口

每轮通过 before_agent_start 重新渲染共享状态。init 和其他成功的工具操作在 tool_result 刷新同轮工具及状态。提示渲染不清理指针。生命周期命令从 delegate/skills.mjs 的入口清单生成，只展开被显式调用的包内正文或固定章节，保留参数、引用路径和项目覆盖。

## 验证

运行 `npm test -- omp index workspace docs` 和 `npm run typecheck`。用 `node test/omp/workflow.mjs lifecycle` 及 `node test/omp/workflow.mjs entries` 检查真实请求中的工具表、命令正文、状态和写入结果。测试使用隔离 HOME、回环模型和临时 Git 仓。涉及共享边界时补跑 Pi 和 Codex 的真实 CLI 回归。宿主版本变更时用 test/omp/probe.mjs 的 runtime、session、safety 三组探针重新核实契约。
