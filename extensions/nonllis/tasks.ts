/**
 * tasks.ts — 任务系统：`nonllis_task` 工具的七个 action、task.json 读写、
 * prd.md start 门禁校验、active-task 指针、归档。
 *
 * 设计（design.md §2 / §3.5 / §9）：
 * - 数据就是普通文件：task.json（8 字段、字段顺序固定）、prd.md、RUNTIME/active-task 指针。
 * - 工具提供的是"校验 + 原子写"，不是唯一入口——模型也能直接改文件。
 * - 所有写盘走 tmp 文件 + rename 原子替换（继承 Trellis filesystem-safety 原则），
 *   避免"写一半崩了留下半个 JSON"。
 * - 错误一律返回 { ok: false }，由 index.ts 映射为 isError 结果；本模块不抛异常。
 * - 所有 I/O 显式注入 root / packageRoot / exec，便于 vitest 用临时目录测试。
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { readMetadataText, writeFileAtomic } from "./atomic.ts";
import { checkedPath, withCloseLock } from "./close-files.ts";
import { branch, classifyTaskCommits, dirtyCount, taskCommitsFor, taskCommitsForAll, type TaskCommit } from "./git.ts";
import type { ExecFn } from "./git.ts";
import {
  clearOwnPointer,
  clearPointersForTask,
  fillPointerLine,
  readAllPointers,
  readSessionPointer,
  readLegacyPointer,
  readOwnPointer,
  writeLegacyPointer,
  writeOwnPointer,
  type LiveSessionPointer,
} from "./pointers.ts";
import { isValidTaskName } from "./task-name.ts";
import {
  isTier,
  parseTierDeclaration,
  resolveTier,
  tierRank,
  type Tier,
} from "./tier.ts";
import { loadReposConfig } from "./repos-config.ts";
import { safeRelativePath } from "./provision.ts";
import { hostWorkflow, workflowTier } from "./workflow.ts";
import { ompCommitRule } from "../../delegate/skills.mjs";
import type { Capabilities } from "./capabilities.ts";
import type { DelegateMode } from "../../delegate/toggle.ts";
import {
  canonicalPath,
  checkoutRelPath,
  checkoutStamp,
  isValidLineName,
  listWorktrees,
  projectWorktrees,
  relativeCheckout,
  repoLevelActionError,
  taskTreeRepos,
  worktreeListOf,
  type Workspace,
} from "./workspace.ts";

/** 项目内相对路径常量（design.md §2）。 */
export const NONLLIS_DIR = ".nonllis";
export const TASKS_DIR = `${NONLLIS_DIR}/tasks`;

// 这两个符号的实现在叶模块里（避免 tasks ↔ pointers 循环 import），保持从本模块导出以兼容既有调用方
export { writeFileAtomic };
export { isValidTaskName };

/** 任务状态枚举；其他值视为 task.json 损坏。 */
export type TaskStatus = "planning" | "in_progress" | "completed";

/** task.json 的固定字段（design.md §2，字段顺序即写盘顺序）；`line` / `tier` / `tier_base` 为可选。 */
export interface TaskJson {
  name: string;
  title: string;
  status: TaskStatus;
  created_at: string; // YYYY-MM-DD，本地日期
  completed_at: string | null;
  branch: string | null;
  parent: string | null;
  notes: string;
  /** 客户线名（polyrepo 有线时写；单仓不写，避免 task.json 字节变化）。 */
  line?: string;
  /**
   * 任务档位（trivial / normal / large）。start 时写入；旧 task.json 无此字段 →
   * 读取方一律等价 normal（不迁移、不报错）。见 tier.ts。
   */
  tier?: Tier;
  /** start 时定下的档位基线；「只能升不能降」的兜底参照，archive 校验用。 */
  tier_base?: Tier;
  /**
   * task.json 里 nonllis 不认识的顶层键（原键名、原顺序、原值）。
   * 项目脚本（如任务树脚本写 worktree_path / meta）的字段：读时收集、写时原样写回，
   * 否则 nonllis 的一次写盘（start 收养 / finish / archive）会把它们抹掉。
   * 无额外键时不设本字段，旧 task.json 写盘字节不变。
   */
  extra?: Record<string, unknown>;
}

/** task.json 的已知顶层键；readTaskJson 收集 extra 时排除，写盘顺序由 writeTaskJson 固定。 */
const KNOWN_TASK_KEYS = new Set([
  "name",
  "title",
  "status",
  "created_at",
  "completed_at",
  "branch",
  "parent",
  "notes",
  "line",
  "tier",
  "tier_base",
]);

/** 七个 action。 */
export type TaskAction = "create" | "start" | "finish" | "archive" | "list" | "current" | "status";

/** 工具执行结果；ok=false 时 index.ts 返回 isError 结果。 */
export type ActionResult = { ok: true; text: string } | { ok: false; error: string };

/** 读 task.json 的结果；ok=false 表示文件缺失 / JSON 损坏 / status 非法。 */
export type ReadResult = { ok: true; task: TaskJson } | { ok: false; problem: string };

// ---------------------------------------------------------------------------
// 基础读写（原子替换）
// ---------------------------------------------------------------------------

/** 本地日期 YYYY-MM-DD（用本地时区，不用 UTC）。 */
export function localDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 按 design 固定字段顺序与格式（2 空格缩进 + 尾随换行）原子写 task.json。 */
export function writeTaskJson(file: string, task: TaskJson): void {
  writeFileAtomic(file, serializeTask(task));
}

/** 预先计算归档元数据的精确字节，重试时据此区分已写入与外部修改。 */
export function serializeTask(task: TaskJson): string {
  // 用显式字面量重建对象，保证字段顺序与 design.md §2 一致（JSON.stringify 保留插入顺序）
  // line 是可选字段：单仓（line===undefined）时一个字节都不多写，保证既有 task.json 不变；
  // polyrepo 有线时它排在 notes 之后，写盘顺序稳定。
  const ordered: Record<string, unknown> = {
    name: task.name,
    title: task.title,
    status: task.status,
    created_at: task.created_at,
    completed_at: task.completed_at,
    branch: task.branch,
    parent: task.parent,
    notes: task.notes,
    ...(task.line !== undefined ? { line: task.line } : {}),
    // 档位可选：未 start 的新任务 / 旧 task.json 一个字节都不多写，
    // 一旦写入就紧跟 line，写盘顺序稳定。
    ...(task.tier !== undefined ? { tier: task.tier } : {}),
    ...(task.tier_base !== undefined ? { tier_base: task.tier_base } : {}),
  };
  // 未知顶层键（项目脚本的字段）按原键名原顺序写回；已知字段永远在它们之前。
  // 不与已知键冲突：readTaskJson 收集时已排除，这里再兜一层防手搓 TaskJson 覆盖固定字段。
  if (task.extra !== undefined) {
    for (const [key, value] of Object.entries(task.extra)) {
      if (!Object.hasOwn(ordered, key)) {
        // defineProperty 而非赋值：key 为 `__proto__` 时赋值会走原型 setter、该键静默丢失。
        Object.defineProperty(ordered, key, { value, enumerable: true, writable: true, configurable: true });
      }
    }
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/**
 * 读 task.json；缺字段按默认值补齐（notes→""，其余 null）。
 * status 不在枚举内 / JSON 解析失败 → 视为损坏（错误矩阵"task.json 损坏"行）。
 */
export function readTaskJson(file: string): ReadResult {
  let raw: string;
  try {
    raw = readMetadataText(file);
  } catch {
    return { ok: false, problem: `cannot read ${file}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, problem: `invalid JSON in ${file}` };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, problem: `${file} is not a JSON object` };
  }
  const obj = parsed as Record<string, unknown>;
  const status = obj.status;
  if (status !== "planning" && status !== "in_progress" && status !== "completed") {
    return { ok: false, problem: `${file}: unknown status ${JSON.stringify(status)}` };
  }
  // 未知顶层键原样收集（按文件里的键顺序）：项目脚本写在 task.json 的字段不能被读一次就丢，
  // 下次 writeTaskJson 要原样写回。空时不设 extra，保持无额外键的 task 对象形状不变。
  // 注：JS 对象会把整数型键按数值升序提前（无法保序）；实际字段名不会是整数。
  const extra: Record<string, unknown> = {};
  let hasExtra = false;
  for (const key of Object.keys(obj)) {
    if (KNOWN_TASK_KEYS.has(key)) {
      continue;
    }
    // defineProperty 而非赋值：key 为 `__proto__` 时赋值会走原型 setter、该键静默丢失。
    Object.defineProperty(extra, key, { value: obj[key], enumerable: true, writable: true, configurable: true });
    hasExtra = true;
  }
  return {
    ok: true,
    task: {
      name: typeof obj.name === "string" ? obj.name : "",
      title: typeof obj.title === "string" ? obj.title : "",
      status,
      created_at: typeof obj.created_at === "string" ? obj.created_at : "",
      completed_at: typeof obj.completed_at === "string" ? obj.completed_at : null,
      branch: typeof obj.branch === "string" ? obj.branch : null,
      parent: typeof obj.parent === "string" ? obj.parent : null,
      notes: typeof obj.notes === "string" ? obj.notes : "",
      // 只有字符串才算有效线名；旧 task.json 没这个字段 → undefined。
      line: typeof obj.line === "string" ? obj.line : undefined,
      // 档位字段：非法值（手改错字 / 未来枚举变更）一律视为缺失 → 读取方等价 normal，
      // 不把看不懂的字符串当档位用。
      tier: isTier(obj.tier) ? obj.tier : undefined,
      tier_base: isTier(obj.tier_base) ? obj.tier_base : undefined,
      ...(hasExtra ? { extra } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// active-task 指针（仓库级 + 会话级，详见 pointers.ts）
// ---------------------------------------------------------------------------

/** 读旧格式指针文件（只是 legacy 镜像；仓库级读写见 pointers.ts）。 */
export function readPointer(root: string): string | null {
  return readLegacyPointer(root);
}

/** 写 / 清旧格式指针文件。name 为 null 表示删除。 */
export function writePointer(root: string, name: string | null): void {
  writeLegacyPointer(root, name);
}

/** readActiveTask 的结果；dir=null 表示目录找不到（stale）。 */
export interface ActiveTask {
  name: string;
  stale: boolean;
  /** stale 的指针是否其实指向别的 checkout 里的活任务（此时不清理共享镜像）。 */
  sharedElsewhere?: boolean;
  /** 任务仍可能存在于其他线，此时不得清理指针或显示另一条线的任务。 */
  conflict?: string;
  /** 指针来源：本会话文件 / repo 镜像 / checkout 本地镜像 */
  source: "session" | "legacy" | "legacy-checkout";
  /** 解析到的任务目录（绝对路径）；stale 时为 null。 */
  dir: string | null;
  /** 指针记录的 checkout 相对路径（legacy 来源为 null）。 */
  checkout: string | null;
  /** 任务实际所在的线目录（平铺为 null；后续 context 可能消费）。 */
  line?: string | null;
}

/**
 * 读本会话 active 指针并处理 stale：目录在本 checkout 与指针记录的 checkout 都找不到
 * → 返回 stale=true。仅显式操作可清本会话指针，状态注入只读（design.md §9）。
 *
 * worktree 支持：任务目录可能只存在于 worktree（指针由那边的会话写入），因此先看本 checkout，
 * 再看指针记录的 checkout——不能因为「主仓里没有这个目录」就把别人的活任务当成 stale。
 */
export function readActiveTask(ws: Workspace, { readOnly = false } = {}): ActiveTask | null {
  const own = readOwnPointer(ws);
  if (own === null || own.task === null) {
    return null;
  }
  // M3：指针内容本身非法（如 `../x`）同样视为 stale——不能拿它去拼路径探测存在性
  if (!isValidTaskName(own.task)) {
    if (!readOnly) clearOwnPointer(ws, own.task);
    return { name: own.task, stale: true, source: own.source, dir: null, checkout: own.checkout, line: null };
  }
  if (ws.inspectionRoots && own.checkout && !ws.inspectionRoots.has(resolve(ws.repoRoot, own.checkout))) {
    return { name: own.task, stale: true, source: own.source, dir: null, checkout: own.checkout, line: null,
      conflict: "Unverified task checkout. Inspect the session pointer." };
  }
  if (ws.line !== undefined && own.source === "session") {
    // 旧 pi 会话允许只读查看原线的唯一任务。当前线或平铺存在同名目录时不能回退。
    // 写入入口始终按真实工作区核验，不使用这条只读兼容路径。
    const fallback = ws.line && own.line && isValidLineName(own.line) && ws.line !== own.line &&
      !taskDirsFor(ws, own.task).some((dir) => existsSync(dir)) &&
      existsSync(join(ws.checkoutRoot, TASKS_DIR, "lines", own.line, own.task));
    const target = resolveTaskTarget(fallback ? { ...ws, line: own.line } : ws, own.task);
    if (!target.ok) {
      return { name: own.task, stale: true, conflict: target.error, source: own.source, dir: null, checkout: own.checkout, line: own.line };
    }
  }
  // 候选序（spec/polyrepo.md §指针契约）：
  // 1) 当前会话的候选根（有线=线目录 → 平铺；未定线=平铺 → 全部线目录）；
  // 2) 指针带 line 且与当前线不同 → 那条线的目录（任务可能在别的线建的）；
  // 3) 既有 worktree 候选：指针记录的 checkout、repoRoot——这两条顺序保持单仓语义不变。
  const candidates: { dir: string; line: string | null }[] = taskRootsFor(ws).map((candidate) => ({
    dir: join(candidate.root, own.task!),
    line: candidate.line,
  }));
  if (typeof own.line === "string" && isValidLineName(own.line) && own.line !== ws.line) {
    candidates.push({
      dir: join(ws.checkoutRoot, TASKS_DIR, "lines", own.line, own.task!),
      line: own.line,
    });
  }
  // 指针明确记录的 checkout 优先于 repoRoot（双副本 anomaly 时以指针为准）
  if (own.checkout !== null && own.checkout !== "." && own.checkout !== checkoutRelPath(ws)) {
    candidates.push({ dir: taskDir(join(ws.repoRoot, own.checkout), own.task!), line: null });
  }
  // 镜像（source=legacy）住在 repoRoot：它的语义等价于 checkout "."
  const mainDir = taskDir(ws.repoRoot, own.task);
  if (!candidates.some((item) => item.dir === mainDir)) {
    candidates.push({ dir: mainDir, line: null });
  }
  const hit = candidates.find((item) => existsSync(item.dir)) ?? null;
  if (hit === null) {
    // 镜像来源且已被别的 checkout 的会话认领 → 只在本 checkout 视为无任务，不动共享镜像
    const sharedElsewhere =
      own.source !== "session" &&
      readAllPointers(ws.repoRoot).some((entry) => entry.pointer.task === own.task);
    if (!readOnly && !sharedElsewhere) {
      clearOwnPointer(ws, own.task);
    }
    return { name: own.task, stale: true, sharedElsewhere, source: own.source, dir: null, checkout: own.checkout, line: null };
  }
  return { name: own.task, stale: false, source: own.source, dir: hit.dir, checkout: own.checkout, line: hit.line };
}

/** 任务目录绝对路径（既有调用方与 worktree.ts 在用，保留不动）。 */
export function taskDir(root: string, name: string): string {
  return join(root, TASKS_DIR, name);
}

/**
 * 任务根候选序（spec/polyrepo.md §任务目录契约）。
 * - 有线（ws.line 是字符串）→ `[<root>/tasks/lines/<line>, <root>/tasks]`：先当前线，再平铺；
 * - 未定线（ws.line === null，polyrepo）→ `[<root>/tasks, <root>/tasks/lines/<l1>, …]`：
 *   平铺第一（create 落点与既有无线行为不变），随后是 tasks/lines/ 下所有线目录
 *   （按名排序，未定线会话可看见并操作所有线的任务）；
 * - 单仓（ws.line === undefined）→ `[<root>/tasks]`，行为逐字节不变。
 *
 * `root` 是绝对路径，`rel` 是相对纪律根的展示路径（不带 `.nonllis/` 前缀），
 * 用于冲突文案 / list anomaly / create 返回文本；`line` 标记该候选对应的线（平铺为 null）。
 */
export function taskRootsFor(ws: Workspace): { root: string; rel: string; line: string | null }[] {
  // TASKS_DIR 是 `.nonllis/tasks`；这里展示路径按契约写 `tasks`（相对 .nonllis/）。
  const tasksRel = "tasks";
  const tasksRoot = join(ws.checkoutRoot, TASKS_DIR);
  if (typeof ws.line === "string") {
    return [
      { root: join(tasksRoot, "lines", ws.line), rel: `${tasksRel}/lines/${ws.line}`, line: ws.line },
      { root: tasksRoot, rel: tasksRel, line: null },
    ];
  }
  // 未定线：线目录追加在平铺之后（候选序即排序序；盘上没有线目录时退化为只有平铺）。
  if (ws.line === null) {
    return [{ root: tasksRoot, rel: tasksRel, line: null }, ...unboundLineRoots(tasksRoot, tasksRel)];
  }
  return [{ root: tasksRoot, rel: tasksRel, line: null }];
}

/**
 * 未定线会话的线候选根：扫 `tasks/lines/` 下一级目录，过线名白名单（与 resolveLine
 * 同一套，防路径穿越）后按名排序——readdirSync 顺序不保证稳定，排序保证同盘两次
 * 构造字节一致。目录不存在 / 读失败 → 空数组（无线任务的项目里 tasks/lines/ 本就不存在）。
 */
function unboundLineRoots(
  tasksRoot: string,
  tasksRel: string,
): { root: string; rel: string; line: string }[] {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(join(tasksRoot, "lines"), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && isValidLineName(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({ root: join(tasksRoot, "lines", name), rel: `${tasksRel}/lines/${name}`, line: name }));
}

/** 按 taskRootsFor 的候选序映射出某个任务名的全部目录（调用方按序取第一个存在的）。 */
export function taskDirsFor(ws: Workspace, name: string): string[] {
  return taskRootsFor(ws).map((candidate) => join(candidate.root, name));
}

/**
 * doctor 的指针目标存在性检查（替换旧的单仓拼法）。
 *
 * 旧实现用 `taskDir(join(ws.repoRoot, pointer.checkout), task)` 单仓拼法找任务目录，
 * 不看 `pointer.line`：polyrepo 有线会话写的指针（`line:"hy"`、任务在
 * `tasks/lines/hy/<name>`）会被误报 `pointer target missing`。
 *
 * polyrepo（`ws.repos !== undefined`）按候选序找，任一存在即算命中：
 * 1. 指针记录的线（`tasks/lines/<line>/<task>`）——指针自己声明了归属线，最可信；
 * 2. `taskDirsFor` 的候选根（当前会话的候选根：线目录+平铺 / 未定线时平铺+全部线目录）
 *    ——指针没带 line / 带别的线时兜住；
 * 3. 旧单仓拼法（repoRoot + checkout）——兼容改造前的旧指针文件。
 *
 * 单仓（`ws.repos === undefined`）走原拼法，行为逐字节不变（旧指针 line 为 null，
 * 候选 2 在单仓下就是平铺根，与原拼法等价，但为保守起见单仓根本不进候选序）。
 */
function pointerTargetExists(ws: Workspace, pointer: LiveSessionPointer): boolean {
  // LiveSessionPointer 保证 task 非 null（doctor 只遍历活指针）
  const task: string = pointer.task;
  if (ws.repos === undefined) {
    // 单仓：沿用既有拼法，输出与行为都不变
    return existsSync(taskDir(join(ws.repoRoot, pointer.checkout), task));
  }
  const candidates: string[] = [];
  if (typeof pointer.line === "string") {
    candidates.push(join(ws.checkoutRoot, TASKS_DIR, "lines", pointer.line, task));
  }
  candidates.push(...taskDirsFor(ws, task));
  candidates.push(taskDir(join(ws.repoRoot, pointer.checkout), task));
  return candidates.some((dir) => existsSync(dir));
}

/**
 * findTaskDir 的命中结果：
 * - 唯一命中：目录与展示路径；`unreadable: true` 表示目录在但 task.json 读不了，
 *   调用方随后 readTaskJson 失败会自然产出既有 `Cannot <action> <name>: <problem>` 文案；
 * - 双份命中：两条展示路径（conflict）。不可读那份的 rel 会带 ` (task.json unreadable)` 标注，
 *   但 duplicateTaskError 拼契约文案前会把它剥掉，标注只留在返回给调用方的结构里。
 */
type FindTaskDirResult = { dir: string; rel: string; unreadable?: true } | { conflict: string[] } | null;

/** 契约文案里的 rel 不带可读性标注；剥掉它，保持 `exists in both …` 逐字不变。 */
function stripUnreadableTag(rel: string): string {
  return rel.replace(/ \(task\.json unreadable\)$/, "");
}

/**
 * 在所有候选根里按序找任务目录。存在判据是**目录存在**（existsSync），不是 task.json 可读：
 * `list`（collectWorkspaceTasks）按目录名判重，目录在就计入并报 anomaly；如果这里只认
 * 「task.json 可读」，就会出现「一处目录在但 task.json 损坏、另一处正常」时工具静默操作
 * 正常那份、list 却报冲突的口径矛盾——违背 spec「不静默取其一」。所以两处目录都在
 * → 无论可读性一律交 conflict 给调用方拒绝。
 */
function findTaskDir(ws: Workspace, name: string): FindTaskDirResult {
  const found: { dir: string; rel: string; unreadable: boolean }[] = [];
  for (const candidate of taskRootsFor(ws)) {
    const dir = join(candidate.root, name);
    if (!existsSync(dir)) {
      continue;
    }
    const read = readTaskJson(join(dir, "task.json"));
    // 不可读的那份在 rel 后追加标注，供调用方结构里辨识；契约文案侧由 stripUnreadableTag 剥离
    found.push({
      dir,
      rel: `${candidate.rel}/${name}${read.ok ? "" : " (task.json unreadable)"}`,
      unreadable: !read.ok,
    });
  }
  if (found.length === 0) {
    return null;
  }
  if (found.length > 1) {
    return { conflict: found.map((item) => item.rel) };
  }
  const hit = found[0];
  return hit.unreadable ? { dir: hit.dir, rel: hit.rel, unreadable: true } : { dir: hit.dir, rel: hit.rel };
}

/** 活动目录和归档目录都可能跨线同名。工作树和日志必须先确定唯一对象，再读状态或写盘。 */
export function resolveTaskTarget(ws: Workspace, name: string, includeArchive = false):
  | { ok: true; dir: string | null; line: string | null; archived: boolean }
  | { ok: false; error: string } {
  if (!isValidTaskName(name)) return { ok: false, error: "invalid task name" };
  const found = findTaskDir(ws, name);
  if (found && "conflict" in found) {
    return { ok: false, error: duplicateTaskError(name, found.conflict.map(stripUnreadableTag)) };
  }
  let dir = found?.dir ?? null;
  if (dir === null && includeArchive) {
    const archive = join(ws.checkoutRoot, TASKS_DIR, "archive");
    if (existsSync(archive)) {
      try {
        for (const month of readdirSync(archive).sort().reverse()) {
          const candidate = join(archive, month, name);
          if (existsSync(candidate)) {
            dir = candidate;
            break;
          }
        }
      } catch {
        return { ok: false, error: `Cannot read task archive: ${archive}` };
      }
    }
  }
  const archived = dir !== null && !found;
  if (ws.line === undefined) return { ok: true, dir, archived, line: null };
  // 归档回退也必须核验原指针，避免失效指针借用其他线的同名归档。
  const pointer = readSessionPointer(ws.repoRoot, ws.sessionKey);
  const owned = pointer?.task === name ? pointer : null;
  const read = dir ? readTaskJson(join(dir, "task.json")) : null;
  const recorded = read?.ok ? read.task.line : undefined;
  const directoryLine = dir ? taskDirectoryLine(ws, dir) : null;
  const line = directoryLine ?? recorded ?? null;
  const lines = [ws.line, owned?.line, directoryLine, recorded].filter((value): value is string => value != null);
  if (lines.some((value) => !isValidLineName(value)) || new Set(lines).size > 1) {
    return { ok: false, error: `Customer line mismatch for ${name}. Check the session, pointer, task directory and task.json.` };
  }
  if (owned && !owned.line && ws.line && hasOtherTaskDirectory(ws, name, dir)) {
    return { ok: false, error: `Ambiguous legacy pointer for ${name}. Resolve its line before proceeding.` };
  }
  return { ok: true, dir, archived, line };
}

/** 旧指针没有线字段，不能仅凭当前环境断定同名目录里哪一个属于它。 */
function hasOtherTaskDirectory(ws: Workspace, name: string, dir: string | null): boolean {
  return taskRootsFor({ ...ws, line: null }).some(({ root }) => {
    const candidate = join(root, name);
    return candidate !== dir && existsSync(candidate);
  });
}

/** 旧任务可能没有 line 字段，只有带线目录能证明它属于哪条线。 */
function taskDirectoryLine(ws: Workspace, dir: string): string | null {
  const parts = relative(join(ws.checkoutRoot, TASKS_DIR, "lines"), dir).split(sep);
  return parts.length === 2 && isValidLineName(parts[0]) ? parts[0] : null;
}

/**
 * cwd 相对纪律根的 posix 路径（指针里的 cwd 字段用）。
 * ws.cwd 本身是 canonicalPath 产出的绝对路径；这里算它相对 checkoutRoot 的路径，
 * 落在纪律根之外（rel 以 `..` 开头）或恰好等于纪律根时都返回 null——
 * 指针不能携带纪律根之外的路径，否则跨仓会话会据此拼出目录穿越。
 */
function relCwd(ws: Workspace): string | null {
  if (ws.cwd === undefined) {
    return null;
  }
  const rel = relative(ws.checkoutRoot, ws.cwd);
  if (rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) {
    return null;
  }
  return rel.split("\\").join("/");
}

// ---------------------------------------------------------------------------
// prd.md 模板与 start 门禁校验
// ---------------------------------------------------------------------------

/** 读 package 内置的 prd.md 模板；模板缺失视为 package 损坏，返回 null。 */
function loadPrdTemplate(packageRoot: string): string | null {
  try {
    return readFileSync(join(packageRoot, "templates", "prd.md"), "utf8");
  } catch {
    return null;
  }
}

/** 匹配模板占位行：`- `、`- [ ] ` 这种"只有壳"的列表项。 */
function isPlaceholderItem(line: string): boolean {
  return /^-\s*$/.test(line.trim()) || /^-\s*\[\s?\]\s*$/.test(line.trim());
}

/**
 * 统计某个 `## <标题>` 节下的"真实"列表项（`- ` 开头且后面有字，占位壳不算）。
 * design.md §2：start 门禁要求 Requirements 与 Acceptance Criteria 各至少一条。
 */
function countRealItems(text: string, heading: string): number {
  // 定位到目标节：从 `## <heading>` 行之后，到下一个 `## ` 行或文末
  const headingRe = new RegExp(`^##\\s+${heading}\\s*$`, "m");
  const match = headingRe.exec(text);
  if (match === null) {
    return 0;
  }
  const rest = text.slice(match.index + match[0].length);
  const nextHeading = /^##\s/m.exec(rest);
  const body = nextHeading === null ? rest : rest.slice(0, nextHeading.index);
  return body
    .split("\n")
    .filter((line) => /^-\s/.test(line.trim()) && !isPlaceholderItem(line))
    .length;
}

/** start 门禁校验结果。 */
export type PrdValidation = { ok: true } | { ok: false; problems: string[] };

/**
 * 校验 prd.md 非模板空壳（design.md §2）：
 * `## Requirements` 与 `## Acceptance Criteria` 下各至少一条非空、非占位的列表项。
 */
export function validatePrd(text: string): PrdValidation {
  const problems: string[] = [];
  if (countRealItems(text, "Requirements") === 0) {
    problems.push('Requirements: no non-placeholder list item under "## Requirements"');
  }
  if (countRealItems(text, "Acceptance Criteria") === 0) {
    problems.push('Acceptance Criteria: no non-placeholder list item under "## Acceptance Criteria"');
  }
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

// ---------------------------------------------------------------------------
// create 的目录名生成
// ---------------------------------------------------------------------------

/** title → slug：小写、非 [a-z0-9] 折叠为 `-`、去首尾 `-`、截断 40 字符；全被滤掉则用 "task"。 */
function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug === "" ? "task" : slug;
}

/**
 * 显式 slug 去掉开头的日期前缀，返回「真正要当 slug 的部分」。
 * - 未传 / 空白 → null（调用方走 title 派生）。
 * - 剥掉**所有**连续的 `MM-DD-`：模型把旧目录名（甚至是双前缀的事故产物 `12-12-12-12-foo`）
 *   原样当 slug 传进来时，都不能再拼出前缀。只剥一层的话 `12-12-12-12-foo` 还会变成 `12-12-12-12-foo`。
 * - 前缀组以 `-` 或结尾收口（`(?:-|$)`），所以 `12-12` 也算前缀（剥完为空），而 `12-12foo` / `12-123-foo`
 *   这种不是 `MM-DD` 形态的整体保留，不会被咬掉半截。
 * - 剥完为空（`"12-12-"`、`"12-12"`）→ 同样视为未传：slug 是「目录名减去前缀」，剥完什么都不剩
 *   就等于没给 slug，回退 title 派生，而不是拿 `task` 当目录名。
 */
function stripDatePrefix(slug: string | undefined): string | null {
  const trimmed = slug?.trim();
  if (trimmed === undefined || trimmed === "") {
    return null;
  }
  const stripped = trimmed.replace(/^(?:\d{2}-\d{2}(?:-|$))+/, "");
  return stripped === "" ? null : stripped;
}

/**
 * 生成 `MM-DD-slug` 目录名（`docs/design.md §2`）。
 * - slug 参数优先；否则由 title 生成。
 * - 显式 slug 已带 `MM-DD-` 前缀时先剥掉再拼当天日期（`stripDatePrefix`）：slug 是「目录名减去前缀」的语义，
 *   前缀属于工具（取创建日）。否则模型按目录名惯例传 `12-12-foo` 会得到 `12-12-12-12-foo`。
 *   title 路径不剥——title 是自然语言，`12-12 修一下` 里的日期是信息不是误传。
 * - 目录已存在：显式 slug → 报错（用户明确指定了名字，撞名应让他知道）；
 *   title 派生 slug → 追加 -2、-3 自动去重。
 * - polyrepo（ws.line !== undefined）：在所有候选根里查重，且跳过 tasks/ 下名为 `lines`
 *   的一级目录（它是各线任务的容器，不是任务名，design.md §8.1）。
 *   单仓（ws.line === undefined）：只看 tasks/，且不跳过 `lines`——万一真有个任务叫 lines。
 */
function buildDirName(
  ws: Workspace,
  title: string,
  slug: string | undefined,
): { name: string } | { conflict: string } {
  const explicit = stripDatePrefix(slug);
  const base = explicit !== null ? slugify(explicit) : slugify(title);
  const prefix = localDate().slice(5); // "MM-DD"
  // 查重看的是各候选根下的目录名（create 只写第一个候选，但查重要覆盖线目录 + 平铺）。
  const roots = taskRootsFor(ws).map((candidate) => candidate.root);
  const exists = (name: string) => {
    // 单仓下 `lines` 可能是真任务名；polyrepo 下它是容器，不能当成撞名。
    if (name === "lines" && ws.line !== undefined) {
      return false;
    }
    return roots.some((root) => existsSync(join(root, name)));
  };

  if (explicit !== null && exists(`${prefix}-${base}`)) {
    return { conflict: `${prefix}-${base}` };
  }
  let candidate = `${prefix}-${base}`;
  let n = 2;
  while (exists(candidate)) {
    candidate = `${prefix}-${base}-${n}`;
    n += 1;
  }
  return { name: candidate };
}

// ---------------------------------------------------------------------------
// 六个 action
// ---------------------------------------------------------------------------

/** 汇总校验后的参数形状（index.ts 的工具 schema 保证必填项已过验证）。 */
export interface TaskActionParams {
  action: TaskAction;
  title?: string;
  name?: string;
  slug?: string;
  parent?: string;
  /** create / start 可选：档位（trivial / normal / large）。非法值直接报错，不猜。 */
  tier?: string;
}

/** 只对一次启动有效，避免跨任务重用上次的目录或分支判断。 */
export type StartCheck = (dir: string, task: TaskJson) => boolean;

/** 来自宿主的当前设置和回执观察器，不接受模型传参。 */
export interface StartView {
  host?: Capabilities["host"];
  delegation?: DelegateMode;
  skillPrefix?: string;
  /** 启动回执沿用写入前的检出身份，防止重新取快照时漏掉刚发生的切换。 */
  onCheckout?: (changed: StartCheck) => void;
}

/**
 * 执行一个 nonllis_task action。
 *
 * @param ws          工作区视图（checkout 根 + 主 checkout 根 + sessionKey）
 * @param packageRoot package 根（读模板与内置工作流）
 * @param view        宿主派发模式和技能前缀，仅影响 create 和 start 提示
 * @param exec        git 查询用的 exec 函数（运行时传 pi.exec）
 */
export async function runTaskAction(
  params: TaskActionParams,
  ws: Workspace,
  packageRoot: string,
  exec: ExecFn,
  view: StartView = {},
): Promise<ActionResult> {
  // M3：入口统一校验任务目录名，含路径分隔符 / `..` 的名字直接拒绝，
  // 不给 start/finish/archive/current 任何拼出 tasks/ 目录之外路径的机会
  if (params.name !== undefined && !isValidTaskName(params.name)) {
    return { ok: false, error: "invalid task name" };
  }
  // 工具可显式指定与当前指针不同的任务。先核对目标，拒绝路径不得修改旧指针。
  if (ws.repos && ["start", "finish", "archive"].includes(params.action)) {
    const name = params.name ?? readOwnPointer(ws)?.task;
    if (name) {
      const target = resolveTaskTarget(ws, name);
      if (!target.ok) return target;
    }
  }
  switch (params.action) {
    case "create":
      return actionCreate(params, ws, packageRoot, view.skillPrefix);
    case "start":
      return actionStart(params, ws, exec, packageRoot, view);
    case "finish":
      return actionFinish(params, ws);
    case "archive":
      if (ws.isWorktree) return actionArchive(params, ws, exec);
      return withCloseLock(ws.checkoutRoot, () => actionArchive(params, ws, exec), true)
        .catch(error => ({ ok: false as const, error: String(error) }));
    case "list":
      return actionList(ws, exec);
    case "current":
      return actionCurrent(ws);
    case "status":
      return actionStatus(ws, exec);
  }
}

/**
 * 定位任务目录：本 checkout → 主 checkout → 各 linked worktree。
 * worktree 支持的关键：任务工件在分支上，主仓会话也需要能看见 worktree 里的任务目录。
 * 返回的 checkout 是相对 repoRoot 的路径（主 checkout 为 `.`）。
 */
export async function locateTaskDir(
  ws: Workspace,
  exec: ExecFn,
  name: string,
  start?: { held: string | null },
): Promise<{ dir: string; checkout: string; branch: string | null; conflict?: string[] } | null> {
  // here 候选改用 findTaskDir：按线 → 平铺探，双份或任一份目录存在时都可能拿 conflict，
  // 由调用方（start / archive）决定是否拒绝；readActiveTask 那边的双份口径是取第一个不报错。
  const here = findTaskDir(ws, name);
  if (here !== null) {
    if ("conflict" in here) {
      // conflict 的 rel 可能带 (task.json unreadable) 标注；契约文案必须逐字，剥掉再拼
      return {
        dir: taskDirsFor(ws, name)[0],
        checkout: checkoutRelPath(ws),
        branch: null,
        conflict: here.conflict.map(stripUnreadableTag),
      };
    }
    // 目录在但 task.json 不可读：把目录给出去，调用方 readTaskJson 失败时走既有
    // `Cannot start/finish/archive <name>: <problem>` 文案，无需特判
    return { dir: here.dir, checkout: checkoutRelPath(ws), branch: null };
  }
  const mainDir = taskDir(ws.repoRoot, name);
  // 启动必须拿到目标自己的分支。主检出也是远端目标，不能用当前关联检出的分支代替。
  if (!start && ws.isWorktree && existsSync(mainDir)) {
    return { dir: mainDir, checkout: ".", branch: null };
  }
  const matches = [];
  for (const entry of await listWorktrees(exec, ws)) {
    if (resolve(entry.path) === resolve(ws.checkoutRoot)) {
      continue;
    }
    const dir = taskDir(entry.path, name);
    if (existsSync(dir)) {
      const match = { dir, checkout: relativeCheckout(ws.repoRoot, entry.path), branch: entry.branch };
      // 同名任务可能存在于不同的关联检出。幂等启动只认本会话持有的目录，不依赖 Git 输出顺序。
      if (!start || start.held === dir) return match;
      matches.push(match);
    }
  }
  if (matches.length > 1) return { ...matches[0], conflict: matches.map(item => item.dir) };
  return matches[0] ?? null;
}

/** `params.tier` 的校验：缺省 / 空串视为未传；非法值报错并列出合法值（不猜）。 */
function requestedTier(
  raw: string | undefined,
): { ok: true; tier: Tier | undefined } | { ok: false; error: string } {
  if (raw === undefined || raw.trim() === "") {
    return { ok: true, tier: undefined };
  }
  const value = raw.trim();
  if (!isTier(value)) {
    return { ok: false, error: `Unknown tier "${raw}". Valid tiers: trivial, normal, large.` };
  }
  return { ok: true, tier: value };
}

/** 启动和只读查询共用同一目录边界。Git 等待期间可能发生文件替换，内容相同不代表归属相同。 */
export function taskPathWarning(root: string, path: string): string | undefined {
  const dir = relative(root, path).split(sep).join("/");
  try {
    for (const file of ["task.json", "prd.md", "design.md"]) {
      const name = checkedPath(root, dir + "/" + file);
      const stat = lstatSync(name, { throwIfNoEntry: false });
      if (stat && stat.nlink !== 1) return "Verify task directory and document paths before inspection.";
    }
  } catch {
    return "Verify task directory and document paths before inspection.";
  }
}

/** 合流后任务可能只在新检出。必须明确观察到另一目录不存在，悬空链接和无权访问不算。 */
export function taskDirectoryAbsent(root: string, name: string): boolean {
  try {
    return !lstatSync(checkedPath(root, TASKS_DIR + "/" + name, true), { throwIfNoEntry: false });
  } catch { return false; }
}

/** 读文本文件；不存在 / 不可读 → null（档位推断只需要「有没声明」）。 */
function readTextOrNull(file: string): string | null {
  try {
    return readMetadataText(file);
  } catch {
    return null;
  }
}

function actionCreate(
  params: TaskActionParams,
  ws: Workspace,
  packageRoot: string,
  skillPrefix = "/",
): ActionResult {
  // 目录建在第一个候选根：有线 → tasks/lines/<line>/，无线/单仓 → tasks/。
  const root = ws.checkoutRoot;
  const roots = taskRootsFor(ws);
  const first = roots[0];
  const title = params.title?.trim();
  if (title === undefined || title === "") {
    return { ok: false, error: "nonllis_task create requires a non-empty `title`." };
  }
  // 档位：create 只在显式传参时预写（tier_base 留给 start——基线是「开工时定下的档」）。
  const tierResult = requestedTier(params.tier);
  if (!tierResult.ok) {
    return { ok: false, error: tierResult.error };
  }

  // 根目录会话切线后仍须能恢复指针。同名跨线任务在未选线视图中无法消歧。
  const scoped = ws.lineSource === "explicit" || ws.lineSource === "session" || ws.lineSource === "active task";
  const built = buildDirName(scoped ? { ...ws, line: null } : ws, title, params.slug);
  if ("conflict" in built) {
    return {
      ok: false,
      error: `Task directory already exists: .nonllis/tasks/${built.conflict}. Choose another slug or archive the old task.`,
    };
  }
  const name = built.name;
  const dir = join(first.root, name);
  mkdirSync(dir, { recursive: true });

  const template = loadPrdTemplate(packageRoot);
  if (template === null) {
    return {
      ok: false,
      error: `Package template missing: ${join(packageRoot, "templates", "prd.md")}. The task directory was created; write prd.md manually.`,
    };
  }

  const task: TaskJson = {
    name,
    title,
    status: "planning",
    created_at: localDate(),
    completed_at: null,
    branch: null,
    parent: params.parent?.trim() || null,
    notes: "",
    // 有线 polyrepo 才写 line；单仓 / 无线保持 task.json 字节不变。
    ...(typeof ws.line === "string" ? { line: ws.line } : {}),
    ...(tierResult.tier !== undefined ? { tier: tierResult.tier } : {}),
  };
  writeTaskJson(join(dir, "task.json"), task);
  // 模板首行 `# <title>` 换成真实标题；其余占位原样保留（brainstorm 阶段来填）
  writeFileSync(join(dir, "prd.md"), template.replace("# <title>", `# ${title}`), "utf8");
  // branch 在 start 才记录；create 只建指针（仓库级镜像 + 本会话文件）。
  // 只有 polyrepo（ws.line !== undefined）才追加 line / cwd 两个新键；单仓指针字节不变。
  if (ws.line !== undefined) {
    writeOwnPointer(ws, name, null, undefined, { line: ws.line ?? null, cwd: relCwd(ws) });
  } else {
    writeOwnPointer(ws, name, null);
  }

  return {
    ok: true,
    text: [
      `Created .nonllis/${first.rel}/${name}`,
      `Status: planning`,
      ...(tierResult.tier !== undefined ? [`Tier: ${tierResult.tier}`] : []),
      `Next: fill in prd.md (Goal / Requirements / Acceptance Criteria). Use ${skillPrefix}nonllis-start plan, and get user approval before calling nonllis_task with action start.`,
    ].join("\n"),
  };
}

/** 双份任务的统一拒绝文案（逐字契约，spec/polyrepo.md §任务目录契约）。 */
function duplicateTaskError(name: string, conflict: string[]): string {
  return `task ${name} exists in both ${conflict[0]} and ${conflict[1]}; remove or rename one`;
}

/** polyrepo 下每个成员仓的分支展示行（按 manifest 顺序，逐仓实时查询）。 */
async function repoBranchLines(ws: Workspace, exec: ExecFn): Promise<string[]> {
  const lines: string[] = [];
  for (const repo of ws.repos ?? []) {
    const repoBranch = await branch(exec, repo.root);
    // 线检出缺失回退主检出时，行尾标注与注入 Repo: 行同口径，让使用者知道分支来自主检出
    const fallbackTag = repo.fallback ? " (main checkout fallback)" : "";
    lines.push(`Repo ${repo.id}: ${repoBranch ?? "n/a"}${fallbackTag}`);
  }
  return lines;
}

/** 平铺任务不能继承临时选择，否则清除选择或恢复原宿主线后指针会与任务冲突。 */
function pointerLineOf(ws: Workspace, task: TaskJson, dir: string): string | null {
  return taskDirectoryLine(ws, dir) ?? task.line ?? null;
}

/** 启动和交付可能在同一轮。阈值取自安装包的状态块，避免等到下一轮才看到必审条件。 */
function startReviewRule(block: string, tier: Tier, host: Capabilities["host"], solo: boolean): string {
  const check = "Run full checks and review every diff line and new file.";
  if (solo || tier === "trivial") return (tier === "large" ? "Verify each ≤45-minute Plan slice. " : "") + check;
  const line = block.split("\n").find(s => workflowTier(s) === tier);
  if (!line) return "[nonllis-warning] Check the workflow for required review before proceeding.";
  const condition = tier === "normal" ? "任一条件即必审，哪怕只改一行。只运行已有测试也属于无新增覆盖。仅未触发时逐行自检。" : "";
  const output = host === "omp" ? "" : "独立评审记录真实线程或报告标识，不能填角色名。无指定格式时，评审首行仅写 DONE PASS 或 DONE FAIL，另起行列证据。无法验证写 BLOCKED。";
  // Codex 发行包已转换角色名，直接加载源码的宿主也要给出可调用的角色。
  const threshold = host === "codex" ? line.replace("`reviewer`", "`acp_reviewer`") : line;
  return threshold + "\n" + condition +
    "全量验证。必审时即使暂缓提交也要在交付前新开只读上下文，等待独立评审并核实结论。修正后复验复审。" + output;
}

/** 当前轮还可能持有启动前的状态。先核对工作流覆盖，再按宿主给出可调用的技能名。 */
function startNextLine(
  dir: string,
  tier: Tier | undefined,
  ws: Workspace,
  packageRoot: string,
  view: StartView,
): string {
  const { delegation = "on", skillPrefix = "", host = "pi" } = view;
  const mode = tier === undefined ? "Default normal. " : "";
  const next = `Next: ${mode}Read ${join(dir, "prd.md")}`;
  const defer = "If asked to defer commit or archive, do not commit, archive or call nonllis_journal.";
  if (typeof delegation === "object") {
    return `${next}. [nonllis-warning] Resolve the delegation settings first. Keep required reviews pending. ${defer}`;
  }
  const commit = host === "omp" ? " " + ompCommitRule(delegation) : "";
  try {
    const workflow = hostWorkflow(ws.checkoutRoot, packageRoot, ["in_progress"], host, delegation);
    const local = join(ws.checkoutRoot, ".nonllis", "workflow.local.md");
    const files = workflow.local === null ? workflow.file : `${workflow.file} and ${local}`;
    const block = workflow.blocks.get("in_progress");
    if (!block?.trim()) {
      return `${next} and follow the project workflow in ${files}. [nonllis-warning] Resolve the missing in_progress block first. Do not bypass its approval gates. ${defer}`;
    }
    if (workflow.source === "project" || workflow.local !== null) {
      return `${next} and follow the project workflow in ${files} before implementation. Do not bypass its approval gates.${commit} ${defer}`;
    }
    const review = startReviewRule(block, tier ?? "normal", host, delegation === "off");
    return `${next} per ${skillPrefix}nonllis-check prepare. Verify after edits.\n${review}${commit} ${defer}`;
  } catch {
    // 指针已在磁盘上。保留 start 的真实结果，读不到规则时不授权继续实施。
    return `${next}. [nonllis-warning] Cannot read workflow. Resolve before implementation. ${defer}`;
  }
}

/**
 * 任务根不在本会话 checkout 时的 Code root 提示（收养 / 幂等路径共用）。
 * 返回空数组（同一 checkout）或两行：绝对路径 + 绝对路径纪律说明。
 * 不拦（pi 会话的 cwd 不可变，内置工具落点无法由扩展拦截）——用绝对路径提示降低误操作风险。
 */
function codeRootNotes(ws: Workspace, locatedCheckout: string): string[] {
  if (locatedCheckout === checkoutRelPath(ws)) {
    return [];
  }
  const codeRoot = join(ws.repoRoot, locatedCheckout);
  return [
    `Code root: ${codeRoot}`,
    `Note: this session's cwd is ${ws.checkoutRoot}; use absolute paths under Code root for file tools and \`git -C ${codeRoot}\` for git. Opening a separate session there is optional.`,
  ];
}

async function actionStart(
  params: TaskActionParams,
  ws: Workspace,
  exec: ExecFn,
  packageRoot: string,
  view: StartView,
): Promise<ActionResult> {
  const active = readActiveTask(ws, { readOnly: true });
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return {
      ok: false,
      error:
        "No active task. Pass `name`, or create one first with nonllis_task action create.",
    };
  }
  const before = checkoutStamp(ws.checkoutRoot, ws.repos);
  const own = readOwnPointer(ws);
  const pointer = JSON.stringify(own);
  const held = active?.source === "session" && active.name === name && !active.stale ? active.dir : null;
  const located = await locateTaskDir(ws, exec, name, { held });
  if (located === null) {
    return {
      ok: false,
      error: `Task ${name} not found in this checkout, the main checkout, or any linked worktree.`,
    };
  }
  // 双份任务：拒绝且零写盘（指针 / task.json 一个字节都不动），列出两条实际路径
  if (located.conflict !== undefined) {
    return { ok: false, error: duplicateTaskError(name, located.conflict) };
  }
  const target = resolve(ws.repoRoot, located.checkout);
  const remote = target !== ws.checkoutRoot;
  const stamp = remote && checkoutStamp(target);
  const movedRoot = () => before !== checkoutStamp(ws.checkoutRoot, ws.repos) || (remote && stamp !== checkoutStamp(target));
  const movedPointer = () => pointer !== JSON.stringify(readOwnPointer(ws));
  const moved = { ok: false as const, error: "Checkout changed during start. Verify the task and branch before retrying." };
  if (held && located.dir !== held) return moved;
  let otherChanged = () => false;
  if (!ws.repos && own?.source === "session" && own.task === name && own.checkout) {
    // 合流后旧目录可能已经消失。两份都存在时不能按当前目录的优先级给另一份任务升档。
    const owner = resolve(ws.repoRoot, own.checkout);
    if (owner !== target) {
      const registered = await projectWorktrees(exec, ws, undefined, owner);
      if (!registered.length) return moved;
      const state = checkoutStamp(owner);
      if (!taskDirectoryAbsent(owner, name)) {
        return { ok: false, error: duplicateTaskError(name, [located.dir, taskDir(owner, name)]) };
      }
      otherChanged = () => state !== checkoutStamp(owner) || !taskDirectoryAbsent(owner, name);
    }
  }
  if (remote) {
    // 定位任务所用的 worktree list 可能在返回前已过时。读写另一检出前再确认登记与分支。
    const trees = await projectWorktrees(exec, ws, undefined, target);
    const entry = trees.find(tree => tree.path === target);
    if (!entry || entry.branch !== located.branch || (!entry.branch && !entry.detached)) return moved;
  }
  const changedCheckout = () => movedRoot() || otherChanged() ||
    (remote && !ws.repos && !taskDirectoryAbsent(ws.checkoutRoot, name));
  if (changedCheckout() || movedPointer()) return moved;
  const dir = located.dir;
  const warning = taskPathWarning(target, dir);
  if (warning) return { ok: false, error: warning };
  const read = readTaskJson(join(dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Cannot start ${name}: ${read.problem}.` };
  }

  // 档位（背景见 `spec/tier.md` §推断）：start 是权威写入点。
  // - 首次 start（planning→in_progress）：推断并存 tier + tier_base（基线）。
  // - 已 in_progress 的收养 / 幂等路径：只在显式传 tier 时动档（升档），不因收养而给旧
  //   task.json 追加字段——R6 要求旧任务不迁移。
  const tierRequest = requestedTier(params.tier);
  if (!tierRequest.ok) {
    return { ok: false, error: tierRequest.error };
  }
  const prdFile = join(dir, "prd.md");
  // prd 可能不存在（收养路径不要求 prd）——读不到就当作无档位声明。
  const prdText = readTextOrNull(prdFile);
  // 多仓的启动分支来自常驻成员，代码却可能在任务树。两套检出都必须延续到最终回执。
  const tree = ws.repos && safeRelativePath(read.task.extra?.worktree_path);
  const memberStamp = () => {
    if (!tree) return;
    const members = taskTreeRepos(ws, tree, read.task.extra?.worktree_bases, taskDirectoryLine(ws, dir) ?? read.task.line ?? ws.line);
    return "warning" in members ? members.warning : checkoutStamp(ws.repoRoot, members);
  };
  const members = memberStamp();
  const original = serializeTask(read.task);
  const changed = () => changedCheckout() || members !== memberStamp() ||
    !!taskPathWarning(target, dir) || prdText !== readTextOrNull(prdFile);
  const unsafeWrite = () => {
    if (movedPointer() || changed()) return true;
    const now = readTaskJson(join(dir, "task.json"));
    return !now.ok || original !== serializeTask(now.task);
  };
  // 从关联检出启动主检出任务、反向操作和 detached HEAD 共用相同的分支核验。
  const readBranch = () => branch(exec, ws.repos ? ws.repos[0].root : target);
  const wrongBranch = (actual: string | null) => remote && !ws.repos && actual !== (located.branch ?? "HEAD");
  view.onCheckout?.((currentDir, task) =>
    currentDir !== dir || serializeTask(task) !== serializeTask(read.task) || changed());
  let tierChanged = false;
  if (read.task.status === "planning" || tierRequest.tier !== undefined) {
    const resolution = resolveTier({
      requested: tierRequest.tier,
      current: read.task.tier,
      base: read.task.tier_base,
      evidence: {
        hasDesign: existsSync(join(dir, "design.md")),
        declared: prdText === null ? null : parseTierDeclaration(prdText),
      },
    });
    if (!resolution.ok) {
      return { ok: false, error: `Cannot start ${name}: ${resolution.error}` };
    }
    if (read.task.tier !== resolution.tier || read.task.tier_base !== resolution.base) {
      tierChanged = true;
    }
    read.task.tier = resolution.tier;
    read.task.tier_base = resolution.base;
  }
  // 幂等：本会话已经持有已开始的任务，只在旧指针缺少归属线时补齐，镜像不变。
  // （design §4.1 矩阵第一行；镜像来源不算「本会话持有」，要走收养路径建立本会话指针）
  if (
    read.task.status === "in_progress" &&
    active !== null &&
    !active.stale &&
    active.source === "session" &&
    active.name === name
  ) {
    // 显式升档要在幂等路径上落盘（否则参数被静默忽略）。
    if (unsafeWrite()) return moved;
    if (tierChanged) {
      writeTaskJson(join(dir, "task.json"), read.task);
    }
    const line = ws.repos ? taskDirectoryLine(ws, dir) : null;
    const repaired = line && fillPointerLine(ws, name, line);
    const tierNote = read.task.tier === undefined ? "" : `\nTier: ${read.task.tier}${tierChanged ? " (updated)" : ""}`;
    // 指针已持有任务但任务根在别的 checkout（up 之后的常态）：同样给出 Code root 提示。
    const codeRoot = codeRootNotes(ws, located.checkout);
    return {
      ok: true,
      text: [
        `Started ${name}`,
        `Status: in_progress (already active in this session; ${repaired ? "pointer line restored" : "pointer unchanged"})`,
        `Branch: ${read.task.branch ?? "n/a"}${tierNote}`,
        ...codeRoot,
        startNextLine(dir, read.task.tier, ws, packageRoot, view),
      ].join("\n"),
    };
  }
  // 收养：任务已 in_progress 但本会话没有指针（典型场景：主仓 start 过，worktree 里首次进入）
  // ——不再报 already in_progress，否则 worktree 侧的指针永远建不起来（non-erp 的 worktree 指针死锁）。
  if (read.task.status === "in_progress") {
    const branchName = await readBranch();
    if (wrongBranch(branchName) || unsafeWrite()) return moved;
    if (ws.line !== undefined) {
      writeOwnPointer(ws, name, branchName, located.checkout, { line: pointerLineOf(ws, read.task, dir), cwd: relCwd(ws) });
    } else {
      writeOwnPointer(ws, name, branchName, located.checkout);
    }
    const notes: string[] = [];
    // 显式升档要在收养路径上落盘，否则参数被静默忽略。
    if (tierChanged) {
      writeTaskJson(join(dir, "task.json"), read.task);
    }
    if (read.task.tier) notes.push(`Tier: ${read.task.tier}${tierChanged ? " (updated)" : ""}`);
    if (read.task.branch !== null && branchName !== null && read.task.branch !== branchName) {
      notes.push(`Branch note: task.json records ${read.task.branch}, this checkout is on ${branchName}.`);
    }
    // 任务根在别的 checkout（worktree）：本会话 cwd 不变，告诉模型代码根在哪 + 绝对路径纪律。
    notes.push(...codeRootNotes(ws, located.checkout));
    const others = readAllPointers(ws.repoRoot).filter(
      (entry) => entry.key !== ws.sessionKey && entry.pointer.task === name,
    );
    if (others.length > 0) {
      const otherCheckout = others[0].pointer.checkout === "." ? "main" : others[0].pointer.checkout;
      notes.push(`Note: also active in session ${others[0].key.slice(0, 8)} at ${otherCheckout}.`);
    }
    notes.push(startNextLine(dir, read.task.tier, ws, packageRoot, view));
    return {
      ok: true,
      text: [`Adopted ${name}`, "Status: in_progress (already started; this session's pointer was written)", ...notes].join("\n"),
    };
  }
  if (read.task.status === "completed") {
    return {
      ok: false,
      error: `Task ${name} is already completed. Archive it or create a new task.`,
    };
  }

  // start 门禁：prd.md 必须存在且非模板空壳（design.md §2）
  if (prdText === null) {
    return {
      ok: false,
      error: `prd.md not found in .nonllis/tasks/${name}/. Write it before start.`,
    };
  }
  const validation = validatePrd(prdText);
  if (!validation.ok) {
    return {
      ok: false,
      error: [
        `prd.md start gate failed for ${name}:`,
        ...validation.problems.map((p) => `- ${p}`),
        `Fill in the requirements (user must approve prd.md first), then retry nonllis_task start.`,
      ].join("\n"),
    };
  }

  // 本地无 Git 的项目允许空分支。跨检出时必须与登记一致。
  const branchName = await readBranch();
  if (wrongBranch(branchName) || unsafeWrite()) return moved;
  read.task.status = "in_progress";
  read.task.branch = branchName;
  writeTaskJson(join(dir, "task.json"), read.task);
  if (ws.line !== undefined) {
    writeOwnPointer(ws, name, branchName, located.checkout, { line: pointerLineOf(ws, read.task, dir), cwd: relCwd(ws) });
  } else {
    writeOwnPointer(ws, name, branchName, located.checkout);
  }

  // polyrepo 返回文本追加每仓一行分支（按 manifest 顺序）。
  const extra = ws.repos !== undefined ? await repoBranchLines(ws, exec) : [];
  // 任务根在别的 checkout（worktree）时同样给出 Code root 与绝对路径纪律（与收养 / 幂等路径一致）。
  const codeRoot = codeRootNotes(ws, located.checkout);
  return {
    ok: true,
    text: [
      `Started ${name}`,
      `Status: in_progress`,
      `Branch: ${branchName ?? "n/a (not a git repo)"}`,
      ...(read.task.tier !== undefined ? [`Tier: ${read.task.tier}`] : []),
      ...extra,
      ...codeRoot,
      startNextLine(dir, read.task.tier, ws, packageRoot, view),
    ].join("\n"),
  };
}

function actionFinish(params: TaskActionParams, ws: Workspace): ActionResult {
  const active = readActiveTask(ws, { readOnly: true });
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return { ok: false, error: "No active task to finish. Pass `name` if you meant a specific task." };
  }
  // 双份任务同样拒绝（与 start/archive 同一文案）；findTaskDir 在单仓下等价于原 taskDir 探测。
  // found.conflict 的 rel 可能带 (task.json unreadable) 标注，拼契约文案前剥掉。
  const found = findTaskDir(ws, name);
  if (found !== null && "conflict" in found) {
    return { ok: false, error: duplicateTaskError(name, found.conflict.map(stripUnreadableTag)) };
  }
  const dir = active !== null && active.name === name && active.dir !== null
    ? active.dir
    : (found !== null ? found.dir : taskDir(ws.checkoutRoot, name));
  const read = readTaskJson(join(dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Cannot finish ${name}: ${read.problem}.` };
  }

  // 清指针的规则（design.md §3.5）：省略 name（即取 active）→ 清本会话指针；
  // 显式 name → 仅当指针正指向它才清（避免误清别的窗口的任务指针）。
  if (params.name === undefined || active?.name === name) {
    clearOwnPointer(ws, name);
  }

  return {
    ok: true,
    text: `Finished ${name}\nStatus: ${read.task.status} (unchanged)\nActive task pointer cleared.`,
  };
}

/**
 * 统计属于本任务的提交（spec/commit-workflow.md §任务归属 / §中间检查点）。
 *
 * 单仓只看 checkout 根；polyrepo 逐仓累加（工作提交落在各成员仓，与 journal 跨仓 oid 同口径）。
 * 同一路径出现两次时去重，避免纪律根与成员仓重合导致翻倍。
 *
 * 扫描范围按仓分两种（背景见 `spec/commit-workflow.md` §任务归属）：
 * - **纪律根按 HEAD**（`taskCommitsFor`）：根仓永久 `main`，别的分支不是工作提交的合法落点，
 *   `--all` 会把根仓其他分支上的东西算进来；
 * - **成员仓按全部 ref**（`taskCommitsForAll`）：`ws.repos` 是按会话线算出的「代码落点」视图，
 *   未定线会话拿到的是主检出（常是 detached 在旧提交上），线分支上的实现提交从它 HEAD 不可达。
 *   各线检出共享同一对象库，在任一检出跑 `--all` 一次就覆盖全部线分支。
 *   不这样做，未定线会话归档线任务会漏列工作提交，线分支上未 squash 的 `wip:` 也看不见。
 *
 * 只读查询工作提交及检查点。自动收尾传 allRefs 核对尚未合入的分支，分步归档维持原范围。
 * 记录查询失败的仓库数，避免把多仓的部分结果当成完整清单。全部失败时跳过检查，
 * 与「查到了但一条没有」严格区分。代价：逐仓串行、单仓 10s 上限，polyrepo 三仓最坏 30s；
 * 归档是一次性动作，可以接受，但别再往上加仓。
 */
export async function taskCommitStats(
  ws: Workspace,
  exec: ExecFn,
  name: string,
  allRefs = false,
): Promise<{ work: (TaskCommit & { root: string })[]; wip: TaskCommit[]; coverage: "none" | "partial" | "full" }> {
  // 首项是纪律根（按 HEAD），其余是成员仓（按全部 ref）；seen 去重时保留首次出现的查询口径——
  // 成员仓路径与纪律根重合（manifest root 配置使两者同目录）时按纪律根的 HEAD 口径，不扩大范围。
  const scoped: { root: string; all: boolean }[] = [
    { root: ws.checkoutRoot, all: allRefs },
    ...(ws.repos ?? []).map((repo) => ({ root: repo.root, all: true })),
  ];
  const seen = new Set<string>();
  const work: (TaskCommit & { root: string })[] = [];
  const wip: TaskCommit[] = [];
  let failures = 0;
  for (const { root, all } of scoped) {
    if (seen.has(root)) {
      continue;
    }
    seen.add(root);
    const commits = all ? await taskCommitsForAll(exec, root, name) : await taskCommitsFor(exec, root, name);
    if (commits === null) {
      failures++;
      continue;
    }
    const split = classifyTaskCommits(commits);
    work.push(...split.work.map(commit => ({ ...commit, root })));
    wip.push(...split.wip);
  }
  const coverage = failures === 0 ? "full" : failures === seen.size ? "none" : "partial";
  return { work, wip, coverage };
}

/** 归档后指针已清理，直接列出可供 journal 核实的工作提交。查询失败不能解释为零提交。 */
function workCommitReport(name: string, stats: Awaited<ReturnType<typeof taskCommitStats>>): string[] {
  if (stats.coverage === "none") {
    return ["Checkpoint check: skipped (git query failed).", "Work commits: unknown (git query failed)."];
  }
  const lines = [`Work commits: ${stats.work.length}`];
  if (stats.coverage === "partial") {
    lines[0] += " (partial; some git queries failed).";
    lines.push("Checkpoint check: incomplete (some git queries failed).");
  } else if (stats.work.length === 0) {
    lines[0] += ` (no \`Task: ${name}\` trailer found).`;
  }
  return [...lines, ...stats.work.map(({ oid, subject }) => `  ${oid} ${subject}`)];
}

/** 归档和自动收尾共享的只读预检。分步归档允许不完整清单，自动提交必须另行核实。 */
export async function prepareArchive(
  params: TaskActionParams,
  ws: Workspace,
  exec: ExecFn,
  allRefs = false,
): Promise<
  | { ok: false; error: string }
  | { ok: true; dir: string; dest: string; task: TaskJson; date: string; taskLine: string | null;
      ambiguous: boolean; stats: Awaited<ReturnType<typeof taskCommitStats>> }
> {
  // 收口守卫：archive 是仓库级动作，只在主 checkout 执行（worktree 里只做实现与提交）。
  // 注意用 readOwnPointer（无副作用）取名字：readActiveTask 可能清理 stale 指针 = 写盘，守卫生效前不能写。
  if (ws.isWorktree) {
    const own = readOwnPointer(ws);
    const guardName = params.name ?? (own !== null && own.task !== null ? own.task : undefined);
    return { ok: false, error: await repoLevelActionError(exec, ws, "archive", guardName) };
  }
  const root = ws.checkoutRoot;
  const active = readActiveTask(ws, { readOnly: true });
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return { ok: false, error: "No active task to archive. Pass `name` if you meant a specific task." };
  }
  const located = await locateTaskDir(ws, exec, name);
  if (located === null) {
    return {
      ok: false,
      error: `Cannot archive ${name}: task directory not found in this checkout, the main checkout, or any linked worktree.`,
    };
  }
  // 双份任务：拒绝且零写盘（rename / task.json / 指针一个字节都不动）
  if (located.conflict !== undefined) {
    return { ok: false, error: duplicateTaskError(name, located.conflict) };
  }
  // 目录只在某个 worktree 里 → 要求先合流，不自动搬副本（否则会造出两份分叉的 task.json）
  if (located.checkout !== ".") {
    const branchText = located.branch === null ? "" : ` (branch ${located.branch})`;
    return {
      ok: false,
      error: [
        `Task directory for ${name} is not in this checkout. Found it in worktree ${located.checkout}${branchText}.`,
        `Merge that branch into main first (git merge --no-ff ${located.branch ?? "<branch>"}), then retry archive.`,
      ].join("\n"),
    };
  }
  const dir = located.dir;
  // 先读 task.json——失败直接返回，状态与目录都不动
  const read = readTaskJson(join(dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Cannot archive ${name}: ${read.problem}.` };
  }
  // 档位不得降级（背景见 `spec/tier.md` §只能升不能降）：写入路径已拦降档，这里兜住手改 task.json
  // 与旧版本遗留。失败时零写盘（在 rename 之前）。
  if (
    read.task.tier !== undefined &&
    read.task.tier_base !== undefined &&
    tierRank(read.task.tier) < tierRank(read.task.tier_base)
  ) {
    return {
      ok: false,
      error: [
        `Cannot archive ${name}: tier was lowered (${read.task.tier_base} -> ${read.task.tier}).`,
        `Tiers may only be raised. Restore \`tier\` to \`${read.task.tier_base}\` in task.json,`,
        `then retry archive. Nothing was changed.`,
      ].join("\n"),
    };
  }

  // 中间检查点守卫（背景见 `spec/commit-workflow.md` §中间检查点）：未整理的 `wip:` 提交不得进归档历史。
  // 在任何写盘（归档目录 mkdir / rename / task.json / 清指针）之前返回。零写盘。
  const stats = await taskCommitStats(ws, exec, name, allRefs);
  if (stats.wip.length > 0) {
    return {
      ok: false,
      error: [
        `Cannot archive ${name}: ${stats.wip.length} un-squashed checkpoint commit(s) belong to this task:`,
        ...stats.wip.map((commit) => `  ${commit.oid.slice(0, 8)} ${commit.subject}`),
        `Squash them into the work commit(s) first, before merging. Preserve unrelated changes and the Task: line.`,
        `Never use --amend. Nothing was archived.`,
      ].join("\n"),
    };
  }

  // 归档目标：tasks/archive/YYYY-MM/<name>（design.md §2）
  const date = localDate();
  const month = date.slice(0, 7); // "YYYY-MM"
  const archiveDir = join(root, TASKS_DIR, "archive", month);
  const dest = join(archiveDir, name);
  if (existsSync(dest)) {
    return {
      ok: false,
      error: `Archive destination already exists: ${dest}; resolve it manually, then retry. Nothing was changed.`,
    };
  }

  // 同名跨线时，旧指针的归属无法从名字推出。拒绝必须在移动任务目录之前。
  const taskLine = ws.repos ? taskDirectoryLine(ws, dir) : null;
  const ambiguous = ws.repos !== undefined && hasOtherTaskDirectory(ws, name, dir);
  if (ambiguous && readAllPointers(ws.repoRoot).some(({ pointer }) => pointer.task === name && !pointer.line)) {
    return { ok: false, error: `Ambiguous legacy pointer for ${name}. Resolve its line before archiving. Nothing was changed.` };
  }

  return { ok: true, dir, dest, task: read.task, date, taskLine, ambiguous, stats };
}

/** 归档后失去原目录的线信息，旧任务须在此补齐。返回新对象，不改变预检结果。 */
export function completedTask(task: TaskJson, date: string, line: string | null): TaskJson {
  return { ...task, status: "completed", completed_at: date, line: task.line ?? line ?? undefined };
}

async function actionArchive(params: TaskActionParams, ws: Workspace, exec: ExecFn): Promise<ActionResult> {
  const plan = await prepareArchive(params, ws, exec);
  if (!plan.ok) return plan;
  const { dir, dest, task, date, taskLine, ambiguous, stats } = plan;
  const name = params.name ?? task.name;
  const month = date.slice(0, 7);
  const archiveDir = join(ws.checkoutRoot, TASKS_DIR, "archive", month);

  // 先移动目录（rename 同一文件系统内原子），成功后再写归档位置的 task.json。
  // 旧顺序（先写 status=completed 再 rename）会在 rename 失败时留下「json 已 completed 但
  // 目录没移动」的半状态；新顺序最坏只留下「目录已移动、json 还是旧值」，可人工补救。
  try {
    mkdirSync(archiveDir, { recursive: true });
    renameSync(dir, dest);
  } catch (e) {
    return {
      ok: false,
      error: `Cannot move ${name} to archive: ${(e as Error).message}. Nothing was changed.`,
    };
  }

  // rename 成功后写归档目录里的 task.json；失败**不做回滚**（把目录 rename 回去反而可能
  // 失败并掩盖真实问题），如实报告让调用方手动修 json。
  try {
    writeTaskJson(join(dest, "task.json"), completedTask(task, date, taskLine));
  } catch (e) {
    return {
      ok: false,
      error: `Directory was moved to ${dest} but task.json was NOT updated (${(e as Error).message}). Fix manually: set status "completed" and completed_at "${date}" in that task.json.`,
    };
  }

  const cleared = clearPointersForTask(ws.repoRoot, name, taskLine ?? (ambiguous ? ws.line : null));

  return {
    ok: true,
    text: [
      `Archived ${name} → .nonllis/tasks/archive/${month}/${name}`,
      ...workCommitReport(name, stats),
      cleared.length === 0
        ? "Pointers: none pointed at this task."
        : `Pointers cleared: ${cleared.length} session(s) — ${cleared.join(", ")}`,
    ].join("\n"),
  };
}

/** 一个 checkout 里的任务条目（list 与 status 共用）。 */
interface TaskEntry {
  name: string;
  title: string;
  status: string;
  created_at: string;
  branch: string | null;
  tracked: boolean;
  /** 候选根对应的线（平铺为 null）；单仓下恒为 null。 */
  line?: string | null;
}

/**
 * 读某个 tasks 目录下的一级任务目录（不含 archive）。
 * `line` 标记这些条目属于哪条线（平铺为 null）；`skipLines` 在 polyrepo 的平铺根上跳过
 * `lines` 容器目录（它是各线任务的容器，不是任务名，design.md §8.1）。
 */
function readTasksInDir(tasksRoot: string, line: string | null, skipLines: boolean): TaskEntry[] {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(tasksRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: TaskEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "archive" || (skipLines && entry.name === "lines")) {
      continue;
    }
    const read = readTaskJson(join(tasksRoot, entry.name, "task.json"));
    if (!read.ok) {
      // task.json 损坏：标 broken 而不是整条失败（design.md §9）
      out.push({
        name: entry.name,
        created_at: "",
        status: "broken",
        title: `(unreadable task.json: ${read.problem})`,
        branch: null,
        tracked: false,
        line,
      });
      continue;
    }
    out.push({
      name: entry.name,
      created_at: read.task.created_at,
      status: read.task.status,
      title: read.task.title,
      branch: read.task.branch,
      tracked: false,
      line,
    });
  }
  return out;
}

/** 读某个 checkout 的 `.nonllis/tasks/` 一级任务目录（签名不变，worktree / status 在用）。 */
function readCheckoutTasks(checkoutRoot: string): TaskEntry[] {
  return readTasksInDir(join(checkoutRoot, TASKS_DIR), null, false);
}

/**
 * 汇总当前 checkout 的任务条目：polyrepo 下对每个候选根各读一次并合并，
 * 同名取第一个候选（有线=线目录优先，未定线=平铺优先）；返回 (条目, 同名冲突列表)。
 * duplicates 携带同名目录实际所在的候选根 rel（候选序，首候选在前），供 list / status
 * 的 anomaly 文案 `duplicate task dir: <name> in <rel1> and <rel2>` 使用——有线时
 * rels 为 `[tasks/lines/<l>, tasks]`，连接后与旧文案逐字节一致。
 * 单仓下只有 tasks/ 一个候选，结果与 readCheckoutTasks 完全一致。
 */
function collectWorkspaceTasks(
  ws: Workspace,
): { entries: TaskEntry[]; duplicates: { name: string; rels: string[] }[] } {
  const byName = new Map<string, TaskEntry>();
  const relsByName = new Map<string, string[]>();
  for (const candidate of taskRootsFor(ws)) {
    // 只有 polyrepo 的平铺根需要跳过 `lines` 容器；线目录根里没有这个子目录。
    const isFlatRoot = ws.line !== undefined && candidate.rel === "tasks";
    for (const task of readTasksInDir(candidate.root, candidate.line, isFlatRoot)) {
      const rels = relsByName.get(task.name) ?? [];
      rels.push(candidate.rel);
      relsByName.set(task.name, rels);
      if (!byName.has(task.name)) {
        byName.set(task.name, task);
      }
    }
  }
  // rels 长度 ≥ 2 即同名冲突（目录在就算，与 findTaskDir 的存在判据同口径）；
  // Map 按插入序遍历，冲突顺序与旧实现（首次重复出现序）一致。
  const duplicates = [...relsByName.entries()]
    .filter(([, rels]) => rels.length > 1)
    .map(([name, rels]) => ({ name, rels }));
  return { entries: [...byName.values()], duplicates };
}

/**
 * 任务目录是否被 git 跟踪（`git ls-files --error-unmatch`）；非 git 返回 null。
 * `relPath` 是任务目录相对 checkoutRoot 的路径：polyrepo 的线任务带 `lines/<line>/`
 * 前缀；缺省（单仓 / 平铺）沿用既有 `.nonllis/tasks/<name>` 拼法，既有调用行为不变。
 */
async function isTracked(exec: ExecFn, checkoutRoot: string, name: string, relPath?: string): Promise<boolean | null> {
  try {
    const result = await exec(
      "git",
      ["ls-files", "--error-unmatch", "--", relPath ?? `${TASKS_DIR}/${name}`],
      { cwd: checkoutRoot, timeout: 3000 },
    );
    if (result.code === 0) {
      return true;
    }
    return result.code === 128 ? null : false;
  } catch {
    return null;
  }
}

async function actionList(ws: Workspace, exec: ExecFn): Promise<ActionResult> {
  const tasksRoot = join(ws.checkoutRoot, TASKS_DIR);
  if (!existsSync(tasksRoot)) {
    return {
      ok: false,
      error: ".nonllis/tasks/ does not exist. Run /nonllis-init to create the skeleton.",
    };
  }

  const current = readActiveTask(ws);
  const active = current?.conflict && current.line !== ws.line ? null : current;
  const otherSessions = new Map<string, string>(); // task -> session key 前 8 位
  for (const entry of readAllPointers(ws.repoRoot)) {
    if (entry.key === ws.sessionKey || (ws.line && entry.pointer.line && ws.line !== entry.pointer.line)) {
      continue;
    }
    if (!otherSessions.has(entry.pointer.task)) {
      otherSessions.set(entry.pointer.task, entry.key.slice(0, 8));
    }
  }

  // 按 created_at 倒序（design.md §3.5）；损坏条目（无日期）沉底
  const collected = collectWorkspaceTasks(ws);
  const entries = collected.entries.sort((a, b) => {
    if (a.created_at !== b.created_at) {
      return b.created_at.localeCompare(a.created_at);
    }
    return b.name.localeCompare(a.name);
  });

  const lines = entries.map((entry) => {
    const mark = active?.name === entry.name ? "* " : "  ";
    const tags: string[] = [];
    const otherSession = otherSessions.get(entry.name);
    if (otherSession !== undefined) {
      tags.push(`session ${otherSession}`);
    }
    // polyrepo 有线时把线标签跟在 status 后（design.md §4.2 的 list anomaly  companion）
    const lineTag = typeof entry.line === "string" ? ` [${entry.line}]` : "";
    const suffix = tags.length === 0 ? "" : `  (${tags.join(", ")})`;
    return `${mark}${entry.name}  ${entry.status}${lineTag}  ${entry.title}${suffix}`;
  });
  if (active !== null) {
    lines.push(`(active: ${active.name})`);
  }
  // 同名任务出现在多个候选根 → 列表末尾报 anomaly（紧跟 (active: …) 之后，先于 Worktrees 段）。
  // rels 按候选序连接：有线时 [tasks/lines/<l>, tasks] 与旧文案逐字节一致；未定线时
  // 可能是平铺-线或线-线（跨线同名）的新形态，如实列出实际两条路径。
  for (const dup of collected.duplicates) {
    lines.push(`duplicate task dir: ${dup.name} in ${dup.rels.join(" and ")}`);
  }

  // worktree 段：其他 checkout 的任务（只读；doctor 负责 tracked / 分叉诊断）
  const worktrees = (await listWorktrees(exec, ws)).filter(
    (entry) => resolve(entry.path) !== resolve(ws.checkoutRoot),
  );
  if (worktrees.length > 0) {
    lines.push("Worktrees:");
    for (const entry of worktrees) {
      const rel = relativeCheckout(ws.repoRoot, entry.path);
      const label = rel === "." ? "main" : rel;
      const branchText = entry.branch === null ? "detached" : entry.branch;
      const tasks: string[] = [];
      for (const task of readCheckoutTasks(entry.path)) {
        const tracked = await isTracked(exec, entry.path, task.name);
        tasks.push(`${task.name} (${task.status}${tracked === false ? ", untracked" : ""})`);
      }
      lines.push(`  ${label} (${branchText}): ${tasks.length === 0 ? "(no tasks)" : tasks.join(", ")}`);
    }
  }

  if (entries.length === 0 && worktrees.length === 0) {
    return { ok: true, text: "No tasks. Create one with nonllis_task action create." };
  }
  if (entries.length === 0) {
    lines.unshift("(no tasks in this checkout)");
  }
  return { ok: true, text: lines.join("\n") };
}

function actionCurrent(ws: Workspace): ActionResult {
  // readActiveTask 内部会清 stale 指针；这里把清理动作汇报给模型/用户（design.md §9）
  const active = readActiveTask(ws);
  if (active === null) {
    return { ok: true, text: "No active task." };
  }
  if (active.conflict) return { ok: false, error: active.conflict };
  if (active.stale || active.dir === null) {
    return {
      ok: true,
      text: `Stale active-task pointer cleared: ${active.name} (invalid or directory missing).\nNo active task.`,
    };
  }
  const read = readTaskJson(join(active.dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Active task ${active.name} is broken: ${read.problem}.` };
  }
  return { ok: true, text: `${read.task.name} (${read.task.status}) ${read.task.title}` };
}

/**
 * 任务目录相对 checkoutRoot 的 git 路径：线任务带 `lines/<line>/` 前缀（doctor 的
 * tracked / untracked / 历史检查用）。单仓与平铺任务沿用既有 `.nonllis/tasks/<name>`。
 */
function taskRelPath(task: TaskEntry): string {
  return task.line != null ? `${TASKS_DIR}/lines/${task.line}/${task.name}` : `${TASKS_DIR}/${task.name}`;
}

/** doctor 的 checkout 行。 */
interface CheckoutRow {
  label: string;
  branch: string | null;
  detached: boolean;
  dirty: number | null;
  /** 该 checkout 是否有 `.nonllis/` 目录（PRD R7 第一段要求）。 */
  hasNonllis: boolean;
  tasks: TaskEntry[];
}

/**
 * doctor 的 repos: 段（仅 polyrepo 调用，spec/polyrepo.md §doctor）。
 *
 * 每个成员仓一行：id（按最长 id 对齐，spec 样本里 backend 后两空格、frontend 后一空格）、
 * 分支、linked worktree 数、cwd 命中的检出（* 前缀，相对纪律根的 posix 路径）。
 * 降级口径（spec §错误矩阵增量）：
 * - 主检出目录整个不在 → 行 `<id>  (missing)` + anomaly `repo dir missing: <id> (<rel>)`；
 * - 线检出不在但主检出在（fallback）→ 行尾 ` (fallback)` + anomaly
 *   `repo dir missing: <id> (<线检出 rel> of line <line>; showing main checkout)`——
 *   manifest 读不到时退化为 `repo dir missing: <id> (<repo.rel>; showing main checkout for line <line>)`，
 *   两者互斥：fallback 的定义就是「主检出在」，所以目录不存在永远走上一条；
 * - 非 git（branch 与 worktree 列表都拿不到）→ `n/a worktrees`，不报异常——样本里
 *   成员仓可能暂时没 clone，报异常会把 doctor 变成常驻噪音；
 * - 成员仓主检出 detached 也不算异常（rev-parse 返回 "HEAD"，按注入 Repo: 行同口径显示 detached）。
 */
async function repoStatusLines(
  ws: Workspace,
  exec: ExecFn,
  anomalies: string[],
  warnings: string[],
): Promise<string[]> {
  const out: string[] = [];
  const repos = ws.repos ?? [];
  // id 列按最长 id 对齐（+1 保证相邻列至少一个空格），分支列上下对齐更好读
  const idWidth = repos.length === 0 ? 1 : Math.max(...repos.map((repo) => repo.id.length)) + 1;
  // fallback 的 anomaly 要写「线检出的相对路径」，但 RepoView 在回退时只记录主检出根，
  // 所以从 manifest 反查 lines.dir 与该仓的线内 path；manifest 读不到就退化为只报线名。
  const manifest = loadReposConfig(ws.checkoutRoot);
  for (const repo of repos) {
    const idCell = repo.id.padEnd(idWidth);
    if (!existsSync(repo.root)) {
      // 主检出目录不在：无从查询，行降级为 (missing) 并报 anomaly（错误矩阵增量）
      out.push(`  ${idCell}(missing)`);
      anomalies.push(`repo dir missing: ${repo.id} (${repo.rel})`);
      continue;
    }
    const branchName = await branch(exec, repo.root);
    const worktrees = await worktreeListOf(exec, repo.root);
    // linked worktree 数 = porcelain 条目数 - 1（主检出不算）；空列表 = 查询失败（非 git 或命令失败）
    const countText = worktrees.length === 0 ? "n/a worktrees" : `${worktrees.length - 1} worktrees`;
    if (branchName !== null && worktrees.length === 0) {
      // git 可用但 worktree 列表查询失败：数量已降级 n/a，再补一行 warning 说明查询本身失败
      warnings.push(`worktree list failed for ${repo.id}`);
    }
    // detached 时 rev-parse 返回 "HEAD"（exit 0），显示 detached；查询失败显示 n/a
    const branchText = branchName === "HEAD" ? "detached" : (branchName ?? "n/a");
    // cwd 命中：cwd 落在该仓某个 worktree（含主检出）之下或与之相等 → * 标该检出
    // 相对纪律根的 posix 路径。entry.path 来自 git 输出（macOS 上已是真实路径），
    // 再过一遍 canonicalPath 兜底软链不一致的情况。
    let hitText = "";
    if (ws.cwd !== undefined) {
      for (const entry of worktrees) {
        const entryPath = canonicalPath(entry.path);
        // 与 context.ts 的 Task: 尾注同口径：用 sep 拼分隔符（不硬编码 "/" 与 "\\" 两种写法）
        if (ws.cwd === entryPath || ws.cwd.startsWith(entryPath + sep)) {
          hitText = `  *${relativeCheckout(ws.checkoutRoot, entryPath)}`;
          break;
        }
      }
    }
    let fallbackText = "";
    if (repo.fallback) {
      fallbackText = "  (fallback)";
      // 与 actionList 同：duplicates/fallback 非空必然有线（repoViewsFor 只在有线时
      // 标 fallback），所以直接非空断言，不做 "?" 投机兑底（原 else 分支不可达，已删）。
      const line = ws.line!;
      const linesCfg = manifest.ok ? manifest.config.lines : undefined;
      const lineRepo = linesCfg?.repos.find((item) => item.id === repo.id);
      const lineRel = linesCfg !== undefined && lineRepo !== undefined
        ? `${linesCfg.dir}/${line}/${lineRepo.path}`
        : null;
      // manifest 可读 → 报线检出相对路径（lines/<line>/<path>）；读不到（配置在会话
      // 启动后被破坏）→ 退化成 RepoView.rel（主检出根的相对路径）+ 线名，
      // 不再输出语法不完整的「of line <line>」碎片（spec/polyrepo.md §doctor 两种形态）。
      const where = lineRel !== null
        ? `${lineRel} of line ${line}; showing main checkout`
        : `${repo.rel}; showing main checkout for line ${line}`;
      anomalies.push(`repo dir missing: ${repo.id} (${where})`);
    }
    out.push(`  ${idCell}${branchText}  ${countText}${hitText}${fallbackText}`);
  }
  return out;
}

/**
 * `status` —— 多 checkout 体检（背景见 `spec/worktree.md`）。
 * 四段：checkouts / tasks / pointers / anomalies；每段采集失败降级为 warning 行，整体仍 ok:true。
 * polyrepo（ws.repos !== undefined）额外在 checkouts: 与 tasks: 之间插 repos: 段。
 */
async function actionStatus(ws: Workspace, exec: ExecFn): Promise<ActionResult> {
  const warnings: string[] = [];
  const worktrees = await projectWorktrees(exec, ws);
  const isGit = worktrees.length > 0;
  if (!isGit) {
    warnings.push("not a git repository (worktree / tracked / history checks skipped)");
  }
  // polyrepo 唯一开关：ws.repos === undefined 即单仓。下面所有多仓分支都以它短路，
  // 保证单仓的 status 输出逐字节不变（design.md §8 兼容性矩阵）。
  const isPoly = ws.repos !== undefined;
  // anomaly 收集提前声明：repos: 段（polyrepo）的成员仓缺失也要往里报。
  const anomalies: string[] = [];

  // --- checkouts + tasks ---
  const paths = isGit
    ? worktrees.map((entry) => entry.path)
    : [ws.checkoutRoot];
  if (!paths.some((path) => resolve(path) === resolve(ws.checkoutRoot))) {
    paths.unshift(ws.checkoutRoot);
  }
  const rows: CheckoutRow[] = [];
  for (const path of paths) {
    const entry = worktrees.find((item) => resolve(item.path) === resolve(path)) ?? null;
    const branchName = entry?.branch ?? (isGit ? await branch(exec, path) : null);
    const dirty = isGit ? await dirtyCount(exec, path) : null;
    // polyrepo 下 tasks: / anomalies: 两段改走 collectWorkspaceTasks（见下方 collected），
    // 这里不再逐 checkout 扫任务——否则 tasks/ 一级的 lines 容器（无 task.json）会被当成
    // broken 任务，doctor 全是噪音（review 确认必须修）。
    const tasks = isPoly ? [] : readCheckoutTasks(path);
    if (!isPoly) {
      for (const task of tasks) {
        const tracked = await isTracked(exec, path, task.name);
        task.tracked = tracked === true;
      }
    }
    rows.push({
      label: relativeCheckout(ws.repoRoot, path),
      branch: branchName,
      detached: entry?.detached ?? false,
      dirty,
      hasNonllis: existsSync(join(path, NONLLIS_DIR)),
      tasks,
    });
  }

  /** 主 checkout 的 `.` 在报告里写作 `main`（人读更直观）。 */
  const display = (label: string): string => (label === "." ? "main" : label);

  const lines: string[] = ["checkouts:"];
  for (const row of rows) {
    const branchText = row.detached ? "detached" : row.branch ?? "n/a";
    const dirtyText = row.dirty === null ? "n/a" : row.dirty === 0 ? "clean" : `${row.dirty} dirty`;
    const nonllisText = row.hasNonllis ? "" : "  (no .nonllis)";
    lines.push(`  ${display(row.label)}  ${branchText}  ${dirtyText}${nonllisText}`);
  }

  // --- repos（仅 polyrepo）：成员仓视图一览（spec/polyrepo.md §doctor）---
  // 为什么单列一段而不混进 checkouts:：成员仓与其线检出没有自己的 .nonllis/，不是 nonllis
  // 的 checkout，混进 checkouts: 只是噪音（design.md §11 的取舍）。
  if (isPoly) {
    lines.push("repos:");
    lines.push(...(await repoStatusLines(ws, exec, anomalies, warnings)));
  }

  // polyrepo 下任务散在多个候选根（有线=当前线+平铺；未定线=平铺+全部线目录）：
  // 用多根收集替代逐 checkout 扫描（同名取第一个候选；lines 容器被跳过）。
  const collected = isPoly ? collectWorkspaceTasks(ws) : null;

  lines.push("tasks:");
  let taskCount = 0;
  if (collected !== null) {
    for (const task of collected.entries) {
      taskCount += 1;
      // tracked 判定用任务的实际相对路径（线任务带 lines/<line>/ 前缀），否则 ls-files 永远查不中
      const tracked = await isTracked(exec, ws.checkoutRoot, task.name, taskRelPath(task));
      task.tracked = tracked === true;
      const trackedText = !isGit ? "n/a" : task.tracked ? "tracked" : "untracked (!)";
      const branchText = task.branch === null ? "-" : task.branch;
      // 行首标注任务所在的候选根（线目录 / 平铺），与 list 的 [line] 标签同一信息
      const rootLabel = task.line != null ? `tasks/lines/${task.line}` : "tasks";
      lines.push(`  ${rootLabel}  ${task.name}  ${task.status}  ${trackedText}  ${branchText}`);
    }
  }
  // 单仓路径原样：逐 checkout 渲染。polyrepo 下 rows[].tasks 恒空，此循环天然跳过。
  for (const row of rows) {
    for (const task of row.tasks) {
      taskCount += 1;
      const trackedText = !isGit ? "n/a" : task.tracked ? "tracked" : "untracked (!)";
      const branchText = task.branch === null ? "-" : task.branch;
      lines.push(`  ${display(row.label)}  ${task.name}  ${task.status}  ${trackedText}  ${branchText}`);
    }
  }
  if (taskCount === 0) {
    lines.push("  (none)");
  }

  // --- pointers ---
  const pointers = readAllPointers(ws.repoRoot);
  const legacy = readLegacyPointer(ws.repoRoot);
  lines.push("pointers:");
  for (const entry of pointers) {
    const own = entry.key === ws.sessionKey ? " (this session)" : "";
    lines.push(`  session ${entry.key.slice(0, 8)} → ${entry.pointer.task} @ ${entry.pointer.checkout}${own}`);
  }
  if (legacy !== null) {
    lines.push(`  active-task mirror → ${legacy}`);
  }
  if (pointers.length === 0 && legacy === null) {
    lines.push("  (none)");
  }

  // --- anomalies ---
  const byName = new Map<string, { row: CheckoutRow; task: TaskEntry }[]>();
  for (const row of rows) {
    for (const task of row.tasks) {
      const list = byName.get(task.name) ?? [];
      list.push({ row, task });
      byName.set(task.name, list);
    }
  }
  for (const [name, copies] of byName) {
    if (copies.length < 2) {
      continue;
    }
    const fields = new Set<string>();
    for (const field of ["status", "branch"] as const) {
      const values = copies.map((copy) => {
        if (field === "status") return copy.task.status;
        const read = readTaskJson(join(resolve(ws.repoRoot, copy.row.label), TASKS_DIR, name, "task.json"));
        return read.ok ? String(read.task.branch) : "?";
      });
      if (new Set(values).size > 1) {
        fields.add(field);
      }
    }
    anomalies.push(
      `duplicate task dir: ${name} in ${copies.map((copy) => display(copy.row.label)).join(" and ")}; task.json differs: ${[...fields].join(", ") || "unknown"}`,
    );
  }
  if (collected !== null) {
    // polyrepo 的同名冲突：collectWorkspaceTasks 已按候选序判重（目录在即算，design.md §4.2）；
    // 文案与 list 的 anomaly 同口径（rels 连接，有线时与旧文案逐字节一致；未定线跨线同名是新形态）。
    for (const dup of collected.duplicates) {
      anomalies.push(`duplicate task dir: ${dup.name} in ${dup.rels.join(" and ")}`);
    }
  }
  const withoutPointer = new Set<string>();
  if (collected !== null) {
    // polyrepo：untracked 路径直接写 git 相对路径（.nonllis/tasks/lines/<line>/<name>），
    // 拿到报告的人可以原样喂给 git 命令
    for (const task of collected.entries) {
      if (isGit && !task.tracked) {
        anomalies.push(`untracked task dir: ${taskRelPath(task)}`);
      }
      if (task.status === "in_progress" && !pointers.some((entry) => entry.pointer.task === task.name)) {
        withoutPointer.add(task.name);
      }
    }
  } else {
    for (const row of rows) {
      for (const task of row.tasks) {
        if (isGit && !task.tracked) {
          anomalies.push(`untracked task dir: ${display(row.label)}/${TASKS_DIR}/${task.name}`);
        }
        if (task.status === "in_progress" && !pointers.some((entry) => entry.pointer.task === task.name)) {
          withoutPointer.add(task.name);
        }
      }
    }
  }
  for (const name of [...withoutPointer].sort()) {
    anomalies.push(`in_progress without any pointer: ${name}`);
  }
  for (const entry of pointers) {
    // polyrepo 有线指针不能只按单仓拼法找（会误报），候选序见 pointerTargetExists
    if (!pointerTargetExists(ws, entry.pointer)) {
      anomalies.push(`pointer target missing: session ${entry.key.slice(0, 8)} → ${entry.pointer.task} @ ${entry.pointer.checkout}`);
    }
  }
  if (isGit) {
    if (collected !== null) {
      // polyrepo：历史检查在纪律根跑，路径含 lines/<line>/ 前缀
      for (const task of collected.entries) {
        if (task.tracked) {
          continue;
        }
        const rel = taskRelPath(task);
        let inHistory = false;
        try {
          const result = await exec("git", ["log", "--all", "--oneline", "--", rel], {
            cwd: ws.checkoutRoot,
            timeout: 3000,
          });
          inHistory = result.code === 0 && result.stdout.trim() !== "";
        } catch {
          warnings.push(`git log failed for ${rel}`);
        }
        if (!inHistory) {
          anomalies.push(`task dir not in any branch history: ${rel}`);
        }
      }
    } else {
      for (const row of rows) {
        for (const task of row.tasks) {
          if (task.tracked) {
            continue;
          }
          const rel = `${TASKS_DIR}/${task.name}`;
          let inHistory = false;
          try {
            const result = await exec("git", ["log", "--all", "--oneline", "--", rel], {
              cwd: resolve(ws.repoRoot, row.label),
              timeout: 3000,
            });
            inHistory = result.code === 0 && result.stdout.trim() !== "";
          } catch {
            warnings.push(`git log failed for ${display(row.label)}/${rel}`);
          }
          if (!inHistory) {
            anomalies.push(`task dir not in any branch history: ${display(row.label)}/${rel}`);
          }
        }
      }
    }
  }

  lines.push("anomalies:");
  if (anomalies.length === 0) {
    lines.push("  none");
  } else {
    for (const anomaly of anomalies) {
      lines.push(`  ${anomaly}`);
    }
  }
  for (const warning of warnings) {
    lines.push(`warning: ${warning}`);
  }

  return { ok: true, text: lines.join("\n") };
}
