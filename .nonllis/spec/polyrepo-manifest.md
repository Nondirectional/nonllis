---
applies-to:
  - extensions/nonllis/repos-config.ts
  - extensions/nonllis/init.ts
  - .nonllis/repos.json
  - test/unit/repos-config.test.ts
read-when: 改动 .nonllis/repos.json 的 schema、校验文案、或 nonllis_init 的 repos 参数
max-lines: 200
---

# polyrepo：Manifest 契约（`.nonllis/repos.json`）

> 从 `polyrepo.md` 拆出（任务 12-14-spec-layering）。母文件保留总览、Workspace、注入、任务目录、指针、doctor、journal 与错误矩阵；本文件只管 manifest 的 schema 与校验。

## Manifest：`.nonllis/repos.json`

声明样例（字段名即契约）：

```json
{
  "root": ".",
  "repos": [
    { "id": "backend",  "path": "backend",  "label": "后端" },
    { "id": "frontend", "path": "frontend", "label": "前端" }
  ],
  "lines": {
    "dir": "lines",
    "env": "NONLLIS_LINE",
    "repos": [{ "id": "backend", "path": "backend" }, { "id": "frontend", "path": "frontend" }]
  }
}
```

- `root` 可选：各仓 `path` 的基准（相对纪律根），缺省 `"."`。成员仓根 = `resolve(纪律根, root, path)`，合成后必须仍在纪律根之内（`root` 自己逃出纪律根同样拒绝）。样本里成员仓就在纪律根之下，所以写 `"."`。
- `repos` 非空数组；`id` 匹配 `^[a-z0-9-]+$` 且唯一；`label` 可选，缺省 = `id`。
- `path` 必须是相对纪律根的路径，规范化后**落在纪律根之内**（与 `worktree.json` 的 `root` 必须在外正好相反——成员仓路径逃到纪律根外等于声明了另一个平台）。
- `lines` 可选（没有 = 多仓但无线）；`lines.dir` 非空相对路径；`lines.env` 可选环境变量名；`lines.repos[].id` 必须引用已声明仓。
- 未知顶层字段、未知 `repos[i]` 字段：**忽略**（向前兼容）。

### 校验错误文案表（逐字契约，测试按子串断言；改文案前先改本表）

| 字段 | 规则 | 违反时错误文案（契约） |
|---|---|---|
| 顶层 | 必须是 JSON 对象 | `repos.json must be a JSON object` |
| `repos` | 非空数组 | `repos.json: "repos" must be a non-empty array` |
| `repos[i].id` | `^[a-z0-9-]+$`，唯一 | `repos.json: repos[<i>].id must match ^[a-z0-9-]+$` / `repos.json: duplicate repo id "<id>"` |
| `repos[i].path` | 非空、相对、规范化后**不在纪律根之外** | `repos.json: repos[<i>].path must resolve inside the discipline root` |
| `repos[i].label` | 可选字符串 | — |
| `root` | 可选相对路径（各仓 path 的基准），合成后的成员仓根必须仍在纪律根之内 | `repos.json: "root" must resolve inside the discipline root` |
| `lines.dir` | 非空相对路径 | `repos.json: "lines.dir" must be a non-empty relative path` |
| `lines.env` | 可选字符串（环境变量名） | — |
| `lines.repos` | 非空数组，`id` 必须引用已声明仓 | `repos.json: lines.repos[<i>].id "<id>" is not declared in repos` |
| 文件缺失 | `missing:true`（不是错误） | — |
| `root` 非字符串 / 空 / 绝对 / 含反斜杠 | 必须是非空相对路径 | `repos.json: "root" must be a non-empty relative path` |
| `lines` 非对象 | 必须是 JSON 对象 | `repos.json: "lines" must be an object` |
| `lines.repos` 缺失 / 非数组 / 空数组 | 必须是非空数组 | `repos.json: "lines.repos" must be a non-empty array` |
| `lines.repos[<i>].path` 缺失 / 非字符串 / 空 / 绝对 / 含反斜杠 | 必须是非空相对路径 | `repos.json: lines.repos[<i>].path must be a non-empty relative path` |
| `lines.dir` 规范化后落在纪律根之外 | 必须落在纪律根之内 | `repos.json: "lines.dir" must resolve inside the discipline root` |
| `lines.repos[<i>].path` 落在线目录之外 | 必须落在 `<lines.dir>/<line>` 之内 | `repos.json: lines.repos[<i>].path must resolve inside the line directory` |

父目录和子路径必须从同一个规范根解析。macOS 的 `/var` 可经符号链接指向 `/private/var`。用 `isInside(base, resolve(base, path))`，混用原始路径和 `realpath` 会把合法成员仓误判为越界。回归见 `test/unit/repos-config.test.ts`。

所有相对路径字段拒绝反斜杠（归入既有两类错误，不另设文案）；`lines.dir` 在校验期规范化为 posix 相对路径。

读盘入口 `loadReposConfig(disciplineRoot): ReposConfigResult`，与 `loadWorktreeConfig` 同形。缺文件时 `missing:true`，文案 `no .nonllis/repos.json in <disciplineRoot> (single-repo mode)`；JSON 损坏文案 `repos.json is not valid JSON: <msg>`。**解析失败不抛异常**，由调用方降级：注入里出 `[nonllis-warning]`，工具返回 `{ok:false, error}`。

### 启用方式

两种等价：① 手写 `.nonllis/repos.json`（schema 见上）；② `nonllis_init` 传 `repos`（可选 `lines`）参数，init 补缺（`label`→id、`lines.dir`→`"lines"`、`lines.repos`→全部成员仓、`lines.repos[i].path`→同 id 成员仓 path）后经 `validateReposConfig` 校验，写盘的是**规范化后的 manifest**。校验失败零写盘并透传文案；文件已存在则 skipped（不覆盖手改过的 manifest）。`nonllis_init` 不传 `repos` 时 AGENTS.md 托管块按盘上 `.nonllis/repos.json` 的形态重写（缺失/非法 → 单仓块），幂等重跑不降级。返回文本与托管块的 `Repos:` 行形态固定为 `<n> repo(s)`（不做单复数）。落地步骤见 `docs/polyrepo-rollout.md`。

## 相关文件

- 实现：`extensions/nonllis/repos-config.ts`（`loadReposConfig` / `validateReposConfig`）、`extensions/nonllis/init.ts`（`repos` 参数的补缺与写盘）
- 测试：`test/unit/repos-config.test.ts`（校验文案矩阵，逐字断言）、`test/unit/init.test.ts` 的 `polyrepo：repos 参数` 用例
- 落地步骤：`docs/polyrepo-rollout.md`
- 母文件：[`polyrepo.md`](./polyrepo.md)
