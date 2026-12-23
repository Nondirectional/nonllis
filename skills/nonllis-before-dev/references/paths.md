# 路径与场景特例

仅在命中对应场景时读本文件。

## 任务根与代码根（单仓 / worktree）

- 任务根不在本会话 checkout 时（注入 `Task:` 带 `(in worktree …)`，或有 `Code root:` 行）：单仓从 `<Code root>` 所在 checkout 的 `.nonllis/tasks/<name>/` 读，polyrepo 任务目录恒在纪律根，都用绝对路径。
- 单仓（无成员仓配置）且有 `Code root:` 行时，spec 是分支作用域、权威副本在任务根 checkout：index 与命中的 spec 都从 `<Code root>/.nonllis/spec/...` 读，不要用相对 cwd 的副本（那是主 checkout 的 main 分支）。polyrepo 的 spec 恒在纪律根，不受 `Code root:` 影响。
- 主仓会话持有 worktree 任务（`Checkout: main` + `Code root:` 行）：文件操作一律用 `Code root` 下绝对路径，git 用 `git -C <Code root>`。本会话 cwd 就在 worktree 里（`Checkout:` 不是 `main`）时，`archive` / `journal` 会被工具拒绝——那是仓库级动作，回主 checkout 执行。

## polyrepo 分层

按本轮 `Customer line:` 读共享层与对应线层规范（无客户线只读共享层，目录不存在跳过）。`lines/<line>/index.md` 是本线业务契约，`shared/index.md` 是通用规范（编码规范、思维 guide、平台脚本手册）。两层是分工、无先后或优先级。`lines/<line>/` 里没有的契约就是本线没有，不要用别的线的 spec 推断本线行为。平铺的 `spec/*.md` 是 legacy，仍按路由表读，新内容不再往那里写。任务目录以本轮实际路径为准，以本轮客户线和 `Dispatch paths:` 成员仓绝对路径为准，任务树优先于常驻线检出。遇到 `main checkout fallback` 先核实检出，不能按仓名猜路径或直接改主检出。

## worktree 生命周期

有 `.nonllis/worktree.json` 时，主检出用 `nonllis_worktree up` 创建，在当前会话用 `nonllis_task start` 确认。合并和拆除用 `nonllis_worktree merge` 与 `nonllis_worktree down`。各检出均可用 `nonllis_worktree status` 查装配，用 `nonllis_task status` 查任务与指针。

- 单仓的 `up` 搬移任务目录并更新会话指针。新任务目录留到任务分支首次提交，提前在基线提交会产生副本并阻止 `up`。跟踪后的新增和修改都算脏，`merge` 和 `down` 会拦。
- 多仓配置 `members` 时，任务目录和指针留在纪律根。按注入的绝对路径在成员任务树提交代码，合并时逐仓合入对应客户线检出。

## 纯文档落档

只碰 `skills/` / `prompts/` / `docs/` / `.nonllis/spec/` 的改动没有可执行面，按 `workflow.md` 的 Task tiers 落 `normal`（`large` 要求跨**可执行**层、含 `extensions/`）。开启派发时跨层文档改动**仍命中 reviewer 阈值**（文档接缝真会漏：T1 漏过 `design.md` §6）。
