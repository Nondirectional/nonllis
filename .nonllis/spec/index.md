---
applies-to:
  - .nonllis/spec/index.md
read-when: 开始任何任务之前看路由表（它本身不是被路由的对象）；新增或拆分 spec 文件时必须在此登记
max-lines: 80
---
# Spec Index

> **路由表，不是必读清单。** 每份 spec 的 front matter 带 `applies-to`（适用路径）与 `read-when`（什么改动必须读）。写代码前按 `git diff --name-only`（或你要改的文件）命中 `applies-to` 来决定读哪几份，**不要全量读**。本文件是零命中时的兜底。
> 项目规范随任务进行用 nonllis-update-spec 逐次沉淀到本目录；新增文件必须在这里登记，否则 `test/unit/docs.test.ts` 失败。

---

## 按改动路由

| 你要改什么 | 必读 |
|---|---|
| 独立 CLI、共享角色、两端派发、模型设置、安装和打包 | [`delegation.md`](./delegation.md) |
| `codex/`、`test/codex/`、共享 `runtime.ts` 和 `tools.ts` | [`codex-cli.md`](./codex-cli.md)（线程身份、Hook 与 MCP 的目录和轮次校验、构建与真实 CLI 回归） |
| `extensions/nonllis/index.ts` 的 `makeExecFn`，或任何 git 查询 / 新增 exec 调用点 | [`polyrepo-execfn.md`](./polyrepo-execfn.md)（per-call `cwd` 优先、所有 `exec(` 显式传 `cwd`、改适配器后必走 `test/unit/index.test.ts` 整链路） |
| `.nonllis/repos.json` 的 schema / 校验文案 / `nonllis_init` 的 `repos` 参数 | [`polyrepo-manifest.md`](./polyrepo-manifest.md) |
| Workspace 解析 / 注入行形态 / 任务根候选序 / 指针 / doctor 的 `repos:` 段 / journal 跨仓 oid | [`polyrepo.md`](./polyrepo.md)（总览 + 这些章节；manifest 与 ExecFn 已拆出） |
| 决定一份 spec 放 `shared/` 还是 `lines/<line>/`；改 update-spec / before-dev 的落点规则 | [`polyrepo-spec-layers.md`](./polyrepo-spec-layers.md)（判据 = 内容是否依赖某条线的分支；线 spec 只写本线为真的事，各线可各一份副本，不跨线引用） |
| checkout 根解析 / 会话指针 / `start` 收养 / `archive`·`journal` 收口守卫 / `nonllis_worktree` 的 up·merge·down·status 编排 / hook 契约 | [`worktree.md`](./worktree.md) |
| `worktree.json` 的 `members` / `slots` / `env` / `steps` / slot 分配 / env 渲染 / 状态文件 / polyrepo 任务树 / `Worktree env:` 与 `Specs to read:` 注入行 | [`worktree-provision.md`](./worktree-provision.md)（从 worktree.md 拆出：谁执行——hook 归那份，nonllis 自己跑的归这份） |
| 档位推断 / `start` 的 `tier` 写入 / `archive` 的降级校验 / 注入的 `Tier:` 行 / `workflow.md` 的 Task tiers | [`tier.md`](./tier.md) |
| 提交笔数语义 / `Task:` 归属行 / `wip:` 检查点 / `commit_plan` 核对 / `workflow.md`·finish prompt 的提交段 | [`commit-workflow.md`](./commit-workflow.md) |
| `buildDirName` / `slugify` / `stripDatePrefix` / `nonllis_task` 的 `slug` 参数 schema | [`task-dir.md`](./task-dir.md) |
| 向用户提决策问题；或改 brainstorm / prompts 的问答措辞 | [`interaction.md`](./interaction.md)（`Q1` / `A` 全 ASCII、推荐项恒居首、**门禁不等于决策**、`Qn` 必须同消息可回溯） |
| `extensions/` 下的文件头 doc / 导出函数 doc / 行内注释 / 常量注释；或 review 时判断一条注释是否交代了「为什么」 | [`code-comments.md`](./code-comments.md)（注释回答「为什么」不复述「做了什么」；**禁止引用任务工件** `（任务 12-xx-xxx）` / `prd R5`；`docs/design.md §N` 须带 `docs/` 前缀且只引章节不引行号） |

`applies-to` 的精确 glob 列表在各文件 front matter 里；上表是人读版，两者不一致时以 front matter 为准（`docs.test.ts` 会校验上表每个文件都已登记）。`index.md` / `init.ts` / `pointers.ts` 三文件有精确路由断言，`code-comments.md` 不在它们的 `applies-to` 里——改它们的注释时按需自行读。

**零命中**（纯文档改动、或改的是本表没覆盖的新文件）：读你要改的文件自己，以及 `workflow.md` 的 `### Gates` 与 `### Task tiers`。不要为了"保险"把 9 份 spec 全读一遍——那正是本表要消灭的固定税。

---

## Quality Check

提交前检查（按改动类型取用，同样不全量适用）：

- **提交形态**：一个任务默认两次显式提交（工作提交 + 收尾提交，polyrepo 另算各成员仓），形态在 `prd` 批准时预授权——见 [`commit-workflow.md`](./commit-workflow.md)。收尾提交只用带 pathspec 的显式路径 add（禁裸 `git add -A` / `git add .`，并行窗口的未提交文件会被误带）；journal 的 `commits` 只填工作提交 oid。
- **spec 自身的健康度**（`test/unit/docs.test.ts` 自动断言，改 spec 时它失败就是信号）：每份 spec 有 `applies-to` / `read-when` / `max-lines` 三字段；行数不超自己的 `max-lines`；`index.md` 登记了每个文件；新拆出的文件在母文件里有跳转指针。超限的处理是**拆**，不是调大 `max-lines`。
- **改派发规则 / reviewer 阈值时**，这 9 处必须一起看，任一处残留旧口径都算回归：`workflow.md` 的 `### Sub-agent dispatch`、`Phase Index`、`[workflow-state:in_progress]` 块正文（**注入正文比手册段落更有执行力，最容易漏**）；`skills/nonllis-check/SKILL.md`；`skills/nonllis-before-dev/SKILL.md`；`skills/nonllis-update-spec/SKILL.md`；`docs/design.md` §6（逐字副本，有断言）/§7/§8；`prompts/nonllis-finish.md`；`.nonllis/spec/tier.md` 的「各档差异」表；`.nonllis/spec/commit-workflow.md` 的「执行规则」前置。
- **改 `extensions/` 之后必须 `/reload` 才能自测**：扩展在 pi 启动（或包重装）时实例化一次，**后续逐个文件的编辑不会热更新**。判据：用一个只有新代码才认的参数（如 `commits=99` 应报错）探一下；被静默接受 = 跑的还是旧实例。别把「测试全绿」当成「live 行为已验证」。
- 改指针 / 注入时：注入稳定性（同一状态重复注入字节一致）与 `status` doctor 的 anomalies 矩阵不能退化；worktree 相关改动 `test/unit/workspace.test.ts`（含真 `git worktree` 端到端）+ `tasks.test.ts` 的「worktree：…」用例要跟着改。
- 改 `extensions/` 的注释时：注释里不得引用任务工件。自查 `grep -nE '^\s*(//|\*|/\*\*)' extensions/nonllis/*.ts | grep -E 'prd [RQ][0-9]|（任务 |task 12-|12-[0-9]{2}-[a-z]'` 的输出只剩**字面量示例**（`git.ts` 的 `12-11-fix-exec` 前缀判定、`tasks.ts` 的 `12-12-foo`、`worktree-config.ts` 的 `sampleVars`），其余一律改成「背景见 `spec/xxx.md` §章节」或删掉；`docs/design.md` 只引章节、带 `docs/` 前缀。规则见 [`code-comments.md`](./code-comments.md)。
- 改档位 / 注入段时：`test/unit/tier.test.ts` 与 `context.test.ts` 的三条档位注入用例要跟着改。
- polyrepo 相关改动：`test/unit/repos-config.test.ts`（校验文案矩阵）与 `workspace` / `context` / `tasks` 的 polyrepo 用例要跟着改；**无 manifest 的回归锚点不能退化**。夹具只用 `test/fixtures/polyrepo.ts`，禁止对真实项目跑 init / worktree。
- 改 `nonllis_init` 的骨架清单或参数后：`test/unit/init.test.ts` 的既有 9 条 + `polyrepo：repos 参数` 用例都要过；不传 `repos` 时 created/skipped/AGENTS.md 块必须逐字节不变。
- 改交互规范 / 问答手册时：`test/unit/docs.test.ts` 断言 `interaction.md` 的五条必备条款存在、`skills/**/SKILL.md` 正文无被禁编号形态、brainstorm 只引用不复制规范正文。
