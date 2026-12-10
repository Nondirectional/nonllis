# /nonllis-status 显示 spec 文件数量

## Goal

让 `/nonllis-status` 在汇报中显示 `.nonllis/spec/` 下的 spec 文件数量，帮助判断项目的规范沉淀程度。

## Requirements

### 已确认事实（代码调研）

- `/nonllis-status` 是 prompt 而非代码：`prompts/nonllis-status.md`，只读、不写入；当前第 4 步只确认 `.nonllis/spec/index.md` 存在并提一句路径，没有数量信息。
- 现有"spec"语义只认 `spec/index.md` 一个文件（`extensions/nonllis/context.ts:23`、`extensions/nonllis/init.ts:30`）；`.nonllis/spec/` 的布局在 `docs/design.md` §2 定义为 `index.md` + `*.md`（项目规范），无子目录约定。
- `.nonllis/spec/` 目录下的非 `index.md` 文件由 `nonllis-update-spec` skill 落盘产生，并在 `index.md` 登记（`skills/nonllis-update-spec/SKILL.md:22`）。
- 该项目当前 `.nonllis/spec/` 只有 `index.md` 一个文件（尚无规范文件沉淀）。
- 现有 startup 段已有类似统计的先例：`Journal: <file> (<lines> lines, <sessions> sessions)`（`extensions/nonllis/context.ts:176-180`）；`docs/design.md` §8 的 prompts 表对该 prompt 的描述是"调 `nonllis_task current` + `list`；读 journal 最新一条；汇报"。

### 范围内

1. `/nonllis-status` 输出新增一行 **Specs**，显示 spec 文件数量。
   - 口径：`.nonllis/spec/` 顶层下除 `index.md` 外的文件数（不递归子目录，不按扩展名过滤）。
   - 只显示数量，不列文件名。
2. `prompts/nonllis-status.md` 同步更新步骤说明与输出格式。
3. `docs/design.md` §8 prompts 表中 `nonllis-status.md` 一行的"正文要点"同步补上 spec 数量。

### 范围外

- 不新增 tool action（如 `nonllis_task` 的 spec 统计 action）。
- 不改扩展代码（`extensions/` 不动）：`nonllis_startup` 段的 `Spec index:` 行保持原样，相关单测不动。
- 不改 `.nonllis/spec/` 目录结构、不改 `nonllis-update-spec` skill。
- 不改 `/nonllis-start`、`/nonllis-init` 的输出。

## Acceptance Criteria

- [ ] 在已 init 的项目里运行 `/nonllis-status`，输出中有一行 **Specs**，数量等于 `.nonllis/spec/` 顶层除 `index.md` 外的文件数（当前项目应为 0）。
- [ ] `.nonllis/spec/` 不存在时，状态汇报如实说明并建议 `/nonllis-init`，不报错中断。
- [ ] `prompts/nonllis-status.md` 的步骤与输出格式同实际行为一致。

## Plan

1. 改 `prompts/nonllis-status.md`：第 4 步改为"确认 `.nonllis/spec/` 存在 → 列目录 → 统计除 `index.md` 外的文件数"，输出格式加 **Specs** 行，补"不存在"分支的措辞。
2. 改 `docs/design.md` §8 prompts 表 `nonllis-status.md` 行的"正文要点"。
3. 验证：在本项目实际执行一遍 `/nonllis-status`（应为 `Specs: 0`），再对照 prompt 逐步核对；`npm run typecheck` / `npm test` 应不受影响（未改代码），跑一遍确认。

## Decisions

- **数量口径 = 除 `index.md` 外的文件数**：index 是指针不是目标，规范沉淀程度看的是它指向的正文文件；当前项目为 0，正好如实反映"尚无沉淀"。
- **只显示数量**：目的是一眼判断沉淀程度，文件清单去 `index.md` 看，避免状态汇报变长。
- **只改 prompt、不改 `nonllis_startup` 段**：startup 段是扩展代码注入的，改它要动 `context.ts` 与单测，超出本任务"改 `/nonllis-status` 输出"的范围；需要的话另开任务。
