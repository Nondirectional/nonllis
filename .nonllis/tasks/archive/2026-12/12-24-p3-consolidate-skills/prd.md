# P3 将九个工作流技能的职责合并为四个核心技能

Tier: large

[父任务](../12-24-lightweight-roadmap/prd.md) · [设计](design.md) · [入口清单与实测基线](research/baseline.md)

## Goal

日常只需记住 init、start、check、finish。每项规则只维护一份，现有命令、旧项目和自定义工作流继续可用。

## Requirements

- 按用途合并。init 初始化，start 查状态、接续和规划，check 做开发准备、验证、评审和规范更新判断，finish 处理正式收尾及手动记录。默认指引优先展示四个核心入口。见 `codex/skills.mjs:6`、`workflow.md:60`。
- 保留 status、brainstorm、before-dev、update-spec、journal 五个旧名，准确传递原意和参数。Pi 的 `/nonllis-journal` 保留直接执行路径。Codex 保留插件命名空间。见 `extensions/nonllis/index.ts:220`、`codex/skills.mjs:10`。
- 两端共用流程来源。按请求加载相关内容，保留 P0 的派发和独立评审规则、P1 的按需加载、P2 的短 PRD 与新旧日志。同步任务回执、初始化指引、模板、帮助、规范和发行清单。见 `extensions/nonllis/tasks.ts:883`、`delegate/release.mjs:7`。
- 保留底层工具和任务格式、acp-delegate、submodel、宿主权限和项目覆盖。不改本机安装与偏好，不迁移旧项目，不提前实施 P4。

## Acceptance Criteria

- [x] 每端只有四份核心流程。逐一验证九个原入口，五个兼容入口不复制流程，转发不循环、不丢参。独立安装包无缺失引用、重复注册或对源码仓的依赖。
- [x] 状态查询只读，能摘要新旧日志。接续核对任务和原 PRD，规划未批准不启动。开发准备不代行验收，规范判断不提交。三种模式下小改、各档位和必需评审门槛不变。
- [x] 手动日志只更新日志与索引，任务状态和 HEAD 不变。正式收尾只调用一次 close。暂缓时不提交、不归档、不写日志。
- [x] 在 Pi 和 Codex 隔离环境验证新安装、旧项目和旧工作流。分别报告核心流程数、宿主入口数、实际读取及完整请求字节，新增读取计入对照。核实并说明任何回退。

## Plan

每片预计不超过 45 分钟。

1. 固定入口映射、原调用语法和禁止的副作用。运行 `npm test -- codex-skills docs index`。
2. 合并共用正文，按请求选择阶段，更新工作流与回执。运行 `npm test -- workflow context tasks tier codex-handoff`。
3. 对齐宿主适配、发行清单、说明及规范。运行 `npm run build`、`npm run test:install`、`npm run test:delegate`。
4. 从独立安装包和旧项目验证九个入口。运行 `npm run test:pi`、`npm run test:codex -- install`、`npm run test:codex`。
5. 运行 `npm run typecheck`、`npm test`、`node --test bench/test/*.test.mjs`、`node bench/review-modes.mjs`、`node bench/context-probe.mjs`。核对对照结果，独立只读评审通过后本地提交并归档。
