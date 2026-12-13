# 任务三级分流：trivial / normal / large

## Goal

引入确定性的任务分级，让流程成本与改动规模匹配：trivial 走轻通道（跳 design、跳独立 reviewer 派发、单次提交），large 强制切片，normal 维持现状。

## Requirements

- R1 **分级判据必须确定性可观测**，不能靠"感觉小"。候选信号：改动文件数、是否跨层（`extensions/` / `skills/` / `prompts/` / `docs/` / `.nonllis/spec/` 中的 ≥2）、是否碰不变量（指针 / 注入 / `ExecFn` 适配器 / worktree 路径解析）、是否新增对外接口、是否新增测试文件。
- R2 **三档定义**：
  - `trivial`：单层、≤2 个文件、无契约变更、无新增接口、无注入/指针改动
  - `normal`：默认档；不满足 trivial 也不满足 large
  - `large`：跨层 或 碰不变量 或 新增接口 或 预估 diff > 300 行
- R3 **各档差异**（只列差异，未列的一律同 normal）：

  | 步骤 | trivial | normal | large |
  |---|---|---|---|
  | `design.md` | 不写 | 按既有触发条件 | 按既有触发条件 |
  | 独立 `reviewer` 派发 | 不派（自检 + 主模型复核 diff） | 按 T4 阈值 | 派 |
  | 切片要求 | — | 建议 | 强制，每片 ≤45 分钟 |
  | 提交形态 | — | — | — |

  **提交形态不在本任务范围**（2026-12-14 定）：session 8 刚把「一个任务两次提交」写进 `.nonllis/spec/commit-workflow.md`，而「trivial 单笔提交」属于 T3（`12-14-batch-gates`）的门禁批量化。T1 只定档位与 design/reviewer/切片差异；在 T3 落地前，任何档位都按 `workflow.md` 的 `### Gates` 提交，不得按档位少提交。

- R4 **落盘且可注入**：档位写进 `task.json`（新字段 `tier`），并在注入的 `[workflow-state:*]` 指引中体现；注入内容仍须满足 `docs/design.md:274` 的字节稳定不变量。
- R5 **可覆盖**：用户可用一句话覆盖档位（"这个按 large 走"），覆盖结果同样落盘。
- R6 **向后兼容**：既有 `task.json` 无 `tier` 字段时一律降级为 `normal`，不报错、不迁移。
- R7 **start 门禁联动**：`start` 时若 `tier` 缺省，由 `extensions/nonllis/tasks.ts` 的 start 分支按 R1 信号自动推断并写入（扩展能看到的只有盘上状态：`prd.md`、`design.md`、任务目录），推断不出时落 `normal`。

## Acceptance Criteria

- [ ] `task.json` 支持 `tier: "trivial" | "normal" | "large"`；`create` 时可选指定，缺省不写字段
- [ ] `start` 时缺省则自动推断并写入（单测覆盖三条推断路径 + 推断不确定时落 normal）
- [ ] 无 `tier` 字段的既有任务读取时等价 `normal`（回归用例：拿一个真实旧 `task.json` 断言行为不变）
- [ ] 注入文本体现档位，且同一状态重复注入字节一致（回归用例）
- [ ] `workflow.md` 三个 `[workflow-state:*]` 块按档位给出不同指引（`planning` 段体现 trivial 不写 design；`in_progress` 段体现派发与提交形态差异）
- [ ] `skills/nonllis-before-dev/SKILL.md` 与 `skills/nonllis-check/SKILL.md` 按档位分支
- [ ] `npm test` + `npm run typecheck` 全绿
- [ ] 一条真实 trivial 任务跑通全流程，journal 记录步骤数与耗时，与改造前对比
- [ ] `archive` 校验档位未降级（`trivial`/`normal`/`large` 的序位只允许上升），降级时返回明确错误

## Plan

1. 定档位字段与推断函数（纯函数，`extensions/nonllis/tasks.ts` 或新 `tier.ts`）
2. 接进 `start` 门禁与注入（`context.ts` 的 state 段）
3. 改 `workflow.md` 三个状态块 + 两个 skill 的分支
4. 补单测：推断矩阵、注入稳定性、旧任务降级
5. 用一条真实 trivial 任务验证

## Decisions

- 2026-12-14：**工作区落后 4 个提交**（session 8–9：`commit-workflow.md`、`task-dir.md`、`create` slug 剥前缀、`index.ts` schema）。开工时先 `git fetch` + FF 合并 + stash 重贴，仅 `workflow.md` 冲突（已按“提交形态归 T3”解决），合并后 337 个用例全绿。教训：开工前应先 `git fetch` 对齐 origin，否则会在旧契约上实现新契约。
- 2026-12-14：提交形态不纳入档位（详见 R3）——不文档化未实现的行为。
- 2026-12-14：本任务自身档位记为 `large`（跨层：`extensions/` + `skills/` + `workflow.md` + `docs/` + `test/`；且碰注入段 `context.ts`），但**直接改 `task.json`**而非调 `nonllis_task start tier=large`——当前运行的扩展是安装副本（`~/.pi/agent/git/...`），尚未含本次代码，schema 还没有 `tier` 参数。

### start 时的三条产品决策（2026-12-14 用户 `all A`）

- **Q1=A 推断不确定时落 `normal`**：保守优先，避免跨层改动被误判为 trivial 而绕过 reviewer。
- **Q2=A `trivial` 不派独立 reviewer，但主模型必须逐行复核 diff + 跑全量 `npm test`**，复核结论写进 journal。理由：`makeExecFn` 那个 bug 是「测试全绿但语义错」——测试绿灯不能替代人工复核。
- **Q3=A 档位只能升不能降**：`trivial → normal/large` 允许，反向禁止；升降均记入 journal，`archive` 校验降级为零。理由：任务尾段降级 = 自己给自己开后门省掉 reviewer。
- **「碰不变量」白名单硬编码在 `tier.ts`**，理由记录进 `spec/`。不放进 `spec/index.md` 路由表副产物——那会让注入文本依赖 spec 文件内容，破坏 `docs/design.md:274` 的字节稳定不变量。
- 白名单初值（4 处）：`pointers.ts` 指针读写、`context.ts` 注入段构造、`git.ts` 的 `makeExecFn` 适配器、`worktree.ts` 路径解析。后续按实际触发调整，调整时同步 spec。
