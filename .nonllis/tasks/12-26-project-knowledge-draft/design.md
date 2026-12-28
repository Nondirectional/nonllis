# 从项目入口和脚本生成可核对的知识草稿的设计约束

## 边界

可选分析项目结构、入口和验证命令，输出带来源、可核对的规范草稿。 从 cli/args.ts:27、cli/main.mjs:1、templates/spec-index.md:1、extensions/nonllis/init.ts:70 沿调用关系核实当前版本。与上一版本的结果对照，旧数据保留原语义。

## 行为与兼容

从可验证的目录、说明文档和包脚本提取项目知识，生成带来源的可选草稿。采用现有 CLI 和规范约定。

只读预览，无需项目重建。避免读取凭据或任意大目录，不执行项目脚本。用户规范和项目覆盖始终保留。

## 验证与回退

用无项目、单仓、多仓、链接与已初始化项目验证正确性、幂等与边界。 若候选退化，记录反例，修复或撤回候选，不影响已有任务、历史明细和用户偏好。

## 比较方法与入口

以 f684c6d 和留档 0.6.0 为基准。原 CLI 拒绝 spec draft --json，cli init 基线 306 项通过。新增独立的 spec draft，默认 Markdown，--json 同时给出结构化依据。比较临时空目录、已有规则、真实多仓夹具和异常文件的命中与前后状态。脚本只认固定验证名称，README 只引用行号，不输出原文。目标是获得可复核的入口和命令，不改动原有初始化、宿主与会话。此项不改变模型输入，用确定性 CLI 对照，不推断模型质量收益。

## 结果

在 Linux 临时用户目录的独立 Git 克隆中执行 `npm ci --ignore-scripts --offline && npm run build && npm run typecheck && npm test && npm run test:install && git diff --check` 通过，7205 项。首次用无 Git 元数据的源码包时，两项评测计划测试无法获取 HEAD，改用克隆后通过。专项复验可用 `npm test -- cli-draft cli-package`。运行 `node dist/cli.mjs spec draft --json` 在本仓找到 cli/main.mjs、三个验证脚本和 README 中的 typecheck 行，保留该入口。固定候选可能漏掉自定义目录和脚本，未做真实模型调用，无新增评测调用费。
