# Spec Index

> 指针，不是目标：这里只登记"写代码前该读什么、提交前该查什么"，规范正文在各文件里。
> 项目规范随任务进行用 nonllis-update-spec 逐次沉淀到本目录。

---

## Pre-Development Checklist

写代码前按需阅读：

- [`worktree.md`](./worktree.md) — git worktree 下的作用域契约：checkout 根 vs 仓库主工作树、会话指针格式、`start` 收养、`archive`/`journal` 收口守卫。**改动 `extensions/nonllis/` 的路径解析 / 指针 / 注入 / 任务 action 前必读。**

---

## Quality Check

提交前检查：

- worktree 相关的改动：`npm test` 里的 `test/unit/workspace.test.ts`（含真 `git worktree` 端到端）+ `tasks.test.ts` 的「worktree：…」用例是否跟着改（拒写守卫要断言零写盘）。
- 改指针 / 注入时：注入稳定性（同一状态重复注入字节一致）与 `status` doctor 的 anomalies 矩阵不能退化。
