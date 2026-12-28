# 改用自部署 Qwen

2026-12-27 20:43（上海）用户要求后续评测停用 `group/light-models`，使用自部署的 Qwen。查询本机 Magpie 的 `/v1/models`，名称为 `immvira-ai/qwen4-35b-a3b`，支持 high。真实主子请求锁定该名称和档位。无请求级自动回退。模拟探针只连测试夹具。没有更改用户的系统配置、框架偏好、题面、隐藏判据或回答评分。

## 早期证据与恢复边界

- 切换时确认旧评测进程已退出。前 3 组完整配对和第 4 组的部分记录原样保留。第四组两版各计划 90 次，实际有效 89 与 60，仅有 60 对可以比较。中断计量及原始断点见[说明](role.md)。
- 本项旧路由 8 份清单计划 684 次，653 个有效终态，全部尝试 655 次。首组断流 1 次，第四组中断 1 次。共 8,018 个请求，已知 117,748,620 Token，2 次的总用量不完整。切换前整个路线图的 54 份真实清单中，4,396 个有效终态、4,405 次尝试，40,742 个请求，已知 467,593,127 Token。各阶段含不同试验，不能把这些数量当作同一组成功率的分母。早期费用未知。
- 真实调用经过 `options`、`validateConfig`、`plan` 与 provider 的同一配置。旧路由仅用于报告重建。旧评分器指纹取自切换前的定义。重算时仍核对实际题目、宿主、档位、预算和观测，不能只复制配置指纹。新旧路由不能配对，使用不同输出目录。
- 对 `baseline-040`、`p31-risk`、`p32-review`、`p32-trim`、`p32-guard`、`p32-role` 的完整 JSON 分别运行切换前后的 `bench/report.mjs`。6 份结果逐字节相同。P0.8 全量仍有 1,165 个有效终态，1,099 个严格通过。5 份对照各有 126、126、36、90、60 对可比。原前三份回执分析也逐字节一致。
- 已确认自部署模型的调用费为零。报告只在明细为真实直接请求、模型精确匹配且费用确实记作 0 时保留零，按角色和阶段分别核对。旧组名、回复中出现 Qwen、缺失值、其他金额均不能当作零价。无价表的估算仍未知。未计硬件、能耗和运维。

## 重建三个试验版、修正候选和 0.4.0 对照

首行规则配对的 B 使用 `p32qend`，A 仅撤回共享首行规则和单测。字段说明试验 `p32qtry` 相对 B 只改一行。三版均含计数兼容修正，与旧试验的构建分开。从本任务提交按[送审顺序](README.md)逆序逐项应用补丁，直到还原目标检出。前三个试验版均以第一次送审为起点。以下在仓库根的 Bash 执行。`RESEARCH`、`AUDIT`、`P31` 在任务归档前后使用各自的实际目录。

```bash
set -e -o pipefail
ROOT="$PWD"
base=4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8
work=$(git log -1 --format=%H --grep='^Task: 12-26-review-evidence-refresh$')
test "$(git rev-parse "$work^")" = "$base"
RESEARCH="$ROOT/.nonllis/tasks/archive/2026-12/12-26-review-evidence-refresh/research"
AUDIT="$ROOT/.nonllis/tasks/archive/2026-12/12-26-focused-context/research"
P31="$ROOT/.nonllis/tasks/archive/2026-12/12-26-risk-counterexamples/research"
dir=$(mktemp -d)
for v in p32qlea p32qtry $(node "$RESEARCH/restore.mjs" --list) qbase040; do
  dst="$dir/$v"
  git clone -q --local --no-hardlinks . "$dst"
  if test "$v" = qbase040; then
    git -C "$dst" checkout -q --detach 9dd87b17f9020034a653b406d6fe3b937434093c
    git archive "$work" -- bench | tar -xf - -C "$dst"
  else
    git -C "$dst" checkout -q --detach "$base"
    git archive "$work" -- README.md agents bench extensions omp prompts skills test | tar -xf - -C "$dst"
    git -C "$dst" restore --source="$base" -- extensions/nonllis/tools.ts
    case "$v" in p32qlea|p32qtry) target=p32qend ;; *) target="$v" ;; esac
    node "$RESEARCH/restore.mjs" "$dst" "$target"
    if test "$v" = p32qtry; then git -C "$dst" apply --unidiff-zero "$RESEARCH/qwen-params.patch"; fi
    if test "$v" = p32qlea; then git -C "$dst" apply --unidiff-zero "$RESEARCH/before-role.patch"; fi
  fi
  (cd "$dst" && npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build)
done
cd "$dir"
```

确认 A 与 B 的 38 个变更路径中仅 `agents/_shared/subagent-conduct.md` 和 `test/unit/delegate-roles.test.ts` 不同。两者的评测构建指纹分别为 `d1b9c1d60eddcf6e` 和 `165baac107408797`。构建指纹包含评测脚本。B 与切换前 `p32ship` 的隔离安装内容 128 项逐字节相同，文件模式也相同。原锁文件的独立构建不含本机额外依赖修改。

`qbase040` 的产品为 `9dd87b17f9020034a653b406d6fe3b937434093c`，只覆盖评测目录。与原始 P0.8 工件中的 `nonllis-0.4.0.tgz` 逐字节一致，SHA-256 为 `48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6`。新评测构建 `8bdf2c60ecef54f6`。分别用 `node bench/run.mjs --live --full --parallel 8 --dry-run` 预览。与旧路由预览相比，43 个配置指纹全部不同，除模型、指纹和构建外所有字段一致。与 B 的 Qwen 全量预览除产品修订号和构建以外所有字段一致。每版各 1,165 个作业。最终对照必须使用同一 Qwen 评测器和模型。

## 反例和回归

旧实现仅叠加本次变更的评测测试。首次重放因启动失败路径未清理模拟服务器，手动终止了该条测试进程。将创建 provider 纳入测试的清理范围后，同一套测试能正常结束。切换前 123 项中 12 项失败，包含旧路由仍能执行、Qwen 被拒、元数据和价格不匹配。切换后 123 项全部通过。在隔离的真实 Pi 与 Codex 上，模拟上游分别收到主子同名模型和 high，核对了实际请求协议。

```bash
set -e
git clone -q --local --no-hardlinks "$ROOT" "$dir/older"
git -C "$dir/older" checkout -q --detach "$base"
git -C "$ROOT" archive "$work" -- bench/test | tar -xf - -C "$dir/older"
(cd "$dir/older" && npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build)
tests=(bench/test/{plan,library,report-seven,provider}.test.mjs)
(cd "$dir/older" && node --test "${tests[@]}") && exit 1
(cd "$dir/p32qend" && node --test "${tests[@]}" && node --test bench/test/*.test.mjs)
```

在上述旧检出中执行以下只读程序，得到原评分器指纹和用于报告回归的单题样本。此处只生成计划，无模型请求。不要用旧检出执行真实评测。

```sh
node --input-type=module - <<'JS'
import { readFileSync } from 'node:fs'
import { digest, plan, pilot } from './bench/plan.mjs'
import { options } from './bench/run.mjs'
const source=readFileSync('bench/plan.mjs','utf8')
const files=JSON.parse(source.match(/const scorer = digest\((\[[^\]]+\])/)[1].replaceAll("'",'"'))
const scorer=digest(files.map(name=>readFileSync('bench/'+name+'.mjs','utf8')))
const fixture=plan([pilot[0]],{...options(['--live']).config,hosts:{node:'node',pi:'pi',codex:'codex'}})[0]
console.log(JSON.stringify({scorer,fixture}))
JS
```

## 新模型真实试跑

在 `p32qend` 用独立的 `qwen-pilot` 目录。三题各六组，各组一轮，Pi 12 个、Codex 6 个。18 个有效终态，无无效项。严格通过 11，业务通过 14，流程 14 通过、2 失败、2 未知。Codex `fix` 六项全过。Pi `trace` 六项严格格式都不合格，其中三项业务字段正确。Pi `feature` 五项严格通过，一项稳定性失败。另有 `feature/11` 的归档可见但收尾结果不通过。保留失败和未知，不将试跑与配对试验合并。

224 次请求，主会话 185、worker 14、reviewer 25。按阶段为规划 22、澄清 6、执行 129、收尾 67。输入 2,578,386（含缓存 2,223,872），输出 74,948（含推理 30,552），总计 2,653,334 Token。请求费 0，估算未知。返回均为请求名称回显。相同命令复跑时新增作业 0，全部计数相同。

```bash
set -e
export BENCH_ENDPOINT=http://127.0.0.1:3425
OUT="$dir/results"
mkdir -p "$OUT"
cd "$dir/p32qend"
args=(--live --pilot --parallel 4 --out "$OUT/qwen-pilot")
node bench/run.mjs "${args[@]}" --dry-run > "$OUT/qwen-pilot-preview.json"
node -e "require('node:assert/strict').equal(require(process.argv[1]).model,'immvira-ai/qwen4-35b-a3b')" "$OUT/qwen-pilot-preview.json"
node bench/run.mjs "${args[@]}"
node bench/run.mjs "${args[@]}"
node bench/report.mjs "$OUT/qwen-pilot" --json
```

## 共享首行规则复测

执行前各预览 90 个作业，种子 42，3 轮，并发 6，80 个请求或 480 秒封顶。两版共 180 个作业，14,400 个请求上限不含基础设施故障的重试。真实复跑另用空目录。已确认执行器检查主子请求的模型和推理档位，且两版的预览在修订号、构建指纹之外逐字段相同。

```bash
set -e -o pipefail
export BENCH_ENDPOINT=http://127.0.0.1:3425
OUT="$dir/results"
mkdir -p "$OUT"
FOCUS=fix,feature,review-clean,review-evidence,feature-codec
STUDY=p32-qwen
run_side() {
  (cd "$dir/$1"
   folder="$OUT/$STUDY-$2"
   if test "$3" = preview; then
     node bench/run.mjs --live --focus "$FOCUS" --parallel 6 --out "$folder" --dry-run > "$folder-preview.json"
   else
     node --input-type=module -e '
       import assert from "node:assert/strict"
       import { options, runSuite } from "./bench/run.mjs"
       const [round, out, focus, ...extra] = process.argv.slice(1)
       const opts = options(["--live", "--focus", focus, "--parallel", "6", "--out", out, ...extra])
       assert.equal(opts.config.model, "immvira-ai/qwen4-35b-a3b")
       assert.equal(opts.config.effort, "high")
       await runSuite(opts, Number(round))
     ' "$3" "$folder" "$FOCUS" "${@:4}"
   fi)
}
run_side p32qlea a preview
run_side p32qend b preview
run_side p32qlea a 1
run_side p32qend b 1
run_side p32qend b 2
run_side p32qlea a 2
run_side p32qlea a 3
run_side p32qend b 3
```

### 离线复算

现有明细在项目根的 `dist/bench/iteration-04-08`。将 `OUT` 设为它的绝对路径。以下只将 P2.2 归档中审计脚本的预期模型名改为新部署，写入临时目录。原件不动，仍需对照可信的题库、指纹、清单和明细。角色与收尾的分组统计使用同一对原始结果。

```bash
set -e -o pipefail
cd "$dir/p32qend"
A="$OUT/p32-qwen-a"
B="$OUT/p32-qwen-b"
node bench/report.mjs "$B" --baseline "$A"
sed 's@group/light-models@immvira-ai/qwen4-35b-a3b@g' "$AUDIT/audit.mjs" > "$dir/qwen-audit.mjs"
node "$dir/qwen-audit.mjs" "$A" "$B"
node "$P31/rework.mjs" "$A" "$B"
node "$RESEARCH/receipts.mjs" "$A" "$B"
node "$RESEARCH/exposure.mjs" "$A" "$B"
```

## 重建与复算核对

临时检出演练了本页的重建过程。A、B、字段试验、修正候选及 0.4.0 与各自实验目录的评测器文件和安装内容逐字节相同，五份指纹一致。用真实试跑与旧 0.4.0 全量作交叉输入，覆盖率分别为 18 与 1,165，可配对区组和样本均为 0，调用费分别为 0 与未知。旧档案的原始 JSON 对照执行如下。`older` 的测试与新测试一致，不影响旧报告逻辑。

```bash
set -e -o pipefail
OUT="$ROOT/dist/bench/iteration-04-08"
check_history() {
  node "$dir/older/bench/report.mjs" "$@" --json > "$dir/old-report.json"
  node "$dir/p32qend/bench/report.mjs" "$@" --json > "$dir/next-report.json"
  cmp "$dir/old-report.json" "$dir/next-report.json"
}
check_history "$OUT/baseline-040"
for key in p31-risk p32-review p32-trim p32-guard p32-role; do
  check_history "$OUT/$key-b" --baseline "$OUT/$key-a"
done
node "$dir/p32qend/bench/report.mjs" "$OUT/qwen-pilot" --baseline "$OUT/baseline-040" --json |
  node -e 'const data=JSON.parse(require("node:fs").readFileSync(0));require("node:assert/strict").equal(data.matches,0)'
```

旧报告回放使用旧检出的原评测器。在需要直接审计原始归档的情况下，P0.8 和 P2.2 的原始脚本仍应在对应冻结检出下运行。不得更改归档内的预期值。

## 调用时机与字段说明的离线核对

`policy.mjs` 在两份检出各使用 14 个合成对照。每个宿主有两个派发时点、两种带角色的只读组各两个尝试次数，另有一次用调研代替评审的反例。实施阶段缺失的独立评审不能用收尾阶段的评审替代。一次成功启动、一次失败的两次尝试也不等于一次派发。两版均符合这些断言。此处不接触真实回答，也不改变判题。

`p32qtry` 的评测构建指纹为 `b8b46375a05da170`。与 `p32qend` 一行之差，两者同为 23 个字节的测试项说明。在该候选执行 `npm test -- close-evidence cli-context tasks`，407 项通过。`npm run typecheck`、`git diff --check` 通过。

`schema.mjs` 在沙箱内向两个宿主提供本地套接字。检查真实工具数组、模型和档位，在内存中将目标值统一后，比较工具字节和整个数组的摘要。未把请求转发给模型。另按 `validation.md` 的四条探针命令在首行规则配对中各查一次，单独核对未派发角色时的输入。首行规则配对 48/48 的探针记录完全相同。字段配对的两个宿主各覆盖六个组。12 对定义的字节和统一后的摘要均相同。`10,review,11` 三组各出现一次目标说明，其他组均为零。Pi 这三组的工具定义为 7,217、10,023、10,459 字节，Codex 为 14,316、26,978、26,978 字节。字节相同不保证 Token 相同。

```bash
set -e -o pipefail
for side in p32qlea p32qend; do
  (cd "$dir/$side" && node "$RESEARCH/policy.mjs")
  (cd "$dir/$side" && node bench/probe.mjs && node bench/context-probe.mjs &&
    node bench/context-probe.mjs --core && node bench/skill-probe.mjs) > "$dir/$side-probes"
done
diff -u "$dir/p32qlea-probes" "$dir/p32qend-probes"
(cd "$dir/p32qend" && node "$RESEARCH/schema.mjs" original) > "$dir/original-schemas"
(cd "$dir/p32qtry" && node "$RESEARCH/schema.mjs" trial) > "$dir/trial-schemas"
test "$(wc -l < "$dir/original-schemas")" = 12
diff -u "$dir/original-schemas" "$dir/trial-schemas"
```

## 单字段试验

两版各 36 项，合计 5,760 请求上限，不含基础设施故障的重试。预览中只有构建和产品标识可以不同。执行使用上文定义的 `run_side`，用新的输出目录。只在离线复算已完成试验时使用现有明细。

```bash
set -e -o pipefail
STUDY=p32-hint-qwen
FOCUS=feature,feature-codec
run_side p32qend a preview
run_side p32qtry b preview
run_side p32qend a 1
run_side p32qtry b 1
run_side p32qtry b 2
run_side p32qend a 2
run_side p32qend a 3
run_side p32qtry b 3
```

```bash
set -e -o pipefail
cd "$dir/p32qtry"
A="$OUT/p32-hint-qwen-a"
B="$OUT/p32-hint-qwen-b"
node bench/report.mjs "$B" --baseline "$A"
node "$dir/qwen-audit.mjs" "$A" "$B"
node "$P31/rework.mjs" "$A" "$B"
node "$RESEARCH/receipts.mjs" "$A" "$B"
node "$RESEARCH/exposure.mjs" "$A" "$B"
node "$RESEARCH/first-close.mjs" "$A" "$B"
```

## 第二轮恢复

B 的 `codex/feature-codec/01/2` 起于 2026-12-27T13:42:45.061Z，37,810 毫秒后宿主提前退出。规划 3 次请求，实施 1 次，全部为主会话，未派发子角色。输入 41,741（缓存 38,080），输出 4,425（推理 4,089），共 46,166 Token。全部为模型名回显。没有证据定位宿主退出的根因。此项保留为基础设施错误，消耗计入总量。另有 `feature-codec/10/2` 在规划 4 次、实施 76 次后触达上限，未进入收尾，按超时计算。

B 的前两轮共 24 次尝试，23 个有效终态，停止后没有待决请求。两边重新生成预览，与初次保存的两份文件逐字节相同。按清单和已有有效记录求差，第二轮仅需补测以上 1 项，随后沿用原交替顺序。复现时只有在出现同样的基础设施错误并核实上述状态后，才在 B 第二轮之后、A 第二轮之前执行以下命令。

```bash
run_side p32qtry b 2 --retry-errors
```

第一次补测的 4 次请求也在同一阶段报 `host-exit`。用时 15,333 毫秒，仍然没有待决项。输入 41,836（缓存 38,080），输出 2,720（推理 2,355），共 44,556 Token。该组未开启工作流，未向模型提供本次变更的字段。两次异常均保留，合计 8 次请求、90,722 Token。重新核实清单、预览和未完成项后，第二次执行上面的恢复命令。只补一项，获得 1 个有效终态，B 前两轮恢复到 24 项有效、26 次尝试。

## 首次独立评审前的 Qwen 用量合计

三次独立实验共 5 份清单。相同目录续跑，按 runId 和 attemptId 检查去重。270 个有效终态，另有 2 次宿主退出。主子共 4,703 次请求，72,538,452 Token，调用费 0，数量字段完整。试跑与两组受控对照各有自己的分母，不合并成功率。首行指引按[首行试验](qwen.md)保留，单字段说明按[单字段试验](hint.md)撤回。首次送审使用 `p32qend`。

项目根下保留原始目录。以下命令对五套明细重新计量。已有 Qwen 目录与先前路由记录互不覆盖。

```bash
set -e
cd "$dir/p32qend"
node --input-type=module - "$OUT" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { resources, valid } from './bench/report-metrics.mjs'
const runs = new Set()
const files = ['qwen-pilot', 'p32-qwen-a', 'p32-qwen-b', 'p32-hint-qwen-a', 'p32-hint-qwen-b']
const rows = files.flatMap(folder => {
  const path = process.argv[2] + '/' + folder
  assert(!existsSync(path+'/pending.json'))
  const m = JSON.parse(readFileSync(path+'/manifest.json'))
  runs.add(m.runId)
  const all = readFileSync(path+'/results.jsonl','utf8').trim().split('\n').map(JSON.parse)
  assert(all.every(r => r.runId===m.runId && r.kind==='live' && r.model==='immvira-ai/qwen4-35b-a3b' && r.effort==='high'))
  assert.equal(all.filter(valid).length, m.jobs.length)
  return all
})
const {known:k,missing:u}=resources(rows)
assert.deepEqual([runs.size,new Set(rows.map(r=>r.attemptId)).size,rows.length,rows.filter(valid).length],[5,272,272,270])
assert.deepEqual([k.requests,k.total,k.actualUsd,u.requests,u.total,u.actualUsd],[4703,72538452,0,0,0,0])
JS
```

## 首次送审候选离线回归和构建

基点 `4be57ed629bdb2d4a09ba2f782a682bcdb6ed1e8`。候选在同一提交的独立检出覆盖本任务的产品代码、文档和测试。工作区构建 `9081e971e6d01c57` 含任务外原有依赖差异，隔离构建 `165baac107408797` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1563 项单测，Node 22 的命令行和 MCP 子集 259 项，评测器 299 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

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
