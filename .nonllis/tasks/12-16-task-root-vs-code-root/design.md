# design：任务根与代码根分离

> 依据 `prd.md`（R1–R5 / D1–D6）。目标：nonllis 的任务级解析不再假设「任务根 == 代码根 == 会话 cwd」。两个数据契约变化（task.json 读写、指针 `checkout` 语义），一处注入新行（`Code root:`），不新增工具、不改工具签名。

## 1. 现状与缺口（证据）

| 缺口 | 代码位置 | 后果 |
|---|---|---|
| `readTaskJson` 只挑已知键 | `tasks.ts:172-198` | biohub `twt.sh open` 写的 `worktree_path` / `base_branch` / `meta.twt` 被 nonllis 读一次就丢 |
| `writeTaskJson` 固定顺序重建对象 | `tasks.ts:125-148`，调用点 `tasks.ts:737/891/914/968/1227`、`worktree.ts:555` | start（收养）/ finish / archive / up 任一写盘都抹掉上述字段 → `twt.sh merge` 报「缺 meta.twt.line」 |
| `up` 结束 `clearOwnPointer` | `worktree.ts:465-466`，提示 `worktree.ts:472` | 主仓会话失去任务；pi 会话 cwd 不可变（`agent-session.js:226`，无 setter），只能新开会话 |
| 主仓会话收养 worktree 任务无提示 | `tasks.ts:899-931` | 指针 `checkout` 正确，但 read/edit/bash 落主仓——「假收养」，模型不知道 |
| 注入只标任务目录位置 | `context.ts:165-190`（`Task:` 尾注） | 没有「代码在哪」这一行；polyrepo 派发靠 `workflow.local.md` 让主会话手工写 `Code root:` |

已确认**不需要改**的既有行为：

- `readActiveTask` 已按 `own.checkout` 探测 worktree 内目录（`tasks.ts:245-248`）——R2 只需要让 `up` 不再清指针。
- 主仓 `archive` 对 worktree 任务已有守卫「先合流」（`tasks.test.ts:795-807`）。
- `worktree.ts:555` 的 `{ ...read.task, branch }` 在 R1 之后自动保留 extra 字段。

## 2. 模块边界

```
index.ts            工具描述文案（promptGuidelines / description）跟上新语义
  ├── tasks.ts       R1：TaskJson.extra 读写；R3：收养返回文本 + Code root
  ├── pointers.ts    不改接口（checkout 字段语义不变，只是 up 的写入方式变）
  ├── worktree.ts    R2：up 末尾 writeOwnPointer 替代 clearOwnPointer；Next 文案
  ├── context.ts     R2/R4：Code root 行
  └── workspace.ts   新增两个纯函数：codeRootFor(ws, taskDir) / polyrepoCodeRoots(ws, worktreePath)
```

约束沿用：新逻辑不 import pi；写盘走 `writeFileAtomic`；`exec` 注入。

## 3. 数据结构与契约

### 3.1 task.json：已知字段 + extra（R1 / D1）

```ts
export interface TaskJson {
  // …固定 10 字段 + 4 个已知可选字段（line / tier / tier_base / commit_plan），顺序与现状一致
  /** 文件里出现、nonllis 不认识的顶层键；原键名、原顺序（按首次出现）、原值（深拷贝语义：JSON 往返）。 */
  extra?: Record<string, unknown>;
}
```

- `readTaskJson`：遍历 `Object.keys(parsed)`，不在已知集合里的键按出现顺序塞进 `extra`。值为 `undefined` 的键跳过（JSON 不可能有）；嵌套对象原样保留。
- `writeTaskJson`：`ordered` 构造完后，若 `extra` 非空，按 `Object.keys(extra)` 顺序逐键 `ordered[key] = extra[key]`，再 `JSON.stringify`。**不排序**：顺序是项目脚本的事。
- 已知键里**值为 undefined** 的仍不写（现状），`extra` 里也不可能出现已知键（read 时已排除）。
- `readTaskJson` 返回值增加 `extra` 字段后，所有 `{ ...read.task, … }` 展开（`worktree.ts:555`）与 `writeTaskJson(join(dir), read.task)`（`tasks.ts:891/914/968/1227`）零改动即正确。
- 字节稳定性：无 extra 的 task.json，`readTaskJson → writeTaskJson` 往返输出与现在**逐字节一致**（既有快照是护栏）。

### 3.2 指针与 `up`（R2 / D2）

`up` 成功路径末尾（`worktree.ts:465`）：

```ts
// 旧：clearOwnPointer(ws, name)
// 新：
writeOwnPointer(ws, name, plan.branch, relativeCheckout(ws.repoRoot, plan.path));
```

- `writeOwnPointer` 的 `checkoutOverride` 参数已存在（收养路径在用），不需要改签名。
- 效果：`readActiveTask` 走 `own.checkout` 候选 → 命中 `<repoRoot>/../non-erp-wt/<slug>/.nonllis/tasks/<name>` → `stale:false`，`dir` 在 worktree 内。
- `checkoutRelPath(ws)` 仍是 `.`（会话 cwd 在主仓），`own.checkout` 是 `../non-erp-wt/<slug>`——两者不等，这正是「任务根 ≠ 会话 cwd」的表达。
- `Next:` 文案改为：`Code root: <abs>` + 「本会话 cwd 仍在主 checkout；文件操作用绝对路径、git 用 -C；想要独立上下文可选 cd <wt> && pi」。
- 镜像 `active-task` 仍写任务名（`writeOwnPointer` 内部行为不变）——其他新会话回退镜像时按 `readActiveTask` 的 legacy 路径探测，目录不在主仓 → `sharedElsewhere=true`（本会话持有）→ 只在本会话视角 no_task，不动镜像。**现有逻辑，无需改。**

### 3.3 `start` 收养返回文本（R3 / D3）

`tasks.ts:899-931` 收养分支：`located.checkout !== checkoutRelPath(ws)` 时追加两行：

```
Code root: <join(ws.repoRoot, located.checkout)>
Note: this session's cwd is <ws.checkoutRoot}; use absolute paths under Code root for file tools and `git -C <Code root>` for git. Opening a separate session there is optional.
```

不加守卫（D3）。`status` 的 doctor 矩阵不动。

### 3.4 注入 `Code root:` 行（R2 / R4 / D4）

位置：`Task:` 行之后、`Tier:` 行之前（紧贴任务身份，`Others:` 之前）。

**单仓**（`ws.repos === undefined`）：当 `taskDirPath` 不在 `ws.checkoutRoot` 之下（即 `taskCheckoutRel !== null`，`context.ts:165-169` 已算出）：

```
Code root: <join(ws.repoRoot, taskCheckoutRel)>
```

**polyrepo**（`ws.repos !== undefined`）：当 `read.task.extra?.worktree_path` 是非空字符串时：

```
Code root: backend=<纪律根>/<worktree_path>/backend, frontend=<纪律根>/<worktree_path>/frontend
```

按 `ws.repos`（manifest 顺序）；路径用 `resolve(ws.checkoutRoot, worktree_path, manifest 里该仓的 path)`，`worktree_path` 含 `..` 或绝对路径时不出现该行（与 `safeCheckout` 同口径：不信任盘上文件的绝对路径）。

**不出现的情形**（注入字节与现在一致）：单仓任务在会话 cwd 所在 checkout；polyrepo 无 `worktree_path` / 为 null / 空串。既有 `回归锚点：无 repos / line 字段 + 单对象 gitInfo → 与既有完整快照逐字相同` 用例（`context.test.ts:492`）是护栏。

### 3.5 `before-dev` / `update-spec` / `check` 的口径（R4 / R6）

- `skills/nonllis-before-dev/SKILL.md:68`：改为「注入有 `Code root:` 行 → 原样写进 worker 的 task（`Code root: <对应仓的绝对路径>`）；没有该行 → 按旧规则（线目录 / 主检出回退）推」。不再要求主会话手工拼路径。
- `skills/nonllis-before-dev/SKILL.md:66/70/72`：worktree 判据从「`Checkout:` 行不是 main」改为「`Task:` 行带 `(in worktree …)` 或注入有 `Code root:`」；`up` 不再清本会话指针的描述同步。
- **spec 路径口径（R6）**：
  - 单仓（含 worktree）：spec 是分支作用域（`spec/worktree.md` 分层表：`spec/` 随分支）。注入有 `Code root:` 行时，读/写 spec 用绝对路径 `<Code root>/.nonllis/spec/...`；无该行时原文不变（相对 cwd 写法）。
  - polyrepo：spec 恒在纪律根 `.nonllis/spec/{shared,lines/<line>}`（`workflow.local.md`：`.nonllis/` 永不进成员仓），不随任务树移动；`Code root:` 只是成员仓代码落点。
  - 涉及位置：`skills/nonllis-before-dev/SKILL.md:22`（路由）、`skills/nonllis-update-spec/SKILL.md:22`（写入点）、`skills/nonllis-check/SKILL.md:52`（Quality Check 读路径）——三处同一口径，各加一句「注入有 `Code root:` 时用绝对路径」。

## 4. 数据流

```
up (主仓会话)
  hook 建 worktree → rename 任务目录 → task.json.branch
  → writeOwnPointer(ws, name, branch, "../non-erp-wt/<slug>")      [R2]
  → text: Code root + 可选新会话提示                               [R2]

每轮注入 (主仓会话, 同一会话)
  readOwnPointer → checkout="../non-erp-wt/<slug>"
  readActiveTask → candidates 含 join(repoRoot, checkout)/tasks/<name> → hit
  buildStateSection → Task: … (in worktree ../non-erp-wt/<slug>)
                   → Code root: /abs/non-erp-wt/<slug>              [R2]
  before-dev → worker task 带 Code root 绝对路径                     [R4]

worker (cwd 可任意) 用绝对路径改 worktree 内文件 → git -C <wt> 提交（带 Task: 行）

merge (主仓会话) → 任务目录随分支回主仓 → writeOwnPointer(…, ".")    [现状]
archive/journal (主仓会话) → 读 task.json 保留 extra                 [R1]
```

polyrepo（biohub）：

```
twt.sh open → task.json 写 worktree_path/base_branch/meta.twt
start (收养) → readTaskJson 保留 extra → writeTaskJson 写回 extra   [R1]
每轮注入 → Code root: backend=…, frontend=…                        [R4]
before-dev → worker task 带 Code root                              [R4]
archive → extra 随任务目录进 archive/                              [R1]
twt.sh merge → 读 meta.twt.line ✓
```

## 5. 兼容性

| 对象 | 影响 |
|---|---|
| 旧 task.json（无 extra） | 读写往返字节不变 |
| 旧指针文件（4 字段） | 格式不变；`checkout` 允许 `..` 已是现状 |
| `up` 后新开会话的旧流程 | 仍可用：新会话 `session_start` 以 worktree 为 `checkoutRoot`，`readOwnPointer` 走镜像 → `readActiveTask` 命中；不影响 |
| `nonllis_worktree status` 的 `pointers:` 段 | 主仓会话会显示 `→ <task> @ ../non-erp-wt/<slug> (this session)`，与实际一致 |
| polyrepo 既有注入 | 无 `worktree_path` 时字节不变 |
| `test/spec.test.ts` 锚点 | spec/worktree.md 新增节，`max-lines: 160` 需复核 |

## 6. 关键取舍

- **不切 cwd**（D2 的前提）：pi 会话 cwd 不可变（`agent-session.js:226`、`agent-session-runtime.js:174/182`），`newSession` 也不接受目标 cwd。任何「在一个会话里切 cwd」的方案都不存在；nonllis 做的是把「代码在哪」显式化。
- **只提示不拦**（D3）：内置工具落点无法由扩展拦截；可见性 + `archive` 的 commit 核对是能达到的最强约束。
- **extra 原样透传 vs 白名单**（D1）：白名单会让 nonllis 与每个项目的脚本耦合；透传的代价只是 `readTaskJson` 多一个分支。
- **`Code root` 放 `Task:` 行之后**：紧贴任务身份，模型读 `Task:` 时立刻看到代码根；放 `Others:` 之后会被忽略。
- **polyrepo 不实现 `twt.sh` 等价物**（R4 范围）：任务树由项目脚本管，nonllis 只读 `worktree_path`；`nonllis_worktree` 继续拒绝 polyrepo。

## 7. 测试策略

- `tasks.test.ts`：R1 往返字节（有/无 extra）；R3 收养文本含 `Code root:`。
- `worktree.test.ts`（真 git 夹具）：`up` 后 `readOwnPointer` 指向 worktree、`readActiveTask` 非 stale。
- `context.test.ts`：单仓 worktree `Code root:` 行；polyrepo `worktree_path` 有/无；既有快照不变。
- biohub 止血验证（手工）：拿一个带 `worktree_path` 的 task.json，经 `start` 收养后 `jq .meta.twt.line` 仍在。
- non-erp 现场（D5）：单会话 `up → start → worker 绝对路径改一处 → merge`。
