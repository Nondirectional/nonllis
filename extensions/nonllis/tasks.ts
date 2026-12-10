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
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import { branch, dirtyCount } from "./git.ts";
import type { ExecFn } from "./git.ts";
import {
  clearOwnPointer,
  clearPointersForTask,
  readAllPointers,
  readLegacyPointer,
  readOwnPointer,
  writeLegacyPointer,
  writeOwnPointer,
} from "./pointers.ts";
import { isValidTaskName } from "./task-name.ts";
import { checkoutRelPath, listWorktrees, relativeCheckout, repoLevelActionError, type Workspace } from "./workspace.ts";

/** 项目内相对路径常量（design.md §2）。 */
export const NONLLIS_DIR = ".nonllis";
export const TASKS_DIR = `${NONLLIS_DIR}/tasks`;

// 这两个符号的实现在叶模块里（避免 tasks ↔ pointers 循环 import），保持从本模块导出以兼容既有调用方
export { writeFileAtomic };
export { isValidTaskName };

/** 任务状态枚举；其他值视为 task.json 损坏。 */
export type TaskStatus = "planning" | "in_progress" | "completed";

/** task.json 的 8 个固定字段（design.md §2，字段顺序即写盘顺序）。 */
export interface TaskJson {
  name: string;
  title: string;
  status: TaskStatus;
  created_at: string; // YYYY-MM-DD，本地日期
  completed_at: string | null;
  branch: string | null;
  parent: string | null;
  notes: string;
}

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
  // 用显式字面量重建对象，保证字段顺序与 design.md §2 一致（JSON.stringify 保留插入顺序）
  const ordered: TaskJson = {
    name: task.name,
    title: task.title,
    status: task.status,
    created_at: task.created_at,
    completed_at: task.completed_at,
    branch: task.branch,
    parent: task.parent,
    notes: task.notes,
  };
  writeFileAtomic(file, `${JSON.stringify(ordered, null, 2)}\n`);
}

/**
 * 读 task.json；缺字段按默认值补齐（notes→""，其余 null）。
 * status 不在枚举内 / JSON 解析失败 → 视为损坏（错误矩阵"task.json 损坏"行）。
 */
export function readTaskJson(file: string): ReadResult {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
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
  /** 指针来源：本会话文件 / repo 镜像 / checkout 本地镜像 */
  source: "session" | "legacy" | "legacy-checkout";
  /** 解析到的任务目录（绝对路径）；stale 时为 null。 */
  dir: string | null;
  /** 指针记录的 checkout 相对路径（legacy 来源为 null）。 */
  checkout: string | null;
}

/**
 * 读本会话 active 指针并处理 stale：目录在本 checkout 与指针记录的 checkout 都找不到
 * → 清掉本会话指针并返回 stale=true（design.md §9：视为 no_task，注入 "Stale pointer cleared"）。
 *
 * worktree 支持：任务目录可能只存在于 worktree（指针由那边的会话写入），因此先看本 checkout，
 * 再看指针记录的 checkout——不能因为「主仓里没有这个目录」就把别人的活任务当成 stale。
 */
export function readActiveTask(ws: Workspace): ActiveTask | null {
  const own = readOwnPointer(ws);
  if (own === null || own.task === null) {
    return null;
  }
  // M3：指针内容本身非法（如 `../x`）同样视为 stale——不能拿它去拼路径探测存在性
  if (!isValidTaskName(own.task)) {
    clearOwnPointer(ws, own.task);
    return { name: own.task, stale: true, source: own.source, dir: null, checkout: own.checkout };
  }
  const candidates = [taskDir(ws.checkoutRoot, own.task)];
  // 指针明确记录的 checkout 优先于 repoRoot（双副本 anomaly 时以指针为准）
  if (own.checkout !== null && own.checkout !== "." && own.checkout !== checkoutRelPath(ws)) {
    candidates.push(taskDir(join(ws.repoRoot, own.checkout), own.task));
  }
  // 镜像（source=legacy）住在 repoRoot：它的语义等价于 checkout "."
  const mainDir = taskDir(ws.repoRoot, own.task);
  if (!candidates.includes(mainDir)) {
    candidates.push(mainDir);
  }
  const dir = candidates.find((path) => existsSync(path)) ?? null;
  if (dir === null) {
    // 镜像来源且已被别的 checkout 的会话认领 → 只在本 checkout 视为无任务，不动共享镜像
    const sharedElsewhere =
      own.source !== "session" &&
      readAllPointers(ws.repoRoot).some((entry) => entry.pointer.task === own.task);
    if (!sharedElsewhere) {
      clearOwnPointer(ws, own.task);
    }
    return { name: own.task, stale: true, sharedElsewhere, source: own.source, dir: null, checkout: own.checkout };
  }
  return { name: own.task, stale: false, source: own.source, dir, checkout: own.checkout };
}

/** 任务目录绝对路径。 */
export function taskDir(root: string, name: string): string {
  return join(root, TASKS_DIR, name);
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
 * 生成 `MM-DD-slug` 目录名（design.md §2）。
 * - slug 参数优先；否则由 title 生成。
 * - 目录已存在：显式 slug → 报错（用户明确指定了名字，撞名应让他知道）；
 *   title 派生 slug → 追加 -2、-3 自动去重。
 */
function buildDirName(
  root: string,
  title: string,
  slug: string | undefined,
): { name: string } | { conflict: string } {
  const base = slug !== undefined && slug.trim() !== "" ? slugify(slug) : slugify(title);
  const prefix = localDate().slice(5); // "MM-DD"
  const exists = (name: string) => existsSync(join(root, TASKS_DIR, name));

  if (slug !== undefined && slug.trim() !== "" && exists(`${prefix}-${base}`)) {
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
}

/**
 * 执行一个 nonllis_task action。
 *
 * @param ws          工作区视图（checkout 根 + 主 checkout 根 + sessionKey）
 * @param packageRoot package 根（读 templates/prd.md）
 * @param exec        git 查询用的 exec 函数（运行时传 pi.exec）
 */
export async function runTaskAction(
  params: TaskActionParams,
  ws: Workspace,
  packageRoot: string,
  exec: ExecFn,
): Promise<ActionResult> {
  // M3：入口统一校验任务目录名，含路径分隔符 / `..` 的名字直接拒绝，
  // 不给 start/finish/archive/current 任何拼出 tasks/ 目录之外路径的机会
  if (params.name !== undefined && !isValidTaskName(params.name)) {
    return { ok: false, error: "invalid task name" };
  }
  switch (params.action) {
    case "create":
      return actionCreate(params, ws, packageRoot);
    case "start":
      return actionStart(params, ws, exec);
    case "finish":
      return actionFinish(params, ws);
    case "archive":
      return actionArchive(params, ws, exec);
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
): Promise<{ dir: string; checkout: string; branch: string | null } | null> {
  const here = taskDir(ws.checkoutRoot, name);
  if (existsSync(here)) {
    return { dir: here, checkout: checkoutRelPath(ws), branch: null };
  }
  const mainDir = taskDir(ws.repoRoot, name);
  if (ws.isWorktree && existsSync(mainDir)) {
    return { dir: mainDir, checkout: ".", branch: null };
  }
  for (const entry of await listWorktrees(exec, ws)) {
    if (resolve(entry.path) === resolve(ws.checkoutRoot)) {
      continue;
    }
    const dir = taskDir(entry.path, name);
    if (existsSync(dir)) {
      return { dir, checkout: relativeCheckout(ws.repoRoot, entry.path), branch: entry.branch };
    }
  }
  return null;
}

function actionCreate(
  params: TaskActionParams,
  ws: Workspace,
  packageRoot: string,
): ActionResult {
  const root = ws.checkoutRoot;
  const title = params.title?.trim();
  if (title === undefined || title === "") {
    return { ok: false, error: "nonllis_task create requires a non-empty `title`." };
  }

  const built = buildDirName(root, title, params.slug);
  if ("conflict" in built) {
    return {
      ok: false,
      error: `Task directory already exists: .nonllis/tasks/${built.conflict}. Choose another slug or archive the old task.`,
    };
  }
  const name = built.name;
  const dir = taskDir(root, name);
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
  };
  writeTaskJson(join(dir, "task.json"), task);
  // 模板首行 `# <title>` 换成真实标题；其余占位原样保留（brainstorm 阶段来填）
  writeFileSync(join(dir, "prd.md"), template.replace("# <title>", `# ${title}`), "utf8");
  // branch 在 start 才记录；create 只建指针（仓库级镜像 + 本会话文件）
  writeOwnPointer(ws, name, null);

  return {
    ok: true,
    text: [
      `Created .nonllis/tasks/${name}`,
      `Status: planning`,
      `Next: fill in prd.md (Goal / Requirements / Acceptance Criteria). Load the nonllis-brainstorm skill if requirements are unclear, and get user approval before calling nonllis_task with action start.`,
    ].join("\n"),
  };
}

async function actionStart(
  params: TaskActionParams,
  ws: Workspace,
  exec: ExecFn,
): Promise<ActionResult> {
  const active = readActiveTask(ws);
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return {
      ok: false,
      error:
        "No active task. Pass `name`, or create one first with nonllis_task action create.",
    };
  }
  const located = await locateTaskDir(ws, exec, name);
  if (located === null) {
    return {
      ok: false,
      error: `Task ${name} not found in this checkout, the main checkout, or any linked worktree.`,
    };
  }
  const dir = located.dir;
  const read = readTaskJson(join(dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Cannot start ${name}: ${read.problem}.` };
  }
  // 幂等：本会话**自己写的**指针已经持有这个已开始的任务 → 不重写指针/镜像，返回 Started
  // （design §4.1 矩阵第一行；镜像来源不算「本会话持有」，要走收养路径建立本会话指针）
  if (
    read.task.status === "in_progress" &&
    active !== null &&
    !active.stale &&
    active.source === "session" &&
    active.name === name
  ) {
    return {
      ok: true,
      text: `Started ${name}\nStatus: in_progress (already active in this session; pointer unchanged)\nBranch: ${read.task.branch ?? "n/a"}`,
    };
  }
  // 收养：任务已 in_progress 但本会话没有指针（典型场景：主仓 start 过，worktree 里首次进入）
  // ——不再报 already in_progress，否则 worktree 侧的指针永远建不起来（non-erp 的 worktree 指针死锁）。
  if (read.task.status === "in_progress") {
    const branchName = await branch(exec, ws.checkoutRoot);
    writeOwnPointer(ws, name, branchName, located.checkout);
    const notes: string[] = [];
    if (read.task.branch !== null && branchName !== null && read.task.branch !== branchName) {
      notes.push(`Branch note: task.json records ${read.task.branch}, this checkout is on ${branchName}.`);
    }
    const others = readAllPointers(ws.repoRoot).filter(
      (entry) => entry.key !== ws.sessionKey && entry.pointer.task === name,
    );
    if (others.length > 0) {
      const otherCheckout = others[0].pointer.checkout === "." ? "main" : others[0].pointer.checkout;
      notes.push(`Note: also active in session ${others[0].key.slice(0, 8)} at ${otherCheckout}.`);
    }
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
  const prdFile = join(dir, "prd.md");
  let prd: string;
  try {
    prd = readFileSync(prdFile, "utf8");
  } catch {
    return {
      ok: false,
      error: `prd.md not found in .nonllis/tasks/${name}/. Write it before start.`,
    };
  }
  const validation = validatePrd(prd);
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

  // branch 记录：非 git 仓库为 null（错误矩阵最后一行），不阻塞 start
  const branchName = await branch(exec, ws.checkoutRoot);
  read.task.status = "in_progress";
  read.task.branch = branchName;
  writeTaskJson(join(dir, "task.json"), read.task);
  writeOwnPointer(ws, name, branchName, located.checkout);

  return {
    ok: true,
    text: `Started ${name}\nStatus: in_progress\nBranch: ${branchName ?? "n/a (not a git repo)"}`,
  };
}

function actionFinish(params: TaskActionParams, ws: Workspace): ActionResult {
  const active = readActiveTask(ws);
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return { ok: false, error: "No active task to finish. Pass `name` if you meant a specific task." };
  }
  const dir = active !== null && active.name === name && active.dir !== null
    ? active.dir
    : taskDir(ws.checkoutRoot, name);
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

async function actionArchive(
  params: TaskActionParams,
  ws: Workspace,
  exec: ExecFn,
): Promise<ActionResult> {
  // 收口守卫：archive 是仓库级动作，只在主 checkout 执行（worktree 里只做实现与提交）。
  // 注意用 readOwnPointer（无副作用）取名字：readActiveTask 可能清理 stale 指针 = 写盘，守卫生效前不能写。
  if (ws.isWorktree) {
    const own = readOwnPointer(ws);
    const guardName = params.name ?? (own !== null && own.task !== null ? own.task : undefined);
    return { ok: false, error: await repoLevelActionError(exec, ws, "archive", guardName) };
  }
  const root = ws.checkoutRoot;
  const active = readActiveTask(ws);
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
  // B1：先读 task.json——失败直接返回，状态与目录都不动
  const read = readTaskJson(join(dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Cannot archive ${name}: ${read.problem}.` };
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

  // B1：先移动目录（rename 同一文件系统内原子），成功后再写归档位置的 task.json。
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
  read.task.status = "completed";
  read.task.completed_at = date;
  try {
    writeTaskJson(join(dest, "task.json"), read.task);
  } catch (e) {
    return {
      ok: false,
      error: `Directory was moved to ${dest} but task.json was NOT updated (${(e as Error).message}). Fix manually: set status "completed" and completed_at "${date}" in that task.json.`,
    };
  }

  // 清掉所有指向它的会话指针 + 镜像（多窗口收口，design.md §3.2）
  const cleared = clearPointersForTask(ws.repoRoot, name);

  return {
    ok: true,
    text: [
      `Archived ${name} → .nonllis/tasks/archive/${month}/${name}`,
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
}

/** 读某个 checkout 的 `.nonllis/tasks/` 一级任务目录（不含 archive）。 */
function readCheckoutTasks(checkoutRoot: string): TaskEntry[] {
  const tasksRoot = join(checkoutRoot, TASKS_DIR);
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(tasksRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: TaskEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "archive") {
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
    });
  }
  return out;
}

/** 任务目录是否被 git 跟踪（`git ls-files --error-unmatch`）；非 git 返回 null。 */
async function isTracked(exec: ExecFn, checkoutRoot: string, name: string): Promise<boolean | null> {
  try {
    const result = await exec(
      "git",
      ["ls-files", "--error-unmatch", "--", `${TASKS_DIR}/${name}`],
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

  const active = readActiveTask(ws);
  const otherSessions = new Map<string, string>(); // task -> session key 前 8 位
  for (const entry of readAllPointers(ws.repoRoot)) {
    if (entry.key === ws.sessionKey) {
      continue;
    }
    if (!otherSessions.has(entry.pointer.task)) {
      otherSessions.set(entry.pointer.task, entry.key.slice(0, 8));
    }
  }

  // 按 created_at 倒序（design.md §3.5）；损坏条目（无日期）沉底
  const entries = readCheckoutTasks(ws.checkoutRoot).sort((a, b) => {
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
    const suffix = tags.length === 0 ? "" : `  (${tags.join(", ")})`;
    return `${mark}${entry.name}  ${entry.status}  ${entry.title}${suffix}`;
  });
  if (active !== null) {
    lines.push(`(active: ${active.name})`);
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
 * `status` —— 多 checkout 体检（prd R7）。
 * 四段：checkouts / tasks / pointers / anomalies；每段采集失败降级为 warning 行，整体仍 ok:true。
 */
async function actionStatus(ws: Workspace, exec: ExecFn): Promise<ActionResult> {
  const warnings: string[] = [];
  const worktrees = await listWorktrees(exec, ws);
  const isGit = worktrees.length > 0;
  if (!isGit) {
    warnings.push("not a git repository (worktree / tracked / history checks skipped)");
  }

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
    const tasks = readCheckoutTasks(path);
    for (const task of tasks) {
      const tracked = await isTracked(exec, path, task.name);
      task.tracked = tracked === true;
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

  lines.push("tasks:");
  let taskCount = 0;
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
  const anomalies: string[] = [];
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
  const withoutPointer = new Set<string>();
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
  for (const name of [...withoutPointer].sort()) {
    anomalies.push(`in_progress without any pointer: ${name}`);
  }
  for (const entry of pointers) {
    const dir = taskDir(join(ws.repoRoot, entry.pointer.checkout), entry.pointer.task);
    if (!existsSync(dir)) {
      anomalies.push(`pointer target missing: session ${entry.key.slice(0, 8)} → ${entry.pointer.task} @ ${entry.pointer.checkout}`);
    }
  }
  if (isGit) {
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
