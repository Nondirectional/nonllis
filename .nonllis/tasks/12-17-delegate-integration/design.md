# nonllis 双宿主子代理设计

## 边界和来源

以 nonllis 的 4002a6d 为基线。吸收 pi-acp-delegate 的 f3ac6b2 和 codex-acp-delegate 的 c470c41，保留 MIT 许可与来源记录。构建只读本仓库，两个旧仓库仅供迁移时核对。任务、工作树、日志和会话身份继续由 extensions/nonllis/ 负责。

| 模块 | 职责 | 关键约束 |
| --- | --- | --- |
| agents/ | 五份 Markdown 和通用守则 | 主线程规则、Pi 文件通知协议与 Codex 交付规则分别维护 |
| delegate/ | 角色解析、模型偏好、任务摘要与派发规则 | 无 Pi SDK 依赖，无常驻调度服务 |
| extensions/delegate/ | Pi 进程、事件流、队列、通知、Fleet 和模型命令 | 保留 acp_delegate、acp_delegate_wait、acp_delegate_cancel、subagent_models、/submodel、/acp-fleet |
| codex/ | 生成原生角色 TOML、派发及模型管理 Skill，复用现有插件 | 继续使用原生线程，保留插件命名空间和现有四个 MCP 工具 |
| install.mjs | 装配、预览、诊断、更新和卸载 | 按宿主独立检测，先检查冲突，再修改受管文件 |

## 一次派发如何完成

1. 主会话先按当前线程和项目读取任务。没有项目时只提供通用角色和模型管理。已初始化但无活动任务时遵守已有建任务约定，绝不借用其他窗口的镜像。
2. 任务存在时，沿用 workflow.md:47-53 和 nonllis-check 阈值。任务摘要包括 Active task、绝对 PRD 和可选设计路径、规范索引、实际代码根、客户线、允许写入的文件、目标和验收方式。路径从已解析工作区派生，不能用子任务文本改写根线程身份或代码根。
3. Pi 通过 acp_delegate 运行。Codex 由主会话使用原生派发能力，宿主支持时关闭历史复制。独立工作可并行，同一文件只给一个写入者。只读角色禁止落盘，主线程按需保存报告。角色指令不能代替权限隔离。
4. worker 返回验证命令和关键结果。reviewer 收到文件列表、边界与已有证据，核验并报告缺陷。主线程安排修复和复验，必要时交回评审。缺失、失败和取消分别记录，不以自检替代必需的独立评审。任务操作与提交留给主线程。

## 模型配置和作用域

可选的 .nonllis/agents.json 用角色名作为键。每项允许 model、thinking 和 pi、codex 两个同形覆盖对象。跨宿主 ID 不相同时分别填写，禁止传递密钥。示例只展示结构，默认不创建配置。

```json
{
  "reviewer": {
    "thinking": "high",
    "pi": { "model": "provider/model-id" },
    "codex": { "model": "gpt-6.2-sol" }
  }
}
```

- 按字段解析。显式项目宿主偏好优先于共享值，未设置时沿用已有项目定制、设备偏好及宿主默认值。旧的 Pi 角色文件与 Codex acp-delegate.json 保持可读。来源冲突要显示实际采用的值及作用域。显式调用参数遵循宿主原有优先级。
- Pi 保留角色文件和模型命令语义。Codex 为项目覆盖显式生成项目级角色，避免一个项目影响其他项目。变更后提示新会话加载，不承诺实时改变运行中的线程。未授权时不通过 Hook 自动写配置。
- 对未知角色、字段、非法等级和缺失模型给出诊断。不能验证某台设备的在线模型可用性时明确说明。偏好与受管角色更新失败时回滚已完成写入，报告任何未能恢复的文件。

## 分发和迁移

- 目标入口为 node install.mjs pi、codex、all、doctor、update、uninstall，支持预览和按宿主限定范围。分发包携带两端需要的资源，用户独立选择宿主。保留现有 Pi 包安装和 Codex 本地 marketplace 安装说明。
- Pi 旧包与集成版存在同名工具。预检发现冲突时给出精确来源和切换方法，不擅自删除。迁入后重新计算 manifest 与扩展根，避免子进程加载两个相同入口或启动主会话生命周期逻辑。依据 pi-acp-delegate/acp-delegate/runner.ts:215-263。
- Codex 工作流技能保留插件命名空间。短名 $submodel、$acp-delegate 与原生角色继续作为显式托管资源安装，避免同名双份发现。迁移沿用旧版内容校验，保留手改文件，记录资源归属。更新与卸载不接管无关资源。依据 codex-acp-delegate/installer.mjs:64-99,175-241。
- 测试使用临时 HOME、CODEX_HOME 和 Pi 用户目录，分开验证旧包共存检测、移除、重装和原有偏好恢复。真实设备切换与旧仓库归档单独决定。
