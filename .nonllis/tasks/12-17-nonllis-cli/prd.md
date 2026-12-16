# 将 nonllis 安装、项目初始化与 submodel 配置统一为 CLI 命令

Tier: large

## Goal

用户全局安装一次本地 npm 包后，就能从任意目录用 `nonllis` 管理 Codex 和 Pi 集成、初始化当前项目、调整当前用户的全局子代理模型，无需进入源码目录或启动宿主对话。

## Requirements

- **分发**　构建本地 `dist/nonllis-<version>.tgz`，使用 `npm install -g <本地包路径>` 离线安装，提供 `nonllis --help`、`--version` 和子命令帮助。支持 Node.js 20+，只用一个宿主无需安装另一个。沿用发行文件白名单，见 package.json:8-29、delegate/release.mjs:12-30。
- **宿主管理**　`nonllis install|doctor|update|uninstall <codex|pi|all>` 要求明确目标，均支持 `--dry-run`。Codex 安装工作流插件、五个角色和两个短名 Skill，Pi 注册扩展包。保留冲突预检、重复执行保护和 Hook 信任提示。update 只刷新已安装集成。见 install.mjs:55-107、install.mjs:122-139。
- **项目初始化**　`nonllis init` 直接在当前目录生成 .nonllis/ 骨架并维护 AGENTS.md 受管块，报告创建和跳过项。重跑只补缺和更新受管块。新建多仓清单继续使用 nonllis_init。见 extensions/nonllis/init.ts:145-176、prompts/nonllis-init.md:6-13。
- **模型管理**　`nonllis submodel <codex|pi>` 只管理所选宿主的当前用户全局偏好。终端进入交互菜单，展示五个角色的全局模型、思考等级、来源和目标路径，支持修改、预览、确认和取消。允许手输模型 ID，提示仅做格式校验。非交互环境无操作参数时只列出配置。
- **脚本调用**　两端均支持 list、set、thinking、reset，修改支持 --dry-run。可单独修改或重置模型和思考等级，保留另一字段。变更后说明何时生效。见 codex/delegate/installer.mjs:183-214、extensions/delegate/submodel.ts:152-176、extensions/delegate/submodel.ts:305-401。
- **全局边界**　新 CLI 不提供项目级模型配置，不接受 --project，不自动选择项目偏好或执行项目脚本。即使在已有项目中运行，submodel 也不读取项目覆盖计算全局值，不写任何项目文件。旧项目覆盖可能影响实际派发，帮助和结果需说明。见 extensions/delegate/agents.ts:195-235、codex/delegate/installer.mjs:236-264。
- **兼容与文档**　README 以 CLI 为主，说明两端安装、更新、迁移、卸载顺序和作用域。保留旧安装脚本、离线压缩包及宿主内入口。见 README.md:9-43、README.md:96-99。

## Acceptance Criteria

- [x] 在隔离 HOME、空 npm 缓存和临时全局前缀中离线安装 tgz，切到发行目录外可执行帮助与版本命令。包内含模板、隐藏的插件清单及两端运行资源，无开发环境或个人配置。错误参数非零退出且无写入。
- [x] 分别验证 codex、pi、all 的安装、诊断、更新、卸载和预览。单端无需另一端。双端任一预检失败时均不写入。重装无重复注册，卸载保留偏好与项目。原路径升级后两端仍能加载。参考 test/install.mjs:58-134。
- [x] 无宿主会话执行 init 与无参 nonllis_init 生成相同骨架。重复执行保留任务、规范、日志、AGENTS.md 块外内容和已有多仓声明。模板缺失时不产生半套骨架。参考 test/unit/init.test.ts:81-164、test/unit/init.test.ts:475。
- [x] 两端在终端中可选 reviewer、输入模型、预览、确认或取消。交互与脚本获得相同结果，管道调用不等待输入。验证单字段更新和重置、其余角色不变、非法值拒写、取消和预览零写入。
- [x] 从含项目覆盖及同名角色的目录和空目录执行 submodel，得到一致的全局结果。两端拒绝 --project。项目文件、另一宿主和包内模板保持原样。冲突或写入失败时拒写或回滚并报告未恢复项。
- [x] 新 Codex 会话和 Pi 下次派发在无项目覆盖时分别采用修改后的全局设置。旧安装与宿主入口回归通过。按 README 在隔离目录走通全流程，完成独立评审和复验。

## Plan

每片不超过 45 分钟，测试随对应实现交付。表中 cli-* 是本次新增的测试，所有安装和初始化均在隔离目录验证。

| 顺序 | 交付 | 验证命令 |
| --- | --- | --- |
| 1 | CLI 入口、参数校验、帮助和版本 | `npm test -- cli-args` |
| 2 | 发行清单、本地 tgz、离线全局安装 | `npm run build && npm test -- cli-package` |
| 3 | 两端管理命令、预检与旧入口兼容 | `npm run build && npm run test:install` |
| 4 | init 接入与模板定位 | `npm test -- cli-init init.test` |
| 5 | Codex 全局配置与脚本命令 | `npm test -- cli-codex delegate-install` |
| 6 | Pi 用户角色解析与全局路径隔离 | `npm test -- cli-pi delegate-roles` |
| 7 | Pi 模型修改、单字段重置与回滚 | `npm test -- cli-pi delegate-models` |
| 8 | 交互菜单、预览与非交互行为 | `npm test -- cli-menu cli-args` |
| 9 | 打包后全流程、升级、旧入口与 README | `npm run build && npm run test:install && npm test -- cli-package docs` |
| 10 | 类型、单元、真实宿主回归与独立评审 | `npm run typecheck && npm test && npm run test:pi && npm run test:delegate && npm run test:codex` |

## Decisions

- 已确认使用本地 npm 包，Codex 和 Pi 首版均支持安装管理及两种 submodel 操作方式。只允许配置用户全局模型。init 不新增多仓向导。
- 本次限制针对新 CLI。保留既有项目数据及宿主读取优先级，不迁移或清理项目设置。不扩展任务、日志、工作树命令，不发布到 npm，不替用户信任 Hook。
- 已批准 1 笔工作提交，涵盖实现、测试、文档和规划文件。另 1 笔归档与日志提交，不推送。

## 验证结果

- npm run build、npm run typecheck 和 npm test 通过，35 个测试文件共 690 项。使用空缓存离线安装真实 tgz，并在隔离伪终端内分别验证 Codex 和 Pi 的选择、预览、确认与读回。
- npm run test:install、npm run test:pi、npm run test:delegate、npm run test:codex -- install 和 npm run test:codex 均通过。宿主请求由本地模拟服务响应，未验证在线模型供应商。
- 独立评审发现 6 项问题，覆盖多行 YAML、全局目录隔离、等级保留、派发证据和部分失败恢复。修复并补充回归后复审通过。
