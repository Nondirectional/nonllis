# 交付 omp 插件与三宿主回归

Tier: large

## Goal
交付从发布物可独立安装、退回和卸载的 omp 插件，并证明旧项目能在三个宿主之间显式接续。

## Requirements
- 父任务：[omp 原生支持](../12-25-omp-support/prd.md)。依赖[工作流适配](../12-25-omp-workflow/prd.md)、[评审与收尾](../12-25-omp-review-close/prd.md)。负责安装、CLI、构建/清单、文档、发行回归；不改任务业务逻辑。
- 按 omp 原生插件注册流程生成独立插件根，提供所有脚本、技能、角色、引用和模板，只使用明确白名单；不打包源码仓用户设置。omp 安装不要求已有 Pi、Codex 或源码仓。对齐 `delegate/release.mjs:16` 与 `package.json` 的构建入口。
- `install/doctor/update/uninstall omp` 调用已验证的原生插件管理方式，显式诊断冲突、用户修改、链接与 profile。`workflow` 支持显式 `omp`；`delegate` 支持 `review/off/status`，首发拒绝 `on`。保留现有 `all` 双宿主语义，不静默扩大旧脚本写入范围。
- `cli/home.ts:8` 的宿主目录校验与 `delegate/toggle.ts` 的开关读写规则适配 omp 作用域，复核 `PI_CONFIG_DIR`、`PI_CODING_AGENT_DIR` 与命名 profile。不得因目录别名修改 Pi/Codex 的标记。
- 文档说明实测版本、安装/升级/诊断/禁用/卸载、显式接续、评审不可用处理；新增 `test:omp`。首发只宣告工作流和独立评审，不宣告五角色支持或 npm 发布。

## Acceptance Criteria
- [ ] 离线从干净构建产物完成安装、重装、更新、诊断、关闭和移除；插件资源不依赖源码仓。默认与命名 profile 互不污染，故障时保留手改文件。
- [ ] Pi→omp、omp→Pi、Codex→omp、omp→Codex 四向都在同一临时仓接续同一 PRD、任务名和日志索引；正常工作流端到端覆盖至少一次真实最小 close。
- [ ] 安装前后对比原用户范围、Pi/Codex 配置、`.nonllis/` 和无关暂存项；除预期文件外无变化。已落地的 Pi/Codex 安装与受影响入口回归通过。

## Plan
1. **≤45 分钟**：产物清单、独立构建与实际加载。验收：`npm run build:omp`；`node test/omp/release.mjs artifact`。
2. **≤45 分钟**：显式宿主参数、隔离开关、管理命令和诊断。验收：`npm test -- cli- omp-install`；`node test/omp/release.mjs install`。
3. **≤45 分钟**：四向接续、发布验收与文档。验收：`npm run test:omp -- handoff`；`npm run test:pi`；`npm run test:codex -- install`。
