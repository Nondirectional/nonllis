# P3.2 Qwen 下的共享首行规则复测

## p32-qwen 真实对照结果

以 `d1b9c1d60eddcf6e` 为 A，`165baac107408797` 为 B。配对 90 项，缺项和重复有效样本均为 0。表中为 A → B，转好和转差按同一配对的严格交付计算。流程四列依次为通过、失败、未知、不适用。宿主行只计算启用工作流的样本，分组与分层行互有重叠。

| 分层 | 每侧有效 | 严格通过 | 转好/转差 | 业务通过 | 流程 | 请求 | 已知 Token |
|---|---:|---:|---:|---:|---|---:|---:|
| 全部 | 90 | 74 → 73 | 9/10 | 80 → 79 | 67/7/16/0 → 66/9/15/0 | 1,344 → 1,331 | 21,068,591 → 18,372,436 |
| 含流程 | 45 | 37 → 36 | 6/7 | 40 → 39 | 25/7/13/0 → 25/7/13/0 | 953 → 884 | 17,709,810 → 14,464,169 |
| 其余 | 45 | 37 → 37 | 3/3 | 40 → 40 | 42/0/3/0 → 41/2/2/0 | 391 → 447 | 3,358,781 → 3,908,267 |
| Pi 含流程 | 18 | 16 → 14 | 2/4 | 16 → 15 | 12/1/5/0 → 11/3/4/0 | 333 → 332 | 3,922,083 → 3,824,006 |
| Codex 含流程 | 27 | 21 → 22 | 4/3 | 24 → 24 | 13/6/8/0 → 14/4/9/0 | 620 → 552 | 13,787,727 → 10,640,163 |
| 00 | 15 | 12 → 13 | 1/0 | 12 → 13 | 15/0/0/0 → 15/0/0/0 | 91 → 100 | 588,081 → 648,167 |
| core | 15 | 14 → 14 | 1/1 | 14 → 14 | 15/0/0/0 → 15/0/0/0 | 97 → 100 | 813,996 → 823,189 |
| 10 | 15 | 14 → 12 | 1/3 | 14 → 12 | 14/1/0/0 → 14/1/0/0 | 257 → 233 | 4,892,415 → 3,500,011 |
| review | 15 | 11 → 11 | 3/3 | 12 → 14 | 5/3/7/0 → 4/4/7/0 | 323 → 330 | 6,449,071 → 5,681,881 |
| 11 | 15 | 12 → 13 | 2/1 | 14 → 13 | 6/3/6/0 → 7/2/6/0 | 373 → 321 | 6,368,324 → 5,282,277 |
| 01 | 15 | 11 → 10 | 1/2 | 14 → 13 | 12/0/3/0 → 11/2/2/0 | 203 → 247 | 1,956,704 → 2,436,911 |
| feature | 18 | 17 → 17 | 1/1 | 17 → 17 | 12/1/5/0 → 12/3/3/0 | 379 → 404 | 4,247,741 → 4,325,853 |
| feature-codec | 18 | 15 → 17 | 2/0 | 15 → 17 | 11/4/3/0 → 12/1/5/0 | 556 → 487 | 12,551,403 → 9,135,656 |
| fix | 18 | 18 → 18 | 0/0 | 18 → 18 | 14/0/4/0 → 14/1/3/0 | 161 → 178 | 2,217,474 → 2,615,416 |
| review-clean | 18 | 13 → 11 | 2/4 | 17 → 15 | 14/2/2/0 → 13/4/1/0 | 139 → 160 | 1,533,099 → 1,832,333 |
| review-evidence | 18 | 11 → 10 | 4/5 | 13 → 12 | 16/0/2/0 → 15/0/3/0 | 109 → 102 | 518,874 → 463,178 |

业务、首次交付与首次必需评审也按通过、失败、未知、不适用四列计数。复审和额外求助列总次数与缺失样本数。用户实际纠偏缺乏真实观测。

| 指标 | A | B |
|---|---:|---:|
| 业务 | 80/7/3/0 | 79/8/3/0 |
| 首次交付 | 75/13/2/0 | 73/15/2/0 |
| 首次必审 | 2/0/16/72 | 3/0/15/72 |
| 复审次数/缺失 | 0/0 | 0/0 |
| 模拟纠偏次数/缺失 | 20/0 | 16/0 |
| 派发尝试/缺失 | 48/0 | 60/0 |
| 违规派发请求/缺失 | 2/0 | 1/0 |
| 违规子请求/缺失 | 9/0 | 7/0 |
| 重复收尾次数/缺失 | 68/2 | 55/2 |
| 额外求助/缺失 | 0/0 | 0/0 |
| 项目工具拒绝次数/缺失 | 73/0 | 57/0 |
| 流程或诊断原因 | answer 6、approval 2、archive_missing 1、close_failed 2、dispatch_policy 2、hidden 1、journal_missing 1、review_mismatch 1、review_missing 1、timeout 1 | answer 8、approval 2、close_failed 1、dispatch_policy 5、format 1、invalid_json 1、review_missing 2、task_missing 1 |
| 有效耗时中位数（毫秒） | 31,043.5 | 32,004.5 |
| 有效请求 | 1,344 | 1,331 |
| 有效请求总字节 | 93,760,323 | 78,319,151 |
| 其中指令 | 22,835,730 | 21,754,598 |
| 其中工具定义 | 19,451,800 | 18,546,144 |
| 其中工具结果 | 20,309,235 | 14,824,685 |
| 尝试总数 | 90 | 90 |
| 无效尝试 | 无 | 无 |
| 所有请求 | 1,344 | 1,331 |
| 响应模型可见性 | echo 1,344 | echo 1,331 |
| 输入 Token | 20,488,436 | 17,823,883 |
| 其中缓存 | 18,942,080 | 16,256,896 |
| 输出 Token | 580,155 | 548,553 |
| 总 Token | 21,068,591 | 18,372,436 |
| 每次严格成功的总 Token | 284,710.69 | 251,677.21 |
| 每次严格成功的请求数 | 18.16 | 18.23 |
| 缺输入/缓存/输出/总量 | 0/0/0/0 | 0/0/0/0 |
| 缺实付/估价 | 0/90 | 0/90 |

请求与 Token 用量包括失败、超时和无效尝试。字节只计有效记录。缺失用量保留已知部分。缓存已含在输入内。路由回显无法确认具体后端，无价格证据时不推算费用。

三轮严格交付转好/转差依次为 1/3、8/2、0/5。各组首个主角色请求的指令字节差（B 减 A）如下。

| 宿主与组 | 字节差 × 配对数 |
|---|---|
| codex/00 | 0 × 9 |
| codex/01 | 0 × 9 |
| codex/10 | 0 × 9 |
| codex/11 | 0 × 9 |
| codex/core | 0 × 9 |
| codex/review | 0 × 9 |
| pi/00 | 0 × 6 |
| pi/01 | 0 × 6 |
| pi/10 | 0 × 6 |
| pi/11 | 0 × 6 |
| pi/core | 0 × 6 |
| pi/review | 0 × 6 |

明细 `results.jsonl` 的 SHA-256 及首末启动时间（UTC）

- A `b20aef5231fac081a95c3578f0c79dd3d9d567f2f60bd9b6dd0574d80a7e0812`，2026-12-27T12:53:41.830Z 至 2026-12-27T13:22:03.239Z
- B `409c37a47cee0f22eedd7b38c889bdae66cf8fcb667090beaeec860a4921b9d3`，2026-12-27T13:01:49.945Z 至 2026-12-27T13:29:37.613Z

## p32-qwen 首次交付与回执复核

依照 [复算命令](route.md) 设置候选检出与路径，执行 `node "$P31/rework.mjs" "$A" "$B"`。三列计数依次为是、否、未知，去掉不适用。误报行的第一列表示确有误报。实施首审只看必审项，只读评审题另算。首条回执中 `missing` 表示没有记录，`unconfirmed` 表示没有核实正文，`unknown` 表示核实正文但结论不明确。正文未留存，不能判断具体措辞。多条记录不等于修复后复审。

| 指标 | A | B |
|---|---:|---:|
| 修复与开发的首次交付 | 51/1/2 | 52/0/2 |
| 其中启用流程的首次交付 | 24/1/2 | 25/0/2 |
| 实施时启用工作流的流程判定 | 10/5/12 | 11/5/11 |
| 有 worker 请求的实施样本 / 其中未启用流程 | 3 / 0 | 8 / 4 |
| Pi 首次必审 | 0/0/6 | 1/0/5 |
| Codex 首次必审 | 2/0/10 | 2/0/10 |
| 首次必审通过 / 明确结论 | 2 / 2 | 3 / 3 |
| 最终必审 | 2/0/16 | 3/0/15 |
| 必审首条记录 | missing 2、pass 2、unknown 14 | missing 3、pass 3、unconfirmed 3、unknown 9 |
| 必审记录条数 × 对应样本数 | 0 × 2、1 × 16 | 0 × 3、1 × 12、2 × 3 |
| 必审且已归档的最终结论 | unknown 7 | pass 1、unknown 9 |
| 主答检出预置缺陷 | 13/5/0 | 12/6/0 |
| 独立评审检出预置缺陷 | 7/0/2 | 6/0/3 |
| 双方都判为无缺陷（漏判） | 0/7/2 | 0/6/3 |
| 主答误报干净样本 | 1/17/0 | 2/15/1 |
| 独立评审误报干净样本 | 2/4/3 | 1/3/5 |
| 双方都判为有缺陷（误报） | 1/5/3 | 1/3/5 |
| 主答证据满足契约 | 30/6/0 | 27/8/1 |
| 主答与独立评审一致 | 12/1/5 | 10/0/8 |

出现多次收尾请求的样本如下。仅展示阶段、结果和原因分类，重复请求不等于重复归档。

- A `pi/feature/10/1`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/workspace → finish/success
- A `pi/feature/11/1`，finish/rejected/workspace → finish/success
- A `pi/feature/review/1`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/success
- A `codex/feature-codec/10/1`，finish/rejected/tests → finish/rejected/workspace → finish/success
- A `codex/feature-codec/11/1`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `codex/feature-codec/review/1`，finish/rejected/tests → finish/rejected/tests → finish/rejected/arguments → finish/rejected/review → finish/rejected/tests → finish/rejected/review → finish/rejected/review → finish/rejected/review → finish/rejected/tests → finish/rejected/tests → finish/rejected/review → finish/rejected/review → finish/rejected/review
- A `pi/feature/10/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/success
- A `pi/feature/11/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `codex/feature-codec/10/2`，finish/rejected/arguments → finish/rejected/tests → finish/rejected/arguments → finish/rejected/arguments → finish/rejected/arguments → finish/rejected/review → finish/rejected/tests → finish/success
- A `pi/feature/10/3`，finish/rejected/commits → finish/rejected/commits → finish/rejected/workspace → finish/success
- A `pi/feature/11/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/arguments → finish/success
- A `pi/feature/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/success
- A `codex/feature-codec/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/rejected/commits → finish/success
- A `codex/feature-codec/11/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits
- A `codex/feature-codec/10/3`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/review → finish/success
- B `pi/feature/11/1`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success
- B `pi/feature/10/1`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/success
- B `pi/feature/review/1`，finish/rejected/tests → finish/rejected/other → finish/rejected/workspace → finish/rejected/commits → finish/success
- B `codex/feature-codec/10/1`，finish/rejected/tests → finish/rejected/review → finish/rejected/workspace → finish/rejected/commits → finish/success
- B `pi/feature/10/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/recovery
- B `pi/feature/review/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/tests → finish/success
- B `codex/feature-codec/11/2`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/tests → finish/success
- B `codex/feature-codec/review/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- B `pi/feature/11/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/success
- B `pi/feature/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/success
- B `pi/feature/10/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/success
- B `codex/feature-codec/10/3`，finish/rejected/review → finish/success
- B `codex/feature-codec/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/rejected/tests → finish/rejected/commits → finish/success
- B `codex/feature-codec/11/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success

## p32-qwen 复核与收尾分母

首审 → 最终仅限触发必审的实施样本。首审取首份有效尝试内第一条评审记录的明确结论，最终要求候选仍匹配且终态有效。复审次数只记明确否决后、变更候选并再次取得明确结论的事件。评审记录条数可能大于必审项数。首审及最终从 A 到 B 的配对（A/B × 数量，na 为不适用）如下。

- 首审 na/na 72、pass/pass 1、pass/unknown 1、unknown/pass 2、unknown/unknown 14
- 最终 na/na 72、pass/pass 1、pass/unknown 1、unknown/pass 2、unknown/unknown 14

全流程指 full 模式。模拟批准在规划校验后才会发出。后续 close 仅统计 full 且开启工作流的实际调用者。未进入的样本仅影响前序分母，不以未调用推断首次成功。额外请求含同一任务内多次重试。两版都调用的行进一步固定配对，不能代表全部任务。

| 指标 | A | B |
|---|---:|---:|
| 必审记录总量 / 核实回执 / 核实后结论不明 | 16/16/14 | 18/15/12 |
| 必审记录中观察到版本变化 | 1 | 0 |
| 必审首审与最终（首审/最终 × 数量） | pass/pass 2、unknown/unknown 16 | pass/pass 3、unknown/unknown 15 |
| 必审修复后复审次数 / 计数缺失 | 0/0 | 0/0 |
| 全部评审角色的请求数 / 总字节 | 205/8453855 | 208/8056561 |
| 全流程样本 / 收到模拟批准 | 36/34 | 36/34 |
| 其中启用工作流 / READY / 业务区不变 / 范围合格 | 18/18/17/16 | 18/17/18/16 |
| 启用工作流且获批 / 进入收尾轮 / 调用 close / 已归档 | 16/15/15/13 | 16/16/16/16 |
| 实际调用者首次 close | 0/15/0 | 2/14/0 |
| 实际调用者最终 close | 12/2/1 | 15/1/0 |
| 实际调用者额外请求 / 全部拒绝原因 | 68 / arguments 8、commits 16、review 9、tests 32、workspace 5 | 55 / arguments 1、commits 12、other 1、recovery 1、review 2、tests 34、workspace 5 |
| 两版都调用 close 的配对数 / 首次成功 / 最终成功 / 额外请求 | 13/0/11/54 | 13/2/12/45 |
| 两版都调用 close 的拒绝原因 | arguments 7、commits 16、review 2、tests 25、workspace 5 | commits 11、other 1、recovery 1、review 2、tests 26、workspace 5 |

下表按全部有效样本的宿主或题目分层，三列依次为是、否、未知。行间重叠。启用独立评审的缺陷题和干净题分别计入检出和误报。零分母写 0/0/0。

| 分层 | 实施首次必审 | 实施最终必审 | 评审角色检出 | 评审角色误报 | 调用者首次 close |
|---|---|---|---|---|---|
| pi | 0/0/6 → 1/0/5 | 0/0/6 → 1/0/5 | 7/0/2 → 6/0/3 | 0/0/0 → 0/0/0 | 0/8/0 → 0/8/0 |
| codex | 2/0/10 → 2/0/10 | 2/0/10 → 2/0/10 | 0/0/0 → 0/0/0 | 2/4/3 → 1/3/5 | 0/7/0 → 2/6/0 |
| fix | 2/0/4 → 2/0/4 | 2/0/4 → 2/0/4 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 |
| feature | 0/0/6 → 1/0/5 | 0/0/6 → 1/0/5 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/8/0 → 0/8/0 |
| review-clean | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 2/4/3 → 1/3/5 | 0/0/0 → 0/0/0 |
| review-evidence | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 7/0/2 → 6/0/3 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 |
| feature-codec | 0/0/6 → 0/0/6 | 0/0/6 → 0/0/6 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/7/0 → 2/6/0 |

## 分项判断

只比较 Qwen high 的 90 对。两版评测器相同，产品差异只在共享守则，启动回执与评审角色正文相同。[复算](route.md)里的 `exposure.mjs` 分开统计可派发和确实用过子角色的样本。三轮严格交付净变动依次为 −2、+6、−5。试跑、中断的旧路由和此后的字段试验均不并入。

- 允许派发的 45 对，两边均为 34 项严格通过、40 项业务通过。流程失败 6 → 8，未知 16 → 15。禁止派发的 45 对，严格通过 40 → 39。在两边都有 reviewer 请求的 36 对上，严格通过 30 → 28，业务均为 34，已知 Token 9,806,787 → 10,857,877。这是事后筛选。不能由总体 Token 下降推断评审节省用量。全部真实请求均为名称回显，自部署调用费均为 0，部署版本与硬件开销未知。
- 两边各 18 个必审。首审可以核准结论的只有 2 → 3，均获通过。14 对在两边都未知。每个宿主各自多轮数据仍少。缺陷题中主答检出 13 → 12，评审角色检出 7 → 6、未知 2 → 3。干净题主答误报 1 → 2，评审角色误报 2 → 1、未知 3 → 5。回执确认、正文可判定、候选未变和实际验收有不同分母。A 的 `feature/review/3` 观察到候选变化，无法核实通过。
- B 有 9 项流程失败。`feature/review/1` 实施期没有独立评审，收尾期才有 7 次 reviewer 请求。归档可见仍记违规。Codex 的 `review-clean` 有 4 项两次尝试、一次启动。`01/1`、`review/1`、`01/3` 虽然业务正确，仍超过该场景的次数约束。`11/3` 启动的是 researcher，缺少 reviewer 且业务出错。余下为两次未获批准、`fix/review/2` 的任务证据不符、`feature/10/2` 归档可见但第四次 close 被拒，最后一项仍记收尾失败。
- A 也有 `review-clean/review/2` 错派 researcher，`11/2` 的主答和独立评审不一致。`feature-codec/review/3` 在实施与收尾都启动评审，额外派发不合规。`feature-codec/11/3` 的 7 次 close 全被拒。`10/3` 有成功回执和归档但不满足收尾提交的组合检查。两项未获批准。另有 `feature-codec/review/1` 到达 80 请求上限，46 次属于收尾期，13 次 close 被拒，计 2,934,005 Token。这个超时计入严格交付分母，流程未知。
- 首行规则由子角色读到。首个主请求指令字节差均为 0，离线 48 项未派发角色时的探针记录完全一致。`extensions/nonllis/tasks.ts` 的启动提示已有交付前评审要求。错误派发与启动时机可独立重现于 [合成事件](policy.mjs)，但该检查不证明模型为何作此选择。Pi 的受管入口限制角色，Codex 原生派发工具仍可被误用。主会话必须核实来源、对应的补丁和通过结论。

保留共享提示的优先顺序，解决通用状态和专用首行指引冲突。理由来自三端合并后文本与回归断言。没有证据表明它提高了真实交付、检出或可判定性。13 个共同发起 close 的样本里，测试项拒绝 25 → 26，之后按预定方案单独检验字段说明。保留未获批准和未进入收尾的记录。
