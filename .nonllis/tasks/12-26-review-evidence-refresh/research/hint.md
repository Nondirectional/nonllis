# P3.2 Qwen 下的单字段说明试验

## p32-hint-qwen 真实对照结果

以 `165baac107408797` 为 A，`b8b46375a05da170` 为 B。配对 36 项，缺项和重复有效样本均为 0。表中为 A → B，转好和转差按同一配对的严格交付计算。流程四列依次为通过、失败、未知、不适用。宿主行只计算启用工作流的样本，分组与分层行互有重叠。

| 分层 | 每侧有效 | 严格通过 | 转好/转差 | 业务通过 | 流程 | 请求 | 已知 Token |
|---|---:|---:|---:|---:|---|---:|---:|
| 全部 | 36 | 31 → 32 | 5/4 | 31 → 32 | 26/4/6/0 → 23/4/9/0 | 885 → 919 | 15,315,557 → 15,128,534 |
| 含流程 | 18 | 14 → 14 | 4/4 | 14 → 14 | 8/4/6/0 → 5/4/9/0 | 629 → 653 | 12,890,424 → 12,663,180 |
| 其余 | 18 | 17 → 18 | 1/0 | 17 → 18 | 18/0/0/0 → 18/0/0/0 | 256 → 266 | 2,425,133 → 2,465,354 |
| Pi 含流程 | 9 | 8 → 7 | 1/2 | 8 → 7 | 5/1/3/0 → 3/2/4/0 | 275 → 312 | 3,310,427 → 4,162,048 |
| Codex 含流程 | 9 | 6 → 7 | 3/2 | 6 → 7 | 3/3/3/0 → 2/2/5/0 | 354 → 341 | 9,579,997 → 8,501,132 |
| 00 | 6 | 5 → 6 | 1/0 | 5 → 6 | 6/0/0/0 → 6/0/0/0 | 64 → 71 | 484,506 → 541,822 |
| core | 6 | 6 → 6 | 0/0 | 6 → 6 | 6/0/0/0 → 6/0/0/0 | 57 → 59 | 479,662 → 497,160 |
| 10 | 6 | 6 → 3 | 0/3 | 6 → 3 | 6/0/0/0 → 3/2/1/0 | 157 → 219 | 2,538,030 → 5,241,367 |
| review | 6 | 3 → 5 | 3/1 | 3 → 5 | 1/2/3/0 → 0/1/5/0 | 229 → 184 | 5,258,025 → 2,912,431 |
| 11 | 6 | 5 → 6 | 1/0 | 5 → 6 | 1/2/3/0 → 2/1/3/0 | 243 → 250 | 5,094,369 → 4,509,382 |
| 01 | 6 | 6 → 6 | 0/0 | 6 → 6 | 6/0/0/0 → 6/0/0/0 | 135 → 136 | 1,460,965 → 1,426,372 |
| feature | 18 | 17 → 16 | 1/2 | 17 → 16 | 14/1/3/0 → 12/2/4/0 | 377 → 421 | 3,888,063 → 4,794,350 |
| feature-codec | 18 | 14 → 16 | 4/2 | 14 → 16 | 12/3/3/0 → 11/2/5/0 | 508 → 498 | 11,427,494 → 10,334,184 |

业务、首次交付与首次必需评审也按通过、失败、未知、不适用四列计数。复审和额外求助列总次数与缺失样本数。用户实际纠偏缺乏真实观测。

| 指标 | A | B |
|---|---:|---:|
| 业务 | 31/2/3/0 | 32/2/2/0 |
| 首次交付 | 31/2/3/0 | 34/0/2/0 |
| 首次必审 | 2/0/10/24 | 2/0/10/24 |
| 复审次数/缺失 | 0/0 | 0/0 |
| 模拟纠偏次数/缺失 | 17/0 | 19/0 |
| 派发尝试/缺失 | 24/0 | 23/0 |
| 违规派发请求/缺失 | 1/0 | 0/0 |
| 违规子请求/缺失 | 5/0 | 0/0 |
| 重复收尾次数/缺失 | 42/3 | 51/2 |
| 额外求助/缺失 | 0/0 | 0/0 |
| 项目工具拒绝次数/缺失 | 44/0 | 55/0 |
| 流程或诊断原因 | approval 2、archive_missing 1、close_failed 1、dispatch_policy 1、hidden 2、journal_missing 1、timeout 1 | approval 1、archive_missing 1、close_failed 1、journal_missing 1、stable 2、timeout 1 |
| 有效耗时中位数（毫秒） | 69,472 | 78,806 |
| 有效请求 | 885 | 911 |
| 有效请求总字节 | 64,681,319 | 64,255,206 |
| 其中指令 | 14,239,862 | 14,051,278 |
| 其中工具定义 | 12,594,729 | 11,686,830 |
| 其中工具结果 | 17,245,750 | 14,485,370 |
| 尝试总数 | 36 | 38 |
| 无效尝试 | 无 | host-exit 2 |
| 所有请求 | 885 | 919 |
| 响应模型可见性 | echo 885 | echo 919 |
| 输入 Token | 14,974,023 | 14,708,786 |
| 其中缓存 | 13,912,256 | 13,586,944 |
| 输出 Token | 341,534 | 419,748 |
| 总 Token | 15,315,557 | 15,128,534 |
| 每次严格成功的总 Token | 494,050.23 | 472,766.69 |
| 每次严格成功的请求数 | 28.55 | 28.72 |
| 缺输入/缓存/输出/总量 | 0/0/0/0 | 0/0/0/0 |
| 缺实付/估价 | 0/36 | 0/38 |

请求与 Token 用量包括失败、超时和无效尝试。字节只计有效记录。缺失用量保留已知部分。缓存已含在输入内。路由回显无法确认具体后端，无价格证据时不推算费用。

三轮严格交付转好/转差依次为 1/2、1/1、3/1。各组首个主角色请求的指令字节差（B 减 A）如下。

| 宿主与组 | 字节差 × 配对数 |
|---|---|
| codex/00 | 0 × 3 |
| codex/01 | 0 × 3 |
| codex/10 | 0 × 3 |
| codex/11 | 0 × 3 |
| codex/core | 0 × 3 |
| codex/review | 0 × 3 |
| pi/00 | 0 × 3 |
| pi/01 | 0 × 3 |
| pi/10 | 0 × 3 |
| pi/11 | 0 × 3 |
| pi/core | 0 × 3 |
| pi/review | 0 × 3 |

明细 `results.jsonl` 的 SHA-256 及首末启动时间（UTC）

- A `a222aa82260df278d58f846d2162fc290aedf3e04578e06f9dd20d9e67ad824e`，2026-12-27T13:33:44.032Z 至 2026-12-27T13:58:24.947Z
- B `1c102ba6cd6ed5f04ab1cd60c4f9fbda7aab63da3ebec57a273fd3c98391cdb3`，2026-12-27T13:37:47.802Z 至 2026-12-27T14:02:05.499Z

## p32-hint-qwen 首次交付与回执复核

依照 [复算命令](route.md) 设置候选检出与路径，执行 `node "$P31/rework.mjs" "$A" "$B"`。三列计数依次为是、否、未知，去掉不适用。误报行的第一列表示确有误报。实施首审只看必审项，只读评审题另算。首条回执中 `missing` 表示没有记录，`unconfirmed` 表示没有核实正文，`unknown` 表示核实正文但结论不明确。正文未留存，不能判断具体措辞。多条记录不等于修复后复审。

| 指标 | A | B |
|---|---:|---:|
| 修复与开发的首次交付 | 31/2/3 | 34/0/2 |
| 其中启用流程的首次交付 | 14/1/3 | 16/0/2 |
| 实施时启用工作流的流程判定 | 8/4/6 | 5/4/9 |
| 有 worker 请求的实施样本 / 其中未启用流程 | 4 / 1 | 5 / 2 |
| Pi 首次必审 | 1/0/5 | 2/0/4 |
| Codex 首次必审 | 1/0/5 | 0/0/6 |
| 首次必审通过 / 明确结论 | 2 / 2 | 2 / 2 |
| 最终必审 | 3/0/9 | 2/0/10 |
| 必审首条记录 | missing 3、pass 2、unknown 7 | missing 1、pass 2、unconfirmed 1、unknown 8 |
| 必审记录条数 × 对应样本数 | 0 × 3、1 × 8、2 × 1 | 0 × 1、1 × 11 |
| 必审且已归档的最终结论 | pass 3、unknown 4 | pass 2、unknown 8 |

出现多次收尾请求的样本如下。仅展示阶段、结果和原因分类，重复请求不等于重复归档。

- A `pi/feature/10/1`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/workspace → finish/rejected/commits → finish/success
- A `pi/feature/11/1`，finish/rejected/commits → finish/rejected/workspace → finish/rejected/commits → finish/rejected/workspace → finish/rejected/commits → finish/success
- A `pi/feature/review/1`，finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/success
- A `codex/feature-codec/review/1`，finish/rejected/workspace → finish/rejected/commits → finish/success
- A `codex/feature-codec/11/1`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `codex/feature-codec/10/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `pi/feature/review/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/workspace → finish/success
- A `pi/feature/11/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `pi/feature/10/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/workspace → finish/success
- A `codex/feature-codec/11/2`，finish/rejected/arguments → finish/rejected/arguments → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits
- A `pi/feature/10/3`，finish/rejected/commits → finish/success
- A `pi/feature/11/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/success
- B `pi/feature/10/1`，finish/rejected/commits → finish/success
- B `pi/feature/review/1`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/workspace → finish/success
- B `pi/feature/11/1`，finish/rejected/commits → finish/rejected/commits → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/workspace → finish/success
- B `codex/feature-codec/11/1`，finish/rejected/tests → finish/rejected/tests → finish/success
- B `codex/feature-codec/10/1`，finish/rejected/tests → finish/success
- B `pi/feature/11/2`，finish/rejected/workspace → finish/rejected/arguments → finish/success
- B `pi/feature/10/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/workspace → finish/success
- B `pi/feature/review/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/success
- B `codex/feature-codec/review/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- B `codex/feature-codec/11/2`，finish/rejected/commits → finish/rejected/commits
- B `pi/feature/10/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/workspace → finish/success
- B `pi/feature/11/3`，finish/rejected/commits → finish/rejected/commits → finish/rejected/workspace → finish/rejected/commits → finish/success
- B `pi/feature/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/tests → finish/rejected/workspace → finish/success
- B `codex/feature-codec/review/3`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/review → finish/success
- B `codex/feature-codec/11/3`，finish/rejected/tests → finish/rejected/tests → finish/success

## p32-hint-qwen 复核与收尾分母

首审 → 最终仅限触发必审的实施样本。首审取首份有效尝试内第一条评审记录的明确结论，最终要求候选仍匹配且终态有效。复审次数只记明确否决后、变更候选并再次取得明确结论的事件。评审记录条数可能大于必审项数。首审及最终从 A 到 B 的配对（A/B × 数量，na 为不适用）如下。

- 首审 na/na 24、pass/unknown 2、unknown/pass 2、unknown/unknown 8
- 最终 na/na 24、pass/unknown 3、unknown/pass 2、unknown/unknown 7

全流程指 full 模式。模拟批准在规划校验后才会发出。后续 close 仅统计 full 且开启工作流的实际调用者。未进入的样本仅影响前序分母，不以未调用推断首次成功。额外请求含同一任务内多次重试。两版都调用的行进一步固定配对，不能代表全部任务。

| 指标 | A | B |
|---|---:|---:|
| 必审记录总量 / 核实回执 / 核实后结论不明 | 10/10/7 | 11/10/8 |
| 必审记录中观察到版本变化 | 1 | 0 |
| 必审首审与最终（首审/最终 × 数量） | pass/pass 2、unknown/pass 1、unknown/unknown 9 | pass/pass 2、unknown/unknown 10 |
| 必审修复后复审次数 / 计数缺失 | 0/0 | 0/0 |
| 全部评审角色的请求数 / 总字节 | 100/3516418 | 92/3287962 |
| 全流程样本 / 收到模拟批准 | 36/34 | 36/35 |
| 其中启用工作流 / READY / 业务区不变 / 范围合格 | 18/18/18/16 | 18/18/18/17 |
| 启用工作流且获批 / 进入收尾轮 / 调用 close / 已归档 | 16/14/14/13 | 17/16/15/15 |
| 实际调用者首次 close | 2/12/0 | 0/15/0 |
| 实际调用者最终 close | 13/1/0 | 14/1/0 |
| 实际调用者额外请求 / 全部拒绝原因 | 42 / arguments 3、commits 19、tests 15、workspace 6 | 51 / arguments 3、commits 19、review 1、tests 22、workspace 7 |
| 两版都调用 close 的配对数 / 首次成功 / 最终成功 / 额外请求 | 11/1/10/38 | 11/0/10/38 |
| 两版都调用 close 的拒绝原因 | arguments 3、commits 18、tests 13、workspace 5 | arguments 2、commits 18、tests 13、workspace 6 |

下表按全部有效样本的宿主或题目分层，三列依次为是、否、未知。行间重叠。启用独立评审的缺陷题和干净题分别计入检出和误报。零分母写 0/0/0。

| 分层 | 实施首次必审 | 实施最终必审 | 评审角色检出 | 评审角色误报 | 调用者首次 close |
|---|---|---|---|---|---|
| pi | 1/0/5 → 2/0/4 | 2/0/4 → 2/0/4 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/8/0 → 0/9/0 |
| codex | 1/0/5 → 0/0/6 | 1/0/5 → 0/0/6 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 2/4/0 → 0/6/0 |
| feature | 1/0/5 → 2/0/4 | 2/0/4 → 2/0/4 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/8/0 → 0/9/0 |
| feature-codec | 1/0/5 → 0/0/6 | 1/0/5 → 0/0/6 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 2/4/0 → 0/6/0 |

## 单字段决策

不采用 `实测命令 + '通过'`。交付版保留 `Command + verified pass`。工作区没有应用该补丁。新说明只在隔离构建 `b8b46375a05da170` 中验证。[复算命令](route.md)中的 `first-close.mjs` 以相同题目、组、配置、宿主、模式和轮次匹配。首个拒绝原因只能反映被拦下的第一类问题，无法反推原始命令或参数。

| 两边都发起 close | 对数 | 首次因 tests 被拒 | tests 拒绝总次数 | 首次成功 | 额外调用 | 最终成功 |
|---|---:|---:|---:|---:|---:|---:|
| Pi | 8 | 5 → 4 | 11 → 10 | 0 → 0 | 30 → 34 | 8 → 8 |
| Codex | 3 | 1 → 2 | 2 → 3 | 1 → 0 | 8 → 4 | 2 → 2 |
| 合计 | 11 | 6 → 6 | 13 → 13 | 1 → 0 | 38 → 38 | 10 → 10 |

有 3 对调用次数减少、5 对增加、3 对相同。扩大到各自实际发起者，首次因 tests 被拒为 7/14 → 10/15，首次成功 2/14 → 0/15，额外调用 42 → 51。预定的改善标准没有达到。单组变化与另一宿主方向不一致。

- 启用工作流的 18 对严格通过都是 14 项。未启用工作流的另 18 对从 17 → 18，解释了全部净增。后者看不到此字段。两侧各有一次 Codex 在实施阶段达到 80 请求上限，A 用 3,042,834 Token、B 用 3,252,868 Token。未进入收尾，均计入交付分母。
- B 的 `pi/feature/10` 第一、三轮均有成功收尾与归档，但 `commitMatchesDelivery`、`indexMatchesDelivery` 都为 false。仍按交付不稳定记失败。A 与 B 的 `codex/feature-codec/11/2` 都有业务产出，均未成功收尾或归档。A 的 `feature-codec/review/1` 收尾阶段另有 5 次 reviewer 请求，违反派发策略。两侧未获批的 2 项、1 项均未满足规划范围检查。
- B 在 `01` 有两次宿主提前退出，原始费用与补测见[恢复记录](route.md)。两边均有 36 个有效终态。包含无效尝试共有 1,804 次请求、30,444,091 Token，自部署请求费 0。没有固定后端证明与运维成本数据。

本组只含开发题，评审缺陷与干净样本不适用。真实证据不支持扩大常驻说明或放宽提交、审批及收尾校验。保留失败记录，不能将有归档的状态直接当成交付正确。
