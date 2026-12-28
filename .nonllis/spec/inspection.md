---
applies-to:
  - cli/inspect.mjs
  - cli/context.mjs
  - cli/check.mjs
  - cli/spec.mjs
  - cli/doctor.mjs
  - cli/draft.mjs
  - cli/local-files.mjs
  - extensions/nonllis/spec-advice.ts
  - delegate/context.ts
  - delegate/guides.mjs
  - extensions/nonllis/context.ts
  - test/unit/cli-context.test.mjs
  - extensions/nonllis/runtime.ts
  - codex/hooks.ts
  - omp/host.mjs
read-when: 增加只读项目查询、会话绑定、宿主最终指引或其来源时
max-lines: 80
---

# 只读预览与宿主指引

## 复用生成文本的路径

`nonllis context` 只展示本包对主会话新增的指引。启动、普通输入和压缩恢复分别由宿主生成。Pi 复用 `renderPiSections`，Codex 复用 `codexContext`，omp 复用 `ompContext`。不要调用写轮次、修指针或注册工具的入口。Codex 的轮次凭据与选线见 [codex-cli.md](./codex-cli.md)。

内置工作流经 `hostWorkflow` 与 `workflowTier` 处理。项目工作流和本地追加保留原文，缺块时显示缺口。只给实际展开的入口及兼容章节标来源。入口正文与宿主注入分开计算 UTF-8 字节。

## 显式指引和状态诊断

普通请求不会自动加载类型建议。只有主会话中独占第一行的单个白名单标记和非空请求才有资格。例子如下。

```text
[nonllis:research]
只读追踪配置，从哪一处开始生效？
```

- 每轮新建 `taskGuide`，只传固定建议给宿主。不能把用户正文拼入系统消息，也不能用指引赋予审批或评审权限。`context --guide` 只在 turn 阶段可用，不能叠加入口。Codex 的快照优先，未追加的建议不得计来源。
- 状态构造确认当前绑定、有效指针或无任务状态和非空规则块后才通知 `onReady`。保留关闭、无效设置、失效指针和真实告警的反例。启动段只检查宿主生成的诊断前缀。
- 曾经对整个快照搜索 `[nonllis-warning]`，项目仅在标题或本地规则中引用它，也会让三个宿主跳过建议。回归时要同时验证规则中写“看到 `[nonllis-warning]` 时暂停”仍可加载、真实告警仍阻止加载，并核对后续普通输入。区分宿主保留的历史消息和本轮新增内容。

## 先验证数据归属

- 新窗口使用独立身份。显式会话按指定宿主转换原始 ID。CLI 不回退到共享镜像或其他窗口。真实 Pi 和 Codex 在没有持有者时兼容有效镜像，但不授予派发权。CLI 读取 Codex 环境键以本包构建后的清单为准。
- 用 `inspectWorkspace` 预检检出、主仓、会话指针与登记的工作树，随后按当前客户线绑定。只读过滤也适用于其他窗口的摘要。已完成任务不能按遗留的 `worktree_path` 推断成员代码根，也不能给启动摘要选线。
- 在首次读取处校验类型。先于绑定的文件同样要覆盖。`readMetadataText` 以非阻塞方式复查普通文件，避免没有写端的管道挂起。候选任务、客户线、最新日志要核对各级目录和文件链接，避免读取外部数据后才拒绝。

选线、状态显示、派发的依据不同。曾经只在状态段屏蔽完成态，启动摘要仍会采纳原客户线。直接把缺少派发信息判为任务失效又会拒绝有效的旧镜像。修改这条链路时，要对照自有会话、无主镜像、他人持有和完成态，分别检查真实宿主启动、状态段、压缩恢复与 CLI。

## 规范命中与同轮变化

- `nonllis spec match pi --path src/file.ts` 是当前检出的显式预查，只看传入的逻辑相对路径。带 `--session` 时须验证指定的活动任务，才合并该任务计划与 Git 改动。可多次传 `--path`，用 `--json` 输出结构化结果。命中显示来源、完整路径、实际匹配的成员内路径（如有）、规则与匹配类别。路径解释见 [worktree-provision.md](./worktree-provision.md)。
- `renderSnapshot` 供三个宿主复用。在读取异步数据前保留原会话视图、任务与检出状态，返回前复核。用 `sameSessionView` 检查原工作区，避免只验证一次刷新后的对象。只读命令也要复查最初的绑定。
- `inspectionGuard` 对关联检出检查登记和分支。`checkoutStamp` 用于识别同一轮内可观察的 Git 目录与 HEAD 变化。它没有锁定工作区，不能代替下一轮重新绑定。遇到切换时丢弃混合结果，保留重新核对提示。
- 反例包括 Git 查询中切换任务、客户线或检出，任务记录不变但实际成员已变，以及当前检出和绑定检出都有同名副本。逐项检查启动、常规输入、恢复、查询和最终回执，不能把旧计划与新检出拼在一起。

## 未初始化的项目

`spec draft` 的根是调用目录。只探测固定候选和主检出清单，用 `localText` 限制读取量与文件类型。只输出已知脚本名和说明位置。例如 `scripts.test` 即使含环境变量也只生成 `npm run test`，不回显正文。链接和无写端管道用构建后的 CLI 做限时回归，避免同步读取挂住测试进程。

## 规范诊断和归档

`spec doctor` 与路由共用 `specPathResolver` 和原始元数据语义，保留 BOM 和规则里的 `./`。用完整清单判断显式前缀，只在绑定检出核实目标。部分任务树仍检查可见成员的裸规则，异地根成员缺文件时不能拿平台文件补。曾只核对归档名，误把另一线的同名活动提交归入旧任务。遇到同名目录跳过，多仓还要凭同一日志段的任务名和工作提交确认。历史原文不参与注入。

## Git 也可能写文件

`git status` 可触发索引刷新、监视器、过滤器、追踪文件或按需获取对象。读取分离索引本身也可能更新共享索引的时间。只读入口统一用 `inspectionExec`，限定命令、禁用传输、关闭跟踪、阻止转换，在发现分离索引时跳过索引查询并提示结果不完整。每次调用显式传入目录，见 [polyrepo-execfn.md](./polyrepo-execfn.md)。

例如用 `inspectionExec(cwd, warnings)` 绑定后调用 `exec('git', ['status', '--porcelain'], { cwd: member.root })`。直接用 `makeExec(cwd)` 会绕过只读保护，遗漏成员目录还可能查错仓。

## 正式任务预检

`explain` 和 `check` 共用绑定与计划。只把去重后的成员内路径传入收尾的路径判据。测试文件名不能证明新增覆盖，缺少行数和测试增量时不要填零。未命中计划风险的 normal 仍待核实。omp 在 on 和 review 模式下每笔正式工作提交都要受管独立评审。

曾把可查询的目录当成可收尾的目录。用 `cli-context.test.mjs` 对照当前线可读但跨线重名、成员回退和正常共享仓、任务仍在关联检出、omp 从子目录调用。故障时保留任务上下文，`check` 报阻碍并退出 2。退出 0 也不授予提交权限。

## 回归

构建后运行 `npm test -- cli-context index workflow context cli-package`。新入口要在临时 HOME 与真实临时 Git 下核对文件内容和修改时间，覆盖工作树、项目覆盖、失效会话、关闭、恢复和异常元数据。触及宿主路径还须用隔离的真实宿主对照输出。
