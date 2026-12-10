# worktree P2：`.nonllis/worktree.json` + `nonllis_worktree`

## Goal

把「一任务 = 一分支 = 一 worktree」的**创建 / 合流 / 回收 / 体检**收进 nonllis：
新增声明式配置 `.nonllis/worktree.json` 与工具 `nonllis_worktree`（`up` / `merge` / `down` / `status`），
项目只提供三段 hook 命令（可选），路径、分支、任务目录归属、守卫与诊断由 nonllis 负责。

前情：P0+P1 已交付双根解析、仓库级会话指针、`start` 收养、`archive`/`journal` 收口守卫、`nonllis_task status` doctor。
worktree 的「生」与「死」仍靠各项目手写脚本 + 数百行文档纪律（non-erp：`wt_*.py` 36KB + workflow 93 行 worktree 条款）。P2 把两端接上。

## Requirements

**R1 配置文件** `<repoRoot>/.nonllis/worktree.json`（主 checkout 一份，worktree 里只读同一份）：

```json
{
  "create": "nonllis | hook",
  "root": "../{repo}-wt/{slug}",
  "branch": "feat/{slug}",
  "hooks": {
    "up":    { "command": ["python3", "scripts/workflow/wt_up.py", "{slug}"], "timeout_seconds": 900 },
    "merge": { "command": ["python3", "scripts/workflow/wt_merge.py", "{slug}"] },
    "down":  { "command": ["python3", "scripts/workflow/wt_down.py", "{slug}"] }
  }
}
```

- 缺文件 → 工具可用但每个动作返回 `ok:false` + 「没有 .nonllis/worktree.json，创建方式见 <文档>」；不猜默认值静默建 worktree。
- JSON 非法 / `root` 非相对路径 / `command` 非非空字符串数组 / 未知 `create` → `ok:false` 并指出字段（不抛异常）。
- `root` 与 `branch` 支持占位符 `{repo}` `{slug}` `{task}` `{base}`；`root` 相对 `<repoRoot>`，规范化后必须落在 repoRoot **之外**（防止 worktree 建进自己的工作树里）。
- `{slug}` = 显式 `slug` 参数 → 否则任务名去掉前缀 `^\d{2}-\d{2}-`；仍不匹配 `^[a-z0-9][a-z0-9-]*$` 时报错要求传 `slug`（不猜）。

**R2 `up`**（仅主 checkout）：解析任务（`task` 参数 → 否则本会话指针）→ 校验任务目录在本 checkout →
渲染路径/分支 → 按 `create` 模式取得 worktree（`nonllis`：`git worktree add -b <branch> <path> <base>`；
`hook`：先跑 `hooks.up`，再核验 `git worktree list` 里 `<path>` 已存在且分支一致）→
把任务目录从本 checkout **rename** 到 worktree → 更新 `task.json.branch` → 清本会话指针 →
输出 worktree 绝对路径、分支、`cd` 指令、「在新会话里 `nonllis_task start` 收养」。

**R3 `merge`**（仅主 checkout）：定位 worktree（渲染路径 + `git worktree list` 核对分支）→
拒绝 task 非 `in_progress`、worktree 有未提交改动（`allow_dirty` 可放宽）、worktree 未注册 →
跑 `hooks.merge`（无则 `git merge --no-ff --no-edit <branch>`）→ 成功后核验任务目录已回到主 checkout（缺则报 anomaly 并给人工指令，不自动搬）→
把本会话指针指向该任务（checkout `.`）→ 输出「下一步在主 checkout `archive`」。

**R4 `down`**（仅主 checkout）：拒绝 task `in_progress`（主仓已归档则视为已收口，不拦；`force` 可放宽）、
worktree 有未提交改动（`force`；任务目录**整体未跟踪**时才忽略，一旦有跟踪文件，目录内新增/修改都算脏）、
worktree 里任务目录未提交（`git ls-files --error-unmatch` 失败，`force` 可放宽）；
未注册残留（hook 半装配）用 `force` 清目录 →
跑 `hooks.down`（无则 `git worktree remove <path>` + `git worktree prune`）→ 核验 worktree 已消失 → 输出残留物（分支是否还在、容器/端口归 hook 管）。
nonllis **不删分支、不碰归档目录**。

**R5 `status`**：输出四段 `config:` / `worktrees:` / `checks:` / `anomalies:`——
配置摘要（模式、路径模板、三段 hook 是否配置 + timeout）、每个 worktree（路径/分支/脏文件数/持有的任务目录）、
checks（branch 与 `task.json.branch` 是否一致/是否未记录、任务目录是否已提交、hook 命令首项是否可执行、同内容双副本=合流后未拆除）、
anomalies（路径缺失、未注册、内容不同的双副本、worktree 内存在会话指针文件）。

**R6 守卫与零写盘**：所有拒绝路径在写任何文件前返回；`up` 在 hook 失败后**不回滚**已创建的 worktree（保留现场 + 报告 + 给 `down` 指令），但也不搬任务目录（顺序：hook 成功后才搬）。

**R7 hook 契约**：argv 数组，不经 shell；每个元素渲染占位符；cwd = 主 checkout（`up` 成功后 nonllis 的搬迁在 worktree 内完成，不需要 hook 参与）；
`timeout_seconds` 默认 600；继承用户进程环境（不注入 `NONLLIS_*`，需要环境变量的项目请自行 `bash -c`）；
stdout/stderr 各截尾 4KB 回传；非 0 退出 → `ok:false` + 退出码 + 输出尾部。

**R8 任务目录归属**：`up` 搬迁（不复制，拒绝目标已存在）；`merge` 只核验不搬；`down` 前拒绝未提交的任务目录。
任何情况下不产生双副本（P1 的 doctor 已能检出，P2 负责不制造）。

**R9 分支记账**：`up` 成功后把 `task.json.branch` 写成新分支（原值为空 / `main` / 同值时写，其它值先拒绝并提示手工确认）。

**R10 文档**：`README.md`（工具表 + 约定）、`docs/design.md`（§3.7 工具、§5.5 hook 契约）、`workflow.md`（原则 6/7 覆盖收口与生命周期）、
`prompts/nonllis-start.md`（有 worktree.json 时提示走 `up`）、`skills/nonllis-before-dev/SKILL.md`（worktree 会话开工第一步）、
`.nonllis/spec/worktree.md`（配置 schema、hook 契约、失败矩阵）、`README.md`（工具表）。

## Acceptance Criteria

- **AC1 配置**：缺文件 / 坏 JSON / 坏 `create` / `root` 绝对路径 / `command` 空数组 各有可读错误，且不跑任何 hook、不写盘。
- **AC2 `up` 默认模式**（临时真 git 仓，无 hook）：worktree 出现在渲染路径、分支已建、任务目录**只**在 worktree（主 checkout 已无）、`task.json.branch` 已更新、本会话指针被清、输出含绝对路径与 `cd`。
- **AC3 `up` hook 模式**：假 hook 脚本替代 `git worktree add` 并写入标记文件；nonllis 核验通过后才搬任务目录，输出记录 hook 退出码；hook 失败时 worktree 未搬、任务目录仍在主 checkout、错误含退出码与输出尾部。
- **AC4 `up` 拒绝**（每条 `treeHash` 断言主 checkout 与 repoRoot 的 `.nonllis` 均未变）：在 worktree 内调用、路径已存在、分支已存在、任务目录不在本 checkout、任务目录已在别的 worktree。
- **AC5 `merge`**：默认路径 `git merge --no-ff --no-edit` 生效、任务目录回到主 checkout、本会话指针指向该任务；worktree 脏 → 拒绝且零写盘（`allow_dirty` 放行）；task 非 in_progress → 拒绝；任务目录未提交在分支上 → 拒绝且零写盘；主 checkout 有 `MERGE_HEAD` → 明确拒绝；hook 模式透传 `{slug}`。
- **AC6 `down`**：正常路径 worktree 目录消失、`git worktree list` 不再含它、分支仍在（默认模式）；task in_progress → 拒绝；worktree 内任务目录未提交 → 拒绝；`force` 放行；拒绝时零写盘。
- **AC7 `status`**：临时仓里手工制造各条状态（路径缺失、未注册、分支不符、任务目录未提交、同内容双副本、hook 命令缺失）各被正确归入 `checks:` / `anomalies:`；配置缺失时 `config:` 段说明且 `anomalies: none` 而不是崩溃。
- **AC8 回归**：P1 的 111 用例全绿；`npx tsc --noEmit` 干净；新用例 ≥ 25。
- **AC9 文档一致**：`README.md` / `docs/design.md` / `workflow.md` / `spec/worktree.md` / prompts 与实现逐条对得上（含「hook 失败不回滚」「不删分支」「无 env 注入」「任务目录已跟踪修改算脏」「down 认已归档」五条易踩点）。
- **AC10 表达力验证**：用临时仓 + 与 non-erp 同构的路径/分支/slug 约定（`../<repo>-wt/{slug}`、`feat/{slug}`、任务名 `12-10-*`、`create: "hook"`）构造夹具，验证配置能完整表达 non-erp 现状（不写 non-erp 仓库、不创建它名下的 worktree）。

## Plan

1. `extensions/nonllis/worktree-config.ts`：类型、解析、校验、占位符渲染（纯函数）+ `test/unit/worktree-config.test.ts`。
2. `extensions/nonllis/worktree.ts`：`runWorktreeAction(params, ws, packageRoot, exec)`，四动作 + 守卫 + hook 执行；`ExecFn` 增可选 `signal`。
3. `extensions/nonllis/index.ts`：注册 `nonllis_worktree`（description/promptSnippet/guidelines）；新增尊重显式 `cwd` 的 exec 适配器。
4. `test/unit/worktree.test.ts`：真 git 端到端（`create` 两模式、merge、down、status、拒绝矩阵、零写盘）。
5. 文档与 spec 同步；`npm test` + `npx tsc --noEmit` 全绿。

## Decisions

- **D1 `create` 两种模式**：`nonllis` 自己 `git worktree add`；`hook` 交给项目脚本（non-erp 的 `wt_up.py` 自己做 worktree add + slot/DB，不能重复建）。默认 `nonllis`。
- **D2 只用 argv 占位符，不注入环境变量**：`pi.exec` 的 `ExecOptions` 没有 `env`，假装支持会让项目踩空；需要环境变量时项目用 `bash -c`。
- **D3 `up` 搬目录而非复制**：复制是 P1 doctor 里「双副本」anomaly 的成因；rename 失败则报错并保留现场。
- **D4 `up` 成功后清本会话指针**：任务目录已不在本 checkout，留着只会下一轮变成 `Stale pointer cleared` 噪音；收养交给 worktree 侧新会话。
- **D5 `merge` 成功后把本会话指针指向该任务**：合流完成即回到主 checkout 收口，指针让 `archive` 立刻可用。
- **D6 `down` 不删分支、不动归档**：删分支是项目脚本的保险丝（`wt_down.py` 用 `git branch -d`），nonllis 重复一遍只会绕过项目策略。
- **D7 hook 失败不回滚 worktree**：`git worktree remove --force` 可能删掉 hook 已写入的数据；保留现场 + 报告 + 给 `down` 指令更安全，代价是可能留下半装配 worktree，由 `status` 报出。
- **D8 `status` 与 `nonllis_task status` 分工**：前者答「worktree 装配得对不对」，后者答「任务与指针在多个 checkout 间是否一致」；文档各给一句，不合并（合并后 prompt 面积与输出长度都过载）。

## Out of Scope

- non-erp 的 `wt_*.py` 改造与 `worktree.json` 落地（另仓任务；本任务只保证配置能表达它）。
- `push` / PR / 分支删除 / 跨仓库 worktree。
- 自动切换宿主 shell 的 cwd（pi 插件改不了用户终端；只输出 `cd` 指令）。
