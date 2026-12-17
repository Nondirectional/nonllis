# 并行窗口：借来的 active 指针不能当成自己的当前任务

## Goal

同一个 checkout 里并行开多个 pi 窗口时，任何一个窗口都不再把**别的窗口正在做的任务**当成"自己的当前任务"——注入不谎报 in_progress、写操作不默认落到别人的任务上。

## 现场（另一台机器 yt-dms 的实测反馈）

- 窗口 A（会话 S1）`start` 了 `12-12-yt-dms-print-permission`（in_progress，指针写在 `.nonllis/RUNTIME/sessions/S1.json`，并镜像到 `RUNTIME/active-task`）。
- 窗口 B（会话 S2）在同一个 checkout 里做 #616 的三个文件，**没有建 nonllis 任务**（所以 S2 没有会话文件）。
- 用户对窗口 B 的 agent 说"收尾 nonllis 当前任务"。窗口 B 的注入是 `Status: in_progress` + `Task: 12-12-yt-dms-print-permission`，看起来就是自己的任务；但它其实是窗口 A 的。于是 agent 停下来问用户："是要归档打印权限任务（那样会误归档别人正在做的任务），还是给 #616 建任务？"

## 已确认事实（本地复现，非推测）

- 读取链三级回退：会话文件 → repoRoot 镜像 `active-task` →（worktree 时）checkout 镜像（`extensions/nonllis/pointers.ts:152` `readOwnPointer`）。
  **新会话没有自己的会话文件时，会静默继承镜像里的任务**，注入层完全不知道该指针属于别的会话。
- 复现（临时目录，S1 会话文件 + 镜像，S2 无文件）：`buildStateSection` 对 S2 输出
  `Status: in_progress` / `Task: 12-12-yt-dms-print-permission (打印权限)` / `Next: Implementation allowed…`，
  没有任何"这是借来的"标记；`Others:` 行为空——`buildOthersLine` 把"自己正在做的任务名"排除了（`extensions/nonllis/context.ts:243`，判据是 `pointer.task === ownTask`），而在继承场景下"自己的任务名"本身就是别人的任务。
- 写操作默认目标都是 `params.name ?? active?.name`：`start`（`extensions/nonllis/tasks.ts:697`）、`finish`（`:822`）、`archive`（`:866`）。所以窗口 B 里 `archive` 不传 name 会直接归档窗口 A 的任务（in_progress 满足归档门禁）。
- 已有但不够的机制：`list` 会给别的会话的任务打 `(session xxxxxxxx)`（`actionList`，`tasks.ts:1076-1101`）；`start` 收养时打 `Note: also active in session …`。两者都只在显式调用时出现，默认注入与默认写目标仍然把借来的任务当成自己的。
- 会话文件不会自动回收：`finish` 写墓碑、`archive` 清指针，但窗口直接关掉会留下一条活指针。所以"另一个会话是否还活着"**无法只靠盘上状态判断**——不能用时间窗口做启发式（会让注入字节随钟走，破坏注入稳定性契约）。

## Requirements

1. **借来的指针要显式标注（注入）**：本会话没有会话文件、指针来自镜像、且有**别的会话文件**指向同一任务时，注入不得把它呈现为"自己的当前任务"。
   - `Status:` 必须是 `no_task`（不能让窗口 B 拿到 `in_progress` 的"Implementation allowed"面包屑）；
   - 另起一行说明该任务被谁持有、怎么接管（形如 `Borrowed: <task> (<status>, session <key8>) — run nonllis_task start <name> to adopt`）；
   - `Others:` 语义改为"非本会话拥有的任务"，借来的那条自然出现在其中，不重复。
2. **写操作默认目标只认自己**：`start` / `finish` / `archive` 不传 `name` 时，只允许落到本会话自己的会话指针上；指针是借来的就 `ok:false`，错误文案点名持有会话并要求显式 `name`。`current` 同理：借来时报 `No active task for this session` 并附持有者。
3. **接管是显式动作**：`start <name>` 收养借来的任务照旧可用（报告里点明另一会话也指向它，两窗口别同时改同一批文件）。
4. **不退化既有语义**：单窗口 / 无别人持有的镜像继承（旧格式遗留、`/new` 后没人持有）行为不变——没有别的会话文件指向它时仍按自己的任务读，`Others:`、注入字节对该状态保持不变；worktree 的 `start` 收养流程不受影响。
5. **文档同步**：`.nonllis/spec/worktree.md` 指针契约补"借来 / 自有"的口径与错误矩阵行；`prompts/nonllis-start.md` 与 `.nonllis/spec/index.md` 的检查项跟着改。

范围外：
- 不做跨窗口锁 / 文件级冲突检测；
- 不改 `RUNTIME/active-task` 镜像的写入口（它仍是人类可读的"仓库当前任务"提示）；
- 不引入任何基于 `updated_at` 时效判断的"活跃会话"启发式；
- 不管"没有 nonllis 任务却有脏文件"这种现场（注入不做 git 查询，见 `spec/worktree.md` 性能代价一条）。

## Acceptance Criteria

- [ ] 复现场景（S1 持任务、S2 无会话文件、镜像被 S1 写过）下，`buildStateSection` 对 S2 输出 `Status: no_task`，且含 `Borrowed: 12-12-yt-dms-print-permission` 一行（含 `session <S1 前 8 位>` 与 `nonllis_task start` 接管提示），不含 `Task:` 行与 `in_progress` 面包屑。
- [ ] 同一场景下 S2 调 `nonllis_task finish` / `archive`（不带 name）→ `ok:false`，错误文案含持有会话 key8 与"pass `name` explicitly"含义的指引；`current` 报 `No active task for this session` 并点名持有者。
- [ ] 接管路径可用：S2 调 `start <name>` → `Adopted <name>`，此后 S2 的注入变成 `Status: in_progress` + `Task:` 行（此时两边都指向同一任务，属显式确认后的已知态）。
- [ ] 无别人持有的镜像继承不退化：只有镜像、没有会话文件、没有其他会话 pointer（旧格式遗留）→ 注入与 `--` 现状**逐字节一致**（既有完整快照用例不改断言）。
- [ ] `Others:` 行：当 S1、S2 各有自己的任务时，两边注入都列对方任务（既有行为）；当 S2 借了 S1 的任务时，`Others:` 含 S1 那条且不重复出现。
- [ ] worktree 收养回归：主 checkout 会话持任务、worktree 会话 `start` 同一任务仍成功（既有用例全绿）。
- [ ] `npm test` 与 `npm run typecheck` 全绿；`task.json` / 指针文件格式无变化（不新增字段）。

## Plan

1. `pointers.ts`：暴露"该镜像任务是否被别的会话文件持有"的判定（读 `readAllPointers` 复用，不新增盘上格式）。
2. `tasks.ts`：`readActiveTask` 结果加"borrowed"语义（或新增轻量函数），三个写 action 的默认目标与 `current` 文案改用它。
3. `context.ts`：borrowed → `Status: no_task` + `Borrowed:` 行；`buildOthersLine` 的排除判据从"任务名"改成"本会话自有任务"。
4. 测试：`test/unit/context.test.ts` 加 borrowed 快照、`tasks.test.ts` 加三个写 action 的拒写与收养用例；既有 legacy 继承快照零改动。
5. 文档：`spec/worktree.md` + `prompts/nonllis-start.md` + `spec/index.md`。

## Decisions

- **"谁持有"只按盘上会话文件判定，不引入时效窗口**：任何 `sessions/*.json` 里 `task` 相同的指针即视为持有者。代价是死会话的指针会一直让任务处于"借来"状态（要显式 `start` 收养一次）；收益是注入字节只随盘变化，符合注入稳定性契约。
- **借来的任务按 `no_task` 处理，而不是继续 `in_progress` 但加提示**：提示不改面包屑，agent 仍会照着 `in_progress` 的 Next 去实现别人的任务。这是本次现场的直接教训。
