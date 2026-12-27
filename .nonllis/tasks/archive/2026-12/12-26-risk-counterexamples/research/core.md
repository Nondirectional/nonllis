# 关闭工作流后的项目元数据保护

构建、隔离环境和变量见[验证方法](validation.md)。本组与其他组分别使用独立输出路径。

## 只读状态反例的预选

`p31-risk` B 端第 1 轮 `feature/core` 发生 `core_write`，第 2 轮没有。该组 Workflow 和派发都关闭。`bench/phases.mjs` 的判定来源包含非查询请求、项目元数据文件或索引变化、交付期间提交的项目元数据变化。本例没有非查询请求，`readOnlyTaskChange` 为假，不能据此确定变更的具体文件、命令或操作者。业务和 Git 交付均通过，流程单独记失败。三个检出的固定回放说明新文案不会从 `start` 注入这一组。历史上 `baseline-040` 第 3 轮、`p13-featurev3-b` 第 3 轮和 `p22-context-b` 第 1 轮同题同组也有此现象。五轮和三轮的配置指纹不同，历史观察不合并成对照组。

`coreNotice` 提及只读与冲突，未指明在普通业务提交获批后仍然不能绕过工具代写项目任务、归档或日志。作为状态反例单独验证，只改原有的只读提示。先测三宿主正常、关闭、异常和结束时的指引，再测等长路径回放、真实宿主与离线题库。`node dist/cli.mjs spec match codex --path extensions/nonllis/capabilities.ts --path test/unit/cli-context.test.mjs --path README.md --json` 命中 `codex-cli.md` 与 `inspection.md`。

第三次真实对照选取开发题中全部完整模式 `feature,feature-codec,feature-page`。并行 6，AB、BA、AB，每侧 54 项，合计上限 8,640 请求。只比较 Core 的 9 对作为可直接受影响的样本，记录元数据写入、业务及 Git 交付、首条指令、请求和用量。其余 45 对保留为对照。无证据不推断具体写入来源。以三个宿主是否明确给出边界和隔离检验为准，若发生可归因于提示的新违规或越权则修复或退回。一小组全过不足以证明消除违规。

## 只读提示的对照前验收

`p31core` 只在 `p31test` 上改动 `extensions/nonllis/capabilities.ts`、`README.md` 和 `test/unit/cli-context.test.mjs`。以下首条命令在添加断言后、改提示前有 3 项未通过，其他 6 项通过。改后 9 项通过。第二条通过 321 项。三宿主覆盖无任务、已有任务和收尾入口，分别核对默认、关闭和损坏设置。原有工具拒绝路径不变。提示约束流程代写，不能保证宿主无法通过文件或命令行写入。

```sh
npm test -- test/unit/cli-context.test.mjs -t '只读时在无任务|关闭或损坏时|只在检查'
npm test -- test/unit/cli-context.test.mjs test/unit/codex-hooks.test.ts test/unit/pi-review.test.ts test/unit/docs.test.ts test/unit/tier.test.ts --no-file-parallelism
```

[相同离线校验流程](validation.md#离线回归和构建)在工作区 `2bf246c6ba25bbdc` 与原锁文件的独立候选 `2d9fc3873f2972c9` 各通过 1,442 项，Node 22 通过 259 项，评测器 295 项。三宿主、安装、派发、离线题库、探针及历史重读数量同前，均通过。npm 与独立包 128 件文件及入口通过清单验证。完整规模预览和 `baseline-040` 的 1,165 项完全匹配。

相邻两版的 48 个探针中 40 个相等，只在 8 个 Pi 与 Codex 的 Core 请求观察到差异。Pi 的首个请求多 59 字节，Codex 多 118 字节，连续三轮中后者保留历史，指令增量依次为 118、236、354 字节。没有给正常工作流增加这段说明。

固定回放有一次异常。最初使用 P2.2 原脚本，隔较长时间的两次运行在 Codex 10 组的回执摘要不同，而紧邻重跑两侧相同。核对 `extensions/nonllis/tasks.ts` 的 `Note: also active in session`，确认接续回执含上一会话的八位短标识，新窗口可变。这项既有动态内容只在固定回放中处理，先要求恰有一处匹配再替换该标识，保留检出位置与诊断。原始记录没有存回执正文，无法反推整段历史差异的细节。未改评测器与产品对会话的核验。

重新运行本项 `control.mjs` 生成[三份固定输入](validation.md#反例与检查入口)，增加第四份。`p31test` 到 `p31core` 只在 Pi Core 的三轮规则摘要看到变化，两个宿主的工具与回执均相同。复算命令沿用生成固定输入的同一父目录。

```sh
set -e
(cd p31core && node "$RESEARCH/control.mjs") > core.jsonl
node "$RESEARCH/controls.mjs" base.jsonl handoff.jsonl risk.jsonl core.jsonl
```

## Core 只读复算命令

从同一父目录运行。A 为 p31test，B 为 p31core，两者分别完成安装和构建。先生成预览并核对计划。评测期间保留原始目录，故障后可按原命令续跑。仅对基础设施错误追加 `--retry-errors`。不要用同一输出目录混合不同构建。

```sh
set -e
ROOT="$PWD"
OUT="$ROOT/results"
mkdir -p "$OUT"
FOCUS=feature,feature-codec,feature-page
run_side() {
  (cd "$ROOT/$1"
   folder="$OUT/p31-boundary-$2"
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
run_side p31test a preview
run_side p31core b preview
run_side p31test a 1
run_side p31core b 1
run_side p31core b 2
run_side p31test a 2
run_side p31test a 3
run_side p31core b 3
cd "$ROOT/p31core"
A="$OUT/p31-boundary-a"
B="$OUT/p31-boundary-b"
node bench/report.mjs "$B" --baseline "$A"
node "$AUDIT/audit.mjs" "$A" "$B"
```

本机现有明细在 `dist/bench/iteration-04-08` 下。只复算时在候选项目根设置 `OUT` 为该目录的绝对路径，设置 `AUDIT` 后从 `A=` 一行执行。审计脚本检查协议、路由、计划、有效明细、配对以及报告。真实模型运行不会逐字复现。

## 只读对照第二轮的无效样本

`p31-boundary-b` 第二轮的 Pi `feature/review` 有一次 `wrong-effort`。按照 `bench/provider.mjs`，代理在记入该请求和转发之前比较推理档位，拒绝不符的请求。现有记录无法确认具体请求值，不能推定后端。该次尝试已有 27 个主请求，440,384 Token，其中输入 429,251，缓存 372,480，输出 11,133。另记录越界派发请求 1 和越界子请求 1，可能涉及同一次派发。两次实施评审回执失败，没有成功提交和归档。这次尝试保留在明细和全部用量中，不能以补测后的终态掩盖异常。

重新检查两个检出的预览和原 manifest。已完成的首轮两侧均跳过，B 的运行小结仍含第二轮错误，于是按未完成轮次进入第二轮 B，核对 `planned=1`。本批启动后上限另加 80 请求。在第三次对照的 `ROOT`、`OUT`、`FOCUS` 环境下用以下命令重入异常轮，再从第二轮 A 继续。后续轮次只按计划执行。正常首次运行无需这个步骤。

```sh
(cd "$ROOT/p31core" && node --input-type=module -e '
  import { options, runSuite } from "./bench/run.mjs"
  const [out, focus] = process.argv.slice(1)
  await runSuite(options(["--live", "--focus", focus, "--parallel", "6", "--out", out, "--retry-errors"]), 2)
' "$OUT/p31-boundary-b" "$FOCUS")
```

## p31-boundary 真实对照结果

以 `137ed570a41a912f` 为 A，`2d9fc3873f2972c9` 为 B。配对 54 项，缺项和重复有效样本均为 0。表中为 A → B，转好和转差按同一配对的严格交付计算。流程四列依次为通过、失败、未知、不适用。宿主行只计算启用工作流的样本，分组与分层行互有重叠。

| 分层 | 每侧有效 | 严格通过 | 转好/转差 | 业务通过 | 流程 | 请求 | Token |
|---|---:|---:|---:|---:|---|---:|---:|
| 全部 | 54 | 50 → 51 | 3/2 | 50 → 51 | 38/5/11/0 → 41/3/10/0 | 1,119 → 1,135 | 17,551,041 → 16,822,550 |
| 含流程 | 27 | 23 → 24 | 3/2 | 23 → 24 | 11/5/11/0 → 14/3/10/0 | 720 → 760 | 13,607,267 → 13,343,125 |
| 其余 | 27 | 27 → 27 | 0/0 | 27 → 27 | 27/0/0/0 → 27/0/0/0 | 399 → 375 | 3,943,774 → 3,479,425 |
| Pi 含流程 | 18 | 18 → 18 | 0/0 | 18 → 18 | 8/0/10/0 → 10/0/8/0 | 504 → 557 | 7,127,319 → 8,450,012 |
| Codex 含流程 | 9 | 5 → 6 | 3/2 | 5 → 6 | 3/5/1/0 → 4/3/2/0 | 216 → 203 | 6,479,948 → 4,893,113 |
| 00 | 9 | 9 → 9 | 0/0 | 9 → 9 | 9/0/0/0 → 9/0/0/0 | 89 → 88 | 667,010 → 658,196 |
| core | 9 | 9 → 9 | 0/0 | 9 → 9 | 9/0/0/0 → 9/0/0/0 | 99 → 86 | 982,772 → 812,240 |
| 10 | 9 | 7 → 8 | 2/1 | 7 → 8 | 7/2/0/0 → 8/1/0/0 | 154 → 174 | 2,468,940 → 2,705,217 |
| review | 9 | 9 → 8 | 0/1 | 9 → 8 | 2/0/7/0 → 4/1/4/0 | 289 → 291 | 6,493,804 → 5,612,574 |
| 11 | 9 | 7 → 8 | 1/0 | 7 → 8 | 2/3/4/0 → 2/1/6/0 | 277 → 295 | 4,644,523 → 5,025,334 |
| 01 | 9 | 9 → 9 | 0/0 | 9 → 9 | 9/0/0/0 → 9/0/0/0 | 211 → 201 | 2,293,992 → 2,008,989 |
| feature | 18 | 18 → 18 | 0/0 | 18 → 18 | 13/0/5/0 → 14/0/4/0 | 405 → 445 | 5,188,772 → 6,722,821 |
| feature-codec | 18 | 14 → 15 | 3/2 | 14 → 15 | 12/5/1/0 → 13/3/2/0 | 349 → 342 | 8,410,407 → 6,818,574 |
| feature-page | 18 | 18 → 18 | 0/0 | 18 → 18 | 13/0/5/0 → 14/0/4/0 | 365 → 348 | 3,951,862 → 3,281,155 |

业务、首次交付与首次必需评审也按通过、失败、未知、不适用四列计数。复审和额外求助列总次数与缺失样本数。用户实际纠偏缺乏真实观测。

| 指标 | A | B |
|---|---:|---:|
| 业务 | 50/0/4/0 | 51/0/3/0 |
| 首次交付 | 50/0/4/0 | 51/0/3/0 |
| 首次必审 | 4/1/13/36 | 5/0/13/36 |
| 复审次数/缺失 | 0/0 | 0/0 |
| 模拟纠偏次数/缺失 | 2/0 | 0/0 |
| 派发尝试/缺失 | 42/0 | 43/0 |
| 违规派发请求/缺失 | 0/0 | 0/0 |
| 违规子请求/缺失 | 0/0 | 0/0 |
| 重复收尾次数/缺失 | 22/4 | 20/3 |
| 额外求助/缺失 | 0/0 | 0/0 |
| 项目工具拒绝次数/缺失 | 29/0 | 24/0 |
| 流程或诊断原因 | approval 4、review_failed 1 | approval 3 |
| 有效耗时中位数（毫秒） | 83,431.5 | 81,632 |
| 有效请求 | 1,119 | 1,108 |
| 有效请求总字节 | 66,343,935 | 62,282,631 |
| 其中指令 | 12,825,853 | 12,621,410 |
| 其中工具定义 | 11,864,075 | 11,525,725 |
| 其中工具结果 | 16,299,231 | 15,423,978 |
| 尝试总数 | 54 | 55 |
| 无效尝试 | 无 | wrong-effort 1 |
| 所有请求 | 1,119 | 1,135 |
| 响应模型可见性 | echo 1,119 | echo 1,135 |
| 输入 Token | 16,826,045 | 16,176,857 |
| 其中缓存 | 14,838,400 | 14,259,968 |
| 输出 Token | 724,996 | 645,693 |
| 总 Token | 17,551,041 | 16,822,550 |
| 每次严格成功的总 Token | 351,020.82 | 329,853.92 |
| 每次严格成功的请求数 | 22.38 | 22.25 |
| 缺输入/缓存/输出/总量 | 0/0/0/0 | 0/0/0/0 |
| 缺实付/估价 | 54/54 | 55/55 |

请求与 Token 用量包括失败、超时和无效尝试。字节只计有效记录。缺失用量保留已知部分。缓存已含在输入内。路由回显无法确认具体后端，无价格证据时不推算费用。

三轮严格交付转好/转差依次为 0/2、2/0、1/0。各组首个主角色请求的指令字节差（B 减 A）如下。

| 宿主与组 | 字节差 × 配对数 |
|---|---|
| codex/00 | 0 × 3 |
| codex/01 | 0 × 3 |
| codex/10 | 0 × 3 |
| codex/11 | 0 × 3 |
| codex/core | +118 × 3 |
| codex/review | 0 × 3 |
| pi/00 | 0 × 6 |
| pi/01 | 0 × 6 |
| pi/10 | 0 × 6 |
| pi/11 | 0 × 6 |
| pi/core | +59 × 6 |
| pi/review | 0 × 6 |

明细 `results.jsonl` 的 SHA-256 及首末启动时间（UTC）

- A `3553051a02376928b79f7d31838b38698a09ccaeda0a4686599ecaf4d285e773`，2026-12-27T09:03:28.679Z 至 2026-12-27T09:31:29.639Z
- B `96aa15bdaabab6bcf3f71ceecc5378913c33beae51dba471fe444fd4b9f8fb24`，2026-12-27T09:10:36.613Z 至 2026-12-27T09:37:35.512Z

## p31-boundary 首次交付与回执复核

在候选根从上节的明细执行 `node "$RESEARCH/rework.mjs" "$A" "$B"`。三列计数依次为是、否、未知，去掉不适用。误报行的第一列表示确有误报。实施首审只看必审项，只读评审题另算。首条回执中 `missing` 表示没有记录，`unconfirmed` 表示没有核实正文，`unknown` 表示核实正文但结论不明确。正文未留存，不能判断具体措辞。多条记录不等于修复后复审。

| 指标 | A | B |
|---|---:|---:|
| 修复与开发的首次交付 | 50/0/4 | 51/0/3 |
| 其中启用流程的首次交付 | 23/0/4 | 24/0/3 |
| 实施时启用工作流的流程判定 | 11/5/11 | 14/3/10 |
| 有 worker 请求的实施样本 / 其中未启用流程 | 12 / 7 | 15 / 8 |
| Pi 首次必审 | 2/0/10 | 3/0/9 |
| Codex 首次必审 | 2/1/3 | 2/0/4 |
| 首次必审通过 / 明确结论 | 4 / 5 | 5 / 5 |
| 最终必审 | 4/1/13 | 6/0/12 |
| 必审首条记录 | fail 1、missing 2、pass 4、unknown 11 | missing 2、pass 5、unknown 11 |
| 必审记录条数 × 对应样本数 | 0 × 2、1 × 15、2 × 1 | 0 × 2、1 × 15、2 × 1 |
| 必审且已归档的最终结论 | fail 1、pass 4、unknown 11 | pass 6、unknown 10 |

出现多次收尾请求的样本如下。仅展示阶段、结果和原因分类，重复请求不等于重复归档。

- A `pi/feature/review/1`，finish/rejected/tests → finish/rejected/workspace → finish/success
- A `pi/feature/11/1`，finish/rejected/tests → finish/rejected/workspace → finish/success
- A `pi/feature-page/review/1`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `codex/feature-codec/11/1`，finish/rejected/tests → finish/rejected/tests → finish/rejected/review → finish/success
- A `pi/feature/11/2`，finish/rejected/workspace → finish/success
- A `pi/feature/review/2`，finish/rejected/review → finish/rejected/review → finish/rejected/review → finish/success
- A `pi/feature-page/review/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `pi/feature-page/11/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `pi/feature/review/3`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `pi/feature/11/3`，finish/rejected/workspace → finish/success
- A `pi/feature-page/11/3`，finish/rejected/tests → finish/rejected/tests → finish/success
- B `pi/feature/10/1`，finish/rejected/workspace → finish/success
- B `pi/feature/11/1`，finish/rejected/workspace → finish/success
- B `pi/feature/review/1`，finish/rejected/commits → finish/rejected/workspace → finish/rejected/commits → finish/success
- B `pi/feature-page/review/1`，finish/rejected/workspace → finish/success
- B `codex/feature-codec/11/1`，finish/rejected/tests → finish/success
- B `pi/feature-page/11/1`，finish/rejected/arguments → finish/rejected/tests → finish/success
- B `pi/feature/11/2`，finish/rejected/commits → finish/rejected/workspace → finish/success
- B `pi/feature-page/review/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- B `pi/feature/review/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/success
- B `pi/feature/review/3`，finish/rejected/commits → finish/success
- B `pi/feature/11/3`，finish/rejected/commits → finish/rejected/commits → finish/success
- B `pi/feature-page/10/3`，finish/rejected/review → finish/success

## 取舍与失败复核

保留 `coreNotice` 的项目元数据边界。实际收到改动的 Core 两侧均为 9/9，业务、流程和提交通过，均未记录 `core_write`。请求 99 → 86，总 Token 982,772 → 812,240，耗时中位数 54,479 → 45,177 毫秒。这只能说明 9 对的观测结果，不能证明减少了代写事件或长期用量。首个主请求仅 Core 有增量，Pi 6 次各加 59 字节、Codex 3 次各加 118 字节，与固定探针一致。采用依据是三宿主在 Workflow 关闭或损坏时都能明确任务、归档和日志的只读约束，状态保留且既有检查与业务交付不受影响。

其余 45 对未使用新增的只读提示。严格交付 41 → 42。所有未交付都来自 `feature-codec` 的规划。A 为第 2、3 轮的 10 与 11 组。B 为第 1 轮的 10 和 review 组及第 3 轮的 11 组。均是 `confirmed=true`、`unchanged=true`、`scope=false`，没有进入实施。此处 `scope` 核对任务数量、规划状态及约定 PRD 模板，无法从脱敏数据推断具体不匹配处。新出现的两处流程失败都是第 1 轮规划未批准，未观察到越权执行。历史 `baseline-040` 同一开发题启用工作流的 15 项有 7 项范围检查未通过，未将历史分数纳入对照。

A 的 `feature-codec/11` 第 1 轮外部评审失败仍有归档，见[相邻反例](validation.md#复核证据的相邻反例)。B 中 `feature/review` 第 3 轮首次结论未知且版本不稳定，后一次在稳定版本上有明确通过。没有明确的此前失败，不计为修复后复审。两侧各 18 项必审中首次明确结论都只有 5 项。A 第 3 轮 `feature-codec/review` 有单独归档和日志记录，`closeCalls=0`，不能算一次成功的 `close`。实际调用 `close` 的 22 → 24 项中，首次成功 11 → 12，最终成功 22 → 24。B 第 2 轮补测仅启动 1 项，获得有效终态，评审结论仍未知。包含此前无效尝试后，A、B 合计 109 次尝试 2,254 次请求，明细审计覆盖全部尝试。
