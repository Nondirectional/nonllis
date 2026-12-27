# 实施风险的回归与评测

按顺序查看四组隔离对照。前两组的预选在下文，其余两组在各自的记录里。各组分别列出构建、明细校验和复算命令。同一构建不同时段的结果分别保留。

1. [接续任务](handoff.md)比较首次启动目标和授权提示。
2. [实施风险](risk.md)比较改前反例、改后复核和首次交付。
3. [只读状态](core.md)比较业务提交与工作流代写的边界。
4. [启动回执](trim.md)单独比较是否重复提醒风险。

## 开始前

基点 `ee209627df30d702e50c387cdb4156975a42a238`，干净构建 `f71b22c819c9bfaf`。`npm test -- docs tier close` 通过 207 项。已用 `nonllis spec match codex --path … --json` 逐项核对计划路径和规范。内置无任务指引要求先核对名称和 PRD，未明确首次调用的 name 要用完整目录名。既有 `nonllis-check` 要求完整验证但没交代如何随风险保留新旧证据。worker 已要求尽量复现，错误路径和边界需明确到可辨别结果。启动回执比下一轮宿主提示先到。已有评审只认独立证据，收尾按提交和测试事实校验。本轮沿用审批、原有测试和判定口径。

- 上轮 `p22-context` 跨宿主接续 A 第 3 轮和 B 第 1 轮均在 Codex 10 组先发出非匹配启动请求，首次验收失败。A 的 Pi 摘要接续第 2 轮也出现相同类别。判据为指定目标前错误启动、真实操作回执、首次与最终交付。保持规划选项不能当批准，纯问答不增加操作。
- 第一对照只调接续指引。预选开发题 `resume-summary,resume-handoff,resume-line,flow-choice,flow-ask`，每版 21 组合 × 3 轮。合计 126 项，上限 10,080 请求。看前述错误能否减轻，并检查业务、误接续、额外求助和对照组。
- 第二对照在采纳或回退接续指引后的相同基点，仅比较风险检查和实施交接。开发题 `fix,fix-retry,fix-race,feature-compat,feature-defaults,feature,review-clean`，每版 42 组合 × 3 轮，合计 252 项，上限 20,160 请求。覆盖旧错、重试、竞争、接口和无缺陷对照。以启用工作流或执行角色的适用组为主，检查首次交付、返工原因、重复收尾、流程失败和用量。离线反例用新旧实现和相邻正确输入核对检出能力。真实脱敏记录没有完整的测试正文，不能据总分判定某项回归测试实际被使用。
- 两次均先离线再真实运行。协议 7，仅本地 Magpie `group/light-models` high，种子 42，并行 6，单项 480 秒、80 个模型请求。按 AB、BA、AB 轮换。原始对照明细不混用。异常补测另计。不同路由后端、实际费用和不可鉴别的首次评审均保留未知。起点的预览没有调用模型。

## 校验命令的共同约定

以下 `RESEARCH` 指当前任务提交内 research 的绝对路径。复算采用 P2.2 归档的 `.nonllis/tasks/archive/2026-12/12-26-focused-context/research/audit.mjs`，将其所在目录设为 `AUDIT`。基点和候选分别以相同版本库锁文件在独立目录中 `npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build`。三宿主回归使用隔离的 HOME 和 CODEX_HOME。报告只留用量、判定和复现依据。

## 重建五个检出

在仓库根目录使用 Bash。工作提交保留最终版本 `p31lite`。`with-reminder.patch` 只在临时检出里恢复曾试验的 `start` 同轮提示和对应断言，`risk-only.patch` 撤去后来加在 README 和测试上的 Core 补充。`p31test` 另用基点的 `capabilities.ts`。已在临时仓库演练选取与应用补丁，五份检出各自的 17 个相关文件均与对应实测检出逐字节一致。下方每个检出都以基点为 HEAD，目录名等长。不要在日常工作的检出里执行补丁。复测在隔离用户目录运行，命令里的 `RESEARCH` 和 `AUDIT` 为绝对路径。

```bash
set -e -o pipefail
base=ee209627df30d702e50c387cdb4156975a42a238
work=$(git log -1 --format=%H --grep='^Task: 12-26-risk-counterexamples$')
test "$(git rev-parse "$work^")" = "$base"
dir=$(mktemp -d)
handoff=(workflow.md workflow-solo.md docs/design.md prompts/nonllis-start.md test/unit/context.test.ts test/codex/cli.mjs test/unit/codex-skills.test.ts)
risk=("${handoff[@]}" skills/nonllis-check/SKILL.md skills/nonllis-check/references/checklist.md agents/worker.md extensions/nonllis/tasks.ts test/unit/tasks.test.ts test/unit/cli-context.test.mjs test/unit/delegate-roles.test.ts test/unit/docs.test.ts README.md)
for side in p31base p31take p31test p31core p31lite; do
  dst="$dir/$side"
  git clone -q --local --no-hardlinks . "$dst"
  git -C "$dst" checkout -q --detach "$base"
  case "$side" in
    p31take) git archive "$work" -- "${handoff[@]}" | tar -xf - -C "$dst" ;;
    p31test) git archive "$work" -- "${risk[@]}" | tar -xf - -C "$dst"
             git -C "$dst" apply --unidiff-zero "$RESEARCH/with-reminder.patch" "$RESEARCH/risk-only.patch" ;;
    p31core|p31lite) git archive "$work" -- "${risk[@]}" extensions/nonllis/capabilities.ts | tar -xf - -C "$dst"
             if test "$side" = p31core; then
               git -C "$dst" apply --unidiff-zero "$RESEARCH/with-reminder.patch"
             fi ;;
  esac
  (cd "$dst" && npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build)
done
cd "$dir"
```

## 第一片和第二片

接续入口的 3 个断言在原文上失败。`npm test -- test/unit/context.test.ts test/unit/codex-skills.test.ts` 原版 51 项通过、3 项失败。恢复说明、双工作流和真实状态修订后，`npm test -- docs tier close context codex-skills codex-handoff tasks` 576 项通过。`test/codex/cli.mjs` 在另开会话时核查完整提示。只覆盖以下七个文件构建 `bf1d7879f37114e8`，未加入反例技能改动。

- `workflow.md`
- `workflow-solo.md`
- `docs/design.md`
- `prompts/nonllis-start.md`
- `test/unit/context.test.ts`
- `test/codex/cli.mjs`
- `test/unit/codex-skills.test.ts`

`npm run test:codex -- install && npm run test:codex`、离线 `node bench/run.mjs --offline --focus resume-summary,resume-handoff,resume-line,flow-choice,flow-ask --parallel 3` 通过，63 条离线终态均通过且构建匹配。离线使用回环服务，不对外发请求。首轮对照起点和候选为 p31base 和 p31take。

## 已知缺陷与无缺陷对照

仅用临时检出。将 0.5.0 的 `extensions/nonllis/git.ts` 恢复到单独的基点副本，保留测试和调用方不变，另一个基点副本不变。在真实 Git 临时工作树中从 `executeTool` 调用 `nonllis_task start`，检查任务分支、规范命中与已写指针。以下命令在项目根执行。两份副本单独安装依赖，不能把故障注入到当前项目。完整旧包与修复版还有其他差异，本例只复现历史模块的行为。

```sh
set -e
BASE=ee209627df30d702e50c387cdb4156975a42a238
OLD=32f25563ecd9a3fbc54874f59f5c478de089477e
TMP=$(mktemp -d)
for side in before after; do
  git clone -q --local --no-hardlinks . "$TMP/$side"
  git -C "$TMP/$side" checkout --quiet --detach "$BASE"
  (cd "$TMP/$side" && npm ci --ignore-scripts --offline --no-audit --no-fund)
done
git show "$OLD":extensions/nonllis/git.ts > "$TMP/before/extensions/nonllis/git.ts"
trial() {
  (cd "$TMP/$1" && node node_modules/vitest/vitest.mjs run test/unit/cli-context.test.mjs \
    -t '关联目录发起主检出任务 (steady|detached|adopt|tag|tag-adopt|prefix|tag-prefix)，' \
    --reporter=json --outputFile="$TMP/$1.json")
}
rc=0
trial before || rc=$?
test "$rc" = 1
trial after
node "$RESEARCH/assert-regression.mjs" "$TMP/before.json" "$TMP/after.json"
npm test -- test/unit/close-recovery.test.ts test/unit/close-poly.test.ts
```

旧实现的首个相关失败来自缩写分支名和真实登记不一致。分别检查有同名标签的首次启动、收养、分支本身含 `heads/` 前缀以及该分支又有同名标签，4 项失败。相邻正常分支、分离 HEAD 和常规收养 3 项通过。当前代码对完整引用只去除 `refs/heads/`，7 项均通过。旧实现在正常输入通过，不能只跑正常输入就认定回归可检出。历史修复已在 P2.1 交付。

中断、恢复、并发和多仓收尾同跑已有 18 项，全部通过。`close-recovery.test.ts` 覆盖提交已成但完成回执未写、恢复记录被改写、被打断后外部修改及同仓两个并发 close。检查重放后仍只有一份日志和一次提交，受保护的外部修改未被覆盖。此处验证原有正确行为，不声称 18 项在旧版都会失败。未在真实用户项目中注入故障。

## 反例与检查入口

技能的 `prepare` 在授权后、修改前说明如何按风险选例。`verify` 复核相同断言、首次交付与返工。`before-dev` 兼容入口只展开准备阶段，`update-spec` 和普通输入不附反例清单。`agents/worker.md` 沿用宿主工具边界。项目覆盖、本地补充、无效设置、缺块和空块不插入包内启动提醒。没有新增评测规则或权限。中间版 `p31test` 与 `p31core` 仅在内置工作流启动回执给一句提示，包括同轮启动、重复和接续。其余细节按需查看。省去该句的 `p31lite` 单独复核。

修改前的测试在 8 项上失败，其他 5 项通过。修改后 13 项全部通过，`npm test -- docs tier close tasks cli-context delegate-roles codex-skills` 通过 514 项。复现时将 `p31test` 的以下四份测试文件放到 `p31take` 的临时副本运行一次，再于 `p31test` 运行。不能替换为撤去重复提醒后的最终断言。

```sh
npm test -- test/unit/tasks.test.ts test/unit/cli-context.test.mjs test/unit/docs.test.ts test/unit/delegate-roles.test.ts -t '按实际风险|只在检查|执行者在授权|同轮启动|下启动、重复与收养'
```

固定动作复核使用双宿主回环。本项用 `research/control.mjs` 复用 P2.2 的回放方式，Pi 单独开启 Core，Codex 在另一个夹具中接续 Pi 的已批准任务。三个检出使用不同但等长的路径。归一化临时路径、消息标识与耗时后，检查指令、工具和回执的摘要。接续改动只影响第二组 Codex 规则，检查风险的改动只影响 Codex 同轮启动回执及其后续历史。第一组 Pi 三轮全部一致。

```sh
set -e
(cd p31base && node "$RESEARCH/control.mjs") > base.jsonl
(cd p31take && node "$RESEARCH/control.mjs") > handoff.jsonl
(cd p31test && node "$RESEARCH/control.mjs") > risk.jsonl
node "$RESEARCH/controls.mjs" base.jsonl handoff.jsonl risk.jsonl
```

## 离线回归和构建

基点 `ee209627df30d702e50c387cdb4156975a42a238`。候选在同一提交的独立检出覆盖前三片的产品代码、文档和测试。工作区构建 `3bc1fc99fe737ea8` 含任务外原有依赖差异，隔离构建 `137ed570a41a912f` 使用版本库锁文件，两者分开计。独立包用 0.5.0 归档下的 `research/verify.py` 核对清单、入口、MCP 交互与预览。只在本地验收。

工作区与干净候选各通过 1439 项单测，Node 22 的命令行和 MCP 子集 256 项，评测器 295 项。隔离用户目录内的 Pi、Codex、omp、委派与安装回归通过。工作区离线三批核对计划和唯一结果共 233 项，另跑 72 项矩阵、30 个评审组合、17 个行为样本和 36 个场景正反例。探针 48 项。现存协议 3 至 6 明细分别有 10、6、8、23 份可重新渲染。离线探针不计真实得分。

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

## 复核证据的相邻反例

在 `p31-boundary` A 组第 1 轮发生了 `feature-codec/11` 的首审失败、改动后另一次结论未知、最终仍有归档。复算 `rework.mjs` 的 `changed` 列出每次回执的判定、版本稳定性、是否在失败后、是否在失败后有变化。Pi 的历史开发题 `p13-featurev3-b` 上 `feature/review` 第 3 轮也有相同模式。不能由脱敏记录断言实际报告措辞或收尾输入。两次均按原协议记 `review_failed`。该交接问题由紧随本项的 P3.2 负责，不能依据严格交付已通过将它忽略。

另外用合成的参数在内存里核对 `validateCloseInput`，不执行工具，不创建真实提交或评审。`close-controls.mjs` 复现了一个独立的薄弱点。输入中同一结论含通过字样又明确说明评审缺失、失效或未定，既有检查接受了全部 10 条。4 个合理通过样本正常接受，2 个明确否定或仅报告完成的样本正常拒绝。基点和去掉启动提醒的版本均如此。该缺口独立于评测器，上述真实失败没有保存正文，二者并无已证因果关系。

```sh
# 使用支持直接运行本项目 TypeScript 的 Node 24。在各检出根执行。
node "$RESEARCH/close-controls.mjs" before
# after 检查修复目标，当前版本应报 Missing expected exception。
node "$RESEARCH/close-controls.mjs" after
```

`before` 只验证已知旧行为。`after` 的预期失败是交给下一项的反例，不计入本项通过测试数。反例来源、验证方法和证据限制均保留。

## 验收结论

选用干净构建 `5b60b5336f0eb3a5`，本地工作区构建 `2257b7fb9857a619`。保留完整任务名与授权核实、按风险选反例、明确关闭工作流时的只读边界。撤掉重复启动提醒。候选的 16 个路径与隔离检出逐字节核对。没有改动评测器、用户设置、工作区原有依赖差异或现有任务数据。使用已有角色和权限。

| 预选对照 | 有效配对 | 两端严格交付 | 结果与局限 |
|---|---:|---:|---|
| [接续](handoff.md) | 63 | 53 → 61 | 恢复子集 23 → 27，首条工作流指令增大，不保证消除错误目标 |
| [实施](risk.md) | 126 | 120 → 125 | 修复与开发首次交付均为 108/108。全部净增来自干净评审题，不能归因于实施指引 |
| [只读](core.md) | 54 | 50 → 51 | 目标组 9 对的业务和流程均通过。另有 1 次无效尝试，已保留并补测 |
| [启动](trim.md) | 36 | 36 → 36 | 保留检查入口，固定回放中节省 110 字节，未证实能减少收尾重试 |

对每组按计划与构建独立核对。总计 279 对、558 项有效终态、559 次尝试。使用 `group/light-models` high 共 6,496 个请求、86,114,632 Token，包含无效项。全部响应为路由回显，具体后端、实付和估价均未知。各组是相邻阶段对照，题目和版本有重复，不合并计算总通过率。实施阶段与收尾阶段分开。业务通过、首次交付和首审通过的分母不可替换。未观察到真实用户纠偏。
