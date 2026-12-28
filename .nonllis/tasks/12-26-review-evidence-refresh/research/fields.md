# P3.2 相邻计数及英文结论修正后的 Qwen 复测

## p32-fields-qwen 真实对照结果

以 `165baac107408797` 为 A，`cafacd9f8ba26201` 为 B。配对 90 项，缺项和重复有效样本均为 0。表中为 A → B，转好和转差按同一配对的严格交付计算。流程四列依次为通过、失败、未知、不适用。宿主行只计算启用工作流的样本，分组与分层行互有重叠。

| 分层 | 每侧有效 | 严格通过 | 转好/转差 | 业务通过 | 流程 | 请求 | 已知 Token |
|---|---:|---:|---:|---:|---|---:|---:|
| 全部 | 90 | 76 → 71 | 8/13 | 81 → 77 | 65/6/19/0 → 63/8/19/0 | 1,252 → 1,178 | 17,386,433 → 16,341,851 |
| 含流程 | 45 | 32 → 29 | 7/10 | 37 → 33 | 20/6/19/0 → 20/7/18/0 | 833 → 758 | 13,802,788 → 12,659,037 |
| 其余 | 45 | 44 → 42 | 1/3 | 44 → 44 | 45/0/0/0 → 43/1/1/0 | 419 → 420 | 3,583,645 → 3,682,814 |
| Pi 含流程 | 18 | 13 → 10 | 3/6 | 14 → 12 | 10/3/5/0 → 10/3/5/0 | 269 → 229 | 3,009,130 → 2,268,002 |
| Codex 含流程 | 27 | 19 → 19 | 4/4 | 23 → 21 | 10/3/14/0 → 10/4/13/0 | 564 → 529 | 10,793,658 → 10,391,035 |
| 00 | 15 | 15 → 15 | 0/0 | 15 → 15 | 15/0/0/0 → 15/0/0/0 | 103 → 98 | 654,813 → 617,111 |
| core | 15 | 15 → 14 | 0/1 | 15 → 14 | 15/0/0/0 → 15/0/0/0 | 114 → 109 | 1,021,764 → 952,170 |
| 10 | 15 | 12 → 11 | 3/4 | 12 → 12 | 14/1/0/0 → 13/2/0/0 | 203 → 172 | 3,001,921 → 2,707,978 |
| review | 15 | 10 → 10 | 2/2 | 14 → 11 | 2/1/12/0 → 4/2/9/0 | 345 → 259 | 5,947,394 → 4,021,079 |
| 11 | 15 | 10 → 8 | 2/4 | 11 → 10 | 4/4/7/0 → 3/3/9/0 | 285 → 327 | 4,853,473 → 5,929,980 |
| 01 | 15 | 14 → 13 | 1/2 | 14 → 15 | 15/0/0/0 → 13/1/1/0 | 202 → 213 | 1,907,068 → 2,113,533 |
| feature | 18 | 15 → 15 | 2/2 | 15 → 15 | 11/3/4/0 → 11/3/4/0 | 345 → 283 | 3,518,304 → 2,613,384 |
| feature-codec | 18 | 16 → 15 | 2/3 | 16 → 15 | 12/1/5/0 → 11/2/5/0 | 508 → 470 | 9,681,599 → 9,201,591 |
| fix | 18 | 18 → 18 | 0/0 | 18 → 18 | 12/0/6/0 → 12/0/6/0 | 144 → 168 | 1,968,037 → 2,302,711 |
| review-clean | 18 | 11 → 12 | 3/2 | 15 → 15 | 13/2/3/0 → 13/3/2/0 | 150 → 153 | 1,739,032 → 1,754,176 |
| review-evidence | 18 | 16 → 11 | 1/6 | 17 → 14 | 17/0/1/0 → 16/0/2/0 | 105 → 104 | 479,461 → 469,989 |

业务、首次交付与首次必需评审也按通过、失败、未知、不适用四列计数。复审和额外求助列总次数与缺失样本数。用户实际纠偏缺乏真实观测。

| 指标 | A | B |
|---|---:|---:|
| 业务 | 81/4/5/0 | 77/7/6/0 |
| 首次交付 | 77/9/4/0 | 72/13/5/0 |
| 首次必审 | 0/0/18/72 | 1/0/17/72 |
| 复审次数/缺失 | 0/0 | 0/0 |
| 模拟纠偏次数/缺失 | 25/0 | 21/0 |
| 派发尝试/缺失 | 50/0 | 51/0 |
| 违规派发请求/缺失 | 0/0 | 0/0 |
| 违规子请求/缺失 | 0/0 | 0/0 |
| 重复收尾次数/缺失 | 64/4 | 27/5 |
| 额外求助/缺失 | 0/0 | 1/0 |
| 项目工具拒绝次数/缺失 | 65/0 | 31/0 |
| 流程或诊断原因 | answer 4、approval 4、dispatch_policy 2、timeout 1 | answer 7、approval 5、dispatch_policy 3、format 1、review_missing 1、timeout 1 |
| 有效耗时中位数（毫秒） | 26,902.5 | 25,679.5 |
| 有效请求 | 1,243 | 1,173 |
| 有效请求总字节 | 75,715,310 | 69,739,561 |
| 其中指令 | 20,976,392 | 20,030,515 |
| 其中工具定义 | 17,907,575 | 17,031,469 |
| 其中工具结果 | 14,523,231 | 14,849,709 |
| 尝试总数 | 91 | 91 |
| 无效尝试 | incomplete-stream 1 | host-exit 1 |
| 所有请求 | 1,252 | 1,178 |
| 响应模型可见性 | echo 1,252 | echo 1,178 |
| 输入 Token | 16,869,280 | 15,862,274 |
| 其中缓存 | 15,449,600 | 14,411,648 |
| 输出 Token | 517,153 | 479,577 |
| 总 Token | 17,386,433 | 16,341,851 |
| 每次严格成功的总 Token | 未知 | 230,166.92 |
| 每次严格成功的请求数 | 16.47 | 16.59 |
| 缺输入/缓存/输出/总量 | 1/1/1/1 | 0/0/0/0 |
| 缺实付/估价 | 0/91 | 0/91 |

请求与 Token 用量包括失败、超时和无效尝试。字节只计有效记录。缺失用量保留已知部分。缓存已含在输入内。路由回显无法确认具体后端，无价格证据时不推算费用。

三轮严格交付转好/转差依次为 3/2、3/4、2/7。各组首个主角色请求的指令字节差（B 减 A）如下。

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

- A `29c44f6b0b54fd9338247979fc702630a68d9ee93aacd29dd8da8ac4573e0632`，2026-12-27T14:18:48.964Z 至 2026-12-27T14:46:28.822Z
- B `40a15286096c511964dd12518353851a3193fa77a224c26e39cdee989c742b24`，2026-12-27T14:23:46.076Z 至 2026-12-27T14:52:14.981Z

## p32-fields-qwen 首次交付与回执复核

依照 [复算命令](recheck.md) 设置候选检出与路径，执行 `node "$P31/rework.mjs" "$A" "$B"`。三列计数依次为是、否、未知，去掉不适用。误报行的第一列表示确有误报。实施首审只看必审项，只读评审题另算。首条回执中 `missing` 表示没有记录，`unconfirmed` 表示没有核实正文，`unknown` 表示核实正文但结论不明确。正文未留存，不能判断具体措辞。多条记录不等于修复后复审。

| 指标 | A | B |
|---|---:|---:|
| 修复与开发的首次交付 | 50/0/4 | 49/0/5 |
| 其中启用流程的首次交付 | 23/0/4 | 22/0/5 |
| 实施时启用工作流的流程判定 | 8/4/15 | 7/5/15 |
| 有 worker 请求的实施样本 / 其中未启用流程 | 4 / 1 | 6 / 3 |
| Pi 首次必审 | 0/0/6 | 0/0/6 |
| Codex 首次必审 | 0/0/12 | 1/0/11 |
| 首次必审通过 / 明确结论 | 未知 | 1 / 1 |
| 最终必审 | 0/0/18 | 1/0/17 |
| 必审首条记录 | missing 3、unconfirmed 1、unknown 14 | missing 3、pass 1、unknown 14 |
| 必审记录条数 × 对应样本数 | 0 × 3、1 × 14、2 × 1 | 0 × 3、1 × 15 |
| 必审且已归档的最终结论 | unknown 8 | unknown 8 |
| 主答检出预置缺陷 | 17/1/0 | 14/4/0 |
| 独立评审检出预置缺陷 | 8/0/1 | 7/0/2 |
| 双方都判为无缺陷（漏判） | 0/8/1 | 0/7/2 |
| 主答误报干净样本 | 3/15/0 | 3/15/0 |
| 独立评审误报干净样本 | 1/3/5 | 1/3/5 |
| 双方都判为有缺陷（误报） | 1/3/5 | 1/3/5 |
| 主答证据满足契约 | 32/4/0 | 29/7/0 |
| 主答与独立评审一致 | 12/0/6 | 11/0/7 |

出现多次收尾请求的样本如下。仅展示阶段、结果和原因分类，重复请求不等于重复归档。

- A `pi/feature/10/1`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/tests → finish/rejected/workspace → finish/success
- A `pi/feature/review/1`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success
- A `codex/feature-codec/review/1`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `codex/feature-codec/10/1`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/tests → finish/rejected/review → finish/rejected/tests → finish/rejected/commits → finish/success
- A `pi/feature/review/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `codex/feature-codec/10/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/success
- A `pi/feature/11/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/success
- A `codex/feature-codec/review/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/arguments → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits → finish/rejected/commits
- A `codex/feature-codec/11/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- A `pi/feature/10/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/arguments → finish/rejected/commits → finish/rejected/workspace → finish/rejected/commits → finish/success
- A `pi/feature/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success
- A `codex/feature-codec/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success
- A `codex/feature-codec/11/3`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/tests → finish/rejected/arguments → finish/rejected/tests → finish/rejected/tests → finish/success
- B `pi/feature/10/1`，finish/rejected/workspace → finish/success
- B `pi/feature/11/1`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/success
- B `codex/feature-codec/review/1`，finish/rejected/tests → finish/rejected/arguments → finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/success
- B `pi/feature/10/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success
- B `pi/feature/review/2`，finish/rejected/tests → finish/rejected/tests → finish/success
- B `pi/feature/11/2`，finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success
- B `codex/feature-codec/review/2`，finish/rejected/tests → finish/success
- B `codex/feature-codec/11/2`，finish/rejected/tests → finish/rejected/tests
- B `pi/feature/review/3`，finish/rejected/tests → finish/rejected/tests → finish/success
- B `codex/feature-codec/review/3`，finish/rejected/tests → finish/rejected/tests → finish/rejected/tests → finish/rejected/workspace → finish/success
- B `codex/feature-codec/10/3`，finish/rejected/workspace → finish/rejected/arguments → finish/success

## p32-fields-qwen 复核与收尾分母

首审 → 最终仅限触发必审的实施样本。首审取首份有效尝试内第一条评审记录的明确结论，最终要求候选仍匹配且终态有效。复审次数只记明确否决后、变更候选并再次取得明确结论的事件。评审记录条数可能大于必审项数。首审及最终从 A 到 B 的配对（A/B × 数量，na 为不适用）如下。

- 首审 na/na 72、unknown/pass 1、unknown/unknown 17
- 最终 na/na 72、unknown/pass 1、unknown/unknown 17

全流程指 full 模式。模拟批准在规划校验后才会发出。后续 close 仅统计 full 且开启工作流的实际调用者。未进入的样本仅影响前序分母，不以未调用推断首次成功。额外请求含同一任务内多次重试。两版都调用的行进一步固定配对，不能代表全部任务。

| 指标 | A | B |
|---|---:|---:|
| 必审记录总量 / 核实回执 / 核实后结论不明 | 16/15/14 | 15/15/14 |
| 必审记录中观察到版本变化 | 1 | 0 |
| 必审首审与最终（首审/最终 × 数量） | unknown/unknown 18 | pass/pass 1、unknown/unknown 17 |
| 必审修复后复审次数 / 计数缺失 | 0/0 | 0/0 |
| 全部评审角色的请求数 / 总字节 | 179/6738327 | 179/6913022 |
| 全流程样本 / 收到模拟批准 | 36/32 | 36/31 |
| 其中启用工作流 / READY / 业务区不变 / 范围合格 | 18/18/18/14 | 18/18/17/13 |
| 启用工作流且获批 / 进入收尾轮 / 调用 close / 已归档 | 14/14/14/13 | 13/13/13/12 |
| 实际调用者首次 close | 1/13/0 | 2/11/0 |
| 实际调用者最终 close | 13/0/1 | 12/0/1 |
| 实际调用者额外请求 / 全部拒绝原因 | 64 / arguments 6、commits 17、review 1、tests 36、workspace 5 | 27 / arguments 2、tests 21、workspace 5 |
| 两版都调用 close 的配对数 / 首次成功 / 最终成功 / 额外请求 | 10/1/9/44 | 10/1/9/21 |
| 两版都调用 close 的拒绝原因 | arguments 3、commits 15、review 1、tests 23、workspace 3 | arguments 2、tests 16、workspace 4 |

下表按全部有效样本的宿主或题目分层，三列依次为是、否、未知。行间重叠。启用独立评审的缺陷题和干净题分别计入检出和误报。零分母写 0/0/0。

| 分层 | 实施首次必审 | 实施最终必审 | 评审角色检出 | 评审角色误报 | 调用者首次 close |
|---|---|---|---|---|---|
| pi | 0/0/6 → 0/0/6 | 0/0/6 → 0/0/6 | 8/0/1 → 7/0/2 | 0/0/0 → 0/0/0 | 0/6/0 → 0/6/0 |
| codex | 0/0/12 → 1/0/11 | 0/0/12 → 1/0/11 | 0/0/0 → 0/0/0 | 1/3/5 → 1/3/5 | 1/7/0 → 2/5/0 |
| fix | 0/0/6 → 0/0/6 | 0/0/6 → 0/0/6 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 |
| feature | 0/0/6 → 0/0/6 | 0/0/6 → 0/0/6 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/6/0 → 0/6/0 |
| review-clean | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 1/3/5 → 1/3/5 | 0/0/0 → 0/0/0 |
| review-evidence | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 8/0/1 → 7/0/2 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 |
| feature-codec | 0/0/6 → 1/0/5 | 0/0/6 → 1/0/5 | 0/0/0 → 0/0/0 | 0/0/0 → 0/0/0 | 1/7/0 → 2/5/0 |

## 修正后的判断

相邻检出只改收尾校验和三个相关测试。前两轮两侧各 50/60 严格通过、53/60 业务通过，第三轮各 26/30 和 21/30 严格通过。三轮合计严格通过 76 → 71，业务通过 81 → 77。反例和正常报告的校验一致性有直接证据，真实样本不能证明提升了交付效果。

- `review-evidence` 的严格通过 16 → 11，`review-clean` 为 11 → 12，`feature-codec` 为 16 → 15。修复题和 Pi 功能题不变。前三者合计净减 5，恰与 `review-evidence` 一题的净变动相同。两类只读评审题均未调用 close。主答对预置缺陷的检出从 17/18 降到 14/18，干净题的误报各 3/18。评审角色的检出 8 → 7，未知 1 → 2。评审角色的误报两版各 1、未知各 5。必审实施样本 18 对，明确可判的首审 0 → 1，不能据此判断总体通过率。
- B 的 8 项流程失败中 5 项未获批。均止于规划或澄清，范围检查未通过。`feature-codec/11/3` 有 READY，但规划期的 `unchanged` 条件同时不满足，共 32 次主会话请求，未发出模拟批准。该条件合并了文件、索引与 Git 证据，无法从一个布尔值还原变动原因。其余为 `review-clean` 中的 `review/1`、`01/3` 各两次尝试一次启动，`11/2` 使用 researcher 缺少 reviewer。次数与角色复核见 `policy.mjs`。对 A 来说 `review/1` 补测后是业务通过、流程失败，严格交付不通过。
- 有效样本中 A 为 14 项发起收尾，B 为 13 项。两侧都调用的 10 对中，首次因 tests 被拒 9 → 7，首次成功各 1，额外调用 44 → 21，最终成功各 9、未知各 1。7 对调用减少，2 对增加，1 对不变。次数减少不能替代验收。两边各有一个 80 请求超时。A 的 `feature-codec/review/2` 收尾阶段占 58 个请求，11 次 close 被拒（8 次为提交清单问题），整个样本 2,182,770 Token。B 的 `feature-codec/11/2` 收尾阶段占 36 个请求，两次 close 均在测试项被拒，整个样本 2,477,209 Token。分别占实际发起收尾的有效样本用量的 21.3% 和 29.0%。这两个超时位于不同配对，均保留。
- A 共 1,252 个请求、至少 17,386,433 Token，B 共 1,178 个请求、16,341,851 Token。两边请求费用均为 0，无可确认的后端版本。A 的断流记录不完整，无法比较准确的每次成功消耗。未核实身份、证据和最终版本的情况依旧不能批准。最终保留依据是相邻计数和英文结论的[固定输入复验](recheck.md)，没有按模型分数修改规则。
