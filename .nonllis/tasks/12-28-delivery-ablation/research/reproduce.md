# 本机复算与边界

命令均从项目根执行。归档前将 `r` 换成活动目录中的 research。Node v24.24.0、Pi 1.9.0、codex-cli 0.180.0。使用本地 npm 缓存、Git 历史、已留存的两次研究原始目录和 Python 3，保留断言。明细、运行日志与完整 JSON 都只放在忽略目录。研究脚本随归档保留。

## 历史 high

```sh
h=dist/bench/iteration-04-08/p52-qwen
r="$PWD/.nonllis/tasks/archive/2026-12/12-28-delivery-ablation/research"
out="$PWD/dist/bench/ablation-1228-xhigh"
node .nonllis/tasks/archive/2026-12/12-26-stats-final-comparison/research/audit.mjs
```

上条需要主库已有的 dist/cli.mjs。按 P5.2 留档脚本与 comparison.json 全量深比。历史候选的 HEAD 是 1a5a462，叠加当时七个改动，保留 0.7.0 版本号。它与本轮 0.8.0 成包属于不同运行。历史构建 b56610107b014dea 与 ebcfc58bd199c0df，旧版 1,171 次、候选 1,166 次。各含 1,165 个终态、215 个完整区组。脚本只对手选开发题拆分字段，保留集只进入总量及分组汇总。

## 隔离重建与离线核验

```sh
d=$(mktemp -d)
python3 "$r/build.py" "$d"
(cd "$d/A" && node "$r/probe.mjs" && node bench/run.mjs --offline --matrix --parallel 4)
```

build.py 只克隆已提交内容，在临时目录固定 O 为 9dd87b1，A 和变体为 9c03a41。O 覆盖同一套 bench，六棵树逐份 diff 检查 bench 一致。每个包独立运行 npm ci 离线安装、npm run build、git diff --check。对照包 SHA-256 必须与历史包匹配。B 是 A 的独立重复 A′，同一文件树，不同运行 ID。

|版本|buildHash|包 SHA-256|
|---|---|---|
|O|f8d049835ac08f05|48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6|
|A、B|c7efffc5f2a443a7|2a59f474ac09f13e18ea5ea71588e772789a614873ccd05e7d3e08a10691f4de|
|W|fa9920002214f8af|17582e734f9027cf0a478a1de3ae332a74c157786c73ae3c85b92478753b6d49|
|C|057799cbfea1d9cc|e50ea8832a5e5c13d7032002215bd09f9f0c69309d6faa2d47941da01ec13813|
|M|fe16cc4b4de05e1d|7230613af168b7428b7671a2e124a3eff79ef5e661946916c8d0ff967c8c50b7|
|R|73c2b47c31161ab9|520f6758f4ae78d8843d73bd7f928b2bbd11dfbd4f7fb86945b5145453b8b016|

`git -C "$d/W" diff -- workflow.md` 及 C、M、R 对应文件可查完整补丁。W 只恢复 no_task 一句，10 使用独立 solo 文本。C 仅改非 omp 文案，仍禁止代写，旧句未逐项列举受保护目录。M 在 codex/guidance.ts 合并旧版 toggle 和 guidance 两句，不改 Pi 或开关。R 只恢复 reviewer 的核验和交付正文，包括首行格式。共享约束、权限、独立性、审批和收尾判据均未修改。每个因素同时涉及具体措辞和长度，不能再细分到某个词的影响。

Magpie 的 /v1/models 对 immvira-ai/qwen4-35b-a3b 声明 none、low、high、xhigh。本机 Pi 自定义模型缺少映射时会把 xhigh 截到 high。实验克隆用 thinkingLevelMap 显式启用。Codex 的主、子配置使用同一档。probe.mjs 用真实宿主连接模拟服务，分别观察两端主、子请求 xhigh，16 个错误模型、缺档、错误档位和双字段冲突用例均被拒。low 离线矩阵通过 24/24。两类模拟均不计入真实评分。

## 新测命令与离线分析

下列 preview 只生成独立清单。pilot、screen、confirm 会请求本机模型，复算已有结果时全部跳过。初次运行必须用空目录，不并发启动第二个执行器。

```sh
fresh=$(mktemp -d "$PWD/dist/bench/ablation-repeat-XXXXXXXX")
python3 "$r/run.py" "$d" "$fresh" preview
python3 "$r/run.py" "$d" "$fresh" pilot
grep '^EXPOSURE ' "$fresh/wA.log" | sort -u
# 先核对出站与终态再继续。首批 12 项属于第一轮。
python3 "$r/run.py" "$d" "$fresh" screen
# 仅筛选符合预设时，按入选顺序在同一条命令追加一至两个因素
# python3 "$r/run.py" "$d" "$fresh" confirm <因素...>
```

每批先比较预览和冻结计划，按题集轮换顺序，完成一批后再检查实际行和报告。严格网关先核对模型与原生字段，冲突请求无法发往上游。EXPOSURE 仅保存题名、轮次、组、API、角色、档位和八个存在位，按 W、C、M、R 每对先新后旧。标记取自指令，不采集回答。仅用主请求核对 W/C/M，仅用 reviewer 请求核对 R。命中代表文本送达，不代表模型采纳、后端执行了特定推理量或独立评审有效。平台模型名回显也不能识别实际后端。

```sh
(cd "$d/A" && node bench/report.mjs "$out/wW" --baseline "$out/wA" --json)
python3 "$r/analyze.py" "$h" "$d" "$out" > "$d/analysis.json"
sha256sum "$d/analysis.json"
```

analyze.py 对每份清单逐字段核对，包括主机、协议、配置、构建、轮次、组与运行。内存中替换六种身份字段、移除终态、重复终态和重复尝试共九例，均需拒绝。真实请求按题、轮、组、API、角色、档位和数量与事件核对。每组都复调实验版 bench/report.mjs。跨版本须匹配全部适用区组，同构建 A/B 在报告器中必须是 0 对，仅以清单和运行 ID 核实的独立结果计算波动。若已复验，分析命令末尾需加相同的因素列表。各输入摘要、耗时、缺项、成本、目标题逐轮转移和负对照见 analysis.json。复算需要原件，重新生成真实答案会引入随机性。

## 本次验证记录

- 初次 preview 冻结顺序和配置，plan.json SHA-256 为 `6983e4824fada760c4aba16be277d1d1186f5ca535ccc83c3b8da93847958c4f`。pilot 12 项 43 次请求。最后一次 arm-mismatch 停机后核对日志，按原 screen 命令从缺项恢复。analyze.py 只认可本次已核查的无效尝试 ID，仍要求同键另有唯一有效终态。新运行出现类似拦截须独立核查，禁止把未知问题转为通过。
- 本轮未追加 confirm。分析 JSON 的 SHA-256 应为 `eb3f8de5fc6e33b9b1388703c52b3890cd03b788aff9fdff22b0519308383d64`。完整结果留在 dist/bench/ablation-1228-xhigh/analysis.json。各份清单和明细的 SHA-256 在 JSON 内，旧、新档位由不同报告器核验。
- 在干净的 68410d6 本地克隆使用隔离 HOME，保留已提交的包描述和锁文件。依次通过 `npm ci --offline --ignore-scripts --no-audit --no-fund`、`npm run build`、`npm run typecheck`、`npm test`（74 个文件、7,241 项）、`node --test bench/test/*.test.mjs`（299 项）及 `git diff --check`。这两套测试有重叠。实验补丁用六包重建、回环原始字段检查、离线矩阵及真实终态另验。未变更用户现有包文件和安装环境。
