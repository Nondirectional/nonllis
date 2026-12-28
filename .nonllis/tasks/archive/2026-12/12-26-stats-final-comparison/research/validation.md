# 统计与全量复测

## 冻结前验证

基点 1a5a462。候选只覆盖 README.md、cli/args.ts、cli/main.mjs、cli/stats.mjs、bench/report-metrics.mjs、bench/report-usage.mjs、test/unit/cli-stats.test.mjs，在本地克隆保留仓库原锁文件。0.4.0 取 9dd87b17f9020034a653b406d6fe3b937434093c，只覆盖候选的 bench 目录。两边执行 `npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build`。0.4.0 tgz 的 SHA-256 与 P0.8 一致，均为 48224ac00f36836d052ca5e091b75db851c2be7ddfd95c1183c83bb1a376a2a6。

- 保留各宿主、计费和判题行为。抽取 report-usage，避开 CLI 对保留题与隐藏断言的依赖。P3.2 的 p32-final-qwen-b 在提取前后经 `node bench/report.mjs <目录> --json` 重建，逐字相同。0.4.0 组合构建指纹从 8bdf2c60ecef54f6 变为 b56610107b014dea，原因是评测目录的报告代码也参与构建指纹。协议和评分器不变。
- 首审修复首回执后续谈影响首审分母和漏列旧 Decisions 首项复核标注。第二轮修复每成功用量错误纳入基础设施开销、超时和诊断互相矛盾。用相同输入先确认首审和费用反例失败。第一卷 53 条有 8 个旧版独立复核标注，不能证明首次通过。
- 在 dist/bench/iteration-04-08 下的协议 7 真实明细与本次基线首批共 63 份上，将 `node dist/cli.mjs stats --run <目录> --json` 的 total 与 `node bench/report.mjs <目录> --json` 的 current 核对。有效数、严格和业务交付数、首次必审四分类、全部已知和缺失用量、有效终态每成功消耗一致。保留不同请求路由和未完成样本，不混合计算收益。

第三轮产品复审通过后补兼容短提交号和大写提交号。旧实现未识别六位短号与大写完整号，修复后新增测试通过，63 份明细复核仍一致。候选 `npm run build && npm run typecheck && npm test` 7,241 项通过，`node --test bench/test/*.test.mjs` 299 项、`npm run test:install`、`git diff --check` 和 `node bench/run.mjs --offline --matrix` 24 项全部通过。

## 全量对照与恢复

冻结的 0.4.0 和候选使用相同的 bench 目录。候选检出以 1a5a46251b28ccba718c20184ed2c841846c86f3 为 HEAD，覆盖上文七文件，保留版本号 0.7.0。最终本地版本变更和安装验收独立处理。Node v24.24.0、Pi 1.9.0、codex-cli 0.180.0。构建指纹分别为 b56610107b014dea 与 ebcfc58bd199c0df。两份预览除 revision 和 buildHash 逐项相同，两份 manifest 的 jobs 完全相同。

以下为复现命令。在本任务提交已合入的仓库执行，A、B 是全新的临时克隆，OUT 为新的绝对目录。真实运行会发出模型请求。只复算已有结果时跳过整个构建和真实执行段。

```sh
set -e
work=$(git log -1 --format=%H --grep='^Task: 12-26-stats-final-comparison$')
tmp=$(mktemp -d)
A="$tmp/base"
B="$tmp/candidate"
OUT="$tmp/results"
mkdir "$OUT"
git clone -q --local --no-hardlinks . "$A"
git clone -q --local --no-hardlinks . "$B"
git -C "$A" checkout -q --detach 9dd87b17f9020034a653b406d6fe3b937434093c
git -C "$B" checkout -q --detach 1a5a46251b28ccba718c20184ed2c841846c86f3
git archive "$work" bench | tar xf - -C "$A"
git archive "$work" bench cli README.md test/unit/cli-stats.test.mjs | tar xf - -C "$B"
export BENCH_ENDPOINT=http://127.0.0.1:3425
for side in base candidate; do
  (cd "$tmp/$side"
   npm ci --offline --ignore-scripts --no-audit --no-fund
   npm run build
   node bench/run.mjs --live --full --parallel 8 --dry-run > "$OUT/$side-preview.json")
done
```

每侧首批 16 项，后续每批最多 40 项，依次交换先后。以下函数每次在对应检出按原命令核对预览，保留故障原尝试并补基础设施缺口。首批基线尚无历史时未加 retry。每侧为 93,200 次请求上限，另加基础设施重试。每批核对新增数、唯一终态、模型、构建和各用量缺失数。确认同命令最终新增 0 项并保持明细摘要不变。专项复测改用 `--focus feature-codec` 替换 `--full`，不传批量选项，输出另用 recheck-base 和 recheck-candidate。

```sh
run_batch() (
  cd "$tmp/$1"
  node bench/run.mjs --live --full --parallel 8 --dry-run | cmp "$OUT/$1-preview.json" -
  node bench/run.mjs --live --full --parallel 8 --batch "$2" --retry-errors --out "$OUT/$1"
  node bench/report.mjs "$OUT/$1" --json > "$OUT/$1-check.json"
)
run_batch base 16
run_batch candidate 16
# 之后按剩余作业运行 run_batch candidate 40 和 run_batch base 40，下一批调换顺序。
```

### 本机离线复算

从该版本仓库根执行。保留 `dist/bench/iteration-04-08/p52-qwen` 下的清单、明细、预览与报告。JSON 和 Markdown 输出源自同一报告器。审计脚本校验两份清单的身份、完整性、逐条作业和 CLI 分母，打印原始结果摘要以供下表比对。使用其他代码版本时，须保持原评分器和报告器兼容。

```sh
set -e
OUT=dist/bench/iteration-04-08/p52-qwen
task=.nonllis/tasks/12-26-stats-final-comparison
test -d "$task" || task=.nonllis/tasks/archive/2026-12/12-26-stats-final-comparison
node bench/report.mjs "$OUT/candidate" --baseline "$OUT/base" --json | cmp "$OUT/comparison.json" -
node bench/report.mjs "$OUT/candidate" --baseline "$OUT/base" | cmp "$OUT/comparison.md" -
node "$task/research/audit.mjs"
node bench/report.mjs "$OUT/recheck-candidate" --baseline "$OUT/recheck-base" --json | cmp "$OUT/recheck.json" -
node "$task/research/audit.mjs" --recheck
```

| 运行 | results.jsonl SHA-256 |
|---|---|
| base | b353cc1db095f3c5419e042862d4f68f8a24760a4719e7a07b407bf6f6d89142 |
| candidate | b8c7574e22e0515a3c1d14a3472ebe280e388b12439f10021be1d26d85308720 |
| recheck-base | e3efdee352f4cb2e87825992c2841c63d8b65ec9c95fc18a4ef5b613efabe97f |
| recheck-candidate | 5f7ca1cf194624131c215696052e9b2b60758b3c483c85bf9b2939979160e1a0 |

[全量对照](comparison.md)给出分母、时段和限制。离线复算不重新调用模型，无法还原脱敏前的回答或重新判读未识别的首审结论。
