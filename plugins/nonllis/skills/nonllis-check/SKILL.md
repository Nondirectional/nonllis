---
name: nonllis-check
description: "Only in projects with a .nonllis/ directory. Runs a five-category quality check (correctness, tests, spec sync, scope discipline, cross-layer impact) over the task's changes, executes the project's lint/typecheck/test commands, and fixes problems directly before re-running. Use after implementation, before the commit plan; the reviewer sub-agent via Codex agents runs it only when a dispatch threshold is hit, otherwise the main model does. ($nonllis:nonllis-check)"
---

# $nonllis:nonllis-check：写完之后的质量检查

对当前任务的改动做五类检查 + 跑项目自身校验 + 直接修复。执行者可能是 Codex 可用的 `reviewer` 子代理，也可能是主模型自己——**先按下一节决定派不派**，两条路径走同一份清单。

## 决定派不派 reviewer

**先看档位**（注入的 `Tier:` 行，缺失即 `normal`）：

- `trivial`：**不派**。主模型逐行复核 diff + 跑全量校验，复核结论（改了什么、风险点、验证结果）写进 journal。
- `normal` / `large`：按下面阈值表判断，**命中任一条才派**。

| 触发条件 | 为什么自己容易看不见 |
|---|---|
| 跨层（≥2 个顶层目录） | 接缝处最容易漏 |
| 碰不变量（指针 / 注入 / `ExecFn` / worktree 路径解析） | 静默污染，单测容易绕过 |
| 新增对外接口或工具签名 | 契约变更 |
| `diff` > 300 行 | 人工复核会疲劳 |
| 无新增测试覆盖 | 自检缺少证据 |

一条都不命中 → 不派，走与 `trivial` 相同的自检路径（逐行复核 + 全量校验 + 结论进 journal）。

后三条（碰不变量 / 新增接口 / diff > 300 行）与 `large` 的判据（`workflow.md` 的 `### Task tiers`）逐条重合——`normal` 任务命中它们时，正确动作是先用 `nonllis_task start tier=large` 升档（只升不降），再按 `large` 的切片要求走，而不是停在 `normal` 只派一次 `reviewer`。**第一条「跨层」比 `large` 判据宽**：`large` 要求跨**可执行**层（含 `extensions/`），而纯文档改动（只碰 `skills/` / 提示模板 / `docs/` / `.nonllis/spec/`）命中它时**只派 reviewer、不升档**——文档接缝真会漏（T1 漏过 `design.md` §6），但没有可执行面就没有切片与 design.md 的负担。对 `normal` 真正新增的触发条件只有第五条（无新增测试覆盖）。

> 阈值（300 行）是**初值**，靠 journal 的 `dispatch:` 记录校准；没有数据之前不要反复调（45 分钟是 `large` 的切片预算，不是派发门槛）。`12-14-decision-model-advice` 若将来用 classifier 替这套规则，是替换而不是并存。

## 派发 reviewer 时

**上下文传递比减少派发更省时间**——把它本该付的成本先付掉，别让它从零重建：

- `task` 首行：`Active task: .nonllis/tasks/<name>`
- 附绝对路径：任务目录的 `prd.md`、`design.md`（若有）、`.nonllis/spec/index.md`
- 附**已跑过的校验命令与结果**（实现者自检的输出）
- 附**主模型的变更边界声明**（最小行为差距 / 行为所在处 / 预期改动 / 明确不做）
- 附改动文件清单（`git status --porcelain` 与 `git diff --name-only HEAD`）
- 要求 reviewer：**先核实上述证据、再找新问题**；发现问题直接修复，修完复跑校验命令，报告改了什么与验证结果
- 拿到结果后主模型复核 diff，再进入提交

## Step 1：确定改了什么

```bash
git status
git diff --name-only HEAD
```

## Step 2：读任务产物与规范

按序读 `prd.md` → `design.md`（若有）→ `.nonllis/spec/index.md` 的 **Quality Check** 段及其指向的规范文件。index 是指针不是目标，要读到具体文件。注入有 `Code root:` 行时：单仓从 `<Code root>/.nonllis/tasks/<name>/` 读任务产物、从 `<Code root>/.nonllis/spec/...` 读 spec；polyrepo 任务产物与 spec 恒在纪律根。

## Step 3：跑项目自身的校验

运行项目自己的 lint / typecheck / test 命令（从 package.json scripts、Makefile、CI 配置里找）。有失败先修到过；项目没有某类命令就跳过并在报告里注明。实现者已跑过的那一遍不必重做——先核对它交接的命令与输出（失败过就复跑），只在修完问题后复跑。

## Step 4：五类检查清单

### 1. 正确性

- [ ] 逻辑与 prd.md 的需求、验收标准一致？
- [ ] 没有残留调试输出（print / console.log）、注释掉的死代码？
- [ ] 没有压制警告或绕过类型检查的写法？
- [ ] 错误路径处理了，而不是只顾 happy path？

### 2. 测试

- [ ] 新函数 / 新模块有对应测试？
- [ ] bug 修复带了回归测试？
- [ ] 行为变化同步更新了既有测试？

### 3. spec 同步

- [ ] 代码契约（接口签名、数据格式、字段含义）变了，`.nonllis/spec/` 里对应的文档更新了吗？
- [ ] 这次学到的非显而易见的东西，值得让未来的会话不再踩一遍吗？（值得 → 记下来，工作提交之前跑 $nonllis:nonllis-update-spec，让它随工作提交）

### 4. scope 纪律

- [ ] 有没有任务不需要的顺手整理（tidying）？
- [ ] 有没有为尚不存在的场景加的抽象、配置或扩展点？
- [ ] 有没有为不可能出现的状态写的投机性兜底？
- [ ] 有没有验收标准没提到、却被改动的文件？
- [ ] 有没有把修复放在调用侧，而不是行为真正所在处？

### 5. 跨层影响（改动跨层时）

- [ ] 读路径正确：存储 → 服务 → API → UI？
- [ ] 写路径正确：UI → API → 服务 → 存储？
- [ ] 类型 / schema 在层间传递一致？
- [ ] 错误能正确传播到调用方？
- [ ] 其他用到同一概念的地方保持一致？新建文件前先 grep 有没有现成实现？

## Step 5：修复与上报

- 机械、局部的问题（lint 提示、缺失类型、错误 import、死分支、失败断言）→ **直接修复，然后复跑 Step 3**，直到全绿。
- 设计或判断类问题（命名共享概念、移动模块边界、改公共接口）→ 记录证据与建议，停下来交给用户，不要悄悄重写。
- 修复会碰到任务范围外的文件 → 说明原因并停下，不要自行扩大改动。

## Codex 宿主约束

- 使用 MCP 工具 `nonllis_init`、`nonllis_task`、`nonllis_journal` 和 `nonllis_worktree`。仅根线程执行任务操作，子代理不得代行生命周期写入。
- 使用 Codex 可用的子代理。无法委派时可在主线程调研和实现。若项目要求独立评审却没有可用的独立上下文，标记为「待独立评审」，说明原因，保持评审门禁，不得伪称通过。
- 新线程先检查当前任务。用户指定已有任务时先读原 PRD，规划获批后或接管进行中任务时使用 `nonllis_task` 的 `start` 和明确的 `name`。避免同时在两个窗口编辑。
