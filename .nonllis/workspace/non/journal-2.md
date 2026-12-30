# Journal - non (Part 2)

> Continuation from `journal-1.md` (archived at ~2000 lines)
> Started: 2026-12-26

---



## Session 54: 发布 nonllis 0.4.0 到 npm
<!-- nonllis:session 54 -->

- **Date**: 2026-12-26 · **Task**: 12-26-npm-release-040 · **Branch**: `main`
- 摘要　已将含 omp 原生插件的 nonllis@0.4.0 发布到公共 npm 并核实 latest、下载包完整性、空缓存安装和 omp 诊断。
- 提交　`9da693329b1b39a98e08aa6bcb45584d92bd4196` chore(release): 发布 nonllis 0.4.0
- 验证　npm ci、npm run typecheck、npm run build、git diff --check 通过，npm test 64 文件 1061 项通过，node --test bench/test/*.test.mjs 126 项通过
- 验证　npm run test:install、npm run test:pi、npm run test:codex -- install、npm run test:codex、npm run test:delegate、npm run test:omp 均通过
- 验证　从公共 0.3.0 升级候选 CLI 并首次安装 omp 通过，node test/omp/release.mjs upgrade 以 43bcf10 旧包验证 review 与 off 的迁移及回退通过
- 验证　npm publish --dry-run 通过，清单 126 项含 omp 26 项，空缓存离线安装、CLI、Codex、MCP 初始化及 omp 版本验证通过
- 验证　npm publish 成功，npm view nonllis dist-tags 确认 latest 为 0.4.0，标准下载地址 SHA-512 和 cmp 比对通过。空缓存 npm install -g nonllis@latest 后 nonllis --version 为 0.4.0，临时 profile 实测 nonllis install omp 和 nonllis doctor omp 通过，默认 review
- 复核　independent review (Codex acp_reviewer /root/release040_review): 独立只读评审通过。核对六份文件的精确补丁、原有差异保留、安装升级说明、三宿主验证、白名单与候选包摘要。工作提交树与评审树 730b17d4ac40548afcc204326528ef6162938c2d 一致。
- 记录　已核对 npm 身份和读写权限，经用户浏览器验证后仅发布一次。注册表接受后短暂返回 404，等待标签生效与缓存过期后通过标准地址复验成功。
- 记录　dist.integrity 为 sha512-pkyiIZfDQlIu14cCK5jvRcob3zuWk5NLu7cq1vLfAs+KksDmcyK9rcTgUBt/J6gQDdT/+T9b0A1nqEnLDjbBEQ==
- 记录　dispatch: worker=0 reviewer=1（约 30 秒）。无评审修复项。保留两份包文件原有改动及 .openidea/，未推送、创建 Git 标签或升级本机集成。


## Session 55: P0.1 统一使用 light-models 并预览评测清单
<!-- nonllis:session 55 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-model-preview · **Branch**: `main`
- 摘要　P0.1 将真实主子请求统一到 group/light-models 和 high，增加无推理清单预览、响应标识及协议 6 报告。
- 提交　`9ea09754bc27f894b23a0081f13d8cb7311314d9` feat(bench): 统一轻量路由并提供无推理清单预览
- 验证　npm run build 与 npm run typecheck 通过
- 验证　npm test（隔离 HOME、CODEX_HOME）1071/1071 通过，node --test bench/test/*.test.mjs 138/138 通过
- 验证　node bench/run.mjs --live --pilot --dry-run 预览 12 次、最多 960 个请求，无推理或写入，检查通过
- 验证　node bench/run.mjs --offline --matrix 16/16，node bench/review-modes.mjs 30/30，context-probe 与 skill-probe 20、9 项通过
- 验证　24 份协议 3–5 历史报告复算及 git diff --check 通过
- 复核　independent review (acp_reviewer /root/review_p01_spec): 独立复审核对主子请求、预览、协议兼容、隐私与费用未知及规范，全部通过。
- 记录　dispatch: worker=0 reviewer=7，按 review 模式执行，实施至验收约 22 分钟。
- 记录　多轮反例补齐原生档位、辅助工具、子角色及命名空间隔离。复验后两次独立评审通过。
- 记录　原始版本中已有 omp profile 干扰，改用隔离 HOME 验证，未改动用户安装。
- 待办　P0.2 增强批次、成本与中断恢复。真实推理留到 P0.3。


## Session 56: P0.2 分批执行、用量核对与中断续跑
<!-- nonllis:session 56 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-batch-budget · **Branch**: `main`
- 摘要　P0.2 支持分批、并发单写与断点续跑，按尝试记录已知消耗、估算和缺项。
- 提交　`3a56317b05f44504e4fa5e4eaeca9c9ee1dec79b` feat(bench): 支持分批并发、崩溃恢复和部分用量对账
- 验证　npm run typecheck、隔离 HOME 和 CODEX_HOME 的 npm test 1098/1098 通过
- 验证　node --test bench/test/*.test.mjs 162/162 通过，24 份协议 3–5 报告复算通过
- 验证　node bench/run.mjs --offline --matrix 16/16 通过。--parallel 4 分批新增 3、13、0 项，52 个请求和 1300 个模拟 Token 对账通过
- 验证　SIGKILL 实际四并发恢复、同目录拒绝双写和 --limit 1 限额断言通过，git diff --check 通过
- 复核　independent review (acp_reviewer /root/review_p02_final): 独立复审核对清单与恢复、计量、断流、错误重试、规范和兼容报告，验收通过。
- 记录　dispatch: worker=0 reviewer=8，按 review 模式执行，实施至验收约 24 分钟。
- 记录　重现重复抢写及串入外来断点，加入目录锁和待写终态。多轮复验补齐分包、总量、畸形事件和旧记录反例。
- 记录　没有可靠序号时依照达顺序取最终有效累计值，不能区分迟到的旧包与合法更正。
- 待办　P0.3 按计划跑三题真实网关试验。


## Session 57: P0.3 验证 Magpie 路由和三题试跑
<!-- nonllis:session 57 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-routed-pilot · **Branch**: `main`
- 摘要　P0.3 完成隔离的真实三题试跑，12 次完成，严格通过 10 项，定位调用链错误 2 项。
- 提交　`b568b373cb6d52f23ac7d22e7634414905def83a` docs(bench): 保存 light-models 三题实测结论与离线复算方法
- 验证　node bench/run.mjs --offline --matrix 16/16 通过
- 验证　node bench/run.mjs --live --pilot --parallel 2 分三批完成 12 项，预览与清单、171 次请求和 1903048 Token 对账通过
- 验证　node bench/report.mjs 和 research/audit.mjs 复算、13 个负例检查通过
- 验证　npm run typecheck、隔离 HOME 的 npm test 1098/1098、node --test bench/test/*.test.mjs 162/162 与 git diff --check 通过
- 复核　independent review (acp_reviewer /root/review_p03_2): 独立复审核对报告、预览和脱敏明细一致，结论与复算验收通过。
- 记录　dispatch: worker=0 reviewer=2，实施及验收约 9 分钟。
- 记录　全部响应回显组名，后端和实付未知。本轮不推断优化收益。
- 待办　P0.4 验证行为事件与评审回执。


## Session 58: P0.4 验证行为事件、首次交付与评审结论
<!-- nonllis:session 58 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-behavior-evidence · **Branch**: `main`
- 摘要　P0.4 在评测中记录首次交付、暂缓、独立评审和复验。按明确证据统计，不可观测的结论单列。
- 提交　`438001c5877c248f4abd5e368ac1721d6581a545` feat(bench): 分离首次交付、评审回执与修复后复验的行为证据
- 验证　npm run typecheck、隔离 HOME 的 npm test 1120/1120 和 git diff --check 通过
- 验证　node --test bench/test/*.test.mjs 182/182 通过，旧超时和追加指令反例修补后通过
- 验证　node bench/run.mjs --offline --matrix --parallel 3 16/16、review-modes.mjs 两宿主 30/30 及上下文和技能探针通过
- 验证　node bench/behavior-probe.mjs 13/13 通过，协议 3–6 明细离线重建通过
- 复核　independent review (acp_reviewer /root/review_p04_spec): 独立复审核对阶段、回执、失效与重放、四态分母和规范，验收通过。
- 记录　dispatch: worker=0 reviewer=7，实施至验收约 26 分钟。
- 记录　补实宿主模拟上游和中断反例。明确首行无法验证评审内容真实性，业务快照无法发现中途改动又还原。
- 待办　P0.5 新增 Core 和 review 配置，补冲突角色回执验证。


## Session 59: P0.5 增加 Core 和 review 并支持六种对照
<!-- nonllis:session 59 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-six-configs · **Branch**: `main`
- 摘要　P0.5 用协议 7 隔离六种配置并核实实际工具、指令、角色和同轮配对。历史四组保持独立。
- 提交　`1d9ade22954f47aa1831e41781ada26e4483f10e` feat(bench): 增加只读 Core 与独立评审的六组对照和配对检查
- 验证　npm run typecheck、隔离 HOME 的 npm test 1132/1132、git diff --check 通过
- 验证　node --test bench/test/*.test.mjs 199/199 通过，三题离线矩阵 72/72 通过
- 验证　node bench/behavior-probe.mjs 17 项、review-modes.mjs 全 30 项及首请求、上下文、技能探针通过
- 验证　协议 3–6 的 47 份历史报告离线复算通过
- 复核　independent review (acp_reviewer /root/review_p05_spec): 独立复审核对六组身份、主子隔离、派发时机与回执、配对、测试及规范，验收通过。
- 记录　dispatch: worker=0 reviewer=6，实施、修复及复验约 29 分钟。
- 记录　修复旧快照、通知边界、混合请求、扁平工具名和子会话隔离。Pi 会拦截普通派发，Codex 原生可启动，两端均记违规。
- 待办　P0.6 按三批验证 43 题。P0.7 补跨协议基线单列与重复终态的逐条显示。


## Session 60: P0.6 完成八类 43 道评测题及外部判题
<!-- nonllis:session 60 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-scenario-library · **Branch**: `main`
- 摘要　P0.6 实现八类 43 道题、适用组与抽样预设，外部核实业务判据、工具回执、交付、只读和恢复边界。
- 提交　`250b69134d18b39139c448af5a89f67aae209a80` feat(bench): 覆盖八类 43 题并独立核对交付和过程证据
- 验证　npm run typecheck、隔离 HOME npm test 1180 项、git diff --check 通过
- 验证　node --test bench/test/*.test.mjs 269 项、node bench/scenario-probe.mjs 36 项通过
- 验证　三批离线 233 项和原三题两端两模式 72 项、review-modes 30 项、behavior-probe 17 项、各类探针 48 项、历史报告 47 份通过
- 验证　research/audit.mjs 核对 28 次真实开发题试跑及六份预览通过，正式 43 题 1165 次评测仅预览通过
- 复核　independent review (acp_reviewer /root/review_p06_final): 独立复审确认三批验收、保留题隔离、时序与只读边界、复验和规范通过，历史格式表在 P0.7 修订。
- 记录　dispatch: worker=0 reviewer=10，三批题库、复验与多轮修复合计约 63 分钟。
- 记录　保持严格、业务和流程事实独立，先接续后实施按快照取证，恢复仅准指定分支变化。修复程序化入口、引用、权限、提交和并发边界。
- 记录　试跑由 group/light-models 完成，阶段指纹不同，费用未知。冻结基线前不做收益判断。
- 待办　P0.7 按分层和完整区组生成报告，修订原三题与新增结构题格式表、跨协议旧值和重复终态的显示。


## Session 61: P0.7 提供分层统计、交付质量与配对差异报告
<!-- nonllis:session 61 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-paired-report · **Branch**: `main`
- 摘要　P0.7 提供协议 7 Markdown 与 JSON 分层报告，核实清单与缺口、配对、评审与计量，旧协议保留原值。
- 提交　`7dae705ef70958fa77847b62904fa9533674c009` feat(bench): 按真实终态分层统计并复核同轮配对、计量和评审分母
- 验证　npm run typecheck、隔离 HOME npm test 1205 项、git diff --check 通过
- 验证　node --test bench/test/*.test.mjs 295 项通过，含全量双版模拟、费用和中断恢复
- 验证　全题库离线 233 项、原矩阵 72 项、行为探针 17 项、场景 36 项、review-modes 30 项与其他探针 48 项通过
- 验证　research/audit.mjs 复算 28 个开发终态与原 12 个试跑通过，协议 3–6 的 47 份与协议 7 的 143 份历史记录复算通过
- 复核　independent review (acp_reviewer /root/review_p07_spec): 独立复审确认分层、缺口、计量与业务分母、评审证据、恢复及同轮配对的代码、报告、规范和测试验收通过。
- 记录　dispatch: worker=0 reviewer=7，报告实现、反例、复验和多次独立复审合计约 35 分钟。
- 记录　严格与业务交付以有效终态为分母，行为和格式只计有证据的适用项。失败与超时计入每成功消耗，价格和用量不全不能做差。
- 记录　修复空清单、缺组、重复、旧基线、缺缓存拆分、回执矛盾与缺失等问题。固定 1165 对样例和恢复仅模拟，不作产品收益结论。
- 待办　P0.8 用隔离的 0.4.0 和同一评测器按清单执行真实全量。


## Session 62: P0.8 建立 0.4.0 全题库真实评测基线
<!-- nonllis:session 62 -->

- **Date**: 2026-12-26 · **Task**: 12-26-bench-product-baseline · **Branch**: `main`
- 摘要　P0.8 完成 0.4.0 全量基线。严格 1099/1165、业务 1112/1165、流程 987 次通过，24 次失败、154 次未知。
- 提交　`76d39d703153d83c74257e6f283fbb44c88b0c75` docs(bench): 固定 0.4.0 全题库路由基线并提供逐项复算
- 验证　npm run typecheck、隔离 HOME npm test 1205 项、git diff --check 含新文件补检通过
- 验证　node --test bench/test/*.test.mjs 295 项、报告专项 32 项及协议 3–7 历史复算通过
- 验证　隔离构建复现预览、30 批真实评测、1165 个唯一终态和 215 个完整区组复算通过
- 验证　audit.mjs 逆序复算、重建、反例、续跑新增零项及用量核对通过
- 复核　independent review (acp_reviewer /root/review_p08_2): 独立复审核对全部 7 个文件、完整范围的空白检查、清单指纹、真实运行、26 行分层和 8 组配对及成本，验收通过。
- 记录　dispatch: worker=0 reviewer=2，评测与复算约 89 分钟，评审约 3 分钟。首次指出未跟踪文件末尾空行，已修正并复验全部新增文件。
- 记录　主子统一 light-models high。三次配置不符单列并补齐。总计 9688 请求、89899151 Token，后端及实付未知。
- 记录　保留题只看汇总。160 个必审实施样本中仅 5 个首审结论明确，恢复类含保留题后通过 50/65。
- 待办　P1.1 统一宿主指引和评审交付，保持独立评审与自检边界。


## Session 63: P1.1 统一三宿主的检查与收尾指引
<!-- nonllis:session 63 -->

- **Date**: 2026-12-26 · **Task**: 12-26-host-review-prompts · **Branch**: `main`
- 摘要　P1.1 对齐 Pi、Codex、omp 的评审和正式提交指引，内置启动回执直达当前档位。补充真实对照必审回执从 13/18 到 18/18，明确通过 3/18。
- 提交　`2aecdb21bb78fb6a22211ecb75271991401a8819` fix(workflow): 对齐三宿主的启动评审提示与 omp 正式提交门禁
- 验证　npm run typecheck、常规及隔离 npm test 各 1221、git diff --check 和未跟踪补查通过
- 验证　node --test bench/test/*.test.mjs 295 项、离线 233、矩阵 72、模式 30、行为 17、场景 36、探针 48、历史复算通过
- 验证　隔离 npm run build、test:pi、test:codex、test:omp、test:delegate 与 test:install 通过
- 验证　三组各 54 对 light-models high 实测及指纹复建、40 组状态和 24 份重复启动回执对照核验通过
- 复核　independent review (acp_reviewer /root/review_p11_3): 独立复审检查实际文件、角色名、同轮与跨轮指引、低档位未评审提交拒绝、项目覆盖、回环及真实对照，验收通过。
- 记录　dispatch: worker=0 reviewer=3，独立评审约 6 分钟。首次指出 omp 裸角色和未命中常规阈值的拒绝测试缺口，修正后复验两次通过。
- 记录　补充试验 54/54 对交付一致，必审派发齐全但只有 3 个明确判决，增加 213887 Token 及 13 个请求。价格与后端未知。
- 记录　omp 使用回环 CLI，隔离插件回执并错开监听器并发。
- 待办　P1.2 集中共享规则、来源预览与兼容验证。P3.2 继续验证评审结论和证据时效。


## Session 64: P1.2 统一共享提示规则并预览最终指引
<!-- nonllis:session 64 -->

- **Date**: 2026-12-27 · **Task**: 12-26-prompt-sources-preview · **Branch**: `main`
- 摘要　P1.2 统一三宿主内置工作流、档位与兼容章节解析。新增 nonllis context 只读指引预览，核验会话、任务和检出，明确来源及字节数。
- 提交　`11e5aa9269ece5c2ad231d633199037c7798881e` feat(context): 共享三宿主指引并提供只读来源和内容预览
- 验证　npm run build、typecheck、npm test 1305、git diff --check 和新增空白复核通过
- 验证　node --test bench/test/*.test.mjs 295，离线题库 233、矩阵 72、模式 30、场景 36、行为 17、探针 48、旧协议 47 通过
- 验证　隔离 npm ci、build、test:pi、test:codex、test:omp、test:delegate、test:install 及 Node 22 补验 117 项通过
- 验证　60 组状态、36 组启动回执、36 组 omp 入口与基点逐字对照、定制客户线与真实 Hook 对照通过，规范后 126 项安装资源摘要未变
- 复核　independent review (acp_reviewer /root/review_p12_10): 独立复审通过，涵盖实际改动、三端输出、旧镜像、异常设置、链接、管道、分离索引、Git 查询边界与新增规范。
- 记录　dispatch: worker=0 reviewer=10。八轮发现反例后逐轮复现修复。第九轮通过，新增 inspection.md 和索引后重新验证并独立通过。
- 记录　CLI 拒绝不明归属，不借用共享镜像。真实 Pi 和 Codex 兼容有效无主镜像。特殊仓库脏文件统计可能不同，未覆盖真实大小写不敏感卷、Windows 管道、并发改换路径。
- 记录　未做模型效果推断，参考构建 ae90eea4c7bc14c2。
- 待办　P1.3 按七类任务进行单变量指引对照和三宿主验证。


## Session 65: P1.3 按任务类型验证和加载七类工作指引
<!-- nonllis:session 65 -->

- **Date**: 2026-12-27 · **Task**: 12-26-task-type-guidance · **Branch**: `main`
- 摘要　P1.3 三宿主按显式标记提供七类指引和 CLI 来源预览，修复告警引用误判并保留实测源码。

| Hash | Message |
|------|---------|
| `8a725ab97f89c9724889bff174e1503002125ac1` | fix(context): 根据工作流实际状态加载本轮指引并隔离项目告警示例 |
| `9af7fcecbfd98c108e17c8534fef8433670cb1e6` | feat(context): 按显式选择加载七类工作建议并记录配对试验 |

- 验证　npm run build、typecheck、npm test 1317、git diff --check 和 node --test bench/test/*.test.mjs 295 通过
- 验证　独立构建、两种分发包127件与 MCP、Node 22 CLI 129、隔离 test:pi/codex/omp/delegate/install 通过
- 验证　离线题库233、矩阵72、评审30、场景36、行为17、探针48、旧协议47、文字及告警正反例通过
- 验证　Magpie group/light-models high 首版432对及复测306对配对及用量复核通过，1477次尝试含异常1次，重建与 audit.mjs 复算通过
- 复核　independent review (acp_reviewer /root/review_p13_3): 独立复审通过，覆盖实测和修复两笔差异、三端显式选择、角色、状态、分发、告警正反例、复算及新增规范。
- 记录　dispatch: worker=0 reviewer=3。首轮独立通过，保留 9af7fce 为实测代码。修正非阻断告警误判后复审通过，补规范后再通过。
- 记录　首版目标组严格 200/216 到 197/216，未加建议的对照同期也少3次通过。七类仅按需。含复测总用量133064285 Token，12648个请求。网关回显，实付未知。
- 记录　真实仅 Pi/Codex，omp 回环。告警修复版与正常主请求捕获相同，未重跑全模型。
- 待办　V0.5 本地包，随后 P2.1 计划路径。P3.2 回归 featurev2 和 featurev3 的已归档但失败及缺少评审样本，核实未通过或过期证据必须拒绝。


## Session 66: V0.5 构建和验收 nonllis 0.5.0 本地发行包
<!-- nonllis:session 66 -->

- **Date**: 2026-12-27 · **Task**: 12-26-local-release-050 · **Branch**: `main`
- 摘要　0.5.0 本地发行包及双归档摘要留档，构建时从清单注入 MCP 版本并增加离线握手回归。
- 提交　`cc017924e952cf170016160151ad17b309b17d93` chore(release): 构建 0.5.0 本地包并核对真实 MCP 版本与跨版本升级
- 验证　工作区和隔离构建 npm run build、typecheck、npm test 1317 及 git diff --check、评测器 295 项通过
- 验证　Node 22 CLI、MCP 149 项与隔离 test:pi/codex 安装和回归/omp/delegate/install 通过
- 验证　0.4.0 升级保留项目和三端非默认设置、升级后缓存直接握手、两包各127件及摘要核对通过
- 验证　清单版本仅改3行，提交文件与隔离发行检出逐字比对通过，原有差异保留
- 复核　independent review (acp_reviewer /root/review_v05_2): 独立复审通过，覆盖发行物、真实握手、升级记录、非默认偏好及版本同步。
- 记录　dispatch: worker=0 reviewer=2。补强三端非默认值断言后复验复审。现有插件与分发规范已涵盖，无新约束。
- 记录　留档 dist/releases/0.5.0/，tgz 的 SHA-256 为 6edb2cb059e9a019482274584b9527d3f5eac78d6902a108b3971ed9b456a28a。Linux 本地验收，无发布或实际用户配置改动。
- 待办　P2.1 首次修改前的规范推荐。


## Session 67: P2.1 首次修改前推荐相关规范及命中原因
<!-- nonllis:session 67 -->

- **Date**: 2026-12-27 · **Task**: 12-26-planned-spec-routing · **Branch**: `main`
- 摘要　P2.1 三宿主启动回执与状态按计划及 Git 改动推荐规范。新增只读 spec match，核验成员、会话及工作树归属。
- 提交　`7b4ced651ae5f7a6ac710b9406146e1c3f9039fb` feat(spec): 首次编辑前推荐计划路径命中的规范并核实跨检出归属
- 验证　npm run build、typecheck、两处 npm test 各 1433、git diff --check、评测器 295 项通过
- 验证　Node 22 CLI 与 MCP 253 项、隔离 test:pi/codex/omp/delegate/install、两包各128件通过
- 验证　非 ASCII 路径阶段正负例、6664 个兼容组合、任务重入与分支核验、补规范后重新构建和全量单测通过
- 验证　离线 233+72、评审 30、行为 17、场景 36、探针 48、旧协议 47 和全量基线预览可比性复核通过
- 复核　independent review (acp_reviewer /root/review_p21_12): 独立复审通过，覆盖计划和实际改动合并、跨线和多检出归属、三宿主回执与预览、只读查询、兼容性及新增规范。
- 记录　dispatch: worker=0 reviewer=12。按复现结果修订作用域、采集时序及跨检出写入保护。实现复审通过，补规范后最终独立复审通过。
- 记录　受控样例五阶段命中从 4/15 到 15/15，负例均未命中。真实模型效果未单独测量，无锁检查只识别可观察到的切换。
- 记录　隔离构建 92d9ba874f03f80a，原有本地依赖差异保留。48 项请求对照中 42 项相同，6 项为技能展开增量。
- 待办　P2.2 对照长会话请求，验证恢复和任务切换。


## Session 68: P2.2 按阶段缩减重复上下文并验证恢复
<!-- nonllis:session 68 -->

- **Date**: 2026-12-27 · **Task**: 12-26-focused-context · **Branch**: `main`
- 摘要　P2.2 内置工作流按实施档位筛选续行和切片要求，统一 Codex 评审角色。核对长会话、任务切换与真实用量。
- 提交　`71805e788c358ca25e21f6c0cfe59bf15ae23977` perf(context): 按档位保留实施说明并统一 Codex 评审角色
- 验证　npm run build、typecheck、工作区与隔离 npm test 各 1434 项、git diff --check、评测器 295 项通过
- 验证　Node 22 CLI 与 MCP 253 项、test:pi/codex/omp/delegate/install 和 128 件产物复核通过
- 验证　离线 233+72、评审 30、行为 17、场景 36、探针 48、旧协议 47、Pi 与 Codex 24 轮和接续控制回放通过
- 验证　light-models high 两版 90 对开发任务，协议 7、分组、有效覆盖、总用量、异常补测与六个损坏反例复算通过
- 复核　independent review (acp_reviewer /root/review_p22_2): 独立复审通过，覆盖档位筛选、项目覆盖、恢复与启动、宿主评审边界、研究脚本和规范。
- 记录　dispatch: worker=0 reviewer=2。首轮实现评审通过，按建议同步设计文档和项目规范后，最终独立复审通过。
- 记录　完整请求字节固定回放 Pi 少 0.23%，Codex 少 1.78%。真实严格 88→89/90，业务 90→90/90，流程失败 3→2，未知 9→11。
- 记录　含一次无效尝试，Token 11598292→11249967。后端和费用未知。保留 Core 元数据变化、先向未匹配目标启动、缺评审结论等记录。
- 待办　P3.1 按变更风险验证反例，纳入首次接续前核准任务的失败样本，P3.2 复核评审证据。


## Session 69: P3.1 实现前后按风险验证反例与回归
<!-- nonllis:session 69 -->

- **Date**: 2026-12-27 · **Task**: 12-26-risk-counterexamples · **Branch**: `main`
- 摘要　P3.1 按变更风险验证反例和正常样例。核准接续任务名与授权，补工作流关闭时的只读边界，撤去重复启动提醒。
- 提交　`2dc2e6af53130b345ba6e74e78261539dd0cf81e` feat(check): 按变更风险选择反例并核准接续目标和只读边界
- 验证　npm run build、npm run typecheck、干净候选和工作区 npm test 各 1442 项、git diff --check 通过
- 验证　Node 22 CLI 与 MCP 259 项、评测器 295 项、test:pi/codex/omp/delegate/install 与 128 件产物复核通过
- 验证　五组构建重建、历史分支反例与对照、离线 233+72、评审 30、行为 17、场景 36、探针 48 及旧协议 47 通过
- 验证　light-models high 四组 279 对，协议复核、分组、结果覆盖、路由、用量及异常补测核对通过
- 复核　independent review (acp_reviewer /root/review_p31_2): 独立复审通过，核对接续授权、四类反例和正常对照、角色与三端技能、只读边界、评测记录及三份项目规范。
- 记录　dispatch: worker=0 reviewer=2。首轮通过，补规范后重新构建、验证、独立复审通过。
- 记录　同名分支旧错四项复现，正常三项保留，修复版七项通过。接续目标子集严格交付 23→27/27，实施首次交付均 108/108，未证实减轻返工。
- 记录　四组 559 次尝试含 1 项无效，6496 个请求、86114632 Token，后端和费用未知。保留未知结论、流程违规和收尾重试。
- 待办　P3.2 检查评审结论矛盾的十个反例，复测 feature-codec、缺陷和干净评审场景。


## Session 70: P3.2 增强评审交接、证据绑定与复验
<!-- nonllis:session 70 -->

- **Date**: 2026-12-28 · **Task**: 12-26-review-evidence-refresh · **Branch**: `main`
- 摘要　P3.2 绑定评审候选、依赖和验证证据，补齐三宿主交接及恢复检查，并在本机 Qwen high 完成 90 对冻结候选实测。
- 提交　`01320fdaf8cf253e1a8bc42efd6150fd58b9c700` feat(review): 绑定评审候选与复验证据，核对收尾并隔离 Qwen 评测
- 验证　npm run typecheck 通过
- 验证　npm test 7200 项通过
- 验证　node --test bench/test/*.test.mjs 299 项通过
- 验证　npm run build 与三宿主回归通过
- 验证　Node 22 子集 259 项和跨版本恢复 83 项通过
- 验证　git diff --check 通过
- 验证　Qwen high 90 对清单和明细核对通过
- 复核　independent review (/root/p32_delivery_review): 独立总复审核对三宿主评审交接、候选与依赖变化、收尾恢复、模型隔离、规范和实测明细，交付通过。
- 记录　第 37、38 轮复核后修正中文复审状态、命令引用与零项分隔符，统一历史重建顺序。第 39 轮产品评审通过后冻结，补测和规范更新后另开总复审。
- 记录　90 对严格交付从 67 增至 71，业务通过从 77 降至 76，干净样本误报从 1 增至 2。共同收尾的 10 对首次成功从 1 增至 5，最终各 9。保留证据修复，不推断整体质量提升。
- 记录　评测仅使用本机 Qwen high，两侧各保留一次基础设施错误和一次超时。旧路由仅供离线报告。
- 待办　V0.6 在隔离检出构建和验收本地包。保留自由文本识别边界、首审结论缺失及流程反例供后续验收。


## Session 71: V0.6 构建和验收 nonllis 0.6.0 本地发行包
<!-- nonllis:session 71 -->

- **Date**: 2026-12-28 · **Task**: 12-26-local-release-060 · **Branch**: `main`
- 摘要　构建并验收 nonllis 0.6.0 本地包，验证三宿主版本、跨版本升级与旧任务接续。
- 提交　`bc0d1c9c26a8dba1a96e330b00acbb08b3c7e9fc` chore(release): 构建 0.6.0 本地包并验证三宿主升级与旧任务接续
- 验证　npm ci --offline 与 npm run build 两次隔离构建通过，npm 包逐字一致
- 验证　npm run typecheck、npm test 7201 项、git diff --check 通过
- 验证　node --test bench/test/*.test.mjs 299 项及 Node 22 CLI 与 MCP 子集 260 项通过
- 验证　npm run test:pi、test:codex -- install、test:codex、test:delegate、test:install、test:omp 通过
- 验证　verify.py 两归档各 128 件、MCP 握手、从 0.4.0 与 0.5.0 离线升级通过
- 验证　session-upgrade.py 三端旧会话与新窗口预览、sha256sum -c SHA256SUMS 通过
- 复核　independent review (acp_reviewer /root/review_v060): 独立评审通过，核对八个文件、构建与留档白名单、版本一致性、升级和三端回归证据及未暂存改动边界。
- 记录　dispatch: worker=0 reviewer=1（约 1 分钟）。沿用既有插件和分发规范，补安装示例回归。
- 记录　留档 dist/releases/0.6.0/，仅 Linux 本地回环验证。未发布、推送、变更用户安装或新增真实模型评测。
- 待办　P4.1 从项目入口和脚本生成可核对的知识草稿。


## Session 72: P4.1 从项目入口和脚本生成可核对的知识草稿
<!-- nonllis:session 72 -->

- **Date**: 2026-12-28 · **Task**: 12-26-project-knowledge-draft · **Branch**: `main`
- 摘要　提供 spec draft 的 Markdown 和 JSON 预览，按目录、说明和脚本列出可核对的项目知识。
- 提交　`ee712fe6b26e146b2f90c5b182089b3f0ff08dc0` feat(spec): 只读预览项目入口、验证命令和来源
- 验证　npm run build、npm run typecheck、npm test 7205 项、npm run test:install、git diff --check 通过
- 复核　independent review (acp_reviewer /root/review41_final): 独立复审确认只读预览、文件边界、多仓隔离、管道回归、规范与发行包验证通过。
- 记录　dispatch: worker=0 reviewer=2。首审后补只读规范，将管道回归改为限时子进程，复验复审通过。
- 记录　限定主检出、常见入口和 npm 脚本。仅 Linux 离线测试。
- 待办　P4.2 按路径回查历史任务与测试、诊断规范。


## Session 73: P4.2 按路径检索历史经验并诊断规范健康度
<!-- nonllis:session 73 -->

- **Date**: 2026-12-28 · **Task**: 12-26-spec-history-doctor · **Branch**: `main`
- 摘要　提供 spec doctor 规范诊断和同路径历史，回查归档、提交、日志及测试。
- 提交　`53fcbaf63c1a641a67f89286ef20dad7fd1ccace` feat(spec): 按路径核对规范、归档历史与回归测试
- 验证　npm run build、npm run typecheck、npm test 7217 项、git diff --check 通过
- 验证　Node 22 子集 313 项、npm run test:install、test:pi、test:codex -- install、test:codex、test:omp 通过
- 复核　independent review (acp_reviewer /root/review42_final): 独立复审核对三宿主只读查询、跨线同名、任务树、过期目标、旧指针、BOM 及规范，全部通过。
- 记录　dispatch: worker=0 reviewer=5。前三轮修复同名任务、异地根和部分成员目标判断，第四轮通过后补 BOM 和规范，复验复审通过。
- 记录　本仓 session-line.ts 找到五项历史，含 3836faa、Session 45 和同名回归测试。最近 128 笔无法覆盖所有历史，未评测模型效果。
- 待办　V0.7 隔离构建和验收 0.7.0 本地包。


## Session 74: V0.7 构建和验收 nonllis 0.7.0 本地发行包
<!-- nonllis:session 74 -->

- **Date**: 2026-12-28 · **Task**: 12-26-local-release-070 · **Branch**: `main`
- 摘要　本地构建并验收 nonllis 0.7.0，验证三宿主版本、三版升级和旧会话使用项目知识查询。
- 提交　`ea5a8008fe7d8e6347c945cc160ac7f3420249c7` chore(release): 构建 0.7.0 本地包并验证三宿主升级与旧任务接续
- 验证　两次独立 npm ci --offline、npm run build、verify.py 128 件清单、CLI 与 MCP 握手、sha256sum -c SHA256SUMS 通过
- 验证　npm run typecheck、npm test 7217 项、评测器 299 项、Node 22 子集 276 项、git diff --check 通过
- 验证　npm run test:install、test:pi、test:codex -- install、test:codex、test:delegate 和 test:omp 通过
- 验证　0.4.0、0.5.0、0.6.0 离线升级及 session-upgrade.py 三端预览通过
- 复核　independent review (acp_reviewer /root/review070): 独立评审核对七个文件、版本来源、归档内容、隔离升级和旧会话回归证据，全部通过。
- 记录　dispatch: worker=0 reviewer=1。沿用现有发行规范，保留两份清单的用户改动。
- 记录　留档 dist/releases/0.7.0/。仅 Linux 本地回环，未验证 Node 20、其他平台及真实模型。未发布、推送或修改用户安装。
- 待办　P5.1 提供只读规则解释、上下文与操作预检。


## Session 75: P5.1 提供只读规则解释、上下文与操作预检
<!-- nonllis:session 75 -->

- **Date**: 2026-12-28 · **Task**: 12-26-explain-context-check · **Branch**: `main`
- 摘要　增加 explain 和 check，解释正式任务评审要求、计划范围及收尾阻碍。
- 提交　`72d03405f09ba2c3a766458659dc8923b0c399f0` feat(cli): 解释正式任务评审要求并只读预检收尾条件
- 验证　隔离 npm run build、npm run typecheck、npm test 7231 项、npm run test:install、git diff --check 通过
- 验证　三宿主共享逻辑 npm run test:pi、test:codex -- install、test:codex、test:omp 通过
- 验证　本仓 Codex 会话对照和临时多仓回归通过
- 复核　independent review (acp_reviewer /root/review51final): 独立复审通过，三宿主只读绑定、评审与计划路径、关联检出、同名歧义、恢复和规范符合验收。
- 记录　dispatch: worker=0 reviewer=4。两轮修复缺失成员、未合流、omp 子目录及同名任务，复审后补规范，再验通过。
- 记录　已验证 Linux 本地回环。预检区分计划和实际补丁，用户批准、工作提交和评审结论仍须核实。
- 待办　P5.2 统计与全量 Qwen 对照。


## Session 76: P5.2 实现可追溯统计并全量复测最终版本
<!-- nonllis:session 76 -->

- **Date**: 2026-12-28 · **Task**: 12-26-stats-final-comparison · **Branch**: `main`
- 摘要　新增 stats，复算同一路由 0.4.0 与候选 1165 对和专项 18 对，保留交付及收尾风险。
- 提交　`95c74a79bbf85d0637058fd8a81611d8b1b81a9c` feat(cli): 汇总项目日志与评测明细并核对全量交付对照
- 验证　隔离 npm run build、npm run typecheck、npm test 7241 项、npm run test:install、git diff --check 通过
- 验证　node --test bench/test/*.test.mjs 299 项、node bench/run.mjs --offline --matrix 24 项通过
- 验证　node research/audit.mjs 全量及 --recheck 专项复算通过，63 份历史明细对账通过
- 复核　independent review (acp_reviewer /root/review52final): 独立终审通过，核实只读统计、分母、旧卷、规范、四份清单和明细、全量与专项配对及风险披露。
- 记录　dispatch: worker=0 reviewer=5，终审约 2 分钟，前四次未单独计时。修复首审和旧标注、重试成本、超时矛盾与短提交号，复验通过。
- 记录　Qwen 同请求路由，后端未知。严格 946→945，业务 1028→1002，流程已知 931→958/990。收尾一致性和评审派发风险仍在，仅供本地评估。
- 待办　V0.8 隔离构建和验收本地发行包。


## Session 77: V0.8 构建和验收 nonllis 0.8.0 本地发行包
<!-- nonllis:session 77 -->

- **Date**: 2026-12-28 · **Task**: 12-26-local-release-080 · **Branch**: `main`
- 摘要　构建验收 nonllis 0.8.0 本地评估包，验证三宿主版本与旧项目升级。
- 提交　`9c03a41fffd9b58ee198d4d16a4201d568a6da00` chore(release): 构建并验收 nonllis 0.8.0 本地评估包
- 验证　两份隔离 npm ci --offline 和 npm run build、verify.py 核对 CLI、MCP、插件版本及四版离线升级通过
- 验证　npm run typecheck、npm test 7241 项、node --test bench/test/*.test.mjs 299 项、Node 22 子集 300 项、git diff --cached --check 通过
- 验证　npm run test:install、test:pi、test:codex -- install、test:codex、test:delegate、test:omp、session-upgrade.py 通过
- 验证　sha256sum -c SHA256SUMS 及两组 audit.mjs 离线复算通过
- 复核　independent review (acp_reviewer /root/review080): 独立评审通过，核对七份暂存文件、版本来源、128 文件白名单、两份构建、留档摘要、旧项目兼容与三宿主回归。
- 记录　dispatch: worker=0 reviewer=1（约 1 分半）。原有清单改动保持未暂存。
- 记录　留档 dist/releases/0.8.0/。Linux x64 回环验证，未测 Node 20 和其他平台。业务交付与误报仍有风险，未发布、推送或更新用户安装。
- 待办　父任务另行汇总 P0–P5 全部验收结果，复核业务、评审和收尾风险。


## Session 78: nonllis 迭代路线图与综合验收（评测先行 P0–P5）
<!-- nonllis:session 78 -->

- **Date**: 2026-12-28 · **Task**: 12-26-evaluation-first-roadmap · **Branch**: `main`
- 摘要　完成 P0–P5 路线图综合验收，保留 0.8.0 本地评估包，未证实整体业务交付和人工投入改善。
- 提交　`5960385898a609c7d389b8b52f3c14116fe12f1c` docs(roadmap): 汇总 P0–P5 分阶段验收、版本对照与交付风险
- 验证　python3 research/verify.py 核对 23 子任务、24 工作提交、23 收尾和 Session 55–77 通过，任务名反例按预期拒绝
- 验证　node research/usage.mjs 及 P0.8、P5.2 audit.mjs 离线复算通过，摘要反例按预期拒绝，四版归档 sha256sum -c SHA256SUMS 通过
- 验证　0.7.0 与 0.8.0 隔离重建对档通过，node bench/report.mjs 同路由快速对照 30 对完整性与复算通过
- 验证　隔离 npm run build、npm run typecheck、npm test 7241 项、node --test bench/test/*.test.mjs 299 项、离线矩阵 24 项通过
- 验证　npm run test:install、test:pi、test:codex -- install、test:codex、test:delegate、test:omp、git diff --cached --check 通过
- 复核　independent review (acp_reviewer /root/review_roadmap): 综合验收独立终审通过，核对 23 项证据与交付决定、三宿主验证、原始基线、三组配对、去重计量和风险披露。
- 记录　dispatch: worker=0 reviewer=1（约 2 分钟）。保留 17 份早期未勾选的 PRD，按归档、测试、日志和独立评审核实。
- 记录　Qwen 同路由全量业务交付 1028→1002/1165，流程已知 931→958/990，误报 2→7/60。相邻版本 30 对业务 29→27。后端及真实人工纠偏不可核实。
- 记录　69 次运行核对 71118 请求，去除中断快照 89 条重复记录。旧路由费用未知。暂缓公开发布，未变更产品和用户安装。
- 待办　优先复核收尾证据和交付一致性、额外派发、需求分析与评审误报。


## Session 79: 消融实验定位 0.4.0 至 0.8.0 的业务交付退化原因
<!-- nonllis:session 79 -->

- **Date**: 2026-12-28 · **Task**: 12-28-delivery-ablation · **Branch**: `main`
- 摘要　历史交付净少 26 项，xhigh 在八道开发题获得 612 个终态，三组目标均未稳定重现退化，四项提示消融均未达到复验条件。
- 提交　`a448991d9dc23d9c25de2fc857ff55cdec003826` docs(bench): 复算交付缺口并记录 xhigh 四项提示消融
- 验证　npm run build、npm run typecheck 和 npm test 通过，7241 项通过。
- 验证　node --test bench/test/*.test.mjs 通过，299 项通过。
- 验证　node research/probe.mjs 回环原始字段与 16 个反例通过，node bench/run.mjs --offline --matrix --parallel 4 通过 24 项。
- 验证　P5.2 audit.mjs 复核 1165 对通过，python3 research/analyze.py 复算与 9 个身份或完整性反例通过，git diff --cached --check 通过。
- 复核　independent review (acp_reviewer /root/review_ablation_1228): 独立评审通过。核对 10 个文件、六个构建及干预边界、两端档位、测试记录、历史 1165 对与 612 个终态，独立复算摘要一致，未发现阻断问题。
- 记录　dispatch: worker=0 reviewer=1(~2m)。独立评审通过，无需修复复审。
- 记录　xhigh 仅用于隔离实验。两次宿主退出和一次组别不匹配按原清单逐项补齐，原消耗留存。三次 Token 用量不完整。
- 记录　八题旧版 98/144，新版 101/144 和 102/144。样本不支持提示回退，不能推断提高推理强度造成改善。
- 待办　建议另行验证重复派发、独立评审回执缺失、结构化输出额外字段与完整审批流程。


## Session 80: submodel 与 delegate 支持按任务自动选择子代理模型和思考强度
<!-- nonllis:session 80 -->

- **Date**: 2026-12-28 · **Task**: 12-28-submodel-auto · **Branch**: `main`
- 摘要　Codex 和 Pi 支持按角色独立设置自动模型与思考等级，主会话按次选择，保留固定项、上限与评审权限。
- 提交　`888910dac56377a8779a757fb7731326ecb5b222` feat(delegate): 支持按任务自动选择子代理模型与思考等级
- 验证　npm run build 通过
- 验证　npm run typecheck 通过
- 验证　npm test 7252 项通过
- 验证　npm run test:pi 通过
- 验证　npm run test:delegate 通过
- 验证　npm run test:codex 通过
- 验证　npm run test:install 通过
- 验证　npm run test:omp 前八组通过
- 验证　OMP 原脚本 review-close.mjs 的 close 和 handoff 在 EMFILE 后单独重跑通过
- 复核　independent review (/root/auto_confirm_review, /root/auto_spec_review, /root/auto_help_final): 独立复审通过。已核实自动选择实现、配置与角色兼容、宿主证据、测试和规范。最终 24 个文件与已评审树 2cccdd4e9559119b72d5f6f54c67502dfe6f391f 一致。
- 记录　Codex 使用原生角色说明和技能提示，自动偏好不授予覆盖权限。Pi 自动路径分传模型和等级，避免同名 ID 歧义。


## Session 81: 发布 nonllis 0.9.0 到公共 npm 并同步 GitHub main
<!-- nonllis:session 81 -->

- **Date**: 2026-12-28 · **Task**: 12-28-npm-release-090 · **Branch**: `main`
- 摘要　公共 npm 已发布 nonllis@0.9.0 并更新 latest，下载包与评审候选逐字节一致，GitHub main 已同步版本提交。
- 提交　`891adda9260f39aeec53a98d146f0d7a72aba3f0` chore(release): 发布 nonllis 0.9.0
- 验证　npm ci 通过
- 验证　npm run build 通过
- 验证　npm run typecheck 通过
- 验证　npm test 在隔离目录补齐 Git 基线后 7252 项通过
- 验证　npm run test:install 通过
- 验证　npm run test:pi 通过
- 验证　npm run test:delegate 通过
- 验证　npm run test:codex 通过
- 验证　npm run test:omp 通过
- 验证　npm publish --dry-run 与 129 项白名单核对通过
- 验证　npm view latest 0.9.0、SHA-512 与下载包 cmp 验证通过
- 验证　npm install -g nonllis@latest 隔离全新安装和从 0.8.0 升级验证通过
- 复核　independent review (/root/npm090_review): 独立评审通过，已核实发行字段、文档和任务材料共五个文件、隔离构建、三宿主验证、129 项包清单和发布摘要，提交树与候选树 900bd321 一致。
- 记录　发布包 SRI 为 sha512-jZBRLGIeetLDZZ6ZuExZY7HAzc7cbvsEOQ4cIx7XvqI0wDYeiwuTets4PLcuaI1ydbNnzeUzRRKeJg/8R2tOTQ==。


## Session 82: 退役 OMP 宿主
<!-- nonllis:session 82 -->

- **Date**: 2026-12-30 · **Task**: 12-30-retire-omp · **Branch**: `feat/retire-omp`
- 摘要　退役 OMP 宿主，仅保留 Pi 和 Codex；保留历史配置与数据，并给出旧版迁移说明。
- 提交　`922fc4c05e045c8ac1e09844ec8e2e97f2765e90` feat(host): retire OMP integration
- 验证　npm ci --ignore-scripts 通过
- 验证　npm run build 通过
- 验证　npm run typecheck 通过
- 验证　npm test -- --maxWorkers=2 --minWorkers=1 --testTimeout=30000：66 文件、4609 项全部通过
- 验证　npm run test:codex 真实 CLI 回环烟测通过
- 验证　npm run test:pi 自检 359 项与真实宿主烟测通过
- 验证　npm run test:install 双端安装、升级、卸载及发行物检查通过
- 验证　git diff --cached --check 通过；合入后 tree 与最终评审候选一致
- 复核　independent review (01a2c542-d874-72e2-ab25-5e055ba38d84): 独立评审通过：核对全部 73 文件，确认 Pi/Codex 行为、授权和评审门禁、历史配置与会话隔离、迁移文档及回归测试；没有可操作缺陷。
- 记录　用户批准只退役 OMP，明确独立评审通过后合入本地 main；本地另两笔未推送提交保留，不推送、不发布 npm。
- 记录　云端 socket/app-server 环境限制在 4090D 真实复验全部解决。
- 记录　dispatch: reviewer=1；独立评审 PASS。
