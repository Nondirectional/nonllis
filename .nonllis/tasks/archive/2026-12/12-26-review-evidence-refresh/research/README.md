# P3.2 验收索引

本项处理评审资料变更导致的过期回执、明确矛盾的通过声明，以及三端的评审交接。主会话仍需验证真实角色、补丁、依赖与测试。Pi 和 Codex 的手工交接不能靠文本证明独立性。omp 的受管路径核实宿主回执、实际候选与验收资料，恢复时区分新旧记录。

以[离线回归](validation.md)的旧错复现、干净对照和三端验证决定正确性，以相邻实测确认风险。评测中的严格交付、业务和流程是不同指标。不能仅因某项严格通过就允许正式收尾。用户变更路由后，按[新路由](route.md)重建独立清单。[独立复核记录](recheck.md)按送审顺序记录反例与复验。候选只在自己的实测范围内计分。正式版本压缩包在后续版本任务另验。

| 送审 | 隔离检出 | 构建指纹 | 本轮变更 | 验证 | 还原上一轮的补丁 |
|---|---|---|---|---|---|
| 1 | `p32qend` | `165baac107408797` | 评审交接与材料绑定 | Qwen 与离线 | — |
| 2 | `p32fixq` | `cafacd9f8ba26201` | 相邻计数、无需修改 | Qwen 与离线 | `before-fields.patch` |
| 3 | `p32newq` | `ad1545a3891da0c8` | 对称字段顺序、过期原因 | 离线 | `before-order.patch` |
| 4 | `p32finq` | `5a4b1868d03045b1` | 裸计数、跳过文件 | 离线 | `before-summary.patch` |
| 5 | `p32fmtq` | `ab4bc957c0fb98d8` | 分组数字、否定和状态字段 | 离线 | `before-format.patch` |
| 6 | `p32gapq` | `5a0d2beb6f310f4f` | 字段间的尾文、否定的评审动作 | 离线 | `before-gap.patch` |
| 7 | `p32chnq` | `560ab475be8f3458` | 中文语序与检查对象 | 离线 | `before-cn.patch` |
| 8 | `p32artq` | `560ab475be8f3458` | omp 已评审文件及多次提交 | 离线 | `before-attachments.patch` |
| 9 | `p32ratq` | `4ca2c379511fba2d` | 测试比例和自检说明 | 离线 | `before-ratio.patch` |
| 10 | `p32modq` | `d2d14d399a7745bd` | 固定资料权限、首行与计数标签 | 离线 | `before-modes.patch` |
| 11 | `p32proq` | `6ccfe6b7d08e51c8` | 协议字段与零项修改的原文恢复 | 离线 | `before-protocol.patch` |
| 12 | `p32mdkq` | `c817300037fedbfe` | Markdown 格式和评审标题 | 离线 | `before-markdown.patch` |
| 13 | `p32strq` | `a9f37cd9791bc872` | 列表和通配符与行内排版 | 离线 | `before-lists.patch` |
| 14 | `p32synq` | `77f916e329021bdd` | 状态标签、对象字段和用例计数 | 离线 | `before-labels.patch` |
| 15 | `p32equq` | `0a4fad4dd94c5779` | 不同字段写法、助词与空范围 | 离线 | `before-equivalent.patch` |
| 16 | `p32clmq` | `85d50f9045cd8d16` | 真假值、检查对象和修改原因 | 离线 | `before-claims.patch` |
| 17 | `p32numq` | `e3c2c37bc0272970` | 同义计数和独立修改要求 | 离线 | `before-standalone.patch` |
| 18 | `p32ctsq` | `45f51f70304c1a44` | 修改要求的数量与命令退出码 | 离线 | `before-exit-counts.patch` |
| 19 | `p32subq` | `d7642df5f782724b` | 区分检查对象与结果字段 | 离线 | `before-subjects.patch` |
| 20 | `p32errq` | `93474359eb519459` | 正文与字段中的错误状态、无对象的并列结果 | 离线 | `before-uncertain.patch` |
| 21 | `p32flgq` | `81649d912da9fbaa` | 明确真假值、标点、原因和并列字段 | 离线 | `before-flags.patch` |
| 22 | `p32adjq` | `91aafdb2a25250fa` | 相邻的退出码、复合键名与真假值 | 离线 | `before-next-field.patch` |
| 23 | `p32sepq` | `6e8370630503c2f1` | 状态、字段和值的相邻次序 | 离线 | `before-field-states.patch` |
| 24 | `p32valq` | `6dded378cbd0e381` | 占位值、修改要求与多词状态后的数量 | 离线 | `before-status-values.patch` |
| 25 | `p32zerq` | `b28a863aef5a83d4` | 文字和数字的零值、分句前识别空字段 | 离线 | `before-zero-words.patch` |
| 26 | `p32srcq` | `a09b9244dad21fea` | 完整命令后的零项说明与独立评审来源 | 离线 | `before-origin-counts.patch` |
| 27 | `p32tysq` | `27997f9c89cd7606` | 测试类型、倒装表头及协议状态与来源 | 离线 | `before-typed-heading.patch` |
| 28 | `p32prefq` | `0da49a821f795c89` | 状态和检查表头的边界、复审来源 | 离线 | `before-status-adjacent.patch` |
| 29 | `p32resq` | `f3821ad8c9acedf1` | 统一状态键和结果键、识别无来源声明 | 离线 | `before-assigned-status.patch` |
| 30 | `p32suq` | `99847192f3af95b2` | 测试项直接赋值与来源词界 | 离线 | `before-suite-keys.patch` |
| 31 | `p32digq` | `743dc3e5ad0e6415` | 数字零项说明、跳过状态和来源否决词 | 离线 | `before-numeric-qualifiers.patch` |
| 32 | `p32cndq` | `d1101bbc203226f1` | 零项范围、中文紧凑计数和未执行句 | 离线 | `before-finding-scope.patch` |
| 33 | `p32actq` | `3b112782bac33117` | 动作语序、结果范围与筛选参数 | 离线 | `before-action-order.patch` |
| 34 | `p32argq` | `b76ebec98df74d27` | 否定句数量与配置参数的组合 | 离线 | `before-argument-counts.patch` |
| 35 | `p32edgeq` | `5093f38710d7e6b6` | 筛选值边界与评审派发状态 | 离线 | `before-selector-boundaries.patch` |
| 36 | `p32ordq` | `00c13d6d3881e6c3` | 派发状态与明确完成、Node 选项顺序 | 离线 | `before-assignment-fields.patch` |
| 37 | `p32passq` | `92db05c80203e296` | 评审状态的时态、命令与选项的引用 | 离线 | `before-review-auxiliaries.patch` |
| 38 | `p32verbq` | `b43e2ae5a472e3c7` | 中文复审否定与助词、包管理器子命令引用 | 离线 | `before-particles.patch` |
| 39 | `p32sumq` | `8643857f563f248b` | 结果分隔符与独立测试总数 | Qwen 与离线 | `before-result-breaks.patch` |

第 7、8 轮的评测指纹相同。后者只影响 omp 宿主与测试。两份安装包的摘要和复现步骤见[多笔凭据复核](recheck.md#第七轮独立复核与-omp-收尾)。

| 路由 | 对照 | 完整对数 | 严格交付 A → B | 决定 |
|---|---|---:|---|---|
| 旧 | [交接与证据](review.md) | 126 | 111 → 115 | 业务通过减少 3。继续核实来源、派发与结论不明的风险。 |
| 旧 | [两条常驻说明](trim.md) | 36 | 32 → 32 | 效果混合，去掉 56 字节增量。 |
| 旧 | [来源、Pi 与诊断](guard.md) | 90 | 84 → 80 | 保留有明确反例的改动，保留审批、误报及其他回归记录。 |
| 旧 | [共享首行](role.md) | 60 | 未完成 | 保留 89 和 60 项有效终态及 1 项中断，不再继续旧路线。 |
| Qwen | [共享首行重测](qwen.md) | 90 | 74 → 73 | 保留专用格式优先规则。未证实提升评审质量。 |
| Qwen | [单条等长说明](hint.md) | 36 | 31 → 32 | 共同调用的 11 对中，目标拒绝和额外调用均未减少，不采用。 |
| Qwen | [计数修正复测](fields.md) | 90 | 76 → 71 | 按固定反例保留修复。严格交付净减 5 项。两道评审合计净减 4 项，`feature-codec` 另减 1 项。未证实模型改进。 |
| Qwen | [冻结候选](final.md) | 90 | 67 → 71 | 业务通过 77 → 76，误报 1 → 2。共同收尾的 10 对均有 9 项最终成功，首次成功 1 → 5。 |

`validation.md` 记载旧构建的复现方法、兼容和升级边界。`route.md` 记载新模型、旧历史报告兼容性、试跑、恢复及复算方法。真实实验在隔离的 Pi 和 Codex 下执行。未将配置不同的结果合并，未以合成事件补真实缺口，未降低审批与复核门槛。
