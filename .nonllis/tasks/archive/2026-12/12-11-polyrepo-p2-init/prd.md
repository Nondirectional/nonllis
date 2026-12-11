# polyrepo P2：nonllis_init 感知 repos、落地清单、spec 沉淀

## Goal

让 polyrepo 的**启用路径**完整：`nonllis_init` 能一步生成正确的 `.nonllis/repos.json`，用户拿到一份可照做的落地清单，
P0 沉淀的契约进 spec 的 Quality Check。全程**不改动 biohub-platform**（只写文档描述启用步骤，不执行）。

## Background

- P0（`12-11-polyrepo-support`，已归档）交付了只读视图：`repos.json` 缺失 = 单仓（总回滚点）；多仓注入、线推断、任务按线分、doctor `repos:` 段、journal 跨仓 oid。
- 启用 polyrepo 目前要**手写** `.nonllis/repos.json`——没有 init 的一致性校验，字段拼错要到会话启动才以 `[nonllis-warning]` 暴露。
- P0 的 plan 把 P2 定义为：2.1 init 感知 polyrepo、2.2 journal `Branch:` 多仓形态、2.3 落地清单、2.4 spec 沉淀。
- **2.2 推到 P1**：journal 的 `Branch:` 行目前取 `task.json.branch`（P0 让 `start` 写第一个成员仓的分支），已经是 polyrepo 下有意义的单值；要列各仓分支需要 `task.json.repos`（P1 的绑定字段），没有绑定时无从取值。强行做成多值会破坏 `index.md` session-history 表与 `prompts/nonllis-start` 的「一行一值」读法。

## Requirements

### R1 `nonllis_init` 新增可选参数 `repos`

- 工具 schema（`index.ts` 的 `nonllisInitTool.parameters`）从 `Type.Object({})` 扩为：
  ```ts
  Type.Object({
    repos: Type.Optional(Type.Array(Type.Object({
      id: Type.String({ description: "仓 id，^[a-z0-9-]+$，如 backend" }),
      path: Type.String({ description: "仓目录，相对纪律根，如 backend" }),
      label: Type.Optional(Type.String({ description: "展示名，缺省 = id" })),
    }), { description: "polyrepo：纪律根下的成员仓声明；省略 = 单仓项目" })),
    lines: Type.Optional(Type.Object({
      dir: Type.Optional(Type.String({ description: "客户线容器目录，相对纪律根，如 lines" })),
      env: Type.Optional(Type.String({ description: "显式指定线的环境变量名，如 NONLLIS_LINE" })),
      repos: Type.Optional(Type.Array(Type.Object({
        id: Type.String({ description: "成员仓 id（须在 repos 里声明）" }),
        path: Type.Optional(Type.String({ description: "该仓在线目录下的子目录，缺省 = 成员仓 path" })),
      }))),
    }, { description: "客户线配置；省略 = 多仓但无线" })),
  })
  ```
- `runInit(cwd, packageRoot, options?: { repos?: ReposManifestInput })`：
  - 不传 `repos` → 行为与现在**逐字节一致**（既有 9 条 init 用例是护栏），不创建 `repos.json`。
  - 传 `repos` → 用 `repos-config.ts` 的 `validateReposConfig` 校验（**复用，不另写一套**）；校验失败 → `ok:false`，错误文案透传，**磁盘一个字节不动**（与 M6「模板缺失不留半套骨架」同原则）。
  - `lines.repos[i].path` 缺省回填为同名成员仓的 `path`（manifest 允许省略时由 init 补齐——manifest 本身仍要求显式，init 是生成器）。
  - 校验通过 → `.nonllis/repos.json` 写**规范化后的 config**（与 `validateReposConfig` 返回的对象一致，2 空格缩进 + 尾随换行），列入 `created`；文件已存在 → 列入 `skipped`（幂等，不覆盖——用户可能手改过）。
  - `lines.repos` 省略但 `lines` 存在 → 默认全部成员仓都在线内（`repos.map(r => ({id, path}))`）。
- 返回文本追加一行：`Repos: .nonllis/repos.json — <n> repo(s)<, lines under <dir>>`（仅 polyrepo）。
- AGENTS.md 托管块（`init.ts` 的 `BLOCK_CONTENT`）在 polyrepo 下多一行：`- Repos: .nonllis/repos.json — <n> repos; line from cwd under <lines.dir>/< or NONLLIS_LINE>.`。**既有项目的 AGENTS.md 块不变**（块内容按是否 polyrepo 分叉；已存在块的 upsert 逻辑要能识别并替换 polyrepo 行——若实现复杂，允许 P2 只在「首次创建」时写 polyrepo 行，已有块的更新记为 P1 待办，但要在 design 里写明）。

### R2 落地清单 `docs/polyrepo-rollout.md`

面向「第一次在 biohub-platform 上启用 polyrepo 的用户（即你自己）」，内容：

1. **启用前留底**：`git -C backend worktree list` / `git -C frontend worktree list` / 根仓 `git status` 的输出存档（对比用）。
2. **启用**：在根仓根目录开 pi，调 `nonllis_init` 并传 `repos`（给出 biohub-platform 的完整参数样例：`backend` / `frontend`、`lines.dir: "lines"`、`lines.env: "NONLLIS_LINE"`）。
3. **验证**：在 `lines/<line>/backend` 下开会话，核对注入的 `Line:` / `Repo:` 行；`nonllis_task status` 看 `repos:` 段。
4. **可选迁移**：想保留的 `.trellis/tasks/lines/<line>/*` 整目录拷进 `.nonllis/tasks/lines/<line>/`（读者缺字段补默认，已具备）；`.trellis` 本身不动、不删。
5. **回滚**：删 `.nonllis/repos.json` 即回单仓；任务目录 `tasks/lines/` 用旧代码读会被当 broken（接受）。
6. **红线**：任何 nonllis 任务、子代理、脚本**不得代为执行**以上步骤；首次启用由用户手动做。
7. **已知限制**：P0 不含编排（`nonllis_worktree` 在 polyrepo 下仍操作根仓）；journal `Branch:` 行只记第一个成员仓。

### R3 spec 沉淀

- `.nonllis/spec/index.md` Quality Check 补一条：「改 `nonllis_init` 的骨架清单或参数后，`init.test.ts` 的既有 9 条 + polyrepo 用例都要过；`repos.json` 的校验只走 `repos-config.ts`，不另写」。
- `.nonllis/spec/polyrepo.md` §Manifest 追加一段「启用方式」：手写或 `nonllis_init` 的 `repos` 参数；init 生成的是规范化后的 manifest；两者等价。
- `docs/design.md` §3.6（`nonllis_init`）补 `repos` 参数与 polyrepo 分支；§1 package 布局加 `docs/polyrepo-rollout.md`。
- `README.md` 「工具」表的 `nonllis_init` 行补「polyrepo：传 `repos` 生成 `.nonllis/repos.json`」。

### R4 零退化

- 不传 `repos` 时 `runInit` 的 created/skipped 清单、AGENTS.md 块、返回文本**逐字节不变**。
- 不改 `repos-config.ts` 的校验规则与文案（只复用）。

## Acceptance Criteria

- [ ] `npm test` 全绿，既有 274 个断言一行不改；新增用例覆盖：传 `repos` 生成规范化 manifest、`lines.repos` 省略时默认全部成员仓、`path` 回填、校验失败零写盘且透传文案、`repos.json` 已存在时 skipped、不传 `repos` 字节不变。
- [ ] `npm run typecheck` 零错误。
- [ ] 夹具：`makePolyrepo(tmp, { withReposJson: false })` 后调 `runInit(platform, pkg, { repos: {...} })` → 生成的 `repos.json` 与 `DEFAULT_REPOS_JSON` 深相等；`loadReposConfig` 读回 `ok:true`。
- [ ] `docs/polyrepo-rollout.md` 存在，含上述 7 节；红线一节明确「子代理不得代为执行」。
- [ ] `docs/design.md` / `README.md` / `spec/index.md` / `spec/polyrepo.md` 与实现一致。
- [ ] **全程未对真实 biohub-platform 执行任何操作**（连只读也不需要）。

## Plan

1. Step 2.1a：`init.ts` 的 `runInit` 加 `options.repos`（校验复用、规范化写盘、幂等）+ `init.test.ts` 追加 describe（含夹具端到端）。
2. Step 2.1b：`index.ts` 的 `nonllis_init` schema 与返回文本 + AGENTS.md 托管块 polyrepo 分支。
3. Step 2.3：`docs/polyrepo-rollout.md`。
4. Step 2.4：spec / design / README 同步。
5. reviewer → 修复 → commit 门禁 → archive + journal。

每步一次 worker 派发；2.1a 与 2.3 可并行（无文件冲突），2.1b 依赖 2.1a，2.4 最后。

## Decisions

- **2.2 推到 P1**（见 Background）：journal `Branch:` 多仓形态依赖 `task.json.repos`，没有绑定字段时无从取值；强行多值破坏既有「一行一值」读法。
- **init 不做自动探测**（沿用 P0 D1 的否决理由）：传 `repos` 才生成，不传就是单仓；探测会扫到 `lines/**` 下 12 个 `.git` 文件。
- **`repos.json` 已存在时 skipped 不覆盖**：与 init「已有文件不覆盖」的既有幂等原则一致；用户手改过的 manifest 不该被工具静默重置。
- **`lines.repos` 允许在 init 参数里省略**：manifest 要求显式，但 init 是生成器，缺省「全部成员仓都在线内」是样本结构的常态；生成后的 manifest 仍是显式的。

范围外：biohub-platform 的任何文件；`nonllis_worktree` 的 polyrepo 编排（P1）；`task.json.repos`（P1）；journal `Branch:` 多仓形态（P1）；Trellis 数据迁移脚本。
