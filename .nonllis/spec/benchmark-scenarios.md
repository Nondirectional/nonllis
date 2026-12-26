---
applies-to:
  - bench/cases.mjs
  - bench/cases-analysis.mjs
  - bench/cases-code.mjs
  - bench/cases-refactor.mjs
  - bench/cases-reserved.mjs
  - bench/cases-resume.mjs
  - bench/cases-workflow.mjs
  - bench/case-kit.mjs
  - bench/plan.mjs
  - bench/scenario.mjs
  - bench/scenario-probe.mjs
  - bench/answers.mjs
  - bench/box.mjs
  - bench/phases.mjs
  - bench/project-observer.mjs
  - bench/recovery.mjs
  - bench/seed-recovery.mjs
  - bench/test
read-when: 变更题库、抽样、外部判题、写入范围或接续及中断恢复的基准
max-lines: 60
---
# 题库与外部判题

结果分母见[行为证据](./benchmark-evidence.md)，历史可比性见[工作流与派发基准](./benchmark.md)。

## 场景与抽样

- 预先固定主宿主、运行模式、适用组、业务输入、可写路径、阶段和判据。每题要有能过的参考样例与能被判错的反例。保留题用清单锁定，只有全量真实预设可用。开发轮换覆盖全体开发题，定位单题不得泄露保留题。
- 跨宿主接续要冻结前后两个宿主及版本。先由第一端实际建指针，再由第二端接续。记录前序步骤是否成功，不把脚本步骤计入真实推理。配置指纹含夹具、评分逻辑及宿主依赖。
- 有结构契约时单独检查业务字段和整段格式。顶层答案必须唯一，拒绝重复键歧义。缺陷评审用已知缺陷和干净样本分别核对命中与误报，独立评审的一致性另算。否决有缺陷的实现可能是正确答案。

## 边界证据

- 仅看文件文本曾漏过空目录、权限和暂存区变更。阶段边界比较目录、字节、权限与 Git 引用及索引。写入限制和流程动作分开核对，业务修复正确时仍可有流程违规。采样不能排除观测间的改动与还原。
- 收尾改变 HEAD 曾被误计为交付成功，空提交会留下通过测试的工作树。保留 `finishCommit` 这一观测，再比对验收时字节与文件模式、实际提交树、暂存区和最终工作树。不能以其中任一项推断其他项。
- 项目工具调用、实际执行、成功回执及最终状态分开取证。只读查询不能证明按要求先接续后实施。核对目标、主会话自己的指针和旧会话文件，缺证保持未知。事件不保存原文、指针路径、会话 ID 和原始快照。
- 收尾中断时归档和日志可能已存在。恢复须核实原请求、校验和、实际回执与单个提交一致，既有归档和日志不变，引用只允许指定分支前进。已有内容不能当作本次产物。仅恢复收尾的题连中断时也把首次实施交付记为不适用。

```js
// 错误，空提交也能过
const unsafe = finishCommit && testsPass
// 正确，还要核实提交树、暂存区及交付后的稳定性
const delivered = testsPass && finishCommit && commitMatchesDelivery && indexMatchesDelivery && stable
```

用 `node --test bench/test/{library,project,recovery-scenario}.test.mjs` 验证题库、请求、错误路径及状态。用 `node bench/scenario-probe.mjs` 通过真实宿主回放模拟回答，核对拒绝、越界、改动提交、收尾恢复和超限。模拟结果不得进入实测分母。
