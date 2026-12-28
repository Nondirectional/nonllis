---
name: submodel
description: 查看、设置或重置 acp-delegate 五个 Codex 子代理角色的持久模型和思考等级。用于 submodel 命令或明确的角色配置请求。跳过主模型切换、一次性派发和普通任务。
---

# 管理子代理模型

仅在主会话操作。默认使用本 Skill 目录下的 `scripts/submodel.mjs`，按本文件的实际位置解析绝对路径。项目与用户共用短名时，若当前可信项目也安装了 nonllis 的项目级角色和脚本，使用该项目的 `.agents/skills/submodel/scripts/submodel.mjs`。先核对安装来源与目标范围，不能执行不可信的项目脚本。用户明确指定本机作用域时选用用户级脚本。若目标作用域的脚本缺失、来源不明或 list 显示的路径不符，停止写入并提示对该范围运行 install，禁止改写另一层偏好。通过 Node 执行，不需要进入源码仓库。脚本自动定位当前安装作用域，禁止自行改写角色 TOML 或全局配置。

按字段依次采用项目 `.nonllis/agents.json` 的 codex 覆盖和共享设置、项目 `.codex/acp-delegate.json`、本机 `$CODEX_HOME/acp-delegate.json`、宿主继承。用户级安装只看本机和宿主。脚本只写安装作用域内的偏好和角色，reset 清除该层覆盖。项目设置优先时告知用户生效来源。不要用用户脚本代改项目，或自行改动共享设置。更新上层配置后重新执行对应范围的 install 同步。

- `$submodel` 或 `$submodel list` 运行 `node "<脚本绝对路径>" list`。展示五个角色的配置和作用域，继承项标为继承。若用户想交互选择，列出可用角色并询问要调哪一个。只查看时不写入。
- `$submodel models` 用当前会话的 `list_agent_models` 工具展示模型 ID 和各自支持的思考等级。没有该工具时说明无法获取清单，不猜测模型 ID。
- `$submodel set reviewer gpt-6.2-sol high` 将 `set reviewer gpt-6.2-sol high` 作为独立参数传给脚本。省略等级保留原值。允许只改模型。
- `$submodel thinking worker high` 仅修改思考等级。`$submodel thinking all medium` 批量调整五个角色。
- `$submodel reset reviewer` 清除当前作用域的两项偏好。追加 `model` 或 `thinking` 只重置该项。只有用户明确指定全部时才能用 `all`。
- `$submodel help` 调用脚本的 `--help`。上述写操作支持 `--dry-run`，预览后不继续写入。

接受自然语言及带 acp_ 前缀的角色名。仅在明确要求持久修改时执行写操作。修改前运行 list，能获取模型清单时核对目标模型和保留的等级。若组合不受支持，列出可选值让用户选择。不要把未经处理的输入拼成 shell 命令，逐个安全引用参数。遇到歧义、缺参或写入冲突时说明具体问题，不覆盖手改文件。

按脚本结果简报作用域和变更，区分预览与实际写入。新开 Codex 会话加载更新，已运行的线程不变。配置生效依赖宿主支持按角色派发。

模型和等级独立支持 auto。示例 `set all auto auto --strategy balanced --max-thinking high`，`set worker auto high`。策略可选 economy、balanced、quality。上限用 --max-thinking inherit 清除。仅核对固定值，auto 由主会话在派发时按 $acp-delegate 选择，受宿主授权限制。旧模型 ID 恰为 auto 时先提示歧义，禁止静默迁移。
