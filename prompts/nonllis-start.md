---
description: 恢复或接续 nonllis 任务，按需查询状态或规划 PRD
---
<!-- nonllis:start -->
Workflow 关闭时仅查状态和规范，可用 nonllis_task status 加 name 定位，不启动或接管。
仅执行请求对应的部分，按项目工作流和本轮状态行动。未指定操作时只恢复上下文并建议下一步。项目没有 `.nonllis/` 时提示 `/nonllis-init` 并停止。保留原请求中的任务名、客户线与限制。

请求参数 $ARGUMENTS

## status

只读查询，到此停止。结合本轮快照和 `nonllis_task status` 的 this session 与 tasks 汇报本会话任务和活跃列表，按需读 task.json 补标题。不要用可能清理过期指针的 current 或 list。取 `.nonllis/workspace/non/` 最新卷最后一个 Session 的日期、任务、摘要和待办（也识别旧 Summary、Next Steps）。统计 `.nonllis/spec/` 顶层除 index.md 外的规范数。无记录、零项和错误如实报告。不得启动、清理或写入。

## resume

- 以本轮状态和 `Active task:` 为准，缺失时只读核对 `nonllis_task status`。不凭其他会话、共享镜像或历史消息接管。按真实目录读 task.json、原 PRD、已有设计和规范索引，按需读 worktree.json。报告状态、任务、已有材料、客户线和下一步。
- `no_task` 时先检查是否要接续已有任务。明确接续时核实名称、客户线、原 PRD 和批准状态。主会话仅对进行中或已获批的任务按名调用 `nonllis_task start`。`name` 用核实后的完整任务目录名，保留已有日期前缀。不以标题、简称或路径试启动。先消除同名和检出歧义，再核对接续回执。请求恢复不代表批准。不要重建已有任务。
- 单仓以 `Code root:` 所在检出为准。多仓任务和规范留在纪律根，按 `Line:`、`Customer line:`、`Repo` 核实成员代码根。指定默认线用 `nonllis_line use`，单次建任务传 line，歧义先问。
- 仅在已获授权的实施阶段用 nonllis-check 准备和验证。工作树由 `nonllis_worktree` 管理。工作提交合入主检出后按 `/nonllis-finish` 一次调用 `nonllis_task` `action: "close"`。用户暂缓时停止提交、归档和日志。

## plan

仅主会话规划。无任务时问答、调查直接做。符合小改边界（项目允许、明确低风险、单仓单层至多两文件，不改契约或核心不变量，不触发大改）可免任务、审批、归档和日志。先读规范，逐行自检并完整验证，提交须另获授权。存疑或超界先停，保留改动转正式任务，不拆单。其他需要改文件的新工作调用 `nonllis_task create`。已有任务（含显式 `trivial`）遵循原阶段。

1. 只在任务实际目录写 prd.md、design.md 和 research/*.md。先查代码、测试、规范与历史记录。明确 `Delegation: off` 或 `Delegation: review` 时自行调研规划。仅 on 且节约总成本时，即使单项也委派 `researcher`，按需用 `planner`、`oracle`。三者只读，禁止再派发，主会话保存 research/。派发首行复制本轮 Active task 路径，附任务材料、规范索引、代码根绝对路径、客户线及验收边界。
2. 普通任务填完模板三节就展示 PRD 请求批准。Goal 一句话，Requirements 写范围、排除项与 file:line，Acceptance Criteria 列可验证结果。已知改动路径时可加 `## Planned Paths`，逐行写 `- ` 后接反引号包裹的相对路径，多仓带成员路径前缀。按需补 Decisions。`large` 必写 Plan，每片 ≤45 分钟且有验证命令。新增接口、数据结构变化或至少三个模块间取舍时补设计，说明契约、兼容影响与理由。
3. 只问未决取舍。按[交互规范](../.nonllis/spec/interaction.md)一次列出独立问题 Q1、Q2 等及其影响，A、B 等选项各写代价，推荐项恒居首并标明 (推荐)。收到 Q1A 或 all A 等答复先复述并更新 PRD。建议不等于授权。批准单独询问，不编号。
4. 展示最新版 PRD 和设计摘要后等待。只有用户明确批准 PRD 才能 start。批准覆盖范围内必要的本地提交，默认一次工作提交，可按逻辑拆分或追加修复，无需审批笔数。实质变化重新审批。批准前禁止改产品代码。
