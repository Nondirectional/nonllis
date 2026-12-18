# polyrepo 落地清单：在 biohub-platform 启用 nonllis

> **读者**：第一次在 `~/Projects/biohub-platform` 上启用 nonllis polyrepo 的人（通常就是你自己）。
> **本清单是手动步骤，任何 nonllis 任务、子代理、脚本不得代为执行**——首次启用必须由用户亲手完成（红线详见第 6 节）。
> 行形态与字段的契约事实源是 `.nonllis/spec/polyrepo.md`；本文与 spec 冲突时以 spec 为准。

按 1 → 3 做完即启用完成；第 4 节可选；出问题走第 5 节回滚。

## 1. 启用前留底

在根仓根目录（纪律根 `~/Projects/biohub-platform`）执行，输出各存一份留档：

```bash
git -C backend worktree list
git -C frontend worktree list
git status
```

留底是为了对比「启用后有没有意外改动」：启用本身只新增 `.nonllis/` 下的文件，不碰任何仓的 git 状态。启用后根仓 `git status` 预期内只多出一批未跟踪的 `.nonllis/` 文件；成员仓的 worktree 列表不应有任何变化。有出入就按第 5 节回滚再排查。

## 2. 启用

在根仓根目录开 pi，调用工具 `nonllis_init` 并传入 `repos` 参数（可把下面整段 JSON 粘给模型让它照调）：

```json
{
  "repos": [
    { "id": "backend", "path": "backend", "label": "后端" },
    { "id": "frontend", "path": "frontend", "label": "前端" }
  ],
  "lines": { "dir": "lines", "env": "NONLLIS_LINE", "repos": [{ "id": "backend", "path": "backend" }, { "id": "frontend", "path": "frontend" }] }
}
```

说明：

- `lines.repos` 与 `label` 都可省略（init 会补缺）：`lines.repos` 省略 = 全部成员仓都在线内；`label` 省略 = 用 id。上面样例按**显式写全**给出。
- 生成的 `.nonllis/repos.json` 是**规范化后**的形态（缺省字段已补显式值），与手写等价；手写时 schema 与校验规则见 `.nonllis/spec/polyrepo.md` §Manifest。
- 参数不合法（如 `id` 重复、`path` 逃出纪律根）→ 返回 `ok:false` 并透传校验文案，**磁盘一个字节不动**。
- `.nonllis/repos.json` 已存在 → 列入 skipped 不覆盖（幂等；手改过的 manifest 不会被静默重置）。
- 成功标志：返回文本追加一行 `Repos: .nonllis/repos.json — 2 repo(s), lines under lines`；`AGENTS.md` 的 NONLLIS 托管块在 polyrepo 下多一行 `Repos: …`。之后再跑 `nonllis_init`（无论传不传 `repos`）都是幂等的：已有文件不覆盖，托管块按盘上 manifest 重写。

## 3. 验证

**线内会话**：在 `lines/<line>/backend` 下开会话（样例用线 `hy`）：

```bash
cd ~/Projects/biohub-platform/lines/hy/backend && pi
```

首轮注入应含（行形态逐字来自 spec §注入契约；分支与 dirty 数是样例值，以实测为准）：

```
Checkout: main
Line: hy (from cwd)
Repo backend: DMS/HY/main | dirty: 20 paths
Repo frontend: dev/stand-alone-obio | dirty: 5 paths
Journal: …
Spec index: .nonllis/spec/index.md
Spec layers: .nonllis/spec/shared/** → .nonllis/spec/lines/hy/**
Workflow: package default
```

核对点：`Line:` 行存在且来源是 `(from cwd)`；`backend` / `frontend` 各有一行 `Repo <id>:`（替代单仓的 `Branch:` 行）；`Spec layers:` 行仅在 `.nonllis/spec/lines/<line>/` 存在时出现。

**doctor `repos:` 段**：同一会话里跑 `nonllis_task` 的 `status`（doctor），`checkouts:` 段之后应出现（`*` 标 cwd 所在的检出）：

```
repos:
  backend  DMS/<LINE>/main  6 worktrees  *lines/hy/backend
  frontend dev/stand-alone-<x>  6 worktrees
```

**纪律根会话对比**：在根仓根目录再开一个会话，`Line:` 行应为无线形态（此时各成员仓视图回主检出，`Repo:` 行仍列出两仓）：

```
Line: (none — all lines' tasks are operable; starting one adopts its line; use nonllis_line use to select one)
```

## 4. 可选迁移：Trellis 旧任务

想保留的旧任务，把 `.trellis/tasks/lines/<line>/<task>/` **整目录拷贝（不是移动）**到 `.nonllis/tasks/lines/<line>/`：

```bash
cp -R .trellis/tasks/lines/<line>/<task> .nonllis/tasks/lines/<line>/
```

- `task.json` 除 `status` 外的缺字段补默认值（`status` 必须是 `planning` / `in_progress` / `completed` 之一，readTaskJson 已按此校验）；但 Trellis 的 `task.json` 字段更多，拷过来后建议用 `nonllis_task status` 看一眼是否被报 broken。
- `.trellis/` 本身**不动、不删、不引用**：nonllis 不读它，拷贝对两边都是无破坏的。

## 5. 回滚

- **总回滚点：删 `.nonllis/repos.json` 即回单仓模式**——注入回到单仓 `Branch:` 行、任务查找回到 `tasks/` 平铺、线推断关闭。
- `tasks/lines/` 下的任务目录在单仓模式下会被 `list` / `status` 当作 broken（一级目录 `lines` 没有 `task.json`）——接受，或把它们移出 `tasks/`。
- journal 里已写的条目不受影响。

## 6. 红线

- **任何 nonllis 任务、子代理、脚本不得代为执行以上步骤**；首次启用由用户手动做。
- 启用后第一次会话**不要让代理跑 `nonllis_worktree`**：P0 不含编排，它在 polyrepo 下仍操作根仓。

## 7. 已知限制

- **P0 不含编排**：`nonllis_worktree up` 会开**根仓**的 worktree，不是成员仓的（成员仓营地属 P1）。
- journal 的 `Branch:` 行只记**第一个成员仓**的分支（`start` 写入 `task.json` 顶层 `branch` 的那个值）。
- 在当前会话里通过 `nonllis_line use` 设定默认线，`clear` 恢复环境变量或目录推断。单个任务可用 `nonllis_task create` 的 `line` 参数。两种方式都保留宿主 cwd，操作成员仓前用 `nonllis_line current` 核对路径。

## 操作建议

- 派发 worker 时在 `Active task:` 首行后加 `Code root: <纪律根>/lines/<line>/<repoId>`；成员仓行带 `(main checkout fallback)` 时改用主检出路径。

## 后续

- **P1（编排，hook 驱动）**：`nonllis_worktree` 的 polyrepo 语义与 `task.json.repos` 绑定。它需要 biohub-platform 侧一个薄适配脚本把现有 `twt.sh` 接进来——这属于 biohub-platform 仓库自己的任务，单独决策，不在 nonllis 包内做。
