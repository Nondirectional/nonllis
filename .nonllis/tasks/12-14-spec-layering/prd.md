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

- [ ] `.nonllis/spec/*.md` 每个文件有 `applies-to` / `read-when` / `max-lines` 三字段
- [ ] `polyrepo.md` 拆分后每份 ≤400 行，且原路径处有跳转指针（`grep` 断言旧章节标题仍出现一次，作为指针）
- [ ] `index.md` 呈路由表形态（改动区域 → 必读文件），Pre-Development Checklist 保留为兜底段
- [ ] `skills/nonllis-before-dev/SKILL.md:16` 的阅读顺序改为按 `git diff --name-only` 路由
- [ ] `nonllis status` / doctor 输出 spec 体积与缺 `applies-to` 的文件清单
- [ ] 无 front matter 的旧 spec 文件不报错（回归用例）
- [ ] 实测：某个真实任务按新路由读入的 spec 字节数，对比改造前 34KB 显著下降（journal 记录两个数字）
- [ ] `npm test` + `npm run typecheck` 全绿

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
