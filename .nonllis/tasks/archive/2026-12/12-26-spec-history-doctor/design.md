# 按路径检索历史经验并诊断规范健康度的设计约束

## 边界

按路径、历史任务、规范和 Git 记录推荐类似缺陷及回归测试，提供规范健康检查。 从 extensions/nonllis/spec-routing.ts:106、extensions/nonllis/session-line.ts:128、extensions/nonllis/journal.ts:1、cli/args.ts:27 沿调用关系核实当前版本。与上一版本的结果对照，旧数据保留原语义。

## 行为与兼容

复用路径匹配和任务归档，按代码路径与任务关联推荐相关历史经验。对规范来源、失效条目和覆盖缺口做只读诊断。

不引入额外索引服务。保持客户线隔离，历史材料仅作证据。核查旧指针丢失客户线时的接续风险，提供针对性回归。

## 验证与回退

验证有用命中、过期、无结果、跨线同名与旧指针边界，不自动采纳历史指令。 若候选退化，记录反例，修复或撤回候选，不影响已有任务、历史明细和用户偏好。

## 接口与比较方法

基点 c9b67c7。上版不支持 spec doctor，路由、会话与 CLI 对照 328 项通过。采用一个可选入口 `spec doctor <pi|codex|omp>`，无路径时诊断元数据，有显式路径或会话计划时补充覆盖缺口和历史。沿用 spec match 的绑定与逻辑路径，输出带来源的 matches、issues、history。无新增注入、持久化索引或写操作。

只在核实过的 Git 顶层查询有限 HEAD 历史，按独立 Task 行和唯一同线归档核对，再给出同次变更的测试路径。历史仅供复核，测试区分存在和失效。用本仓 extensions/nonllis/session-line.ts 对照 3836faa 与旧指针回归，临时项目核对空结果、跨线同名、规范失效及用户目录和 Git 修改时间。该独立 CLI 不改变宿主模型输入，以确定性对照验证，不推断模型质量。

## 实测

在 Linux 独立 Git 克隆和隔离用户目录执行 `npm ci --offline --ignore-scripts && npm run build && npm run typecheck && npm test && npm run test:install && npm run test:pi && git diff --check` 通过。7213 项测试，另有 Pi 自检 359 项。对照 `node dist/cli.mjs spec doctor codex --path extensions/nonllis/session-line.ts --json` 得到五项历史，含 3836faa、Session 45 和首位 test/unit/session-line.test.ts。用 `npm test -- cli-context session-line` 复核三端缺失清单时拒绝错误接续，未改指针。保留该诊断。

只查当前 HEAD 最近 128 笔提交的原路径，不跟随重命名。只参考最近八卷日志。存在性提示不能证明测试有效。四项未核实目标是本仓可缺省的 repos.json 与 worktree.json，不能据此删除规则。没有新增真实模型评测或调用费。

首审发现两处反例。三宿主均复现另一客户线同名工作提交错关联，改为存在同名活动目录就跳过，多仓额外要求日志工作提交行匹配。根成员为点号时裸规则误报其他成员缺少文件，改为核对可见成员。专项八项通过。

复审补充异地根成员和其他线文件探测反例，以及 ./ 前缀不会被路由的问题。复现后提取 specPathResolver 供既有路由和诊断共用，检查规范目标与测试时只看可见逻辑路径对应的检出。规范原始规则不能套用命令行路径的前缀修正。新增无路径诊断，复验共 7214 项。

第三轮补测部分成员任务树与未创建成员目录。明确成员前缀按完整清单识别，裸规则逐个核实实际可见成员。指向成员根的规则也检查目录存在。两项回归均先复现再修正，专项 12 项通过。

第四轮候选在临时克隆复验构建、类型、7216 项测试、离线安装及真实宿主回环 `npm run test:pi`、`npm run test:codex -- install`、`npm run test:codex`、`npm run test:omp` 通过。Node 22 执行 `node node_modules/vitest/vitest.mjs run cli-args cli-context cli-draft cli-package codex-mcp spec-routing session-line` 通过 312 项。

第四轮评审通过后，补规范和 BOM 回归。诊断读取元数据保留 BOM，与路由一致。沿用以上命令，最终候选全量 7217 项、Node 22 子集 313 项、构建、类型、安装、三端回环和差异检查全部通过。
