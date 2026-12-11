# design：polyrepo P2（init 感知 repos、落地清单、spec 沉淀）

> 输入：`prd.md`。manifest 的 schema、校验规则、文案全部沿用 P0 的 `.nonllis/spec/polyrepo.md` §Manifest 与 `repos-config.ts`，本文不重复。只定 P2 新引入的两个决策。

## 0. 一句话

init 是 manifest 的**生成器**，不是第二个校验器：参数 → 补缺 → `validateReposConfig` → 写规范化结果。

## 1. 模块与数据流

```
index.ts（nonllis_init schema：repos / lines 可选参数）
   └─→ init.ts runInit(cwd, packageRoot, options?)
          ├─ options.repos 缺省 → 既有路径（一字不改）
          └─ options.repos 存在 → buildManifestInput(options) → validateReposConfig(raw, cwd)
                 ├─ !ok → { ok:false, error }，磁盘零写（与 M6 同原则）
                 └─ ok   → pending 多一项 { .nonllis/repos.json, JSON.stringify(config, null, 2) + "\n" }
                           已存在 → skipped；否则随骨架一起原子写
```

- `init.ts` 只新增 import `validateReposConfig` 与类型 `ReposConfig`；`repos-config.ts` **不改**。
- `runInit` 的 `InitResult` 不变（`created` / `skipped` 列表自然包含 `repos.json`）；polyrepo 信息的展示由 `index.ts` 从参数推（它知道传了什么），不让 `InitResult` 长字段。

## 2. 决策 A：参数补缺（`buildManifestInput`）

init 参数允许比 manifest 更省：

| 参数省略项 | 补缺规则 |
|---|---|
| `repos[i].label` | 不补——`validateReposConfig` 会回填为 `id` |
| `lines` 整体 | 不生成 `lines` 段（多仓但无线） |
| `lines.dir` | 默认 `"lines"` |
| `lines.env` | 不生成该键（线只由 cwd 推断） |
| `lines.repos` | 默认 `repos.map(r => ({ id: r.id, path: r.path }))`——全部成员仓都在线内，子目录同名 |
| `lines.repos[i].path` | 回填为 `repos` 里同 id 的 `path`；找不到同 id → 不补，交给校验报 `is not declared in repos` |

补缺只做「缺省值」，不做校验——校验统一在 `validateReposConfig`，文案不复写。

## 3. 决策 B：AGENTS.md 托管块的 polyrepo 行

`BLOCK_CONTENT` 按 `options.repos` 是否存在分叉：

- 单仓：现有 5 行，一字不改。
- polyrepo：在 `- Journal:` 之前插一行
  `- Repos: .nonllis/repos.json — <n> repo(s); line from cwd under <lines.dir>/ or <lines.env>.`（无 `lines` 时只写前半句 `<n> repo(s).`）。

**upsert 规则**：既有逻辑是「找到完整 `NONLLIS:START…END` 块就整块替换」——polyrepo 行在块内，所以**已有块也会被正确替换**（整块换掉），不需要识别单行。风险：用户在块内手加过内容会被覆盖——这是既有契约（「块内是我们托管的区域」），不是 P2 新引入的。因此 prd R1 里「允许降级为只做首次创建」**不需要**，整块替换即可。

注意 `upsertManagedBlock` 当前是无参函数、用模块常量 `BLOCK_CONTENT`；改为 `upsertManagedBlock(original, blockContent)`，`runInit` 按分支传入。既有 init 用例断言的是单仓块文本，不变。

## 4. 返回文本（index.ts）

既有 4 行之后追加（仅 polyrepo）：
`Repos: .nonllis/repos.json — <n> repo(s)<, lines under <dir>>`
`created` / `skipped` 里会出现 `.nonllis/repos.json`，与既有行格式一致。

## 5. 零退化的护栏

- `runInit(cwd, pkg)` 不传第三参：`pending` 不含 `repos.json`，`BLOCK_CONTENT` 走单仓常量，`upsertManagedBlock` 收到的是同一字符串 → 字节不变。既有 9 条 init 用例不改一字。
- `validateReposConfig` 失败发生在**任何写盘之前**（放在 M6 的备料阶段，模板缺失与 manifest 非法同一道门）。

## 6. 测试

`init.test.ts` 追加 `describe("polyrepo：repos 参数")`：
1. 传完整 `repos` + `lines` → `created` 含 `.nonllis/repos.json`，文件内容 `toEqual` `JSON.stringify(DEFAULT_REPOS_JSON 形态, null, 2) + "\n"`（`label` 保留、`lines.repos` 两条）。
2. `lines` 省略 → manifest 无 `lines` 键。
3. `lines` 只有 `{}` → `dir` 补 `"lines"`，`repos` 补全部成员仓，`path` 回填。
4. 非法参数（`id` 大写 / `lines.repos` 引用未声明 id）→ `ok:false`，文案与 `repos-config.test.ts` 一致，**`.nonllis/` 目录不存在**（零写盘：`existsSync(join(root, ".nonllis")) === false`）。
5. 幂等：先传 `repos` 跑一次，再跑一次 → `repos.json` 在 `skipped`，文件字节不变。
6. 不传 `repos` → 不创建 `repos.json`；AGENTS.md 块与既有单仓用例字节一致（复用既有期望字符串）。
7. 夹具端到端（`GIT_AVAILABLE` 守卫）：`makePolyrepo(tmp, { withReposJson: false })` → `runInit(fx.platform, pkg, { repos: … })` → `loadReposConfig(fx.platform)` `ok:true` 且 `config` 与手写 manifest 的 `config` 深相等 → `resolvePolyWorkspace` 在 `lines/hy/backend` 下 `line === "hy"`、`repos` 长度 2。

## 7. 偏差与取舍

- 不让 `runInit` 探测 biohub-platform 式结构：探测会扫到 `lines/**` 的 `.git` 文件；显式参数是唯一入口（P0 D1）。
- `repos.json` 已存在时 skipped：用户手改过的 manifest 不被工具静默重置。
- 2.2（journal `Branch:` 多仓）推到 P1：依赖 `task.json.repos`。
