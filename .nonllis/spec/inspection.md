---
applies-to:
  - cli/inspect.mjs
  - cli/context.mjs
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

## 先验证数据归属

- 新窗口使用独立身份。显式会话按指定宿主转换原始 ID。CLI 不回退到共享镜像或其他窗口。真实 Pi 和 Codex 在没有持有者时兼容有效镜像，但不授予派发权。CLI 读取 Codex 环境键以本包构建后的清单为准。
- 用 `inspectWorkspace` 预检检出、主仓、会话指针与登记的工作树，随后按当前客户线绑定。只读过滤也适用于其他窗口的摘要。已完成任务不能按遗留的 `worktree_path` 推断成员代码根，也不能给启动摘要选线。
- 在首次读取处校验类型。先于绑定的文件同样要覆盖。`readMetadataText` 以非阻塞方式复查普通文件，避免没有写端的管道挂起。候选任务、客户线、最新日志要核对各级目录和文件链接，避免读取外部数据后才拒绝。

选线、状态显示、派发的依据不同。曾经只在状态段屏蔽完成态，启动摘要仍会采纳原客户线。直接把缺少派发信息判为任务失效又会拒绝有效的旧镜像。修改这条链路时，要对照自有会话、无主镜像、他人持有和完成态，分别检查真实宿主启动、状态段、压缩恢复与 CLI。

## Git 也可能写文件

`git status` 可触发索引刷新、监视器、过滤器、追踪文件或按需获取对象。读取分离索引本身也可能更新共享索引的时间。只读入口统一用 `inspectionExec`，限定命令、禁用传输、关闭跟踪、阻止转换，在发现分离索引时跳过索引查询并提示结果不完整。每次调用显式传入目录，见 [polyrepo-execfn.md](./polyrepo-execfn.md)。

```js
// 错误。绕过了只读保护，默认目录还可能指向另一仓库。
await makeExec(cwd)('git', ['status', '--porcelain'])

// 正确。把同一受限适配器传给绑定和渲染，提示随结果返回。
const exec = inspectionExec(cwd, warnings)
await exec('git', ['status', '--porcelain'], { cwd: member.root })
```

## 回归

构建后运行 `npm test -- cli-context index workflow context cli-package`。新入口要在临时 HOME 与真实临时 Git 下核对文件内容和修改时间，覆盖工作树、项目覆盖、失效会话、关闭、恢复和异常元数据。触及宿主路径还须用隔离的真实宿主对照输出。
