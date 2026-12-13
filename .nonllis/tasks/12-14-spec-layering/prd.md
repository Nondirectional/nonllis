# spec 分层加载：路由表 + 体积上限

## Goal

让 spec 体积增长不再线性推高每个任务的启动成本：index 从「清单」变「路由表」，每个 spec 文件自带适用条件，按改动路径按需加载。

## 背景证据

- `.nonllis/spec/` 当前 35884 字节：`polyrepo.md` 25356、`worktree.md` 8096、`index.md` 2432
- `skills/nonllis-before-dev/SKILL.md:16` 的「阅读顺序」要求读 `index.md` 的 Pre-Development Checklist 段**及其指向的全部文件**；`index.md` 自身写着「index 是指针不是目标」
- 结果：每个任务都被要求加载约 34KB，而 `fix-exec-cwd-override` 只碰 `git.ts` + `index.ts`，真正相关的只有 `polyrepo.md` 的 §ExecFn 适配器契约（22 行）

## Requirements

- R1 **每个 spec 文件加机器可读头**（YAML front matter，三字段）：
  - `applies-to`：适用路径 glob 列表（如 `extensions/nonllis/git.ts`、`test/unit/index.test.ts`）
  - `read-when`：一句话，什么改动必须读
  - `max-lines`：本文件行数上限（默认 400），超过必须拆
- R2 **index.md 改为路由表**：以「要改什么」为索引（改动区域 → 必读文件列表），不再要求全量阅读；保留 Pre-Development Checklist 作为"兜底总表"但降级为可选加载。
- R3 **before-dev 按路由加载**：阅读顺序改为「先看 `git diff --name-only` 命中了哪些 `applies-to`，再读对应文件」；零命中时只读 `index.md` 的兜底段。
- R4 **`polyrepo.md`（25KB）拆分**：至少拆出 §ExecFn 适配器契约 与 manifest schema 两块独立文件；旧文件保留跳转指针（`见 ./polyrepo-execfn.md`），避免既有引用失效。
- R5 **新规则**：单个 spec 文件 > 400 行必须拆；index 登记时强制填 `read-when`（缺了则 `nonllis status` 报警）。
- R6 **可观测**：`/nonllis-status` 或 doctor 输出 spec 总体积、各文件行数、路由覆盖率（有多少文件缺 `applies-to`）。
- R7 **降级不变**：spec 目录缺失 / 无 front matter 时行为与今天一致，不阻塞实现。

## Acceptance Criteria

- [x] `.nonllis/spec/*.md` 每个文件有 `applies-to` / `read-when` / `max-lines` 三字段（`docs.test.ts` 断言）
- [x] `polyrepo.md` 拆分后母文件 260 行、两份新文件 43/74 行，各自 ≤ 自己的 `max-lines`；跳转指针由 `docs.test.ts` 断言
- [x] `index.md` 呈路由表形态（「按改动路由」表 + 「零命中」兜底段）
- [x] `before-dev` 阅读顺序第 3 步改为按改动路径路由
- [x] ~~doctor 输出~~ → **改为 `docs.test.ts` 断言**（`Q2=A`）：缺字段、超行数、未登记、路径失效都在 `npm test` 里失败，不需要 `/reload`
- [x] 坏 front matter → 解析返回 null 并在断言里暴露（不是静默跳过）
- [x] 六类改动场景的度量已算出并写进 `docs.test.ts` 断言（上表）；典型单文件改动 7–12%，主干 `tasks.ts` 74%
- [x] `npm test`（432 项）+ `npm run typecheck` 全绿

## 已完成的实现（2026-12-14，`Q1=A` 只拆两块 / `Q2=A` 测试断言）

| 文件 | 内容 |
|---|---|
| `polyrepo-execfn.md`（新，43 行） | §ExecFn 适配器契约整段迁出 |
| `polyrepo-manifest.md`（新，74 行） | §Manifest + 校验文案表 + 启用方式整段迁出 |
| `polyrepo.md` | 312 → 260 行；两处留跳转指针，旧章节标题保留（引用不悬空） |
| 全部 9 份 spec | front matter `applies-to` / `read-when` / `max-lines` |
| `index.md` | 改为「按改动路由」表；零命中兜底；明说不要全量读 |
| `skills/nonllis-before-dev` | 阅读顺序第 3 步改为按路径路由；补「档位判据对纯文档改动的已知缺口」 |
| `workflow.md` + `tier.md` | `large` 判据改为「跨**可执行**层（含 `extensions/`）」；纯文档改动按意图落档但仍命中 reviewer |
| `test/unit/docs.test.ts` +27 | 三字段存在、行数上限、跳转指针、index 登记、路由表形态、坏 front matter 返回 null、6 个路由场景、`applies-to` 指向真实路径 |

## 度量（改造前唯一口径是全量读 66837 字节）

| 改动类型 | 命中 | 字节 | 占比 |
|---|---|---|---|
| 改 `makeExecFn` / `index.ts` | 2 | 8660 | 12% |
| 改 `init.ts`（repos 参数） | 1 | 5549 | 7% |
| 改 `pointers.ts` | 1 | 8507 | 11% |
| 改 `tier.ts` + `context.ts` | 2（`tier.md` + `polyrepo.md`，后者因 `context.ts` 的注入契约） | ~28000 | 39% |
| 纯文档 `skills` + `prompts` | 2 | 16673 | 23% |
| 改 `tasks.ts`（主干） | 6 | 53918 | **74%** |

**总体积没减**（66837 → 72006，front matter 与跳转指针有成本）；减的是**每个任务被要求读的量**。`tasks.ts` 那 74% 是事实不是失败——它是 `start`/`archive` 的所在处，这些 spec 都约束它；断言把数字钉在 <80%，涨了就说明有 `applies-to` 写宽了。

## 过程中测试抓到的三件事

1. **同一个正则三次吃掉结尾换行**（`max-lines: 140---`）。第一次没被断言抓到——`indexOf("\n---\n")` 恰好对坏形态返回 -1，而当时的断言在解析失败时只报「缺 front matter」，我误以为是文件没加。修法：解析器对坏形态返回 null + 单独一条用例锁住。
2. **`applies-to` 先写宽后写过窄**：按「谁 import 了它」写，`tasks.ts` 一个文件命中 4 份；收紧后把 `tasks.ts` 全拿掉，结果改 `start` 行为的路由不到 `tier.md`。正解是按「这个 spec 约束的行为在哪个文件」写，`tasks.ts` 是主干就该命中 6 份。
3. **`applies-to` 指向真实路径**要排除可选配置文件（`.nonllis/repos.json` 只在 polyrepo 存在）与目录前缀（`prompts`），否则会误报。
4. **收窄 `large` 判据后没同步 check SKILL 的「前四条重合 → 命中就升档」**（reviewer 阻断级）。这句在新判据下会把纯文档改动引向升 `large` + 强制切片，恰好重现要消灭的过度反应。改为「后三条重合；第一条跨层比 large 判据宽，纯文档命中只派 reviewer 不升档」。
5. **技能的 YAML `description` 仍写旧的全量读流程**——那是模型选技能时真正看到的文字，比正文更有执行力（与「注入正文比手册段落更有执行力」同一类错误，T4 犯过一次）。
6. **三处漏路由**：`worktree.md` 缺 `context.ts`（`Checkout:` 行在那里实现）、`tier.md` 缺 `workflow.md`、`commit-workflow.md` 缺 `journal.ts`（`commits` 字段语义的所在处）。都是「spec 自述约束 X，但 X 不在 applies-to」。

## Plan

1. 定 front matter schema 与解析函数（`extensions/nonllis/` 内新模块，纯函数 + 单测）
2. 拆 `polyrepo.md`，写跳转指针，登记 index 路由表
3. 改 before-dev 阅读顺序
4. doctor / status 输出体积与覆盖率
5. 用一个真实任务度量前后读取字节数

## Decisions

- 2026-12-14：front matter 选 YAML 而非自造标记——`journal` / `spec` 生态里 YAML 头已是常识，且解析容错要求低（只需读三行）。
- 2026-12-14：保留 `index.md` 的兜底总表而不是删掉——路由表零命中时（如纯文档改动）需要一条"读什么"的退路；删掉会让新任务无所适从。
- 2026-12-14：不引入按需检索（embedding / 索引搜索）——确定性路由（glob 匹配）已足够，且符合 `docs/design.md:274` 的"盘上状态决定一切"取向。
