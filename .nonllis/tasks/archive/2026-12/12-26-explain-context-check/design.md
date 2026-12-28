# 提供只读规则解释、上下文与操作预检的设计约束

## 边界

将能确定判断的约束复用于只读预检。整合规则解释、上下文预览和规范诊断。 从 cli/args.ts:27、extensions/nonllis/close-evidence.ts:161、extensions/nonllis/runtime.ts:133、extensions/nonllis/tier.ts:1 沿调用关系核实当前版本。与上一版本的结果对照，旧数据保留原语义。

## 行为与兼容

在 CLI 复用同一组规则展示当前上下文、工作流和评审原因。预检仅输出可证实的事实，未知时指明缺口。

不得写任务指针或改变 Git 状态。项目缺失、错误配置、未绑定会话和多仓歧义均有明确提示。

## 验证与回退

用实际工具和模拟仓对照档位、触发项、路径、只读状态与失败原因。 若候选退化，记录反例，修复或撤回候选，不影响已有任务、历史明细和用户偏好。

## 预检范围与复验

在 0.7.0 的只读查询上增加 explain 和 check。二者使用同一份诊断，后者通过退出码 2 区分已知阻碍。沿用 hostWorkflow、inspectWorkspace、specAdvice 与 health。只将 PRD 计划和显式文件路径作为假设范围，按各成员内路径复用 close 的归层、文件计数和不变量判据。未读取提交补丁时，行数和新增测试数保持未知。保留原始审批、宿主用户设置、工作提交验证和正式 close 入口。

改前在主检出执行 `npm test -- cli context tier close` 通过 4785 项。对照 `nonllis_task current` 与 `node dist/cli.mjs check codex --session "$CODEX_THREAD_ID" --path cli/check.mjs --path extensions/nonllis/close-evidence.ts`，两者定位相同任务，预检另报 large 和跨层。省略会话不采用本仓任务。新增三宿主临时仓测试核对计划、档位、关闭与异常设置、旧任务、恢复文件、成员路径及只读性。已有 close-evidence 用例验证真实 Git 工作提交与正式拒绝路径。

在 19eaa24 的本地克隆仅覆盖本次改动，使用仓库原锁文件。依次执行 `npm ci --offline --ignore-scripts --no-audit --no-fund`、`npm run build`、`npm run typecheck`、`npm test`、`npm run test:install`、`npm run test:pi`、`npm run test:codex -- install`、`npm run test:codex`、`npm run test:omp`、`git diff --check`。仅 Linux，实际宿主使用隔离回环。用户已有依赖改动未进入候选。最终模型效果单独评估。

首审后在真实临时仓移走 hy/backend，复现缺失成员没有列入阻碍。修正后同时核验客户线常驻成员和任务树范围，明确成员目录与回退情况，补关联检出未合流、omp 子目录、无 Git 根和正常共享仓。专项 11 项通过。

复审发现选线后可以定位当前任务，正式收尾还要求跨线唯一。临时多仓先复现 hy 与 yt 同名未报错，再沿用全线目录候选检查其他同名目录，保留原选线视图，并补本月已归档同名检查。当前预检只检查列出的前提，不扫描全部历史、其他窗口、Git 忽略规则或用户审批。规范问题仅供复查。
