---
name: nonllis-check
description: "Only in projects with a .nonllis/ directory. After implementation, verify correctness, tests, spec sync, scope and cross-layer effects; decide whether independent read-only review is required. Implementers fix and retest before reassessment."
---

# nonllis-check：写完之后的质量检查

主会话按档位选择自检或独立评审。实现者负责校验、修复与复验。`reviewer` 只读，只核验证据并报告问题，不修改文件、不操作生命周期、不再派发。

用户暂缓提交或归档时，只汇报变更、验证和风险，保留任务指针。不得提交、归档或调用 `nonllis_journal`。在获准收尾并归档后再记自检或评审结论。

正式任务通过校验和评审后，主会话按 `/nonllis-finish` 在主检出一次调用 `nonllis_task` `action: "close"`。必需评审缺失、失败或过期时阻断 close，不得退回自检或手动分步绕过。无活动任务的小改免任务时逐行自检并跑项目校验，无归档和日志。

## 是否需要独立评审

先核对当前模式。仅在明确 `Delegation: off` 时，所有档位由主模型逐行复核 diff 和新增文件，完成下方检查，修复后复验。提交和收尾仍按用户授权执行，归档后再记自检结论和风险。保留档位与切片要求，跳过独立评审。额度耗尽、评审失败或设置异常均不能代替用户关闭派发。

`Delegation: review` 仅派独立只读评审员，修复和验证由主会话完成。review 与 on 模式都**先看档位**（注入的 `Tier:` 行，缺失即 `normal`）：

- `trivial`：**不派**。主模型逐行复核 diff + 跑全量校验，复核结论（改了什么、风险点、验证结果）写进 journal。
- `normal`：按下面阈值表判断，**命中任一条就派**。
- `large`：**必须独立评审**，即使当前切片很小。

| 触发条件 | 为什么自己容易看不见 |
|---|---|
| 跨层（≥2 个顶层目录） | 接缝处最容易漏 |
| 碰不变量（指针 / 注入 / `ExecFn` / worktree 路径解析） | 静默污染，单测容易绕过 |
| 新增对外接口或工具签名 | 契约变更 |
| `diff` > 300 行 | 人工复核会疲劳 |
| 无新增测试覆盖 | 自检缺少证据 |

`normal` 一条都不命中 → 不派，走与 `trivial` 相同的自检路径（逐行复核 + 全量校验 + 结论进 journal）。跨 ≥2 个顶层目录且含 `extensions/`、碰不变量、新增接口或 diff > 300 行须用 `large`。范围超出当前档位时先 `nonllis_task start tier=normal` 或 `tier=large` 升档（只能升不能降），按新档位要求执行。纯文档跨层和无新增测试覆盖单独触发评审时不必升档。阈值（300 行）靠 journal 的 `dispatch:` 记录校准，不要反复调。

## 派发独立评审（on 或 review 命中门槛时）

- 用 `acp_delegate` 的 `reviewer`，独立上下文、只读，不复用实现线程。首行复制本轮 `Active task:` 实际路径，线任务保留 `lines/<line>/`。同轮启动后尚无摘要时，用 `nonllis_task current` 与 `start` 返回的 PRD 绝对路径核实任务目录，再填写 `Active task:`。
- 附 `prd.md`、`design.md`（若有）、`.nonllis/spec/index.md` 和实际代码根的绝对路径、客户线、目标、验收标准、原可写范围和变更边界。评审期间无可写文件。
- 合并为一次交接，列出改动文件（含未跟踪文件）、校验命令、结果和未验证项。给出定位依据，省略完整 diff 和过程日志。评审者独立读取实际改动，主会话核对证据后只补缺口。
- `reviewer` 按严重性返回 file:line、影响和复现依据，明确未验证项。主会话核实后交实现者修复并复验，将新 diff 与证据交回独立评审，直到通过。
- 缺少独立上下文、失败、取消或未返回分别记录，保持「待独立评审」，不可用自检替代，不得提交或收尾。仅范围、依赖、变更和验证均未变时复用已核实的通过结论。发生变化或证据失效，复验后另开独立上下文复审。不能凭启动记录或 DONE 放行。

## 检查清单

复用本轮已核实且未变化的材料。用 `git status --porcelain` 与 `git diff --name-only HEAD` 确认改动集合，按需补读 `prd.md` → `design.md`（若有）→ `.nonllis/spec/index.md` 的 Quality Check 段及命中的规范正文。注入有 `Code root:` 行时单仓从 `<Code root>/.nonllis/tasks/<name>/` 和 `<Code root>/.nonllis/spec/...` 读，polyrepo 任务产物与 spec 恒在纪律根。实现者运行项目自身的 lint / typecheck / test（从 package.json scripts、Makefile、CI 找），有失败先修到过。项目没有某类命令就跳过并在报告注明。评审只读核验命令与输出，需写盘的补验交实现者。

- **正确性** 与 prd 需求和验收一致，无调试输出、死代码、压制警告或绕过类型检查，错误路径已处理。
- **测试** 新函数/模块有测试，bug 修复带回归测试，行为变化同步更新既有测试。
- **spec 同步** 代码契约（签名、数据格式、字段含义）变化已更新 `.nonllis/spec/`，学到的非显而易见内容在工作提交前跑 nonllis-update-spec 沉淀。
- **scope 纪律** 无顺手整理、无提前抽象/投机兜底、无验收外改动，修复落在行为所在处而非调用侧。
- **跨层影响**（改动跨层时）读写路径、层间类型/schema、错误传播、同概念的一致性。新建文件前先 grep 现成实现。

实现者修复机械问题（lint、类型、import、死分支、失败断言）后复跑项目校验，需独立评审时重新提交证据复审。设计或判断类问题、或修复要碰范围外文件时，记录证据停下交用户，不悄悄重写或扩大改动。详细检查示例见 [references/checklist.md](references/checklist.md)。
