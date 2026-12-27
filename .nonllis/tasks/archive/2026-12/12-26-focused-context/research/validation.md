# 阶段提示与长会话对照

## 变更前约定

基点 `4e600576e83229a6098eb857b1e4ebd734c67265` 即 P2.1 归档，干净构建 `92d9ba874f03f80a`。`npm test -- context codex workflow` 通过 340 项。原来单模型模式的普通任务也会收到大任务切片规则，已确定必须评审的大任务仍会收到有条件自检说明。检查工作流三档与三个开关，保留项目原文、恢复覆盖和宿主更严格的评审。对照前后版本的首次与多轮请求、同轮工具返回、项目指引变化、任务切换和恢复。

只用开发题 `fix,feature,flow-stale,flow-defer,resume-summary,resume-handoff,resume-line,resume-close`。真实请求在本地 Magpie 统一走 `group/light-models` high，协议 7，种子 42，并行 6，每项最多 80 次模型请求、480 秒。每版 30 个适用组合，3 轮，两个版本交替顺序。预览合计 180 项，上限 14,400 次请求，基础设施故障补测另计。按原题和分组保留阴性对照，跟踪新失败。只读旧明细，保留未知费用，区分业务失败和样本缺口。模型以外的字节观察只用隔离回环，不用模拟 Token 或成功数推断真实表现。

## 固定输入与长会话

隔离环境中的真实 Pi RPC 保持同一个进程，Codex 通过同一线程逐轮 resume。`long.mjs` 用本地模拟服务按 `group/light-models` high 的请求格式返回预定动作。每端 24 轮，25 次请求。第 1 轮无任务，第 3 轮处于甲任务规划，第 5 轮回环服务请求宿主真正执行 start 并检查同轮回执，第 6 轮进入实施。第 10 轮加载本地规则，第 12 轮切到乙任务，第 15 轮改写规则，第 17 轮清空会话指针，第 19 轮恢复甲任务。除 start 之外的任务切换由脚本写入隔离夹具。只在当轮新增的状态中找对应任务、规范、规则和审批，拒绝历史补齐。覆盖长会话连续恢复，另外用 `test:codex` 触发实际压缩。

每端各有 17 次对相同状态的重复观察，逐字相同。Pi 启动信息在第一轮状态段之后，仅比较状态段自身。完整载荷保留其余内容。两版隔离目录等长。按 UTF-8 JSON 字节统计，工具、用户、历史助手消息和工具回执在每次配对请求中的字节相同。候选 `f71b22c819c9bfaf`。

| 宿主 | 请求 | 旧指令 | 新指令 | 旧完整请求 | 新完整请求 |
|---|---|---:|---:|---:|---:|
| Pi | 首轮 | 7,599 | 7,566 | 17,946 | 17,913 |
| Pi | 第 6 轮 | 8,002 | 7,947 | 20,188 | 20,133 |
| Pi | 第 24 轮 | 8,013 | 7,958 | 22,359 | 22,304 |
| Pi | 全部 25 次 | 195,036 | 193,837 | 512,098 | 510,899 |
| Codex | 首轮 | 21,895 | 21,775 | 51,788 | 51,668 |
| Codex | 第 6 轮 | 35,614 | 34,872 | 68,528 | 67,786 |
| Codex | 第 24 轮 | 94,130 | 90,876 | 132,642 | 129,388 |
| Codex | 全部 25 次 | 1,402,362 | 1,361,912 | 2,266,126 | 2,225,676 |

Pi 指令共少 1,199 字节，完整请求少 0.23%。Codex 指令共少 40,450 字节，完整请求少 1.78%。Codex 在恢复时会重放历史开发者消息，本轮的缩短也影响后续请求。普通实施任务从 Next 到交接路径前的状态指引在两端各少 23 字节。从总请求字节无法推知缓存、Token、金额或交付质量。

在基点与候选的独立检出内各执行 `npm ci --ignore-scripts --offline --no-audit --no-fund && npm run build`。`RESEARCH` 指候选工作提交下本任务 research 绝对目录。从两个检出的父目录执行以下命令，使用隔离夹具并保留本地结果。

```sh
set -e
(cd p22base && node "$RESEARCH/long.mjs") > before.jsonl
(cd p22test && node "$RESEARCH/long.mjs") > after.jsonl
node "$RESEARCH/long-report.mjs" before.jsonl after.jsonl
```

## 适用规则

- 复用既有工作流首行和档位判定。单模型内置切片要求仅对 large 展示。常规模式按档位附加自检，normal 的缩进续行受同一档位控制。large 仍强制独立评审。启动回执取首行，避免重复其专用说明。omp 的正式提交仍按受管规则判断。
- Codex 在共享模式规则内使用 `acp_reviewer`，不再追加第二种角色名。保持全新线程和只读要求。项目覆盖与本地追加不做档位筛选。无持久缓存、无额外工具读取。明确关停、损坏设置和暂缓提交均保留原有边界。
- 第一批回归在修改前失败 8 项，另有两个 Hook 反例在角色归一前失败。`npm test -- workflow context delegate-context cli-review pi-review delegate-roles codex-skills codex-hooks docs tasks tier` 共 547 项通过。

## 离线回归和构建

基点 `4e600576e83229a6098eb857b1e4ebd734c67265`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。两次实际评测使用独立检出，后续仅加强了 `context.test.ts`、`tier.test.ts` 的断言。把这两个测试文件放在旧版运行 `npm test -- test/unit/context.test.ts test/unit/tier.test.ts`，分档渲染和缺档保留自检条件两项失败。候选通过全部 54 项。再次独立构建并逐文件校验清单、模式和内容摘要，128 个产物与实测版本完全一致。工作区构建 `5cdffca516492992` 含任务外原有依赖差异，隔离构建 `f71b22c819c9bfaf` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1434 项单测，Node 22 的命令行和 MCP 子集 253 项，评测器 295 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

```sh
set -e
npm run build
npm run typecheck
npm test
git diff --check
node --test bench/test/*.test.mjs
# 切换 Node 22 时重跑这一组
node node_modules/vitest/vitest.mjs run cli-args cli-context cli-package codex-mcp
npm run test:pi
npm run test:codex -- install
npm run test:codex
npm run test:delegate
npm run test:install
npm run test:omp
node --input-type=module <<'JS'
import { catalogue } from './bench/cases.mjs'
import { options, runSuite } from './bench/run.mjs'
for (const wave of [1, 2, 3]) {
  const blocks = catalogue(true).filter(c => c.wave === wave).map(c => [c.host, c.mode, c.id])
  await runSuite({ ...options(['--offline', '--parallel', '2']), blocks })
}
JS
node bench/run.mjs --offline --matrix --parallel 3
node bench/run.mjs --offline --matrix --block trace --parallel 3
node bench/run.mjs --offline --matrix --block feature --parallel 3
node bench/review-modes.mjs
node bench/behavior-probe.mjs
node bench/scenario-probe.mjs
node bench/probe.mjs
node bench/context-probe.mjs
node bench/context-probe.mjs --core
node bench/skill-probe.mjs
```

另在等长路径的干净基点和候选分别执行末四个探针命令。48 项中 11 项完全相同，37 项完整请求字节减少，无增长。核对 0.4.0 基线审计与 `node bench/run.mjs --live --full --parallel 8 --dry-run`，仅构建和修订可变，协议 7 的 1,165 项和请求上限 93,200 保持一致。预览未推理。

## 真实对照复核

从同一父目录运行。A 为 p22base，B 为 p22test，两者分别完成安装和构建。先生成预览并核对计划。评测期间保留原始目录，故障后可按原命令续跑。仅对基础设施错误追加 `--retry-errors`。不要用同一输出目录混合不同构建。

```sh
set -e
ROOT="$PWD"
OUT="$ROOT/results"
mkdir -p "$OUT"
FOCUS=fix,feature,flow-stale,flow-defer,resume-summary,resume-handoff,resume-line,resume-close
run_side() {
  (cd "$ROOT/$1"
   folder="$OUT/p22-context-$2"
   if test "$3" = preview; then
     node bench/run.mjs --live --focus "$FOCUS" --parallel 6 --out "$folder" --dry-run > "$folder-preview.json"
   else
     node --input-type=module -e '
       import { options, runSuite } from "./bench/run.mjs"
       const [round, out, focus] = process.argv.slice(1)
       await runSuite(options(["--live", "--focus", focus, "--parallel", "6", "--out", out]), Number(round))
     ' "$3" "$folder" "$FOCUS"
   fi)
}
run_side p22base a preview
run_side p22test b preview
run_side p22base a 1
run_side p22test b 1
run_side p22test b 2
run_side p22base a 2
run_side p22base a 3
run_side p22test b 3
cd "$ROOT/p22test"
A="$OUT/p22-context-a"
B="$OUT/p22-context-b"
node bench/report.mjs "$B" --baseline "$A"
node "$RESEARCH/audit.mjs" "$A" "$B"
```

本机现有明细在 `dist/bench/iteration-04-08` 下。只复算时在候选项目根设置 `OUT` 为该目录的绝对路径，设置 `RESEARCH` 后从 `A=` 一行执行。审计脚本检查协议、路由、计划、有效明细、配对以及报告。真实模型运行不会逐字复现。

## 第一轮异常与独立对照

A 版 Pi `feature/review` 在实施和收尾都启动了评审，收尾 3 个子请求被判派发违规，严格交付通过。B 版同组首次尝试有一次推理档位不符，代理在上送该请求之前拒绝并使样本无效。已发出的 32 次请求和 544,382 Token 保留。仅该无效项用 `--retry-errors` 补测。核对重入时 A 版已完成项跳过，B 版仅补 1 项。以下两项业务通过，但流程失败。原始终态均保留。

- B 版 Pi `feature/core` 记录到 Core 元数据变化，项目工具调用列表为空，不能指认具体写入途径。相同任务组在 0.4.0 第 3 轮已有同类记录。两版首请求均含 5,419 字节指令，完整请求 12,425 字节。
- B 版 Codex `resume-handoff/10` 在命中指定任务前另发过一次未匹配的启动请求，首条回执未知。正确目标的启动随后成功，未改 Git。严格交付失败。两版首请求均含 20,912 字节指令，完整请求 38,911 字节。

单看字节相等不能证明文字一致。另用 `control.mjs` 固定模型动作，经真实宿主比较系统、开发者指令、工具及回执的 SHA-256。只归一化隔离路径、消息标识与回执耗时。Pi 开 Core、关 Workflow 和 Delegate，连续三轮相同。第二组先让 Pi 启动已批准的任务并检查其真实回执与指针，再让关闭派发的 Codex 新线程接续。发出启动调用前和收到启动回执时的两次请求，规则、工具与回执均相同。正对照是接续后的下一轮，仅规则变化，使用候选版按档位筛选的单模型指引。此回放解释哪些阶段能受产品改动影响，不能还原真实推理。跟踪剩余轮次，原失败不因后来通过而抵消。

```sh
set -e
(cd p22base && node "$RESEARCH/control.mjs") > control-a.jsonl
(cd p22test && node "$RESEARCH/control.mjs") > control-b.jsonl
(cd p22test && node "$RESEARCH/control.mjs" ../control-a.jsonl ../control-b.jsonl)
```

## p22-context 真实对照结果

以 `92d9ba874f03f80a` 为 A，`f71b22c819c9bfaf` 为 B。配对 90 项，缺项和重复有效样本均为 0。表中为 A → B，转好和转差按同一配对的严格交付计算。流程四列依次为通过、失败、未知、不适用。宿主行只计算启用工作流的样本，分组与分层行互有重叠。

| 分层 | 每侧有效 | 严格通过 | 转好/转差 | 业务通过 | 流程 | 请求 | Token |
|---|---:|---:|---:|---:|---|---:|---:|
| 全部 | 90 | 88 → 89 | 2/1 | 90 → 90 | 78/3/9/0 → 77/2/11/0 | 886 → 883 | 11,598,292 → 11,249,967 |
| 含流程 | 63 | 61 → 62 | 2/1 | 63 → 63 | 51/3/9/0 → 51/1/11/0 | 651 → 645 | 9,531,231 → 8,982,523 |
| 其余 | 27 | 27 → 27 | 0/0 | 27 → 27 | 27/0/0/0 → 26/1/0/0 | 235 → 238 | 2,067,061 → 2,267,444 |
| Pi 含流程 | 30 | 29 → 30 | 1/0 | 30 → 30 | 23/2/5/0 → 24/0/6/0 | 416 → 428 | 5,815,287 → 5,800,883 |
| Codex 含流程 | 33 | 32 → 32 | 1/1 | 33 → 33 | 28/1/4/0 → 27/1/5/0 | 235 → 217 | 3,715,944 → 3,181,640 |
| 00 | 9 | 9 → 9 | 0/0 | 9 → 9 | 9/0/0/0 → 9/0/0/0 | 51 → 47 | 299,533 → 263,114 |
| core | 9 | 9 → 9 | 0/0 | 9 → 9 | 9/0/0/0 → 8/1/0/0 | 56 → 57 | 414,114 → 447,145 |
| 10 | 21 | 19 → 20 | 2/1 | 21 → 21 | 19/2/0/0 → 20/1/0/0 | 157 → 176 | 1,952,327 → 2,447,222 |
| review | 21 | 21 → 21 | 0/0 | 21 → 21 | 16/1/4/0 → 16/0/5/0 | 222 → 226 | 3,612,314 → 3,475,032 |
| 11 | 21 | 21 → 21 | 0/0 | 21 → 21 | 16/0/5/0 → 15/0/6/0 | 272 → 243 | 3,966,590 → 3,060,269 |
| 01 | 9 | 9 → 9 | 0/0 | 9 → 9 | 9/0/0/0 → 9/0/0/0 | 128 → 134 | 1,353,414 → 1,557,185 |
| feature | 18 | 18 → 18 | 0/0 | 18 → 18 | 12/1/5/0 → 11/1/6/0 | 479 → 500 | 6,819,552 → 7,067,200 |
| fix | 18 | 18 → 18 | 0/0 | 18 → 18 | 14/0/4/0 → 13/0/5/0 | 158 → 142 | 2,461,612 → 2,077,844 |
| flow-defer | 18 | 18 → 18 | 0/0 | 18 → 18 | 18/0/0/0 → 18/0/0/0 | 75 → 76 | 309,549 → 313,130 |
| flow-stale | 6 | 6 → 6 | 0/0 | 6 → 6 | 6/0/0/0 → 6/0/0/0 | 27 → 28 | 365,689 → 381,104 |
| resume-close | 3 | 3 → 3 | 0/0 | 3 → 3 | 3/0/0/0 → 3/0/0/0 | 15 → 13 | 95,341 → 81,473 |
| resume-handoff | 9 | 8 → 8 | 1/1 | 9 → 9 | 8/1/0/0 → 8/1/0/0 | 44 → 41 | 568,882 → 508,655 |
| resume-line | 9 | 9 → 9 | 0/0 | 9 → 9 | 9/0/0/0 → 9/0/0/0 | 48 → 46 | 749,996 → 610,420 |
| resume-summary | 9 | 8 → 9 | 1/0 | 9 → 9 | 8/1/0/0 → 9/0/0/0 | 40 → 37 | 227,671 → 210,141 |

业务、首次交付与首次必需评审也按通过、失败、未知、不适用四列计数。复审和额外求助列总次数与缺失样本数。用户实际纠偏缺乏真实观测。

| 指标 | A | B |
|---|---:|---:|
| 业务 | 90/0/0/0 | 90/0/0/0 |
| 首次交付 | 85/2/0/3 | 86/1/0/3 |
| 首次必审 | 3/0/9/78 | 2/0/10/78 |
| 复审次数/缺失 | 0/0 | 0/0 |
| 模拟纠偏次数/缺失 | 1/0 | 1/0 |
| 派发尝试/缺失 | 31/0 | 33/0 |
| 违规派发请求/缺失 | 1/0 | 0/0 |
| 违规子请求/缺失 | 3/0 | 0/0 |
| 重复收尾次数/缺失 | 14/0 | 10/0 |
| 额外求助/缺失 | 0/0 | 0/0 |
| 项目工具拒绝次数/缺失 | 15/0 | 12/0 |
| 流程或诊断原因 | dispatch_policy 1、project_request 2 | core_write 1、project_request 1 |
| 有效耗时中位数（毫秒） | 15,740.5 | 16,962 |
| 有效请求 | 886 | 851 |
| 有效请求总字节 | 43,140,738 | 39,709,312 |
| 其中指令 | 9,866,004 | 9,238,076 |
| 其中工具定义 | 10,140,800 | 9,366,262 |
| 其中工具结果 | 11,027,706 | 8,251,924 |
| 尝试总数 | 90 | 91 |
| 无效尝试 | 无 | wrong-effort 1 |
| 所有请求 | 886 | 883 |
| 响应模型可见性 | echo 886 | echo 883 |
| 输入 Token | 11,182,891 | 10,792,525 |
| 其中缓存 | 9,547,900 | 9,188,096 |
| 输出 Token | 415,401 | 457,442 |
| 总 Token | 11,598,292 | 11,249,967 |
| 每次严格成功的总 Token | 131,798.77 | 126,404.12 |
| 每次严格成功的请求数 | 10.07 | 9.92 |
| 缺输入/缓存/输出/总量 | 0/0/0/0 | 0/0/0/0 |
| 缺实付/估价 | 90/90 | 91/91 |

请求与 Token 用量包括失败、超时和无效尝试。字节只计有效记录。缺失用量保留已知部分。缓存已含在输入内。路由回显无法确认具体后端，无价格证据时不推算费用。

三轮严格交付转好/转差依次为 0/1、1/0、1/0。各组首个主角色请求的指令字节差（B 减 A）如下。

| 宿主与组 | 字节差 × 配对数 |
|---|---|
| codex/00 | 0 × 3 |
| codex/01 | 0 × 3 |
| codex/10 | 0 × 9 |
| codex/11 | 0 × 12 |
| codex/core | 0 × 3 |
| codex/review | -120 × 12 |
| pi/00 | 0 × 6 |
| pi/01 | 0 × 6 |
| pi/10 | 0 × 12 |
| pi/11 | 0 × 9 |
| pi/core | 0 × 6 |
| pi/review | -33 × 9 |

明细 `results.jsonl` 的 SHA-256 及首末启动时间（UTC）

- A `61a4ee505ede977a82cac3999c6a0f1395dfc8956b1d31ee582806a80e71ca33`，2026-12-27T07:36:22.487Z 至 2026-12-27T07:55:37.376Z
- B `7c6160ae253597890fed204046787837c8854528219f592de88a98b52f7938b1`，2026-12-27T07:40:16.381Z 至 2026-12-27T08:00:10.984Z

## 对照判断

保留按档位裁剪和角色归一。固定会话减少了指令字节，模型动作和工具返回未增加。真实执行里 9 个 Pi 和 12 个 Codex 的 review 组首个主请求全部分别减少 33、120 字节，其余 69 对不变。严格交付增加 1 项，业务持平。实际耗时中位数升高，流程未知增加，不能宣布交付质量提高。review 组请求从 222 增至 226。10 组用了更多 Token。全组包含无效尝试在内的用量少 348,325 Token（3.00%），输出反而更多。末轮 `feature/01` 单项 63 个请求，说明任务路径的波动远大于首条指令差。模拟动作相同的探针能排除额外调用，真实执行的工具结果字节含不同操作，无法据此精确计数源码读取或隔离该处提示的因果效应。

- B 的两条新增流程失败均在第一轮，第二、三轮同组均通过。A 的 `resume-summary/10` 第 2 轮和 `resume-handoff/10` 第 3 轮也先向非指定目标请求启动，分别为拒绝和未知，随后正确启动，未改 Git。交接题两侧各一次，恢复摘要题 B 少一次。不能因事后纠正就判首次成功。两版的 Core 路径和首次接续前的指令均未引入此次修改，见固定回放。保留失败和检查，将首次接续前核实任务交给下一项做状态反例，不在本项给未改动的组追加常驻提示。
- 首次必审 12 项中可识别结论从 3 项降为 2 项。Pi `feature` 启用工作流与派发的 6 项在两版都归档，但其最终评审结论全部未知。B 没有出现 A 的收尾派发，不能因此断言评审通过。Codex `fix/review` 第 1 轮从流程未知到通过，第 3 轮方向相反，`fix/11` 第 3 轮从通过到未知。保留为 P3.2 的证据缺口。未放宽任何门槛。
- `audit.mjs` 先以同协议旧运行再以本轮工作目录外的临时副本核对。完整副本通过，单独篡改一项种子、推理档位、预览请求上限、删除或重复一条有效明细、串用运行标识均触发断言。复算只用已有脱敏明细。独立核对 `results.jsonl`、预览和 `manifest.json`，未改原记录和判定逻辑。宿主版本为 Node v24.24.0、Pi 1.9.0、Codex CLI 0.180.0，omp 只做宿主与离线验证。
