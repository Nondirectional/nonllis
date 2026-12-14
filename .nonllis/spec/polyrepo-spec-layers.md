---
applies-to:
  - .nonllis/spec
  - skills/nonllis-update-spec/SKILL.md
  - skills/nonllis-before-dev/SKILL.md
  - prompts/nonllis-start.md
read-when: 决定一份 spec 放 shared 还是 lines/<line>；改 spec 分层的落点规则、update-spec / before-dev 的阅读顺序
max-lines: 70
---

# Spec 分层判据（`shared/` / `lines/<line>/`）

> 任务 12-14-spec-layer-policy 起生效，取代「客户差异写 lines、同步债写 shared」的旧口径。
> 注入形态与出现条件仍由 `polyrepo.md` §注入契约 定义；本文件只定**内容放哪层**。

## 判据：内容是否依赖某条线的分支

写 spec 前只回答一个问题：**这段描述里的类 / 方法 / 表 / 端点 / 行为，在不在本线检出上？**

| 答案 | 落点 | 内容 |
|---|---|---|
| 不依赖任何分支 | `shared/` | 编码规范（注释、日志、提交、质量、MapStruct、错误处理）、思维与流程 guide、平台根仓脚本手册（开线、发版、本地环境、任务树） |
| 在某条线的检出上 | `lines/<line>/` | 业务契约：类 / 方法行为、表结构、端点语义、前后端接口约定 |

判据里**没有「几条线有」这个维度**。「别的线也该有」不是分类依据——它要求作者在写入时对全部线做判断，在分叉数百个提交的仓库里答不准，答错就把单线内容写进 shared。而「这段描述的代码在不在本线检出上」用一次 grep 就能验证。

## 线 spec 只写本线为真的东西

- 不写其他线的落地状态：「YT 已落地 / HY 同步债」「其他线仍拦截」这类注记不进 spec。
- 同一契约多条线都有且实现已分叉 → **各线各一份**，允许内容重复。不允许一条线引用另一条线的契约文件：引用目标会随 cherry-pick 漂移，最终和写在同一份里一样不可信。
- 判断「本线有没有这个功能」的方法是读本线代码，不是读别的线的 spec。缺一份对应的 spec 就是本线没有。

## nonllis 不建模「同步债」

跨线同步要不要做、做到哪、谁还没做，是用户自己的交付管理问题，不是 spec 的分类维度。nonllis 因此**不提供**：同步债的目录分类、`task.json` 字段、doctor 检查、注入行。

旧规则把它塞进 shared 的代价是双向的：规范文件兼职做进度跟踪——spec 里满是他线状态注记（读的人得先剔除噪音才知道本线该做什么），债本身也没被真正跟踪（它不可查询、不可分配、不会过期）。

## 两层的读取顺序

**线会话**（注入有 `Line: <line>`）：两层各读各的，无先后也无优先级。`lines/<line>/index.md` 列本线业务契约，`shared/index.md` 列通用规范。两层是**分工**不是覆盖：`lines/<line>/backend/index.md` 与 `shared/backend/index.md` 可以同时存在（索引文件各列各的），但同一份内容不要两层各写一份，所以不存在「同名条目谁胜出」的问题。

**未定线会话**（`Line: (none …)`）：只有 `shared/` 可路由，没有业务契约。这类会话做派发、归档、journal，不写业务代码。

## 相关文件

- 注入行形态与出现条件：`polyrepo.md` §注入契约（`Spec layers:`）
- 落点规则执行手册：`skills/nonllis-update-spec/SKILL.md` 第 3 步
- 阅读顺序执行手册：`skills/nonllis-before-dev/SKILL.md` 第 5 步
