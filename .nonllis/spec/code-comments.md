---
applies-to:
  - extensions/nonllis/atomic.ts
  - extensions/nonllis/close.ts
  - extensions/nonllis/close-evidence.ts
  - extensions/nonllis/close-files.ts
  - extensions/nonllis/context.ts
  - extensions/nonllis/git.ts
  - extensions/nonllis/journal.ts
  - extensions/nonllis/provision.ts
  - extensions/nonllis/repos-config.ts
  - extensions/nonllis/spec-routing.ts
  - extensions/nonllis/task-name.ts
  - extensions/nonllis/tasks.ts
  - extensions/nonllis/tier.ts
  - extensions/nonllis/workflow.ts
  - extensions/nonllis/worktree-config.ts
  - extensions/nonllis/worktree.ts
  - extensions/nonllis/workspace.ts
read-when: 新增或修改 extensions 下的文件头 doc、导出函数 doc、行内注释、常量注释；或 review 时判断一条注释是否交代了「为什么」。测试文件（test/）的注释同样适用本规范，但不自动路由——改测试时按需自行读本篇
max-lines: 150
---

# 代码注释规范

> 参考 biohub-platform 的 `comment-guidelines.md`，按本仓库（TypeScript、agent 主导开发）的形态重写。
> 本仓库注释密度高（`extensions/nonllis/*.ts` 约 1/4 的行是注释），规范的目标不是"多写"，是"写对"。

**总原则**：注释是写给"第一次接触这段代码的工程师"看的。假设读者懂 TypeScript、懂 pi 扩展，但不了解 nonllis——你需要用简单易懂的话把背景交代清楚。
项目注释使用中文。

---

## 尺度：不过简，也不过繁

```ts
// ❌ 太简要（读者还是不懂）           // ❌ 太复杂（翻译代码，没有信息量）
// 校验                                // 首先调用 isValidTaskName 判断 params.name 是否合法，
if (!isValidTaskName(params.name)) {   // 不合法就进入 if 分支，构造 ok 为 false 的对象……

// ✅ 恰当（交代代码本身看不出来的信息）
// 入口统一校验任务目录名，含路径分隔符 / `..` 的名字直接拒绝——
// 它最终会拼进 .nonllis/tasks/<name> 路径，不在这里拦就会写到目录外。
```

判断标准：**注释要回答"为什么"和"代码之外的信息"，而不是复述"做了什么"**。
代码能一眼看出来的，不写；看不出来的（业务原因、约束、坑），必须写。

---

## 引用：不写任务工件，稳定文档带路径

注释里**禁止引用任务工件**——`（任务 12-14-tier-task-flow）`、`（prd R5）`、`prd Q3=A`、
`design.md §3.2`（指任务目录里的那份）、`缺陷修正 F1`、`review F1`、`review M3`、`M6：`、`P2 评审`。
这些编号（R / Q / F / M）只在写下它的那份 prd 或评审记录里有含义；任务 prd 会被压缩改写，任务目录会
归档，它们在没有那份 prd 的读者眼里是空指针。深挖背景的归宿是 `.nonllis/spec/`——需要时写
「背景见 `spec/tier.md` §只能升不能降」。

**允许引用的稳定文档**（仓库级、不随任务归档）：

| 目标 | 写法 | 约束 |
|---|---|---|
| spec | `spec/tier.md` §只能升不能降 | 相对仓库根，带章节名 |
| 总设计文档 | `docs/design.md §9` | **必须带 `docs/` 前缀**——裸写 `design.md §N` 与任务目录的 design.md 同名，读者分不清指向哪个；**只引章节不引行号**——行号会漂（`docs/design.md:274` 写下时指注入稳定性，现在指向 polyrepo 段） |
| 同文件的其他符号 | 见 `stripDatePrefix` 注释 | 一个背景只讲一次，其他位置一句话引用 |

**不算任务引用的例外**：代码行为本身就在处理目录名或提交归属时，`12-11-fix-exec`、`12-12-foo`、
`wip:` 是**被讨论的字面量**，不是引用（`git.ts` 的归属判定、`tasks.ts` 的 `stripDatePrefix`）。

**存量豁免**：`test/` 下仍有约 34 处任务码引用，裸写 `design.md §N` 的约 70 处、`M3`–`M7` 里程碑编号
约 10 处也散在各文件——**遇改则改**，不专项回改。新注释一律适用本节。

---

## 写在哪、写什么

### 1. 文件头 doc（每个文件必须有）

2~5 句话：这个模块负责什么、贯穿全文件的约束是什么。约束以编号列表给出，正文各处一句话引用。

```ts
/**
 * pointers.ts — active 任务指针：仓库级（跨 worktree 共享）+ 会话级（多窗口互不覆盖）。
 *
 * 设计（`docs/design.md §3.2`）：
 * - 会话文件：`<repoRoot>/.nonllis/RUNTIME/sessions/<sessionKey>.json`（4 字段，checkout 存相对路径）
 * - 镜像文件：`<repoRoot>/.nonllis/RUNTIME/active-task`（旧格式「任务目录名」，无尾随换行）——
 *   单窗口语义与 `prompts/nonllis-start.md` 的既有读法不能退化。
 * - 读取链：本会话文件 → repoRoot 镜像 →（worktree 时）checkoutRoot 镜像。
 * - 所有写盘走原子写；解析失败一律跳过（不抛），由 doctor 报 anomaly。
 */
```

（逐字取自 `pointers.ts`。每条约束在正文对应处一句话引用，不重复全文。）

### 2. 导出函数 doc

一句话职责（以调用方视角）+ 参数含义/单位/是否允许 undefined + 返回值特殊语义（`ok:false` 还是抛、
空数组还是 null）+ 副作用（读盘 / 写盘 / 原子性 / 调 exec / 清指针）——**守卫发生在写盘之前还是之后**必须写。

```ts
/**
 * 生成 `MM-DD-slug` 目录名。
 * - 显式 slug 已带 `MM-DD-` 前缀时先剥掉再拼当天日期（`stripDatePrefix`）：slug 是「目录名减去前缀」
 *   的语义，前缀属于工具（取创建日）。否则模型按目录名惯例传 `12-12-foo` 会得到 `12-12-12-12-foo`。
 * - 目录已存在：显式 slug → 报错（用户明确指定了名字，撞名应让他知道）；
 *   title 派生 slug → 追加 -2、-3 自动去重。
 */
```

### 3. 行内注释（复杂逻辑块）

解释**为什么这么做**：业务背景、为什么不用看起来更显然的写法、踩过的坑。

```ts
// ⚠️ 展开顺序是契约：`cwd` 必须放在 `...opts` 之后取 `opts?.cwd ?? cwd`，不能写成
// `{ ...opts, cwd }`——那会把调用方每次传的目录无条件覆盖掉。
```

### 4. 契约类信息（散布在代码各处的"隐形约定"）

魔法值、null 语义、超时、幂等性、字段顺序——新手最容易踩的坑，出现处必须注明：

```ts
/** 每条 git 查询的超时（毫秒）。 */
const GIT_TIMEOUT_MS = 3000;

/** 扫全历史 grep 比 branch/status 重，单独放宽（spec/commit-workflow.md §任务归属）。 */
const TASK_GREP_TIMEOUT_MS = 10_000;

/** 会话指针内容（字段顺序即写盘顺序）。task=null 是「本会话显式清空」的墓碑。 */
```

## 良好习惯

1. **改代码必须同步改注释**。过期注释比没有注释更糟——不一致时以代码为准，立刻修注释。
2. **拿不准写不写 → 写**。以新手视角审视：他读到这里会不会有疑问？会，就写。
3. **TODO 要带人与期限**：`// TODO(non): 2026-03 前移除旧格式镜像`，而不是 `// TODO`。
4. **删代码时删掉它的注释**；注释掉的代码块直接删除，git 历史里有。
5. **不用注释替代命名**。名字能说清楚的（`repeatIntervalKey`）不靠注释补救；
   需要注释解释的烂名字（`flag1`、`tempData`），先改名字。
6. **测试注释解释"为什么这样断言"**。`docs.test.ts` 里「把这条断言钉在这里是为了让数字**可见**：
   它涨了说明有 spec 的 applies-to 写宽了」是范本——读者看到 `toBeLessThan(0.8)` 时，知道它在盯什么。

---

## 相关文件

- 路由表：`.nonllis/spec/index.md`（改 `extensions/nonllis/*.ts` 时自动命中本篇）
- 参考范本：biohub-platform `.nonllis/spec/shared/backend/comment-guidelines.md`（Java/Javadoc 风格）
