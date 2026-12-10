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
