---
name: nonllis-check
description: "Only in projects with a .nonllis/ directory. After implementation check correctness, tests, spec sync, scope and cross-layer effects. Decide whether independent read-only review is required. Implementers fix and retest before reassessment."
---

# nonllis-check：写完之后的质量检查

主会话按档位选择自检或独立评审，两条路径共用下方清单。实现者负责校验、修复与复验。`reviewer` 只读，只核验证据并报告问题，不修改文件、不操作生命周期、不再派发。

## 决定派不派 reviewer

先核对当前模式。仅在明确 `Delegation: off` 时，所有档位由主模型逐行复核 diff 和新增文件，完成下方全部检查，修复后复验。通过后可提交和收尾，在 journal 如实记录自检结论和风险。保留档位与切片要求，跳过独立评审。额度耗尽、评审失败或设置异常均不能代替用户关闭派发。

开启派发时**先看档位**（注入的 `Tier:` 行，缺失即 `normal`）：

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

`normal` 一条都不命中 → 不派，走与 `trivial` 相同的自检路径（逐行复核 + 全量校验 + 结论进 journal）。

若实际改动达到 `large` 判据（跨含 `extensions/` 的可执行层、碰不变量、新增接口或 diff > 300 行），主会话先用 `nonllis_task start tier=large` 升档，按每片 ≤45 分钟且自带验证命令的要求执行。纯文档跨层和无新增测试覆盖单独触发评审时不必升档。若实际范围超出 `trivial`，先升到对应档位再判断。

> 阈值（300 行）是**初值**，靠 journal 的 `dispatch:` 记录校准；没有数据之前不要反复调（45 分钟是 `large` 的切片预算，不是派发门槛）。`12-14-decision-model-advice` 若将来用 classifier 替这套规则，是替换而不是并存。

## 主会话派发独立评审（仅开启且命中时）

- 用 `acp_delegate` 的 `reviewer`，独立上下文、只读，不复用实现线程。首行复制本轮 `Active task:` 实际路径，线任务保留 `lines/<line>/`。
- 附 `prd.md`、`design.md`（若有）、`.nonllis/spec/index.md` 和实际代码根的绝对路径、客户线、目标、验收标准、原可写范围和变更边界。评审期间无可写文件。
- 附改动文件清单（含未跟踪文件）、已跑过的校验命令与结果、失败或未验证项。先核验证据，再按清单找问题。
- `reviewer` 按严重性返回 file:line、影响和复现依据，明确未验证项。主会话核实后交实现者修复并复验，将新 diff 与证据交回独立评审，直到通过。
- 缺少独立上下文、失败、取消或未返回分别记录，保持「待独立评审」，不可用自检替代，不得提交或收尾。

## Step 1：确定改了什么

```bash
git status --porcelain
git diff --name-only HEAD
```

## Step 2：读任务产物与规范

按序读 `prd.md` → `design.md`（若有）→ `.nonllis/spec/index.md` 的 **Quality Check** 段及其指向的规范文件。index 是指针不是目标，要读到具体文件。注入有 `Code root:` 行时：单仓从 `<Code root>/.nonllis/tasks/<name>/` 读任务产物、从 `<Code root>/.nonllis/spec/...` 读 spec；polyrepo 任务产物与 spec 恒在纪律根。

## Step 3：跑项目自身的校验

实现者运行项目自己的 lint / typecheck / test 命令（从 package.json scripts、Makefile、CI 配置里找）。有失败先修到过；项目没有某类命令就跳过并在报告里注明。评审只读核验命令与输出，需写盘的补验交实现者。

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
- [ ] 这次学到的非显而易见的东西，值得让未来的会话不再踩一遍吗？（值得 → 记下来，工作提交之前跑 nonllis-update-spec，让它随工作提交）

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

## Step 5：实现者修复与上报

需要独立评审时，`reviewer` 在此之前返回报告。以下操作仅由实现者执行。

- 机械、局部的问题（lint 提示、缺失类型、错误 import、死分支、失败断言）→ **修复并复跑 Step 3**，直到全绿。需独立评审时重新提交证据复审。
- 设计或判断类问题（命名共享概念、移动模块边界、改公共接口）→ 记录证据与建议，停下来交给用户，不要悄悄重写。
- 修复会碰到任务范围外的文件 → 说明原因并停下，不要自行扩大改动。
