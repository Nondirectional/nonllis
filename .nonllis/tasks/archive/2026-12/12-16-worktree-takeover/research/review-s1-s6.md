# 评审报告：12-16-worktree-takeover S1–S6 实现 diff

> 说明：任务要求写到 `.nonllis/tasks/12-16-worktree-takeover/research/review-s1-s6.md`，但 `research/` 目录不存在，而评审约束是**只读、不创建文件**，因此未落盘；完整报告即本正文，主会话可直接存档。

## 结论：**需修后合**

无阻断（blocker）级缺陷：核心编排顺序正确、守卫先于写盘、`create:"hook"` 逐字节不变、533 用例全绿、`tsc` 通过。但有 5 条 should-fix 是**可复现的契约偏离**（设计文档明文规定的运行期报错变成了静默放行、未捕获异常、跨线 spec 污染、性能护栏超限、polyrepo 零写盘无测试护栏），建议在 S7 更新 spec 前先修掉，否则 spec 会把错误行为写成契约。

---

## 问题清单

### 阻断（blocker）
未发现。

### 应修（should-fix）

**S1. 运行期占位符字面量泄漏，`up` 仍报 `ok:true` 并写状态文件**
- `extensions/nonllis/worktree-config.ts:111-116`（`renderTemplate` 对 `undefined` 原样保留）+ `extensions/nonllis/worktree.ts:467-469`（`provisionUp` 直接 `renderTemplate(step.command)`）+ `:585`（`stateVars` 只有 `repo/slug/task/base/branch/root`）
- design §2 占位符表明文：「`{line}` 单仓 / 无线任务渲染 → 运行期报错（不产出字面量路径）」「`{slot}` 无 `slots` 配置时渲染 → 报错」「`{project}` 未配则报错」。实测（真 git 临时仓）：单仓 `steps.up.command: ["bash","-c","echo slot={slot} project={project} line={line} > {root}/leak.txt"]`，不配 `slots` → `up` 返回 `ok:true`，`leak.txt` 内容为 `"slot={slot} project={project} line={line}\n"`，状态文件照常写出。
- 这与 `worktree-config.ts:8` 自述「未知占位符直接报错：`{slugx}` 这类拼写错误会渲染成一个真实路径，事后很难发现」自相矛盾——`{slot}` 在没配 `slots` 时正是这种情况（docker compose project 名变成字面量 `{project}`）。
- 建议：在 `provisionUp` / `runSteps` / `renderEnvFiles` 的 `renderTemplate` 之后加一道 `unknownPlaceholders(rendered, portNames)` 复核（校验期用 sample vars 过了，运行期用真实 vars 再查一次），命中即 `ok:false`：`placeholder {slot} has no value: configure "slots" in worktree.json`。或者给 `renderTemplate` 加 `strict` 模式。

**S2. `allocateSlot` 端口越界抛未捕获 `RangeError`，违反「不抛异常」契约**
- `extensions/nonllis/provision.ts:201`（`server.listen({ port, ... })` 无 try/catch）+ `extensions/nonllis/worktree-config.ts:250`（`checkSlots` 只查 `value < 1`，无上限）
- 实测：`ports: { x: 65535 }, range: [1, 2]` → slot 2 时 `x=65537`，`net.Server.listen` **同步抛** `ERR_SOCKET_BAD_PORT`（Node 对越界端口是 throw 不是 emit error），`allocateSlot` 抛出，`actionUp` → `runWorktreeAction` 无兜底，异常冒到工具层。此时 `git worktree add` 已经执行，worktree 残留且任务目录未搬，但模型拿到的是异常栈而不是「worktree 保留现场、down force 清理」的恢复指引。
- 建议（两处都补）：① `checkSlots` 加 `slots.ports[name] + range[1] <= 65535` 校验（文案：`"slots.ports" base + "slots.range"[1] must stay below 65536`）；② `probePortFree` 用 `try { server.listen(...) } catch { resolvePromise(false) }` 兜底。

**S3. polyrepo 下 `Specs to read:` 不按线过滤，会路由到其他线的 spec**
- `extensions/nonllis/spec-routing.ts:89`（`loadSpecMetas` 递归扫整个 `.nonllis/spec/`）+ `extensions/nonllis/index.ts:145-146`（spec 根恒取 `ws.checkoutRoot/.nonllis/spec`，不传 `ws.line`）
- `polyrepo-spec-layers.md:41-43`：「线会话：两层各读各的（`lines/<line>/` + `shared/`）」「未定线会话：只有 `shared/` 可路由」。当前实现把 `lines/yt/**/*.md` 也列进 hy 线会话，且未定线会话也会命中线 spec。
- 建议：`loadSpecMetas(specRoot, line: string | null | undefined)`——`line` 为字符串时只收 `shared/**` 与 `lines/<line>/**`；`line === null` 只收 `shared/**`；`undefined`（单仓）全收。`collectInjectionExtras` 传 `ws.line`。补 3 条用例（有线 / 未定线 / 单仓）。

**S4. 注入路径 git 调用数超出 design 性能护栏**
- `extensions/nonllis/spec-routing.ts:184-200`（`refExists` 对每候选试 `refs/heads/` + `refs/remotes/` 两次；`bases()` 给 4 个候选 → 最坏 8 次）+ `:222-236`（status 1 次 + diff 1 次）
- design §5.3「单根最多 2 条 git 调用」；实际单根最坏 10 次，polyrepo 3 根最坏 30 次进程 spawn，**每轮 `before_agent_start` 都跑**（`index.ts:499`）。典型命中首个候选时 3 次/根，但「全部候选不存在」（刚 init、或 `worktree_bases` 指向已删分支 + 分支叫 `trunk`）会走到最坏。
- 建议：候选用一次 `git for-each-ref --format=%(refname) refs/heads/<b1> refs/heads/<b2> ... refs/remotes/<b1> ...` 批量验证（一次调用），或者 `git rev-parse --verify -q <b1> -- <b2> -- ...` 失败后再退化为逐个（只在失败时才多调）。同时在 spec 里把护栏数字改成实测口径。

**S5. polyrepo 动作没有零写盘断言护栏**
- `test/unit/worktree-poly.test.ts` 全文无 `treeHash`；对照 `test/unit/worktree.test.ts:151-170, 312-346` 的既有约定（`worktree.md` §错误矩阵「零写盘」+ 文件头约束 1「测试用整棵 .nonllis 的哈希断言」）
- 具体缺口：`actionPolyUp` 守卫段 `worktree.ts:1275`（`rmSync(member.worktree)` 在「守卫（全部在写盘之前）」注释之内执行）——它删的是 force 放行的空目录，语义上可接受，但没有测试钉住「非 force 时零写盘」；`planPoly` 的 6 条拒绝路径（无 repos.json / 无线 / 成员未声明 / 线检出缺失 / detached / 分支已存在）也没有一条断言 `.nonllis` 哈希不变。
- 建议：给 `worktree-poly.test.ts` 复制 `treeHash`，对「up 守卫：已绑定 / 无线 / 成员仓未声明」用例加 `before/after` 哈希断言（含纪律根 `.nonllis` 与 `RUNTIME/worktrees/` 不存在）。

### 建议（nit）

**N1. `retireBranch` 的 `upstream` 用重算的 `plan.base` 而非 up 时记录的基底** — `worktree.ts:1059, 930`
- 已核对，**无误删路径**：`plan.base` = 调用时主检出当前分支，与内建 merge 的合流目标（`:816-825` 合入当前分支）同源；主检出切到别处再 down 时 `is-ancestor` 为 false → 保守保留。真 git 验证：`feat/x` 合入 `other` 后 `is-ancestor feat/x main` = 1、`is-ancestor feat/x other` = 0，方向正确。
- 偏差：up 时 base=`main`、用户切到 `release` 后 down（未 merge），文案写 `not merged into release`，但任务分支是从 main 派生的——应优先用状态文件里记录的 up 基底（状态文件目前没存 `base`，可加一个可选字段），回退到 `plan.base`。hook 模式不受影响（不删分支）。

**N2. `applied` 与 `effective` 构造顺序不一致** — `provision.ts:413-419` vs `:307-314`
- `applied`（进 up 返回的 `Env: ... (...)` 括号与状态文件）是 set 先 inherit 后；`effective`（决定追加顺序）是 inherit 先 set 后。写盘文本没问题，但 `worktree.test.ts:935` 与 `:941` 两处断言是两套顺序，读者会困惑。统一成 inherit 先 set 后（与 design §3.2 步骤 3「生效键值 = set + inherit」的覆盖语义一致即可，二选一都行）。

**N3. `linesDir` 缺省硬编码 `"lines"` 而非报错** — `worktree.ts:1175`
- `repos.json` 的 `lines` 段是可选的（`repos-config.ts:48`）。多仓无线项目配了 `members` 时，`planPoly` 静默回退到 `lines/` 目录，最终在 `line checkout missing: .../lines/<line>/backend — ... (scripts/line.sh add <line>)` 处失败，文案指向不存在的脚本。建议 `manifest.config.lines === undefined` 时直接 `ok:false`: `.nonllis/repos.json has no "lines" section; polyrepo task trees need line checkouts`。顺带把 `scripts/line.sh` 这个项目脚本名从通用错误文案里去掉（spec 第 1 条「不猜项目语义」）。

**N4. `task.json.line` 未过线名白名单** — `worktree.ts:1162, 1165`
- `readTaskJson` 读到的 `line` 直接用；路径推导的正则 `[^\\/]+` 比 `workspace.ts:193` 的 `LINE_NAME_RE = /^[A-Za-z0-9._-]+$/` 宽。line 随后拼进 `resolve(ws.checkoutRoot, linesDir, line, repo.path)`（`:1193`）。task.json 是 nonllis 自己写的，正常路径安全；手改 `line: "../../x"` 会逃出 lines 目录。建议两处都套 `isValidLineName`（已是 `workspace.ts` 导出）。

**N5. 三套 `worktree_path` 安全判定** — `index.ts:132-136` / `provision.ts:safeRelativePath` / `context.ts:safeWorktreePath`
- design §4.4 说「复用 safeWorktreePath 语义」；`provision.ts` 已导出 `safeRelativePath` 却没被 `index.ts` 用。三处逻辑目前等价（相对 / 无 `..` / 无反斜杠 / 无控制字符），但 `index.ts` 的版本少了控制字符检查。建议 `index.ts` 改用 `safeRelativePath`，`context.ts` 的那份也迁过去并删重复。

**N6. `actionPolyMerge` 部分失败重跑时文案误报** — `worktree.ts:1425-1441`
- backend 合入成功、frontend 冲突 → abort + `ok:false` + reports 带 `Merged ...(backend)`，策略合理（跨仓无法原子回滚，`reset --hard` 风险更大，design §4.4 也如此定）。但重跑时 backend 的 `merge --no-ff` 返回 `Already up to date`（exit 0），仍 push `Merged ... (backend)`。建议检查 stdout 含 `Already up to date` 时改写为 `Already merged ... (idempotent)`。

**N7. 测试断言镜像** — 已核对，**无问题**
- `worktree.test.ts:941` 断言的是写盘文件内容而非函数返回值；`worktree-poly.test.ts` 断言的是 `git worktree list` porcelain、task.json 落盘值、状态文件 JSON；`index.test.ts` 用真 git 分别构造已提交 / 未提交改动验证两条采集路径。未发现「测试通过但实现错了」的镜像断言。

**N8. 注释规范** — 已核对，**无新增违规**
- 任务给的 grep 命中 20 行，全部是 `context.ts` / `index.ts` 改造前就有的裸 `design.md §N`（存量豁免，「遇改则改」）。本次 diff 新增行 + 两个新文件宽口径扫描（含 `prd R`、`（任务`、`12-xx-`、`R[1-6]`）零命中。新注释普遍回答了「为什么」（如 `provision.ts:9-12`、`worktree.ts:857-863` 讲为什么不用 `-d` 退出码、`:1057-1058` 讲为什么 `--force`）。`code-comments.md` 的 `applies-to` 列表还需加上两个新文件 `provision.ts`、`spec-routing.ts`（S7 顺手）。

**N9. `probePortFree` 平台行为** — 已核对，**无问题**
- Linux 实测：他处绑 `0.0.0.0` 或 `[::]` 时 `127.0.0.1` 独占 bind 均报 `EADDRINUSE`（dual-stack）；`EACCES`（特权端口）保守视为占用是正确方向（失败关闭）。macOS 10.14+ 普通用户可绑特权端口，`exclusive:true` 在 macOS/Linux 语义一致（Node 文档：仅 Windows 下 `exclusive` 才半共享）。唯一缺口是 S2 的越界同步抛。

**N10. `globToRegExp`** — 已核对，**无问题**
- 实测编译：`docs/**/*.md` → `^docs\/(?:[^/]+\/)*[^/]*\.md$`（零或多层）；`src/**/x.ts` 同样正确；`x[1].ts` 不含 `*` 走字面量等值比较（`:139`），不会被当正则字符类；`[^A-Za-z0-9/_-]` 转义覆盖 `.` `+` `{` `(` 等全部正则元字符。三连星 `**/**/**/` 编译成三段 `(?:[^/]+/)*`，无灾难性回溯（每段互斥、无嵌套量词）。

---

## 验证复核

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vitest run` | **18 files / 533 tests 全绿**（实现者报 530，差 3 条；`worktree.test.ts` 50、`worktree-poly.test.ts` 8、`provision.test.ts` 20、`spec-routing.test.ts` 9） |
| 注释规范 grep（任务给的命令） | 20 行命中，全为存量 `context.ts` / `index.ts` 裸 `design.md §N`，本次 diff 未触碰 |
| 新增行 / 新文件宽口径扫描 | 零命中 |
| 探针：真 git 临时仓（`retireBranch` is-ancestor 方向） | `feat/x` 合入 `other` 后：`→main` exit 1、`→other` exit 0，方向正确 |
| 探针：真 git 临时仓（单仓 `{slot}`/`{project}`/`{line}` 字面量泄漏） | **复现 S1**：`up` ok:true，`leak.txt` = `"slot={slot} project={project} line={line}\n"` |
| 探针：`allocateSlot({ports:{x:65535},range:[1,2]})` | **复现 S2**：抛 `ERR_SOCKET_BAD_PORT`，未被捕获 |
| 探针：`globToRegExp` 10 组输入 + `renderEnvText` 8 组边界（CRLF / 无尾随换行 / 空模板 / 行内注释） | 全部符合预期 |
| 探针：`net` 端口探测（0.0.0.0 / `[::]` 监听、特权端口） | 均正确报 EADDRINUSE / EACCES |

探针文件均已删除，未留痕。

---

## 逐项验收

- [x] `worktree.json` 校验矩阵单测（互斥 / 未知占位符含 `{port.x}` / polyrepo root 放行 / env 穿越拒绝 / step cwd 逃逸）— `worktree-config.test.ts:213-399`，五类都有；缺口：`slots.ports` 上限（见 S2）
- [x] 声明式 up/merge/down 真 git 端到端（slot 三源 / env set·inherit·目标存在拒 / 步骤失败即停 / 分支保险丝三态）— `worktree.test.ts:890-1109`；slot 的「端口占用」源在 `provision.test.ts:141-155` 单测覆盖
- [x] polyrepo 任务树端到端（up 两仓 + task.json 四字段 + 任务目录不动 / merge 合入线分支 / down 拆除并清 `worktree_path`）— `worktree-poly.test.ts:85-213`；缺口：零写盘哈希断言（见 S5）
- [x] 注入两行（零命中不出行 / 上限 `+N more` / 无数据字节不变）— `context.test.ts:899-943`、`index.test.ts:343-425`
- [x] `create:"hook"` 既有用例全部通过 — 既有用例未改断言；新增 `worktree.test.ts:1081` 显式钉住「分支不被 nonllis 删」
- [ ] `npm test` / `npm run typecheck` 全绿 — 是；**`docs.test.ts` 的 spec 健康度**：`worktree.md` 尚未更新（S7 待做，不算本次缺陷），但 `code-comments.md` 的 `applies-to` 需补 `provision.ts` / `spec-routing.ts`，否则改这两个新文件的注释时不会被路由到

---

## spec/worktree.md 待补 / 待改条目（供 S7）

当前 `worktree.md` 143 行 / `max-lines: 160`，新增内容至少 60 行，**必须拆**（index.md 质量条第 2 条「超限的处理是拆，不是调大」）。建议拆成 `worktree.md`（保留现有：作用域 / 指针 / 任务根 vs 代码根 / 错误矩阵 / 生命周期基础）+ `worktree-provision.md`（声明式装配）+ `worktree-polyrepo.md`（任务树），或两份。

**与现有描述冲突（必须改）**：
1. `:112` `down` 行「只报告分支现状，**不删分支**（删分支是项目脚本的保险丝）」→ 改为：`create:"nonllis"` 下分支保险丝由 nonllis 执行（`is-ancestor` 判已合流 → `-D`；未合流保留报告；`force` 才强删）；`create:"hook"` 维持只报告。注意 `:8` 错误矩阵无此条，也要加。
2. `:86` 占位符行 `{repo} {slug} {task} {base} {branch}` → 补 `{root} {line} {slot} {project} {port.<name>}`，并写清运行期无值时的行为（**取决于 S1 怎么修**：修了写「报错」，不修写「原样保留」——建议修）。
3. `:88` `root` 规则「渲染后必须落在 repoRoot **之外**」→ 加「`members` 非空时放行（成员仓 worktree 本就在纪律根 lines/ 下）」。
4. `:114` 「失败回滚：hook 失败不回滚已创建的 worktree」→ 补声明式路径的差异：单仓 `provisionUp` 失败同样不回滚（保留现场给 down）；**polyrepo `worktree add` 阶段失败会回滚已建成员**（`worktree remove --force` + `branch -D` + 清目录），但 `provisionUp` 阶段失败不回滚。
5. `:131-133` 性能代价「注入路径没有 git 查询」→ **已不成立**：每轮注入跑 `collectChangedFiles`（status + diff + base 解析）。改成实测口径（见 S4）。

**缺失（必须补）**：
6. 状态文件 `<repoRoot>/.nonllis/RUNTIME/worktrees/<task>.json`：schema（字段顺序即写盘顺序）、写入时机（up 成功后、搬任务目录前）、删除时机（down 成功后）、hook 模式由项目脚本写（文档化契约）、损坏时注入静默跳过 / status 报 anomaly。作用域表（`:20-27`）加一行「worktree 装配状态 | 仓库 | RUNTIME/worktrees/」。
7. `Worktree env:` 行：位置（`Code root:` 后、`Tier:` 前）、字段固定顺序、无数据不出行。
8. `Specs to read:` 行：位置（`Tier:` 后、`Others:` 前）、采集口径（porcelain `-uall` ∪ `<base>...HEAD`）、base 候选序（`worktree_bases[id]` → `base_branch` → `main` → `master`）、匹配三规则、6 条上限、**按线过滤规则（取决于 S3）**。
9. `steps.<phase>` 与 `hooks.<phase>` 互斥；steps 的 cwd 根（up/down = worktree 根，merge = 主检出 / 纪律根）；`steps.merge` 失败零 git 写。
10. polyrepo 任务树：`members` 非空启用；线名来源两级（`task.json.line` → 路径推导）；基底 = 线常驻检出当前分支（取舍理由：不复制 `lines.conf`）；任务目录不搬、指针不动；`task.json` 四字段；merge 逐仓 `--no-ff`、冲突 abort、部分失败「只报告不回滚、重跑幂等」；down 解绑保留 `branch` / `base_branch`。
11. `status` 新增 `provision:` 行与 `state files:` 段；两条新 anomaly（状态文件指向缺失 / 未注册 worktree）。
12. `code-comments.md` 的 `applies-to` 补 `extensions/nonllis/provision.ts`、`extensions/nonllis/spec-routing.ts`；`worktree.md` 自己的 `applies-to` 也补这两个文件；`index.md` 路由表「checkout 根解析 / … / `nonllis_worktree` 的任何 action」那行指向拆后的新文件。

---

## 总结

S1–S6 整体质量高：编排顺序、守卫位置、hook 兼容、状态文件确定性都按设计落地，533 用例全绿，注释规范零新增违规。最该先修的是 **S1（运行期占位符字面量泄漏 + `ok:true`）**——它是 design 明文的契约，且会在 S7 被原样写进 spec；其次 **S3（跨线 spec 污染）** 直接违背 `polyrepo-spec-layers.md` 的分层语义。S2 / S4 / S5 各是半天内能收口的小修。