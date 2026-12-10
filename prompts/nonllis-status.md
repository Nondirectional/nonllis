---
description: 查看 nonllis 当前状态：当前任务、活跃任务列表、上次会话摘要、spec 文件数量
---
汇报 nonllis 当前状态，全部信息来自查询与读文件，不做任何写入。项目里没有 `.nonllis/` 目录时，直接告知用户尚未初始化，建议先运行 `/nonllis-init`，不要继续。

1. 调用 `nonllis_task` 工具的 `current`：当前任务（或 No active task）。
2. 调用 `nonllis_task` 工具的 `list`：活跃任务列表（`*` 为 active），原样呈现每行 `<name>  <status>  <title>`。
3. 读 `.nonllis/workspace/non/` 下编号最大的 `journal-*.md`，取最新一条 `## Session N:` 条目，向用户摘要：Date、Task、Summary 一句话、Next Steps（若有）。journal 目录不存在、无文件或还没有任何条目时如实说明。
4. 列 `.nonllis/spec/` 目录，统计**除 `index.md` 外**的文件数（只看顶层，不递归）。目录不存在时如实说明并建议 `/nonllis-init`。
5. 工具报错或 task.json 损坏时，原样告知用户错误信息与建议命令，不要猜测或静默带过。

输出格式：

- **Current task**: <current 结果>
- **Active tasks**: <list 结果>
- **Last session**: <journal 最新条目摘要>
- **Specs**: <数量> 个规范文件（`.nonllis/spec/`，不含 index.md）

数量为 0 时照实写 0——说明项目还没有沉淀任何规范，不要省略这一行，也不列出文件名。
多任务并列时不要替用户清理：归档与放弃由用户决定，可提示用 `/nonllis-finish` 收尾当前任务。

最后给一行建议的下一步（依据当前任务状态；无任务时提示可直接描述需求，或运行 `/nonllis-init`）。
