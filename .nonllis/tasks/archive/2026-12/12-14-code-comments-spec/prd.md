# 代码注释规范 spec（参考 biohub-platform）

## Goal

参考 `biohub-platform/.nonllis/spec/shared/backend/comment-guidelines.md`，为 nonllis 仓库写一份面向 TypeScript 的代码注释规范 `.nonllis/spec/code-comments.md`，并让 `extensions/` 的现有注释符合它。

## Requirements

- **R1 新建 `.nonllis/spec/code-comments.md`**，front matter 三字段齐全（`applies-to` / `read-when` / `max-lines`），`docs.test.ts` 全绿。
  - 内容取 biohub 的四块骨架（尺度、不写任务黑话与编年史、写在哪写什么、良好习惯），示例全部换成本仓库 TypeScript 的真实形态（见 R3）。
  - 参考原文：`/home/non/Projects/biohub-platform/.nonllis/spec/shared/backend/comment-guidelines.md`（160 行，Java/Javadoc 风格）。
- **R2 `applies-to` 逐文件列出 13 个 `extensions/nonllis/*.ts`**：`atomic.ts` `commit-plan.ts` `context.ts` `git.ts` `journal.ts` `repos-config.ts` `task-name.ts` `tasks.ts` `tier.ts` `workflow.ts` `worktree-config.ts` `worktree.ts` `workspace.ts`。**不含** `index.ts` / `init.ts` / `pointers.ts`——`docs.test.ts:263-273` 三条路由断言要求它们分别恰好命中 `["polyrepo-execfn.md","task-dir.md"]` / `["polyrepo-manifest.md"]` / `["worktree.md"]`，多命中即挂。也不含 `test/`（Decisions D2）。
- **R3 规范内容**（以 biohub 为底，按本仓库情况调整）：
  - 总原则：注释写给第一次接触这段代码的工程师；中文；回答"为什么"和代码之外的信息。
  - 尺度：太简 / 翻译代码 / 恰当，三段对比。
  - **不写任务码与编年史**（Decisions D1）：禁止 `（任务 12-14-xxx）` `（prd 12-14-xxx R4）` `design.md §3.2` `缺陷修正 F1` `阶段 3b` 这类只在任务工件里有意义的引用。原因：任务目录会归档、prd 会被压缩改写，不是稳定引用目标；深挖背景的归宿是 `spec/`。
    - 例外两条：代码行为本身就是关于目录名/提交归属的（`git.ts:108` 的 `12-11-fix-exec`、`tasks.ts:527` 的 `12-12-foo` 是**字面量示例**，不是引用）；以及 prd 里的 `Tier:` 行等机器可读字段（不在注释里）。
  - 写在哪写什么：文件头 doc（16/16 文件已有，写"这个模块负责什么 + 贯穿全文件的约束"）、导出函数 doc（94 个导出：一句话职责 + 参数单位/null 语义 + 返回值特殊语义 + 副作用：读盘/写盘/原子性/exec 调用）、行内注释讲为什么、契约信息（魔法值、`MM-DD-` 前缀归属、`ok:false` 不抛异常约定）。
  - 良好习惯六条：改代码同步改注释；拿不准就写；TODO 带人与期限；删代码删注释、注释掉的代码直接删；不用注释替代命名；长背景链接到 spec 而非任务工件。
  - 存量豁免：`test/` 下 34 处任务码（15 个文件）**不强制回改，遇改则改**；新注释一律适用。
- **R4 清掉 `extensions/` 里指向任务工件的注释引用**（只动注释行，不动代码）。三类，总计约 50 处：
  - **带任务目录名的**（26 处，`grep -E '(任务|prd|task) 12-'`）：
    - 纯指针，删括号即可：`commit-plan.ts:4`、`context.ts:218`、`git.ts:16`、`index.ts:83`、`index.ts:185`、`index.ts:308`、`init.ts:15`、`pointers.ts:4`、`repos-config.ts:2`、`tasks.ts:818`、`tasks.ts:828`、`tier.ts:4`、`workspace.ts:4`、`workspace.ts:11`、`worktree-config.ts:2`、`worktree.ts:2`。
    - 删了会丢背景，改写为「背景见 `spec/xxx.md`」：`git.ts:180`、`tasks.ts:1027` → `polyrepo.md`；`tasks.ts:1117` → `tier.md`；`tasks.ts:1134`、`tasks.ts:1162` → `commit-workflow.md`。
    - 真编年史，直接删：`init.ts:118`（`缺陷修正 F1`）、`init.ts:135`（`F1`）。
    - 保留不动：`git.ts:108`、`tasks.ts:527`（目录名字面量，是在解释代码行为）。
  - **指向任务 prd 需求编号的**（约 25 处，`grep -E 'prd R[0-9]|prd Q[0-9]|prd\.md R[0-9]'`，如 `（prd R5）` `prd R4 零退化` `prd Q1=A` `prd R7`）：Decisions D5。与任务目录名同类——任务 prd 不是稳定引用目标。逐处判断：删了不丢信息的直接删；承载语义的（如「零退化护栏」）改写为「背景见 `spec/polyrepo.md` §注入契约」这类 spec 指引。
  - **行号引用**：`tier.ts:6` 的 `docs/design.md:274` 已失效（该行现在是 polyrepo 段），改为 `docs/design.md §3`（注入稳定性所在的章节）。
- **R4b `docs/design.md §N` 章节引用保留**（Decisions D6）：`docs/design.md` 是仓库总设计文档，稳定存在、不归档。规范里写明：引用须带 `docs/` 路径（裸 `design.md §N` 与任务目录里的 design.md 同名，读者分不清指向）、只引章节不引行号。存量裸写法（约 70 处）**遇改则改**，本任务不批改。
- **R5 `index.md` 登记**：在「按改动路由」表加一行；「Quality Check」加一条注释相关的自查项；总行数 ≤ 80。
- **R6 不新增测试断言**（Decisions D3）：本任务不改 `docs.test.ts` 的断言，只保证既有断言全绿。

## Acceptance Criteria

- [ ] `code-comments.md` 存在，front matter 三字段齐全，行数 ≤ `max-lines`
- [ ] `code-comments.md` 至少含一对 Wrong vs Correct 代码块，且 front matter 的 `applies-to` 与 R2 列表完全一致（13 个文件，无 index/init/pointers）
- [ ] `index.md` 含 `./code-comments.md` 且行数 ≤ 80
- [ ] `grep -nE '^\s*(//|\*|/\*\*)' extensions/nonllis/*.ts | grep -E '(任务|prd|task) 12-'` 零输出（`git.ts:108`、`tasks.ts:527` 的目录名字面量除外，它们不以 `(任务|prd|task) ` 开头）
- [ ] `grep -nE '^\s*(//|\*|/\*\*)' extensions/nonllis/*.ts | grep -E 'prd R[0-9]|prd Q[0-9]|prd\.md R[0-9]|prd 同名'` 零输出
- [ ] `grep -nE 'design\.md:[0-9]+|缺陷修正 F1|review F1' extensions/nonllis/*.ts` 零输出
- [ ] `git diff -U0 extensions/ | grep -E '^[+-]' | grep -vE '^(\+\+\+|---)' | grep -vE '^[+-]\s*(//|\*|/\*\*)'` 只剩 `tier.ts:143` 那一对（D9 例外）
- [ ] `docs.test.ts` 全绿（含 index.ts / init.ts / pointers.ts 三条精确路由断言、tasks.ts 80%、文档 35%、applies-to 路径存在）
- [ ] `tsc --noEmit` 无新增错误
- [ ] 全量测试全绿

## Plan

1. 写 `code-comments.md`（`max-lines: 150`）：四块骨架 + TypeScript 示例（示例取自 `tasks.ts:507-527`、`git.ts:100-112`、`workspace.ts:1-16`、`docs.test.ts` 的「把这条断言钉在这里是为了让数字可见」）。
2. 登记 `index.md`（路由表一行 + Quality Check 一条）。
3. 清 `extensions/` 的任务工件引用（约 50 处）：先删纯指针，再改写需要「背景见 spec」的，最后 `init.ts` 的 F1 与 `tier.ts:6` 的行号。每改一个文件跑 `tsc --noEmit`，`git diff -U0` 确认只动了注释。
   - **变更边界声明**：只动 `//` 与 `/** */` 内的文本；不改任何语句、不改字符串字面量（`"prd R4"` 若出现在运行时文本里不算注释，不动）；`git.ts:108`、`tasks.ts:527` 的目录名字面量保留。
4. 跑 `docs.test.ts` + 全量测试。
5. nonllis-update-spec：本任务的沉淀物就是 spec 本身，走一遍判断确认「无需另行更新」。
6. 两笔提交（工作提交 + 收尾提交）。

## Decisions

- **D1 任务码：全面禁止，不留「给一句 task 指引」的口子**（Q1=B）。biohub 原文留了「确需深挖背景，给一句 task/spec 指引即可」的口子，本仓库不留：任务工件不是稳定引用目标（任务目录会归档，prd 会被压缩改写）。深挖背景一律指向 `spec/`。
  - 代价：存量 60 处（extensions 26 + test 34）中，extensions 26 处本任务批清，test 34 处豁免（D2）。
- **D2 `test/` 不进 `applies-to`**（Q6=A）。`read-when` 写一句「测试注释同样适用，改测试时按需自行读」。理由：加 `test/unit` 会让「改 tasks.ts 命中字节占比 ≤ 80%」从 76% 涨到约 80.6% 撞线，调宽上限会稀释该断言盯「applies-to 写宽」的本意。
- **D3 不加测试断言**（Q4=A）。全靠 before-dev 路由 + agent 自觉，与 `interaction.md` 现状一致。
- **D4 档位 normal**（Q7=A）。新建 spec + 改 9 个源码文件的注释行；若 diff 超 300 行阈值，按 `skills/nonllis-check/SKILL.md` 阈值表派 reviewer。
- **D5 任务 prd 需求编号引用（`prd R5` / `prd Q1=A`）与任务目录名引用同性质，一并清掉**（Q8=A）。理由：任务 prd 会被压缩改写、随任务归档，R 编号在没有 prd 的读者眼里是空指针；biohub 规范的「不写任务黑话」口径本就覆盖它。实现时逐处判断：删了不丢信息的删，承载「零退化护栏」这类语义的改写为 spec 指引。
- **D6 `docs/design.md §N` 章节引用保留**（Q9=A）。与任务工件不同：`docs/design.md` 是仓库总设计文档，稳定、不归档、有测试断言盯着它的副本。但两条约束写进规范：须带 `docs/` 路径前缀（裸 `design.md` 与任务目录的 design.md 同名），只引章节不引行号（行号会漂——`tier.ts:6` 的 `:274` 已失效为证）。存量裸写法约 70 处遇改则改，不批改。
- **D7 清理由主模型逐处做，不派 worker**（Q10=A）。每处要判断对应哪个 spec 章节，依赖本会话已建立的上下文。
- **D8 范围外发现（不在本任务做）**：`.nonllis/spec/` 自己也有 8 处任务引用（`polyrepo.md:15` 的「PRD/design 在同名任务目录」归档后即悬空、`polyrepo-execfn.md:16/19`、`polyrepo-manifest.md:13`、`polyrepo.md:205/216`、`polyrepo-spec-layers.md:13`、`commit-workflow.md:55`）。按 R4「不改 code-comments.md 以外的 spec」不顺手改；建议另立任务按 `code-comments.md` 的引用口径清理。
- **D9 运行时文案里的任务引用顺手清**（Q11=A）：`tier.ts:143` 的 `(prd Q3=A)` 是 reviewer 发现的——它不是注释而是错误文本，但同样是读者看不懂的空指针。越过「不改字符串字面量」的边界一次，代价是一行字符串；`tier.test.ts` 无断言钉着它。
- **D10 `M3`–`M7` 里程碑编号另立任务**（Q12=A）：10 处（`index.ts` / `init.ts` / `task-name.ts` / `tasks.ts`），与 `缺陷修正 F1` 同性质。但 `init.ts` 的 M6（备料阶段）/ M7（残缺块规则）是贯穿全文件的结构编号，清掉需要重写成有意义的名字而非删括号——不该在注释任务里顺手做。本任务只把 `code-comments.md` 的禁止清单补上 `M3：` / `review M3` 形态，让下一个改到这些文件的任务按「遇改则改」处理。
- **D11 示例改回仓库逐字形态**（Q13=A）：reviewer 指出 `pointers.ts` 文件头与 `TASK_GREP_TIMEOUT_MS` 两处示例是改写的。规范说「示例取自真实形态」，范本必须可信——已改为逐字引用并标注来源。
