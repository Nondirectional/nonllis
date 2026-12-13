# Spec Index

> 指针，不是目标：这里只登记"写代码前该读什么、提交前该查什么"，规范正文在各文件里。
> 项目规范随任务进行用 nonllis-update-spec 逐次沉淀到本目录。

---

## Pre-Development Checklist

写代码前按需阅读：

- [`worktree.md`](./worktree.md) — git worktree 下的作用域契约：checkout 根 vs 仓库主工作树、会话指针格式、`start` 收养、`archive`/`journal` 收口守卫。**改动 `extensions/nonllis/` 的路径解析 / 指针 / 注入 / 任务 action 前必读。**
- [`tier.md`](./tier.md) — 任务档位契约：`tier` / `tier_base` 字段、三档判据、「推断永不落 trivial」、只能升不能降（参照系是历史最高档）、`Tier:` 注入行的字节稳定约束。**改动 `tier.ts` / `start` 的档位推断 / `archive` 的降级校验 / `context.ts` 的 `Tier:` 行 / `workflow.md` 的 Task tiers 前必读。**
- [`task-dir.md`](./task-dir.md) — 任务目录名 `MM-DD-slug` 的三段归属、`create` 对显式 slug 的剥前缀矩阵（循环剥 + 收口 + 空串回退）、`MM-DD` 前缀归工具不归模型，以及「工具会自动补全的参数必须在 schema description 里写明」的通用教训。**改动 `buildDirName` / `slugify` / `nonllis_task` 参数 schema 前必读。**
- [`polyrepo.md`](./polyrepo.md) — polyrepo（纪律根 + 多成员仓 + 客户线）契约：`.nonllis/repos.json` 的 schema 与校验文案、`Workspace` 的 `cwd`/`line`/`repos` 字段、线判据、任务根候选序、注入行形态、doctor `repos:` 段、journal 跨仓 oid、**ExecFn 适配器契约**。**改动 Workspace 解析 / 注入 / 任务根 / 指针且涉及多仓或客户线时必读；文件缺失 = 单仓模式是总回滚点。**
- **改动任何 git 查询、新增 exec 调用点或适配器**（`git.ts` / `workspace.ts` / `tasks.ts` / `worktree.ts` / `index.ts` 的 `makeExecFn`）：必读 `polyrepo.md` §ExecFn 适配器契约（调用方 `cwd` 优先、所有 `exec(` 显式传 `cwd`、改适配器后必走 `test/unit/index.test.ts` 整链路）。

---

## Interaction

向用户提决策问题时必读：

- [`interaction.md`](./interaction.md)——决策问答的编号规范：`Q1` / `A` 全 ASCII、`all A` 的语义前提（推荐项恒居首）、**门禁不等于决策**、`Qn` 必须同消息可回溯、批量提问与强依赖例外。**规划期提问、check 的设计类问题、finish 的例外确认前必读；改 `skills/nonllis-brainstorm/SKILL.md` 的问答节前必读。**

---

## Quality Check

提交前检查：

- **提交形态**：一个任务默认两次显式提交（工作提交 + 收尾提交，polyrepo 另算各成员仓），门禁一次性批准——见 [`commit-workflow.md`](./commit-workflow.md)。收尾提交只用带 pathspec 的显式路径 add（禁裸 `git add -A` / `git add .`，并行窗口的未提交文件会被误带）；journal 的 `commits` 只填工作提交 oid。
- worktree 相关的改动：`npm test` 里的 `test/unit/workspace.test.ts`（含真 `git worktree` 端到端）+ `tasks.test.ts` 的「worktree：…」用例是否跟着改（拒写守卫要断言零写盘）。
- 改指针 / 注入时：注入稳定性（同一状态重复注入字节一致）与 `status` doctor 的 anomalies 矩阵不能退化。
- 改档位 / 注入段时：`test/unit/tier.test.ts`（推断三路径 + 升档矩阵 + 降档拒绝）与 `context.test.ts` 的三条档位注入用例（Task 之后、旧任务不出现 Tier 行、重复注入字节一致）要跟着改。
- **改派发规则 / reviewer 阈值时**，这 5 处必须一起看，任一处残留旧口径都算回归：`workflow.md` 的 `### Sub-agent dispatch`、`Phase Index`、`[workflow-state:in_progress]` 块正文（**注入正文比手册段落更有执行力，最容易漏**）；`skills/nonllis-check/SKILL.md`；`skills/nonllis-before-dev/SKILL.md`；`skills/nonllis-update-spec/SKILL.md`；`docs/design.md` §6（逐字副本，有断言）/§7/§8；`prompts/nonllis-finish.md`；`.nonllis/spec/tier.md` 的「各档差异」表；`.nonllis/spec/commit-workflow.md` 的「执行规则」前置。
- **改 `extensions/` 之后必须 `/reload` 才能自测**：扩展在 pi 启动（或包重装）时实例化一次，**后续逐个文件的编辑不会热更新**。判据：用一个只有新代码才认的参数（如 `commits=99` 应报错）探一下；被静默接受 = 跑的还是旧实例。别把「测试全绿」当成「live 行为已验证」。
- 改交互规范 / 问答手册时：`test/unit/docs.test.ts` 断言 `interaction.md` 的五条必备条款存在、`skills/**/SKILL.md` 正文无被禁编号形态、brainstorm 只引用不复制规范正文。改规则须同步改断言，不能悄悄降级成“没规矩”。
- polyrepo 相关改动：`test/unit/repos-config.test.ts`（校验文案矩阵）与 `workspace` / `context` / `tasks` 的 polyrepo 用例要跟着改；**无 manifest 的回归锚点不能退化**（无 `.nonllis/repos.json` 时输出必须与单仓时代字节一致）。夹具只用 `test/fixtures/polyrepo.ts`，禁止对真实项目跑 init / worktree。
- 改 `nonllis_init` 的骨架清单或参数后：`test/unit/init.test.ts` 的既有 9 条 + `polyrepo：repos 参数` 用例都要过；`repos.json` 的校验只走 `repos-config.ts` 的 `validateReposConfig`，init 是生成器不另写校验；不传 `repos` 时 created/skipped/AGENTS.md 块必须逐字节不变。
