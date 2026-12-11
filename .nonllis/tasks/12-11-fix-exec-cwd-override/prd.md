# 修复 makeExecFn 覆盖调用方 cwd：polyrepo 跨仓 git 查询全部失效

## Goal

让 `ExecFn` 适配器尊重调用方传入的 `cwd`，使 polyrepo 下所有跨仓 git 查询（journal 跨仓 oid、注入 `Repo:` 行、doctor `repos:` 段、`start` 记录的 branch）落在正确的仓上，并以适配器级回归测试锁死该契约。

## Requirements

### 背景（已确认事实，含复现证据）

- 根因：`extensions/nonllis/index.ts:80-82` 的 `makeExecFn` 返回 `(command, args, opts) => piExec(command, args, { ...opts, cwd })`，`cwd` 在展开之后 → **每次调用方的 `opts.cwd` 都被无条件覆盖成会话 cwd**。pi 侧靠 `opts.cwd` 生效（`exec(command,args,options) → execCommand(..., options?.cwd ?? 扩展加载 cwd, ...)`），所以调用方传的 dir ≠ 会话 cwd 时查询会跑到别的仓。
- 复现（`test/fixtures/polyrepo.ts` 临时夹具，frontend 仓真实提交 `ca3370a3`）：注入覆盖版适配器 → `Cannot resolve commit ca3370a3…: git show failed or commit not found in ., backend, frontend. Nothing was written.`；同一 Workspace 换真 exec → 成功。与 biohub-platform 的实报错逐字一致。
- 连带污染实测（frontend 切 `feat-toolbar` + 一个未跟踪文件）：

  | 查询 | 真 exec | 覆盖版适配器 |
  |---|---|---|
  | `branch(frontend)` | `feat-toolbar` | `main`（纪律根分支） |
  | `dirtyCount(frontend)` | 1 | 0 |
  | `worktreeListOf(frontend)` | 3 | 1 |

- 该行自 v0.1 起就存在（`git log -S "function makeExecFn"` → `d522833`），polyrepo（任务 12-11）引入跨仓目录参数后暴露为显性故障。

### R1 适配器修复（核心）

- `index.ts:80-82` 改为 `piExec(command, args, { ...opts, cwd: opts?.cwd ?? cwd })`：**per-call `cwd` 优先，缺省才回落会话 cwd**。保留回落是有意的——pi 自带回落用的是「扩展加载时」的 cwd，比工具调用现场的 `ctx.cwd` 旧。
- 不得改动 `git.ts` / `journal.ts` / `tasks.ts` / `workspace.ts` 任何查询逻辑或错误文案：契约是「适配器透传」，不是「各查询自己拼 `-C`」。

### R2 消除分叉适配器

- `index.ts:314-315` 的 worktree 临时适配器 `(command, args, opts) => pi.exec(command, args, opts)` 改为复用 `makeExecFn(pi.exec, ctx.cwd)`。`worktree.ts:87`（`git()` 包装）与 `worktree.ts:265`（hook 执行）均显式传 `cwd`，合并后语义不变，少一处「两套适配器语义不同」的坑。

### R3 回归测试（本任务的防复发重点）

- **适配器单测**：导出 `makeExecFn`，用假 `piExec` 捕获 `options`，断言 ①per-call `cwd` 优先；②`opts` 无 `cwd` 时回落会话 cwd；③`timeout` / `signal` 透传。
- **整链路回归**：`test/unit/index.test.ts` 用 fake `ExtensionAPI` 注册工具（`session_start` → `nonllis_journal.execute`），polyrepo 夹具里取 **frontend** 的 oid，断言 `ok === true` 且 `Git Commits` 表行带 ` @frontend`。理由：现有 `journal.test.ts:130-146` 的假 exec 只看 `args`、完全忽略 `cwd`，测不到适配器；`index.test.ts` 目前只覆盖 `findRoot` 与 init 参数，适配器零覆盖 —— 这正是本 bug 能长期潜伏的原因。
- 新增用例须在无 git 环境下可跳（沿用 `GIT_AVAILABLE` 守卫模式）。

### R4 spec 沉淀

- `.nonllis/spec/polyrepo.md` §journal 跨仓 oid（约 :201-203）补一条契约：`ExecFn` 适配器必须让调用方 `cwd` 优先，禁止在展开顺序上覆盖；polyrepo 的全部多仓查询依赖它。
- `.nonllis/spec/index.md` 的 Pre-Development Checklist 增一条检查项（改 git 查询 / 新增 exec 适配器时必读）。

## 范围外

- **不回填** biohub-platform 那条已手工修正的 journal 条目（修复后新条目自然带 ` @frontend`）。
- 不改 `resolveWorkspace` 的 `isLinked` 降级守卫（`workspace.ts:410-419`）掩盖的「worktree list 查错仓」问题：降级路径已使结果不显形，改动它属独立议题。
- 不动 `journal.ts` 的错误文案（`., backend, frontend` 的仓标签推导是上一任务刚验收的契约）。
- 不为「单仓子目录会话」单独设计行为：分析阶段曾推测 doctor 的 `git log --all -- <rel>` / `ls-files` pathspec 在子目录 cwd 下会解析错位而报假 anomaly，reviewer 复核证实**该症状不存在**——`tasks.ts:1482` 单仓分支的 cwd 用 `resolve(ws.repoRoot, row.label)`、`:1052` 用 `checkoutRoot`，本就不经会话 cwd，不受本 bug 影响。修复后行为与修复前一致，无需用例锁死。

## Acceptance Criteria

- [ ] `makeExecFn` 对 `git.ts` 的所有 `query` 调用都使用调用方 `cwd`：polyrepo 夹具中 frontend 仓的提交经 `nonllis_journal` 记录成功，`Git Commits` 行形如 `| <oid> | <subject> @frontend |`。
- [ ] 反向断言存在：把适配器写回旧覆盖语义时，新用例必须失败（用例本身断言的是真实链路，不是 mock 的形状）。
- [ ] polyrepo 夹具下 `branch(exec, frontend)` / `dirtyCount` / `worktreeListOf` 各自返回 frontend 仓的真值（分支名、脏文件数、worktree 条数），与 `fx.exec` 直查一致。
- [ ] `index.ts:315` 处不再存在独立适配器；`nonllis_worktree` 现有单测全绿。
- [ ] `npm test` 与 `npm run typecheck` 全绿；新增用例覆盖 R3 的 ①②③。
- [ ] `.nonllis/spec/polyrepo.md` 与 `spec/index.md` 的契约条目落地，且与本 prd 的 R1/R4 表述一致。

## Plan

1. 修 `index.ts:80-82` + 导出 `makeExecFn`；顺手把 `index.ts:314-315` 收敛为 `makeExecFn`。
2. 补适配器单测（R3① ）→ `npm test` 先跑通。
3. 补 `index.test.ts` 的 fake `ExtensionAPI` + polyrepo 整链路 journal 用例（R3②），用旧语义反向验证一次它确实会红。
4. 跑 `npm test` / `npm run typecheck`。
5. `nonllis-update-spec` 沉淀 R4。
6. nonllis-check → 提交 → journal。

## Decisions

- **`opts.cwd ?? cwd` 而非直接删掉覆盖**：pi 的回落 cwd 是扩展加载时的会话目录，工具调用现场的 `ctx.cwd` 更准；删掉覆盖会让「agent 中途切目录」的场景退化到旧目录。
- **测试落在适配器而非各业务函数**：缺陷位于被测函数之外的唯一注入点，`journal.test.ts` / `tasks.test.ts` 的假 exec 结构上不可能发现它；只在适配器层加断言才能形成闭环。
- **不写 design.md**：无对外接口/数据结构变更，仅注入层一行 + 测试 + spec 沉淀，不涉及 ≥3 模块取舍。
- **不顺手改 worktree 相关的降级守卫**：改动面会扩散到已验收的 polyrepo 契约，且当前不产生可见差异。
