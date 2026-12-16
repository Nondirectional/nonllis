---
applies-to:
  - agents
  - delegate
  - extensions/delegate
  - codex/delegate
  - install.mjs
  - test/pi
  - test/install.mjs
  - test/codex/delegate-smoke.py
  - test/unit/delegate-context.test.ts
  - test/unit/delegate-install.test.ts
  - test/unit/delegate-models.test.ts
  - test/unit/delegate-roles.test.ts
  - test/unit/delegate-runner.test.ts
read-when: 改共享角色、派发上下文、Pi 子进程、Codex 角色安装、偏好文件或分发流程时
max-lines: 100
---
# 子代理契约

## 职责与证据

- `agents/` 是五份正文与通用守则的唯一维护源。Pi 注入运行协议，Codex 生成 `acp_` 原生角色。不要将一个宿主的通知或角色名写入共享正文。
- 只有主会话派发、管理任务、落盘调研报告和提交。worker 按指定文件写入。其他四个角色只读。工具清单和角色指令无法隔离任意 shell 操作。
- `delegate/context.ts` 只读当轮工作区与会话指针。未初始化可独立派发。没有本会话任务时不从其他窗口的镜像接管。客户线、任务或检出位置变化后重取上下文。
- `Code root:` 只标记工作树重定向，普通派发路径使用 `Dispatch paths:`。提供实际 PRD、可选设计、规范入口、客户线、代码根和验收证据。主会话按任务补齐目标与允许写入的文件。
- trivial 自检，normal 依 `skills/nonllis-check/SKILL.md` 的阈值，large 始终独立评审。评审者只报告问题，实现者修复并复测后再次交审。不能用 worker 的续跑上下文评审自己的改动。

## 模型与作用域

- 可选的 `.nonllis/agents.json` 按角色、按字段解析。宿主专属值覆盖共享字段。未知角色、字段、非法等级或空 ID 拒绝，不能静默降级或记录凭据。
- Pi 显式调用优先，其后为项目宿主设置、共享设置和原有角色文件。子进程带 `PI_ACP_DELEGATE_DEPTH`，不注册派发与生命周期工具。
- Codex 项目先读宿主设置和共享设置，再回退到项目和用户的 `acp-delegate.json`、宿主默认。用户级不读某个项目。生成的 TOML 只在相应作用域生效，变更后重新生成并新开会话。
- 单字段重置必须保留另一字段。模型可用性由本机宿主确认，不能将语法检查当作在线验证。

```js
// 错误。子进程切换 cwd 后相对路径可能指向另一台设备的发行目录或错误的用户目录。
execFileSync(bin, args, { cwd: root });
// 正确。在调用方解析并固定两个宿主的数据目录。
execFileSync(bin, args, { cwd: root, env: { ...process.env, CODEX_HOME: codexHome, PI_CODING_AGENT_DIR: piHome } });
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
- `npm run build && npm run test:install` 在两个临时用户目录检查发行物、重装、冲突、更新和卸载。
- `npm run test:pi` 覆盖 Pi 生命周期和真实进程。`npm run test:delegate` 检查真实 Codex 的角色和两个短名 Skill。
- 插件、Hook 与 MCP 按 [Codex CLI 契约](./codex-cli.md) 运行真实宿主测试。测试只使用隔离目录和本地模拟服务。
