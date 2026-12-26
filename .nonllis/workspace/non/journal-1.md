# Journal - non (Part 1)

> AI development session journal
> Started: 2026-12-10

---



## Session 1: /nonllis-status 显示 spec 文件数量
<!-- nonllis:session 1 -->

**Date**: 2026-12-10
**Task**: 12-10-nonllis-status-spec
**Branch**: `main`

### Summary

让 /nonllis-status 新增一行 Specs，统计 .nonllis/spec/ 顶层除 index.md 外的文件数，只改 prompt 与 design.md 表格，不动扩展代码

### Decisions

- 数量口径 = .nonllis/spec/ 顶层除 index.md 外的文件数，不递归、不按扩展名过滤
- 只显示数量不列文件名，文件清单去 index.md 看，避免状态汇报变长
- 只改 prompt 不改 nonllis_startup 段：startup 段由扩展代码注入，改它需动 context.ts 与单测，另开任务

### Git Commits

| Hash | Message |
|------|---------|
| `4f16086` | docs: research, prd, design, review and first nonllis task (spec count in /nonllis-status) |

### Testing

- [OK] 在本项目实际执行 /nonllis-status，输出 Specs: 0 且不省略该行
- [OK] 对照 prompts/nonllis-status.md 逐步核对输出格式与实际行为一致
- [OK] npm run typecheck / npm test 不受影响（未改扩展代码）

### Status

[OK] **Completed**

### Next Steps

- 如需 startup 段也显示 spec 数量，另开任务改 extensions/nonllis/context.ts 及单测


## Session 2: worktree 支持 P0+P1：双根解析、会话级指针、收口守卫与 doctor
<!-- nonllis:session 2 -->

**Date**: 2026-12-10
**Task**: 12-10-worktree-p0p1
**Branch**: `main`

### Summary

把 nonllis 的单一 root 拆成 checkout 根与仓库主工作树：指针改仓库级+会话级（含墓碑）、start 支持收养、archive/journal 在 worktree 内零写盘拒绝、注入加 Checkout/Others、新增 status doctor；文档与 spec 同步。

### Decisions

- 双根：checkoutRoot = 最近 .nonllis；repoRoot = git worktree list --porcelain 首条；非 git/prune/bare/monorepo 子目录一律降级单根
- 指针仓库级 + 会话级：<repoRoot>/.nonllis/RUNTIME/sessions/<sessionKey>.json，active-task 保留为镜像；task:null 墓碑阻止 finish 后串任务
- start 收养取代 already in_progress 报错；本会话已持有则幂等返回 Started（指针逐字节不变），不覆写 task.json.branch
- worktree 内 archive/journal 硬拒绝并给主 checkout 路径+分支+提交状态；目录只在 worktree 时要求先合流，不自动搬副本
- worktree 绑定只进 RUNTIME registry，不进 task.json 八字段；非 git 行为与改造前等价
- atomic.ts / task-name.ts 作叶模块消掉 tasks ↔ pointers 循环依赖

### Git Commits

| Hash | Message |
|------|---------|
| `20b398a` | feat(worktree): 双根解析、会话级指针、start 收养与收口守卫 |
| `b4b09b5` | docs: 同步 worktree 契约（设计/工作流/prompts/skill/spec） |
| `375f8a0` | chore(task): 12-10-worktree-p0p1 的 prd 与 design |

### Testing

- [OK] npm test：7 文件 111 用例全绿（新增 workspace.test.ts 17 例，含真 git init + worktree add 端到端）
- [OK] npm run typecheck（tsc --noEmit）通过
- [OK] 真仓只读 smoke：在 non-erp worktree 上跑 status doctor，正确报出双副本/未跟踪/无指针/无分支历史
- [OK] reviewer 两轮评审：首轮 FAIL（list 漏标同一任务的其他会话）→ 修复后 PASS-with-notes，残留两项（零写盘哈希树、bare 降级）已补齐

### Status

[OK] **Completed**

### Next Steps

- non-erp 侧另开任务：用它自己仓库的流程修掉两个未跟踪任务副本，并把 workflow.md 的 worktree 人工条款压缩成工具语义
- P2：.nonllis/worktree.json + nonllis_worktree up/merge/down，把 wt_up/wt_merge/wt_down 接进来


## Session 3: worktree P2：nonllis_worktree up|merge|down 与 worktree.json
<!-- nonllis:session 3 -->

**Date**: 2026-12-10
**Task**: 12-10-worktree-p2
**Branch**: `feat/worktree-p2`

### Summary

新增 .nonllis/worktree.json 与 nonllis_worktree（up/merge/down/status）：建 worktree 与分支、rename 任务目录、合流核验、归档感知的回收、四段体检；守卫全部先于写盘，hook 契约只走 argv。

### Decisions

- 配置 create 两种模式：nonllis 自己 git worktree add；hook 交给项目脚本（non-erp 的 wt_up.py 自己做 worktree add），hook 成功并核验 git worktree list 后才搬任务目录
- 只用 argv 占位符、不注入环境变量（pi.exec 的 ExecOptions 没有 env）；需要环境变量的项目用 bash -c
- up 用 rename 搬任务目录（复制正是双副本 anomaly 的成因），成功后清本会话指针；merge 成功且任务目录回到主仓时才写指针
- down 认「主仓已归档」为已收口；脏判定按「任务目录整体未跟踪才忽略，一旦有跟踪文件则目录内任何改动算脏」
- hook 失败不回滚 worktree（remove --force 可能删掉 hook 写的 slot/env）；未注册残留在 down force 时清理
- down 不删分支（删分支是项目脚本的保险丝）；locked worktree 需人工 unlock，写进 spec 已知限制

### Git Commits

| Hash | Message |
|------|---------|
| `77e7650` | feat(worktree): nonllis_worktree up\|merge\|down + worktree.json 配置 |
| `5f8c3ad` | docs: worktree P2 契约（README/design/workflow/prompts/skill/spec） |
| `e7247c6` | chore(task): 12-10-worktree-p2 的 prd 与 design |

### Testing

- [OK] npm test：9 文件 176 用例全绿（P2 新增 65：worktree-config 26 + worktree 39，含真 git init/worktree add 端到端与假 hook 脚本）
- [OK] npm run typecheck（tsc --noEmit）通过
- [OK] reviewer 三轮：首轮 PASS-with-notes（2 应修）→ 次轮 PASS-with-notes（F1–F7）→ 末轮 PASS
- [OK] 评审回归护栏：脏判定半提交状态、merge 未合流时不写指针、archive→down 主流程、指针非法任务名（断言整棵 .nonllis 零写盘）

### Status

[OK] **Completed**

### Next Steps

- non-erp 侧落地 .nonllis/worktree.json（create=hook + wt_up/wt_merge/wt_down）并把 workflow.md 的 worktree 人工条款压成工具语义
- 可选：status 预警 locked worktree（parseWorktreeList 目前忽略 locked 行）


## Session 4: polyrepo P0：纪律根 + 多成员仓 + 客户线（只读视图）
<!-- nonllis:session 4 -->

**Date**: 2026-12-11
**Task**: 12-11-polyrepo-support
**Branch**: `main`

### Summary

让 nonllis 在「纪律根 + 多个独立 git 成员仓 + 跨仓客户线」的结构上工作（样本 biohub-platform），单仓项目字节级零退化

### Decisions

- 唯一开关 .nonllis/repos.json：缺失即单仓（总回滚点 = 删文件）；否决自动探测（会扫到 lines/** 下 12 个 .git）与扩展 worktree.json（结构声明与编排策略耦合）
- Workspace 全部新字段可选（cwd / line / lineSource / repos / configError / lineWarning）：既有 return 与 wsFor() 字面量零改动；无 manifest 时 resolvePolyWorkspace ≡ resolveWorkspace + cwd
- 线身份 NONLLIS_LINE > cwd > 无线，无默认线；env 值先 trim 再过线名白名单，指错不回退 cwd（显式指定优先，静默改用 cwd 等于掩盖拼错的线名）；不复用 scripts/lines.conf
- 任务根候选序有线 [tasks/lines/<line>, tasks]，archive 不分线；放弃「任务目录随分支流转」（polyrepo 下纪律根不是业务仓，无处可搬）
- 冲突判据 = 两处目录都在即拒绝（不论 task.json 可读）：评审发现「一处损坏一处正常」时 start 静默取正常那份而 list 报冲突，口径矛盾
- Others: 线标签取该任务 task.json.line 而非本会话的线；configError 与 lineWarning 拆成两个字段（展示形态不同：整段 warning vs 首行提示）
- doctor 的 repos: 段独立于 checkouts:：成员仓检出没有 .nonllis/，不是 nonllis 的 checkout；journal 错误文案用主检出 rel（告诉用户去哪个仓补提交）
- design 勘误：root 示例从 ".." 改为 "."——planner 把 Trellis worktree.yaml 的 worktree_dir（营地）误带进 root（成员仓基准）

### Git Commits

| Hash | Message |
|------|---------|
| `fa410c7` | feat(polyrepo): P0 Step 0.1–0.3 — manifest、Workspace 多仓视图与线推断 |
| `f68c50a` | feat(polyrepo): P0 Step 0.5–0.7 — 多仓注入、任务目录按线分、指针记录线 |
| `b190784` | feat(polyrepo): P0 Step 0.8–0.9 — doctor 多仓化、journal 跨仓 oid、文档同步 |

### Testing

- [OK] [OK] npm test：11 文件 274 用例全绿（基线 176 → 新增 98；既有断言一行未改）
- [OK] [OK] npm run typecheck 零错误
- [OK] [OK] 回归锚点（精确字节 / 深相等）：无 manifest 时 resolvePolyWorkspace、taskRootsFor、writeTaskJson、指针文件、buildStartupSection、doctor status、journal 错误文案均与单仓时代一致
- [OK] [OK] polyrepo 夹具（test/fixtures/polyrepo.ts，仅临时目录）：根仓 + 两子仓 + 线 linked worktree，注入快照含 Line:/Repo:/Spec layers:
- [OK] [OK] reviewer 三轮：A1–A3（env 白名单、lines.dir 逃逸、./lines 失效）→ A1–A3（冲突判据、Others 线标签、未登记字段）→ F1–F5（pointer target missing 误报、sep 口径、投机兜底、spec 回写）
- [OK] [OK] 全程未对真实 biohub-platform 做任何写操作

### Status

[OK] **Completed**

### Next Steps

- P1：polyrepo worktree 编排——hook 驱动的 up/merge/down + task.json.repos 绑定 + 多仓 status 体检（twt.sh 硬依赖 Trellis 布局，项目侧需薄适配脚本，属 biohub-platform 仓库）
- P2：nonllis_init 支持 repos 参数 + biohub-platform 落地清单（由用户手动执行）
- biohub-platform 启用前先 git -C backend/frontend worktree list 留底；首次在 lines/<line>/ 下开会话验证注入


## Session 5: polyrepo P2：nonllis_init 生成 repos.json、落地清单、spec 沉淀
<!-- nonllis:session 5 -->

**Date**: 2026-12-11
**Task**: 12-11-polyrepo-p2-init
**Branch**: `main`

### Summary

让 polyrepo 的启用路径完整：nonllis_init 传 repos/lines 一步生成规范化 manifest，用户拿到可照做的落地清单；全程不改 biohub-platform

### Decisions

- init 是 manifest 的生成器不是第二个校验器：参数→补缺→validateReposConfig→写规范化结果；校验放在 M6 备料阶段，与模板缺失同一道门（零写盘）
- init 参数允许比 manifest 更省：label/lines 整体/lines.dir/lines.env/lines.repos/lines.repos[].path 六项补缺；校验统一在 repos-config，文案不复写
- AGENTS.md 托管块与盘上 manifest 同源（blockForDisk）：有参数用本次 config，无参数读盘——修掉 design §3 的逻辑漏洞（无参幂等重跑会把 - Repos: 行降级掉，而 prompt 恰恰写着「无参数」）
- repos.json 已存在时 skipped 不覆盖：用户手改过的 manifest 不被工具静默重置
- 2.2（journal Branch: 多仓形态）推到 P1：依赖 task.json.repos 绑定字段；强行多值破坏 index.md session-history 表「一行一值」读法
- 不做自动探测（沿用 P0 D1）：传 repos 才生成；探测会扫到 lines/** 下 12 个 .git
- Repos: 行形态固定 <n> repo(s) 不做单复数，钉进 spec；rollout 的 Code root: 从「已知限制」移到「操作建议」——它是派发约定不是契约

### Git Commits

| Hash | Message |
|------|---------|
| `a4caab4` | feat(polyrepo): P2 — nonllis_init 生成 repos.json、落地清单、spec 沉淀 |

### Testing

- [OK] [OK] npm test：11 文件 286 用例全绿（基线 274 → 新增 12：init 7+2、index 3）
- [OK] [OK] npm run typecheck 零错误
- [OK] [OK] 零退化：reviewer 用 git show HEAD 版本与工作区在 5 个场景（空目录 / 完整块 / 残缺块 / 无块 / 二次执行）做字节级对比，全部一致
- [OK] [OK] 夹具端到端：makePolyrepo 无 manifest → runInit 传 repos → loadReposConfig ok 且 config 与手写深相等 → resolvePolyWorkspace 在 lines/hy/backend 下 line === hy、2 仓
- [OK] [OK] reviewer 一轮：应修 3（块降级、prompt 无参数、design §3.6 findRoot 陈述）+ 建议 6，全部修复
- [OK] [OK] 全程未对真实 biohub-platform 做任何操作

### Status

[OK] **Completed**

### Next Steps

- 用户按 docs/polyrepo-rollout.md 在 biohub-platform 手动启用（留底 → init 传 repos → 在 lines/<line>/ 下验证注入）
- P1：polyrepo worktree 编排（hook 驱动）+ task.json.repos 绑定 + journal Branch: 多仓形态；前置 Step 1.0 调研 twt.sh 适配（属 biohub-platform 仓库任务，单独决策）


## Session 6: polyrepo 未定线会话可操作 tasks/lines/* 任务（state 段跟随 active 任务的线）
<!-- nonllis:session 6 -->

**Date**: 2026-12-11
**Task**: 12-11-polyrepo-unbound-line-tasks
**Branch**: `main`

### Summary

从纪律根开会话（ws.line===null）时 taskRootsFor 候选根扩展为平铺+全部线目录（排序），list/start/finish/archive/journal 自动可见线任务；指针 line 改取 task.json.line；duplicates 文案泛化（有线逐字节复现旧串）；state 段新增 Line: <l> (from active task) 跟随行；Line: (none) 文案中性化。293/293 全绿，新增 8 用例，单仓/有线字节锚原样通过。

### Decisions

- 平铺根排第一（而非线目录优先）：保住 create 落点、conflict dir 取向与既有无线 create 测试；有线会话候选序 [线, 平铺] 的「先近后远」精神在未定线下等价于「平铺优先」
- 指针 line 取 task.json.line（authoritative）而非命中目录反推：建档即写、可穿越 archive 移动；有线会话仍写 ws.line，字节不变
- R8 跟随语义走注入层而非改 ws.line 数据：state 段每轮重建，Line 行随 active 生灭，避免 startup/state 双数据源漂移与 finish 后回退语义；resolveLine 无兜底精神不破
- duplicates 文案泛化而非新增形态：rels 按候选序 join，有线场景逐字节复现旧串，既有断言零改动
- 不做跨线同名交互式消歧：现状 conflict 拒绝 + anomaly 足够，biohub-platform 无此情形

### Git Commits

| Hash | Message |
|------|---------|
| `3f80715` | feat(polyrepo): 未定线会话可操作 tasks/lines/* 任务，state 段跟随 active 任务的线 |
| `dd71502` | chore(task): 12-11-polyrepo-unbound-line-tasks 规划产物（prd/design/research） |
| `d68beb3` | docs(spec): polyrepo 两种会话形态契约——null 与 undefined 必须分开处理 |

### Testing

- [OK] npm run typecheck 干净
- [OK] npm test 293/293（新增：tasks.test.ts「polyrepo：未定线会话」5 用例 A1–A4+create 查重；context.test.ts A10 跟随行；journal.test.ts A9）
- [OK] 1216 候选序断言改写为 [tasks, tasks/lines/hy, tasks/lines/yt]
- [OK] Line 三态 (none) 文案断言更新，grep 'start the session under' 零命中

### Status

[OK] **Completed**

### Next Steps

- biohub-platform AGENTS.md:10「根目录开会话属未定线」属另一仓库，需手动改或另开任务
- StartupOpts.linesDir 成死字段（formatLine 不再读，index.ts:424 仍传）——另开小清理
- journal.ts:479 注释「先线目录再平铺」在未定线下方向相反——下次触碰 journal 顺手改
- duplicateTaskError 三重同名只列前两条路径，与 list/status anomaly 不对称——边缘场景待定
- buildOthersLine 用单仓拼法读他人指针任务，线任务在任何会话的 Others: 行不可见——既有边界，考虑纳入 backlog


## Session 7: 修复 makeExecFn 覆盖调用方 cwd：polyrepo 跨仓 git 查询失效
<!-- nonllis:session 7 -->

**Date**: 2026-12-11
**Task**: 12-11-fix-exec-cwd-override
**Branch**: `main`

### Summary

makeExecFn 写成 { ...opts, cwd } 把每次调用的 cwd 覆盖成会话目录，polyrepo 成员仓 oid 报 not found in ., backend, frontend；改为 opts?.cwd ?? cwd，合并 worktree 分叉适配器，补适配器单测与整链路 journal 回归（反向验证 4 条变红、旧 journal.test 31 条全绿），spec 沉淀 ExecFn 契约

### Decisions

- 适配器用 opts?.cwd ?? cwd 而非删掉覆盖：pi 自带回落是扩展加载时的 cwd，比工具调用现场的 ctx.cwd 旧
- 测试落在适配器层 + index.test 整链路：业务单测把 fx.exec 直接喂给 runJournal，结构上发现不了适配器缺陷
- 删掉 prd AC5：reviewer 复核证实单仓子目录 doctor 假 anomaly 症状不存在（tasks.ts:1482 的 cwd 本就不经会话 cwd）

### Git Commits

| Hash | Message |
|------|---------|
| `dd3c9d2` | fix(exec): makeExecFn 不再覆盖调用方 cwd，polyrepo 跨仓 git 查询落回正确的仓 |
| `cc43d37` | docs(spec): ExecFn 适配器契约——调用方 cwd 优先，改适配器必走 index.test 整链路 |
| `176d8bd` | chore(task): 12-11-fix-exec-cwd-override 规划产物（prd） |

### Testing

- [OK] npm run typecheck exit 0
- [OK] npm test 11 files / 300 tests passed
- [OK] 反向验证：临时写回旧语义 → index.test 4 failed / 10 passed，journal.test 31 passed

### Status

[OK] **Completed**

### Next Steps

- biohub-platform 无需操作：扩展从 /home/non/Projects/nonllis 全局加载，新会话即生效；已手工补的 journal 不动


## Session 8: 收尾提交压缩：spec 并入工作提交，归档与 journal 合并为一次
<!-- nonllis:session 8 -->

**Date**: 2026-12-12
**Task**: 12-12-simplify-finish-commits
**Branch**: `main`

### Summary

把 nonllis 任务的提交序列从 3–4 次压到固定 2 次，并落成 spec 契约 commit-workflow.md。

### Decisions

- 选两次提交而非一次：journal 的 commits 要引用真实可解析 oid，承载 journal 的 commit 无法自引用，--amend 又被门禁禁止
- 规划产物不再单独提交：nonllis_worktree up 之前本就不允许提交任务目录
- 收尾提交由 finish 执行且不二次询问：用户已在门禁一次性批准两个 commit 的完整计划，只有计划外脏文件才回门禁
- 收尾提交禁裸 git add -A：同 checkout 并行窗口的未跟踪任务目录会被误带，必须带 pathspec
- 提交形态提升为 spec 契约（.nonllis/spec/commit-workflow.md），含 polyrepo 与 worktree 限定

### Git Commits

| Hash | Message |
|------|---------|
| `8a220d2` | docs(workflow): 一个任务两次提交——spec 并入工作提交，归档与 journal 合并为一次收尾提交 |

### Testing

- [OK] npm run typecheck 通过
- [OK] npm test 297/300：3 个 init/polyrepo 用例在 HEAD 基线同样失败，非本任务引入（已单列为后续候选任务）

### Status

[OK] **Completed**

### Next Steps

- 基线失败：test/unit/init.test.ts 与 test/unit/index.test.ts 的 - Repos: 行与 repos.json 幂等 3 例，需另开任务定位（疑似 12-11-polyrepo-p2-init 回归）
- 并行窗口任务 12-12-borrowed-pointer 与 12-12-task-dir-double-date-prefix 仍未提交，保持未跟踪


## Session 9: 修复任务目录名双前缀（create 显式 slug 剥 MM-DD 前缀）
<!-- nonllis:session 9 -->

**Date**: 2026-12-12
**Task**: 12-12-task-dir-double-date-prefix
**Branch**: `main`

### Summary

create 对显式 slug 循环剥 MM-DD 前缀（收口 + 空串回退），slug 参数描述写明前缀归工具；6 条用例；spec 新增 task-dir.md

### Decisions

- 剥前缀而非报错：模型按目录名惯例传值这条路径不应被切断，且日期本就取当天，前缀信息无损
- 循环剥所有连续前缀（评审后调整）：事故产物 12-12-12-12-foo 形状只剥一层等于没修
- 前缀组以 (?:-|$) 收口：测试抓到 "12-12" 无尾 - 仍产双前缀；无收口的 -? 又会咬掉 12-123-foo 半截
- 剥完为空回退 title 派生（评审后调整）："剥完什么都不剩"在语义上就是「没给 slug」，不生成 <today>-task
- 不与 worktree-config 的 DATE_PREFIX_RE 共用：那边单层、任务名恒一个前缀，语义不同，合并会把两种需求耦在一个常量上
- title 路径不剥：title 是自然语言，12-12 fix prefix 里的日期是信息不是误传

### Git Commits

| Hash | Message |
|------|---------|
| `ec7833afd21ae6041fdbd8238763a2806831d164` | fix(task): create 对显式 slug 剥掉日期前缀，杜绝 12-12-12-12- 双前缀目录 |

### Testing

- [OK] npx tsc --noEmit → 通过
- [OK] npx vitest run test/unit/tasks.test.ts → 126 passed（新增 6 条 create specifics 用例）
- [OK] npx vitest run 全量 → 303 passed / 3 failed（3 条为 nonllis_init polyrepo 既有失败，git stash 基线验证）
- [OK] reviewer 变异验证：回退 replace 后 2 条新用例变红，确认用例锁住行为

### Status

[OK] **Completed**

### Next Steps

- nonllis_init polyrepo 幂等缺陷：repos.json 写出 root:'.'，二次 init 读回报 'root must resolve inside the discipline root'，index.test.ts 1 条 + init.test.ts 2 条基线即红
- nonllis_worktree up 的 slug 对显式值不剥前缀，与 create 不对称；模型现在更可能把 12-12-foo 传给它，需定是否保留「显式即字面量」


## Session 10: 任务三级分流：trivial / normal / large
<!-- nonllis:session 10 -->

**Date**: 2026-12-14
**Task**: 12-14-tier-task-flow
**Branch**: `main`

### Summary

引入任务三级分流：task.json 的 tier/tier_base、start 推断（永不落 trivial）、只能升不能降（archive 兜底拦降级）、注入 Tier 行；337 个用例全绿

### Decisions

- 推断永不落 trivial：缺少证据（没写 design.md）不等于证据表明改动简单；要 trivial 就显式声明
- 降档参照系取历史最高档（tier_base 与 tier 的高者）——只取 tier_base 会漏掉「先升后降」这条规避路径（测试逮到）
- 首次 start 显式请求不算降档：尚无已承诺档位
- 提交形态不随档位变化，归 12-14-batch-gates，避免文档化未实现的行为
- 开工时工作区落后 origin 4 个提交（session 8-9），先 FF 合并再实现；仅 workflow.md 冲突
- 旧扩展归档会丢掉它不认识的字段——本次归档后已按批准计划手工补回 tier/tier_base

### Git Commits

| Hash | Message |
|------|---------|
| `65d41a3` | feat(task): 任务三级分流——tier/tier_base、start 推断、archive 拦降级、注入 Tier 行 |

### Testing

- [OK] npm test：12 个文件 / 337 项全绿（新增 tier 纯函数 17 项、task 链路 11 项、注入 3 项）
- [OK] npm run typecheck：干净

### Status

[OK] **Completed**

### Next Steps

- T2 12-14-decision-qa-format：编号规范需含『门禁≠决策』与『推荐项置首』两条（已写入 prd）
- T3-T6 待推进；Tier: 注入行要生效必须先更新安装副本 ~/.pi/agent/git/...（本次提交未 push）
- 父任务 12-14-workflow-cycle-time 收尾时汇总前后对比表


## Session 11: 决策批量问答与编号规范（Q1/A 全 ASCII）
<!-- nonllis:session 11 -->

**Date**: 2026-12-14
**Task**: 12-14-decision-qa-format
**Branch**: `main`

### Summary

决策问答统一为 Q1/A 全 ASCII 编号 + 推荐项置首使 all A 有确定语义 + 门禁不编号；350 项测试全绿

### Decisions

- 编号体系选 Q1 / A 而非 1 / a：大写 + 前缀字母让单个 token 可解析，Q1A 是无歧义最短回答
- 推荐项恒定置首，使 all A ≡ 全选推荐项（只标 (推荐) 不固定位置时二者可能不一致）；配锚定偏差反制条款
- 门禁不等于决策：Qn 只用于当场列出的 ≥2 互斥候选项；是非题不编号、不给简写含义
- 禁令作用域收窄为「可作答的编号」：规范必须引用被禁形态，polyrepo.md 的 ①②③ 行内列举正当；断言只查 skills/**/SKILL.md 正文
- 保留并强化「建议不是默认值」：推荐置首是排序约定，不是预授权
- 不保留「一次一问（已废弃）」小节：缺陷原因压成一句进新节，避免废弃段落长期滞留

### Git Commits

| Hash | Message |
|------|---------|
| `0d958e2` | docs(interaction): 决策问答编号规范——Q1/A 全 ASCII、推荐项置首使 all A 有确定语义、门禁不编号 |

### Testing

- [OK] npm test：13 个文件 / 350 项全绿（新增 docs.test.ts 13 项）
- [OK] npm run typecheck：干净
- [OK] 归档走新代码验证：tier/tier_base 正常写回（T1 修复在真实路径生效）

### Status

[OK] **Completed**

### Next Steps

- T3 12-14-batch-gates：门禁批量化（依赖 T1 的 tier 字段；prd 已写）
- pi 包已改为 local path 装载 /home/non/Projects/nonllis——dev 仓即运行时，扩展改动即时生效，无需重启或同步
- 父任务 12-14-workflow-cycle-time 收尾时汇总前后对比表


## Session 12: 门禁批量化：一次批准覆盖整个提交计划
<!-- nonllis:session 12 -->

**Date**: 2026-12-14
**Task**: 12-14-batch-gates
**Branch**: `main`

### Summary

门禁从「实现后再问」提前到「prd 批准时预授权」：commit_plan 落盘、Task 归属行核对、三态裁决；380 项测试全绿，真实任务验证 1/1 (confirmed)

### Decisions

- commits 口径定为「工作提交笔数」，不含收尾提交——archive 在尾提交之前执行，按「工作+收尾」计数会 100% 误报不符；顺带与 journal 的 commits 只填工作提交 oid 对齐
- 零匹配 / 查询失败一律降级为「跳过并报告」，不判不符：旧任务无归属行、非 git、超时都会落到这里，判不符会制造假阳性逼人绕过工具
- Task: <name> 归属行从隐性惯例升为契约——不立约，预授权就只能靠人复述，退化成空头承诺
- trivial 保持两笔提交（用户 Q1=A）：单笔与 journal 的 oid 可解析性直接冲突；trivial 省的是往返，不是提交
- design.md §6 的漂移用断言而非流程约束来防：标题写明「全文」，漂移即契约违约，靠「记得同步」已失败过一次（T1）
- docs/design.md §6 与 workflow.md 已用 docs.test.ts 钉住；改一边不改另一边 npm test 立刻失败（本次当场抓到一次）
- 改 extensions/ 后必须 /reload 才能自测：扩展在启动或包重装时实例化一次，逐文件编辑不热更新；已写进 spec/index.md Quality Check

### Git Commits

| Hash | Message |
|------|---------|
| `08bd86a` | feat(task): 门禁批量化——commit_plan 预授权 + Task 归属行核对 + §6 防漂移断言 |

### Testing

- [OK] npm test：15 个文件 / 380 项全绿（commit-plan 14、git 4、tasks +10、docs +2）
- [OK] npm run typecheck：干净
- [OK] 真实任务端到端：start commits=1 落盘 → 工作提交带 Task 归属行 → archive 输出 Commit plan: 1/1 (confirmed)
- [OK] 探针验证 /reload 生效：commits=99 报 Invalid commits value

### Status

[OK] **Completed**

### Next Steps

- T4 12-14-slim-exec-loop：执行环瘦身（切片 + worker 自检 + 条件派发 reviewer）
- T5 12-14-wip-checkpoints：WIP 检查点与收尾 squash
- T6 12-14-spec-layering：spec 分层加载（路由表 + 体积上限）
- 父任务 12-14-workflow-cycle-time 收尾时汇总前后对比表


## Session 13: 执行环瘦身：切片 + 自检 + 条件派发 reviewer
<!-- nonllis:session 13 -->

**Date**: 2026-12-14
**Task**: 12-14-slim-exec-loop
**Branch**: `main`

### Summary

reviewer 改为按 5 条阈值条件派发、校验前移给实现者、派发时交接已付成本的证据；修掉 spec/tier.md 与注入块里的无条件派发残留；dispatch: worker=0 reviewer=1

### Decisions

- dispatch: worker=0(~0m) reviewer=1(~6m) —— 本任务跨 3 个顶层目录，命中自己的阈值；这是阈值表的第一份校准数据
- reviewer 抓到 workflow.md 的 Phase Index 与 in_progress 块仍写无条件 then reviewer：注入正文比手册段落更有执行力，改手册不改注入块等于规则没上线
- 阈值表前四条与 large 判据逐条重合，因此命中它们时正确动作是升档到 large，而不是停在 normal 只派一次 reviewer；对 normal 真正新增的触发只有「无新增测试覆盖」
- spec/tier.md 写「normal/large 无条件派」是阻断级矛盾——spec 是权威且被 Checklist 要求先读，不改它下一个会话就照旧执行
- workflow.md 行数预算改为按注入面计（三个块 ≤15 行，当前 10 行；全文 ≤80 行）：原「全文 ≤70 行」会把给常驻注入面的合理规则误判为越界
- before-dev「阅读顺序六步全部读过」与 trivial 短路径自相矛盾，属 T1 遗留，本次修掉
- 派发规则的影响面清单（9 处）登记进 spec/index.md Quality Check，本次两个漏点正是缺这份清单

### Git Commits

| Hash | Message |
|------|---------|
| `731b98c` | docs(workflow): 执行环瘦身——reviewer 条件派发 + 校验前移 + 证据交接 |

### Testing

- [OK] npm test：15 个文件 / 380 项全绿
- [OK] npm run typecheck：干净
- [OK] docs.test.ts：workflow.md 与 design.md §6 逐字节一致
- [OK] 注入块行数实测：三个 [workflow-state:*] 块正文合计 10 行

### Status

[OK] **Completed**

### Next Steps

- T5 12-14-wip-checkpoints：WIP 检查点与收尾 squash
- T6 12-14-spec-layering：spec 分层加载（路由表 + 体积上限）——同时校准档位判据对纯文档改动的过度反应
- 父任务 12-14-workflow-cycle-time 收尾时汇总前后对比表（已有 3 个任务的派发/耗时数据）


## Session 14: 中间落盘：WIP 检查点与收尾 squash
<!-- nonllis:session 14 -->

**Date**: 2026-12-14
**Task**: 12-14-wip-checkpoints
**Branch**: `main`

### Summary

引入 wip: 中间检查点：归属靠正文精确匹配 Task 行、不计入 commit_plan、archive 拦未 squash 并列出 oid；dispatch: worker=0 reviewer=1

### Decisions

- dispatch: worker=0(~0m) reviewer=1(~8m) —— 跨 extensions/ + 文档，命中阈值
- 归属判定改为按正文逐行精确匹配，--grep 只当预筛：任务名允许前缀同名（12-11-fix-exec vs 12-11-fix-exec-cwd-override），子串匹配会把「笔数不符」（有 confirmCommits 兜底）升级成硬拦截，而错误文案引导 reset --soft 等于引导人重写别人的历史
- 分支边界改为「任何分支包括 main 都可以」：实测 14 个任务里 13 个在 main，原规则（只在任务分支）对本仓主流流程不可用，且与 archive 守卫重复拦截
- wip: 识别要求显式冒号（含全角）：漏识别只多算一笔工作提交（笔数核对兜底），误伤会把正式提交当垃圾丢掉（无兜底）
- confirmCommits 不能绕过 wip 守卫——前者是接受笔数偏离，后者是历史里有垃圾提交
- commits>1 时 squash 不能用 --soft（只能落成一笔、重试必然又不符），错误文案按 commit_plan 分支给出不同做法
- 查询失败时在成功文本里如实报告 Checkpoint check: skipped，而不是让人以为验证过

### Git Commits

| Hash | Message |
|------|---------|
| `730001b` | feat(task): 中间检查点——wip: 提交受 archive 守卫，squash 前不允许归档 |

### Testing

- [OK] npm test：15 文件 / 395 项全绿（git +8 覆盖 argv/精确匹配/前缀误命中/全角冒号；tasks +7 覆盖守卫/零写盘/confirmCommits 不可绕过）
- [OK] npm run typecheck：干净
- [OK] docs.test.ts：workflow.md 与 design.md §6 逐字节一致
- [OK] 真实仓验证前缀误命中：git log --all --fixed-strings --grep='Task: 12-11-fix-exec' 返回 3 笔（全属更长名字的任务）

### Status

[OK] **Completed**

### Next Steps

- T6 12-14-spec-layering：spec 分层加载（路由表 + 体积上限），并校准档位判据对纯文档改动的过度反应
- wip 守卫的 live 验证待下一次 /reload（当前会话跑的是 T5 之前的实例，测试已覆盖但未在真实归档路径上触发过）
- 父任务 12-14-workflow-cycle-time 收尾：汇总前后对比表（5 个任务的派发/耗时数据已齐）


## Session 15: spec 分层加载：路由表 + 体积上限
<!-- nonllis:session 15 -->

**Date**: 2026-12-14
**Task**: 12-14-spec-layering
**Branch**: `main`

### Summary

spec 分层加载：9 份 spec 加 applies-to/read-when/max-lines 路由，polyrepo.md 拆出 ExecFn 与 Manifest 两块，index 改路由表；典型单文件改动读 8–12%，主干 tasks.ts 75%；dispatch: worker=0 reviewer=1

### Decisions

- dispatch: worker=0(~0m) reviewer=1(~9m) —— 跨 spec/ + skills/ + workflow.md + test/，命中阈值
- 只拆两块（ExecFn / Manifest）而非彻底按主题拆：引用面最广的部分已可单独加载，彻底拆要改几十处引用，改动面远超收益
- 用测试断言而非 doctor 运行时监督：缺字段 / 超行数 / 未登记 / 路径失效都在 npm test 里失败，不需要 /reload，也不加 extensions/ 代码
- applies-to 按「这个 spec 约束的行为在哪个文件」写，不按「谁 import 了它」：先写宽（tasks.ts 命中 4 份）再写过窄（改 start 行为路由不到 tier.md），第三次才对——tasks.ts 是主干就该命中 6 份
- 收窄 large 判据为「跨可执行层」后，check SKILL 的「阈值前四条与 large 重合 → 命中就升档」成了错的（reviewer 阻断级）：纯文档改动命中跨层只派 reviewer 不升档
- 技能 YAML description 比正文更有执行力（模型选技能时看的就是它）：T4 的「注入正文 > 手册段落」同一类错误，第二次犯
- tasks.ts 路由 75% 是事实不是失败，断言钉在 <80% 让数字可见：涨了说明有 applies-to 写宽了
- 总体积未减（66837→72129，front matter 有成本）；减的是每个任务被要求读的量，典型单文件改动 8–12%
- 同一正则三次吃掉结尾换行（max-lines: 140---）：测试第一次没抓到是因为断言在解析失败时只报缺 front matter，修法是解析器对坏形态返回 null + 单独锁用例

### Git Commits

| Hash | Message |
|------|---------|
| `5e77996` | feat(spec): spec 分层加载——front matter 路由 + 拆出 polyrepo 两块 + 按改动路径读 |

### Testing

- [OK] npm test：15 文件 / 432 项全绿（docs.test.ts +27：三字段 / 行数上限 / 跳转指针 / index 登记 / 坏 front matter / 6 个路由场景 / applies-to 真实路径）
- [OK] npm run typecheck：干净
- [OK] 拆分无损：两段正文与改前 diff 空输出；全仓 38 处 polyrepo.md 引用无一失效（reviewer 独立核对）
- [OK] 路由度量：改 index.ts 12% / init.ts 8% / pointers.ts 12% / 纯文档 23% / tier+context 49% / tasks.ts 75%

### Status

[OK] **Completed**

### Next Steps

- 父任务 12-14-workflow-cycle-time 收尾：汇总 6 个子任务的前后对比表（派发/耗时/往返数据已齐）
- wip 守卫与 spec 路由的 live 验证待下次 /reload
- 范围外遗留：源码注释里 4 处 polyrepo.md §ExecFn/§Manifest 的指针可直接指拆出的新文件省一跳（git.ts / git.test.ts / repos-config.ts ×2）；建议加 .gitattributes 的 *.md text eol=lf 防 CRLF 让 9 份 front matter 一起红


## Session 16: 压缩 nonllis 开发周期（父任务：路线图与度量）
<!-- nonllis:session 16 -->

**Date**: 2026-12-14
**Task**: 12-14-workflow-cycle-time
**Branch**: `main`

### Summary

父任务收尾：6 个子任务全部归档，对比表落地；两条 AC 如实标为留待观察；门禁往返 2→1、worker 派发 6→0、reviewer 无条件→条件、spec 全量→按需

### Decisions

- dispatch: worker=0 reviewer=0 —— 父任务只改 prd（规划产物），不命中任何阈值
- 两条 AC 标为「留待观察」而非伪造验证：trivial 档零往返需要真实 trivial 任务；WIP → squash 需要 live 归档路径触发，全仓至今 0 笔 wip: 提交
- 6 个子任务本身没有变快（都是 normal/large 的流程改造）；变的是固定成本的结构。27 行级修复的耗时这一行无数据
- 提交时间戳测不出周期：12 笔提交挤在 42 分钟里，真实会话远不止。原始诊断的 3h36m 同样低估。下一个度量口径应该用 journal 的 dispatch: 记录 + 会话时长
- 三处「改了一处、没扫影响面」的同类错（design.md §6 漂移 / before-dev 自相矛盾 / 技能 description 残留）促成了 spec/index.md 的 9 处影响面清单
- 执行顺序偏差：T3 先于 T4——T4 的条件派发依赖 T1 的档位，T3 的预授权又能让 T4 成为首个零二次询问的任务
- T1 归档时旧扩展丢字段需手工补；T2 起归档走新代码正常保留 tier/commit_plan——改 local path 装载后第一次验证

### Git Commits

| Hash | Message |
|------|---------|
| `719f176` | docs(task): 压缩开发周期父任务收尾——前后对比表与两条留待观察的 AC |

### Testing

- [OK] 父任务无代码改动；npm test 432 项 / typecheck 干净为最终状态
- [OK] 6 个子任务 commit_plan 核对全部 1/1 confirmed
- [OK] 6 个子任务提交形态全部恰好 2 笔（改造前实测有 5 笔 / 4 笔）

### Status

[OK] **Completed**

### Next Steps

- 留待观察：下一个真实 trivial 任务（零 commit gate 往返）与第一个 wip: 检查点（archive 守卫 live 触发）
- 留待观察：27 行级 bug 修复在新流程下的实测耗时——这是原始痛点，尚无数据
- 范围外遗留：源码注释 4 处 polyrepo.md §ExecFn/§Manifest 指针可直指拆出的新文件；建议加 .gitattributes *.md text eol=lf
- 12-14-decision-model-advice 仍在 planning（独立线，D1–D4 未定）；其「场景 2 review 必要性」与 T4 的阈值表有交集，落地时应替换而非并存


## Session 17: polyrepo 归档扫描覆盖成员仓全部 ref——未定线会话归档线任务不再漏数、wip 守卫不再漏检
<!-- nonllis:session 17 -->

**Date**: 2026-12-14
**Task**: 12-14-polyrepo-archive-scan-all-refs
**Branch**: `main`

### Summary

polyrepo 下 archive 的归属扫描把 ws.repos（按会话线算出的代码落点视图）当成了 git 历史范围：未定线会话拿到主检出（detached 在旧提交），线分支上的实现提交从它 HEAD 不可达 → commit_plan 误报 mismatch、线分支上未 squash 的 wip: 检查点漏检。改为成员仓按 --all 扫（taskCommitsForAll），纪律根与单仓仍按 HEAD。

### Decisions

- 方案 A（用户选）：成员仓归属扫描用 git log --all，不按检出枚举 worktree——各线检出共享同一对象库，--all 一次覆盖；twt.sh --keep 保留的任务树分支上旧 wip: 也会拦（更严，接受）
- journal.ts 不改：git show <oid> 走共享对象库，主检出能命中线分支 oid（实测）
- 纪律根不引入 --all：根仓永久 main，别的分支不是工作提交的合法落点
- mismatch 复核命令与判定同口径：polyrepo 带 --all，单仓不带（reviewer 建议，否则单仓用户看到 found 1 却列出 2 笔）
- 实测排除 --all 翻倍风险：被 8 个 ref 包含的提交只输出 1 次；全史 29969 行 = 去重后 29969；refs/stash 不在 --all 范围
- dispatch: reviewer=1(~5m) worker=0

### Git Commits

| Hash | Message |
|------|---------|
| `f46bc18` | fix(task): polyrepo 归档扫描覆盖成员仓全部 ref——未定线会话不再漏数、wip 守卫不再漏检 |

### Testing

- [OK] npm run typecheck 通过
- [OK] vitest 15 files / 439 passed（+7：git.test.ts 4 条 taskCommitsForAll 含真 git 夹具；tasks.test.ts B1 笔数 confirmed / B2 wip 拦截零写盘 / B3 文案 --all；单仓 mismatch 文案不带 --all 断言）
- [OK] 反向验证：撤掉 tasks.ts 对 taskCommitsForAll 的调用 → B1/B2/B3 全红，恢复后全绿
- [OK] reviewer 抓到 polyrepo.md 超 max-lines:260（改 spec 后未复跑测试，证据过期）→ 并入「预防」段修到 260；我复核确认

### Status

[OK] **Completed**

### Next Steps

- 用户在 biohub-platform 侧删掉 .nonllis/workflow.local.md 里「线任务的 archive 必须在 lines/<line>/ 下的会话里做」这条——修复后已失效
- 用户 /reload 后在 biohub 纪律根会话对 12-14-dms-volume-scan-fact-in-detail 跑 archive，预期 Commit plan: 2/2 (confirmed)
- task.json.branch 在 detached 检出里 start 会记成 "HEAD"（历史遗留，本任务未处理）


## Session 18: spec 分层改按内容性质：shared 只放与分支无关的规范
<!-- nonllis:session 18 -->

**Date**: 2026-12-14
**Task**: 12-14-spec-layer-policy
**Branch**: `main`

### Summary

归置判据从「客户差异 vs 同步债（别的线也该有）」换成「内容是否依赖某条线的分支」，并把「同步债」概念移出 nonllis

### Decisions

- 判据用「分支依赖」而非「几条线有」：后者要求写入时对全部线做判断，在分叉 257/409 提交的仓库里答不准；前者一次 grep 可验证
- 同步债不属于 nonllis：不定义、不跟踪、不给归宿（spec 分类 / task 字段 / doctor / 注入行都不做），跨线交付由用户自管
- 多线都有且已分叉的契约 → 各线各一份。不允许跨线引用：引用目标会随 cherry-pick 漂移，副本是显式债、引用是隐式错
- Spec layers: 行形态与出现条件不动（只改注释）；箭头只表示枚举顺序，不代表优先级或读取顺序——两个 skill 明确「无先后、无优先级」
- 判据落成独立文件 polyrepo-spec-layers.md 而非塞进 polyrepo.md：后者正好 260/260 行顶到 max-lines，本仓规矩是超限就拆
- 旧口径守卫用「按文件列禁词表 + 判据句同源断言」而不是复制规范正文：复制必然漂移（docs.test.ts 头注释既有结论）
- 索引文件可以两层并存、同一份内容不两层各写——评审抓到的自相矛盾（原文写「同一相对路径不应两层各写」与判据文件正面冲突）

### Git Commits

| Hash | Message |
|------|---------|
| `8a66883` | docs(spec): spec 分层改按内容性质，shared 只放与分支无关的规范 |
| `c4620d3` | docs(skill): 落点与阅读规则改用分支依赖判据，并加反回归守卫 |

### Testing

- [OK] npm run typecheck（tsc --noEmit，无输出）
- [OK] npm test：15 files / 448 tests 全绿（docs.test.ts 61 tests，含新增 7 条）
- [OK] git -C ~/Projects/biohub-platform status --porcelain → 空（未触碰使用方项目）
- [OK] reviewer 派发（命中跨层阈值，纯文档不升档）：5 条必须修/建议全部修完并复跑

### Status

[OK] **Completed**

### Next Steps

- biohub-platform 侧搬家由用户自行处理（shared/backend/dms 53 份约 19 000 行按线归位；它的 spec/index.md:15-16 与 spec-writing-conventions.md §3 仍写着「线版覆盖 shared」旧口径，迁移时一并改）
- context.ts:318,338 的 design.md §3.1 引用是错的（注入段在 §3.3），改动前就存在，未在本任务修
- .nonllis/spec/polyrepo.md 正好 260/260 行零余量：下次动它必须先腾一行或拆文件


## Session 19: 代码注释规范 spec（参考 biohub-platform）
<!-- nonllis:session 19 -->

**Date**: 2026-12-14
**Task**: 12-14-code-comments-spec
**Branch**: `main`

### Summary

参考 biohub-platform 写出面向 TS 的 code-comments.md（尺度/引用口径/写在哪/良好习惯），applies-to 逐文件列 13 个避开三条精确路由断言；按规范清 extensions/ 约 50 处任务工件引用（纯指针删、承载语义的改写为「背景见 spec」），tier.ts:143 运行时文案一并清；reviewer 修正 3 处（漏网任务名、未验证的 33%、Quality Check 漏加）。

### Decisions

- D1 任务工件引用全面禁止，不留 biohub 的「给一句 task 指引」口子——任务 prd 会压缩、目录会归档，不是稳定引用目标
- D2 test/ 不进 applies-to（会让 tasks.ts 命中字节占比撞 80%），read-when 写明测试注释同样适用
- D6 docs/design.md §N 保留但须带 docs/ 前缀、只引章节不引行号（tier.ts 的 :274 已漂为证）
- D9 reviewer 发现 tier.ts:143 运行时错误文案含 (prd Q3=A)，经用户批准越过「不改字符串字面量」边界一并清
- D10 M3–M7 里程碑编号 10 处另立任务——init.ts 的 M6/M7 是贯穿全文件的结构编号，重写非删括号

### Git Commits

| Hash | Message |
|------|---------|
| `eb90e00` | docs(spec): 代码注释规范 code-comments.md——注释回答「为什么」、禁止引用任务工件 |

### Testing

- [OK] npm run typecheck：零错误
- [OK] npm test：15 files / 451 tests 全绿
- [OK] docs.test.ts 64/64：含 index/init/pointers 三条精确路由、tasks.ts ≤80%、文档 ≤35%
- [OK] 四条 grep 验收零输出（任务目录名 / prd R|Q / 行号|F1|review / 非注释行 diff 仅 tier.ts:143 一对）

### Status

[OK] **Completed**

### Next Steps

- 另立任务：清 .nonllis/spec/ 自身 8 处任务引用（polyrepo.md:15 的「PRD/design 在同名任务目录」归档后即悬空）
- 另立任务：清 extensions/ 的 M3–M7 里程碑编号 10 处，init.ts 的 M6（备料）/ M7（残缺块）需重写成有意义的名字
- code-comments.md 149/150 行零余量——下次补充先考虑拆


## Session 20: 任务根与代码根分离（worktree 单会话 + polyrepo 任务树）
<!-- nonllis:session 20 -->

**Date**: 2026-12-16
**Task**: 12-16-task-root-vs-code-root
**Branch**: `main`

### Summary

任务根与代码根分离：task.json 未知字段透传（修 biohub twt 绑定被抹）、nonllis_worktree up 保留指针指向 worktree、注入与 start 文本新增 Code root 行、polyrepo 读 worktree_path 注入成员仓代码根、spec 路径口径按 Code root/纪律根分。

### Decisions

- task.json 未知顶层键原样透传（Object.defineProperty 防 __proto__；已知字段在前、extra 按原顺序在后）
- up 不再清本会话指针，改为 writeOwnPointer(..., checkoutOverride = 相对 repoRoot 的 worktree 路径)；readActiveTask 按 own.checkout 找到 worktree 任务
- Code root 行注入（Task 之后、Tier 之前）：单仓任务根≠会话 checkout → 绝对路径；polyrepo task.json.worktree_path 可信（相对、无 ..、无反斜杠/控制字符）→ 按 manifest 顺序列成员仓
- start 三条路径（普通/收养/幂等）在任务根≠会话 checkout 时都带 Code root 提示；普通路径 branch 取 worktree 分支，不覆盖 task.json.branch
- RepoView 新增 path（相对纪律根，含 config.root 前缀）供 Code root 拼接
- down 在本会话指针指向被拆 worktree 时清指针，避免 stale 噪音
- 不切会话 cwd（pi 不可变）；不拦内置工具落点（只提示）；polyrepo worktree 生命周期仍归 twt.sh
- R6：单仓有 Code root 时 spec 读/写用 <Code root>/.nonllis/spec/... 绝对路径（分支作用域）；polyrepo spec 恒在纪律根

### Git Commits

| Hash | Message |
|------|---------|
| `76e2f3a` | feat(task): 任务根与代码根分离——extra 透传、up 保留指针、Code root 注入 |

### Testing

- [OK] npx vitest run → 15 files / 461 tests passed
- [OK] npx tsc --noEmit → 通过
- [OK] 现场（非破坏性）：non-erp 真实状态收养 12-16-customer-excel-import → Adopted 文本与注入均带 Code root: /home/non/Projects/non-erp-wt/customer-excel-import（验证后清理临时指针）
- [OK] biohub 真实历史 task.json（de65e857，含 worktree_path/base_branch/meta.twt）read→write 字段与顺序保留
- [OK] 隔离临时仓单会话 create→start→up→收养→绝对路径改文件→commit→merge→archive 全链路通过

### Status

[OK] **Completed**

### Next Steps

- 在 non-erp 主仓会话（/reload 后）继续 12-16-customer-excel-import：直接 nonllis_task start 确认 → 按注入的 Code root 绝对路径改代码


## Session 21: nonllis_worktree 接管 worktree 管理：声明式装配 + polyrepo 任务树 + 注入两行
<!-- nonllis:session 21 -->

**Date**: 2026-12-16
**Task**: 12-16-worktree-takeover
**Branch**: `main`

### Summary

nonllis_worktree 接管 worktree 管理：worktree.json 新增 members/slots/env/steps 四个声明式字段与 {root}/{line}/{slot}/{project}/{port.x} 占位符，up 内建 slot 分配（三源）→ env 渲染（set/inherit）→ steps 执行 → 状态文件；polyrepo 任务树 up/merge/down 逐成员仓编排、task.json 四字段绑定、任务目录不搬；down 分支保险丝；state 段新增 Worktree env: 与 Specs to read: 两行；拆出 worktree-provision.md。reviewer 5 条 should-fix + 5 条 nit 全部修复。

### Decisions

- 接管边界取「通用编排内建 + 声明式步骤」：slots/env/steps 进 worktree.json，项目脚本退化为配置；docker 容器/卷等项目语义不内建，由 slots.occupied.command 以命令声明
- polyrepo 只做任务树（members 非空启用），常驻线检出仍归 line.sh；基底取线常驻检出当前分支而非复制 lines.conf（同一事实两处维护必漂移）
- down 的分支保险丝（create:nonllis）：用 merge-base --is-ancestor 判已合流后直接 -D——-d 只认 HEAD 所在分支/上游，在主检出上删「合入了别的分支」的分支会被误拒（polyrepo 实测）
- 注入两行只给路径不给正文：Worktree env 从状态文件读（hook 模式可由项目脚本写），Specs to read 按改动文件路由 applies-to（status -uall ∪ 分支 diff），按线过滤层
- 运行期占位符缺值报错而非写字面量（reviewer S1）：校验期用样本值放行 {slot}/{project}/{line}，运行期 renderStrict 复核——compose project 名变成 {project} 这种错很难事后发现

### Git Commits

| Hash | Message |
|------|---------|
| `f544a22` | feat(worktree): 声明式装配与 polyrepo 任务树——slots/env/steps 内建编排、Worktree env 与 Specs to read 注入 |

### Testing

- [OK] npx vitest run → 18 files / 537 tests 全绿（既有 461 + 新增 76）
- [OK] npx tsc --noEmit → 通过
- [OK] docs.test.ts 67/67：新 spec worktree-provision.md 登记、行数 137/200、applies-to 真实路径；design.md §6 与 workflow.md 逐字同步
- [OK] create:hook 既有 41 条 worktree 用例未改断言全绿 + 新增显式钉住「分支不被 nonllis 删」
- [OK] reviewer 复现的 3 个探针（占位符泄漏 / 端口越界 throw / 跨线 spec）修复后各有回归用例

### Status

[OK] **Completed**

### Next Steps

- non-erp 另开任务：把 worktree.json 改成声明式（slots/env/steps），wt_up/wt_down/wt_merge 退化为 occupied.command + 必要的 steps；验证 pnpm lockfile shim、docker 卷清理能否全部声明化
- biohub-platform 另开任务：worktree.json 配 members + branch 模板 wt/{line}/{slug}，twt.sh 退役；workflow.local.md 里「nonllis_worktree 在本仓库尚不可用」那行要删
- N1：状态文件加可选 base 字段，down 的分支处置文案优先用 up 时基底（现在用重算的 plan.base，主检出切过分支时文案会指向错误的 upstream）
- （Session 22 已修掉上面 N1 的实际效果：down 的保险丝上游改取 task.json.extra.worktree_bases[id]，不再用重算的当前分支）


## Session 22: nonllis_worktree polyrepo 三缺口：归档定位 / 线分支漂移守卫 / 线检出脏检查
<!-- nonllis:session 22 -->

**Date**: 2026-12-16
**Task**: 12-16-worktree-poly-gaps
**Branch**: `main`

### Summary

接手 biohub 任务树迁移之前先补掉交接单列出的三个 polyrepo 缺口：① `polyTaskJson` 活任务找不到时回落 `tasks/archive/<YYYY-MM>/<name>/task.json`（归档后 `down` 能读回 `line`；`up` 对归档任务报 `is archived`；`merge` 加 `is archived` 兜住 archive 半状态）；② `merge` 恢复线检出分支漂移守卫——`MemberPlan.base` 改权威基底（`task.json.extra.worktree_bases[id]`，仅 `worktree_path` 非空时采信），新增 `currentBase` 实测值，不一致整体拒 `align <lineCheckout> back to <base> first`；③ `merge` 守卫段新增线检出 tracked 脏检查（`--untracked-files=no`，`allow_dirty` 不绕过）与两条 fail-closed（`git status` 读不出就拒）。`down` 的分支保险丝上游随之优先用记录基底。新增 7 条回归用例（worktree-poly 8→15）、spec `worktree-provision.md` 同步。reviewer 派发两轮（首轮 2 应修 + 5 建议，次轮复核全通过、4 条 nit 已收）。

### Decisions

- 记录基底只在任务仍绑定 worktree（`extra.worktree_path` 非空）时采信：`down` 会清 `worktree_bases`，残留旧值被 `up` 采信会让新树从旧基底切出
- 漂移与线检出脏检查提到 merge 合并循环之前的守卫段（在 `steps.merge` hook 之前）→ 整次拒绝、声明 `nothing merged`、零 git 写，不存在逐成员部分合并
- fail-closed：`git status` 非零 / `uncommittedFiles` 返回 null → 拒（守卫自己失效不能当干净放行）
- `archivedTaskJson` 月份 `.sort().reverse()` 取最新（同名跳月归档合法，archive 只拦当月重名）
- 守卫顺序不变（`planPoly` 仍在前）：否则既有契约「members 配置但无 repos.json → repos.json is missing」失效；spec 措辞改成如实描述顺序
- 已知风险（未改，低概率）：线会话下「别线有同名活任务 + 本线归档目录有同名归档」时 `polyTaskJson` 挂到归档那份

### Git Commits

| Hash | Message |
|------|---------|
| `fd6e033` | fix(worktree): polyrepo 任务树补归档定位、线检出漂移与脏守卫 |

### Testing

- [OK] npx vitest run → 18 files / 544 tests 全绿（基线 537 + 新增 7）
- [OK] npx tsc --noEmit → 通过
- [OK] 红验证：stash 掉 worktree.ts 改动重跑 worktree-poly.test.ts → 新增 4 条全红（归档 down / 漂移拒 / down 记录基底 / 线检出脏拒），旧 8 条全绿
- [OK] reviewer 复核（runId del_pqfwl5_j3kx → del_pqmsev_l252）：5 项修复全部正确落地、无新引入缺陷；4 条 nit（注释/标题/工件措辞）已收

### Status

[OK] **Completed**

### Next Steps

- biohub-platform 另开任务：新增 `.nonllis/worktree.json`（members [backend, frontend] + root/branch 模板 + steps.up = frontend pnpm install）、删 `scripts/twt.sh`、改 workflow.local.md 三处 / task-worktree-parallel.md spec / AGENTS.md、清遗留任务树 `lines/yt/wt/dms-destroy-audit-merged-per-batch`
- 冒烟验证（biohub hy 线）：create → start → up → 改一行提交 → merge → archive + journal → down


## Session 23: 让 pi 与 Codex CLI 共享 nonllis 工作流
<!-- nonllis:session 23 -->

**Date**: 2026-12-17
**Task**: 12-16-codex-cli
**Branch**: `main`

### Summary

交付本地 Codex 插件，复用 pi 的四个工具和工作流，支持显式接续同一任务及既有项目免迁移使用。

### Decisions

- 两端共享工具、注入和任务定位逻辑。Codex 通过 Hook 与 MCP 独立核验线程、轮次、目录和客户线，保留纯 pi 的共享镜像行为。
- Codex 技能采用带插件命名空间的入口。构建只接收客户线变量名，发行配置沿用宿主审批策略。
- 同名任务归属不明时拒写。归档与工作树清理绑定实际任务，保留其他线指针和清理脚本写入的扩展字段。
- dispatch: worker=3(~5m36s,~5m36s,~8m11s) reviewer=4(~5m54s,~6m48s,~4m13s,~1m50s)

### Git Commits

| Hash | Message |
|------|---------|
| `a6e4b0c` | feat(codex): 让 pi 与 Codex CLI 共享 nonllis 工作流 |

### Testing

- [OK] npm run typecheck、npm test 通过，24 个文件共 599 项。git diff --check 及独立评审复验通过。
- [OK] Node 20.19.5 与 24.11.1 构建并验证 Codex CLI 0.172.0。以隔离 HOME、临时仓及回环模拟模型服务测试安装、技能加载、恢复、自动压缩、分叉、归档日志和卸载。
- [OK] 干净副本离线 npm ci、自定义 CUSTOMER_LINE 构建及 CLI 完整流程通过。另验 pi RPC 注册、卸载后 pi 扩展读回日志、临时 Git worktree 与多仓夹具。
- [OK] 归档核对提交计划 1/1。未使用真实外部模型或交互式 TUI，未修改用户全局配置。

### Status

[OK] **Completed**


## Session 24: 将 Pi 和 Codex 子代理派发与模型管理整合进 nonllis
<!-- nonllis:session 24 -->

**Date**: 2026-12-17
**Task**: 12-17-delegate-integration
**Branch**: `main`

### Summary

nonllis 0.2.0 提供共享五角色、双宿主派发、分层模型偏好和可独立复制的安装包。

### Decisions

- Pi 使用独立进程，Codex 使用原生子线程。两端只允许主会话管理任务，评审独立只读。
- 按字段叠加项目与设备偏好。只在显式安装时迁移校验通过的旧文件。Pi 旧扩展仅提示冲突。
- 三个独立评审分别复核安装与分发、Pi 运行器和任务工作流。修复了跨会话接管、任务树成员范围、跨角色续跑、较大事件截断、RPC 中止和原子写入等问题。
- dispatch: worker=3(~12m) reviewer=3(~7m)

### Git Commits

| Hash | Message |
|------|---------|
| `96f0747` | feat(delegate): 整合 Pi 和 Codex 子代理、模型管理及多设备安装 |

### Testing

- [OK] npm run typecheck、npm run build、npm test 通过，29 个文件共 655 项。独立临时目录离线安装依赖后也通过类型检查与构建。
- [OK] npm run test:pi 在 Pi 1.9.0 与 1.10.0 通过 354 项自检及 CLI 和 RPC 进程测试。
- [OK] npm run test:codex -- install、npm run test:codex 和 npm run test:delegate 通过，Codex CLI 0.178.0 使用本地响应服务。
- [OK] npm run test:install 通过。隔离设备验证旧版保护、偏好互不影响、项目与用户作用域、插件升级、卸载与文件清单。

### Status

[OK] **Completed**

### Next Steps

- 真实设备仍保留旧版配置。切换前核对 pi list 和安装预览，按 README 分端迁移。


## Session 25: 将 nonllis 安装、项目初始化与 submodel 配置统一为 CLI 命令
<!-- nonllis:session 25 -->

**Date**: 2026-12-17
**Task**: 12-17-nonllis-cli
**Branch**: `main`

### Summary

交付可离线全局安装的 npm 包，统一管理 Codex 和 Pi 集成、当前目录初始化及交互式和脚本化的全局子代理模型配置。

### Decisions

- 独立 CLI 的 submodel 仅管理当前用户全局偏好，拒绝项目参数和项目内配置路径，宿主保留既有项目覆盖。
- 保留旧安装入口，按白名单分发；多仓清单仍通过 nonllis_init 创建。
- dispatch: worker=2(并行各约5m) reviewer=1(初审约2m，复审约0.5m)。两位 DeepSeek V4.1 Flash worker 未写入文件，主线程完成实现。独立评审发现六项问题，修复及复验后通过。

### Git Commits

| Hash | Message |
|------|---------|
| `1ac5c7598f6a32cd2f67542ee56157ffab32a336` | feat(cli): 统一 Codex 和 Pi 安装、项目初始化与全局模型配置 |

### Testing

- [OK] npm run build、npm run typecheck、npm test 均通过，35 个测试文件共 690 项。
- [OK] npm run test:install 验证空缓存离线安装、升级、部分失败恢复、卸载和旧入口兼容。隔离伪终端验证两端交互确认及读回。
- [OK] npm run test:pi、npm run test:delegate、npm run test:codex -- install、npm run test:codex 全部通过。真实宿主使用本地模拟服务，未验证在线模型。

### Status

[OK] **Completed**


## Session 26: 并行窗口：借来的 active 指针不能当成自己的当前任务
<!-- nonllis:session 26 -->

**Date**: 2026-12-17
**Task**: 12-12-borrowed-pointer
**Branch**: `main`

### Summary

归档纯规划任务：PRD 已写全（借来的指针须显式标注、写操作默认目标只认本会话），未进入实现阶段，按用户要求归档。

### Decisions

- 用户要求直接归档，未走 start/finish 流程，任务从未进入 in_progress
- 无工作提交，journal 条目不带 commits
- dispatch: worker=0 reviewer=0

### Git Commits

(No commits - planning session)

### Status

[OK] **Completed**


## Session 27: Codex 和 Pi 的子代理模型选择器
<!-- nonllis:session 27 -->

**Date**: 2026-12-17
**Task**: 12-17-submodel-picker
**Branch**: `main`

### Summary

独立 CLI 从本地目录和角色快照列出模型，支持搜索、当前标记与手动回退。

### Decisions

- dispatch: 独立评审后过滤与思考等级冲突的 ID，复审通过。

### Git Commits

| Hash | Message |
|------|---------|
| `95299a9` | feat(cli): 为 Codex 和 Pi 提供可搜索的子代理模型列表 |

### Testing

- [OK] typecheck、build、693 项测试和 test:install 通过
- [OK] 隔离 HOME 伪终端双端搜索、保存与读回通过

### Status

[OK] **Completed**


## Session 28: 统一五角色提示词并发布 nonllis 0.2.1
<!-- nonllis:session 28 -->

**Date**: 2026-12-17
**Task**: 12-17-delegate-role-prompts
**Branch**: `main`

### Summary

重构五个角色及共享守则，Pi 新建模型偏好跟随包内提示词，保留定制内容，已发布并验证 npm latest。

### Decisions

- 四种分工完成状态与验收结论分开。Pi 仅以完整引用标记选择包内正文。
- 独立评审和版本复审均通过。补充五角色职责断言并在隔离副本验证角色错位会触发失败。
- dispatch: worker=0 reviewer=2(~2m)

### Git Commits

| Hash | Message |
|------|---------|
| `1756649` | feat(delegate): 重构五角色提示词并让 Pi 模型偏好跟随内置模板，发布 0.2.1 |

### Testing

- [OK] npm run typecheck、npm run build、npm test（699 项）通过。
- [OK] test:install、test:pi、test:delegate、test:codex 均通过。
- [OK] 发布包 83 个文件与清单一致，暂存区重建、线上下载包逐字节相同。npm latest 指向 0.2.1，空缓存安装后 nonllis --version 返回 0.2.1。

### Status

[OK] **Completed**


## Session 29: 统一主会话调度策略并发布 nonllis 0.2.2
<!-- nonllis:session 29 -->

**Date**: 2026-12-17
**Task**: 12-17-dispatch-guidance
**Branch**: `main`

### Summary

Pi 和 Codex 共用主会话调度指引，隔离原生子线程 Hook，已发布 npm 并核对 latest 与安装结果。

### Decisions

- Pi 通过系统提示和工具指引注入，Codex 通过 SessionStart 和首次初始化提供。子线程 Hook 在记录轮次前返回。
- 独立只读评审、修正后复审及发布前复审通过。统一 wait 与完成通知的读取说明，明确外部初始化后完整指引的加载时机。
- dispatch: worker=0 reviewer=3(~3m)

### Git Commits

| Hash | Message |
|------|---------|
| `a3aa253` | feat(delegate): 统一 Pi 和 Codex 主会话调度指引并隔离子线程 Hook，发布 0.2.2 |

### Testing

- [OK] npm run typecheck、npm run build、npm test 全部通过，702 项单测。
- [OK] test:pi、test:codex 及 install 模式、test:delegate、test:install 通过。
- [OK] npm 发布预演的 84 个文件与清单一致。暂存区单独重建包与发布包一致。公共 latest 为 0.2.2，SHA-512 匹配，空缓存安装成功，nonllis --version 输出 0.2.2。

### Status

[OK] **Completed**


## Session 30: 按任务范围授权本地提交，取消工作提交笔数门禁
<!-- nonllis:session 30 -->

**Date**: 2026-12-17
**Task**: 12-17-flexible-commits
**Branch**: `feat/flexible-commits`

### Summary

PRD 批准覆盖范围内必要的本地提交，归档列出实际工作提交并保留检查点守卫，工作树已合入 main。

### Decisions

- 工作提交默认一次，按逻辑拆合或追加修复，收尾独立。旧 commit_plan 按未知字段保留。查询部分失败与零匹配分开报告。
- dispatch: worker=2(~3m/~5m) reviewer=1(~2m)。Jason 负责提示与技能，Beauvoir 负责任务和归属测试，Pascal 独立只读评审通过。集成时更新了规范路由与 Codex 流程断言，复验通过。
- 本次仍由会话已加载的旧工具按 1/1 归档。新工具行为已通过隔离构建和真实 CLI 检验，未发布或更改全局安装。

### Git Commits

| Hash | Message |
|------|---------|
| `39a9b9e` | feat(task): 按 PRD 范围授权本地提交，归档列出实际工作提交 |

### Testing

- [OK] git diff --check、npm run typecheck、npm test 通过，34 文件 684 项。
- [OK] npm run build、npm run test:codex -- install、npm run test:codex 通过，验证双工作提交的归档及 journal OID。
- [OK] npm run test:pi 通过（348 项自检及真实进程），npm run test:install、npm run test:delegate 通过。
- [OK] 89d88fb 合入 main 后的文件树与工作提交一致。

### Status

[OK] **Completed**


## Session 31: 发布 nonllis 0.2.3 到 npm
<!-- nonllis:session 31 -->

**Date**: 2026-12-17
**Task**: 12-17-npm-release-023
**Branch**: `main`

### Summary

已发布包含灵活提交规则的 nonllis@0.2.3，公共 latest、下载包完整性及空缓存安装均已验证。

### Decisions

- 以 466d527 为基线，仅同步版本信息。通过暂存区隔离构建，未将工作区包文件的其他变更或 .openidea 纳入发行物。
- dispatch: worker=0 reviewer=1(~1m)。Descartes 独立只读评审通过，核对了暂存区、隔离快照、发行包清单、SHA-512 和测试记录。
- npm 接受上传后异步更新 latest。默认 tarball 地址曾缓存 404，待缓存刷新后重新下载和安装验证成功。

### Git Commits

| Hash | Message |
|------|---------|
| `e54de32` | chore(release): 发布 nonllis 0.2.3 |

### Testing

- [OK] npm ci、npm run typecheck、npm test（34 文件 684 项）、npm run build 通过。
- [OK] test:codex（含 install）、test:delegate、test:pi（348 项及真实进程）、test:install 全通过。
- [OK] npm publish --dry-run 预演与发行清单 83 个文件一致。公共 npm latest 指向 0.2.3，SHA-512 与本地一致，cmp 比对完全相同，空缓存安装后 nonllis --version 输出 0.2.3。

### Status

[OK] **Completed**


## Session 32: 按客户线创建任务与会话内动态切线
<!-- nonllis:session 32 -->

**Date**: 2026-12-18
**Task**: 12-18-polyrepo-session-line
**Branch**: `main`

### Summary

Pi 与 Codex 支持在项目根目录直接建线任务和切换会话默认线，工具、成员仓、规范与任务树跟随实际任务归属。

### Decisions

- create 的 line 仅决定单个任务归属，nonllis_line use/clear 独立保存或移除当前会话偏好，保留宿主 cwd 与轮次校验。
- dispatch: worker=2(~0m) reviewer=3(~4m)；pi、codex_tests 线程因模型无法读取派发内容未执行，主会话实现。review 线程独立评审及两轮复审通过。
- 修复平铺任务覆盖活动指针、平铺任务继承临时线和移除配置后误写平台任务。补测缺失配置时有无偏好及活动指针的组合，复审通过。

### Git Commits

| Hash | Message |
|------|---------|
| `0f06d39942db5ab2c26a15311974278bd7aba3d0` | feat(polyrepo): 支持按客户线创建任务与会话内动态切线 |

### Testing

- [OK] npm run typecheck、npm test（35 文件 693 项）、git diff --check 通过。
- [OK] npm run build、npm run test:codex -- install、npm run test:codex、npm run test:pi、npm run test:install 通过。npm run test:delegate 隔离回归通过。
- [OK] 隔离多仓夹具验证同轮切线建任务、跨轮恢复、分叉、拒写、工作树 up/status/merge/down、归档和日志。

### Status

[OK] **Completed**


## Session 33: 发布 nonllis 0.2.4 到 npm
<!-- nonllis:session 33 -->

**Date**: 2026-12-18
**Task**: 12-18-npm-release-024
**Branch**: `main`

### Summary

已发布支持按客户线创建任务和会话内动态切线的 nonllis@0.2.4，公共 latest 与空缓存安装结果均已核实。

### Decisions

- 从 2db8434 仅同步发行版本和任务材料，使用暂存树隔离构建，原有 package.json、package-lock.json 修改与 .openidea/ 均保留。沿用现有打包契约，无需新增规范。
- dispatch: worker=0 reviewer=1(~1m)。release_review 独立只读核对提交范围、隔离快照、发行文件与摘要，评审通过。
- 首次验证过期后重新核实版本未占用，用户完成新验证，npm 接受上传后等待公共 latest 更新。未推送 Git 或替换本机插件。

### Git Commits

| Hash | Message |
|------|---------|
| `630ac3c7ad1044e9213dcb7f255b796ef0a6cd40` | chore(release): 发布 nonllis 0.2.4 |

### Testing

- [OK] npm ci、npm run typecheck、npm run build、npm test（35 文件 693 项）通过。test:pi、test:codex（含 install）、test:delegate、test:install 均通过。
- [OK] npm publish --dry-run、发行清单 84 个文件及离线安装验证通过。公共 npm latest 为 0.2.4，SHA-512 与本地一致，cmp 比对无差异，空缓存隔离安装 nonllis@latest 后 nonllis --version 为 0.2.4。

### Status

[OK] **Completed**


## Session 34: 成本优先派发独立调研与实现任务
<!-- nonllis:session 34 -->

**Date**: 2026-12-21
**Task**: 12-21-cost-first-delegation
**Branch**: `main`

### Summary

统一两端主会话和各阶段的低成本单项派发规则，同步本机 Codex 技能、插件和全局指引。

### Decisions

- 预计可降低含交接及复核开销的总成本时，单项调研或获批实现也主动派发。主会话验收证据，按需接手。
- dispatch: worker=1(~2m) reviewer=1(~1.5m) researcher=1(~3m)。调研和实现经本机 Magpie 完成，未测费用。
- 独立评审通过。按 P3 建议限定有活动任务时附任务路径和 PRD，补充断言并重跑校验，原独立评审线程复审通过。

### Git Commits

| Hash | Message |
|------|---------|
| `c987ec52163b47c26bec399d17d001ba6d0964aa` | feat(delegate): 按预计总成本主动派发单项调研与实现 |

### Testing

- [OK] npm run typecheck、npm run build 通过。原环境 5433 和 8081 端口占用导致 5 项失败，bwrap --unshare-net 隔离后 npm test 694/694 通过。
- [OK] npm run test:pi、test:install、test:delegate、test:codex -- install 和 test:codex 均通过。
- [OK] 本机 nonllis doctor codex、安装产物比对、角色与脚本校验通过，两个角色各实际完成一次任务。

### Status

[OK] **Completed**


## Session 35: 为 acp-delegate 增加可逆的派发开关
<!-- nonllis:session 35 -->

**Date**: 2026-12-23
**Task**: 12-23-delegate-toggle
**Branch**: `main`

### Summary

支持按用户为 Codex 和 Pi 分别或同时切换派发，默认开启，关闭后由主模型完成工作与全量自检。

### Decisions

- 用户标记与模型偏好分离，明确关闭才允许所有档位自检。设置损坏暂停派发，保留独立评审要求。
- 首轮测试误写本机两个关闭标记，已核对并移除。写入接口改为显式传入环境，使用隔离宿主目录，真实用户层最终均为 on。
- 独立评审发现目录别名、配置异常提示冲突及项目外恢复问题。修复后复审发现校验依赖当前目录，分离目录识别与写入校验，补充回归后独立复审通过。
- 规划期调研因额度失败，主会话接手。执行与评审均完成，无取消或缺失交付。
- dispatch: worker=3(~6m) reviewer=3(~4m)

### Git Commits

| Hash | Message |
|------|---------|
| `05c43f154e7683a663a2b7ddd82fca6cab5e7024` | feat(delegate): 支持按用户切换 Codex 和 Pi 派发与单模型工作流 |

### Testing

- [OK] npm run typecheck、npm run build、npm test 全部通过，36 个文件共 717 项。
- [OK] npm run test:install、npm run test:codex -- install、npm run test:codex、npm run test:delegate、npm run test:pi 均通过，覆盖隔离安装升级、显式技能提示、恢复与压缩、Pi 单模型初始化至开发。
- [OK] 真实 CLI 使用隔离 HOME 验证 16 种同目录及别名组合，均拒绝跨端写入。git diff --check 通过。

### Status

[OK] **Completed**


## Session 36: 对比 nonllis 工作流与 acp-delegate 对任务效果和成本的影响
<!-- nonllis:session 36 -->

**Date**: 2026-12-23
**Task**: 12-23-workflow-delegation-benchmark
**Branch**: `main`

### Summary

搭建 Codex 和 Pi 四组基准，自部署 Qwen 完成首轮 12 次和分题复测，建立可重建的成本与效果基线。

### Decisions

- 按题固定宿主和模式，只比较配置匹配的完整四组。业务验收独立于流程产物。原始试跑 7/12，修正后采用当前配置的 10/12，保留所有失败及中间版本。
- 独立评审前三轮发现判题隔离、计量去重及缺组比较等问题，修复后复验。第四轮独立复审通过，并核对当前基线和报告。
- dispatch: worker=3(~25m 累计，题库约6m、计量约6m、报告约13m 含中断后接续) reviewer=4(~6m 累计，前三轮退修、末轮通过)

### Git Commits

| Hash | Message |
|------|---------|
| `89492879672f2f9bc99a5b8b134a42c3342b58f4` | feat(bench): 增加双宿主工作流与派发四组基准 |

### Testing

- [OK] npm run build:codex && node cli/build.mjs 通过。node --test bench/test/*.test.mjs 56/56，npm run typecheck 通过，npm test 765/765。
- [OK] node bench/run.mjs --offline --matrix 16/16。Pi 同步派发实机核验工具返回前启动 1 次，返回后仍为 1 次。
- [OK] Qwen 真实运行 32 次含修正复测。dist/bench/baseline-v2 的 12 条当前记录与配置、阶段及角色用量相符，报告重建 cmp 一致。

### Status

[OK] **Completed**

### Next Steps

- 复测时保留 dist/bench/baseline-v2，按题对照。优先观察完整流程的收尾上下文和结构化定位答案，多轮验证再调整策略。


## Session 37: 优化只读任务提示与基准分项诊断并复测 DeepSeek
<!-- nonllis:session 37 -->

**Date**: 2026-12-23
**Task**: 12-23-readonly-output-benchmark
**Branch**: `main`

### Summary

精简内置无任务提示并分开核算内容、格式和流程，DeepSeek 同配置优化前后严格通过均为 10/12。

### Decisions

- 原判题器与严格通过率保持不变，新增固定字段原因码，未知不计分母，费用按网关价表估算。
- 首轮独立评审指出说明中的方括号、JSON 特殊空白、临时元数据三项问题。实现者修复并复测后独立复审通过。
- dispatch: worker=3（累计约 10 分钟，Boole 负责提示、Galileo 负责报告、Newton 负责字段诊断及复修） reviewer=2（累计约 2 分 25 秒，Noether 首轮退修、Chandrasekhar 复审通过）

### Git Commits

| Hash | Message |
|------|---------|
| `ccb4d7291d72898b2e65f020fbbdb0e03a4f39d9` | feat(bench): 精简只读任务提示并分项诊断验收结果 |

### Testing

- [OK] npm run build:codex、node cli/build.mjs、npm run typecheck、npm test 778/778、node --test bench/test/*.test.mjs 70/70、npm run test:codex、npm run test:pi 和 --offline --matrix 16/16 通过。
- [OK] DeepSeek 12 次真实复测，冻结清单匹配，按阶段与角色对账，报告重建一致。两组定位题诊断 chain，单点修复 10 组有提前日志请求。

### Status

[OK] **Completed**

### Next Steps

- 按多轮同题复测定位链路与评审波动。


## Session 38: 轻量化重构 nonllis 与 acp-delegate 并完成三轮 DeepSeek 对照
<!-- nonllis:session 38 -->

**Date**: 2026-12-23
**Task**: 12-23-lightweight-workflow
**Branch**: `main`

### Summary

精简两端提示和工作流，补齐基准计量与流程诊断，三轮正式对照通过数提高，整体降本和收尾目标未达成。

### Decisions

- dispatch: worker=6(~43m) reviewer=4(~22m)
- 按线程累计约计。Archimedes 01a2a275-ee6b 负责计量，Turing 01a2a275-ee78 负责工具，Hooke 01a2a275-ee84 负责状态与接续，Hubble 01a2a275-ee91 负责技能与收尾。Heisenberg 01a2a293-3bfe 和 Ohm 01a2a293-b13f 分别补入口与工作流覆盖，主会话接手未完成的校验并集成。
- Pauli 01a2a28b 与 Sagan 01a2a29c 两轮评审未通过。修正评审未知、配置与脱敏、重复与缺失计量、同轮项目覆盖及多仓工作树说明并复验。Jason 01a2a2a7 独立复审通过，Dalton 01a2a2ad 复核规范及验收记录通过。
- 用户批准增加 12 次。旧版和同一修正版各 36 次，首次候选 12 次单列。另一次中断保留已知消耗，不参与配对。冻结后修正仅作离线验证，未变更真实样本。
- 正式严格通过 28/36 → 32/36。双开 7/9 → 9/9，每次成功估价降 17.8%，三轮总估价增 5.7%。Token 配对变化中位数增 11.8%，估价降 7.1%。实付及样本内必需评审结论未知。详见 bench/lightweight-results.md。
- 已将配置校验、计量、证据边界、内置档位渲染和收尾恢复写入 benchmark、tier、delegation、commit-workflow 四份规范。

### Git Commits

| Hash | Message |
|------|---------|
| `7b6bcfc014b0e4637b541a064218902921c8b0cb` | feat: 精简工作流和派发上下文并对比三轮基准 |

### Testing

- [OK] npm run build、npm run typecheck、npm test 47 文件 813/813、node --test bench/test/*.test.mjs 94/94、git diff --check 通过。项目无 lint 脚本。
- [OK] npm run test:pi（348 项及真实宿主）、test:codex、test:delegate、test:install 通过。五套工具参数结构一致。
- [OK] 旧版、修正版及当前检出离线矩阵各 16/16，首请求探针各 9/9。正式配置 36 个任务指纹完全一致。
- [OK] dist/bench/light-1223/verify.py --final 复算 84 条有效尝试和一次中断，脱敏证据包解压复算一致，交互报告两种屏幕尺寸各 176 种筛选组合通过。

### Status

[OK] **Completed**

### Next Steps

- 优先独立测量功能题的可选 worker 派发与主会话重复交接，以及保留完整审批证据下的收尾历史压缩。


## Session 39: 自动收尾与小改免任务
<!-- nonllis:session 39 -->

**Date**: 2026-12-23
**Task**: 12-23-auto-close-taskless-edits
**Branch**: `main`

### Summary

正式任务由主会话在工作提交与按需合入后调用一次 close，完成可恢复的归档、日志与收尾提交。符合条件的低风险小改可按规范直接交付。

### Decisions

- 小改仅限无活动任务、项目允许、单仓单层、至多两个文件且无契约和核心不变量改动。超界转正式审批，提交须另行授权。保留自定义规则，未迁移旧项目或修改本机安装。
- 主会话核对真实评审和验证，工具绑定完整工作 OID、客户线和预期文件状态。基准协议 4 以调用、回执及提交产物核实收尾。按 PRD 本任务沿用启动时的分步收尾流程。
- 多轮独立只读评审通过。修复临时线中断恢复、临时文件独占、流式工具名与调用 ID 复用、未知提前状态、校验与复核否定计数误判后复验。基准复审 Halley 01a2a2dc-5c59-7e12-8936-da3beeed2723 通过，核心恢复由 Mencius 01a2a2d8-ff74-7040-8a54-933d6576e94a 核验，最终证据复审 James 01a2a2e3-38eb-78c3-a843-6d3f49d86265 通过，对测试和评审两个字段核验 252 例，未留阻断。
- dispatch: worker=6(~19m) reviewer=8(~17m)（各阶段含并行的约计墙钟时间。4 个 worker 完成，工作流和基准 2 个线程由主会话接手并完成，8 个独立只读评审均有结论，首轮及后续发现均已修复复验并通过独立复审，无缺失或取消的必需评审。）

### Git Commits

| Hash | Message |
|------|---------|
| `c7093a5f8a4e1ae83e39648cbf1371142d13e726` | feat: 自动收尾正式任务并允许低风险小改免建任务 |

### Testing

- [OK] npm run typecheck、npm run build、npm test 52 个文件 877/877、git diff --check 与 git diff --cached --check 通过。项目无独立 lint 脚本。
- [OK] npm run test:codex -- install、npm run test:codex、npm run test:pi（348 自检及真实宿主）、npm run test:install、npm run test:delegate 通过。Pi 与 Codex CLI 各在隔离仓库调用 1 次 close 完成收尾。
- [OK] node --test bench/test/*.test.mjs 98/98、node bench/run.mjs --offline --matrix --out 临时目录 16/16 通过。使用本地模拟服务，未跑计费模型。

### Status

[OK] **Completed**


## Session 40: 定位并减少 close 重试与派发、评审的重复开销
<!-- nonllis:session 40 -->

**Date**: 2026-12-23
**Task**: 12-23-close-dispatch-efficiency
**Branch**: `main`

### Summary

完善两端收尾预检与交接提示，按次核对回执并完成两题四组配对。两版严格交付均为 8/8，Pi 工作流两组均一次收尾。

### Decisions

- independent review (acp_reviewer Schrodinger 01a2a340-fe09-7082-835a-7221fcf402d1, Epicurus 01a2a343-60ca-7c81-9c0b-ebcdc5cbe3bf, Hilbert 01a2a33e-3d87-7cb3-914e-ecff863607e2): 独立评审核对双端收尾、派发交接、基准回执和真实复测报告，修正分类与证据校验后复验及独立复审通过。
- 两版用同一冻结采集器。候选合计请求 121 → 99，Token 降 31.4%，估价降 18.6%，实付未知。Codex 四组合计 Token 升 19.3%。双开流程仅能确认评审启动，结论未知。每格一次，不作普遍推断。
- 复审修正输出乱序、复用 ID、异常与前置拒绝分类、报告证据一致性。收尾改为逐仓任务筛选、单笔 OID 查询。冻结后的提示和采集修订只做离线复验，配置指纹已隔离。
- 只读调研 Raman、Hubble 各 1 次，详见任务 research/baseline.md。沿用评审门槛。未升级插件，未推送。
- dispatch: worker=3（并行及原线程补充，约 21:51–22:07）。报告、派发、宿主分别为 Fermat 01a2a32b-e6f2-7660-81bf-a6104d098a85，Franklin 01a2a32b-e724-7e10-9e25-f35ae2e55ab3，Kuhn 01a2a32c-bbda-70b2-b8d1-46cb3f87ba2d。
- dispatch: reviewer=7（含复审，约 21:58–22:18）。初审和阶段复审 Feynman 01a2a331-ed4c-74f0-8f02-8253a65c4d21，Carson 01a2a338-93c0-77d2-8f5e-22d56858cc16，Maxwell 01a2a33b-3393-7173-a42e-ff9939795a83，Einstein 01a2a33e-16d3-72f2-acef-79f3fdf79ee3，Hilbert 01a2a33e-3d87-7cb3-914e-ecff863607e2。主会话逐行自检、核实修复与全部校验通过。
- 报告 bench/close-dispatch-results.md，本机复算包 dist/bench/efficiency-1223/evidence.zip。

### Git Commits

| Hash | Message |
|------|---------|
| `807384fec711b8c7a3a741fe867fbbfaf2e681bb` | feat: 精简收尾与评审交接，按次核对 close 回执 |

### Testing

- [OK] npm run build 与 npm run typecheck 通过
- [OK] npm test 全部 902 项通过
- [OK] node --test bench/test/*.test.mjs 全部 122 项通过
- [OK] node bench/run.mjs --offline --matrix 全部 16 组通过
- [OK] npm run test:codex、npm run test:codex -- install、npm run test:delegate、npm run test:pi、npm run test:install 全部通过
- [OK] 两版真实对照 16 个样本，逐项复算并生成配对报告通过
- [OK] 临时仓库任务归属及合入查询和 git diff --check 通过

### Status

[OK] **Completed**


## Session 41: P0 解耦日常派发与独立评审，增加 review 模式
<!-- nonllis:session 41 -->

**Date**: 2026-12-24
**Task**: 12-24-p0-review-mode
**Branch**: `main`

### Summary

新增按宿主选择的 review 模式，主会话完成日常工作，仅派发必需的独立评审。双端沿用原风险门槛并核验收尾证据。

### Decisions

- independent review (acp_reviewer 01a2a526-3817-7302-b659-a88154871731, 01a2a526-3824-7942-93e4-84682c667d2e, 01a2a526-3832-7073-abc6-2846e43d6dc1, 01a2a529-e729-77c2-96cb-6e43d8116d82, 01a2a52d-38a2-7a12-afdb-d089ece9d9ad, 01a2a52e-f1ab-7313-9d69-eb69b3e8cc35): 各分工独立只读评审与修复复审均已核实。Pi 角色及通知处理、Codex 指引和冲突报告、收尾及恢复、隔离对照、CLI 权限与并发切换、大小写重复标记均通过复验和独立复审。
- 保留 on 默认值。review 保留必需评审，off 沿用全档位自检。未调整本机偏好、安装或推送。
- 首轮发现标记切换、通知、项目冲突处理和计数问题。复审补齐并发回滚、目录别名、大小写冲突及同轮启动交接，修复后全量复验并分别重新独立评审。
- 两端离线同题各模式 8/8 交付。on 与 review 均收到 4 次模拟独立评审，额外派发 2 与 0 次，模拟请求 55 与 50 次。off 模拟请求 40 次。固定脚本不反映真实费用。大小写不敏感卷使用文件系统桩。
- dispatch: worker=3(~11m 并行) reviewer=9(~16m 分轮并行)。三名实现者负责 CLI、Pi、Codex，主会话负责共享工作流、close、对照与集成验收。初评线程 01a2a521-2ff4-7af0-82d2-3433e18ba632、01a2a521-300f-71b1-ade4-6611d1674fc6、01a2a521-3001-7451-8d8a-e71e74ad378d。
- 首次 close 预检将功能名中的“取消”误判为评审状态。核实未落盘后将结论改为“通知处理”，以原评审结果重试。

### Git Commits

| Hash | Message |
|------|---------|
| `e9d684d1402618b66902504c8784c1b8b312fb04` | feat: 增加仅派发独立评审的 review 模式 |

### Testing

- [OK] npm run build 与 npm run typecheck 通过
- [OK] npm test 全部 54 个文件 952 项通过，git diff --check 通过
- [OK] node --test bench/test/*.test.mjs 共 122 项通过
- [OK] npm run test:pi 的 353 项自检和临时宿主集成通过
- [OK] npm run test:codex -- install、npm run test:codex、npm run test:delegate、npm run test:install 通过
- [OK] node bench/run.mjs --offline --matrix 16 组通过，node bench/review-modes.mjs 24 组通过
- [OK] 隔离 CLI 读回权限、并发切换和大小写冲突检查通过，双端错误评审 OID 拒绝检查通过

### Status

[OK] **Completed**

### Next Steps

- P0 已完成。父任务与 P1–P4 保留，后续按相应 PRD 分别确认。


## Session 42: P1 精简每轮上下文，按需加载工作流规则和工具
<!-- nonllis:session 42 -->

**Date**: 2026-12-24
**Task**: 12-24-p1-context-on-demand
**Branch**: `main`

### Summary

精简 Pi 与 Codex 的每轮工作流摘要及五项工具说明，统一只读状态，增加含技能读取的离线多轮对照。

### Decisions

- independent review (acp_reviewer 01a2a549-c650-7020-82e2-3382f025a191，前轮 01a2a547-eb00-7362-b3b4-c0b59f35ee45、01a2a545-582c-7f30-9775-c213c82f8b8b): 独立只读复审核对两端三模式、审批与评审门禁、用户延后收尾要求、工作树与客户线、只读指针、工具契约及多轮计量。合并前检查点规则和历史快照判定均已修正，复验与独立复审通过。
- dispatch: worker=0 reviewer=3(~3m)
- 首轮评审要求恢复合并前整理 wip 和拒绝最新快照告警。补测修正后复审通过，又补上整轮缺少快照时拒绝旧状态的验证，最终独立复审通过。
- 两端当前配置均无可靠同轮工具发现，保留五个入口与参数。完整开发组含接续及一次读取技能，Pi 请求字节减少 3.41%，Codex 减少 2.34%。离线字节不可折算线上费用。

### Git Commits

| Hash | Message |
|------|---------|
| `33b4e61968fb099610fda64e00918d6d4312d865` | feat: 精简常驻上下文并按需加载阶段规则 |

### Testing

- [OK] npm run build、npm run typecheck、npm test（959 项）与 git diff --check 通过
- [OK] node --test bench/test/*.test.mjs（126 项）通过
- [OK] npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:install、npm run test:delegate 通过
- [OK] node bench/probe.mjs（9 组）、node bench/review-modes.mjs（24 组）、node bench/run.mjs --offline --matrix（16 组）通过
- [OK] node bench/context-probe.mjs 新旧版本各 20 次请求，复跑逐字节一致，验证通过

### Status

[OK] **Completed**


## Session 43: P2 精简普通任务的 PRD 和 Journal
<!-- nonllis:session 43 -->

**Date**: 2026-12-24
**Task**: 12-24-p2-compact-prd-journal
**Branch**: `main`

### Summary

普通 PRD 模板精简为三节，自动和手动日志按实际证据展开，兼容旧记录及中断恢复。

### Decisions

- independent review (acp_reviewer 01a2a58f-cc93-7030-a340-6808352aaeab，首轮 01a2a58d-336f-7463-90ff-88f53017aac4): 独立只读复审核对短模板审批、延后收尾、日志证据与多仓归属、新旧格式混排、轮转和跨版本恢复，双端复验与独立复审通过。
- dispatch: worker=0 reviewer=2(~3m)
- 按首轮建议补测两端未批准时仍为 planning，24 组正式任务延后时核对 HEAD 与任务、日志和索引不变，恢复后各收尾一次。
- 固定样例 PRD 21→10 行，日志 29→9 行，UTF-8 字节各减少 30.9% 和 16.3%。离线固定响应不推断费用或模型自主判断。保留本机安装版本。

### Git Commits

| Hash | Message |
|------|---------|
| `4a39dd5864a3dedfb659fc8d975f96d4a532d65e` | feat: 精简普通任务的 PRD 和开发日志 |

### Testing

- [OK] npm run build、npm run typecheck、npm test（967 项）、git diff --check 通过
- [OK] npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:install、npm run test:delegate 通过
- [OK] node --test bench/test/*.test.mjs（126 项）、node bench/review-modes.mjs（30 组）、node bench/run.mjs --offline --matrix（16 组）通过
- [OK] 临时 Git 仓新旧样例对照、旧版中断后新版恢复重放、Pi→Codex→Pi 接续验证通过

### Status

[OK] **Completed**


## Session 44: P3 将九个工作流技能的职责合并为四个核心技能
<!-- nonllis:session 44 -->

**Date**: 2026-12-24
**Task**: 12-24-p3-consolidate-skills
**Branch**: `main`

### Summary

将工作流整合为 init、start、check、finish 四个核心流程，保留两端九个入口和旧项目兼容。

### Decisions

- independent review (acp_reviewer 01a2a5ae-b320-75e2-8338-fff5bbb0bdb5，首轮 01a2a5ab-0acf-7b01-b901-e4b00e52c053): 独立只读复审核对四份核心流程、旧名与参数、两端打包、审批和评审门槛、只读状态与手动日志，修复后复验及独立复审通过。
- dispatch: worker=0 reviewer=2
- 首轮评审后恢复写规范前校验与复核门槛，补齐 Pi 规划模板包内相对路径和空项目旧状态入口保护，三种模式双端复验通过。
- 固定开发组完整请求字节 Pi 减少 5.60%，Codex 减少 0.30%。旧名组分别减少 14.72% 和 4.94%。固定响应不推断实际费用。保留本机安装版本。

### Git Commits

| Hash | Message |
|------|---------|
| `00f96be770ad078e52a94912f50b8101be1d84a8` | feat: 将九个工作流入口整合为四个核心流程 |

### Testing

- [OK] npm run build、npm run typecheck、npm test（971 项）、git diff --check 通过
- [OK] npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:install、npm run test:delegate 通过
- [OK] node --test bench/test/*.test.mjs（126 项）、node bench/review-modes.mjs（30 组）通过
- [OK] node bench/context-probe.mjs（两次各 20 条）、node bench/skill-probe.mjs（两版各 9 组）对照通过

### Status

[OK] **Completed**


## Session 45: P4 支持独立启用 Core、Workflow 和 Delegate
<!-- nonllis:session 45 -->

**Date**: 2026-12-24
**Task**: 12-24-p4-independent-core
**Branch**: `main`

### Summary

支持独立启用 Core、Workflow 和 Delegate，Pi 和 Codex 可按宿主关闭工作流并只读定位项目与已有任务。

### Decisions

- independent review (acp_reviewer 01a2a5f7-983a-7b01-b084-ab173621087f): 独立只读复审确认双端权限与恢复、排队派发、工作树归属、客户线和旧指针兼容、两端发行与对照及四份规范全部通过。58 个交付文件与评审摘要一致。
- dispatch: worker=0 reviewer=13(~32m)
- 主会话逐行自查。按各轮意见修复缓存权限、排队复核、任务定位和旧指针兼容后全量复验，独立复审通过。
- 固定 review 无任务三次查询，关闭 Workflow 完整请求字节 Pi 减少 25.77%，Codex 减少 7.11%。默认开启较 P3 增加 0.35% 至 0.54%。离线结果不推断费用，保留本机配置。

### Git Commits

| Hash | Message |
|------|---------|
| `3836faa2dac8cf688cf364c348c55639c732bf53` | feat: 支持独立启用 Core、Workflow 和 Delegate |

### Testing

- [OK] npm run typecheck、npm run build、npm test（1009 项）、git diff --check 通过，落地规范后复验通过
- [OK] npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:install、npm run test:delegate 通过
- [OK] node --test bench/test/*.test.mjs（126 项）、node bench/review-modes.mjs（30 组）通过
- [OK] node bench/context-probe.mjs 及 --core 重复对照、node bench/skill-probe.mjs 通过

### Status

[OK] **Completed**

### Next Steps

- 父任务综合验收单独推进。旧指针缺线时应先恢复仓库清单，再重新启用工作流并按名接续。


## Session 46: nonllis 轻量化改造第二阶段路线图与验收
<!-- nonllis:session 46 -->

**Date**: 2026-12-24
**Task**: 12-24-lightweight-roadmap
**Branch**: `main`

### Summary

P0 至 P4 综合验收四项通过，五项子任务共 20 项验收记录齐全，双端同仓接续和收尾重放通过。

### Decisions

- independent review (acp_reviewer 01a2a60c-6c25-7c53-851d-bdb2822353aa): 独立只读评审核对五份交付文件、归档追溯、两端接续、拒绝与重放、兼容和六组字节对照，四项验收通过。
- dispatch: worker=0 reviewer=1(~2m)
- 主会话逐行核对，按实际落盘回执正文验证重放，矩阵在隔离 Git 克隆执行。既有规范覆盖恢复顺序，无新增契约。
- 固定 review 及离线响应，P0 至 P4 开发组完整请求字节 Pi 减少 8.48%，Codex 减少 2.11%。请求数均为 7，不推算费用。

### Git Commits

| Hash | Message |
|------|---------|
| `01dbec8d88daecbddd9128940e1b257bb52193b1` | docs: 完成 nonllis 轻量化第二阶段综合验收 |

### Testing

- [OK] npm run build、npm run typecheck、npm test（1009 项）、git diff --check 通过
- [OK] node --test bench/test/*.test.mjs（126 项）、node bench/run.mjs --offline --matrix（16 格）通过
- [OK] npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:install、npm run test:delegate 通过
- [OK] node bench/context-probe.mjs 默认和 --core 对照、node bench/skill-probe.mjs 重复结果一致，node bench/review-modes.mjs 30 组通过
- [OK] 隔离副本 node bench/accept.mjs 及文档提取版各 10 轮 19 次请求通过，node legacy.mjs 两版恢复顺序验证通过

### Status

[OK] **Completed**

### Next Steps

- 旧指针没有客户线字段且仓库清单丢失时，先恢复原清单，再开启 Workflow 按名接续。P3 已有的直接新建覆盖指针风险建议另项处理。


## Session 47: 发布 nonllis 0.3.0 到 npm
<!-- nonllis:session 47 -->

**Date**: 2026-12-24
**Task**: 12-24-npm-release-030
**Branch**: `main`

### Summary

已发布 nonllis@0.3.0 到公共 npm，latest 为 0.3.0，线上包与评审包一致，空缓存全新安装通过。

### Decisions

- independent review (acp_reviewer 01a2a613-9eb8-7f43-87df-7215250dbcc6): 独立只读评审核对六行版本差异、两份任务文件、隔离拟提交树、100 个发行文件、预演和测试证据，发布前验收通过。提交树和实际发布包均与评审时一致。
- dispatch: worker=0 reviewer=1(~1m)
- 主会话逐行核验，沿用既有发行规范，无需改动。保留原有包文件改动与 .openidea/，未推送 Git 或升级本机插件。
- 通过浏览器恢复 npm 维护者身份并完成发布二次验证。npm 接受上传后，默认下载地址短时缓存 404，等待缓存刷新后再用两次独立空缓存安装验证通过。

### Git Commits

| Hash | Message |
|------|---------|
| `02a1f4e3a04e3d474b4978610f5ff3674ee5a344` | chore(release): 发布 nonllis 0.3.0 |

### Testing

- [OK] npm ci、npm run typecheck、npm run build、npm test（55 个文件 1009 项）、node --test bench/test/*.test.mjs（126 项）及 git diff --check 通过
- [OK] npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:install、npm run test:delegate 通过
- [OK] npm publish --dry-run、100 个发行文件核对、空缓存离线安装及 MCP 初始化通过，CLI 和 MCP 均为 0.3.0
- [OK] npm publish 上传成功，npm view nonllis dist-tags 确认 latest 为 0.3.0。公共 tarball 的 SHA-512 和 cmp 比对通过，空缓存 npm install -g nonllis@latest 后 nonllis --version 为 0.3.0

### Status

[OK] **Completed**


## Session 48: 接入 omp Core 与任务工作流
<!-- nonllis:session 48 -->

- **Date**: 2026-12-25 · **Task**: 12-25-omp-workflow · **Branch**: `main`
- 摘要　接入 omp Core、共享任务工具和九个工作流入口，隔离主会话指针并逐次校验工作区和设置。
- 提交　`b9b1495d108e86b2da0bef6666d45c4cc51f1b08` feat(omp): 接入 Core 与任务工作流
- 验证　npm test 全部 1021 项通过
- 验证　npm run typecheck 类型检查通过
- 验证　node test/omp/workflow.mjs lifecycle 和 entries 在 omp/19.8.14 通过
- 验证　npm run test:pi 真实宿主回归通过
- 验证　npm run build:codex && npm run test:codex 构建和真实 CLI 回归通过
- 复核　independent review (/root/review_final): 独立只读复审通过，主会话绑定、客户线、工具门禁、工作树配置变更拒写、九个入口、共享兼容性与规范均符合验收要求。
- 记录　修复无效选线值回显、初始化预检、关联工作树归属、失效偏好恢复、错误时恢复警告及工作树配置变更后复验通过。
- 记录　dispatch: reviewer=5（合计约 5 分钟），前三轮发现问题，第四轮及补规范后的最终独立复审通过。
- 待办　子任务 3 单独审批，继续验证 omp 原生 reviewer 身份和工具隔离，接入选择性提交及安全收尾。


## Session 49: 接入 omp 独立评审与安全收尾
<!-- nonllis:session 49 -->

- **Date**: 2026-12-25 · **Task**: 12-25-omp-review-close · **Branch**: `main`
- 摘要　接入 omp 原生只读独立评审、多笔选择性工作提交和可恢复的归档与日志提交。
- 提交　`d08f7042109e633b5d6cb16738333c6807dc19a2` feat(omp): 接入独立评审与选择性收尾
- 验证　npm test 全部 1054 项通过
- 验证　npm run typecheck 通过，Node 20.20.2 构建通过
- 验证　npm run test:pi 与 npm run build:codex && npm run test:codex 通过
- 验证　node test/omp/workflow.mjs lifecycle 和 entries、node test/omp/review-close.mjs review 和 close 在 omp/19.8.14 回环 Completions 通过
- 复核　independent review (/root/review_ids3): 独立只读复审通过，受管角色来源、只读请求、候选证据、选择性提交与中断恢复符合验收要求。
- 记录　dispatch: worker=0 reviewer=11（含修复及全量复验约 26 分钟）。首轮及多次复审发现多提交、工作树接续、依赖变化、Git 对象、构建兼容性、收尾预检、命令拦截、临时客户线及注册 ID 问题，逐项修复复验，最终独立复审通过。
- 记录　仅验证回环 Completions，无法核实请求隔离时保持待评审。主会话仍保留原生代码执行能力。
- 待办　子任务 4 另行审批，验证发行安装。


## Session 50: 交付 omp 插件与三宿主回归
<!-- nonllis:session 50 -->

- **Date**: 2026-12-26 · **Task**: 12-25-omp-release · **Branch**: `main`
- 摘要　交付 omp 独立插件和显式 CLI 管理，验证 profile 隔离、离线安装、原生评审收尾及三宿主四向接续。
- 提交　`ebc85938eed95e25c57537fdf3c5ddf00e64ea41` feat(omp): 交付独立插件与三宿主接续回归
- 验证　npm run build 和 npm run typecheck 通过
- 验证　npm test 全部 1056 项通过
- 验证　npm run test:install、npm run test:pi、npm run test:delegate 通过
- 验证　npm run test:codex -- install 和 npm run test:codex 通过
- 验证　npm run test:omp 通过，含离线 tgz、四向接续、独立评审和可恢复收尾
- 复核　independent review (/root/release_spec): 独立只读复审通过，确认插件白名单、宿主目录与开关隔离、原生安装保护和三宿主接续符合验收。
- 记录　dispatch: worker=0 reviewer=6（含修复与全量复验约 22 分钟）。前四轮发现目录别名、注册表与依赖冲突、备份及预演副作用，修复后分别通过实现与规范独立复审。
- 记录　Linux x64、omp/19.8.14 回环模型实测。保留原 all 范围，omp 显式启用。干净副本重建 tgz 哈希一致，未发布到注册表。
- 待办　子任务 5 五角色派发和模型偏好须另行批准。


## Session 51: 扩展 omp 五角色派发与模型偏好
<!-- nonllis:session 51 -->

- **Date**: 2026-12-26 · **Task**: 12-25-omp-delegation · **Branch**: `main`
- 摘要　为 omp 增加显式启用的五角色派发、原生模型和思考等级核验，保留默认 review、选择性提交与旧版升级回退。
- 提交　`9c163e01b2eb1f324977cec7a8ead62008bf8b19` feat(omp): 接入五角色派发与原生模型偏好
- 验证　npm run build、npm run typecheck、git diff --check 通过
- 验证　npm test 64 个文件 1061 项通过，更新规范后复跑通过
- 验证　npm run test:omp 通过，覆盖五角色、三模式、隔离、原生模型冲突、工作提交、归档和接续
- 验证　node test/omp/release.mjs upgrade 使用 43bcf10 旧包，review 和 off 升级回退通过
- 验证　npm run test:install、npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:delegate 通过
- 复核　independent review (Codex acp_reviewer /root/omp5_final): 独立只读复审核对全部 37 个文件、五角色来源和工具隔离、worker 的客户线与 Git 写入范围、模型授权、升级回退、选择性提交和规范，最终验收通过。
- 记录　前三轮评审指出跨线和嵌套仓、Git 归属及忽略规则、路径归一化、隔离参数、删除目录评审和旧版回退问题。修复并全量复验后 omp5_targets 通过，补规范后 omp5_final 复审通过。
- 记录　主会话核对批准范围，受管 worker 仅写当前选择性提交可见的文件。独立成员仓只读。未连接在线模型，实测 Linux x64、omp/19.8.14 回环 Completions。
- 记录　dispatch: worker=0 reviewer=5（合计约 6 分钟）


## Session 52: 验证 omp 宿主契约与最低支持版本
<!-- nonllis:session 52 -->

- **Date**: 2026-12-26 · **Task**: 12-25-omp-host-probe · **Branch**: `main`
- 摘要　复验 omp/19.8.14 的工具、会话、派发与选择性提交契约，补齐恢复后真实目录断言，保留两项原生能力缺口。

| Hash | Message |
|------|---------|
| `14c1e212d1ffe608cfe09f40445848b9db510601` | test(omp): 核对跨进程恢复后的真实会话和工作目录 |
| `9ae6a2adab5f48367037a7de3ebce8c98d3097d4` | test(omp): probe native host contracts |

- 验证　node --check 覆盖 fixture、probe、probe-extension 三个入口，通过
- 验证　node test/omp/probe.mjs runtime、session、safety 原版和修订版均成功复现，分别 5、6、5 项通过，另 2 项原生能力 unsupported
- 验证　隔离副本恢复后插入 /move，工作目录断言按预期拒绝错误目录，负测通过
- 验证　npm test 1061 项通过，修正归档链接后 npm test -- docs 87 项通过，git diff --check 通过
- 复核　independent review (Codex acp_reviewer /root/probe_archive): 独立只读复审通过。核对原提交、恢复后主会话身份及实际目录、正反例日志和归档链接，探针结果和能力限制符合验收范围。
- 记录　按用户指令在 Codex 接续原任务。原生派发钩子不能单独证明角色来源，工具表仅靠 setActiveTools 仍含 report_issue。后续产品层验证与探针结论分别记录。
- 记录　本次收尾 dispatch: worker=0 reviewer=3（约 1 分钟）。补齐恢复目录断言、修正报告链接并复验，最终独立复审通过。


## Session 53: 为 nonllis 添加 omp 原生宿主支持
<!-- nonllis:session 53 -->

- **Date**: 2026-12-26 · **Task**: 12-25-omp-support · **Branch**: `main`
- 摘要　完成 omp 原生支持两阶段验收，核实五个子任务均已独立评审并归档，确认三宿主接续、评审隔离、选择性收尾和五角色偏好。
- 提交　`6bdb8c6d555a1fee690c50d153f707c4d4074145` docs(omp): 汇总原生宿主支持与五项验收证据
- 验证　npm run build、npm run typecheck、npm test 通过，64 个测试文件合计 1061 项通过
- 验证　npm run test:install、npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:delegate、npm run test:omp 均通过
- 验证　node test/omp/release.mjs upgrade 使用 43bcf10 旧包验证 review 和 off 的升级回退通过，另测双 omp RPC 进程同仓 A/B/A 指针隔离通过
- 验证　node test/omp/probe.mjs runtime、session、safety 复验 16 项通过、2 项原生能力 unsupported，适配器拒绝角色遮蔽及工具越权用例通过
- 验证　git merge-base --is-ancestor 与归档记录交叉核验通过，五子任务六笔工作提交、五次归档、Session 48 至 52 及 33 个归档链接一致
- 复核　independent review (Codex acp_reviewer /root/omp_parent_close): 独立只读复审通过。父任务四份工件与评审哈希一致，五项验收均有回归日志和测试断言，子任务归属、归档、评审来源、日志索引及相对链接已核实。
- 记录　两项原生接口限制与适配器的拒绝用例分开记录。仅验证 Linux x64、omp/19.8.14 与本地回环模型，未进行线上发布。
- 记录　父任务收尾 dispatch: worker=0 reviewer=1（约 40 秒），复审通过，无需修复。
