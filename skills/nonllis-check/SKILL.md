---
name: nonllis-check
description: "Only in projects with a .nonllis/ directory. Runs a five-category quality check (correctness, tests, spec sync, scope discipline, cross-layer impact) over the task's changes, executes the project's lint/typecheck/test commands, and fixes problems directly before re-running. Use after implementation, before the commit plan; default executor is the reviewer sub-agent via acp_delegate."
---

# nonllis-check：写完之后的质量检查

对当前任务的改动做五类检查 + 跑项目自身校验 + 直接修复。默认由 `acp_delegate` 的 `reviewer` 子代理执行（主模型负责派发）；主模型自己执行时按同一清单走。

## 派发 reviewer（主模型侧）

**先看档位**（注入的 `Tier:` 行，缺失即 `normal`）：`trivial` **不派** `reviewer`——由主模型逐行复核 diff + 跑全量校验，并把复核结论（改了什么、风险点、验证结果）写进 journal。`normal` / `large` 按下方契约派发。

- `task` 首行：`Active task: .nonllis/tasks/<name>`
- 附绝对路径：任务目录的 `prd.md`、`design.md`（若有）、`.nonllis/spec/index.md`，以及改动文件清单
- 要求 reviewer：检查并**直接修复**，修完复跑校验命令；报告改了什么、验证结果
- 拿到结果后主模型复核 diff，再进入 commit 门禁

## Step 1：确定改了什么

```bash
git status
git diff --name-only HEAD
```

## Step 2：读任务产物与规范

按序读 `prd.md` → `design.md`（若有）→ `.nonllis/spec/index.md` 的 **Quality Check** 段及其指向的规范文件。index 是指针不是目标，要读到具体文件。

## Step 3：跑项目自身的校验

运行项目自己的 lint / typecheck / test 命令（从 package.json scripts、Makefile、CI 配置里找）。有失败先修到过；项目没有某类命令就跳过并在报告里注明。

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
- [ ] 这次学到的非显而易见的东西，值得让未来的会话不再踩一遍吗？（值得 → 记下来，commit 门禁之前跑 nonllis-update-spec，让它随工作提交）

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
