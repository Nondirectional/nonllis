---
name: nonllis-update-spec
description: "Only in projects with a .nonllis/ directory. Before the work commit, capture lessons, contracts and conventions into .nonllis/spec/ and register new files in spec/index.md; run the five-dimension analysis when a bug recurs. Use after fixing a bug or learning something non-obvious; the judgement is required even when no update is needed."
---

# nonllis-update-spec：把学到的东西沉淀进 spec

实现完成、校验通过且（`Delegation: off` 时逐行自检完成全量验证，`Delegation: review` 与 on 模式下 `large` 和命中阈值的 `normal` 已通过独立只读评审）之后、**工作提交之前**执行。主会话只写文件、不 commit。此时写的沉淀随工作提交，只有提交后保底补写的才随收尾提交（见 `.nonllis/spec/commit-workflow.md` 与 `/nonllis-finish`）。用户暂缓收尾时，做完规范判断即交付，不提交、归档或写日志。

无活动任务的小改免任务时也先读 `.nonllis/spec/index.md` 命中规范并做规范判断；无需更新则不写 spec，也不归档或记日志。正式任务完成工作提交与合并后，主会话用 `nonllis_task` 的 `action: "close"` 一次收尾；分步 `archive` / `nonllis_journal` 仅用于异常手动恢复。

## 触发与判断（任一命中即走一遍，结论「无需更新」也要走）

- 触发项包括新模式/约定/惯例、修了本可由规范预防的 bug、**同一 bug 反复修**（做五维分析）、技术决策、代码契约变化（接口签名、数据格式、错误行为）。
- 判断时先明确学到了什么、防止什么问题，再判断未来会话是否需要（理解代码、维护扩展、避免重蹈覆辙，纯一次性细节不写），然后读 `.nonllis/spec/index.md` 找主题文件（没有合适文件就新建并登记），最后写入。
- 单仓遵循本项目索引。仅 polyrepo 的分层落点判据是**这段描述的内容是否依赖某条线的分支**。依赖（类/方法/表/端点等业务契约）写 `.nonllis/spec/lines/<line>/`，不依赖（编码规范、思维 guide、平台脚本手册）写 `.nonllis/spec/shared/`。线 spec 只写本线为真的东西，同一契约多条线各写一份、不跨线引用，平铺的 `spec/*.md` 是 legacy，新内容不再往那里放。客户线按本轮 `Customer line:` 核实。
- **单仓（无成员仓配置）且注入有 `Code root:` 行时**，spec 是分支作用域、权威副本在任务根 checkout，读 index 与写入都用 `<Code root>/.nonllis/spec/...` 绝对路径，不要写到相对 cwd 的副本。polyrepo 的 spec 恒在纪律根，不受 `Code root:` 影响。

## 写什么

可执行契约优先：具体签名、字段、配置键、边界行为，校验/错误矩阵（条件 → 结果），至少一对 Wrong vs Correct 代码，写清**为什么**。动笔前先读目标 spec，避免重复、找对章节。一个概念一节，保持简短，写完自查是否具体可执行、位置对、无重复。

写法按类型选：设计决策（Context / 备选方案 / 决策与理由 / 示例代码）、项目约定（What / Why / 示例 / 相关链接）、新模式（问题 / 做法 / Good vs Bad）、禁忌模式（反例 / 为什么坏 / 正确写法）、常见错误（症状 / 原因 / 修法 / 预防）。

同一 bug 修了两次以上，或判断还会再犯时做五维分析并**落盘**：根因类别（A 缺规范 / B 跨层契约不清 / C 变更传播失败 / D 测试缺口 / E 隐式假设）、上次为何没修好、最轻的结构性预防机制（spec / 类型 / 测试 / check 清单）、是否系统性扩展、落盘到哪份 spec 哪一节。分析留在聊天里等于没做。展开示例见 [references/write-guide.md](references/write-guide.md)。
