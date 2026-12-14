# spec 分层改为按内容性质分工：shared 只放与分支无关的内容，业务契约归各线

## Goal

把 polyrepo spec 的 `shared/` 从「所有线共同维护的业务契约 + 跨线差异注记」改为「与分支无关的规范与手册」；业务契约按**它描述的代码在哪条线分支上存在**归到 `lines/<line>/`。本任务只改 nonllis 的写入规则与读取指引；具体项目里的 spec 搬家由用户自行处理。

## Requirements

### 背景事实（已核实）

- 现行规则 `skills/nonllis-update-spec/SKILL.md:23`：「**客户差异**写 `lines/<line>/`；**同步债**（别的线也该有）写 `shared/`」。这句是业务契约持续流入 shared 的直接原因：「别的线也该有」把「在某条线分支上为真」的内容判成了 shared 内容，还让 nonllis 替用户定义了一个「同步债」概念并给它安排归宿。
- 样本 `~/Projects/biohub-platform/.nonllis/spec/`：160+ 份、30 638 行；`shared/backend/dms/` 53 份约 19 000 行是业务契约。近 40 次 spec 提交 107 处改 shared，绝大多数是追加「YT 已落地 / HY、AI 同步债」类跨线注记（`shared/backend/index.md:97-152`）。
- 按「契约主类符号在哪条线分支存在」对 33 份 shared dms 契约量级估算：仅 1 条线存在 11 份、2–5 条线 13 份、6 条线都有 9 份（`git -C lines/<l>/backend grep <符号> HEAD -- …/module/dms`，关键词匹配，量级用）。
- shared 里与分支无关的内容：编码通用规范（`quality/logging/comment/mapstruct/error-handling/commit-message`、前端 `type-safety/state-management/hook/build`，约 2 500 行）、思维 guide（`cross-layer/code-reuse/browser-use/child-app-conventions`，约 800 行）、平台运维手册（`local-env/release-toolkit/line-scope/new-line-checklist/trellis-local-patches/task-worktree-parallel`，约 1 500 行）。这些留在 shared。

### R1 分层判据（写进 polyrepo spec，替换「同步债写 shared」）

- **判据是内容是否依赖某条线的分支**，不是「几条线有」：
  - 不依赖任何分支 → `shared/`：编码规范、思维/流程 guide、平台根仓（`scripts/`、开线/发版/本地环境）手册。
  - 描述某一分支上的类/方法/表/端点/行为 → `lines/<line>/`，即**业务契约**。
- 线 spec 只写**本线分支上为真**的内容；**不写**其他线的落地状态（「YT 已落地 / HY 同步债」之类）。nonllis **不建模「同步债」**——不定义它、不给它安排去处（spec / 任务系统都不安排）；要不要跨线同步、进度怎么记，是用户自己的事，由用户自己的工具管。
- 同一契约多条线都有且实现已分叉 → 各线各一份，允许内容重复；不允许一条线引用另一条线的契约文件（引用目标会随 cherry-pick 漂移，与现行问题同构）。
- 线 spec 的初始内容怎么来（新开线时从哪条线复制）是用户自己的事，nonllis 不介入。
- `spec/*.md` 平铺 = legacy 的既有口径不变。

### R2 nonllis 侧文案与注入契约

- `extensions/nonllis/context.ts:353-367` `specLayersLine`：行形态与出现条件**不变**（`Spec layers: .nonllis/spec/shared/** → .nonllis/spec/lines/<line>/**`，只列存在的层）；只改注释——两层是**分工**不是**覆盖**：shared = 与分支无关，line = 业务契约。
- `.nonllis/spec/polyrepo.md`：§注入契约的 `Spec layers:` 条目与 §Why 的「spec 分层」列同步改口径；去掉「同相对路径高层胜出」的覆盖语义。
- `skills/nonllis-before-dev/SKILL.md:24`：第 5 步由「覆盖 `shared/` 与平铺 spec 的同相对路径」改为按 R1 的分工读。
- `skills/nonllis-update-spec/SKILL.md:23`：改为 R1 判据；删除「同步债写 shared」。
- `prompts/nonllis-start.md:11`：「先读线覆盖层再看 shared/」改为分工口径。
- `docs/design.md:270` 的示例块保持与注入一致（形态未变则不改）。
- `docs/polyrepo-rollout.md`：§3 示例行形态未变，不改。

### R3 测试

- `test/unit/context.test.ts:540,606-627` 的 `Spec layers:` 断言**不改**（形态不变）。
- `test/unit/docs.test.ts` 现有 spec 健康度断言照常通过（行数不超 `max-lines`、index 登记）。
- 新增断言：`skills/nonllis-update-spec/SKILL.md`、`skills/nonllis-before-dev/SKILL.md` 与 `polyrepo.md` 不得再出现「同步债」一词（防回归；nonllis 自身文案不再提这个概念）。

### 范围外

- 具体项目（如 biohub-platform）的 spec 搬家：哪些契约归哪条线、删哪些跨线注记，由用户自行处理，不在本任务。
- 开线脚本、跨线同步工具。
- 「同步债」的记录、跟踪、提醒：nonllis 不提供任何形态（spec 分类、task 字段、doctor 检查、注入行都不做），完全交由用户自管。
- `Spec layers:` 行形态、注入顺序、`spec/lines/<line>` 目录名。
- legacy 平铺 spec 的清理。

## Acceptance Criteria

- [ ] `skills/nonllis-update-spec/SKILL.md` 的落点规则只含 R1 的分支依赖判据；全文无「同步债」一词，也没有「别的线也该有 → shared」的写法。
- [ ] `skills/nonllis-before-dev/SKILL.md` 第 5 步与 `prompts/nonllis-start.md` 的 polyrepo 条目按分工口径描述两层：不出现「覆盖层」「同相对路径」，不把任一层表述为覆盖另一层；读指引带存在性判断（`Spec layers:` 列了但目录不存在就跳过）。
- [ ] `.nonllis/spec/polyrepo.md` 的 `Spec layers:` 条目与会话形态表写明「shared = 与分支无关；line = 业务契约」，并声明箭头只表示枚举、不代表优先级或读取顺序；索引文件可两层并存、同一份内容不两层各写。
- [ ] 注入的 `Spec layers:` 行形态与出现条件不变：`context.test.ts` 既有 6 处断言不改一字通过。
- [ ] 新增回归断言：`skills/**/SKILL.md` 与 `.nonllis/spec/polyrepo.md` 不出现「同步债」；旧口径句子不得重新出现。
- [ ] `npm run typecheck` 与 `npm test` 全绿。
- [ ] 本任务不修改任何使用 nonllis 的项目（如 `~/Projects/biohub-platform`）下的文件。

## Plan

1. 改 `.nonllis/spec/polyrepo.md`（注入契约条目 + §Why 形态表）。
2. 改 `context.ts:353-356` 注释（形态不动）。
3. 改 `nonllis-update-spec` / `nonllis-before-dev` 两个 skill 与 `prompts/nonllis-start.md`。
4. `test/unit/docs.test.ts` 加旧口径反回归断言。
5. typecheck + test；自检；两笔提交（工作 + 收尾）。

## Decisions

- **D1 判据用「分支依赖」而非「几条线有」**：后者要求每次写入都对所有线做判断，在分叉 257/409 提交的仓库里答不准，答错就把单线内容写进 shared；前者作者只回答「这段描述的代码在不在本线分支上」，可自测。
- **D2 不允许跨线引用**：引用看似省副本，但目标线会漂移；副本是显式债，引用是隐式错。
- **D2b 同步债不属于 nonllis**：「别的线也该有」是用户的跨线交付管理问题，不是 spec 的分类维度。旧规则把它塞进 shared 等于让规范文件兼职做进度跟踪，结果两头都不准（spec 里满是他线状态注记，债又没真正被跟踪）。nonllis 只管「这段话在不在本线分支上为真」，其余不碰。
- **D3 `Spec layers:` 行不动**：行只是指针层，改形态会连带改测试与 rollout 文档，收益为零。箭头 `a → b` 由此只表示枚举顺序（两个 skill 因此明确「无先后、无优先级」），并写进 `polyrepo.md` 的注入契约条目——否则「后写的层优先」是最自然的误读，正是本任务要消除的东西。
- **D4 nonllis 不做搬迁**：搬家涉及「这份契约在哪条线为真」的逐份判断，是 biohub-platform 的业务知识；nonllis 只给判据。
