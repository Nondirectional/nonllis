---
name: nonllis-update-spec
description: "Only in projects with a .nonllis/ directory. Captures lessons, contracts and conventions into .nonllis/spec/ files and registers them in spec/index.md, including a five-dimension analysis when the same bug keeps coming back. Use before the work commit (before the commit gate), after fixing a bug, or whenever something non-obvious was learned; walking through the judgement is required even when the conclusion is 'no update needed'. ($nonllis:nonllis-update-spec)"
---

# $nonllis:nonllis-update-spec：把学到的东西沉淀进 spec

任务收尾前（实现完成、校验通过之后——命中 reviewer 阈值的任务含 `reviewer` 干净，未命中的为自检结论已进 journal；**工作提交之前**）执行。目的：让未来会话不必重新踩坑——会话会被压缩，spec 文件不会。这次学到的，未来每个会话都受益。本 skill 只写文件、不 commit：工作提交之前写的沉淀随工作提交；只有提交后才保底补写的才随收尾提交（见 `workflow.md` 的提交门禁 与 `$nonllis:nonllis-finish`）。

## 触发时机（任一命中就进入判断流程）

- 发现了新的模式 / 约定 / 惯例
- 修了一个**本可由规范预防**的 bug（规范里写了就不会犯）
- **同一个 bug 反复修**（触发五维分析，见下）
- 做了技术决策（为什么选 X 不选 Y）
- 代码契约变了：接口签名、数据格式、错误行为

## 判断流程

1. **学到了什么**：具体说，它防止什么问题发生？
2. **未来会话需要吗**：理解代码行为 / 维护扩展 / 避免重蹈覆辙 → 要写；纯一次性的实现细节 → 不写。
3. **写到哪个文件**：读 `.nonllis/spec/index.md` 找对应主题文件；没有合适文件就新建一个，并在 index.md 登记（放进 Pre-Development Checklist 或 Quality Check 中对应的一段）。
   - polyrepo 项目（注入有 `Line:` 行）：判据是**这段描述的内容是否依赖某条线的分支**——依赖（类 / 方法 / 表 / 端点等业务契约）写 `.nonllis/spec/lines/<line>/`；不依赖（编码规范、思维 guide、平台脚本手册）写 `.nonllis/spec/shared/`。线 spec 只写本线为真的东西，其他线的落地状态不是 spec 内容；同一契约多条线都有就各线各写一份，不跨线引用。平铺的 `spec/*.md` 是 legacy，新内容不要再往那里放。
   - **单仓（无 `Line:` 行）且注入有 `Code root:` 行时**：spec 是分支作用域、权威副本在任务根 checkout——读 index 与写入都用 `<Code root>/.nonllis/spec/...` 绝对路径，不要写到相对 cwd 的 `.nonllis/spec/...`（那会落到主 checkout 的 main 分支）；polyrepo 的 spec 恒在纪律根，不受 `Code root:` 影响。
4. **写入并登记**。即使最终结论是"无需更新"，也要走完这一遍判断——这是流程的一部分，不是可选项。

## 写什么：可执行契约优先

spec 不是感想文，写"未来会话能直接执行"的内容：

- 具体签名、字段、配置键、边界行为，而不是抽象原则
- 校验 / 错误矩阵：什么条件 → 什么结果
- Wrong vs Correct 代码对比（至少一对）
- 写清**为什么**，不只是**是什么**

按学到的内容选写法：

| 类型 | 写成什么 |
|---|---|
| 设计决策 | Context / 备选方案 / 决策与理由 / 示例代码 |
| 项目约定 | What / Why / 示例代码 / 相关规范链接 |
| 新模式 | 问题 / 做法 / Good vs Bad 代码对比 |
| 禁忌模式 | 反例代码 / 为什么坏 / 正确写法 |
| 常见错误 | 症状 / 原因 / 修法 / 预防 |

## 同一 bug 反复修：五维分析

一个 bug 修了两次以上，或修完后判断还会再犯时，做这五维分析，结论落盘进 spec：

1. **根因类别**：
   - A 缺规范——不知道该怎么做，没有文档
   - B 跨层契约不清——层间接缝双方理解不一致
   - C 变更传播失败——改了一处，漏了别处
   - D 测试缺口——单测过、集成炸
   - E 隐式假设——代码依赖了没写下来的前提
2. **上次为何没修好**：只修了症状？找到根因但没覆盖全部场景？工具没查到？一直在同一层找、没想到跨层？
3. **预防机制**：写进 spec（文档）、类型收紧（编译期）、测试覆盖（运行期）、check 清单加一项（评审期）——选能让这类错误在结构上不可能再发生的最轻手段。
4. **是否系统性扩展**：别处还有同类问题吗？是设计缺陷还是流程缺陷？
5. **落盘到哪**：写进哪个 spec 文件的哪一节。**分析留在聊天里等于没做**——落盘才是产出。

## 写入原则

- 动笔前先读目标 spec 文件：避免重复，找对章节。
- 具体示例 > 抽象规则；一个概念一节，保持简短。
- 新建文件时在 `.nonllis/spec/index.md` 登记，路径写明。
- 写完自查：内容具体可执行吗？有代码示例吗？解释了为什么吗？位置对吗？和已有内容重复吗？

## Codex 宿主约束

- 使用 MCP 工具 `nonllis_init`、`nonllis_task`、`nonllis_journal` 和 `nonllis_worktree`。仅根线程执行任务操作，子代理不得代行生命周期写入。
- 使用 Codex 可用的子代理。无法委派时可在主线程调研和实现。若项目要求独立评审却没有可用的独立上下文，标记为「待独立评审」，说明原因，保持评审门禁，不得伪称通过。
- 新线程先检查当前任务。用户指定已有任务时先读原 PRD，规划获批后或接管进行中任务时使用 `nonllis_task` 的 `start` 和明确的 `name`。避免同时在两个窗口编辑。
