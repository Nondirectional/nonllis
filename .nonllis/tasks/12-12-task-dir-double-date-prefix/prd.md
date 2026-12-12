# 修复任务目录名双前缀

## Goal

`nonllis_task create` 收到已含 `MM-DD-` 前缀的 `slug`（如 `12-12-yt-premade-form-freeze-on-apply`）时，不再拼出
`12-12-12-12-yt-premade-form-freeze-on-apply` 这样的双前缀目录名；同时在工具契约上写明「前缀由工具加」，
让模型第一次就传对，而不是事后靠剥前缀兜底。

## Requirements

- R1 `buildDirName` 对显式 slug 剥掉开头的 `MM-DD` 前缀再拼当日前缀（`tasks.ts` `stripDatePrefix` + `buildDirName`）。
  - 剥掉**所有**连续前缀：事故产物 `12-12-12-12-foo` 原样传入也要落回 `12-12-foo`。
  - 前缀组以 `-` 或结尾收口（`^(?:\d{2}-\d{2}(?:-|$))+`）：`12-12`、`12-12-` 算前缀；`12-12foo` / `12-123-foo` 不是 `MM-DD` 形态，整体保留不咬半截。
  - slug 未传 / 空白 / 剥完为空 → 视为未传，走 title 派生路径（不生成 `<today>-task`）；显式撞名报错 / 派生撞名 `-2` 的判定统一用同一个 `explicit` 变量。
  - 正则**不**与 `worktree-config.ts` 的 `DATE_PREFIX_RE` 共用：那边是单层 `^\d{2}-\d{2}-`，语义不同（任务名恒只有一个前缀），强行共享会把两种需求耦在一个常量上。
- R2 `nonllis_task` 的 `slug` 参数描述（`extensions/nonllis/index.ts:124`）写明「不含日期，`MM-DD-` 前缀由工具自动加」。
- R3 单测覆盖（`test/unit/tasks.test.ts` "nonllis_task create specifics"）：
  - 传 `slug: "12-12-foo"` → 目录名为当日 `MM-DD-foo`，不是双前缀。
  - 传 `slug: "foo"` 与 `slug: "<今天>-foo"` 等价（同一目录名、查重行为一致：第二次 create 报 already exists）。
  - 多重前缀 `"<今天>-<今天>-foo"` → `<今天>-foo`。
  - 剥完为空 `"<今天>"` / `"<今天>-"` → 回退 title 派生，撞名走 `-2`。
  - 空白、`2026-12-12-foo`、`12-12foo`、`12-123-foo`、`12-1-foo` 等边界不被误剥。
  - title 派生路径不受影响（既有用例全绿即证）。
- R4 不改变 title 派生 slug 的行为：title 里本身带日期（如 title=`12-12 修一下`）时，仍按原逻辑 slugify 成 `12-12-…`，
  不剥——只有显式 slug 才剥（显式 slug 是"目录名"语义，title 是"标题"语义）。

- R5 文档同步：`docs/design.md` 的目录名规则（§2）与 `nonllis_task` 参数 schema 镜像同步到新行为。

## Acceptance Criteria

- [x] `nonllis_task create { title: "x", slug: "12-12-yt-premade-form-freeze-on-apply" }` 得到目录 `12-12-yt-premade-form-freeze-on-apply`
- [x] `nonllis_task create { title: "x", slug: "yt-premade-form-freeze-on-apply" }` 与上一条结果完全一致
- [x] `index.ts` 中 `slug` 参数描述含「前缀由工具自动加」语义
- [x] `npm test`：本次相关 `tasks.test.ts` 126 条 + `worktree*.test.ts` 全绿；全量 303 passed / 3 failed，3 条失败为 `nonllis_init` polyrepo 的既有缺陷（stash 基线验证，见 task.json notes），与本次无关
- [x] `npx tsc --noEmit` 通过
- [x] reviewer 评审通过（必修项已处理：空串回退、查重条件统一、design.md 镜像同步）

## Plan

1. `tasks.ts`：新增 `stripDatePrefix`，`buildDirName` 用它算 `explicit`，查重分支同用 `explicit`。
2. `index.ts:124`：更新参数描述。
3. `docs/design.md`：目录名规则 + 参数 schema 镜像。
4. `tasks.test.ts`：在 "nonllis_task create specifics" 下新增 6 条用例。
5. 全量测试 + tsc；reviewer 过一遍，处理必修项。

## Decisions

- **剥前缀而非报错**：报错会让"模型按惯例传目录名"这条路径彻底断掉，且修复成本为零（前缀信息无损——日期本就取当天）。
  但若 slug 带的是**非当天**日期（如 12-13 时传 `12-12-foo`），剥掉后会落到 `12-13-foo`；这是可接受的——目录名日期语义是"创建日"，
  与 `created_at` 一致，而不是模型传什么就是什么。
- **循环剥而非单层剥**（评审后调整）：事故产物就是 `12-12-12-12-foo` 形状，模型很可能把旧目录名原样复制进 slug；只剥一层等于没修这种输入。
- **剥完为空 → 回退 title 派生**（评审后调整）：`"12-12"` 旧实现会产出 `12-12-12-12`，第一版新实现会产出 `12-12-task`，两者都不对；「剥完什么都不剩」在语义上就是「没给 slug」。
- **不共用 `DATE_PREFIX_RE`**（评审后调整）：PRD 初版写复用，但实现需要多层剥 + 收口断言，与 `slugForTask` 的单层语义不同，各留各的。
- **只在显式 slug 上剥，不在 title 上剥**：title 是自然语言，`12-12 修一下` 剥掉日期会丢失信息；显式 slug 是机器语义的目录名，
  带前缀就是误传。两条路径语义不同，不合并。
- **不新建 worktree**：改动只涉及 3 个代码文件 + 1 个文档，直接在主 checkout 上做，与 `12-12-simplify-finish-commits`（planning，未动代码）互不冲突。
