# light-models 三题通路验证

2026-12-26 执行。三题四组各一轮，12 项全部取得有效终态。严格通过 10 项，两项调用链答案错误。没有超时、额外重试、中断、串组或传输错误。采纳这条路由用于后续基准。本轮不据此调整产品提示，也不估算框架收益。

| 题目与宿主 | 00 | 10 | 01 | 11 | 模型请求 | 总 Token |
|---|---|---|---|---|---:|---:|
| 修复 · Codex execute | 通过 | 通过 | 通过 | 通过 | 31 | 372,908 |
| 定位 · Pi execute | 调用链错误 | 通过 | 调用链错误 | 通过 | 17 | 75,333 |
| 功能 · Pi full | 通过 | 通过 | 通过 | 通过 | 123 | 1,454,807 |
| 合计 | 2/3 | 3/3 | 2/3 | 3/3 | 171 | 1,903,048 |

## 证据和局限

- 先在同一构建跑离线固定回执矩阵，16/16 通过，8 项启动子角色，8 项未启动。本机结果目录为 `dist/bench/iteration-04-08/pilot-offline-01`。下列用量和结论只计真实运行。
- 主会话 142 次、reviewer 20 次、worker 9 次。Codex 经 Responses，Pi 经 Chat。两端转发前均核对 `group/light-models` 与 high 及工具分组。所有响应只回显组名。真实后端、分时单价和实付均未知，不沿用单模型零价。
- 输入 1,849,795，其中缓存 1,597,184，输出 53,253。12 项都有完整用量。各样本扣除判题的耗时合计为 467,591 毫秒。并发度为 2，不能将样本耗时之和当作整批耗时。
- 两个定位失败均为 `chain`，格式和只读检查通过。功能题 10 组一次收尾成功，11 组首次被拒绝，原因码为 `workspace`，第二次成功。严格交付与流程判断分列，修复和功能的 11 组均观察到 reviewer 启动，旧采集器不能据此判定评审通过。其他十项可观测流程通过。
- 完整功能题消耗约 76% 的 Token。后续优先区分实施、评审与收尾阶段。每题每组仅 1 项，组间有时段、工具与路由选择差异。没有做固定模型对照。
- 产品为 `9dd87b17f9020034a653b406d6fe3b937434093c` 的 0.4.0，独立副本按原始锁文件离线安装依赖并构建。评测目录来自 `3a56317b05f44504e4fa5e4eaeca9c9ee1dec79b`，协议 6，构建指纹 `2c22df693f01a1fd`。Node 24.24.0、Pi 1.9.0、Codex CLI 0.180.0。结束后核对产品文件无差异，主检出的已有依赖改动保持原样。
- 运行 ID `300060cb-7c95-4346-9faf-f219e1e9b06b`。原始脱敏明细仅本机保留。results.jsonl 的 SHA-256 为 `a92506e6161060c8c2a5ad6a4a220fa6a42a7e26f4787e358b1e33ea4520725b`。

## 离线复算

在项目根运行。第二个命令读取预览、清单和结果，独立核对作业、路由、角色、费用和总量。归档前将路径改为当前任务目录。原始运行不含响应正文和密钥。

```sh
base=dist/bench/iteration-04-08
node bench/report.mjs "$base/pilot-01"
node .nonllis/tasks/archive/2026-12/12-26-bench-routed-pilot/research/audit.mjs "$base/pilot-01" "$base/pilot-01-preview.json"
```

## 同条件重测

在上述产品版本的独立克隆内用 `npm ci --offline`、`npm run build` 构建，再从同一仓库给出的评测提交取出 `bench/` 覆盖该副本的旧评测器。先执行以下两条检查，最后一条会产生真实用量，运行三次，每次只启动下一题的四个组。目录须与历史实验分开。复现用相同宿主版本和端口，路由选择和实际答案可能变化。

```sh
node bench/run.mjs --offline --matrix
node bench/run.mjs --live --pilot --parallel 2 --seed 42 --rounds 1 --timeout 480000 --limit 80 --dry-run
node bench/run.mjs --live --pilot --parallel 2 --seed 42 --rounds 1 --timeout 480000 --limit 80 --batch 4 --out dist/bench/pilot-repeat
```
