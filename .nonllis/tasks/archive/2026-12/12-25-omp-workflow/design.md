# omp Core 和 Workflow 设计

## 执行边界

- `omp/` 保留宿主薄层：启动和会话事件只负责缓存失效，工具执行和 `renderState` 从当前宿主上下文取得身份。事件、命令、工具三种入口使用同一绑定函数；传参不允许指定项目根、身份或 profile。命令在调用时拿 cwd，不捕获扩展加载目录。
- 绑定顺序：核对 `ctx.agent.kind === "main"` 和可信会话 ID → 找当前 `.nonllis/` → 解析 canonical checkout / repo / line → 核对权限 → 调共享只读渲染或 `executeTool`。ID 的文件键带 `omp-` 前缀，使用确定性、无截断冲突的映射；缺 ID 时不给写权限，不回退 `default`。恢复/切目录后不复用旧绑定。
- 复用 `resolvePolyWorkspace`、`renderStartup`、`renderState`、`coreTools`。工作区解析中断、发生切换或权限下调时，不使用旧能力完成新调用。`ExecFn` 对单次调用显式 cwd 优先，保留超时、signal 和退出状态。

## 状态与工具

| 状态 | 提示 | 工具 |
|---|---|---|
| 主会话未初始化 | 无任务状态 | Workflow 开启才提供 `nonllis_init` |
| 主会话已初始化 | 每次用户输入都渲染当前状态；启动摘要、压缩和变更后的续轮按探针刷新 | 按启用模式注册/激活，工具执行前独立复核 |
| Workflow off 或设置不可核实 | 只读状态和恢复警告，保留项目规则 | 仅 `coreTools` 许可动作；陈旧 schema 无法放行 |
| 子会话、身份无效或绑定冲突 | 不注入可执行工作流；冲突主会话给诊断 | 不提供或不执行生命周期写入口 |

- 首选基于探针证实的宿主事件修订激活工具及注入状态。不在可重入的提示钩子写盘，也不把旧状态追加到历史里当实时状态。init 后重新绑定并刷新工具，刷新须幂等。
- 入口从共享清单生成 omp skill/命令映射，不复制正文。兼容展开只认本轮显式入口，固定章节和包内相对链接；项目 workflow 覆盖保持原文。评审任务拥有 OMP 的 review/finish 具体文案。
- 提交前核对 `.nonllis/spec/` 中宿主、worktree、polyrepo ExecFn 与 tier 规则。只在实现选定后登记新的宿主契约和 spec 路由，避免用 Codex 的 turn 记录方案作为 OMP 绑定依据。