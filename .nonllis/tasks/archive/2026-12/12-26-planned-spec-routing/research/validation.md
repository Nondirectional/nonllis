# 首次改动前路由验证

## 比较约定

基点为 V0.5 归档 `32f2556`，干净依赖下构建 `5e9c38faa1645056`。变更前 `npm test -- spec-routing runtime context` 共 139 项通过。在隔离临时仓库分别对照空 diff、未跟踪、已跟踪和分支提交，按预先设定的精确文件、目录和 glob 规则检查命中集合、遗漏、错误命中和去重。真实宿主接收首轮计划提示及启动回执的回环证据单列。禁止在用户项目中生成测试数据。

- 不可退化项包括无计划旧项目、空结果、切换任务、同名成员、线隔离、工作树检出归属、关闭状态和只读查询的文件及 Git 边界。计划含新文件、非 ASCII 文件名及非法输入。不得探测计划路径本身，规范不能越过项目目录、链接及其他客户线。
- 仅观察能直接断言的路径、到达时机、提示字节、规则和调用。基线协议没有要求填写这个可选区段，不能用其模型得分替代命中验证。此项不额外发起付费模型请求，后续 P2.2 和全量复测核实请求及交付影响。

## 对照结果

使用同一隔离 Pi 会话 ID、相同临时路径长度和相同 Git 结构。目标为 `src/新 文件.ts`，正例分别是精确路径、`src` 和 `src/**/*.ts`，负例为 `src2`、`src/*/*.ts`。候选干净构建 `92d9ba874f03f80a`。下表字节仅计 `nonllis context pi` 返回的各段。

| 阶段 | 预期 | 原命中 | 新命中 | 原字节 | 新字节 |
|---|---:|---:|---:|---:|---:|
| 无计划，无差异 | 0 | 0 | 0 | 2898 | 2898 |
| 只有计划，工作区干净 | 3 | 0 | 3 | 2898 | 3048 |
| 新文件尚未跟踪 | 3 | 2 | 3 | 2963 | 3039 |
| 新文件已暂存 | 3 | 2 | 3 | 2963 | 3039 |
| 新文件已提交到任务分支 | 3 | 0 | 3 | 2898 | 3039 |
| 分支提交仍在，移除计划 | 3 | 0 | 3 | 2898 | 2987 |

同一文件五个阶段合计 15 个正例观察，原来漏 11 次，现为 0 次。两个负例在六个阶段均未命中。新文件创建前增加 150 字节，包括规范路径与命中类别。未建计划且没有命中时字节相同。该样本有意检查非 ASCII 路径，不能代表全项目总体召回率。输出字节不能直接换算 Token、缓存或金额。

原有 Git 文本格式会转义中文，并且无法可靠辨别文件名内的箭头。改用 `-z` 的原始文件名。复现时两个路径用例和三端空差异用例全部先失败。第二轮反例还发现，共享规则 `**/*.md` 会展示另一条线的元数据路径，而 Git 查询中更新 PRD 后仍使用旧计划。现先过滤线目录并在 Git 返回后读取计划，两个反例均通过。

## 复验方式

分别在 `32f2556` 和本任务工作提交的独立检出内执行 `npm ci --offline --ignore-scripts --no-audit --no-fund && npm run build`。下列命令从本项工作提交执行，`OLD_ROOT` 指基点检出，工作区均为临时克隆，宿主校验用隔离用户目录。

```sh
probe=.nonllis/tasks/12-26-planned-spec-routing/research/probe.mjs
node "$probe" "$OLD_ROOT" old
node "$probe" .
node dist/nonllis/dist/cli.mjs spec match codex --path extensions/nonllis/runtime.ts --path cli/inspect.mjs
python3 .nonllis/tasks/archive/2026-12/12-26-local-release-050/research/verify.py 0.5.0
(
  set -e
  export HOME="$(mktemp -d)"
  export CODEX_HOME="$HOME/.codex"
  mkdir -p "$CODEX_HOME"
  npm run typecheck
  npm test
  node --test bench/test/*.test.mjs
  npm run test:pi
  npm run test:codex -- install
  npm run test:codex
  npm run test:install
  npm run test:delegate
  npm run test:omp
  git diff --check
)
```

## 兼容性补充检查

Node 24.24.0 执行 `node .nonllis/tasks/12-26-planned-spec-routing/research/compat.mjs "$OLD_ROOT"`。把 19 份项目规范和 15 份合成规则应用于 196 个路径，共 6,664 组规范与路径组合。既有路由集合相同，且 `planned`、`changed`、`both` 的解释都能逐条还原成原有的匹配。此项未覆盖刻意修正的目录尾斜杠语义，也未穷举任意 glob。多仓成员与客户线边界另由真实 Git 测试覆盖。

## 宿主和评测回归

工作区 `9f81f83caf7d508a` 保留原有本地清单差异，前述测量和包识别取隔离构建。两处均通过构建、类型检查、1,433 项单测、`git diff --check`。工作区的评测器测试 295 项通过。独立包白名单 128 项，CLI 及 MCP 握手、三端离线安装和规范查询通过。Node 22.23.2 的 `cli-args cli-context cli-package codex-mcp` 子集 253 项通过。

Pi 与 Codex 在无目标文件时已能匹配，检查了本轮 start 工具结果和后续状态，Codex 另核对压缩后的快照。omp 检查启动结果和树切换后的命中。这些都用真实宿主及本地回环，在临时项目进行。与正常项目规则、审批、独立评审及跨宿主接续回归一并通过。

评测器继续用原 `bench/`。先构建仓库，按下列入口复查，完整性按各轮适用组核对。旧协议报告依赖原有本地明细。

```sh
node --input-type=module <<'JS'
import {catalogue} from './bench/cases.mjs';
import {options,runSuite} from './bench/run.mjs';
for (const wave of [1, 2, 3]) {
  const blocks = catalogue(true).filter(c => c.wave === wave).map(c => [c.host, c.mode, c.id]);
  await runSuite({...options(['--offline','--parallel','2']), blocks});
}
JS
node bench/run.mjs --offline --matrix --parallel 3
node bench/run.mjs --offline --matrix --block trace --parallel 3
node bench/run.mjs --offline --matrix --block feature --parallel 3
node bench/review-modes.mjs
node bench/scenario-probe.mjs
node bench/behavior-probe.mjs
node bench/probe.mjs
node bench/context-probe.mjs
node bench/context-probe.mjs --core
node bench/skill-probe.mjs
```

三批 76、112、45 共 233 个适用组合通过。额外矩阵 72 组、模拟评审 30 组、行为 17 组、场景 36 组、常规和技能探针 48 组均按预期通过，含必须拒绝的负例。`report(rows)` 对本机协议 3 至 6 的历史同协议结果分别成功生成 10、6、8、23 份报告。模拟记录不计真实模型成绩或 Token。

## 首次独立评审后的反例与修订

独立评审指出四个边界。先在修复前的候选 `d0d1c09b99df7d0c` 上执行以下七例，全部复现。改动后全部通过，确认之前漏读和跨仓误读会被测试捕获。

```sh
npm test -- test/unit/cli-context.test.mjs test/unit/delegate-context.test.ts \
  -t '嵌套项目|只是外仓|根目录成员|主检出和客户线共用|采集途中会话'
npm test -- spec-routing runtime context index worktree-poly
```

- 嵌套项目、普通成员目录曾从上级仓采集路径。现在同一次 `rev-parse` 核对 Git 顶层和候选分支，不符时保留计划并跳过改动，CLI 显示采集不完整。继续限制为每个根最多三次路由查询。只读 CLI 在查询索引前也检查顶层，忽略继承的其他检出和索引位置。
- 根成员 `path: "."` 只采一次，计划和改动合并为 `both`。重复的成员前缀不参与归属推断。
- `lines.dir` 与主检出共用 `lines` 或指向 `.`。合法的逻辑成员命中，另一条线的物理检出前缀被拒绝。只按配置判别，不对计划中的文件做探测。
- 平铺任务在采集中改选其他客户线或清除选线，须从宿主原视图重读。状态段返回告警且不包含旧规范。CLI 另用两个同样的时序用例检查拒绝返回过时结果。

修复该批问题后第二条命令共 204 项通过，含只读环境隔离、同前缀分支、同名标签和远端基线。无锁预览不会冻结外部 Git 工作区。结果只能描述采集时可见的改动，不能用作审批或替代提交前的重新校验。

在等长路径的干净基点和候选分别运行上述 `probe.mjs`、两次 `context-probe.mjs`、`skill-probe.mjs`，逐行比较 48 条 JSON。42 条度量相同。Pi、Codex 各有三条增量，`check` 读取结果与 `before-dev` 各多 272 字节，`brainstorm` 多 133 字节，与增加的入口说明相符。没有计划路径时普通输入未观察到额外请求字节，工具读取这些入口仍要付出成本。这里比较的是回环请求的长度和结构字段，不比较语义质量，也没有真实缓存、Token 或金额数据。

## 第二次独立评审后的反例与修订

补齐了规范路由的其他调用方。`6aed4a5f80706882` 下第一条命令复现八个行为差异，已登记工作树的正例以及另外三条匹配到的旧用例通过。修复后的两条命令均通过，第二条计 233 项。

```sh
npm test -- session-line cli-context delegate-context \
  -t '平铺任务启动检查|两个不同成员有相同逻辑|未登记的相邻|启动摘要.*切换|根成员按线异地|所在 worktree 的 PRD'
npm test -- spec-routing runtime context index worktree-poly session-line
```

- 外部目录和指向它的符号链接都不是已登记的工作树。开启 Workflow 的实际共享渲染函数和附加信息入口也要限制可读取的检出。用真实 Git 登记的相邻路径、长路径分别验证正常命中和摘要预算。跨检出身份核对独立于每代码根的改动采集。
- 启动时的分支查询或 Pi 最后一段启动摘要渲染也可能遇到选线变化。已成功的启动不回滚，回执明确警告重新确认。最终渲染不返回旧的代码路径和规范，重取后按新选线或未选线结果展示。
- 两仓共用同一逻辑路径时无法归属，拒绝返回匹配，含 `.` 和普通重复前缀。单一根成员在其他检出时，同时采集纪律根，仅将其 `.nonllis` 改动计入纪律文件，业务文件使用实际成员检出。测试中主检出有同名文件改动，不能把计划误判成 `both`。

## 第三次独立评审后的反例与修订

`c8c8f9a07f771a96` 上先用实际 Git 与三端的提示构造函数检查三个缺口。初版八个组合用例有七个失败，Pi 最终态正例已通过。增加了职责边界的检查，另发现单字母成员和 `.` 在前缀按长度排序时并列，导致成员内路径漏报。第九个用例先失败，现全部通过。

```sh
npm test -- cli-context -t '线容器和成员都在根|组合消息的两个阶段|工作流开启也不能把未登记|根成员作为最后的兜底'
npm test -- delegate-context
```

1. 主成员、客户线容器和线成员都指向 `.` 时，`src/x.ts` 与 `new.ts` 是合法逻辑路径，`yt/src/x.ts` 可能是其他检出。按已配置容器枚举带 Git 标记的线及当前选择，不从待匹配的路径推导磁盘访问。没有选择也没有标记的普通目录不被推断为线。根成员的优先级始终最低。
2. 开启工作流也需先核对多仓任务树的登记和分支，单凭 `.git` 存在会把复用旧地址的独立仓当作任务树。启动回执、附加信息、启动摘要、状态渲染均覆盖。原先两条模拟 `.git` 的成功样例改用真实临时工作树，区分检查 Git 归属和读取变更。合法登记仍命中，缺失或不属于本项目的检出不给出代码根和计划推荐。
3. 三端共用 `renderSnapshot`。分段检查无法防止在读取另一段期间切线。Pi、Codex 常规和压缩、omp 的最终内容都必须撤回旧线信息，包含路径和分支。此类竞态用受控 Git 回调触发，在组合后的消息断言。回环宿主负责覆盖正常构建、打包和调用路径。

## 第四次独立评审后的反例与修订

版本 `476493950867bb07` 只实现了逻辑路径去重和组合消息的复核。隔离复验中，两种重复映射与 Codex 的 startup、resume、fork 撤销任务均未被拦下。compact 的原有拦截仍有效。另构造 Git 查询期间修改规范的用例，修订前程序读取了旧规范，未能给出匹配。加入修复后第一条命令 7 项通过，第二条 206 项通过。

```sh
npm test -- cli-context -t 'Git 返回时使用最新规范|两个逻辑成员间|单独启动或恢复中撤销'
npm test -- delegate-context session-line cli-context codex-hooks index worktree-poly
```

- 选线后的实际成员检出必须唯一，线成员标识也不能重复。重复路径按规范化结果判断，禁止重复查询后将本次改动算成多个成员的依据。
- 只有启动摘要时同样需要比较任务指针和实际绑定。恢复过程中若原平铺任务消失，线名仍可能相同。此时旧分支、任务树、规范都须撤回。工作区切换告警不能挤掉宿主的调度限制。
- 查询 Git 前核对目录，采集后再次核对布局。读取当下的 PRD 和规范以作匹配，布局变化时不发布旧归属。此机制不能代替对用户工作区的并发控制。

## 第五次独立评审后的反例与修订

在 `0e5d2a762aac7098` 的代码中，任务树在 Git 采集期间从 `work` 切到 `other`，计划中的新增文件被标成 `both`。移除工作树后在原址创建独立仓也能返回不属于任务的文件。初版八个用例全都复现。改动后，CLI、附加信息、启动、状态和三宿主共享组合快照均在本轮撤回旧结果。补测了没有记录分支名的旧任务和普通文件变更。随后又发现两个阶段之间换分支能留下旧的启动摘要，此项单独先失败，修复后 11 项通过，相关七组测试计 231 项通过。

```sh
npm test -- cli-context -t '任务树采集期间|CLI 采集期间任务树|旧任务树未记录分支|两个阶段间任务树'
npm test -- delegate-context session-line cli-context codex-hooks index worktree-poly spec-routing
```

跨检出采集使用 `inspectionGuard`，以登记的路径、分支和 Git 标记文件身份为依据。组合渲染将启动摘要的复核延后至状态构造完毕。稳定的检出仍能在采集中识别普通新文件。再次核对登记需要额外的只读 Git 调用，普通单仓当前检出不付这项开销。此处保护观察到的任务归属变化，不能提供文件系统事务、检测所有瞬时切换或担保结果返回之后的状态。

## 第六次独立评审后的反例与修订

之前核对了跨检出和多仓任务树的登记。由关联工作树本身发起查询时，任务目录和会话目录相同，单仓又没有多仓的 `worktree_path`，于是跳过了分支复核。先在隔离副本 `5126a5fb6226d9e5` 复现 CLI、启动、组合、附加信息和状态五条路径，再扩展到普通单仓、多仓主成员和客户线成员。八个例子在修订前全部失败，修订后通过。第二条命令覆盖 281 项。

```sh
npm test -- cli-context -t '单仓关联检出从本目录采集|普通检出也不能在'
npm test -- delegate-context session-line cli-context codex-hooks index worktree-poly spec-routing workspace
```

- 关联检出即使等于当前会话检出，也由主检出核验任务的登记。多仓任务树继续核实配置、工作树与分支。另以两个实际登记的任务树成员检验 Pi、Codex、omp 的接续启动和组合快照，同名新文件仍各自命中。
- 对绑定的检出补充 `.git`、`HEAD` 文件身份比较。关联检出使用它自己的 Git 管理目录，普通主检出无需增加子进程。只在同一次查询内比较，未把文件元数据持久化。它用于识别可观察到的切换，不限制用户在两轮间正常换分支。已知限制包括不冻结 Git 或文件系统，不保证识别查询期间的一切并发写入。

## 第七次独立评审后的反例与修订

先前的 `start` 校验始于启动操作结束后。`98ec56773f3ae9a8` 在查询分支与写入指针之间换分支，会把旧分支名和新检出的规范拼在一起。下列测试覆盖普通与关联检出、跨检出发现和接续、多仓主成员与客户线成员、写入后的两种情况。九例在修复前失败八例，跨检出任务写入后撤回原回执的用例原本即可通过。修复后九项均通过，第二条命令共 490 项通过。

```sh
npm test -- cli-context -t '首次启动或接续时切换分支'
npm test -- tasks worktree delegate-context session-line cli-context codex-hooks index spec-routing workspace tools
```

现在在定位任务前记录会话检出，跨检出另核对目标工作树登记、分支和身份。首次开始或接续若在真正写入前发现检出已切换，停止且不写任务或会话指针。已经写完才发现变化时保留成功事实，只返回重新核对提示。工具复用启动时记录的检出，覆盖返回回执之前的额外查询。不改变稳定检出的正常启动、活动任务的幂等重入或无 Git 项目的降级行为。

## 第八次独立评审后的反例与修订

`8ff3c98283268282` 只观察了任务所在检出和常驻成员。任务树成员在接续时切分支、删除，常驻检出不变，仍可能写指针。另一类缺口是两棵已登记工作树都有同名任务，启动按 Git 枚举顺序选第一棵，规范按会话选第二棵，显式升档还会写错副本。隔离复验八例失败七例，采集中正常增加文件的正例原本就通过。

```sh
npm test -- cli-context -t '复核实际任务树成员|关联检出有同名任务|保护新的任务记录|另一副本上升档'
npm test -- tasks worktree delegate-context session-line cli-context codex-hooks index spec-routing workspace tools
```

- `taskTreeRepos` 下沉到工作区模块。启动、回执和派发共用同一份成员解析规则，保留原导出。即使旧任务未记录分支，也要观察任务树的实际检出。
- 关联检出之间优先用已绑定目录定位任务，存在多个无法区分的候选时不写入。若当前目录与指针检出各有一份同名任务，拒绝操作和推荐。消除歧义后可继续。写入后改选另一个同名任务，不能拼接两个检出的回执。
- 写入前再次核对指针、任务记录、PRD 和有效成员，成功后再按启动时的目标目录、任务内容和检出核验。五项补测中曾漏掉 PRD 被换为同内容链接的情况。现在使用与只读查询相同的路径核验和普通文件读取。再补主检出、关联检出两种同名升档，均先失败。最终第一条命令 15 项、第二条 505 项通过。

## 第九次独立评审后的反例与修订

在 `b65184e1c75c935a` 上，Git 枚举超时、失败或不能核实关联检出的身份时，空列表被误当成没有冲突，本会话能给当前目录的同名副本升档。反向发现任务时，主检出曾跳过分支比较，已有指针还可能走提前返回的路径，让主检出的任务写入关联检出的分支。新增十六项中十三项先失败，另三项为正常合流、稳定发现、已持有指针时切换的对照。

```sh
npm test -- cli-context -t '检出登记或同名副本|关联目录发起主检出|另一副本上升档'
npm test -- tasks worktree delegate-context session-line cli-context codex-hooks index spec-routing workspace tools
```

- 两个方向共用登记检查。旧指针指向不同检出时，须确认该检出属于项目，且任务目录确实已不存在。悬空链接不能当作不存在。读取身份时核对分支切换，继续跟踪同名副本直至返回。核实登记前不按指针路径采集 Git 身份。
- 跨检出启动从目标检出查询分支，要求与发现时的登记相符。稳定的分离头记录 `HEAD`，接续时保留原任务，指针记录目标分支。非 Git 项目的本地启动仍允许分支缺失。
- 又补两项时序用例。等待目标分支时当前目录新增副本，既有保护生效。核验原检出身份后、收到查询结果前换分支的反例先失败。修复后第一条命令合计 20 项，第二条合计 523 项通过。完整回归数量更新在上文。

## 第十次独立评审后的反例与修订

`1556c8126fe8e068` 在标签与分支同名时，用缩写分支名比较登记记录会误判检出切换。隔离 Git 同时建立 `main` 分支和标签，`git rev-parse --abbrev-ref HEAD` 返回 `heads/main`，`git rev-parse --symbolic-full-name HEAD` 返回 `refs/heads/main`。直接删掉 `heads/` 也会损坏合法分支名。

```sh
npm test -- cli-context -t '检出登记或同名副本|关联目录发起主检出|另一副本上升档'
npm test -- tasks worktree delegate-context session-line cli-context codex-hooks index spec-routing workspace tools codex-handoff git
```

改用完整引用，分支只去掉 `refs/heads/`，分离头保留 `HEAD`。新增的同名标签首次启动与收养、分支本名含 `heads/`、本名含前缀且又有同名标签四例均先失败，修复后第一条 24 项通过。切换分支仍拒绝写入。六项既有断言暴露了仍模拟缩写的 Git 夹具。改用完整引用并保持原有结果断言，第二条 558 项通过。另在候选副本从旧明细运行 `12-26-bench-product-baseline/research/audit.mjs` 并核对 `--live --full --parallel 8 --dry-run`，除构建指纹与源码版本外预览相同。
