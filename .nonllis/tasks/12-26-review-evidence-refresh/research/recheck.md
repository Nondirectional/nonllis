# P3.2 独立评审后的复验

首次独立评审 `/root/review_p32_1` 明确不通过。候选为 `p32qend`，提交和收尾均未发生。已在共享入口和 omp 预览核实计数问题。另有两类明确不需修改的英文结论被误拒。

1. 预先移除零跳过的语句会借用前一字段的零。`npm test passed: 0` 与 `tests failed: 1` 用换行或空格相连时，旧预处理将中间的 `0 tests failed` 删掉。`通过：0 项` 接 `检查未执行：1 项` 也有相同问题。原来的 176 个组合每次只跟一个状态，没覆盖相邻计数。按行处理通过和失败计数，保留明确标注的无效数量，随后识别零跳过。对调顺序时复核正常的正数通过与零失败。
2. `Reviewed patch passed. No further changes requested.` 和 `Reviewed patch passed. 0 changes requested.` 都应保留。之前只排除了 `no changes requested`。现在先排除有明确限定词的否定，再检查同一段中是否有其他要求修改的声明。`10 changes requested`、`Changes requested` 继续拒绝。结论仍须有范围与通过证据。未为通过词开放单独通道。

## 复现和修复

先做第一批用例，197 项里 20 项失败。首个局部修正使 197 项都通过。增加混合顺序和双侧计数的检查后，扩大范围的 `npm test -- close omp-review` 在 268 项中失败 6 项。修正后 268 项通过。下列最终对照在首次送审版本上只覆盖测试。预先估计旧错数量时少计了新增的五个反例，按名称比对 JSON 纠正断言，未修改测试结果。最终同一清单 204 项中旧版有 26 项失败（共享校验 20、omp 预览 4、omp 终态 2），修正后 204 项通过。失败共计 19 项错收、7 项误拒，含不同入口的重复覆盖。

以[重建步骤](route.md)的 `dir` 为工作目录。用 `p32fixq` 重建第二次送审候选。相较 `p32qend` 的四处差异为 `extensions/nonllis/close-evidence.ts`、`test/unit/close-evidence.test.ts`、`test/unit/omp-close.test.mjs`、`test/unit/omp-review.test.mjs`。`before-fields.patch` 只用于在临时检出恢复原实验版本。复建核对了历史 11 个检出中的 29 个路径和 Qwen 组 5 个检出的评测器及安装目录。

```bash
cd "$dir"
set -e
cp -a p32qend p32unfx
for f in test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs}; do
  cp "p32fixq/$f" "p32unfx/$f"
done
(cd p32unfx && npm test -- close-evidence omp-close omp-review --reporter=json --outputFile=../pre-fields-red.json) && exit 1
(cd p32fixq && npm test -- close-evidence omp-close omp-review --reporter=json --outputFile=../pre-fields-green.json)
node - <<'JS'
const a = require('node:assert/strict')
const results = ['red','green'].map(x=>require('./pre-fields-'+x+'.json').testResults.flatMap(f=>f.assertionResults))
a.deepEqual(...results.map(tests=>tests.map(t=>t.fullName).sort()))
console.log(results.map(tests=>[tests.length,tests.filter(t=>t.status==='failed').length]))
a.deepEqual(results.map(tests=>tests.length),[204,204])
a.deepEqual(results.map(tests=>tests.filter(t=>t.status==='failed').length),[26,0])
JS
```

`fields.mjs` 分别将 0、1、10 作为通过数和失败或未执行数，枚举两种顺序、六种状态及空格、逗号、LF、CRLF 四种连接。两个入口均为 432 个固定组合。旧版错收 54、误拒 0。修正后均符合预期。另复跑[前后计数的 176 个组合](validation.md#前后计数的兼容性)全部符合。合成统计不代表模型收益，不能将同一根因的不同写法视为独立缺陷。

```bash
set -e
(cd "$dir/p32qend" && node "$RESEARCH/fields.mjs" before)
(cd "$dir/p32fixq" && node "$RESEARCH/fields.mjs" after)
```

## 修正后的实测复算

复用[新路由](route.md)的 `run_side` 定义以及 `dir`、`RESEARCH`、`P31`、`OUT` 与 `qwen-audit.mjs`。真实请求在新目录中按以下次序发出。A 的预览与首行对照 B 的预览逐字节相同，两边均为 90 项，3 轮 80 请求或 480 秒封顶，最多 14,400 次请求，不含无效记录的补测。另外比对 A、B 与初始 0.4.0 的 Qwen 全题库预览，除修订号与构建外一致。此次未触及保留题。

```bash
set -e -o pipefail
STUDY=p32-fields-qwen
FOCUS=fix,feature,review-clean,review-evidence,feature-codec
run_side p32qend a preview
run_side p32fixq b preview
run_side p32qend a 1
run_side p32fixq b 1
run_side p32fixq b 2
run_side p32qend a 2
run_side p32qend a 3
run_side p32fixq b 3
```

复算用保存的实际结果。选定 `OUT` 后执行以下无上游调用的命令。

```bash
set -e -o pipefail
cd "$dir/p32fixq"
A="$OUT/p32-fields-qwen-a"
B="$OUT/p32-fields-qwen-b"
node bench/report.mjs "$B" --baseline "$A"
node "$dir/qwen-audit.mjs" "$A" "$B"
node "$P31/rework.mjs" "$A" "$B"
node "$RESEARCH/receipts.mjs" "$A" "$B"
node "$RESEARCH/exposure.mjs" "$A" "$B"
node "$RESEARCH/first-close.mjs" "$A" "$B"
node "$RESEARCH/policy.mjs"
```

## 修正候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `899eede53d4e2250` 含任务外原有依赖差异，隔离构建 `cafacd9f8ba26201` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1601 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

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

## 两个无效尝试与补测

A 在第一轮 `codex/review-clean/review` 有 1 次流中断。共 9 次请求（main 6、reviewer 3），至少 108,612 Token，用量不全。B 在第一轮 `codex/feature-codec/01` 宿主提前退出。规划 4 次、实施 1 次，全部是主角色，63,852 Token。只记录已知类别，不推断退出原因。两者都在轮次结束检查明细，确保没有 pending 且预览逐字节一致，每次仅缺一个有效结果。分别在各自第一轮后用下列对应的命令重试一次，随后执行原有顺序。A 补测为失败，B 补测为通过。超时、业务或流程失败不再尝试。

```bash
run_side p32qend a 1 --retry-errors
run_side p32fixq b 1 --retry-errors
```

最终[完整对照](fields.md)两边各 91 次尝试和 90 个有效终态。以下分开复核前两轮、收尾调用者、实际超时、审批和无效记录。

```bash
cd "$dir/p32fixq"
node --input-type=module - "$A" "$B" <<'JS'
import { readFileSync } from 'node:fs'
import { measure, resources, valid } from './bench/report-metrics.mjs'
for (const dir of process.argv.slice(2)) {
  const all = readFileSync(dir+'/results.jsonl','utf8').trim().split('\n').map(JSON.parse)
  const rows = all.filter(valid)
  const calls = rows.filter(r=>r.workflow?.closeCalls>0)
  const use = measure(calls)
  const round = measure(rows.filter(r=>r.round<3))
  console.log(round.n, round.strict.pass, round.business.pass, calls.length, use.usage.known.total, use.counters.repeatClose.sum)
  console.log('review close',rows.filter(r=>r.task.startsWith('review-') && r.workflow?.closeCalls).length)
  for (const r of all) {
    if (r.status!=='timeout' && valid(r) && !r.diagnostics?.reasons?.includes('approval')) continue
    const {requests,total}=resources([r]).known
    const phases=[...new Set(r.requests.map(q=>q.phase))]
    const finish=r.requests.filter(q=>q.phase==='finish').length
    console.log(r.task,r.group,r.round,r.status,r.reason,requests,total,phases,finish,r.workflow?.closeCalls)
  }
}
JS
```

## Qwen 计量更新

将本组两份清单加入 [首次送审前的合计](route.md#首次独立评审前的-qwen-用量合计)，即在 `files` 追加 `p32-fields-qwen-a` 和 `p32-fields-qwen-b`。两条断言的期望分别换为 `[7,454,454,450]` 与 `[7133,106266736,0,0,1,0]`。七份清单 450 个有效终态，4 次无效尝试，7,133 个请求，至少 106,266,736 Token，模型请求费用 0。没有合并路由、补填缺失值或混用不同版本的分数。

## 第二次独立评审和复验

`/root/review_p32_2` 确认前述两类原例均修复，仍判定不通过。第二次送审版 `p32fixq` 也没有提交或归档。

- 评审状态仅匹配句尾或少量转折。`测试通过，评审已过期：补丁已更新` 和 `Tests passed. Review expired: patch changed.` 被两个入口错收。补上状态后的原因边界，同时保留评审对象自身为过期会话、缺失数据等正常描述。仍是对明确措辞的检查，任意文本语义与来源必须由主会话核实。
- 预判零通过时可能读取上一个字段的零。`failed: 0` 接 `tests passed: 5` 和 `失败：0 项` 接 `测试通过：5 项` 被误拒。现在先分行，再按顺序识别带状态和数字的完整字段。一个数量只与一个状态配对。继续拒绝相互矛盾的双侧数量、显式未执行、非零退出码和其他未消除的失败。
- 第三次送审候选 `p32newq` 与 `p32fixq` 对比，只变动共享校验及三份单测。原工作区首批 246 项旧版 23 项失败，修正后 246 项通过。追加三项括号、短横线边界后，两边相同的 249 项，旧版 26 项失败（错收 13、误拒 13），中间版本全部通过。另以单项通过并带有 `Skipped 2 tests`、`未执行 2 项检查` 等结果和正常文件名、零值作为补充，扩大到 273 项。中间版本漏判 13 项。补足常见汇总以及跳过数量在前后的写法，对照第二次送审版，原有 39 项失败（错收 26、误拒 13），第三次送审候选 273 项全部通过。复查 [重建步骤](route.md) 六个检出的评测器、安装目录、试跑预览和 0.4.0 包字节，同时复查[历史步骤](validation.md)的十一个检出。恢复第二次送审版时先应用 `before-order.patch`，之后才可应用 `before-fields.patch`。

`fields.mjs` 的 `both` 追加对称次序核对。三种通过数、三种其他数量、四种连接、七种状态、每字段两种数量位置及首尾交换共 2,016 组。第二次送审版误拒 108、错收 0。`status.mjs` 覆盖 378 个带有无效评审的结论、24 个正常结论。第二次送审版误拒 0、错收 192。第三次送审版两组均无错收或误拒，另核实旧有 432 组和 176 组。追加 `front` 的 147 组，用三种数量核对跳过、未运行的前后位置和分清测试与其他目录或文件。第二次送审版误拒 9、错收 52，第三次送审版都符合预期。计数检查使用手动收尾和 omp 预览，结论检查使用手动收尾和 omp 受管终态。两个入口同一例只计一次。这些数值只描述固定资料，未拿第三次送审版改写任何真实实验的分数。

```bash
set -e
cd "$dir"
cp -a p32fixq p32ordx
for f in test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs}; do
  cp "p32newq/$f" "p32ordx/$f"
done
(cd p32ordx && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32order-red4.json) && exit 1
(cd p32newq && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32order-green3.json)
node - <<'JS'
const a = require('node:assert/strict')
const results = ['red4','green3'].map(x=>require('./p32order-'+x+'.json').testResults.flatMap(f=>f.assertionResults))
a.deepEqual(...results.map(tests=>tests.map(t=>t.fullName).sort()))
console.log(results.map(tests=>[tests.length,tests.filter(t=>t.status==='failed').length]))
console.log(require('./p32order-red4.json').testResults.map(t=>[t.name.split('/').pop(),t.assertionResults.filter(x=>x.status==='failed').length]))
a.deepEqual(results.map(tests=>tests.length),[273,273])
a.deepEqual(results.map(tests=>tests.filter(t=>t.status==='failed').length),[39,0])
JS
(cd "$dir/p32fixq" && node "$RESEARCH/fields.mjs" before both && node "$RESEARCH/status.mjs" before)
(cd "$dir/p32newq" && node "$RESEARCH/fields.mjs" after both && node "$RESEARCH/fields.mjs" after && node "$RESEARCH/status.mjs" after)
(cd "$dir/p32fixq" && node "$RESEARCH/fields.mjs" before front)
(cd "$dir/p32newq" && node "$RESEARCH/fields.mjs" after front)
```

## 第三次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `506a7b22f974c043` 含任务外原有依赖差异，隔离构建 `ad1545a3891da0c8` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1670 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三次独立评审和复验

`/root/review_p32_3` 核实前两次反例后仍判定不通过，未提交或收尾。上一轮增加的跳过项处理把后面任意不以测试名开头的文字当作无关对象，且仅处理数量在后的写法。结果会错收 `pytest: skipped: 1 passed: 5`、`npm test 通过，跳过：1 失败：0`，并误拒 `npm test passed. 2 skipped files.`、`npm test 通过，2 个已跳过的目录`。两组问题在共享收尾、omp 预览均能复现。

- 先前用完整名称如 `tests skipped` 组合字段，没覆盖不带名称的 `skipped` 在另一字段前面的写法。`npm test` 中的 `test` 也可能连到下一项，因而要和 `pytest:` 一起测。现在只给无显式分隔符、确有文件或目录等对象的跳过描述例外。其他情况保留对计数的判断。不能推断任意自然语言，带明确计数符号的描述用清晰的结果字段，文件说明另列。
- 第四次送审候选 `p32finq` 只变动 `close-evidence.ts` 和 `close-evidence.test.ts`、`omp-close.test.mjs`。第三次送审版 `p32newq` 上仅叠加这两份测试，同名 313 项原来 18 项失败（错收 9、误拒 9），修正后均通过。文档中的历史检出分别重建 11 和 7 份。回到第三次送审版用 `before-summary.patch`，再按之前次序恢复历史。
- `summary` 将 11 种状态、三种数量位置与分隔方式、三种数值及两个命令前缀交叉，14,256 组中原先错收 160。`files` 检查 144 个带文件、目录、测试及其他失败的写法，原先误拒 14。`triple` 枚举通过、失败和跳过三种状态的六种排列，覆盖三种写法、四种分隔、两种数量、四种状态命名与两个前缀。41,472 组中原先错收 168。修正后三组均符合预期，较早各组也重新通过。各组存在重叠，仍按固定检查分别报告。没有新增模型请求。

```bash
set -e
cd "$dir"
cp -a p32newq p32summ
for f in test/unit/{close-evidence.test.ts,omp-close.test.mjs}; do
  cp "p32finq/$f" "p32summ/$f"
done
(cd p32summ && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32summ-red.json) && exit 1
(cd p32finq && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32summ-green.json)
node - <<'JS'
const a = require('node:assert/strict')
const results = ['red','green'].map(x=>require('./p32summ-'+x+'.json').testResults.flatMap(f=>f.assertionResults))
a.deepEqual(...results.map(tests=>tests.map(t=>t.fullName).sort()))
console.log(results.map(tests=>[tests.length,tests.filter(t=>t.status==='failed').length]))
console.log(require('./p32summ-red.json').testResults.map(t=>[t.name.split('/').pop(),t.assertionResults.filter(x=>x.status==='failed').length]))
a.deepEqual(results.map(tests=>tests.length),[313,313])
a.deepEqual(results.map(tests=>tests.filter(t=>t.status==='failed').length),[18,0])
JS
(cd "$dir/p32newq" && node "$RESEARCH/fields.mjs" before summary && node "$RESEARCH/fields.mjs" before files && node "$RESEARCH/fields.mjs" before triple)
(cd "$dir/p32finq"
 for group in '' both front summary files triple; do node "$RESEARCH/fields.mjs" after "$group"; done
 node "$RESEARCH/status.mjs" after
)
```

## 第四次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `3be12ab603b3b994` 含任务外原有依赖差异，隔离构建 `5a4b1868d03045b1` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1710 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第四次独立评审和复验

`/root/review_p32_4` 核实前三轮原例通过，另发现三类输入错误，未提交或收尾。第五次送审候选 `p32fmtq` 对照 `p32finq` 仅改变共享校验与三份单测。用 `before-format.patch` 复建第四次送审版。旧路由与新路由的历史重建现在各 11 和 8 份。没有调用真实模型。

- `1,000 tests failed`、`1,000 项测试失败` 会被当作 0 失败，`1,000 tests passed` 会被当作 0 通过。新增 `normalizeCounts` 对同一行内的常见三位分组数字先取全值。此前连续的 0、1、10 及 20 不能检出。初次扩展含 418 项，旧版 63 项失败，修正后均通过。追加 12,096 种分组、数量位置和相邻字段组合又发现 8 条遗漏，例为 `passed: 100 100 skipped`。不能把两个数合成一个后丢掉剩余的标签。消去完整字段时保留边界，对单独留下的失败和跳过标签也拒绝。
- 同样的状态赋值既可能用冒号也可能用等号。`Review status = expired` 与 `评审状态=过期` 不能被同一句的测试通过词抵消。保留筛选过期对象的结果。不能用该处理证明任意语义或身份。
- `No skipped tests`、`未跳过测试` 等整体否定作零跳过处理，冲突的正数与其他字段照常检验。`No further review required` 只否定需要**追加**评审，保留独立身份、实际审过的范围、通过依据及其他明确的负面结论。`Further review required`、`No independent review` 不放行。
- 最终同名 426 项，上一送审版错收 31、误拒 33，修正后全部通过。`grouping` 分别在手动收尾和 omp 预览核对 19,008 组分组数字与相邻字段，原误拒 1,683、错收 2,331。`negations` 的 66 组原误拒 17。`status.mjs` 新增 `fields`，在手动和受管评审入口核对 243 项状态赋值、正常对象和是否需要复审，原误拒 18、错收 84。第五次送审版各组均符合预期。分母是去重的字面样例，不据此估算生产误差率。

```bash
set -e
cd "$dir"
cp -a p32finq p32nogp
for f in test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs}; do
  cp "p32fmtq/$f" "p32nogp/$f"
done
(cd p32nogp && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32form-red2.json) && exit 1
(cd p32fmtq && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32form-green3.json)
node - <<'JS'
const a = require('node:assert/strict')
const results = ['red2','green3'].map(x=>require('./p32form-'+x+'.json').testResults.flatMap(f=>f.assertionResults))
a.deepEqual(...results.map(tests=>tests.map(t=>t.fullName).sort()))
console.log(results.map(tests=>[tests.length,tests.filter(t=>t.status==='failed').length]))
console.log(require('./p32form-red2.json').testResults.map(t=>[t.name.split('/').pop(),t.assertionResults.filter(x=>x.status==='failed').length]))
a.deepEqual(results.map(tests=>tests.length),[426,426])
a.deepEqual(results.map(tests=>tests.filter(t=>t.status==='failed').length),[64,0])
JS
for v in p32finq p32fmtq; do
  stage=before
  if test "$v" = p32fmtq; then stage=after; fi
  (cd "$dir/$v"
   for group in grouping negations; do node "$RESEARCH/fields.mjs" "$stage" "$group"; done
   node "$RESEARCH/status.mjs" "$stage" fields
  )
done
(cd "$dir/p32fmtq"
 for group in '' both front summary files triple; do node "$RESEARCH/fields.mjs" after "$group"; done
 node "$RESEARCH/status.mjs" after
)
```

## 第五次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `ab14dd9cbb6d6a9f` 含任务外原有依赖差异，隔离构建 `ab4bc957c0fb98d8` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1823 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第五次独立评审和复验

`/root/review_p32_5` 核实前四轮原例后判定不通过，未提交或收尾。已按[分题明细](fields.md#修正后的判断)改正索引的归因。`review-evidence` 净减 5 项，`review-clean` 净增 1 项，`feature-codec` 净减 1 项，其他两题不变。因此两道评审题合计净减 4 项，另一项来自开发题。各组已通过数及总计未改变。

- `pytest: passed: 100 100 skipped in 2s` 和 `pytest: passed: 5,100 errors found` 均被放行。归并数字后，旧版按句末处理遗留标签。现在只在当前完整字段和下一完整字段之间，复用同一套状态词检查余下的状态。耗时和原因不能抵消跳过或错误，正常的 `skipped: 0` 和文件跳过说明仍按自身字段处理。
- 主体被否定时，`No independent review was performed`、`No review was done` 表示评审缺失。动作被否定时同理。原来只覆盖部分被动句。补上两种语序与中文「未进行」等，保留 `No further review required`、`No review issues found` 等正常表达。仍须以真实评审内容为准。
- 首批同名 497 项原错收 32，局部修正后全部通过。`gap` 最初把 `passed.0` 当通过词与下一字段的组合，36 项会与现有文件名保护冲突。句号在分句时加空格，单独用 `passed.0`、`passed.0.test.ts` 和 `100,100 passed.0 skipped` 验证不作为通过证据。初次组合另有 24 个含中文测试名及尾文的遗漏。补上完整状态和括号等原因边界，扩展到 506 项，上一次送审版错收 36 项，现在均通过。两个入口再核对了 `gap` 的 936 组与 `action` 的 415 组，上次送审版分别错收 136 和 328 组，本版全部符合预期。
- 第六次送审候选 `p32gapq` 对比 `p32fmtq` 仅修改共享收尾校验与三份单测。先用 `before-gap.patch` 恢复第五次送审版。[历史](validation.md)和[新路由](route.md)重建分别核对 11 和 9 份。此次没有新增模型请求。

```bash
set -e
cd "$dir"
cp -a p32fmtq p32nogap
for f in test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs}; do
  cp "p32gapq/$f" "p32nogap/$f"
done
(cd p32nogap && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32gap-red2.json) && exit 1
(cd p32gapq && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32gap-green3.json)
node - <<'JS'
const a = require('node:assert/strict')
const results = ['red2','green3'].map(x=>require('./p32gap-'+x+'.json').testResults.flatMap(f=>f.assertionResults))
a.deepEqual(...results.map(tests=>tests.map(t=>t.fullName).sort()))
console.log(results.map(tests=>[tests.length,tests.filter(t=>t.status==='failed').length]))
console.log(require('./p32gap-red2.json').testResults.map(t=>[t.name.split('/').pop(),t.assertionResults.filter(x=>x.status==='failed').length]))
a.deepEqual(results.map(tests=>tests.length),[506,506])
a.deepEqual(results.map(tests=>tests.filter(t=>t.status==='failed').length),[36,0])
JS
for v in p32fmtq p32gapq; do
  stage=before
  if test "$v" = p32gapq; then stage=after; fi
  (cd "$dir/$v"
   node "$RESEARCH/fields.mjs" "$stage" gap
   node "$RESEARCH/status.mjs" "$stage" action
  )
done
(cd "$dir/p32gapq"
 for group in '' both front summary files triple grouping negations; do node "$RESEARCH/fields.mjs" after "$group"; done
 for group in '' fields; do node "$RESEARCH/status.mjs" after "$group"; done
)
```

## 第六次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `ba6a4f255cfd896c` 含任务外原有依赖差异，隔离构建 `5a0d2beb6f310f4f` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1903 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第六次独立评审和复验

`/root/review_p32_6` 确认前五次原例及成绩归因，指出 `复审未开展`、`独立评审没有进行` 和 `评审没有完成` 会被接收。未提交或收尾。此前两个语序使用不同词表，组合检查也没有从同一组中文词生成双向用例。现由两种语序共用评审主体、否定动作及字段边界。先用 543 项测试复现 19 项错收，修正后全部通过。

进一步核对正常的检查对象时，发现基础判据会误拒 `复核未完成的任务显示，检查通过`。在已核实评审语义后，仅对明确修饰检查对象的短语区分“未完成”指代的内容。不改变测试证据和回执正文，也不消除同一句里其他未完成的验收。新增正常与仍须拒绝的对照后，首次局部修正在 557 项中有 7 项误拒。用同名 557 项对照第六次送审版，原有 19 项错收、7 项误拒，修正后全部符合预期。

`action` 保留原来的 415 个输入。`cn` 在同一循环交换主体与否定动作，对 9 个主体、10 个动作和 3 种否定各生成 3 种表达，配合原来的 360 个英文反例和 7 个正常描述共 1,177 项。两个入口核实一次只计一条，`p32gapq` 错收 641 项，`p32chnq` 均符合预期。单独复跑所有既有检查。此版与前版仅差 `close-evidence.ts`、`close-evidence.test.ts` 和 `omp-review.test.mjs`，用 `before-cn.patch` 恢复上一版。两套构建步骤分别复查 11 和 10 个检出。没有新增模型请求。

```bash
set -e
cd "$dir"
cp -a p32gapq p32nocn
for f in test/unit/{close-evidence.test.ts,omp-review.test.mjs}; do
  cp "p32chnq/$f" "p32nocn/$f"
done
(cd p32nocn && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32cn-red2.json) && exit 1
(cd p32chnq && npm test -- close-evidence omp-review omp-close --reporter=json --outputFile=../p32cn-green3.json)
node - <<'JS'
const a = require('node:assert/strict')
const results = ['red2','green3'].map(x=>require('./p32cn-'+x+'.json').testResults.flatMap(f=>f.assertionResults))
a.deepEqual(...results.map(tests=>tests.map(t=>t.fullName).sort()))
console.log(results.map(tests=>[tests.length,tests.filter(t=>t.status==='failed').length]))
console.log(require('./p32cn-red2.json').testResults.map(t=>[t.name.split('/').pop(),t.assertionResults.filter(x=>x.status==='failed').length]))
a.deepEqual(results.map(tests=>tests.length),[557,557])
a.deepEqual(results.map(tests=>tests.filter(t=>t.status==='failed').length),[26,0])
JS
(cd "$dir/p32gapq" && node "$RESEARCH/status.mjs" before cn)
(cd "$dir/p32chnq"
 for group in '' both front summary files triple grouping negations gap; do node "$RESEARCH/fields.mjs" after "$group"; done
 for group in '' fields action cn; do node "$RESEARCH/status.mjs" after "$group"; done
)
```

## 第七次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `46aee1cc450f1547` 含任务外原有依赖差异，隔离构建 `560ab475be8f3458` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1954 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第七轮独立复核与 omp 收尾

`review_p32_7` 核实前六轮原例后，指出旧回执只在工作提交前后核对全部授权文件，收尾时只继续核对三份任务文档和规范索引。用 `p32chnq` 的实现和 `p32artq` 的 `refresh` 夹具复现。单笔和两笔工作提交两种情况下，Git 的 `assume-unchanged` 使改动不出现在差异中，首次失败均在 `research/notes.md`。期望预检失败，实际进入 `Pending close`。

宿主按每笔已核对的补丁保留授权路径对应的工作区摘要和可执行位。已删除路径单独表示，部分选行不拿整个工作区当作预期提交。收尾按路径合并，同一文件重新评审提交后才采用新值。在保存计划之前同时比对计划原文和实际文件。首次修复在封存阶段误读已移动的旧路径，已改为在恢复回调中同样传入原计划。合法的归档和日志写入按计划原文、实际归档和既有 Git 模式校验，原会话缺失的历史凭据不补造。未授权路径仍按原 Git 依赖核对，不能保证发现 Git 忽略的任意无关文件。保护限宿主的受管流程。

按 [route.md](route.md) 重建两个隔离检出。在临时目录复现。`node test/omp/review-close.mjs` 使用真实 omp 和本地响应夹具，不发付费请求。

```bash
set -e
export HOME=$(mktemp -d)
export CODEX_HOME="$HOME/.codex"
mkdir -p "$CODEX_HOME"
cp -a p32chnq "$HOME/old"
cp p32artq/test/omp/review-close.mjs "$HOME/old/test/omp/"
(
  cd "$HOME/old"
  for v in first second; do
    if test "$v" = second; then
      sed -i 's/const followup of \[false, true\]/const followup of [true]/' test/omp/review-close.mjs
    fi
    if node test/omp/review-close.mjs refresh > "$HOME/$v.log" 2>&1; then exit 1; fi
    grep 'AssertionError .*research/notes.md' "$HOME/$v.log"
    grep "actual: 'Pending close" "$HOME/$v.log"
  done
)
(cd p32artq && node test/omp/review-close.mjs refresh && node test/omp/review-close.mjs close)
sha256sum p32{chn,art}q/dist/nonllis-0.5.0.tgz
```

新代码在两阶段各拒绝五处字节变化和两处权限变化。预检不写恢复计划，不移动源任务，不改日志、工作区索引、Git 暂存差异或 HEAD。复原文件且只重新评审一个路径的后续提交可完成收尾。已评审的日志原文保留，只追加一次。另测临时客户线、中断恢复、合入主检出、独立评审与关闭委派路径。两版评测指纹一致，`bench/plan.mjs` 在 Pi、Codex 评测范围内不计算 omp。包内只有 `dist/omp/nonllis/dist/omp.mjs` 的内容不同。两份隔离 tgz 的 SHA-256 依次为 `1aa723950e9644d749b51d315f9d8198c2440184b33959c6eea1fc7867ea52af` 和 `5071e690123060131d5bdbf8aa039343af330e29608de400c3acc3711d38f0de`。未追加模型实测。

## 第八次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `46aee1cc450f1547` 含任务外原有依赖差异，隔离构建 `560ab475be8f3458` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1954 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第八轮独立复核与比例、自检

`review_p32_8` 核实了多笔附件的修复，提出比例误读和自检说明误拒。在 `p32artq` 上覆盖新测试。`0/12 tests passed` 和 `12/12 tests passed, 0/12 tests skipped` 分别误放、误拒，另有短标签、相邻比例和百分比漏判。`off` 下如实说明未进行独立评审的自检在预览被拒，英文自检本身未执行却未被检出。保留测试的完整计数和分母，非空全通过与零失败、零跳过分开判断。只在自检报告中单独处理明确没有做独立评审的句子，原文原样交付。自检缺失和有待处理的评审仍被拒，档位与派发要求另查。

按 [route.md](route.md) 重建两版，`RESEARCH` 指向本项 research 绝对目录。在临时副本执行下列对照，旧实现下两个失败均为预期。`ratios.mjs` 同时检查共享收尾、omp 预览、独立回执及自检。第八轮候选在 4,998 条计数合成样本中误拒 140、误放 651。168 条自检和 14 条独立评审样本各有 17、1 项不符。第九轮三组分别为 0、0、0。各组针对已知边界编写，不能推算误判发生率。旧实现单测 548 项内 32 项失败，omp 真实夹具在关闭派发的预览报 `Provide a substantive self-check`。新候选连同独立入口 `omp-review` 合计 607 项通过，实际 omp 验证归档与恢复。此前的数量、语序及评审状态系列也全数重跑。没有新增真实模型调用。

```bash
set -e
export HOME=$(mktemp -d)
export CODEX_HOME="$HOME/.codex"
mkdir -p "$CODEX_HOME"
cp -a p32artq "$HOME/old"
(cd p32ratq && cp --parents test/unit/close-evidence.test.ts test/unit/omp-close.test.mjs test/omp/review-close.mjs "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/ratios.mjs" before
  if npm test -- close-evidence omp-close > "$HOME/before.log" 2>&1; then exit 1; fi
  grep '32 failed .*516 passed' "$HOME/before.log"
  if node test/omp/review-close.mjs close > "$HOME/off.log" 2>&1; then exit 1; fi
  grep 'Provide a substantive self-check' "$HOME/off.log"
)
(
  cd p32ratq
  node "$RESEARCH/ratios.mjs" after
  for group in '' both front summary files triple grouping negations gap; do node "$RESEARCH/fields.mjs" after "$group"; done
  for group in '' fields action cn; do node "$RESEARCH/status.mjs" after "$group"; done
  npm test -- close-evidence omp-close omp-review
  node test/omp/review-close.mjs close
)
```

## 第九次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `29300908b2c505b2` 含任务外原有依赖差异，隔离构建 `4ca2c379511fba2d` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2004 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第九轮独立复核与固定授权资料

`review_p32_9` 核对了前轮修复，新增两项问题。未选入补丁的规范索引会授权评审，但工作回执只留下字节摘要。单笔提交及后续提交后，仅将索引变更为可执行，Git 隐藏变化时均复现进入 `Pending close`。回执现保留固定资料的内容与可执行位。合并各笔时优先采用各路径最后明确提交的值。对五个文件，分别改内容及可执行位，在两种提交情况下共 20 次预检拒绝，并验证合法恢复。

受管回执还会拒绝普通的 `Partial staging` 说明。保留大写协议状态和明确的重复、冲突判定，允许正文中的普通首词。另在英文说明对照中发现 `Failed tests: 0` 与 `Passed tests: 0` 误拒和误放。将明确跟有字段符号及数量的写法和 `Tests failed: 0` 等按同一规则核实。没有扩大子会话读取权限，继续核对回执原文和最终状态。

按 [route.md](route.md) 获取两份检出，`RESEARCH` 指向本项 research 绝对路径。旧实现带新版测试时，637 项中 13 项失败。新候选全部通过。`titles.mjs` 检查 80 份受管回执及 756 份带标数的英文与中文字段，原先分别误拒 20、192 项，误放 0、100 项，修复后均为零。复跑前述合成系列。新增证据为本地断言和真实宿主夹具，不使用模型评分。

```bash
set -e
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32ratq "$HOME/old"
(cd p32modq && cp --parents test/omp/review-close.mjs test/unit/{omp-review.test.mjs,omp-close.test.mjs,close-evidence.test.ts} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/titles.mjs" before
  if npm test -- close-evidence omp-close omp-review > "$HOME/tests.log" 2>&1; then exit 1; fi
  grep '13 failed .*624 passed' "$HOME/tests.log"
  for v in first second; do
    if test "$v" = second; then
      sed -i 's/const followup of \[false, true\]/const followup of [true]/' test/omp/review-close.mjs
    fi
    if node test/omp/review-close.mjs refresh > "$HOME/$v.log" 2>&1; then exit 1; fi
    grep 'AssertionError .*nonllis/spec/index.md' "$HOME/$v.log"
    grep "actual: 'Pending close" "$HOME/$v.log"
  done
)
(
  cd p32modq
  node "$RESEARCH/titles.mjs" after
  node "$RESEARCH/ratios.mjs" after
  npm test -- close-evidence omp-close omp-review
  node test/omp/review-close.mjs refresh
  node test/omp/review-close.mjs close
)
```

## 第十次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `c31ea999036a6eaa` 含任务外原有依赖差异，隔离构建 `d2d14d399a7745bd` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2034 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十轮独立复核与历史恢复

`review_p32_10` 指出 `Review status: PARTIAL` 和 `Review status=NEEDS_DECISION` 可以与通过声明并存，`Changes requested: 0` 反而无法恢复。两个入口均复现。明确的未决协议状态在独立行或评审字段中都应拒绝，保留 `Partial staging` 之类的检查对象。修改请求和其他汇总一样按顺序核对数量，不能只处理数字在前的写法。测试兼顾非零修改、旧数字被复用、零修改后附过期结论和已处理修改的正常描述。

第十轮候选带第十一轮测试，在 686 项中有 54 项旧错，包含在原版日志写入前后中断的两条升级用例。新实现 686 项通过。`protocol.mjs` 列出样本数、任一入口误拒、任一入口误放、入口间不一致。2,592 条状态样本原来分别为 0、1,264、24，601 条数量样本为 44、73、0，不一致已包含在误判内。新实现两组均为零。前述合成组也逐项复验。仅为边界对照。

另用 `cc017924e952cf170016160151ad17b309b17d93` 的实际 0.5.0 收尾源码，构造两份旧请求并在临时仓收尾提交前注入失败，不替换记录字段。第十轮候选以原参数重试均报结论错误。第十一轮先拒绝改写参数，确认保留原记录，再用原参数恢复，重复调用仍是一份原始日志和一笔收尾提交。仅使用本地夹具。

在仓库根先按 [route.md](route.md) 重建，进入含两版隔离检出的临时目录。`ROOT` 指向仓库根，`RESEARCH` 指向本项 research 绝对目录。

```bash
set -eo pipefail
dir=$PWD
git clone -q --local --no-hardlinks "$ROOT" "$dir/release-050"
git -C "$dir/release-050" checkout -q --detach cc017924e952cf170016160151ad17b309b17d93
(cd release-050 && npm ci --offline --ignore-scripts --no-audit --no-fund)
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32modq "$HOME/old"
(cd p32proq && cp --parents test/unit/{close-evidence.test.ts,omp-review.test.mjs,close-recovery.test.ts} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/protocol.mjs" before
  if npm test -- close-evidence omp-review close-recovery > "$HOME/old.log" 2>&1; then exit 1; fi
  grep '54 failed .*632 passed' "$HOME/old.log"
)
(
  cd p32proq
  node "$RESEARCH/protocol.mjs" after
  node "$RESEARCH/titles.mjs" after
  node "$RESEARCH/ratios.mjs" after
  npm test -- close-evidence omp-review close-recovery
)
(cd release-050 && node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32proq")
```

## 第十一次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `44e3699651d86881` 含任务外原有依赖差异，隔离构建 `6ccfe6b7d08e51c8` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2124 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十一次独立复核与 Markdown 标签

`review_p32_11` 指出 `**Review status:** PARTIAL` 会漏判，`Review: Partial staging checks passed.` 却误拒。原先把标记当作取值的一部分，在标题后又把任意空格当成状态结束。改为只在校验副本读取成对的行内排版和列表前缀，协议首行仍按原文严格核对。普通标题后的对象说明需要保留，明确的协议状态单独成行和位于字段值时都需要核实。没有修改提交、请求、日志或传给调用者的原始文字。

`formatting.mjs` 逐条对照纯文本、键名、含分隔符的键名、值、整句、组合修饰、列表与严格首行。下表前两列错误数取任一入口判断不符的样本数。一条在两个入口均错仍计一次。计数同时比对共享输入及 omp 预览，评审同时比对共享输入及受管终态。受管协议还须单独核对重复判定。合成数据只用于回归。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试计数 | 4,300 | 600 | 1,272 | 0 |
| 评审状态和普通说明 | 7,320 | 604 | 2,002 | 0 |
| 受管二次判定 | 32 | 0 | 31 | 0 |

`p32proq` 配合新单测 769 项中 30 项失败，`p32mdkq` 全部通过。上一节的两组原参数和本次的 `Review: Partial staging checks passed.`、`Review: expired session handling passed.` 均以 0.5.0 真实执行，分别验证第十轮或第十一轮旧错，新候选重试和重放只提交、写入一次。前序合成系列全部复跑。本轮无新增真实模型请求。

按 [route.md](route.md) 获取各版检出。`release-050` 沿用上一节独立检出，`RESEARCH` 指向本项 research 绝对目录。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32proq "$HOME/old"
(cd p32mdkq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '30 failed .*739 passed' "$HOME/test.log"
)
(
  cd p32mdkq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32mdkq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32mdkq" titles
)
```

## 第十二次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `4eba3ae331f35ae6` 含任务外原有依赖差异，隔离构建 `c817300037fedbfe` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2166 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十二次独立复核与列表前缀

`review_p32_12` 复现了星号列表与行内标记争用同一分隔符。`* **PARTIAL**` 和 `* **Passed tests:** 0` 会漏判，`* **Changes requested:** 0` 则可能阻止按原参数恢复。另测得命令 `npm test -- *.ts` 后的加粗计数也可能误读。现先隔离列表、引用和标题的前缀，再按单行识别成对的行内标记。协议首行仍按原文严格匹配，只对校验副本做转换。范围限常见的明确状态和字段，不实现 Markdown 渲染。

`formatting.mjs` 的 `bullets` 组沿用上一节去重口径，增加星号与缩进、加减号、数字、引用、标题、组合前缀以及两种通配符。数字为合成反例和对照。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试计数 | 576 | 30 | 15 | 0 |
| 评审状态和普通说明 | 960 | 12 | 103 | 0 |
| 受管二次判定 | 80 | 0 | 29 | 0 |

`p32mdkq` 配合本轮单测有 16 项失败，`p32strq` 通过全部 792 项。沿用前节检出，再用 0.5.0 的真实中断记录核对带星号列表的原请求。旧候选误拒，新候选拒绝替换正文，再用原参数恢复、重放，提交和日志均只增加一次。前四例和历轮合成组全部复跑。本轮没有真实模型请求。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32mdkq "$HOME/old"
(cd p32strq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before bullets
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '16 failed .*776 passed' "$HOME/test.log"
)
(
  cd p32strq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32strq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32strq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32strq" bullets
)
```

## 第十三次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `5af85e202c520049` 含任务外原有依赖差异，隔离构建 `a9f37cd9791bc872` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2189 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十三次独立复核与状态标签、用例计数

`review_p32_13` 发现三个缺口。在旧候选上均实际复现。

- `Review status: PASSED`、`Review outcome=DONE PASS`、`评审状态：通过` 本身不能说明评审检查了什么。原测试有前置范围，未单测去掉范围。改用同一组标签定位状态与核实范围，补空范围和明确检查对象的对照。试改时若不区分标签和普通词，会误拒 `Status checks passed` 和“状态检查通过”，已补正例并限制匹配位置。
- 同一未决字段放在对象末尾时，右花括号曾被算入取值。按分句边界处理，覆盖相反次序、单字段、嵌套对象与数组内的对象，也复核常用键名和带引号的计数。
- `0/12 test cases passed` 和“0/12 个测试用例通过”的数量被名词隔开。先统一用例名称，再用既有规则按顺序读取计数、否定、分母和零跳过。保留验收证据原文。

`formatting.mjs` 的 `labels` 组按先前口径计数，任一适用入口错误只计一次。状态组都有已核对补丁的前文，范围组独立比较有无检查对象。只覆盖常见明确形式，不判断任意自然语言或解析整份 JSON 文档。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 用例数量与带引号的计数 | 1,432 | 149 | 378 | 0 |
| 状态字段与键序 | 1,200 | 0 | 711 | 0 |
| 范围 | 400 | 0 | 192 | 0 |

最终定向回归在 `p32strq` 有 64 项失败，在 `p32synq` 通过 882 项。旧版五个恢复样例、历轮合成组合全部通过。无新增模型请求。沿用上一节的检出。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32strq "$HOME/old"
(cd p32synq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before labels
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '64 failed .*818 passed' "$HOME/test.log"
)
(
  cd p32synq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32synq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32synq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32synq" bullets
)
```

## 第十四次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `95bb395926e12301` 含任务外原有依赖差异，隔离构建 `77f916e329021bdd` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2279 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十四次独立复核与同义状态

`review_p32_14` 指出三个缺口，主会话在旧候选上复现。形如 `Review status: skipped` 的句子和 `{"reviewStatus":"skipped"}` 的字段原来走不同的状态词表，`inconclusive` 也有相同问题。现保留各自的主体定位，状态、否定和必要修改共用判断。试改中曾漏读附带原因的带引号字段，`protocol.mjs` 有 120 组会误放。统一在识别状态前处理外侧引号，再跑同一批已恢复。`requested changes` 作为未决结论时拒绝，紧跟显式数量时仍交给计数逻辑。

“0/12 个测试用例已通过”与中间带空格的写法也会漏读数量。现只在数量或检查名和状态之间合并助词与空格，保留前后否定和相邻字段。范围另覆盖“为”“是”等连接词，空容器去除键名后不能充当检查对象。正例保留附有实际对象的结论、完整通过、零跳过和零修改。

`formatting.mjs` 的 `equivalent` 组沿用前节口径，覆盖同一状态与不同键名、普通短句、排版及 JSON，计数覆盖中英文助词和空格，范围核对裸结论和带对象的对照。与历次合成样本分列，不外推到真实通过率。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 计数 | 1,917 | 130 | 525 | 0 |
| 同义字段 | 2,961 | 0 | 1,230 | 0 |
| 范围 | 384 | 0 | 128 | 0 |

`p32synq` 配合本轮定向用例有 38 项失败，`p32equq` 通过全部 942 项。旧版五个中断恢复样例、历次合成组复跑通过。无新增模型请求。检出同前节。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32synq "$HOME/old"
(cd p32equq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before equivalent
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '38 failed .*904 passed' "$HOME/test.log"
)
(
  cd p32equq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32equq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32equq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32equq" bullets
)
```

### 两卷真实日志兼容性

除合成组外，按基点 `4be57ed629bd` 固定已有 journal 两卷。在工作区和 `p32equq` 根分别执行 `node "$RESEARCH/historical-evidence.mjs"`。第一卷 28 条验证和 6 条复核，第二卷 66 条验证和 16 条复核。两次均核对全数 116 条，均为无续行的现行短格式，没有误拒。只用 `hasDetail`、`passed`、`conclusionProblem` 检查已有验证及复核正文是否仍可接收。没有重跑日志中的命令、认证历史身份或改写旧记录。旧长格式未列入分母。

## 第十五次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `55fbdfcbf33ef917` 含任务外原有依赖差异，隔离构建 `0a4fad4dd94c5779` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2339 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十五次独立复核与结果字段

`review_p32_15` 指出三个缺口，在上次送审候选实际复现。

1. 含原因的 `REQUEST_CHANGES - add coverage`、`requested changes: add coverage` 会漏判。状态码和自然语序分别定位，明确的修改计数仍逐项核对，零与非零分别设对照。
2. 只看键名会把 `{"passed":false}` 当成成功。先按字段方向解释显式真假，拒绝未知和空值，阴性失败标志本身不给通过依据。分开检查相邻字段、前项为零、附带原因，以及同一条报告还有另一处成功的情形。测试与结论共用显式状态判断，核对评审动作仍限评审结论。
3. “未发现问题”和 `No issues found` 只表达结果。剥离完整套语后再核实对象。先前本任务新增的“独立评审没有发现问题，检查通过”和 `Checks passed, no changes requested` 虽不应被归类为评审失败，却都没有范围。保留原句作为拒绝样例，另加明确对象作为正例。修改限本任务的辅助校验和测试，评测题目、判据和历史报告保持原值。

`formatting.mjs` 的 `claims` 组继续按两入口任一错误计一次。有范围的结论与测试单列，无范围和有范围的文句分别对照。合成结果只用于约定形式的回归。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试标志与状态 | 888 | 54 | 490 | 0 |
| 评审结论和原因 | 1,989 | 54 | 982 | 0 |
| 检查对象 | 425 | 0 | 315 | 0 |

`p32equq` 配合本轮定向用例有 76 项失败，`p32clmq` 全部 1,048 项通过。两卷 116 条短格式记录和前序合成组复核通过。五项旧请求中断后原参重试和重放均成功。本轮没有增加真实请求。沿用前节检出。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32equq "$HOME/old"
(cd p32clmq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before claims
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '76 failed .*972 passed' "$HOME/test.log"
)
(
  cd p32clmq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32clmq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32clmq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32clmq" bullets
)
```

## 第十六次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `9bb90b56e8ea3949` 含任务外原有依赖差异，隔离构建 `85d50f9045cd8d16` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2445 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十六次独立复核与独立行、数字值

`review_p32_16` 指出 `npm test {"ok":0}` 和 `Checked the patch. {"approved":0}` 仍能依靠键名通过。前组只对布尔值做了跨别名检查。现在计数使用同一组通过词，带引号的数字、比例仍按数量核实。另检查了 `{"passed":"skipped"}` 等不符合预期的字符串。报告应使用明确的状态、布尔或数字，未识别的带引号标志值不能用键名证明通过。

上轮修改要求测试又都带了外层状态字段。`REQUEST_CHANGES - add coverage` 和 `Requested changes: add coverage` 作为单行、列表项或正文独立分句时也必须拒绝。对独立表述和字段值使用同一判断，保留数字、明确零要求、已核实说明，以及“过期会话处理”等实际对象。

`formatting.mjs` 的 `standalone` 组沿用前节去重口径。用相同材料同时核对标签及裸句，单独提供通过依据及前置另一项已通过的情形。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 数字与字符串值 | 1,264 | 0 | 436 | 0 |
| 评审要求、独立行及计数 | 2,640 | 0 | 1,081 | 0 |

`p32clmq` 配合本轮定向用例有 46 项失败，`p32numq` 全部 1,120 项通过。两卷 116 条短格式日志、五项旧请求中断与重放、前序合成组通过。本轮无新增模型请求。沿用前节检出。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32clmq "$HOME/old"
(cd p32numq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before standalone
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '46 failed .*1074 passed' "$HOME/test.log"
)
(
  cd p32numq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32numq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32numq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32numq" bullets
)
```

## 第十七次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `d07f6dee015f3a87` 含任务外原有依赖差异，隔离构建 `e3c2c37bc0272970` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2517 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十七次独立复核与退出码、修改要求

`review_p32_17` 指出四种修改要求中只对一部分做了相同的计数核对。上轮处理了带原因的 `Changes required`，数量对照却少了同一名称。旧候选既漏放 `2 changes required`，又误拒 `Changes required: 0`。现在状态和计数共用 `CHANGE_COUNT`，覆盖 `requested`、`required` 在名词前后的位置，以及四种写法中明确零、双侧标数、非零和已经核实的对照。

另一个误拒出现在 `npm test exit code 0 OK`。把 `OK` 视为通过词后，紧挨着的零被重复当成通过数。现先单独核对退出码，保留字段边界。成功退出仍需要明确的检查和通过结果，退出码非零、另有零通过或非零跳过都要停止。

`formatting.mjs` 的 `counts` 组沿用前节口径。退出码样本包含分隔符、命令结果词、退出码与其他检查组合。评审组同时核对文字中的退出码和修改要求。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 10,584 | 288 | 1,296 | 0 |
| 评审结论 | 7,608 | 574 | 2,280 | 0 |

`p32numq` 配合本轮定向用例有 22 项失败，`p32ctsq` 全部 1,164 项通过。除既有五例外，又从 0.5.0 实际中断三次，依次使用 `Changes required: 0.`、`npm test exit code 0 OK` 和 `npm test 退出码 0 OK`。旧候选拒绝相同原请求，修复候选拒绝改参，原参恢复后重放只提交和记录一次。两卷 116 条日志验证与复核文字、前序合成组通过。本轮没有新增模型请求。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32numq "$HOME/old"
(cd p32ctsq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before counts
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '22 failed .*1142 passed' "$HOME/test.log"
)
(
  cd p32ctsq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32ctsq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32ctsq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32ctsq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32ctsq" counts
)
```

本轮第一次重建旧检出时，两个阶段的逆向补丁临时用了同名文件，脚本在测试文件处停止。已将第十七轮修复的补丁改名为 `before-exit-counts.patch`，使用保留的 `p32long` 和 `p32post` 从原始差异重新生成早期 `before-counts.patch`。重跑 [旧版步骤](validation.md) 后 11 个检出的相关源码和测试均与各自原始快照逐字节一致。重跑 [新路由步骤](route.md) 后 21 个检出的评测器、发布目录均无差异，0.4.0 的 tgz 也与最初保留的文件一致。此次复现没有发出真实请求。

## 第十八次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `35ba2409faacac03` 含任务外原有依赖差异，隔离构建 `45f51f70304c1a44` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2561 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十八次独立复核与检查对象

`review_p32_18` 指出退出码清除后，通过判定和范围判定看到的文本不一致。单独的 `exit code 0 PASSED` 仍把 `exit code` 算作检查对象，`0/12 changes required` 也留下了数量表头。上轮矩阵总是加了 `npm test` 或 `Checked patch.`，无法检出这些误放。

现共用退出码、计数字段和无失败表述，按行去掉结果后再检查对象。先识别完整的 `exit status` 和“退出状态”，避免把其中的状态词当成另一个标题。保留“单元测试”“集成测试”等具体套件名。上轮已有三条无对象的零跳过样例，原句移到拒绝组，正例补上“构建”。另以数字和文字表达的无错误、无待改项、无失败结论交叉验证。带有效对象但存在非零失败或未运行项仍要拒绝。

`formatting.mjs` 的 `subjects` 组从同一份结果派生有无检查对象的两条记录，每条都核对手工收尾及对应的 omp 入口。原始记录不改写。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 7,092 | 0 | 3,114 | 0 |
| 评审结论 | 7,092 | 0 | 3,114 | 0 |

`p32ctsq` 使用本轮测试有 85 项失败，`p32subq` 全部 1,305 项通过。前序合成组和两卷 116 条短格式记录全部通过。0.5.0 的八次中断仍可按原参恢复，重放只提交和记录一次。未增加模型请求。字段识别有明确词表，仍由主会话核实报告原文、执行身份和实际检查范围。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32ctsq "$HOME/old"
(cd p32subq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before subjects
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '85 failed .*1220 passed' "$HOME/test.log"
)
(
  cd p32subq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32subq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32subq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32subq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32subq" counts
)
```

## 第十九次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `a865f0aadab24b54` 含任务外原有依赖差异，隔离构建 `d7642df5f782724b` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2702 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第十九次独立复核与明确的错误状态

`review_p32_19` 用同一项错误对照纯文本与 JSON。`Status: ERROR` 原先由独立的错误词检查拦截。加上引号后这条检查失效，状态解析又没有处理错误值。现显式识别中英文错误、超时、拒绝与部分通过的结论，同时核对引号、空值和留白。把标准的测试与检查字段名纳入同一规则。单独一行的明确结果在测试与评审中都核对，保留 `Error handling checks passed` 等说明对象的正常短语。

另一个错例 `Tests passed, 0 failed and 0 skipped` 在去掉结果字段后还剩 `and`。现从范围中去掉连接词，中英文对照均将同一句分别带上和去掉实际检查对象。回放前序样本发现，`Not run test cases: 0` 若当作独立未执行会误拒。现让这类带数表头交由计数检查，零和非零两边均有回归。

`formatting.mjs` 的 `errors` 组同时核实共享收尾与相应 omp 入口。覆盖带引号的状态、换行、嵌套、相同状态放在不同位置、无对象的并列结果与有对象的正常对照。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 6,324 | 0 | 4,244 | 0 |
| 评审结论 | 6,324 | 0 | 4,238 | 0 |

`p32subq` 配合本轮定向测试有 84 项失败，`p32errq` 全部 1,463 项通过。前序对照和两卷 116 条短格式记录通过。0.5.0 的八次中断仍可按原参恢复且不重复记录。未增加模型请求。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32subq "$HOME/old"
(cd p32errq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before errors
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '84 failed .*1379 passed' "$HOME/test.log"
)
(
  cd p32errq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32errq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32errq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32errq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32errq" counts
)
```

## 第二十次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `5df0f7c13e3e57cb` 含任务外原有依赖差异，隔离构建 `93474359eb519459` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2860 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十次独立复核与带原因的真假值

`review_p32_20` 指出 `npm test (passed: no)` 与 `Checked patch. Approved: no (scope changed)` 的否定值后接括号，旧分隔符没有覆盖，键名本身被当成成功。中文“通过：否（依赖已变）”也有同一问题。

现在以分隔符、下一字段或原因识别布尔值，覆盖中英文括号、标点、破折号、方括号与表格。保留 `passed: no issues found` 等说明。否定字段的真假值只说明该项成立与否，`failed: no`、`未通过：否` 等不能单独提供通过证据。

`formatting.mjs` 的 `flags` 组同时核对正向和反向键、裸字段、行内排版、前文是否有其他通过词及原因。每项分别比对手工收尾与对应的 omp 入口。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 38,823 | 4,146 | 3,558 | 0 |
| 评审结论 | 25,143 | 4,110 | 2,952 | 0 |

`p32errq` 使用新增用例后有 54 项失败，`p32flgq` 通过 1,557 项定向测试。前序对照、两卷 116 条短格式记录与八条 0.5.0 中断恢复、重放均符合预期。此处记录离线验证结果。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32errq "$HOME/old"
(cd p32flgq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before flags
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '54 failed .*1503 passed' "$HOME/test.log"
)
(
  cd p32flgq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32flgq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32flgq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32flgq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32flgq" counts
)
```

## 第二十一次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `51a6718899229099` 含任务外原有依赖差异，隔离构建 `81649d912da9fbaa` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 2954 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十一次独立复核与相邻字段

`review_p32_21` 对照 `passed=no exit-code=0` 与 `passed=no exit_code=0`。旧检查只有在后面是单词键时才会先解释 `no`，其余写法后续去掉退出码仍留下键名充当通过依据。`failed=no exit code 0` 则会误拒。

现先在检查副本中处理退出码，留下边界，避免前一项真假值受到后面退出码写法的影响。普通字段同时识别含连字符、空格、数字和下划线的名称。主会话沿同一根因补查无冒号的相邻数量。`failed=no 12 passed` 和 `passed=yes 0 failed` 都需把数值交给后一个字段。先复用计数表头判断边界，再对显式肯定值保留分隔。仍保留“没有发现问题”等普通句子。`formatting.mjs` 的 `next-field` 组对照正负字段、前后交换、四种英文键名拼接、中文名、简写、裸句、行内强调、非零退出码和额外的通过声明。手工收尾与相应的 omp 入口使用同一份记录。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 13,483 | 800 | 1,104 | 0 |
| 评审结论 | 13,483 | 800 | 1,104 | 0 |

`p32flgq` 在本轮定向用例中有 72 项失败，`p32adjq` 全部 1,667 项通过。前序对照、两卷 116 条短格式记录和 0.5.0 八条旧恢复请求验证通过。上述均为离线证据。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32flgq "$HOME/old"
(cd p32adjq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before next-field
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '72 failed .*1595 passed' "$HOME/test.log"
)
(
  cd p32adjq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32adjq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32adjq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32adjq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32adjq" counts
)
```

## 第二十二次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `bce9ac06592d2c34` 含任务外原有依赖差异，隔离构建 `91aafdb2a25250fa` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 3064 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十二次独立复核与状态边界

`review_p32_22` 指出 `review_status=expired approved=yes` 在后一个字段归一后变成 `review_status=expired passed,`，失去用于区分检查对象和状态的右边界。若把所有相邻单词都当成任意键名，`passed: no issues found skipped=0` 又会被误拒。另一差异出现在 `passed=no OK 12`，此时 `OK` 还未归一为通过数量。

状态和标志现在共用下一字段的起点。只允许单一键或已知的复合字段名，数字与数量表头也可以开启下一项。后续已归一的结论仍可作为前一状态的结束边界。保留 `Review: expired token handling passed` 等正常检查对象，状态结果和数字之间只在确有后续数量项时分开。零跳过、零修改和含有“未发现问题”的正常句式一起复测。

`formatting.mjs` 的 `boundaries` 组交叉核对先后次序、分隔符、真假值、数字、普通语句和标题。每条分别验证共享收尾和对应的 omp 入口。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 25,816 | 306 | 1,558 | 0 |
| 评审结论 | 25,816 | 324 | 1,534 | 0 |

`p32adjq` 在新定向测试下有 62 项失败，`p32sepq` 通过 1,765 项。前序对照、两卷 116 条短格式记录、0.5.0 八例中断的原参恢复和重放均通过。本节均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32adjq "$HOME/old"
(cd p32sepq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before boundaries
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '62 failed .*1703 passed' "$HOME/test.log"
)
(
  cd p32sepq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32sepq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32sepq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32sepq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32sepq" counts
)
```

## 第二十三次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `4748e30cc61a74a5` 含任务外原有依赖差异，隔离构建 `6e8370630503c2f1` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 3162 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十三次独立复核与多词值

`review_p32_23` 指出 `review_status=none approved=yes`、`reviewStatus=N/A approved=yes`、`review_status=requested changes approved=yes` 与 `review_status=expired / approved=yes` 的结论随分隔符或顺序改变。另有旧版可接收的 `Review outcome=DONE PASS 0 errors`，多词值和后面的数量没有分开，会被误读为零通过。补查发现正向标志写成 `passed=none` 时也会忽略该值。

修改要求、占位值、普通状态和真假值共用相邻字段与结论的边界。状态可以是多词值，已知的下一组计数仍与它分开。显式通过标志同样核对其后的状态。保留 `Approved: no issues found` 和错误处理等检查对象。omp 的首行仍单独核实，正文不能另起一行再给首行协议结论。

`formatting.mjs` 的 `values` 组交换顺序、变换标点、取正反向状态和数量，逐条复核共享收尾和相应的 omp 入口。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 54,865 | 87 | 7,611 | 0 |
| 评审结论 | 54,865 | 87 | 7,611 | 0 |

`p32sepq` 在新定向测试下有 86 项失败，`p32valq` 通过 1,897 项。前序对照与两卷 116 条短格式记录通过。用 0.5.0 新增一条上述多词状态的中断，确认 `p32sepq` 拒绝原参，候选按原参恢复和重放，九条均只记一次日志和一次归档提交。本节均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32sepq "$HOME/old"
(cd p32valq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before values
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '86 failed .*1811 passed' "$HOME/test.log"
)
(
  cd p32valq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32valq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32valq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32valq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32valq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32valq" values
)
```

## 第二十四次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `a06b2fb971025fc5` 含任务外原有依赖差异，隔离构建 `6dded378cbd0e381` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 3294 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十四次独立复核与零项计数

`review_p32_24` 指出 `Tests passed: zero` 和 `zero tests passed` 判定不一致，`Errors: none` 与 `Skipped: zero` 误拒，`passed=?` 及空状态数组又因拆句而丢失字段值。前两种正常的零项报告也出现在 0.5.0 支持范围内，升级后须保留原参。

先在副本上识别空值，再统一表头后的零值。表示状态的 `status=none` 仍缺结论。`passed: zero errors` 的零属于错误计数。数字和文字的零都可以开始下一字段。首版实现把 `passed= yes: reason` 的 `yes:` 误当成下一键，在既有 `flags` 组的测试正文中误拒 88 条，已放弃该实现。临时验证期间修改过源码，工作区离线批次的指纹 `2d98b65a7602bbb1` 与当时的构建 `09da87386b8fbbfa` 不同，整批不计，重建并重新运行。现仅当等号后直接出现下一次键值赋值时才按缺值处理，并保留带后续正文的标题。

`formatting.mjs` 增加 `zero-words` 组，覆盖数量在前或在后、同义表头、对象、排版、空值和占位符。对同一条记录分别验证共享收尾及对应的 omp 入口。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 49,377 | 19,540 | 7,790 | 0 |
| 评审结论 | 49,377 | 19,540 | 7,706 | 0 |

`p32valq` 新定向测试有 174 项失败，`p32zerq` 通过 2,141 项。前序对照与两卷共 116 条短格式记录通过。用 0.5.0 新增四条中断，分别将错误数和跳过数写入测试或结论。核实 `p32valq` 拒绝原参，候选按原参恢复和重放，十三条均只记一次日志和一次归档提交。本节均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32valq "$HOME/old"
(cd p32zerq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before zero-words
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '174 failed .*1967 passed' "$HOME/test.log"
)
(
  cd p32zerq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32zerq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32zerq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32zerq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32zerq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32zerq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32zerq" words
)
```

## 第二十五次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `6fd31d1b0eafb167` 含任务外原有依赖差异，隔离构建 `b28a863aef5a83d4` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 3538 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十五次独立复核与完整表头、来源

`review_p32_25` 指出 `npm test passed: zero errors` 中的 `test` 同时可视为命令末尾或计数表头首词。原先只在单独的通过词后区分零项说明。新实现检查整个表头中的通过词，不能因检查命令的最后一个词而把零错误判成零通过。`Tests passed: zero`、`Tests passed: zero, errors: 0` 仍拒绝。只在明确的后续表头前解释零项说明，不放宽独立的数字零或部分通过。

另有来源明确为空的漏判，包括问号、空容器、`undefined` 与 `No independent review`。对照角色前缀、标点和中英文未发生声明，在入参和 Git 提交证据复验时共用来源检查。具体线程名、数字和报告文件名保留，标识是否对应真实的独立评审仍由主会话核实。

`formatting.mjs` 增加 `zero-explanations` 与 `sources`。前者逐条核对手工入口与对应的 omp 入口，后者核对独立收尾入参。提交阶段另有直接使用本地 Git 版本的 `verifyEvidence` 复验。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 19,968 | 6,336 | 0 | 0 |
| 评审结论 | 19,968 | 6,336 | 0 | 0 |
| 独立来源 | 287 | 0 | 219 | 0 |

`p32zerq` 在新定向测试下有 79 项失败，`p32srcq` 通过 2,266 项。前序对照和两卷 116 条短格式记录通过。0.5.0 新增测试中完整的命令和说明两条、评审中完整的表头和说明一条。确认 `p32zerq` 拒绝原参，修正后恢复及重放，十六条均只记一次日志和一次归档提交。本节均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32zerq "$HOME/old"
(cd p32srcq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before zero-explanations
  node "$RESEARCH/formatting.mjs" before sources
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '79 failed .*2187 passed' "$HOME/test.log"
)
(
  cd p32srcq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32srcq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32srcq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32srcq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32srcq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32srcq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32srcq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32srcq" explanations
)
```

## 第二十六次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `d2a616150107d8b3` 含任务外原有依赖差异，隔离构建 `a09b9244dad21fea` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 3663 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十六次独立复核与类型表头、协议状态

`review_p32_26` 指出 `Passed unit tests: false` 与 `Passed integration checks: 0` 没有跟正序表头一样核实。现用同一组类型和名词匹配表头、数量、真假值与检查范围。在显式赋值前把倒装表头转成正序，保留否定词和具体测试类型。单独比较有具体类型和通用表头，后者不能声称已经指明检查对象。

初步交换时，既有 `boundaries` 的测试报告里出现 8 条误拒和 20 条误放，包括 `review_status=ERROR tests=passed`。相邻的字段名不能拿来改写前一字段的值。在进一步对照中，`next-field` 组有 8 条正常测试报告被拒。确认 `failed=no Failed tests: 0` 中的 `no` 属于前一项，保留下一项的完整表头。该临时构建终止送审，修正后从头复验。对照普通标题、并列状态和否定短语后再验证两种顺序。另在来源校验中核实单独的 `PARTIAL`、`NEEDS_DECISION`、`BLOCKED 无法验证` 及未实际开展评审的声明，同时保留包含同名单词的线程和报告路径。

`formatting.mjs` 的 `typed` 组交叉测试英语和中文、检查名称、类型、单复数、横向空白、真假值、数字和文字数量，以及只有结果字段时的检查范围。每条同时验证共享收尾和相应的 omp 入口。`identity` 组核实独立收尾入参。`verifyEvidence` 另用 Git 夹具复验。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 46,368 | 2,747 | 4,865 | 0 |
| 评审结论 | 46,368 | 2,747 | 4,865 | 0 |
| 范围 | 12,960 | 0 | 2,054 | 0 |
| 来源 | 193 | 0 | 135 | 0 |

`p32srcq` 在新定向测试有 142 项失败，`p32tysq` 通过 2,573 项。前序对照、两卷 116 条短格式记录、0.5.0 十六条原参恢复和重放通过。本节均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32srcq "$HOME/old"
(cd p32tysq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before typed
  node "$RESEARCH/formatting.mjs" before identity
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '142 failed .*2431 passed' "$HOME/test.log"
)
(
  cd p32tysq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32tysq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32tysq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32tysq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32tysq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32tysq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32tysq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32tysq" explanations
)
```

## 第二十七次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `bf2a69aaa888ce03` 含任务外原有依赖差异，隔离构建 `27997f9c89cd7606` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 3970 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十七次独立复核与相邻检查表头、复审来源

`review_p32_27` 给出的 `review_status=expired Failed unit tests: false` 和 `review_status=expired unit tests failed=false` 都会在移除反向标志后丢失相邻字段边界。另有 `review_status=ERROR unit tests=0` 在倒装时将前一状态误读成后一表头的一部分。共享收尾和 omp 先划分状态与完整检查项，再解释后项的真假值和计数。具体类型、正反语序沿用同一套名称。

来源与结论复用评审主体、动作和否定表达，覆盖 `未复审`、`未执行独立复审`、`未发起评审` 和 `No re-review`。实际线程标识和路径保留。中间测试检出 `review skipped` 拼成复数导致的残留，以及 `not approved tests=1` 等 36 条否定短语被拆散。现先处理完整复数词，拆分状态时保留否定。

`formatting.mjs` 的 `adjacent-tests` 组交叉测试空格、逗号、换行和竖线，两种字段顺序、类型和语序，以及中英文表头。每条核实共享收尾和对应的 omp 入口。`absent` 组对照缺少评审与有效标识。另用真实 Git 工作提交验证来源校验。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 42,816 | 0 | 1,917 | 0 |
| 评审结论 | 42,816 | 0 | 1,917 | 0 |
| 来源 | 8,329 | 0 | 2,498 | 0 |

`p32tysq` 在新定向测试有 77 项失败，`p32prefq` 通过 2,753 项。既有各组对照、两卷 116 条短格式证据、0.5.0 十六条原参恢复与重放通过。以上均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32tysq "$HOME/old"
(cd p32prefq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before adjacent-tests
  node "$RESEARCH/formatting.mjs" before absent
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '77 failed .*2676 passed' "$HOME/test.log"
)
(
  cd p32prefq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32prefq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32prefq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32prefq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32prefq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32prefq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32prefq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32prefq" explanations
)
```

## 第二十八次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `4e7d208d90fe0344` 含任务外原有依赖差异，隔离构建 `0da49a821f795c89` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 4150 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十八次独立复核与赋值状态、来源声明

`review_p32_28` 指出 `approved=expired unit tests failed=false` 与 `review_status=expired unit tests failed=false` 应同样拒绝，另有 `No independent review has been performed`、`review has not been performed`、`review_status=expired` 和 `Review status: DONE PASS` 会因保留了助动词或状态标签而被当作独立来源。主会话在前一候选上复现。

所有允许写状态值的结果键在倒装、保留检查项边界与检查结论时使用同一定义。来源判定与正文复用状态标签、占位值、未决状态和动作。来源只在比较副本上处理，保留具体线程号、路径和报告原文。两处入口都用无标识的声明和真实标识对照。

单纯扩大字段范围时，`no failures tests=passed` 出现四项定向误拒。以否定词为边界仍会把 `passed=no test cases passed: 12` 的 `test` 划给上一字段，或把 `no tests skipped` 拆开。在 `next-field`、`boundaries` 和 `values` 三组的测试报告中分别观察到 12 条误放、4 条误拒和 5 条误放。改成只匹配完整的已知状态。未把临时结果纳入送审构建。

`formatting.mjs` 的 `result-fields` 组对五种结果键重复相邻检查表头的全部组合，`source-fields` 组验证状态、助动词、否定和标识的组合。测试报告和评审结论每条同时核对共享收尾和对应的 omp 入口。独立来源另用真实 Git 提交核对。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 71,360 | 0 | 2,370 | 0 |
| 评审结论 | 71,360 | 0 | 2,370 | 0 |
| 来源 | 24,380 | 0 | 6,960 | 0 |

`p32prefq` 在新定向测试有 52 项失败，`p32resq` 通过 2,857 项。既有格式和状态对照、两卷 116 条短格式证据、0.5.0 十六条原参恢复和重放通过。以上均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32prefq "$HOME/old"
(cd p32resq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before result-fields
  node "$RESEARCH/formatting.mjs" before source-fields
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '52 failed .*2805 passed' "$HOME/test.log"
)
(
  cd p32resq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32resq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32resq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32resq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32resq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32resq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32resq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32resq" explanations
)
```

## 第二十九次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `c21623b9588b5a47` 含任务外原有依赖差异，隔离构建 `f3821ad8c9acedf1` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 4254 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第二十九次独立复核与测试项赋值、来源词界

`review_p32_29` 指出 `npm run build passed. unit tests=skipped`、`unit tests=not run` 和 `{"tests":"skipped"}` 会因键名没有状态后缀而失去未执行的含义。`review ERROR` 和 `review_error` 会在拼接后被读成 `reviewer` 和 `ror`。主会话在前一候选中复现，对照 `unit tests: skipped`、`unit tests=passed`、`review: ERROR` 和 `review ERROR #17`。

现按测试项名称识别赋值，与状态标签复用状态词、未执行、真假和占位值判定。只有字段值本身是完整数量时核实分子、分母和百分比，数量属于下一表头时留给该项处理。来源在去掉分隔符前先按原有词界识别，再检查紧缩状态。

初次调整误拒了 `npm test: 0/12 tests failed 12/12 tests passed`，且 `build=passed tests=0 skipped` 被重排为 `build=tests passed=0 skipped`。纠正独立数量的结束边界、引号内空容器和前一赋值的处理后，测试报告仍有 36 条 `build=passed tests=none` 一类误放。数量核实移到文字零项归一之后。来源不再提前删掉 `Re-review` 后半个词，确认真实编号和路径均保留。

`formatting.mjs` 的 `suite-fields` 组对照不同检查项、排版、赋值方式、真假值、空容器、单独的数量和正常的零失败与零跳过。每条同时核对共享收尾和对应的 omp 入口。`source-words` 组对照角色、状态与具体来源。独立来源另在真实 Git 工作提交上核对。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 测试报告 | 16,240 | 189 | 6,939 | 0 |
| 评审结论 | 16,240 | 189 | 6,695 | 0 |
| 来源 | 8,821 | 0 | 620 | 0 |

`p32resq` 在新定向测试有 140 项失败，`p32suq` 通过 3,081 项。既有格式和状态对照、两卷 116 条短格式证据、0.5.0 十六条原参恢复和重放通过。以上均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32resq "$HOME/old"
(cd p32suq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before suite-fields
  node "$RESEARCH/formatting.mjs" before source-words
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '140 failed .*2941 passed' "$HOME/test.log"
)
(
  cd p32suq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32suq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32suq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32suq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32suq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32suq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32suq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32suq" explanations
)
```

## 第三十次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `5fed983db2c1704c` 含任务外原有依赖差异，隔离构建 `99847192f3af95b2` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 4478 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十次独立复核与数字零项说明、跳过状态

`review_p32_30` 发现 `npm test OK: 0 errors`、`Checked patch. OK: 0 errors` 在 0.5.0 可接受，归一 OK 后反而被当成零通过。另有 `unit tests=SKIP`、`{"tests":"SKIP"}`、`review: SKIP` 与 `Review aborted` 等遗漏。主会话复现后把直接赋值、数量、未执行、范围和来源的跳过词统一为 `skip` 和 `skipped`。来源复用结论里的否决词，保留实际编号和路径。

新建 0.5.0 的四个工作提交和任务，在出现收尾恢复计划后用临时钩子中断。`resume-legacy.mjs` 的 `digits` 组核实上述两条原文、`npm test approved: 0 failures` 和 `Checked patch. approved: 0 skipped`。`p32suq` 均拒绝旧原文，`p32digq` 拒绝改参，原参恢复后可重放，各仅一笔收尾提交、一条记录，工作区恢复干净。加上前序十六项，本次合计二十项通过。

首次把数字都按后面的词解释，误拒了 `passed: 12 / 0 failed`，又放行既有四条零通过歧义反例。改为只识别分子为零的完整说明。保留 `passed 0 tests`、`通过 0 项检查` 这种直接给出零通过数的拒绝语义，即使尾部再有跳过字样。`OK: 0 errors` 和 `approved: 0 skipped` 中的数量属于后面的错误数或跳过数。`OK=0`、`passed: 0 errors: 1` 和相邻失败继续拒绝。

新增草拟对照起初也把四种“通过零项测试”当成可接受说明。保留既有反例，把这些新句明确归入拒绝组，对照 `OK` 引出的正常说明，用最终的相同清单重跑前后版本。中间候选对裸计数倒装的调整还误拒了 54 条测试项赋值、误放 18 条相邻否定状态。现只核对数量，不把前一个否定词拆开。不改变评测器、题面或已有判据。

`formatting.mjs` 的 `number-explanations` 对照数字、计数表头、比例、后续声明和中英文。`skip-status` 对比赋值、大小写、零项、真假值和不同单位。每条都核实共享收尾与相应 omp 入口。`source-states` 对比与角色相邻的状态、编号和路径。独立来源另用真实 Git 提交核对。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 数字说明，测试报告 | 20,358 | 4,356 | 78 | 0 |
| 数字说明，评审结论 | 20,358 | 4,356 | 78 | 0 |
| 跳过状态，测试报告 | 2,525 | 0 | 945 | 0 |
| 跳过状态，评审结论 | 2,525 | 0 | 945 | 0 |
| 来源 | 19,950 | 0 | 3,758 | 0 |

`p32suq` 在新定向测试有 152 项失败，`p32digq` 通过 3,361 项。既有各组对照和两卷 116 条短格式证据均通过。以上均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32suq "$HOME/old"
(cd p32digq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before number-explanations
  node "$RESEARCH/formatting.mjs" before skip-status
  node "$RESEARCH/formatting.mjs" before source-states
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '152 failed .*3209 passed' "$HOME/test.log"
)
(
  cd p32digq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/formatting.mjs" after number-explanations
  node "$RESEARCH/formatting.mjs" after skip-status
  node "$RESEARCH/formatting.mjs" after source-states
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32digq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32digq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32digq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32digq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32digq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32digq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32digq" explanations
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32suq" "$dir/p32digq" digits
)
```

## 第三十一次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `988901083bd6bcd0` 含任务外原有依赖差异，隔离构建 `743dc3e5ad0e6415` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 4758 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十一次独立复核与范围、中文紧凑计数和未执行语句

`review_p32_31` 发现 `测试通过：0 个问题` 和 `评审通过：0 个缺陷` 没有说明对象也能通过，`npm test OK：0错误，0失败` 与 `Checked patch. OK：0错误` 这种原本可接受的紧凑记录反而被拒绝。另有 `npm run build passed. integration tests were not executed` 和 `unit tests did not run` 的具体漏报。

主会话复现后让范围检查与计数解释共用问题、缺陷、风险等名称，去除数量、单位和结果后仍须存在命令或受审内容。汉字紧跟数字时不要求空格。用 0.5.0 创建四个实际中断的任务，除上述两条还覆盖 `npm test approved：0失败`、`Checked patch. approved：0失败，0错误`。`p32digq` 均拒绝旧原文，`p32cndq` 拒绝改参，按原参接续和重放均成功，每个任务只留一次收尾提交和一条记录且工作区干净。加上前面二十项，共二十四项。

先归一测试主体和主动、被动未执行句，继续区分具体数量为零和未给出数量的声明。初次处理让 `0 tests were not started` 触发评审刚启动的拒绝。在检查启动状态前先统一这些带主体的表达，保留 `review started` 的阻断。对照 `0 tests were not executed`、`检查未执行的分支通过` 等正常说明。

`formatting.mjs` 中 `finding-scope` 逐项对照省略命令或补丁的结果与明确对象的说明，`compact-cn` 检查紧凑表头、单位、比例及另有失败，`execution` 核实未执行、零项未执行、零项实际执行的区别。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 范围，测试报告 | 16,992 | 384 | 6,056 | 0 |
| 范围，评审结论 | 16,992 | 384 | 6,056 | 0 |
| 紧凑中文，测试报告 | 17,280 | 1,920 | 0 | 0 |
| 紧凑中文，评审结论 | 17,280 | 1,920 | 0 | 0 |
| 执行，测试报告 | 6,335 | 0 | 2,918 | 0 |
| 执行，评审结论 | 6,335 | 294 | 2,624 | 0 |

`p32digq` 在本轮定向测试中有 222 项失败，`p32cndq` 通过 3,701 项。既有各组对照和两卷 116 条短格式证据均通过。以上为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32digq "$HOME/old"
(cd p32cndq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before finding-scope
  node "$RESEARCH/formatting.mjs" before compact-cn
  node "$RESEARCH/formatting.mjs" before execution
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '222 failed .*3479 passed' "$HOME/test.log"
)
(
  cd p32cndq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/formatting.mjs" after number-explanations
  node "$RESEARCH/formatting.mjs" after skip-status
  node "$RESEARCH/formatting.mjs" after source-states
  node "$RESEARCH/formatting.mjs" after finding-scope
  node "$RESEARCH/formatting.mjs" after compact-cn
  node "$RESEARCH/formatting.mjs" after execution
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32cndq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32cndq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32cndq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32cndq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32cndq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32cndq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32cndq" explanations
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32suq" "$dir/p32cndq" digits
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32digq" "$dir/p32cndq" compact
)
```

## 第三十二次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `8c8fff44536ef54c` 含任务外原有依赖差异，隔离构建 `d1101bbc203226f1` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 5098 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十二次独立复核与主动句、无问题声明和筛选参数

`review_p32_32` 报告了三类问题。主会话在共享收尾测试与结论、omp 预览和受管评审均复现 `No tests have been run.` 与 `I did not run integration tests.` 误放。`Review passed. Warnings: 0`、`Review passed. No defects found.`、`评审通过，无风险` 等只有结果的陈述被当作有范围。另一方面，`npm test -- -t "handles exit code 1" passed` 里引用的是筛选参数，当成真实退出码会误拒。参数内的单个通过词也不能充当测试结果。

0.5.0 的 `close-evidence.ts` 已拒绝英文字面量 `exit code 1` 和中文 `退出码 1`，临时钩子没有被触发。独立复核对这两条原文的旧版推测不成立。用同类对照继续追查，确认以下原文有实际接续回归。

| 命令 | 测试 | 评审 |
|---|---|---|
| `npm test -- -t "handles return code 1" passed` | 旧原参接续 | 前加 `Checked patch.` |
| `npm test -- -t "处理退出状态码 1" 通过` | 旧原参接续 | 前加 `Checked patch.` |
| `npm test -- -t "handles exit_code 1" passed` | 旧原参接续 | 前加 `Checked patch.` |
| `npm test -- -t "tests did not run" passed` | 旧原参接续 | 前加 `Checked patch.` |

`resume-legacy.mjs` 的 `selector` 组在 0.5.0 创建八笔真实中断。`p32cndq` 拒绝原参，`p32actq` 拒绝改参，原参恢复成功且可同参重放。每个项目只追加一笔收尾提交和一条日志，工作区干净。含之前二十四条共三十二条接续成功。

- 先辨认完整的测试名称筛选参数，再处理通过词、退出码和执行语句。仅在有测试命令、已知选项与闭合引号时识别参数。不运行命令、不模拟整个 shell 的解析。`npm test exit code 1 OK` 及筛选参数外的实际非零退出码继续拒绝。保留命令及回执原值。
- 将是否执行与实际数量分开，区分 `0 tests have not been run`、`No tests have been run`、`We ran 12 tests` 和 `We ran 0 tests`。以相同名词检查问题数、倒装表头及“无问题”声明，去掉结果后仍需存在检查内容。`Error handling checks passed` 和 `Review of stale records passed: no issues` 等有对象的记录继续接受。
- 初稿让单引号包裹的真假值被当作筛选参数，并混淆 `未执行 0 项检查`、`0失败 12通过` 的数字归属。分组限定参数后重新核实计数边界。早期草案还把两卷回放中的一条“尝试含异常1次”当成验证失败。保留异常计数及复算结论。另有 400 个混合语言测试项赋值被误放，现按主体语言统一未运行表头。加入正反例后在最终清单重测两版。
- `formatting.mjs` 的 `active-execution` 对照时态、否定、数量和动作语序，`finding-order` 对照数字前后、无结果说明和明确对象，`selectors` 比较命令、选项、引号、用例名和参数外的通过或失败。包含合成的词序组合，数量只表示本地回归覆盖，不是独立自然语言样本。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| 执行，测试报告 | 17,124 | 0 | 13,806 | 0 |
| 执行，评审结论 | 17,124 | 0 | 13,806 | 0 |
| 范围，测试报告 | 16,448 | 1,088 | 5,760 | 0 |
| 范围，评审结论 | 16,448 | 1,088 | 5,760 | 0 |
| 筛选，测试报告 | 4,541 | 1,080 | 108 | 0 |
| 筛选，评审结论 | 4,541 | 1,080 | 108 | 0 |

`p32cndq` 在本轮定向测试中有 364 项失败，`p32actq` 通过 4,365 项。既有各组对照和两卷 116 条短格式证据均通过。以上为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32cndq "$HOME/old"
(cd p32actq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before active-execution
  node "$RESEARCH/formatting.mjs" before finding-order
  node "$RESEARCH/formatting.mjs" before selectors
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '364 failed .*4001 passed' "$HOME/test.log"
)
(
  cd p32actq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/formatting.mjs" after number-explanations
  node "$RESEARCH/formatting.mjs" after skip-status
  node "$RESEARCH/formatting.mjs" after source-states
  node "$RESEARCH/formatting.mjs" after finding-scope
  node "$RESEARCH/formatting.mjs" after compact-cn
  node "$RESEARCH/formatting.mjs" after execution
  node "$RESEARCH/formatting.mjs" after active-execution
  node "$RESEARCH/formatting.mjs" after finding-order
  node "$RESEARCH/formatting.mjs" after selectors
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32actq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32actq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32actq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32actq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32actq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32actq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32actq" explanations
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32suq" "$dir/p32actq" digits
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32digq" "$dir/p32actq" compact
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32cndq" "$dir/p32actq" selector
)
```

## 第三十三次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `9b51f638a9fee1a7` 含任务外原有依赖差异，隔离构建 `3b112782bac33117` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 5762 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十三次独立复核与主动数量和筛选选项

`review_p32_33` 发现 `I did not execute 2 tests.`、`We didn't run 2 integration tests.`、`没有执行 2 项单元测试` 等否定句带数量就会被另一项成功掩盖。`npx vitest run --config=vitest.config.ts -t "passed"` 没有给真实结果也能通过，用例名换为 `"handles return code 1"` 且另给 `passed` 时反被拒绝。主会话在共享收尾、omp 预览及评审终态均已复现。

- 保留主动否定的数量和对象，用既有数量规则核对。区分正数、零、比例、限定词与书写次序。已知没有执行的数量为零时不抵消相邻的真实失败，不能把 `未执行 0 项` 单独当作通过。
- 首轮对照表误把 `2 tests were run` 等六个有实际执行的肯定句归入拒绝，与 `0 tests were run`、`1 of 12 tests were run` 分开后，两版都用修正后的同一清单重跑。早期草案还会将中文 `没有执行 0 项测试` 的前半句解释为缺少评审。改为先读测试主体和数量。另有五种 `review_status=未执行 测试通过` 类相邻状态在语序归一后被拼接，已为倒装的动作保留分隔，仍接受 `检查未运行测试的分支`。初次加分隔时又误拒了 200 个带引号的中文表头，现只在相邻文字前增加分隔，不改变字段引用。两个中间构建仅用于定位问题，未送审，未纳入交付和实测。修复后重新生成本次送审候选补丁并复建。未修改评测题面、判据或历史得分。
- 逐个读取测试命令的参数，处理配置选项用等号或空格、含引号的路径、重复筛选和不带引号的简单筛选值。测试名中出现的通过词没有判定作用，参数外的非零退出码仍然阻断。遇到未闭合的筛选引号阻断，不解析 shell 展开。
- 0.5.0 真实中断夹具 `resume-legacy.mjs` 的 `options` 组分别使用等号配置加 `handles return code 1` 和 `处理退出状态码 1`，以及引用包含空格的配置路径加 `handles return code 1`。作为测试命令和带 `Checked patch.` 的评审各三条。`p32actq` 均拒绝旧原参。`p32argq` 仅按原参恢复，改参被拒绝，同参重放成功且各只留一次收尾提交和日志，工作区干净。含前序合计三十八条恢复通过。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| `active-counts`，测试报告 | 16,830 | 1,488 | 7,530 | 0 |
| `active-counts`，评审结论 | 16,830 | 1,488 | 7,530 | 0 |
| `selector-options`，测试报告 | 12,348 | 2,916 | 1,782 | 0 |
| `selector-options`，评审结论 | 12,348 | 2,340 | 1,206 | 0 |

`p32actq` 在定向验证中有 186 项失败，`p32argq` 通过 4,685 项。另重跑历次各组对照和两卷日志 116 条短格式记录，全部符合预期。以上为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32actq "$HOME/old"
(cd p32argq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before active-counts
  node "$RESEARCH/formatting.mjs" before selector-options
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '186 failed .*4499 passed' "$HOME/test.log"
)
(
  cd p32argq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/formatting.mjs" after number-explanations
  node "$RESEARCH/formatting.mjs" after skip-status
  node "$RESEARCH/formatting.mjs" after source-states
  node "$RESEARCH/formatting.mjs" after finding-scope
  node "$RESEARCH/formatting.mjs" after compact-cn
  node "$RESEARCH/formatting.mjs" after execution
  node "$RESEARCH/formatting.mjs" after active-execution
  node "$RESEARCH/formatting.mjs" after finding-order
  node "$RESEARCH/formatting.mjs" after selectors
  node "$RESEARCH/formatting.mjs" after active-counts
  node "$RESEARCH/formatting.mjs" after selector-options
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32argq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32argq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32argq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32argq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32argq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32argq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32argq" explanations
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32suq" "$dir/p32argq" digits
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32digq" "$dir/p32argq" compact
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32cndq" "$dir/p32argq" selector
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32actq" "$dir/p32argq" options
)
```

## 第三十四次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `ef651dda8b7a06aa` 含任务外原有依赖差异，隔离构建 `b76ebec98df74d27` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 6082 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十四次独立复核与筛选值边界、派发状态

`review_p32_34` 指出，行内命令后紧贴的 `：失败`、`：通过` 或 `（退出码1）` 跟着用例名一起被删。相邻的构建成功会掩盖真实失败，唯一的通过状态也会消失。另有 `构建通过，独立评审未派发。` 和 `构建通过，复审已启动。` 会被当作通过。主会话在共享收尾及 omp 对应入口复现。

- 按已知命令、选项、单个筛选值和参数外报告依次识别。引号内的标点与退出码属于标题，右引号外的状态要核实。去掉行内排版前保留命令结束位置，行内代码里的 `foo:passed` 可作为一个筛选值，不能当成证据。验证反引号、粗体、引号、等号、紧贴的中英文状态、重复参数和未闭合引号。保留输入原文。未尝试执行或推断任意 shell 语法。
- 派发动作、否定和评审主体在来源及正文共用。核对发起、派发、启动与分配的正反语序、状态字段和短语边界。独立评审仍拒绝只有派发或自述缺少评审的回执，允许说明核对了未派发分支。自检仅可据实说明未派发独立评审，`large` 在 `review` 模式下仍必须有独立复核。
- 初版把 `Review: Requested changes: 0` 的修改数表头误判为已发起评审，已根据完整状态边界区分。排查还发现行内无引号的 `foo:passed` 有误放风险，按命令范围先读取参数。离线对照中一条 `Reviewed patch. No further review required.` 本身缺通过结论，改为明确通过的句子，另补零项修改表头。两版使用同一份更正后的对照。未改真实评测题面、判据或既有分数。
- `resume-legacy.mjs` 新增 `boundaries` 组。0.5.0 带实际提交中断四个原测试项和四个原评审结论，分别含紧贴的中文冒号、英文括号、带配置的选项与中文括号、无空格的英文冒号。`p32argq` 全部拒绝，`p32edgeq` 原参恢复，改参拒绝，同参重放成功且各只留一次提交和日志。含前序合计四十六条。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| `selector-boundaries`，测试报告 | 22,200 | 6,000 | 9,444 | 0 |
| `selector-boundaries`，评审结论 | 22,200 | 6,000 | 9,444 | 0 |
| `dispatch-status`，评审结论 | 7,313 | 101 | 4,118 | 0 |

`p32argq` 在定向验证中有 240 项失败，`p32edgeq` 通过 4,973 项。历次各组对照与 116 条短格式历史记录另行复跑，结果符合预期。自然语言识别范围有限，例如图形符号不能替代明示的结果，主会话仍须核实真实回执和命令。以上均为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32argq "$HOME/old"
(cd p32edgeq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before selector-boundaries
  node "$RESEARCH/formatting.mjs" before dispatch-status
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '240 failed .*4733 passed' "$HOME/test.log"
)
(
  cd p32edgeq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/formatting.mjs" after number-explanations
  node "$RESEARCH/formatting.mjs" after skip-status
  node "$RESEARCH/formatting.mjs" after source-states
  node "$RESEARCH/formatting.mjs" after finding-scope
  node "$RESEARCH/formatting.mjs" after compact-cn
  node "$RESEARCH/formatting.mjs" after execution
  node "$RESEARCH/formatting.mjs" after active-execution
  node "$RESEARCH/formatting.mjs" after finding-order
  node "$RESEARCH/formatting.mjs" after selectors
  node "$RESEARCH/formatting.mjs" after active-counts
  node "$RESEARCH/formatting.mjs" after selector-options
  node "$RESEARCH/formatting.mjs" after selector-boundaries
  node "$RESEARCH/formatting.mjs" after dispatch-status
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32edgeq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32edgeq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32edgeq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32edgeq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32edgeq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32edgeq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32edgeq" explanations
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32suq" "$dir/p32edgeq" digits
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32digq" "$dir/p32edgeq" compact
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32cndq" "$dir/p32edgeq" selector
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32actq" "$dir/p32edgeq" options
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32argq" "$dir/p32edgeq" boundaries
)
```

## 第三十五次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `4ea687aeed5a809c` 含任务外原有依赖差异，隔离构建 `5093f38710d7e6b6` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 6370 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十五次独立复核与派发字段、完成说明和 Node 选项

`review_p32_35` 指出 `review_result=not_dispatched` 及 `Review outcome: not assigned.` 与 `review_status` 判定不一。已发起并完成的复审又会被当成只有发起记录。`node --test-name-pattern="passed" --test` 只有筛选名也可通过，名称含 `return code 1` 而命令确实通过时却被拒绝。主会话复现后，分别核对独立结论与受管终态、测试项与 omp 预览。

- 派发与否定纳入字段值判断。不同的结果键、状态键、语句和 JSON 用同一组词。先识别同一主体连续的发起及完成声明，明确完成只表示结束，另需检查范围和通过结论。其他检查完成、未派发、取消和后文明确的过期或修改要求仍阻止交付。
- 首轮扩展验证发现单独成句的中文状态过期被忽略。给缺少冒号的句首状态补充了主体识别。另一次中间修正会误拒 `Review of tasks with no independent review passed.`。现仅在明确的动作和完成语句间关联否定，原有检查说明仍接收。真实评测规则未改。
- Node 选项从可执行文件之后逐项读入，`--test` 不再与更长的选项前缀混用。对照名称筛选、排除筛选、报告器放在不同位置，以及引号内外相反的结果。下列命令在 Node 24.24.0 的空临时目录实际执行，前 3 条各运行 `passed`，后 2 条各运行 `handles return code 1`，每条只跑一项，均成功。

```bash
set -e
scratch=$(mktemp -d)
(
  cd "$scratch"
  cat > order.test.mjs <<'JS'
import test from 'node:test';
test('passed', () => {});
test('handles return code 1', () => {});
JS
  node --version
  node --test-name-pattern="passed" --test order.test.mjs
  node --test-reporter=spec --test --test-name-pattern="passed" order.test.mjs
  node --test --test-reporter=spec --test-name-pattern="passed" order.test.mjs
  node --test-name-pattern="handles return code 1" --test order.test.mjs
  node --test-skip-pattern="passed" --test order.test.mjs
)
rm "$scratch/order.test.mjs"
rmdir "$scratch"
```

- `resume-legacy.mjs` 的 `completed` 组增加 5 条已发起并完成的评审说明，以及 5 个 Node 命令分别放入测试和评审的 10 条原参。0.5.0 实际中断，`p32edgeq` 均拒绝，`p32ordq` 按原文接续，改参拒绝，同参只产生一次归档提交和日志。包含历次合计 61 条。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| `assignment-fields`，测试报告 | 11,004 | 0 | 9,744 | 0 |
| `assignment-fields`，评审结论 | 13,104 | 0 | 5,712 | 0 |
| `assignment-complete`，评审结论 | 7,068 | 2,232 | 0 | 0 |
| `node-options`，测试报告 | 17,640 | 3,204 | 1,068 | 0 |
| `node-options`，评审结论 | 17,640 | 4,156 | 1,068 | 0 |

`p32edgeq` 在定向验证中有 170 项失败，`p32ordq` 通过 5,275 项。重跑历次对照和 116 条短格式历史记录，全部符合预期。以上为离线验证。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32edgeq "$HOME/old"
(cd p32ordq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before assignment-fields
  node "$RESEARCH/formatting.mjs" before assignment-complete
  node "$RESEARCH/formatting.mjs" before node-options
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '170 failed .*5105 passed' "$HOME/test.log"
)
(
  cd p32ordq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/formatting.mjs" after number-explanations
  node "$RESEARCH/formatting.mjs" after skip-status
  node "$RESEARCH/formatting.mjs" after source-states
  node "$RESEARCH/formatting.mjs" after finding-scope
  node "$RESEARCH/formatting.mjs" after compact-cn
  node "$RESEARCH/formatting.mjs" after execution
  node "$RESEARCH/formatting.mjs" after active-execution
  node "$RESEARCH/formatting.mjs" after finding-order
  node "$RESEARCH/formatting.mjs" after selectors
  node "$RESEARCH/formatting.mjs" after active-counts
  node "$RESEARCH/formatting.mjs" after selector-options
  node "$RESEARCH/formatting.mjs" after selector-boundaries
  node "$RESEARCH/formatting.mjs" after dispatch-status
  node "$RESEARCH/formatting.mjs" after assignment-fields
  node "$RESEARCH/formatting.mjs" after assignment-complete
  node "$RESEARCH/formatting.mjs" after node-options
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32ordq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32ordq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32ordq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32ordq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32ordq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32ordq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32ordq" explanations
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32suq" "$dir/p32ordq" digits
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32digq" "$dir/p32ordq" compact
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32cndq" "$dir/p32ordq" selector
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32actq" "$dir/p32ordq" options
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32argq" "$dir/p32ordq" boundaries
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32edgeq" "$dir/p32ordq" completed
)
```

## 第三十六次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `3888a18fcc338622` 含任务外原有依赖差异，隔离构建 `00c13d6d3881e6c3` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 6672 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十六次独立复核与复审时态、命令引用

`review_p32_36` 发现 `Initial review started and completed. Build passed. Re-review has been skipped.` 可交付，而将最后一句换成 `Re-review was skipped.` 时会拒绝。给 `/usr/bin/node` 加引号还会使筛选标题影响结果。主会话复现了两类问题。确认 0.5.0 本身拒绝标题中的 `exit code 1`，但可接收 `return code 1` 等写法，旧版恢复用后者复验。

- 评审主体后的语句和字段值共用状态读取。先识别时态、助动词和被动语态，保留否定。处理复审跳过、失效、未完成及检查被跳过分支的正常说明。同一主体的完成说明可带助动词，确认已经完成仍不能代替范围和通过结论。先前评审已完成不消除后续未决结论。
- 一条定向输入 `Review was not skipped. Patch passed.` 在最初清单误列为否决，纠正后两版重跑。第一次历史对照又检出 `0 项跳过 评审状态=通过` 等相邻报告的误拒。两组历史输入各有 4 和 6 条不符，部分重叠。原因是“跳过”被解释成了后一项评审的动作。核对主动跳过前先分出本句数量，再由计数器独立检查非零项。补验零项、非零项、确认跳过的正反例。没有采用这个中间构建，所有验收均在修正后重跑。未变更题面、历史判据或历史得分。
- 识别命令时核实被引号包裹的程序、选项和值。覆盖 Node、npm、Vitest、Jest、Mocha、pytest 和含空格的路径。命令文本不在工具内执行。下列是另行验证的实际 Node 24.24.0 夹具，3 次各运行一项，依次选中 `passed`、`handles return code 1`、`passed`。

```bash
set -e
scratch=$(mktemp -d)
(
  cd "$scratch"
  cat > order.test.mjs <<'JS'
import test from 'node:test';
test('passed', () => {});
test('handles return code 1', () => {});
JS
  runner=$(command -v node)
  "$runner" --test --test-name-pattern="passed" order.test.mjs
  "$runner" "--test-name-pattern=handles return code 1" --test order.test.mjs
  ln -s "$runner" "node"
  './node' --test "--test-name-pattern" "passed" order.test.mjs
  rm './node'
)
rm "$scratch/order.test.mjs"
rmdir "$scratch"
```

- `resume-legacy.mjs` 新增 `quoted` 组。5 个命令分别放在测试与评审结论，另有 8 条明确完成的复审说明。0.5.0 创建真实中断记录，`p32ordq` 均拒绝，`p32passq` 按原参恢复，不能改参，同参重放只留一次日志和归档提交。历次合计 79 条。

| 组 | 数量 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| `review-auxiliaries`，测试报告 | 3,792 | 0 | 2,504 | 0 |
| `review-auxiliaries`，评审结论 | 4,962 | 0 | 3,003 | 0 |
| `command-quotes`，测试报告 | 27,440 | 8,400 | 1,120 | 0 |
| `command-quotes`，评审结论 | 27,440 | 8,400 | 1,120 | 0 |

`p32ordq` 在定向验证中有 222 项失败，`p32passq` 通过 5,667 项。各组历史对照与两卷日志中 116 条短格式证据均符合预期。以上为离线核对。

```bash
set -e
dir=$PWD
export HOME=$(mktemp -d)
export CODEX_HOME=$HOME/.codex
mkdir -p "$CODEX_HOME"
cp -a p32ordq "$HOME/old"
(cd p32passq && cp --parents test/unit/{close-evidence.test.ts,omp-close.test.mjs,omp-review.test.mjs} "$HOME/old")
(
  cd "$HOME/old"
  node "$RESEARCH/formatting.mjs" before review-auxiliaries
  node "$RESEARCH/formatting.mjs" before command-quotes
  if npm test -- close-evidence omp-review omp-close > "$HOME/test.log" 2>&1; then exit 1; fi
  grep '222 failed .*5445 passed' "$HOME/test.log"
)
(
  cd p32passq
  for f in formatting protocol titles ratios; do node "$RESEARCH/$f.mjs" after; done
  node "$RESEARCH/formatting.mjs" after bullets
  node "$RESEARCH/formatting.mjs" after labels
  node "$RESEARCH/formatting.mjs" after equivalent
  node "$RESEARCH/formatting.mjs" after claims
  node "$RESEARCH/formatting.mjs" after standalone
  node "$RESEARCH/formatting.mjs" after counts
  node "$RESEARCH/formatting.mjs" after subjects
  node "$RESEARCH/formatting.mjs" after errors
  node "$RESEARCH/formatting.mjs" after flags
  node "$RESEARCH/formatting.mjs" after next-field
  node "$RESEARCH/formatting.mjs" after boundaries
  node "$RESEARCH/formatting.mjs" after values
  node "$RESEARCH/formatting.mjs" after zero-words
  node "$RESEARCH/formatting.mjs" after zero-explanations
  node "$RESEARCH/formatting.mjs" after sources
  node "$RESEARCH/formatting.mjs" after typed
  node "$RESEARCH/formatting.mjs" after identity
  node "$RESEARCH/formatting.mjs" after adjacent-tests
  node "$RESEARCH/formatting.mjs" after absent
  node "$RESEARCH/formatting.mjs" after result-fields
  node "$RESEARCH/formatting.mjs" after source-fields
  node "$RESEARCH/formatting.mjs" after suite-fields
  node "$RESEARCH/formatting.mjs" after source-words
  node "$RESEARCH/formatting.mjs" after number-explanations
  node "$RESEARCH/formatting.mjs" after skip-status
  node "$RESEARCH/formatting.mjs" after source-states
  node "$RESEARCH/formatting.mjs" after finding-scope
  node "$RESEARCH/formatting.mjs" after compact-cn
  node "$RESEARCH/formatting.mjs" after execution
  node "$RESEARCH/formatting.mjs" after active-execution
  node "$RESEARCH/formatting.mjs" after finding-order
  node "$RESEARCH/formatting.mjs" after selectors
  node "$RESEARCH/formatting.mjs" after active-counts
  node "$RESEARCH/formatting.mjs" after selector-options
  node "$RESEARCH/formatting.mjs" after selector-boundaries
  node "$RESEARCH/formatting.mjs" after dispatch-status
  node "$RESEARCH/formatting.mjs" after assignment-fields
  node "$RESEARCH/formatting.mjs" after assignment-complete
  node "$RESEARCH/formatting.mjs" after node-options
  node "$RESEARCH/formatting.mjs" after review-auxiliaries
  node "$RESEARCH/formatting.mjs" after command-quotes
  node "$RESEARCH/historical-evidence.mjs"
  npm test -- close-evidence omp-review omp-close
)
(
  cd release-050
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32modq" "$dir/p32passq"
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32proq" "$dir/p32passq" titles
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32mdkq" "$dir/p32passq" bullets
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32numq" "$dir/p32passq" counts
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32sepq" "$dir/p32passq" values
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32valq" "$dir/p32passq" words
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32zerq" "$dir/p32passq" explanations
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32suq" "$dir/p32passq" digits
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32digq" "$dir/p32passq" compact
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32cndq" "$dir/p32passq" selector
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32actq" "$dir/p32passq" options
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32argq" "$dir/p32passq" boundaries
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32edgeq" "$dir/p32passq" completed
  node "$RESEARCH/resume-legacy.mjs" "$dir/p32ordq" "$dir/p32passq" quoted
)
```

## 第三十七次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `0e0462bbcb2e3938` 含任务外原有依赖差异，隔离构建 `92db05c80203e296` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 7064 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

同[修正候选离线回归和构建](#修正候选离线回归和构建)的命令，使用本节列出的检出和构建。

## 第三十七轮复核与第三十八轮候选

`/root/p32_candidate_review` 未通过。共享校验和 omp 会拒绝“不曾跳过复审”，却接收“已跳过了复审”。带引号的 npm 子命令还能让筛选名提供虚假通过或失败。将否定和完整动作放在一起识别，保留检查对象和数量边界。命令按参数识别单引号、双引号与普通子命令。旧候选叠加新增断言后 5,735 项有 50 项失败。首个局部修正在来源识别时拆开了“未知”和“无法”，有 5 项失败。完整状态先匹配，调整后同套 5,735 项通过。

| 合成组 | 项数 | 旧误拒 | 旧误放 | 新不符 |
|---|---:|---:|---:|---:|
| particles 评审 | 784 | 49 | 224 | 0 |
| package-quotes 测试 | 4,800 | 960 | 320 | 0 |
| package-quotes 评审 | 4,800 | 960 | 320 | 0 |

按 [route.md](route.md) 重建，在前一节固定的 0.5.0 检出和两份新旧候选中执行。旧版中断后以相同入参接续和重放。4 个新增样本连同前 79 条全部通过。旧格式组合与 116 条历史日志验收文本无新增冲突。实际评审身份和命令执行仍由主会话核准，语句与命令参数只识别已知格式。

```bash
set -e
for group in particles package-quotes; do
  (cd "$dir/p32passq" && node "$RESEARCH/formatting.mjs" before "$group")
  (cd "$dir/p32verbq" && node "$RESEARCH/formatting.mjs" after "$group")
done
(cd "$dir/release-050" && node "$RESEARCH/resume-legacy.mjs" "$dir/p32passq" "$dir/p32verbq" particles)
(cd "$dir/p32verbq" && npm test -- close-evidence omp-close omp-review)
```

沿用[修正候选离线回归和构建](#修正候选离线回归和构建)的命令。基点 `4be57ed`，隔离构建 `b43e2ae5a472e3c7`。工作区与隔离候选各 7,132 项单测通过，类型检查、构建、Node 22 子集 259 项、评测器 299 项、Pi、Codex、omp、委派和安装均通过。独立包验证 128 个文件、真实 MCP 和 CLI 预览。离线三批合计 233 项和矩阵 72 项均逐一符合清单，评审模式 30 项、行为样本 17 项、场景 36 项和其他探针 48 项。以上均不计入真实成绩。

## 第三十八轮复核与第三十九轮候选

`/root/p32_product_38` 确认上轮修复，指出零项总数与状态的分隔符不一致。相同的 `0 tests` 放在括号或表格中会放行，中文的 `0 项测试` 也有同样的问题。将分隔符集中到一处，在消耗有明确标签的数量后再检查独立总数和比例。完整数量、零失败、零跳过与命令筛选名均作正常对照。共享测试与评审、omp 预览和终态共 5,803 项，修复前 40 项失败，修复后全部通过。合成报告与评审各 840 项，原候选分别错收 222 项，修正后均符合预期。

```bash
set -e
(cd "$dir/p32verbq" && node "$RESEARCH/formatting.mjs" before result-breaks)
(cd "$dir/p32sumq" && node "$RESEARCH/formatting.mjs" after result-breaks)
(cd "$dir/p32sumq" && npm test -- close-evidence omp-close omp-review)
```

旧试验文档有三处漏掉上一轮补丁。改为由 `restore.mjs` 读取[送审表](README.md)，旧试验和 Qwen 两份重建命令共用逆序和截止点。用待交付文件代替提交归档，从隔离检出按两份脚本的补丁步骤重建。11 份旧试验、39 个候选和另外两份 Qwen 对照均逐份比对 38 个路径。初次比较 0.4.0 时，脚本要求两个版本都存在 `test/unit/cli-context.test.mjs`，实际两份旧版都没有该文件。重新比对其余路径、该文件缺失状态、基点、Git 差异和整个评测目录，均一致。此次只核实历史重建的文件，未重复构建所有旧版或重发旧请求。

按[修正候选离线回归和构建](#修正候选离线回归和构建)执行。隔离候选 `8643857f563f248b` 与工作区的产品补丁相同，使用仓库锁文件。两边构建、类型检查和各 7,200 项单测通过。Node 22 子集 259 项、评测器 299 项、三宿主、委派和安装回归、128 文件独立包验证通过。离线 233 项与矩阵 72 项均逐一匹配且通过，评审组合、行为、场景和探针、历轮格式对照、83 条升级恢复、116 条日志证据均通过。没有修改评测判据或执行上限。
