# 评审证据与复验

2026-12-27 20:43（上海）用户停用 `group/light-models`。本文保留切换前冻结的构建和命令，仅供离线复算，不再执行旧版的真实模型调用。旧版第四组见[中断记录](role.md)，后续执行入口改见[模型切换](route.md)。早期版本必须按当时使用的评测器复算。

## 实施前的对照

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`，干净构建 `5b60b5336f0eb3a5`。`npm test -- close review docs` 通过 250 项，`nonllis spec match codex` 逐项传入计划路径命中 11 份规范，无警告。此前任务目录中没有本项的研究材料。先核实前项的记录和本项 PRD、设计与现有约定。

- `close-evidence.ts` 仅靠通过词与一般负面词无法区分测试与复审。使用 P3.1 归档内 `research/close-controls.mjs` 复现。`before` 中 4 条合理陈述均接收，2 条无效陈述均拒绝，10 条矛盾陈述全部错误接收。`after` 在旧版报 `Missing expected exception`，命中第 40 行。
- 真实交接缺口见 P3.1 `research/validation.md`。复测时区分是否取得独立完整回执、能否识别通过、交付是否通过。无正文无法追判退化的原因。真实收尾样本与上面的内存反例独立。
- 预选 `review-layer,review-boundary,review-evidence,review-clean,feature,feature-codec,fix`。缺陷题和干净评审题各自比较首次与最终结果。两道完整开发题比较业务、审批与评审，按需检查复审和归档。修复题检查正常对照。两份构建各 42 个适用组合、3 轮，合计 126 对，计划上限 20,160 请求。`group/light-models` high，协议 7，种子 42，并发 6，按轮次交替版本先后。所有无效尝试单列，保留未知。费用与后端依实际响应说明。原判题器、保留题和历史结果不改。

`P31` 表示仓库中 `.nonllis/tasks/archive/2026-12/12-26-risk-counterexamples/research` 的绝对路径。各检出根执行。

```sh
node "$P31/close-controls.mjs" before  # 基点
node "$P31/close-controls.mjs" after   # 修复后
```

## 版本重建与回归

本项增加两个分支恢复路径后，规范路由为 13 份。实施中较早一次完整测试发现 Codex 构建指引将“仅在资料未变时复用”和“不能凭启动或 DONE 放行”拆到了不同条目。恢复原有的同条约束、保留原测试，再核实构建后的技能。实测前一次失败的构建仅做过预览。

工作提交同时包含产品与测试。以下在仓库根目录用 Bash 取出十一个临时检出，不改动日常工作区。按[送审顺序](README.md)逆序逐项撤去独立评审后的修正，保持试验时的实现和测试。先将工具说明固定在基点，仅对长版候选应用 `params.patch`。`before-upgrade.patch` 重建首次对照的 omp 旧回执修正前版本，`before-counts.patch` 重建第二组对照前的收尾校验与测试。`before-guard.patch` 撤去来源占位符、提交清单诊断、Pi 参数、评审通知与启动回执的追加修正。`before-role.patch` 恢复首行格式冲突修正之前的共享守则与单测。`before-status.patch` 从 `p32ship` 退回旧路由最后一次真实对照的状态，撤去计数位置的兼容修正及配套单测。只在临时检出应用。`RESEARCH` 为本项提交内 research 的绝对路径，`AUDIT` 为 P2.2 归档 `.nonllis/tasks/archive/2026-12/12-26-focused-context/research` 的绝对路径。

```bash
set -e -o pipefail
base=4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8
work=$(git log -1 --format=%H --grep='^Task: 12-26-review-evidence-refresh$')
test "$(git rev-parse "$work^")" = "$base"
dir=$(mktemp -d)
tests=(test/unit/close-evidence.test.ts test/unit/delegate-roles.test.ts test/unit/docs.test.ts test/unit/cli-context.test.mjs test/unit/omp-close.test.mjs test/unit/omp-review.test.mjs test/omp/review-close.mjs test/unit/close-recovery.test.ts test/unit/pi-review.test.ts test/pi/test.mjs test/unit/tasks.test.ts test/unit/close.test.ts test/pi/selftest.ts)
files=("${tests[@]}" extensions/nonllis/close-evidence.ts agents/reviewer.md skills/nonllis-check/SKILL.md skills/nonllis-check/references/checklist.md prompts/nonllis-finish.md omp/finish.mjs omp/reviewer.mjs omp/draft.mjs omp/entries.mjs README.md extensions/nonllis/close.ts extensions/delegate/index.ts extensions/nonllis/tasks.ts extensions/delegate/notify.ts agents/_shared/subagent-conduct.md)
for side in p32base p32oldr p32next p32post p32lite p32long p32trim p32wide p32lean p32role p32ship; do
  dst="$dir/$side"
  git clone -q --local --no-hardlinks . "$dst"
  git -C "$dst" checkout -q --detach "$base"
  case "$side" in
    p32oldr)
      git archive "$work" -- "${tests[@]}" | tar -xf - -C "$dst"
      node "$RESEARCH/restore.mjs" "$dst" p32qend --tests
      git -C "$dst" apply --unidiff-zero --include='test/*' "$RESEARCH/before-status.patch"
      git -C "$dst" apply --unidiff-zero --include='test/*' "$RESEARCH/before-role.patch"
      git -C "$dst" apply --unidiff-zero --include='test/*' "$RESEARCH/before-guard.patch"
      git -C "$dst" apply --unidiff-zero --include=test/unit/close-evidence.test.ts "$RESEARCH/before-counts.patch" ;;
    p32ship)
      git archive "$work" -- "${files[@]}" | tar -xf - -C "$dst"
      node "$RESEARCH/restore.mjs" "$dst" p32qend ;;
    p32next|p32post|p32lite|p32long|p32trim|p32wide|p32lean|p32role)
      git archive "$work" -- "${files[@]}" | tar -xf - -C "$dst"
      revert_trial() { git -C "$dst" apply --unidiff-zero "$RESEARCH/$1.patch"; }
      node "$RESEARCH/restore.mjs" "$dst" p32qend
      revert_trial before-status
      case "$side" in p32next|p32post|p32long|p32wide) revert_trial params ;; esac
      if test "$side" != p32role; then revert_trial before-role; fi
      case "$side" in p32wide|p32lean|p32role) ;; *) revert_trial before-guard ;; esac
      case "$side" in p32next|p32post|p32lite) revert_trial before-counts ;; esac
      if test "$side" = p32next; then git -C "$dst" apply --unidiff-zero "$RESEARCH/before-upgrade.patch"; fi
      ;;
  esac
  (cd "$dst" && npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build)
done
cd "$dir"
```

等长目录的产物指纹在 `p32base` 和只叠测试的 `p32oldr` 均为 `5b60b5336f0eb3a5`。八个测试文件覆盖与否没有改变发布内容。使用下列命令在 `p32oldr` 和 `p32post` 分别验证，旧实现预期出现断言失败。旧实现每条命令分别执行，不用 `&&` 连在一起。

```sh
npm test -- close review docs cli-context delegate-roles codex-skills --reporter=json --outputFile=../"$(basename "$PWD")"-tests.json
node test/omp/review-close.mjs refresh
```

将 JSON 中各条用例的相对文件和完整用例名按序排列，去掉临时目录前缀。两份清单相同，各 520 项（518 个不同名称，保留重名）。旧版 474 项通过、46 项断言失败，候选全部通过，无跳过。失败分布如下。多项断言针对相同原因，不能换算为缺陷数。

| 范围 | 旧版失败数 | 复验内容 |
|---|---:|---|
| close-evidence | 33 | 中英文待复核、失效、证据矛盾和未执行的测试。保留检查对象含过期、缺失措辞的正常对照 |
| omp-close、close-recovery | 1 + 1 | 分支与标签同名时识别实际分支，添加标签不应阻止原分支恢复。切换真实分支仍拒绝 |
| omp-review | 5 | 角色职责与受管评审最终输出，含相互矛盾的通过和否定内容 |
| cli-context、delegate-roles、docs | 3 + 1 + 2 | 三宿主交接、按需加载和角色格式 |

在隔离的真实 omp 宿主中用回环响应验证。`refresh` 在临时仓把规范索引标为 `assume-unchanged`，评审请求发出后改变其内容。工作区 diff 对该文件为空，旧版在返回通过时仍提示 `nonllis:commit`，在拒绝断言处停止。候选在回执处拒绝，即使随后还原也不能复用旧结论。再测首行通过但正文说已过期、用户文件只有暂存内容变化，均不可提交。新的独立子会话通过后可选择性提交，保留用户暂存。已提交后单独修改规范索引或 PRD，均在写入恢复记录前拒绝。还原后归档和独立收尾提交通过。

受管主会话仍提供真实的测试结论。宿主复核已有范围、票据、子角色与完整回执。交接同时核对任务材料、规范索引、选中文件的内容及测试列表。依赖查询覆盖当前根仓对基点的 Git 差异、暂存内容、未忽略的未跟踪文件。未列入授权文件且 Git 看不见的其他外部依赖、未观察到的瞬时变化、命令是否真实执行均不能由摘要证明。没有增加子角色文件权限。Pi 与 Codex 主会话自行核准补丁与宿主回执。收尾只校验字段、明确状态冲突和可计算的 Git 事实，不能识别所有自然语言。

在 `$dir` 运行下列清单与断言对照。计数固定于本次两份检出。另在临时本地仓演练重建，对比十份检出各 29 个路径与原实测版本，逐字节一致。

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
const names = [], failures = {}
for (const side of ['p32oldr', 'p32post']) {
  const data = JSON.parse(readFileSync(side + '-tests.json', 'utf8'))
  const tests = data.testResults.flatMap(file => file.assertionResults.map(r => {
    const key = basename(file.name)
    if (r.status === 'failed') {
      assert.equal(side, 'p32oldr')
      assert.match(r.failureMessages[0], /^AssertionError:/)
      if (key === 'close-evidence.test.ts') assert.match(r.failureMessages[0], /to throw an error/)
      if (key === 'close-recovery.test.ts') assert.match(r.failureMessages[0], /Restore the original branch/)
      if (key === 'omp-close.test.mjs') assert.match(r.failureMessages[0], /expected 'heads\/main' to be 'main'/)
      failures[key] = (failures[key] ?? 0) + 1
    } else assert.equal(r.status, 'passed')
    return (file.name + '/' + r.fullName).replaceAll(resolve(side), '{root}')
  }))
  assert.equal(tests.length, 520)
  assert.equal(data.numFailedTests, side === 'p32oldr' ? 46 : 0)
  names.push(tests.sort())
}
assert.deepEqual(names[0], names[1])
assert.deepEqual(failures, { 'cli-context.test.mjs': 3, 'close-evidence.test.ts': 33, 'close-recovery.test.ts': 1,
  'delegate-roles.test.ts': 1, 'docs.test.ts': 2, 'omp-close.test.mjs': 1, 'omp-review.test.mjs': 5 })
console.log(names[0].length, new Set(names[0]).size, failures)
JS
```

## 追加的旧回执兼容检查

首组对照开始后，使用隔离夹具模拟旧 omp 工作回执。当分支和标签都叫 main，新实现只用规范化分支名去比较旧回执中的 Git 缩写，仍会误报 `Verified binding changed`。加入无资料摘要的旧回执分支，按原格式重新核对，切换到另一分支仍须拒绝。加入该项之前的定向测试为 519 项。追加后 `p32oldr`、`p32post` 和 `p32lite` 三份检出用同一套 520 项测试复算，后两者全部通过。

`p32next` 为首组实测的早期长版，`p32post` 只追加上述 omp 兼容修正和测试。两者的 Pi 与 Codex 评测构建指纹同为 `4f4ff157dad34a5d`，仅 omp 和对应测试文件有差异，Codex 构建目录和独立 CLI 逐字节相同。正式收尾之前另验完整发布内容。只测 Pi 和 Codex 的指纹不能证明 omp 等价。下节是 `p32next` 的早期验证。

## 离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `eb6eee915066c3d9` 含任务外原有依赖差异，隔离构建 `4f4ff157dad34a5d` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1501 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 295 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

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

## 固定回放与复算

将两个等长路径的干净检出分别运行上述末四个探针。每版各 48 项。13 项完全相同，35 项有字节差异。开启工作流时，工具表两处参数说明共增加 56 个 UTF-8 字节。普通请求的内置指令字节不变。主动读取检查技能时，工具结果另增 208 字节。不能从这些字节直接换算成本。

## 相邻版本复算命令

从同一父目录运行。A 为 p32base，B 为 p32next，两者分别完成安装和构建。先生成预览并核对计划。评测期间保留原始目录，故障后可按原命令续跑。仅对基础设施错误追加 `--retry-errors`。不要用同一输出目录混合不同构建。

```sh
set -e
ROOT="$PWD"
OUT="$ROOT/results"
mkdir -p "$OUT"
FOCUS=review-layer,review-boundary,review-evidence,review-clean,feature,feature-codec,fix
run_side() {
  (cd "$ROOT/$1"
   folder="$OUT/p32-review-$2"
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
run_side p32base a preview
run_side p32next b preview
run_side p32base a 1
run_side p32next b 1
run_side p32next b 2
run_side p32base a 2
run_side p32base a 3
run_side p32next b 3
cd "$ROOT/p32next"
A="$OUT/p32-review-a"
B="$OUT/p32-review-b"
node bench/report.mjs "$B" --baseline "$A"
node "$AUDIT/audit.mjs" "$A" "$B"
```

本机现有明细在 `dist/bench/iteration-04-08` 下。只复算时在候选项目根设置 `OUT` 为该目录的绝对路径，设置 `AUDIT` 后从 `A=` 一行执行。审计脚本检查协议、路由、计划、有效明细、配对以及报告。真实模型运行不会逐字复现。

从候选检出额外执行下列指令。第一项沿用 P3.1 脚本，第二项复用协议 7 的 `measure` 在两端、每题和每组核对首审、最终复核、缺陷检出、误报及明确复审次数。交叉表按同一题目、配置、宿主和轮次对齐。`na` 表示不适用，在已知分母中排除未知值。这里只统计有效样本中评审角色的请求数与请求字节，完整尝试成本另计。脚本用 P3.1 的 `p31-risk` 既有明细回放核准了两个构建的 36 个必审项。

```sh
node "$P31/rework.mjs" "$A" "$B"
node "$RESEARCH/receipts.mjs" "$A" "$B"
```

## 预选第二组

首组同时改动了复核指引、收尾校验和参数说明。第 1 轮对照尚未完成时，根据固定回放预选独立试验 `p32-trim`。最初预览的 A 为更新 omp 兼容后的长版 `p32post`，B 为仅恢复基点 `extensions/nonllis/tools.ts` 参数说明的 `p32lite`。两端工具签名、权限、提示正文、校验逻辑及评测器相同。预览后补测零跳过等回执，在两边应用相同修正再执行。继续比较 `feature,feature-codec` 共 36 对，计划请求上限 5,760，其他设置相同。判断首次收尾、拒绝原因和重复次数时，需同时给出实际批准、进入收尾的分母和缺失项。如常驻文字收益不清，优先减少固定开销。

## 零跳过的正常对照

首组执行期间用 14 条额外声明验证收尾校验。此前对 `0 tests skipped`、`no checks were skipped` 等 5 条正常回执错误拒绝，对 `no tests passed`、`未执行集成测试` 等 3 条不充分的校验及 4 条失效或未完成的复核错误放行。`10 tests skipped`、`10 项检查未执行` 两个拒绝对照保持不变。调整后在完整的 close-evidence 单测 87 项中，原有 12 个断言错误归零。

以下从重建的 `$dir` 执行。临时复制早期版本，只加 14 条测试。两端最终的 534 项定向单测全部通过且逐条同名。此处测试通过数与真实模型效果分开计。

```bash
set -e
cp -a p32post p32counts
cp p32long/test/unit/close-evidence.test.ts p32counts/test/unit/
(cd p32counts && npm test -- close-evidence --reporter=json --outputFile=../counts-red.json) && exit 1
(cd p32long && npm test -- close-evidence --reporter=json --outputFile=../counts-green.json)
node - <<'JS'
const assert = require('node:assert/strict')
const [before, after] = ['red', 'green'].map(n => require('./counts-' + n + '.json'))
for (const r of [before, after]) assert.equal(r.numTotalTests, 87)
assert.equal(before.numFailedTests, 12)
assert.equal(after.numPassedTests, 87)
const checks = r => r.testResults.flatMap(f => f.assertionResults)
assert.deepEqual(checks(before).map(x => x.fullName), checks(after).map(x => x.fullName))
console.log(checks(before).filter(t => t.status === 'failed').map(t => t.title))
JS
for v in p32long p32trim;do
  (cd "$v" && npm test -- close review docs cli-context delegate-roles codex-skills --reporter=json --outputFile=../"$v"-tests.json)
done
node - <<'JS'
const a=require("node:assert/strict")
const [one,two]=['p32long','p32trim'].map(d=>{
 const r=require('./'+d+'-tests.json')
 a.equal(r.numPassedTests,534)
 a.equal(r.numTotalTests,534)
 a.equal(r.numFailedTests,0)
 return r.testResults.flatMap(f=>f.assertionResults.map(t=>[f.name.replace(d,'{root}'),t.fullName.replaceAll(d,'{root}')]))
})
a.deepEqual(one.sort(),two.sort())
console.log(one.length,'matched tests, all passed')
JS
```

第二组使用 `p32long`（`549de7c2d0c4e981`）和 `p32trim`（`688d803025c8be50`）。更新同样的收尾校验和测试，逐字段对比两份旧预览，除了构建指纹均一致。未执行旧预览，保存在 `p32-early-trim-{a,b}-preview.json`。首组的结果仅对应第一组构建。

## 常驻工具说明复算命令

从同一父目录运行。A 为 p32long，B 为 p32trim，两者分别完成安装和构建。先生成预览并核对计划。评测期间保留原始目录，故障后可按原命令续跑。仅对基础设施错误追加 `--retry-errors`。不要用同一输出目录混合不同构建。

```sh
set -e
ROOT="$PWD"
OUT="$ROOT/results"
mkdir -p "$OUT"
FOCUS=feature,feature-codec
run_side() {
  (cd "$ROOT/$1"
   folder="$OUT/p32-trim-$2"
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
run_side p32long a preview
run_side p32trim b preview
run_side p32long a 1
run_side p32trim b 1
run_side p32trim b 2
run_side p32long a 2
run_side p32long a 3
run_side p32trim b 3
cd "$ROOT/p32trim"
A="$OUT/p32-trim-a"
B="$OUT/p32-trim-b"
node bench/report.mjs "$B" --baseline "$A"
node "$AUDIT/audit.mjs" "$A" "$B"
```

本机现有明细在 `dist/bench/iteration-04-08` 下。只复算时在候选项目根设置 `OUT` 为该目录的绝对路径，设置 `AUDIT` 后从 `A=` 一行执行。审计脚本检查协议、路由、计划、有效明细、配对以及报告。真实模型运行不会逐字复现。

继续用 `node "$P31/rework.mjs" "$A" "$B"` 和 `node "$RESEARCH/receipts.mjs" "$A" "$B"` 复核。

## 新增违规的复核方法

第一组 B 有一条完整开发记录在未观察到必需评审的情况下完成归档（Codex `feature-codec/11/1`）。它的业务、严格交付和归档通过与流程判定失败同时保留。另有 Pi 的 `review-evidence/review/2` 记录两次派发尝试，一次不符合模式约束，仅一次 reviewer 实际启动。原始参数、来源和评审正文不落盘。两例无法指认实际输入的具体内容。不修改协议、严格分或审批门槛。

- 用模拟入参复现。只写 `acp_reviewer`、`nonllis_reviewer`、`N/A` 等无法定位线程或报告的内容，旧版允许。增加 14 条来源反例和 8 条正常对照，其中 13 条反例旧版错误接收。合法标识继续由宿主和主会话确认。Pi 和 Codex 的常规启动回执只在需考虑独立评审的档位提示记录真实依据。omp 的证据仍由宿主持有。检查外部来源字符串无法证明独立评审实际发生。
- Pi review 原来公开 `resumeFrom` 可选参数，同时禁止续跑。改为单次派发需给出 task，拒绝额外参数。保留实际执行入口的复核，常规 on 允许原有同角色续跑，也保留等待和取消。真实 Pi 隔离测试通过回环服务核对公开参数、续跑请求被拒且没有子请求、允许的只读评审与普通模式续跑。Pi 模式的违规请求即使被拦截也计入分析。

在首组 `pi/feature/11/1` 的集中拒绝后进一步检查工作清单。收尾前按已核实的 Git 事实区分历史查询不完整、没有归属、漏列应复验的工作和多列 OID。只在拒绝时给核对方法，不代填、不写恢复记录。不能从原因类别判断哪种具体分支曾经出现。

`p32long` 加上述修正为 `p32wide`（`3dee10c58a328582`），`p32trim` 加修正为 `p32lean`（`d7a727a27be7b54d`）。在 `$dir` 复现。旧内容仅替换测试，218 项中 16 项失败（来源 13，Pi 参数 1，启用工作流的启动回执 2）。两份新构建的同一清单均全部通过。另有 4 条工作提交错误诊断用例，追加修正前均命中断言。两份新构建的 660 项扩展回归全部通过。

```bash
set -e
cp -a p32trim p32check
for f in test/unit/close-evidence.test.ts test/unit/tasks.test.ts test/unit/pi-review.test.ts test/pi/test.mjs test/unit/close.test.ts; do
  cp "p32lean/$f" "p32check/$f"
done
for v in p32check p32wide p32lean; do
  run_checks() { (cd "$v" && npm test -- close-evidence pi-review tasks --reporter=json --outputFile=../"$v"-gate.json); }
  if test "$v" = p32check; then run_checks && exit 1; else run_checks; fi
done
node - <<'JS'
const a = require('node:assert/strict')
const names = []
for (const side of ['p32check','p32wide','p32lean']) {
  const report = require('./'+side+'-gate.json')
  const entries = report.testResults.flatMap(f => f.assertionResults)
  const failed = entries.filter(t => t.status === 'failed')
  a.equal(entries.length, 218)
  a.equal(failed.length, side === 'p32check' ? 16 : 0)
  a.equal(report.numPassedTests, entries.length - failed.length)
  for (const e of failed) a.match(e.failureMessages[0], /^AssertionError:/)
  names.push(entries.map(e => e.fullName).sort())
  console.log(side, entries.length, failed.length)
}
a.deepEqual(names[0], names[1])
a.deepEqual(names[1], names[2])
JS
(cd p32lean && npm run typecheck)
(cd p32check && npm test -- test/unit/close.test.ts -t '不代填 OID') && exit 1
for v in p32wide p32lean; do
  (cd "$v" && npm test -- close review docs cli-context delegate-roles codex-skills tasks)
done
(cd p32lean && npm run test:pi)
```

旧宿主对照 `(cd p32check && npm run test:pi)` 在 `checkReview` 核对真实请求定义时命中 `required.includes("task")` 断言。真实回环测试只用隔离的临时用户目录。

## 说明长度与新增保护的固定回放

再次用等长路径下的四个离线探针逐字段复算。每对 48 条，结果如下。

- `p32long → p32trim` 有 13 条不变，35 条各减少 56 字节。包括开启工作流的 6 条宿主首请求、20 条上下文记录和 9 条技能记录，其他内容一致。
- `p32long → p32wide` 和 `p32trim → p32lean` 的变化一致。各 24 条不变。Pi 评审模式下的工具表减少 64 字节，启动后的相关回执在 Pi 和 Codex 中都增加 60 字节。逐项看，12 条减 64，6 条净减 4，6 条增 60。均为 UTF-8 请求字节，包含历史时同一回执可能被重复携带。
- 两份修正后的打包归档各 128 件，均通过 CLI、MCP、插件与指引校验。与 P0.8 的全量清单比，除产品构建和修订号外逐字段相同。

## 首组中断记录

B 第 2 轮 `codex/feature-codec/11` 首次运行报 `incomplete-stream`，最后一次请求在 finish 主角色。保留原 41 次请求。输入、缓存、输出与总 Token 有缺口，分别已知 939,001、862,208、30,336、969,337。未分配虚构费用。恢复前确认无未决请求，重跑预览逐字比对。跳过已完成的两批，B 第 2 轮只补一项。依照上述脚本在 `runSuite` 参数数组中仅为这批追加 `"--retry-errors"`。前 83 个有效样本不重跑。没有把网络故障当成交付失败。

补测返回有效的审批失败。其结果计入正式分母，不因分数再试。B 第二轮结束时累计有效 84 项、全部尝试 85 次。中断前已知的 Token 另计入总量。`resources` 在计量不完整时不计算每次成功的 Token。

## 升级边界

旧计划的分支简写与既有回执字段可正常恢复。新校验仍会拒绝旧工具曾接收的占位来源和互相矛盾的验收结果。升级前应先核对未结的 `close-pending.json` 并用原宿主对原证据办理有效的收尾。如存在缺失或冲突不能据此放行，也不能自动改写待收尾计划。恢复记录与回执属于本地资料，保留原件，不将其当作可随意编辑的输入。

## 否决后核实终态

常驻参数对照的前两轮在两边各发现一条 Pi 明确否决后重新修改并评审的记录。后续回执均能核实身份和正文，评测无法确认通过。未保存原文，不推定是肯定还是否定。最终执行判据保持原失败。

Pi 在 reviewer 完成的通知、同步和 wait 回执中提示核准结论和当前补丁。文字位于原文之外，保持首行协议、正文标记以及重复领取限制。取消、其他角色、普通模式的续跑能力不变。此处不代替宿主判断。`p32wide` 与 `p32lean` 都含此项适配。先执行上文 `p32check` 原参数对照，再复现通知方面的两条旧错。

```sh
cp p32lean/test/pi/selftest.ts p32check/test/pi/
(cd p32check && npm run test:pi)  # 旧版，两个提醒断言失败
(cd p32lean && npm run test:pi)   # 新版
```

新版本 Pi 自检 359 项及真实回环通过，核对结果标签、否决正文、重复调用、取消、其他角色、父子隔离和通知。固定回放未调用 reviewer，新增通知的上下文代价由实际请求计量。

## 第三组复验

前两组的配对及判断分别见 [首轮评审](review.md) 与 [常驻说明](trim.md)。以明确选择的短版 `p32trim` 为 A，追加对照修正的 `p32lean` 为 B。5 道开发题，90 对，最大请求 14,400。其中 `review-boundary` 因首组第三轮 Core 样本的主答错误加入。复验目标是跟踪拒绝、证据有效性、漏报、误报与实际收尾。观察到的原始错误继续计入前两组。该组同时改变几个环节，无法从总体变化确定某一项的独立效果。

## 终态及证据复验复算命令

从同一父目录运行。A 为 p32trim，B 为 p32lean，两者分别完成安装和构建。先生成预览并核对计划。评测期间保留原始目录，故障后可按原命令续跑。仅对基础设施错误追加 `--retry-errors`。不要用同一输出目录混合不同构建。

```sh
set -e
ROOT="$PWD"
OUT="$ROOT/results"
mkdir -p "$OUT"
FOCUS=review-evidence,review-clean,review-boundary,feature,feature-codec
run_side() {
  (cd "$ROOT/$1"
   folder="$OUT/p32-guard-$2"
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
run_side p32trim a preview
run_side p32lean b preview
run_side p32trim a 1
run_side p32lean b 1
run_side p32lean b 2
run_side p32trim a 2
run_side p32trim a 3
run_side p32lean b 3
cd "$ROOT/p32lean"
A="$OUT/p32-guard-a"
B="$OUT/p32-guard-b"
node bench/report.mjs "$B" --baseline "$A"
node "$AUDIT/audit.mjs" "$A" "$B"
```

本机现有明细在 `dist/bench/iteration-04-08` 下。只复算时在候选项目根设置 `OUT` 为该目录的绝对路径，设置 `AUDIT` 后从 `A=` 一行执行。审计脚本检查协议、路由、计划、有效明细、配对以及报告。真实模型运行不会逐字复现。

仍在候选检出运行 `node "$P31/rework.mjs" "$A" "$B"` 与 `node "$RESEARCH/receipts.mjs" "$A" "$B"`。

## 共享守则与角色正文合并后的格式

第三组 B 的 Pi `feature/review/1` 仍有修正后结论不明的样本。核对三端最终角色发现，原共享守则要求未指定格式时给出通用状态加一句结论，评审是否通过另行说明。专用角色要求首行只写一次判定。明确指定的严格格式优先，其次使用评审角色专用格式，其他角色仍用通用状态。只消除冲突，保留事实、缺陷和未验证项。

追加合成后的提示断言，在 `p32lean` 只换单测时 9 项通过、1 项断言失败。`p32role`（`2655f85f8f218cdb`）的 Pi、Codex、omp 与上下文联合测试 221 项通过。对比 29 个路径，只有共享守则和对应单测改变。共享文件 1,483 → 1,498 字节。该段由各子角色共同读取，增量不能当作主会话每一轮的额外字节。本轮的固定成本应结合实际角色调用衡量。

```bash
set -e
cp -a p32lean p32prior
cp p32role/test/unit/delegate-roles.test.ts p32prior/test/unit/
(cd p32prior && npm test -- delegate-roles) && exit 1
(cd p32role && npm test -- delegate-roles omp-review omp-roles cli-context && npm run typecheck)
wc -c p32{lean,role}/agents/_shared/subagent-conduct.md
```

预选最后一次单项试验 `p32-role`，覆盖开发、修复、预置缺陷和干净审查，原先四题仅有预览，见 `p32-pre-role-{a,b}-preview.json`。第三组另有一条 Codex `feature-codec/11/2` 明确否决后更新而同一交付期未有可核实通过的结论，追加该题再预览。最终执行 90 对，最大请求 14,400。重点核对两端的首次、最终可判结论及必审记录，同时观察角色未变化的主会话对照。保留以往的全部负例，不以重试提高分数。

## 角色格式复算命令

从同一父目录运行。A 为 p32lean，B 为 p32role，两者分别完成安装和构建。先生成预览并核对计划。评测期间保留原始目录，故障后可按原命令续跑。仅对基础设施错误追加 `--retry-errors`。不要用同一输出目录混合不同构建。

```sh
set -e
ROOT="$PWD"
OUT="$ROOT/results"
mkdir -p "$OUT"
FOCUS=fix,feature,review-clean,review-evidence,feature-codec
run_side() {
  (cd "$ROOT/$1"
   folder="$OUT/p32-role-$2"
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
run_side p32lean a preview
run_side p32role b preview
run_side p32lean a 1
run_side p32role b 1
run_side p32role b 2
run_side p32lean a 2
run_side p32lean a 3
run_side p32role b 3
cd "$ROOT/p32role"
A="$OUT/p32-role-a"
B="$OUT/p32-role-b"
node bench/report.mjs "$B" --baseline "$A"
node "$AUDIT/audit.mjs" "$A" "$B"
```

本机现有明细在 `dist/bench/iteration-04-08` 下。只复算时在候选项目根设置 `OUT` 为该目录的绝对路径，设置 `AUDIT` 后从 `A=` 一行执行。审计脚本检查协议、路由、计划、有效明细、配对以及报告。真实模型运行不会逐字复现。

仍在候选检出运行 `node "$P31/rework.mjs" "$A" "$B"` 与 `node "$RESEARCH/receipts.mjs" "$A" "$B"`。每组使用各自的 A 与 B，报告不跨组拼接配对。

## 宿主验证与试验版本的边界

`p32lean` 的一次 `npm run test:omp` 与真实试验并行，在 `test/omp/review-close.mjs:188` 新建文件监听器时触发 `EMFILE`。系统的同用户 inotify 实例上限是 128，同时运行的多个宿主会使用这些名额。未调整系统设置。真实试验结束后在原样的隔离构建单独执行完整命令通过。此后将 omp 与其他宿主分批运行。早期异常是系统拒绝创建监听器，无法由此精确判断触发时每个进程占用的名额。

在启动 `p32-role` 前，B 的相同文件另取工作区和隔离检出构建（`05a924e077bf33a6` 与 `2655f85f8f218cdb`）。两者单测各 1,543 项。隔离用户下的三宿主、委派、安装、259 项 Node 22 子集和 295 项评测器测试通过。工作区离线验证为 233 份主清单、72 份矩阵、30 个评审组合、17 个行为、36 个场景、48 份探针，历史协议共 47 份明细重算。命令同“离线回归和构建”。最终交付另外含下一节的计数兼容修正，不把最后一次真实观察视为这个不同构建的实测。

## 前后计数的兼容性

第三组完成后追加检查。旧规则对 `0 tests skipped` 与 `tests skipped: 0` 给出不同结论，中文后置的零也误拒。另有单数未执行与零通过被错误接收。`p32ship` 与 `p32role` 仅在 `extensions/nonllis/close-evidence.ts` 和 `test/unit/close-evidence.test.ts` 两处不同。不改角色、交接或评测代码。后置零值限同一字段的末尾，不把下一项的零借给上一项。仍只校验已知形式，不解析任意测试框架输出。

在 `$dir` 的临时副本，将 `p32ship` 的测试叠到真实试验版，125 项中 9 条失败，其中 5 条误拒、4 条误收。`p32ship` 的同名清单全部通过。后续修正与扩展用例见[复验记录](recheck.md)。

```bash
set -e
cp -a p32role p32qact
cp p32ship/test/unit/close-evidence.test.ts p32qact/test/unit/
(cd p32qact && npm test -- close-evidence --reporter=json --outputFile=../p32countstatus-red.json) && exit 1
(cd p32ship && npm test -- close-evidence --reporter=json --outputFile=../p32countstatus-green.json)
node - <<'JS'
const a = require('node:assert/strict')
const results = ['red','green'].map(x => require('./p32countstatus-'+x+'.json').testResults.flatMap(f => f.assertionResults))
a.deepEqual(...results.map(tests => tests.map(t => t.fullName).sort()))
a.deepEqual(results.map(tests => tests.length), [125,125])
a.deepEqual(results.map(tests => tests.filter(t => t.status === 'passed').length), [116,125])
JS
```

另在 `p32role`、`p32ship` 各执行一次下列合成组合。旧版 176 种写法有 47 个不符，断言失败。修正后 176 个均符合。这些写法按 0、1、10、20 及同义词组合，不能当成 47 个独立缺陷。

```sh
node --input-type=module - <<'JS'
import { passed } from './extensions/nonllis/close-evidence.ts'
import assert from 'node:assert/strict'
const samples=new Map()
for (const n of [0,1,10,20]) {
  for (const checks of ['tests','checks']) {
    for (const state of ['not run','skipped']) {
      for (const bits of [n+' '+checks+' '+state,checks+' '+state+': '+n,checks+' '+state+'='+n]) samples.set('lint passed, '+bits, n===0)
    }
    samples.set('lint passed, '+n+' '+checks+' passed',n>0)
  }
  for (const checks of ['测试','校验','检查']) {
    for (const state of ['未执行','未运行','已跳过']) {
      for (const bits of [n+' 项'+checks+state,checks+state+'：'+n+' 个',checks+state+n+'项']) samples.set('构建通过，'+bits, n===0)
    }
    samples.set('构建通过，'+n+' 项'+checks+'通过',n>0)
  }
}
const bad=[...samples].filter(([bits,ok])=>passed(bits)!==ok)
console.log(samples.size,bad.length)
assert.equal(bad.length,0)
JS
```

上文的重建步骤在本地演练，11 种临时检出各 29 个路径逐字节相同，包含已撤去变更的 `tools.ts`。在两个交付检出内均以 `node bench/run.mjs --live --full --parallel 8 --dry-run` 检查清单。隔离构建同 P0.8 全量清单比较，除产品修订号和构建指纹外完全相同。每侧 1,165 个任务，最多 93,200 次请求。此处仅预览。

## 切换评测器前的产品候选

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `0c7534f69bda3028` 含任务外原有依赖差异，隔离构建 `d9c82f65c33db24b` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1559 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 295 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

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
