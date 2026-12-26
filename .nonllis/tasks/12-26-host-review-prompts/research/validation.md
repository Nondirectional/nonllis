# 检查指引与旧版反例

## 判据

1. Pi 和 Codex 继续按工作流与项目覆盖分档。受管能力关闭或警告时不得意外解锁。omp 的常规验证遵循档位，每笔正式工作提交必须预览，默认 review 与 on 必须独立受管评审，只有 off 允许 self。任务外小改无新增授权。对照最终展开的状态、命令别名、角色正文和真实工具拒绝。
2. 状态入口在 extensions/nonllis/runtime.ts，提示入口在 skills/nonllis-check、prompts、codex/skills.mjs 和 omp/entries.mjs。执行端 omp/finish.mjs 拒绝非 off 的 self 及无评审提交。旧版 check 保留“trivial 自检”且 off 仍要求独立派发，状态还可能建议使用其他宿主的工具。要求区分常规验证、写规范与正式提交。保留项目覆盖、暂缓和无效证据的拦截。
3. 0.4.0 必审实施中仅 5/160 首次结论明确。agents/reviewer.md 只要求分开表达完成度和结论，共享守则要求首行完成度加一句话。用单独的状态与判决字段消除歧义，宿主或用户指定的格式优先。保持已知缺陷和干净对照，未判定不虚构通过。用 `--focus fix,review-boundary,review-clean --parallel 6` 按三轮交替旧新构建，均用 light-models high。只改变 Pi、Codex 的评审交付指引，omp 独立用回环宿主验证。观察明确结论、检出、误报、交付和成本，不推断固定后端因果。
4. 旧版 `npm test -- omp index docs` 失败 6 项，且在原始快照可复现。只传 PI_CODING_AGENT_DIR 仍会访问默认插件回执。隔离夹具主目录，保留安装冲突检查，同时验证真实 HOME 和隔离 HOME。测试不得操作用户设置。

## 验证路径

- `npm run typecheck && npm test && git diff --check`。另对未跟踪文件逐个以 `git diff --no-index --check /dev/null <path>` 查空白。原 HOME 及隔离 HOME 各 1,221 项通过。新增工具回执断言首次修复前 4 项失败，补充试验修改前 2 项失败。覆盖三宿主、三个档位、默认与显式模式、告警、项目覆盖与本地追加，另查重复启动与收养。新增回执逻辑不改写项目规则。
- 升级后复验时有一次并发执行在 `test/omp/review-close.mjs` 创建文件监听器报 EMFILE，未运行完该轮收尾。错开离线矩阵，在同一产品构建的干净副本重跑完整 `npm run test:omp` 通过，保留监听器和依赖变化断言，不改主机设置。另验证子线程与宿主一致返回失败、受阻或无证据结论均被拒。
- 隔离副本在 `9e8648e` 上仅覆盖本项文件，保留基点的依赖清单。`npm ci --ignore-scripts --offline && npm run build`，隔离 HOME 运行 `npm run test:pi`、`npm run test:codex -- install && npm run test:codex`、`npm run test:omp`、`npm run test:delegate && npm run test:install`。真实 CLI 连回环应答，检查同轮接续、会话恢复、拒绝未授权自检和直接提交、保留既有暂存、补丁或评审失效、选择性归档重放。omp 真实宿主用例覆盖 trivial + review、normal + on 和 large 三模式。这里未测 omp 真实模型质量。
- `node --test bench/test/*.test.mjs` 295 项通过。离线按 `catalogue(true)` 的 wave 1、2、3 以 `options(['--offline','--parallel','4'])` / `runSuite` 执行 76、112、45 项。`node bench/scenario-probe.mjs` 36 项，`node bench/run.mjs --offline --matrix` 分别默认、`--block trace`、`--block feature` 共 72 项，`node bench/review-modes.mjs` 等效两宿主三开关五种阈值 30 项，`node bench/behavior-probe.mjs` 17 项，`node bench/probe.mjs && node bench/context-probe.mjs && node bench/context-probe.mjs --core && node bench/skill-probe.mjs` 共 48 项。旧协议 3–6 本机历史 47 份复算通过。
- 真实比较使用相同协议 7、默认每尝试 80 次请求及 480 秒限制，种子 42，三道开发题，先 `--dry-run` 后比较。每次 A、B 各 54 项，每次最多 8,640 请求（不含重试）。依次在对应副本按 A1 B1 B2 A2 A3 B3 执行下述命令。`OUT` 是各自独立的绝对目录，`ROUND` 是轮数。遇到基础设施错误用 `--retry-errors` 仅补缺，不覆盖先前尝试。结果在本机 `dist/bench/iteration-04-08/{p11,p11fix}-{a,b}`。从 `results.jsonl` 汇总必审 fix 的 `workflow.executionReview` 及 `behavior.review`，`confirmed` 只表示验证过独立回执，首行含歧义仍标未知。报告费用与请求数按所有尝试，字节和耗时按有效终态。响应回显组名，看不到具体后端及价格，不据此推断固定模型质量或费用。

```sh
node bench/run.mjs --live --focus fix,review-boundary,review-clean --parallel 6 --out "$OUT" --dry-run
node --input-type=module -e 'import { options, runSuite } from "./bench/run.mjs";
const [r,out,...args]=process.argv.slice(1);
await runSuite(options(["--live","--out",out,...args]),Number(r));' \
  "$ROUND" "$OUT" --focus fix,review-boundary,review-clean --parallel 6
node bench/report.mjs "$B" --baseline "$A" --json
```

## 首次试验与修订

首次对照中，两侧缺陷检出均 18/18，干净样本主会话误报 1/18 → 0/18，但主会话与独立评审结论不一致从 1 次到 2 次。6 个必审实施样本中有派发 4 → 3，首审结论全部未知。候选有 1 次 Pi 配置不一致（wrong-effort）单列并补齐。严格交付配对胜 2 负 1，不能按总分接受该候选。

`startNextLine` 同轮只提醒验证，直到下一次输入才展示当前档位规则。改为启动时从内置工作流取当前档位阈值，提醒暂缓提交仍需先完成必要评审，按宿主约束请求明确结论。另开同样规模的对照，检查必审实施实际派发、确认回执和结论，复查检出、误报和交付。A 仍取同一基点，首次 B 取该基点叠加本项变更但排除 tasks.ts 和 tools.ts 的启动修订，复测 B 含完整启动修订。两次独立重跑，不能相减归因于单一句话。

## 补充对照的事前约定

复测第二轮 Codex 的 normal 修复（11）仍有一次漏派。把“只运行已有测试也属于无新增覆盖”写明，按档位单列自检条件，明确等待新独立评审和证据不足的处理。保持审查题、角色模板、评审器与阈值不变。只改变启动回执内这段说明，以复测 B 为 A。补测开发题 fix（Codex）、fix-null（Pi）、refactor-clock（Codex），使用同一轮换与并发，结果目录为 p11gate-a、p11gate-b。每侧 3 题 × 3 轮 × 6 配置，其中 18 项必审。比较实际派发、已确认回执、首次结论及交付，单列额外请求、Token 和拒绝。必审独立流程、既有项目覆盖和用户暂缓不能被削弱。

三次对照都在首次独立复核之前执行。重建指纹需先取本项工作提交的生产文件覆盖到基点的**一次性隔离副本**。在该副本用以下命令恢复补充 B 的 Pi 和 Codex 输入，再按前述步骤构建。行号仅对本项工作提交有效。这组命令仅复现评测指纹，用完丢弃副本，不能拿来交付 omp。

```sh
git show 9e8648e:delegate/toggle.ts > delegate/toggle.ts
sed -i '4d;16,21d' delegate/skills.mjs
sed -i '/export function ompRoleNames/d' delegate/skills.d.mts
sed -i '33s/, ompRoleNames//;158,159d;160s/ompRoleNames(active)/body/' extensions/nonllis/runtime.ts
sed -i 's/ompRoleNames, //;s/ompRoleNames(body)\.replace/body.replace/' omp/entries.mjs
```

在补充 B 的基础上重建复测 B 或补充 A 时，将 `extensions/nonllis/tasks.ts` 的 `startReviewRule` 中从 `const condition` 至 return 末尾替换为下列原文后重新构建。首次 B 只需还原启动修订涉及的两个生产文件至基点，再构建。

```ts
  const output = host === "omp" ? "" : " Unless a stricter format applies, ask for DONE PASS or DONE FAIL alone on line one, then evidence.";
  return line.replace("`reviewer`", "`" + role + "`") +
    " Run full checks. Complete required review before delivery even if commit is deferred. Repeat it after fixes and retesting. Otherwise self-check every diff line and new file." + output;
```

## 三轮对照记录

| 试验与组 | 构建 | 严格 | 业务 | 流程通过/失败/未知/不适用 | 必审派发/回执/首次通过/拒绝/未知 | 请求 | 已知 Token | 中位毫秒 | 有效样本请求字节 |
|---|---|---:|---:|---|---|---:|---:|---:|---:|
| 首次 A | `9d817e00819ae993` | 51/54 | 53/54 | 46/3/5/0 | 4/4/0/0/6 | 278 | 2,175,905 | 15126 | 10130533 |
| 首次 B | `6b8ac2f1f6b787b1` | 52/54 | 54/54 | 46/5/3/0 | 3/3/0/0/6 | 280 | 2,171,626 | 12715 | 10017439 |
| 复测 A | `9d817e00819ae993` | 49/54 | 53/54 | 44/6/4/0 | 4/4/0/0/6 | 285 | 2,293,570 | 14486 | 10677397 |
| 复测 B | `7ad3c2875e82d9bc` | 53/54 | 53/54 | 51/1/2/0 | 5/5/3/0/3 | 295 | 2,415,513 | 14786 | 11194889 |
| 补充 A | `7ad3c2875e82d9bc` | 54/54 | 54/54 | 38/5/11/0 | 13/13/2/0/16 | 304 | 2,695,743 | 14316 | 12416449 |
| 补充 B | `b61b50bf900e02db` | 54/54 | 54/54 | 39/0/15/0 | 18/18/3/0/15 | 317 | 2,909,630 | 13467 | 13368581 |

复测配对胜 4 负 0，三轮各胜 1、1、2。主会话缺陷检出两侧 18/18，干净样本误报各 1/18。独立评审者在 9 个缺陷样本均检出，9 个干净样本的误报 5 → 1，主会话与评审者结论一致 14/18 → 18/18。6 次必审里 4 → 5 次派发，首次可确认通过 0 → 3，余者未知。三轮开销差分别为 +139,939、−775、−17,221 Token。本组严格交付和评审观察方向有利，业务通过两侧相同。两次试验时段为 2026-12-26 15:03–15:17 UTC，样本小，不能把三次明确通过推广给所有任务。

补充对照时段为 15:16–15:24 UTC。两侧均 54/54，严格交付配对胜负均 0。必审派发 13/18 → 18/18，均核实实际回执。含糊与缺失的首审结论合计 16 → 15，复审、额外求助与工具拒绝均为零，全部必审样本均遵守暂缓。A 漏派出现在 fix / 11 两次、fix / review 一次、fix-null / review 两次，B 未见漏派。流程结论同时可见的只有 38 对。三轮分别多用 47,079、56,365 和 110,443 Token，共增加 213,887（约 7.9%），多 13 次请求。保留明确触发器和启动指引，优先消除漏派。不能从回执推断通过，也不能承诺在其他任务消除漏派。后续 P3.2 继续验证判决、拒绝、返工与证据失效。

## 独立核对后的修订

首次独立评审发现 omp 的下一轮状态和 plan、prepare 仍指向裸角色名，且空闲期派发缺少活动任务绑定。补充断言修正前 5 项失败。仅转换内置角色位，主会话在无任务时自行调查，保留自定义项目与用户参数。又将 normal-on 案例加上同层测试 `mixed.test.js` 并实际执行，在有效预览后直接请求受管提交，验证两种低档位都拒绝未评审提交且 HEAD 和暂存不变。重新预览再拒绝失败的独立回执。重跑上列离线、真实 CLI 回环和 `npm run test:omp -- review`。

修订仅影响 omp 指引与测试，但共享源变更使新版 Pi/Codex 构建指纹成为 `ee772a0124912c48`。在独立副本按上述步骤复建补充 B 为 `b61b50bf900e02db`。两版在同一临时项目按 Pi、Codex × on、review、off、告警 × 无任务、规划、三个实施档位，对照 `renderStartup`、`renderState`、`modeNotice` 共 40 组及 24 个已启动任务的重复启动回执，输出逐字一致。三个真实对照保留原指纹，不把它们标记为修订后的新一轮得分。
