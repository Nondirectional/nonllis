---
applies-to:
  - extensions/nonllis/task-name.ts
  - test/unit/tasks.test.ts
  - extensions/nonllis/tasks.ts
  - extensions/nonllis/tools.ts
read-when: 改动 buildDirName / slugify / stripDatePrefix，或 nonllis_task 的 slug 参数 schema
max-lines: 120
---
# 任务目录名契约（`MM-DD-slug`）

> 来源：任务 `12-12-task-dir-double-date-prefix`。现场：`nonllis_task create` 反复产出 `12-12-12-12-yt-premade-form-freeze-on-apply` 这种双前缀目录。

## What

目录名 = `MM-DD-` + slug，三段各有归属，不能混：

| 段 | 归属 | 来源 |
|---|---|---|
| `MM-DD-` | **工具** | `localDate().slice(5)`，取**创建日**；模型不传、传了也被剥 |
| slug | 调用方 | 显式 `slug` 参数，否则由 `title` 派生 |
| `-2` / `-3` 后缀 | 工具 | 仅 title 派生路径撞名时自动追加；显式 slug 撞名报 conflict |

`create` 的目录名生成（`tasks.ts` `stripDatePrefix` + `buildDirName`）对显式 slug 的处理矩阵：

| 显式 slug 输入 | 剥完 | 最终目录名 | 说明 |
|---|---|---|---|
| `undefined` / `""` / `"   "` | — | `<today>-<title 派生>` | 未传 → title 派生 |
| `foo` | `foo` | `<today>-foo` | 正常 |
| `<today>-foo` | `foo` | `<today>-foo` | **与 `foo` 等价**（同一目录、同一查重结果） |
| `12-13-foo`（非当天） | `foo` | `<today>-foo` | 日期语义是创建日，不采信传入值 |
| `<today>-<today>-foo` | `foo` | `<today>-foo` | 事故产物形状，所有连续前缀全剥 |
| `<today>-` / `<today>` | 空 | `<today>-<title 派生>` | 剥完什么都不剩 = 没给 slug，**不**生成 `<today>-task` |
| `12-12foo` / `12-123-foo` / `12-1-foo` / `2026-12-12-foo` | 原样 | `<today>-<原样>` | 不是 `MM-DD[-…]` 形态，整体当 slug，不咬半截 |
| `12-12-12` | `12` | `<today>-12` | 多层剥到最后一段；可接受 |

剥前缀正则：`^(?:\d{2}-\d{2}(?:-|$))+`。两个要点，缺一个就出错：

- `(?:…)+` 循环——只剥一层时 `12-12-12-12-foo` 仍会产出双前缀（模型常把旧目录名原样复制进 slug）。
- `(?:-|$)` 收口——没有它，`12-12`（无尾 `-`）不匹配，产出 `12-12-12-12`；换成无收口的 `-?` 又会把 `12-123-foo` 咬成 `3-foo`。

**title 路径不剥**：`title: "12-12 fix prefix"` → 目录 `<today>-12-12-fix-prefix`。title 是自然语言，其中的日期是信息；显式 slug 是机器语义的目录名，带前缀就是误传。两条路径语义不同，不合并。

## Why

模型不会读实现，只读工具 schema 与环境惯例。本仓库的测试夹具、文档、历史目录里到处是 `12-10-demo`，而 `slug` 参数旧描述只有「目录名 slug，默认由 title 生成」——没说前缀归谁。模型按最显著的样例（完整目录名）传，代码再无条件拼一层，于是双前缀。

两层防线缺一不可：

1. **契约层**：`tools.ts` 的 `slug` 参数描述写明「不含日期，`MM-DD-` 前缀由工具自动加」。让模型第一次就传对。
2. **代码层**：`stripDatePrefix` 对显式 slug 剥前缀。模型传错也不产出畸形目录。

只做 1 = 换个模型/换个措辞就可能复发；只做 2 = 模型每次都在传「错」的值，靠兜底掩盖。

## Wrong vs Correct

```ts
// Wrong：前缀无条件拼，slug 当成「绝不含日期」的值
const base = slug?.trim() ? slugify(slug) : slugify(title);
return `${localDate().slice(5)}-${base}`;          // slug="12-12-foo" → "12-12-12-12-foo"

// Wrong：剥一层、且不收口
const base = slugify(slug.replace(/^\d{2}-\d{2}-/, ""));   // "12-12-12-12-foo" → 仍双前缀；"12-12" → "12-12-12-12"

// Correct：显式 slug 循环剥 + 收口；剥完为空回退 title；查重判定与 base 用同一个变量
const explicit = stripDatePrefix(slug);             // string | null
const base = explicit !== null ? slugify(explicit) : slugify(title);
if (explicit !== null && exists(`${prefix}-${base}`)) return { conflict: `${prefix}-${base}` };
```

```ts
// Wrong：查重分支按原始 slug 判定、base 按剥完的值算——两个判定分叉
if (slug !== undefined && slug.trim() !== "" && exists(`${prefix}-${base}`)) { /* conflict */ }
//   slug="<today>-" 时：base 走了 title 派生，撞名却报 conflict 而不是 -2，违反「派生撞名自动 -2」
```

## 面向模型的工具参数：通用教训

nonllis 的工具是给模型调用的，**凡是代码会自动补全/包装的参数，都要在 schema description 里写明「这部分不用你给」**。否则模型会按它在仓库里看到的最完整形态去传。

同类参数（已排查）：

- `nonllis_worktree` 的 `slug`（`up`）：`slugForTask` 对显式值**不剥**前缀，会原样渲染进 `../x-wt/12-12-foo` 与 `feat/12-12-foo`。它与 `create` 不对称是 worktree 契约（`worktree.md`「显式参数 → 否则任务名去前缀」）的既定行为；但 create 修好后模型更可能把 `12-12-foo` 传给它。改它之前先确认是否要保留「显式即字面量」。

## 既有任务的接续

`start` 的 `name` 引用已核实的完整目录名。已有 `12-12-foo-2` 时，照录前缀和后缀。把创建时的 `slug` 规则用于接续，可能指向另一任务。先核实客户线、检出、原 PRD 和授权，遇歧义停止，禁止用 `foo`、标题或路径试启动。用 `codex-skills.test.ts` 和 `context.test.ts` 同时检查接续入口和无任务指引。

## 相关文件

- 实现：`extensions/nonllis/tasks.ts`（`slugify` / `stripDatePrefix` / `buildDirName`）、`extensions/nonllis/tools.ts`（`nonllis_task` 参数 schema）
- 反推 slug（worktree 用，单层、不循环）：`extensions/nonllis/worktree-config.ts` `DATE_PREFIX_RE` / `slugForTask`——语义是「任务名恒只有一个前缀」，**不要**与 `stripDatePrefix` 合并成一个正则
- 测试：`test/unit/tasks.test.ts` "nonllis_task create specifics"
- 设计：`docs/design.md` §2 目录名规则、§3.5 action 表
