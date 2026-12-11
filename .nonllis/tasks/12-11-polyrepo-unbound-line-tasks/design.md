# design：polyrepo 未定线会话可操作 tasks/lines/* 下的任务

> PRD 见同目录 `prd.md`。本文记方案与模块边界、契约、兼容性、关键取舍。

## 1. 方案总览

一个数据入口 + 两个消费侧改动 + 一处注入新增：

```
taskRootsFor(ws)                       ← 唯一数据入口（tasks.ts:252-263）
  未定线（ws.line === null）→ [tasks/, tasks/lines/<l>…（排序）]
        │
        ├── findTaskDir / locateTaskDir → start / finish / archive   （零改动，自动多根）
        ├── collectWorkspaceTasks      → list / status              （duplicates 文案泛化）
        ├── readActiveTask              → current / 每轮注入          （零改动；ActiveTask.line 自动正确）
        └── resolveTaskDir (journal.ts:483)                           （零改动）

actionStart 两处指针写                  ← line 取 task.json.line（ws.line ?? …）
buildStateSection (context.ts)          ← 新增 `Line: <l> (from active task)` 行（R8）
formatLine (context.ts)                 ← `(none)` 文案中性化
```

## 2. 模块边界与契约

### 2.1 `taskRootsFor`（tasks.ts:252-263）

```ts
// 伪码
if (ws.line === undefined) return [flat];                    // 单仓：字节不变
if (ws.line === null)  return [flat, ...lineRootsSorted()];  // 未定线：新增
return [lines/<ws.line>, flat];                              // 有线：字节不变
```

- `lineRootsSorted()`：`readdirSync(tasks/lines)` → 过滤 `isValidLineName`（复用 `workspace.ts` 的白名单，需 export）→ `sort()` → `{root, rel: "tasks/lines/<l>", line: <l>}`。目录不存在 / 读失败 → 空数组，不抛。
- **门禁用 `=== null`，禁止真值判断**：`fallbackWorkspace` / manifest 缺失路径产出的 `ws.line === undefined` 必须走单仓分支（字节锚 tasks.test.ts:938-969、context.test.ts:492-513 的护栏）。
- `readdirSync` 每次调用发生一次（readActiveTask 每轮注入、list、create 等）——单 syscall，接受；不缓存（缓存需要失效策略，不值得）。

### 2.2 指针 line 规则（actionStart 两处，tasks.ts:~707/~750）

```ts
const pointerLine = ws.line ?? (typeof read.task.line === "string" ? read.task.line : null);
// 有线：写 ws.line（既有行为与测试不动）；未定线：写 task.json.line；平铺任务：null
```

- `writeOwnPointer` 的 `extra`（pointers.ts:177-190）不校验 `extra.line` 与 `ws.line`——已核实合法，pointers.ts 零改动。
- `readActiveTask` 候选序①（taskRootsFor 多根）直接命中线目录；候选序②（指针 line ≠ ws.line，tasks.ts:210-213）冗余但无害，保留不动（它是"指针记录了线"的既有契约）。

### 2.3 duplicates 文案泛化（collectWorkspaceTasks + actionList + actionStatus）

- `collectWorkspaceTasks` 的 `duplicates: string[]` → `duplicates: { name: string; rels: string[] }[]`（首个候选为 byName 保留方，冲突对按候选序记 rels）。
- anomaly 文案：`duplicate task dir: <name> in <rel1> and <rel2>`。
  - 有线时候选序 `[lines/<l>, tasks]` → rels 连接后与旧文案 `` in tasks/lines/<l> and tasks `` **逐字节一致**（既有断言不动）；
  - 未定线平铺-线 / 线-线同名 → 新形态 `in tasks and tasks/lines/yt` / `in tasks/lines/hy and tasks/lines/yt`。
- 删除 `ws.line!` 非空断言（tasks.ts:1061/1362）与过时注释（1057-1059）。
- `duplicateTaskError`（start/finish/archive 拒绝）已用 findTaskDir 的 conflict rels 拼路径，天然多根，零改动。

### 2.4 state 段 `Line: (from active task)` 行（R8，context.ts:163-233）

```
[nonllis]
Status: in_progress
Line: yt (from active task)        ← 新增；门禁：ws.line === null && ActiveTask.line 是字符串
Task: 12-11-xxx (标题)
…
```

- 位置：`Status:` 之后、`Task:` 之前（身份行先于内容行的既有惯例）。
- 消费 `readActiveTask` 的 `ActiveTask.line`（tasks.ts:236，R1 后自动等于命中目录的线）——context.ts 只读不查。
- 不出现的三种情形（state 段字节不变）：有线会话；无 active；active 是平铺任务（`line === null`）。
- finish 清指针 → 下轮 readActiveTask 无命中 → 行自然消失；不引入"回退"语义。
- spec 读取与代码落点由既有契约驱动（AGENTS.md 解析顺序 `shared → lines/<line>`；成员仓检出在 `lines/<l>/`），模型看到 Line 行即按契约行事，不新增机制。

### 2.5 `formatLine`（context.ts:309-319）

- `(none)` 态新文案要点：中性（不是错误用法）+ 未定线会话可操作所有线的任务 + 跟随语义点破 + env 保留 `set <env>` 提示。形如：
  - env 配置：`Line: (none — all lines' tasks are operable; starting one adopts its line; set <env> to pin one)`
  - 未配置：`Line: (none — all lines' tasks are operable; starting one adopts its line)`
- 最终措辞实现时定，原则：不含 "start the session under" 指令式表述；逐字契约同步 context.test.ts:561-570。

## 3. 数据流（未定线会话全链路）

```
session_start: cwd=纪律根 → resolveLine → ws.line=null（不变）
每轮: readActiveTask → taskRootsFor 多根 → 命中 tasks/lines/yt/<t> → ActiveTask.line="yt"
      → state 段注入 Line: yt (from active task)
start <t>: locateTaskDir/findTaskDir 多根命中 → prd 门禁 → 指针 {line:"yt", cwd:null}
finish/archive: 同一候选序 → 清指针 / 移 archive（archive 全局，:160 契约不变）
journal: resolveTaskDir 多根 → Task 行正确
doctor: pointerTargetExists 候选更多 → 只减少误报（零改动）
```

## 4. 兼容性影响

| 面 | 影响 |
|---|---|
| 单仓（`ws.line === undefined`） | 零——门禁 `=== null`；全部既有单仓用例与字节锚不动 |
| 有线会话 | 零字节变化——候选序、指针 line（仍写 ws.line）、duplicates 文案（rels 序复现旧串）、state 段均不变 |
| 未定线 `create` | 落点不变（roots[0] 平铺）；buildDirName 查重范围扩大是唯一行为变化（预期） |
| `ws.line`（数据层） | 不改——跟随只发生在注入层（R8）；resolveLine 无兜底精神保持 |
| worktree.ts | 不碰——对线任务全盲是 P0 既有边界（spec/polyrepo.md:206） |
| 指针格式 | 不变——`line`/`cwd` 键既有，未定线只是开始真实使用 `line` |

### 测试改动清单

| 文件 | 动作 |
|---|---|
| tasks.test.ts:1216 | 改写：`["tasks", "tasks/lines/hy", "tasks/lines/yt"]`（唯一直接钉候选序的断言） |
| tasks.test.ts:923-937 | 保持全绿（无线 create 落平铺，平铺第一的依据） |
| tasks.test.ts 新 describe | A1–A7：未定线 list/start/finish/archive/跨线同名/create/稳定性 |
| context.test.ts:561-570 | A8：`(none` 新文案断言 |
| context.test.ts 新 it | A10：state 段 `Line: yt (from active task)` + finish 后消失 + 有线/平铺字节不变 |
| journal.test.ts 新 it | A9：未定线 `task=<线任务>` 命中 |

### spec 同步清单（A11）

`spec/polyrepo.md` :158（候选序句）、:159（"两个候选根"+duplicates 逐字文案）、:164（`lines` 跳过条件；顺手修 `readCheckoutTasks` 漂移）、:170-172（readActiveTask 候选序措辞）、:198（doctor 候选序②）、:224（错误矩阵同名行）；新增 R8 注入行契约（state 段小节）。

## 5. 关键取舍

1. **平铺根第一**（而非线目录第一）：保住 `roots[0]`=create 落点、conflict dir 取平铺、923-937 与全部单仓锚；"先近后远"精神一致（有线时候选序也是"当前线第一"，未定线的"当前"就是平铺）。
2. **指针 line 取 `task.json.line`**（而非命中目录反推 / `ws.line`）：authoritative、建档即写、穿越 archive 移动；未定线与有线（仍写 ws.line）互不干扰。
3. **R8 跟随走注入层而非数据层**（用户拍板"跟随"后的实现选择）：改 `ws.line` 内存变量会让 startup（首轮）/state（每轮）双数据源漂移、finish 后回退语义成新决策；state 段每轮重建，Line 行随 active 生灭，零回退代码。
4. **duplicates 文案泛化而非新增形态**：rels 连接在有线场景逐字节复现旧串，既有断言零改动；未定线跨线同名自然得到新串。
5. **不做跨线同名消歧**：现状 conflict 拒绝 + anomaly 足够（biohub-platform 无此情形）；消歧是交互成本，等真出现再加。
6. **`readCheckoutTasks` 不动**（list 的 Worktrees 段沿用平铺视角）：与 worktree.ts 同属 P0 边界，避免本任务范围膨胀。
