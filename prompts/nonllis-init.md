---
description: 初始化当前项目的 .nonllis/ 目录并接入 nonllis 工作流
---
Workflow 关闭时只提示如何恢复并停止。仅在明确要求初始化时执行。
请求参数 $ARGUMENTS

执行 nonllis 初始化。项目里已有 `.nonllis/` 目录时跳到第 2 步，否则按以下步骤：

1. 调用 `nonllis_init` 工具：单仓项目无参数；polyrepo 项目（纪律根下有多个独立 git 成员仓 + 客户线）
   按 `nonllis_init` 参数说明 传 `repos`（可选 `lines`）。已 init 过的项目重跑是幂等的：
   已有文件不覆盖，AGENTS.md 托管块按盘上 `.nonllis/repos.json` 的形态重写。
   它会在当前目录创建 `.nonllis/` 骨架：
   - `spec/index.md`（Pre-Development Checklist + Quality Check 模板）
   - `tasks/`、`workspace/non/index.md` + `journal-1.md`、`RUNTIME/`
   - `.nonllis/.gitignore`（内容 `RUNTIME/`）
   - 在 `AGENTS.md` 插入或更新 `<!-- NONLLIS:START -->…<!-- NONLLIS:END -->` 标记块（块外内容不动），然后返回创建的文件清单。
   不要自己手写骨架文件——由工具保证格式一致。

2. 若 `.nonllis/` 已存在（`nonllis_init` 工具会报告）：向用户说明 nonllis 已初始化、无需重复；重复执行不会覆盖已有任务与 journal。列出当前 `.nonllis/` 的实际内容即可，不做任何写入。

3. 初始化成功时，向用户列出生成的文件清单（含 AGENTS.md 标记块），并提示两点：
   - 本会话下一轮起扩展自动生效（每轮 `before_agent_start` 自动识别），无需 `/reload`
   - 下一步运行 `/nonllis-start status` 确认状态注入与 `nonllis_task` 工具可用

4. 说明（不执行，仅供用户知晓）：
   - init **不生成** workflow 覆盖文件；工作流默认用 package 内置 `workflow.md`，项目想整体覆盖就自建 `.nonllis/workflow.md`，想追加项目特例（如“提交前必须跑 `pnpm lint:py`”）就自建 `.nonllis/workflow.local.md`。
   - `spec/index.md` 是模板，项目规范随任务进行用 nonllis-check spec 逐次沉淀。
   - `RUNTIME/` 已写入 `.nonllis/.gitignore`，不会进版本库。
   - 旧项目要刷新 `AGENTS.md` 受管块（含小改免任务与 `nonllis_task close` 收尾说明），显式运行新版 `nonllis init` 即可；块外内容、定制工作流与已存任务数据保留，升级不扫描改写其他项目。
