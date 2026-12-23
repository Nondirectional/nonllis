---
applies-to:
  - extensions/nonllis/close.ts
  - extensions/nonllis/close-evidence.ts
  - extensions/nonllis/index.ts
  - extensions/nonllis/runtime.ts
  - codex/session.ts
  - test/unit/index.test.ts
  - extensions/nonllis/git.ts
  - extensions/nonllis/workspace.ts
  - extensions/nonllis/tasks.ts
  - extensions/nonllis/worktree.ts
  - extensions/nonllis/journal.ts
read-when: 改动任何 git 查询、新增 exec 调用点、或改动 makeExecFn / 其他 exec 适配器
max-lines: 120
---

# ExecFn 适配器契约（index.ts `makeExecFn`）

> 从 `polyrepo.md` 拆出（任务 12-14-spec-layering）。它是所有跨仓 git 查询的单一注入点，被 `git.ts` / `workspace.ts` / `tasks.ts` / `worktree.ts` / `journal.ts` 共用，所以单独成文件——不这么做，改 `git.ts` 的人得读完 300 行 polyrepo 才能找到这 20 行。

## ExecFn 适配器契约（index.ts `makeExecFn`）
task 12-11-fix-exec-cwd-override 的教训。上面「逐仓尝试」与注入 `Repo:` 行、doctor `repos:` 段、`start` 记录的 branch 全部依赖同一件事：**`exec` 真的在调用方指定的目录里跑**。pi 在 `index.ts` 的 `makeExecFn` 包装 `pi.exec`，Codex 在 `codex/session.ts` 的 `makeExec` 包装 Node `execFile`。两端遵守同一契约。

- **per-call `cwd` 优先**：调用方传了 `opts.cwd` 就用它的，这是指令不是建议；
- 没传才回落到**会话 cwd**（`ctx.cwd`）。不要交给 pi 自己兜底——pi 的缺省是**扩展加载时**的目录，比工具调用现场的 `ctx.cwd` 旧；
- `timeout` / `signal` 原样透传。

```ts
// Wrong：cwd 放在 ...opts 之后 → 调用方每次传的目录都被覆盖成会话 cwd
//   → polyrepo 里所有 git show 都在纪律根跑，成员仓的 oid 永远 "not found in ., backend, frontend"
//   → 注入 Repo: 行 / doctor repos: 段 / start 写进 task.json 的 branch 全是会话 cwd 所在仓的值（静默错）
return (command, args, opts) => piExec(command, args, { ...opts, cwd });

// Correct：展开顺序就是契约
return (command, args, opts) => piExec(command, args, { ...opts, cwd: opts?.cwd ?? cwd });
```

**所有 `exec(` 调用点必须显式传 `cwd`**（`git.ts` 的 `query`、`workspace.ts` / `tasks.ts` / `worktree.ts` 的直接调用均如此），不依赖回落；回落只给未来新增的、确实以会话目录为语义的调用留口。

**测试纪律**：业务单测里把 `fx.exec` 直接喂给 `runJournal` / `runTaskAction` 时，适配器被绕过——它能全绿而真实链路是坏的（这正是本 bug 潜伏一个任务周期的方式）。改动 `makeExecFn` 或新增 exec 适配器时，必须在 `test/unit/index.test.ts` 用 mock `ExtensionAPI` 走一遍 `session_start → tool.execute` 的整链路（现有 polyrepo journal 用例即为锚点），并把 pi.exec 收到的 `cwd` 记下来断言落在成员仓。

## 相关文件

- 实现：`extensions/nonllis/index.ts` 的 `makeExecFn`；类型定义 `extensions/nonllis/git.ts` 的 `ExecFn`
- 测试：`test/unit/index.test.ts`（mock `ExtensionAPI` 走 `session_start → tool.execute` 整链路）
- 母文件：[`polyrepo.md`](./polyrepo.md)
