/**
 * tasks.ts — 任务系统：`nonllis_task` 工具的六个 action、task.json 读写、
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
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { branch } from "./git.ts";
import type { ExecFn } from "./git.ts";

/** 项目内相对路径常量（design.md §2）。 */
export const NONLLIS_DIR = ".nonllis";
export const TASKS_DIR = `${NONLLIS_DIR}/tasks`;
const RUNTIME_DIR = `${NONLLIS_DIR}/RUNTIME`;
const ACTIVE_FILE = `${RUNTIME_DIR}/active-task`;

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

/** 六个 action。 */
export type TaskAction = "create" | "start" | "finish" | "archive" | "list" | "current";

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

/**
 * 原子写文本：先写同目录 tmp 文件，再 rename 覆盖目标。
 * rename 在同一文件系统内是原子的，读者要么看到旧内容要么看到新内容。
 * journal.ts 复用（导出而非复制，保证全 package 只有一种原子写实现）。
 */
export function writeFileAtomic(file: string, content: string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, file);
}

/** 按 design 固定字段顺序与格式（2 空格缩进 + 尾随换行）原子写 task.json。 */
function writeTaskJson(file: string, task: TaskJson): void {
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
// active-task 指针
// ---------------------------------------------------------------------------

/** 读指针内容（任务目录名）；不存在返回 null。 */
export function readPointer(root: string): string | null {
  try {
    const raw = readFileSync(join(root, ACTIVE_FILE), "utf8").trim();
    return raw === "" ? null : raw;
  } catch {
    return null;
  }
}

/** 写 / 清指针。name 为 null 表示删除指针文件。 */
export function writePointer(root: string, name: string | null): void {
  const file = join(root, ACTIVE_FILE);
  if (name === null) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(join(root, RUNTIME_DIR), { recursive: true });
  writeFileAtomic(file, name);
}

/**
 * 读 active 指针并处理 stale：指针指向的目录不存在 → 删除指针并返回 stale=true
 * （design.md §9：视为 no_task，注入 "Stale pointer cleared" 提示）。
 */
export function readActiveTask(root: string): { name: string; stale: boolean } | null {
  const name = readPointer(root);
  if (name === null) {
    return null;
  }
  // M3：指针内容本身非法（如 `../x`）同样视为 stale——不能拿它去拼路径探测存在性
  if (!isValidTaskName(name) || !existsSync(join(root, TASKS_DIR, name))) {
    writePointer(root, null);
    return { name, stale: true };
  }
  return { name, stale: false };
}

/** 任务目录绝对路径。 */
export function taskDir(root: string, name: string): string {
  return join(root, TASKS_DIR, name);
}

/**
 * 任务目录名合法性（review M3）：只允许单段纯目录名。
 * 含 `/`、`\\`、空字符会逃出 `.nonllis/tasks/`；`.` / `..` 是特殊目录段；空白名等于没给。
 * 工具入口与 active 指针解析都走这一道，非法一律按错误 / stale 处理。
 */
export function isValidTaskName(name: string): boolean {
  return name.trim() !== "" && !/[/\\\0]/.test(name) && name !== "." && name !== "..";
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
 * @param root        项目根（含 `.nonllis/`）
 * @param packageRoot package 根（读 templates/prd.md）
 * @param exec        git 查询用的 exec 函数（运行时传 pi.exec）
 */
export async function runTaskAction(
  params: TaskActionParams,
  root: string,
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
      return actionCreate(params, root, packageRoot);
    case "start":
      return actionStart(params, root, exec);
    case "finish":
      return actionFinish(params, root);
    case "archive":
      return actionArchive(params, root);
    case "list":
      return actionList(root);
    case "current":
      return actionCurrent(root);
  }
}

function actionCreate(
  params: TaskActionParams,
  root: string,
  packageRoot: string,
): ActionResult {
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
  writePointer(root, name);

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
  root: string,
  exec: ExecFn,
): Promise<ActionResult> {
  const active = readActiveTask(root);
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return {
      ok: false,
      error:
        "No active task. Pass `name`, or create one first with nonllis_task action create.",
    };
  }
  const dir = taskDir(root, name);
  const read = readTaskJson(join(dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Cannot start ${name}: ${read.problem}.` };
  }
  if (read.task.status === "in_progress") {
    return { ok: false, error: `Task ${name} is already in_progress.` };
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
  const branchName = await branch(exec, root);
  read.task.status = "in_progress";
  read.task.branch = branchName;
  writeTaskJson(join(dir, "task.json"), read.task);
  writePointer(root, name);

  return {
    ok: true,
    text: `Started ${name}\nStatus: in_progress\nBranch: ${branchName ?? "n/a (not a git repo)"}`,
  };
}

function actionFinish(params: TaskActionParams, root: string): ActionResult {
  const active = readActiveTask(root);
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return { ok: false, error: "No active task to finish. Pass `name` if you meant a specific task." };
  }
  const dir = taskDir(root, name);
  const read = readTaskJson(join(dir, "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Cannot finish ${name}: ${read.problem}.` };
  }

  // 清指针的规则（design.md §3.5）：省略 name（即取 active）→ 清；
  // 显式 name → 仅当指针正指向它才清（避免误清别的窗口的任务指针）。
  if (params.name === undefined || active?.name === name) {
    writePointer(root, null);
  }

  return {
    ok: true,
    text: `Finished ${name}\nStatus: ${read.task.status} (unchanged)\nActive task pointer cleared.`,
  };
}

function actionArchive(params: TaskActionParams, root: string): ActionResult {
  const active = readActiveTask(root);
  const name = params.name ?? active?.name;
  if (name === undefined) {
    return { ok: false, error: "No active task to archive. Pass `name` if you meant a specific task." };
  }
  const dir = taskDir(root, name);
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

  // 清指向它的 active 指针（design.md §3.5 archive 行）
  if (readPointer(root) === name) {
    writePointer(root, null);
  }

  return {
    ok: true,
    text: `Archived ${name} → .nonllis/tasks/archive/${month}/${name}`,
  };
}

function actionList(root: string): ActionResult {
  const tasksRoot = join(root, TASKS_DIR);
  if (!existsSync(tasksRoot)) {
    return {
      ok: false,
      error: ".nonllis/tasks/ does not exist. Run /nonllis-init to create the skeleton.",
    };
  }

  const active = readActiveTask(root);
  const entries: { name: string; created_at: string; status: string; title: string }[] = [];
  for (const entry of readdirSync(tasksRoot, { withFileTypes: true })) {
    // 只扫一级任务目录；archive/ 单独处理，不进列表
    if (!entry.isDirectory() || entry.name === "archive") {
      continue;
    }
    const read = readTaskJson(join(tasksRoot, entry.name, "task.json"));
    if (!read.ok) {
      // task.json 损坏：标 broken 而不是整条失败（design.md §9）
      entries.push({
        name: entry.name,
        created_at: "",
        status: "broken",
        title: `(unreadable task.json: ${read.problem})`,
      });
      continue;
    }
    entries.push({
      name: entry.name,
      created_at: read.task.created_at,
      status: read.task.status,
      title: read.task.title,
    });
  }

  if (entries.length === 0) {
    return { ok: true, text: "No tasks. Create one with nonllis_task action create." };
  }

  // 按 created_at 倒序（design.md §3.5）；损坏条目（无日期）沉底
  entries.sort((a, b) => {
    if (a.created_at !== b.created_at) {
      return b.created_at.localeCompare(a.created_at);
    }
    return b.name.localeCompare(a.name);
  });

  const lines = entries.map((entry) => {
    const mark = active?.name === entry.name ? "* " : "  ";
    return `${mark}${entry.name}  ${entry.status}  ${entry.title}`;
  });
  if (active !== null) {
    lines.push(`(active: ${active.name})`);
  }
  return { ok: true, text: lines.join("\n") };
}

function actionCurrent(root: string): ActionResult {
  // 注意：这里不能直接用 readActiveTask（它会先删指针，导致 stale 信息丢失），
  // 先读原始指针自己判断，把清理动作汇报给模型/用户
  const name = readPointer(root);
  if (name === null) {
    return { ok: true, text: "No active task." };
  }
  if (!isValidTaskName(name) || !existsSync(taskDir(root, name))) {
    writePointer(root, null);
    return {
      ok: true,
      text: `Stale active-task pointer cleared: ${name} (invalid or directory missing).\nNo active task.`,
    };
  }
  const read = readTaskJson(join(taskDir(root, name), "task.json"));
  if (!read.ok) {
    return { ok: false, error: `Active task ${name} is broken: ${read.problem}.` };
  }
  return { ok: true, text: `${read.task.name} (${read.task.status}) ${read.task.title}` };
}
