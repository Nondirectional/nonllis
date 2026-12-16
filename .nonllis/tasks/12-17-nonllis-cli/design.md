# nonllis CLI 设计

## 命令契约

```text
nonllis --help | --version
nonllis install|doctor|update|uninstall <codex|pi|all> [--dry-run]
nonllis init
nonllis submodel <codex|pi>
nonllis submodel <codex|pi> list
nonllis submodel <codex|pi> set <role> <model> [thinking] [--dry-run]
nonllis submodel <codex|pi> thinking <role|all> <level> [--dry-run]
nonllis submodel <codex|pi> reset <role> [model|thinking] [--dry-run]
```

- 两端共用 researcher、planner、oracle、worker、reviewer 短名，宿主前缀由适配器处理。批量调级须显式指定 all。submodel 每次只面向一个宿主。
- 统一解析并校验命令、目标、参数个数和选项，拒绝 --project 及未知参数。帮助、成功、明确取消返回 0，异常和用法错误非零退出，诊断写 stderr。预览执行相同校验，不创建文件或目录。
- 当输入和输出均为终端且未给操作时进入菜单，其他情况下等同 list。显式子命令永不发起交互。菜单用方向键选择角色及操作，输入模型 ID 或选择宿主支持的等级，可单字段重置。展示全局目标文件和变更前后值，确认才写入，Esc 或输入结束取消。模型清单依赖宿主会话工具，CLI 不猜测可用模型或读取凭据，见 codex/delegate/skills/submodel/SKILL.md:12-19。

## 发行与路径

1. 在现有构建流水线增加独立 CLI 构建步骤，复用 esbuild 打包 TypeScript 核心和所需解析依赖，目标 Node.js 20。保留独立安装脚本和宿主源码的相对布局。构建入口与 releaseFiles 清单同步更新，见 codex/build.mjs:22-27、delegate/build.mjs:10-17、delegate/release.mjs:12-44。
2. 从白名单准备的发行目录生成 npm 包，保留 name、version、pi 元数据，声明带 Node shebang 的 bin。发行清单剔除开发脚本与不必要的依赖，避免安装时拉取 Pi SDK。源码包仍支持本地开发。检查实际 tgz 中 .agents、.codex-plugin、.mcp.json 和模板均存在。用空缓存、临时 prefix 执行离线安装和重装，验证无需网络和仓库 node_modules。
3. 包根从实际入口文件位置解析，调用目录单独保留给 init 和安装冲突检查。两个宿主的数据目录在启动子进程前确定。非默认用户目录遵循 CODEX_HOME、PI_CODING_AGENT_DIR，防止切换 cwd 改变含义。对模型操作，拒绝会把目标转到项目配置的相对路径、链接或明确重叠的目录。路径异常时停止，不回退到另一层。
4. 全局 npm 包是宿主引用的固定来源。先在同一前缀安装新版 tgz，再执行 nonllis update <目标> 和 doctor。update 不下载 CLI。迁移旧来源时报告冲突和原路径，由用户从原来源显式卸载后重装。先移除宿主注册，再卸载 npm 包，避免悬空引用。

## 模块与数据流

| 模块 | 输入与职责 | 输出与边界 |
| --- | --- | --- |
| CLI 入口 | argv、调用目录、包根、用户目录、终端状态 | 校验后分发，渲染帮助、结果及退出码。无宿主会话依赖 |
| 安装适配器 | 操作与明确宿主，映射至 install.mjs 已有语法 | 复用双端预检与执行顺序，仅传白名单参数。旧脚本继续支持旧语法 |
| 初始化适配器 | runInit(cwd, packageRoot)，不传 repos | 显示 created、skipped 和 AGENTS.md 结果。仅此命令生成项目骨架 |
| 模型菜单和参数解析 | 读取全局快照，构造角色、字段、操作和值 | 两种入口共用同一份校验、变更预览与应用逻辑。列表不写盘 |
| Codex 适配器 | 仅用户层设置和受管角色 | 维护 acp-delegate.json 及 acp_*.toml，重开会话生效 |
| Pi 适配器 | 仅内置模板和用户角色 | 更新用户角色 Markdown 的 model、thinking，下次派发生效 |

### 宿主管理和初始化

现有安装脚本用首个宿主名表示 install，其他操作以动词开头。CLI 在边界做参数映射，不把任意参数透传给支持 --project 的旧脚本。子进程使用参数数组。保留 install.mjs:55-107、install.mjs:122-139 的冲突保护。两端同装先全部预检，宿主命令执行中途失败时报出已完成步骤及 doctor 恢复指引，不承诺跨宿主事务。

初始化直接调用 extensions/nonllis/init.ts:176 的 runInit，沿用模板预读、幂等和已有多仓声明的处理。无需模拟 Hook、MCP 轮次或读取任务指针，不改变宿主的轮次校验。

### 两端全局模型配置

- Codex 从 codex/delegate/installer.mjs:236-305 提取可复用的全局配置读取与写入逻辑，保持原独立脚本生成可用。只使用用户作用域，读取用户偏好和宿主继承值，角色有漂移时先提示安装或修复。预览后重新核对受管文件，再一并提交偏好和角色。禁止调用项目里的 Skill 脚本。
- Pi 现有 discoverAgents(cwd) 和 applyChange 会重新查找项目覆盖，见 extensions/delegate/agents.ts:195-235、extensions/delegate/submodel.ts:343-390。抽取不依赖 Pi UI 的字段编辑与校验逻辑，为 CLI 单独提供仅枚举用户目录和内置模板的读取器，预览、提交、读回都使用该读取器。将 YAML 解析器随 CLI 打包，避免引入整套宿主 SDK。旧宿主继续使用原发现策略。
- Pi 用户角色在 PI_CODING_AGENT_DIR/agents 下，默认 ~/.pi/agent/agents。首次修改从包内模板创建用户副本。保留用户正文、其他字段和旧式 provider/id:level 中未修改的字段。非法、同名歧义或非普通文件拒写。Codex 按原模型 ID 规则校验，Pi 使用 provider/id，等级按各自宿主校验。
- 变更前预检全部目标，校验写入前快照，避免菜单打开期间覆盖外部改动。单文件原子替换，多文件失败逆序恢复。并发变更导致无法恢复时报告具体路径。不得将项目偏好合并进全局值。已有项目覆盖由宿主在运行时处理，CLI 明示全局值的含义。

## 验证边界

所有测试使用临时 HOME、用户目录、npm 前缀和项目，覆盖从发行目录外启动、带空格路径、单宿主缺失、升级与卸载。终端测试覆盖确认、取消及管道输入。全局隔离测试在项目中预置同名角色、项目偏好、无效覆盖和脚本哨兵，比较执行前后的文件内容，确保未执行项目脚本，也未改动其他宿主。保留 test/install.mjs:10-65 对旧发行物、链接和冲突的回归。真实宿主验证使用隔离用户环境和本地模拟服务。
