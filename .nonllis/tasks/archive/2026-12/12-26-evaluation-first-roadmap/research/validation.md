# 如何复查综合验收

2026-12-28，Linux x64，Node 24.24.0、npm 11.21.3、Pi 1.9.0、Codex CLI 0.180.0、omp 19.8.15。父任务只增加验收材料。所有命令从仓库根开始，使用 Bash 和 Python 3。除最后一节外，均无需真实模型请求。

## 归档和评测

使用包含 0.4.0 至 0.8.0 历史的完整仓库。第一条 Python 检查无需本机评测目录。后续命令需要本地保留的 dist、依赖与构建。若刚检出，请先在干净克隆构建，使用原有明细目录。不要对新运行沿用旧摘要。

```bash
set -e
src=$PWD
archive=.nonllis/tasks/archive/2026-12
task=.nonllis/tasks/12-26-evaluation-first-roadmap
test -d "$task" || task="$archive/12-26-evaluation-first-roadmap"
python3 "$task/research/verify.py"
for v in 0.5.0 0.6.0 0.7.0 0.8.0; do
  (cd "dist/releases/$v" && sha256sum -c SHA256SUMS)
done
runs="$src/dist/bench/iteration-04-08"
old=$(mktemp -d)
git archive 7dae705ef70958fa77847b62904fa9533674c009 bench | tar xf - -C "$old"
ln -s "$src/node_modules" "$old/node_modules"
(cd "$old"
 node "$src/$archive/12-26-bench-product-baseline/research/audit.mjs" "$runs/baseline-040"
 node bench/report.mjs "$runs/baseline-040" | cmp "$runs/baseline-040-report.md" -)
audit="$archive/12-26-stats-final-comparison/research/audit.mjs"
node "$audit"
node "$audit" --recheck
node "$task/research/usage.mjs"
node bench/report.mjs "$runs/roadmap-quick/v8" --baseline "$runs/roadmap-quick/v7" | cmp "$runs/roadmap-quick/comparison.md" -
```

- [verify.py](verify.py) 以 0.8.0 收尾提交为上界，核对序号、parent、完成状态、PRD、日志、索引、工作归属、提交顺序与收尾路径。日志中有通过的测试与具名独立评审记录。只能核对留存证据，无法重放原评审人的会话。17 份旧 PRD 仍有未勾选项，按各项验收记录和日志复核，未修改历史。
- [runs.tsv](runs.tsv) 固定本机本轮目录树中每份真实清单、明细的 SHA-256。目录相对 dist/bench/iteration-04-08。排除离线试跑。中断快照仅用来比对重复记录，后续正式明细含中断计量。保存的是脱敏统计，无法复原回答正文。不包含全局其他项目、开发会话或此次原生评审的用量。
- [usage.mjs](usage.mjs) 用 runId 与 attemptId 去重，重复内容须一致。按请求路由调用同一计量器，跨协议只加总已知用量，不比较分数。另算当轮全部六组共同适用的业务子集与每成功用时，核对快速对照的两个版本、清单和重建报告。P0.8 用冻结的 P0.7 评测器复算，P5.2 的完整复查见[操作记录](../../12-26-stats-final-comparison/research/validation.md)。

## 产品回归

在 ba2ae67 的干净独立克隆执行下面的命令，保留原锁文件。宿主用回环响应。Codex 在临时目录提示无法创建 PATH 别名，命令执行正常。

```bash
(
  set -e
  cache=$(npm config get cache)
  temp=$(mktemp -d)
  export HOME="$temp/home" CODEX_HOME="$temp/home/.codex"
  export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share" XDG_CACHE_HOME="$HOME/.cache"
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  unset PI_CODING_AGENT_DIR OMP_PROFILE PI_PROFILE PI_CONFIG_DIR NONLLIS_LINE CODEX_THREAD_ID
  mkdir -p "$CODEX_HOME"
  npm ci --cache "$cache" --offline --ignore-scripts --no-audit --no-fund
  npm run build
  npm run typecheck
  npm test
  node --test bench/test/*.test.mjs
  node bench/run.mjs --offline --matrix
  npm run test:install
  npm run test:pi
  npm run test:codex -- install
  npm run test:codex
  npm run test:delegate
  npm run test:omp
  git diff --check
)
```

以上全部通过。7,241 项全量测试与单跑的 299 项评测器测试有重叠，不相加。离线矩阵 24 项，Pi 自检 359 项，三宿主的安装、模式切换、回执和跨宿主接续按各自能力验证。0.4 至 0.7 分别升级至 0.8 的验证复用[发行验收](../../12-26-local-release-080/research/validation.md)，本次重验四版八份压缩包的留档摘要。未测 Node 20 及非 Linux 平台。

## 相邻版本快速对照的重建

以下发出真实请求。只在本机 Magpie 提供指定 Qwen 路由时执行。每侧 30 项，上限 2,400 请求。使用新目录，先核对两个产品归档和预览。旧版仅叠加新版评测目录，差异仅涉及报告与计量提取。两边构建的 npm 包分别与各自正式留档逐字一致。

```bash
set -e
src=$PWD
tmp=$(mktemp -d)
out="$tmp/results"
mkdir "$out"
export BENCH_ENDPOINT=http://127.0.0.1:3425
for n in 7 8; do
  target="$tmp/v$n"
  git clone -q --local --no-hardlinks . "$target"
  work=$(git log -1 --format=%H --grep="^Task: 12-26-local-release-0${n}0$")
  git -C "$target" checkout -q --detach "$work"
  git archive 9c03a41fffd9b58ee198d4d16a4201d568a6da00 bench | tar xf - -C "$target"
  (cd "$target"
   npm ci --offline --ignore-scripts --no-audit --no-fund
   npm run build
   cmp "dist/nonllis-0.$n.0.tgz" "$src/dist/releases/0.$n.0/nonllis-0.$n.0.tgz"
   node bench/run.mjs --live --quick --parallel 8 --dry-run > "$out/v$n-preview.json")
done
diff <(tail -n +4 "$out/v7-preview.json") <(tail -n +4 "$out/v8-preview.json")
for v in v7 v8 v8 v7; do
  (cd "$tmp/$v"
   node bench/run.mjs --live --quick --parallel 8 --dry-run | cmp "$out/$v-preview.json" -
   node bench/run.mjs --live --quick --parallel 8 --batch 15 --out "$out/$v"
   node bench/report.mjs "$out/$v" --json > "$out/$v.json")
done
node bench/report.mjs "$out/v8" --baseline "$out/v7" --json > "$out/comparison.json"
node bench/report.mjs "$out/v8" --baseline "$out/v7" > "$out/comparison.md"
```
