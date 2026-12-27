---
applies-to:
  - extensions/nonllis/tier.ts
  - test/unit/tier.test.ts
  - extensions/nonllis/tasks.ts
  - extensions/nonllis/context.ts
  - workflow.md
  - workflow-solo.md
  - templates/prd.md
  - prompts/nonllis-start.md
  - skills/nonllis-check/SKILL.md
read-when: 改动档位推断、start 的 tier 写入、archive 的降级校验、注入的 Tier 行，或 workflow.md 的 Task tiers 段
max-lines: 140
---
# 任务档位契约（`tier` / `tier_base`）

> 来源：任务 `12-14-tier-task-flow`（父任务 `12-14-workflow-cycle-time`）。起因：本仓库实测 7 个任务，`12-11-fix-exec-cwd-override` 只改了 **27 行源码**（`git.ts` 8 + `index.ts` 19）却耗 **3h36m**——固定仪式成本与改动规模完全脱钩。

## What

无活动任务时，先判断是否为明确的小改。范围限一个仓库的单层、最多两个文件，不改变契约、不碰核心不变量、不触发大改。用户和项目规则优先。免任务依靠宿主指引，不拦截任意文件写入。

- 修改前读相关规范，交付前核对实际范围、逐行自检并完整验证。无需任务目录、PRD、归档或日志，只有用户另行授权才能提交。
- 范围不确定或超界时先停下，保留并说明已有改动，建正式任务经批准再继续。禁止拆分规避评审。
- 已有任务包括显式 `trivial` 继续按下表执行。免任务不会新增档位、修改已有指针或拿走正式任务的审批和复核要求。

`task.json` 的两个可选字段，决定一个任务走多重的仪式：

| 字段 | 值 | 写入时机 |
|---|---|---|
| `tier` | `trivial` \| `normal` \| `large` | `create`（显式参数）/ `start`（推断或显式） |
| `tier_base` | 同上 | `start`（基线，此后不变） |

写盘顺序：紧跟 `line` 之后（`...notes, line?, tier?, tier_base?`）。旧 `task.json` 两个键都不存在 → 读取方一律等价 `normal`，**不迁移**（`start` 的收养路径不给旧任务追加字段）。

## PRD 与批准

默认模板仅预填 Goal、Requirements、Acceptance Criteria。范围清楚就展示，按实际需要补决策和设计，large 仍须有分片计划。行数只约束固定测试样例。工具核对后两节非占位列表项，主会话单独核对用户批准。不能把 `validatePrd(prd).ok` 当成用户同意启动的信号。保留旧版含可选节的 PRD。

## 判据（确定性，不靠"感觉小"）

| tier | 判据 |
|---|---|
| `trivial` | 单层、≤2 文件、无契约变更、无注入/指针改动 |
| `normal` | 默认；**推断不确定也落这里** |
| `large` | 跨**可执行**层（≥2 个顶层目录且含 `extensions/`）/ 碰不变量 / 新增对外接口 / 预估 diff > 300 行 |

「碰不变量」白名单（硬编码在 `tier.ts` 的用途说明里，不放 spec 路由表——避免注入依赖 spec 文本）：

- `pointers.ts` 指针读写
- `context.ts` 注入段构造
- `git.ts` 的 `makeExecFn` 适配器
- `worktree.ts` 路径解析

## 各档差异

下表的独立评审规则适用于 `on` 和 `review`。`review` 仅派必需评审，主会话负责调研、规划、实现和验证。明确切换到 `off` 后所有档位由主模型逐行自检并运行全量校验，结论记入 journal。设计、切片、审批和升档要求保持不变。

| 步骤 | `trivial` | `normal` | `large` |
|---|---|---|---|
| `design.md` | 不写 | 按既有触发条件 | 按既有触发条件 |
| 独立 `reviewer` 派发 | **不派**：主模型逐行复核 diff + 跑全量校验，结论进 journal | **命中阈值才派**（阈值表在 `skills/nonllis-check/SKILL.md`，含跨层 / 碰不变量 / 新增接口 / diff > 300 行 / 无测试覆盖） | 始终派独立只读评审。实现者修复、复测并交回复核 |
| 切片 | — | 建议 | **强制**，每片 ≤45 分钟且自带验证命令 |

所有档位都按 `workflow.md` 的 `### Gates` 执行。档位只影响 design、reviewer 和切片。工作提交按逻辑拆合，收尾单独提交以便 journal 引用实际工作提交 OID。

**阈值是初值**（diff > 300 行）：靠 journal 里的 `dispatch: worker=N(~Xm) reviewer=N(~Ym)` 记录校准，没有数据前不要反复调。

## 推断（`start`）

优先级严格为：**prd 的 `Tier:` 声明 > `design.md` 存在（→ `large`）> `normal`**。

- `Tier:` 声明行形态：`Tier: trivial` / `> Tier: large` / `- Tier: normal`，大小写不敏感；只认三个合法档位名，`Tier: 见上` 视为无声明。
- **永不自动推断 `trivial`**：`start` 时刻盘上没有任何信号能证明"这次改动不会跨层"，而"没写 design.md"是**缺少证据**，不是**证据表明简单**。要 `trivial` 就显式声明（参数或 prd 行）。
- 判不出来 → `normal`：宁可多点仪式，不可少一次该有的检查。
- **纯文档改动按意图落档**：只碰 `skills/` / `prompts/` / `docs/` / `.nonllis/spec/` 的改动没有可执行面、没有注入风险，按字面的「≥2 个顶层目录」会被过度判成 `large`。按判据的**意图**落 `normal`——但跨层文档改动**仍然命中 reviewer 阈值**（T1 就漏过 `design.md` §6，文档的接缝是真会漏的）。文档改动豁免的是切片与 design.md，不是 reviewer。

## 只能升不能降

降档的参照系是**历史最高档**（`tier_base` 与 `tier` 的高者），不是单看某一个：

| 路径 | 结果 |
|---|---|
| `normal` → `large` | 放行，`tier_base` 不变，返回文本标注 `Tier: large (updated)` |
| `large` → `trivial` | 拒绝（`Cannot lower the tier`），task.json 零写盘 |
| 先升到 `large`、再想降回 `normal` | 拒绝（只看 `tier_base` 会漏掉这条） |
| 手改 `task.json` 把 `tier` 改低 | `archive` 拒绝（`tier was lowered (large -> trivial)`），零写盘 |
| 首次 start 显式请求任意档位 | 放行——没有已承诺的档位，就不存在"降" |

## 注入

state 段的 `Tier: <tier>` 行紧跟 `Task:` 行，**只在 `task.json` 带 `tier` 时出现**。旧任务不迁移，缺档位时不补写 Tier 行（回归锚点：`test/unit/context.test.ts`「旧 task.json 无 tier → 注入不出现 Tier 行」）。

仅对内置 `in_progress` 块按当前档位保留匹配分支与公共规则。缺档位按 normal。内置块的首行只显示在 Next。项目覆盖和 local 追加保留原文。恢复、压缩、升档和切线后重新解析。

档位首行写完整门槛，连续以两个空格开头的补充行随首行一起筛选。`start` 回执仅取门槛行，另给本轮检查说明。例如 normal 的条件自检必须缩进，不能作为公共规则留给 large。`workflow-solo.md` 的切片提醒也只给 large。用 `context.test.ts` 和 `workflow.test.ts` 对照缺档、升档与项目覆盖。

每轮保留审批与小改边界、当前阶段禁令、适用评审门槛和暂缓收尾要求。规划、实施、检查、规范和收尾步骤由已有技能提供。无任务时仍显示规范入口。缺块或空块提示先恢复，不能用旧状态补齐。

内置启动回执指向 `nonllis-check prepare`，按需加载反例，不逐轮复制清单。修复用相同输入和断言对比旧错及正常样例，未运行、未复现和环境错误须区分，不能充当旧版失败。用 `tasks.test.ts` 和 `cli-context.test.mjs` 核对回执与实际加载的章节。

首次启动、收养与重复启动可能发生在新状态注入之前。按当前检出和宿主派发配置解析工作流，返回 PRD 绝对路径。项目覆盖或 local 追加要指向适用文件，缺块、空块或不可读须警告。宿主用 `StartView` 传技能前缀与派发模式，工具参数和任务文件均不增加字段。用 `tasks.test.ts`、`context.test.ts` 和 `codex-mcp.test.ts` 核对。

## Wrong vs Correct

```ts
// Wrong：从"没写 design.md"推断 trivial —— 缺少证据当成简单证据
const tier = !existsSync(design) && requirements.length <= 3 ? "trivial" : "normal";
//   → 跨层的 27 行改动被判 trivial，独立 reviewer 被静默跳过

// Wrong：降档参照系只取 tier_base
const floor = base;                       // base=normal, current=large
if (rank(requested) < rank(floor)) reject(); //  requested=normal → 放行，绕过已升的档
// Correct：参照系取历史最高档
const floor = rank(base) >= rank(current) ? base : current;
```

```ts
// Wrong：把档位推断写进注入构造 —— 违反 docs/design.md:274 的字节稳定不变量
lines.push(`Tier: ${inferTierFromDiff(...)}`);   // diff 每轮都在变 → 注入不稳定
// Correct：档位只来自盘上 task.json；推断只发生在 start 这一次写盘
const task = readTaskJson(...); if (task.tier) lines.push(`Tier: ${task.tier}`);
```

## 错误矩阵

| 场景 | 结果 |
|---|---|
| `create` / `start` 传非法档位名 | `Unknown tier "<x>". Valid tiers: trivial, normal, large.`，零写盘 |
| `start` 降档 | `Cannot lower the tier of this task: <from> -> <to>.`，零写盘 |
| `archive` 时 `tier` < `tier_base` | `tier was lowered (<base> -> <tier>)`，零写盘（在 rename 之前） |
| `task.json` 的 `tier` 是非法值（手改错字） | 视为缺失 → 等价 `normal`，不报错 |
| 旧 `task.json` 无 `tier` | 等价 `normal`；收养不迁移、不追加字段 |

## 相关文件

- 实现：`extensions/nonllis/tier.ts`（纯函数：`isTier` / `tierRank` / `inferTier` / `parseTierDeclaration` / `resolveTier`）、`tasks.ts`（`requestedTier` / create / start / archive）、`context.ts`（`Tier:` 行）、`index.ts`（`nonllis_task` 的 `tier` 参数 schema）
- 测试：`test/unit/tier.test.ts`（纯函数矩阵）、`test/unit/tasks.test.ts`「任务档位（tier）」、`test/unit/context.test.ts`「任务档位注入」
- 流程文本：`workflow.md` 的 `### Task tiers` 与两个状态块、`prompts/nonllis-start.md`、`skills/nonllis-check`
- 设计：`docs/design.md` §2（task.json 字段）、§3.3（state 段 Tier 行）、§3.5（action 表）
