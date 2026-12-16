/**
 * worktree.ts — `nonllis_worktree` 的四个动作。
 *
 * 分工：`.nonllis/worktree.json` 说「worktree 在哪、分支叫什么、谁来创建」，本模块负责
 * 状态迁移（up/merge/down）与体检（status）。项目脚本只出现在 hooks 里，nonllis 不猜项目语义
 * （slot、端口、compose project 都是项目知识）。
 *
 * 三条贯穿全文件的约束：
 * 1. 守卫先于写盘：所有拒绝路径都发生在任何 fs/git 写操作之前（测试用整棵 .nonllis 的哈希断言）。
 * 2. 只搬不复制：任务目录用 rename 跟着分支走，复制正是 P1 doctor 里「双副本」anomaly 的成因。
 * 3. 失败不回滚已创建的 worktree：`git worktree remove --force` 可能删掉 hook 写进去的 slot/env，
 *    保留现场 + 报告 + 给 down 指令比「看起来干净的半成品」安全。
 */

import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { dirtyCount, type ExecFn } from "./git.ts";
import { clearOwnPointer, readAllPointers, readOwnPointer, writeOwnPointer } from "./pointers.ts";
import {
  allocateSlot,
  listWorktreeStates,
  portMap,
  readWorktreeState,
  removeWorktreeState,
  renderEnvFiles,
  runSteps,
  writeWorktreeState,
} from "./provision.ts";
import {
  isValidTaskName,
  readTaskJson,
  taskDir,
  taskDirsFor,
  writeTaskJson,
  type ActionResult,
  type TaskJson,
} from "./tasks.ts";
import { loadReposConfig } from "./repos-config.ts";
import { canonicalPath, isValidLineName, listWorktrees, relativeCheckout, worktreeListOf, type Workspace, type WorktreeEntry } from "./workspace.ts";
import {
  loadWorktreeConfig,
  renderTemplate,
  slugForTask,
  type HookConfig,
  type HookName,
  type TemplateVars,
  type WorktreeConfig,
} from "./worktree-config.ts";

/** 工具动作；与 index.ts 的 StringEnum 保持一致（测试按此枚举断言）。 */
export type WorktreeAction = "up" | "merge" | "down" | "status";

export interface WorktreeParams {
  action: WorktreeAction;
  /** 目标任务目录名；省略取本会话指针。 */
  task?: string;
  /** 显式 slug（默认由任务名去日期前缀推导）。 */
  slug?: string;
  /** up 的基线分支/提交；默认主 checkout 当前分支。 */
  base?: string;
  /** down：允许拆掉 in_progress / 脏 / 未提交任务目录的 worktree。up：只放行空目录残留。 */
  force?: boolean;
  /** merge：允许 worktree 有未提交改动（任务目录本身不算脏）。 */
  allow_dirty?: boolean;
  /** merge/down：跳过项目 hook，使用内建 git 行为。 */
  no_hook?: boolean;
}

/** 动作执行时可选的取消信号（/stop 能杀掉长跑 hook）。 */
export interface WorktreeRunOptions {
  signal?: AbortSignal;
}

/** git 查询超时：worktree 列表/状态都不该拖住对话。 */
const GIT_TIMEOUT_MS = 10_000;

/** hook 输出回传上限（每个流）。 */
const OUTPUT_LIMIT = 4096;

/** 任务目录相对 checkout 的路径前缀（用于判定「脏」时排除任务目录本身）。 */
const TASK_PREFIX = ".nonllis/tasks/";

interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
  killed: boolean;
}

/** 跑一条 git 命令；异常也收敛成 code=1，调用方只需看 code/stderr。 */
async function git(
  exec: ExecFn,
  cwd: string,
  args: string[],
  timeout = GIT_TIMEOUT_MS,
): Promise<GitResult> {
  try {
    const result = await exec("git", args, { cwd, timeout });
    return { code: result.code, stdout: result.stdout, stderr: result.stderr, killed: result.killed ?? false };
  } catch (error) {
    return { code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error), killed: false };
  }
}

/** 取文本尾部并加截断标记（hook 输出可能很长，回传给模型只会浪费上下文）。 */
function tail(text: string, limit = OUTPUT_LIMIT): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) {
    return trimmed;
  }
  return `… (truncated)\n${trimmed.slice(-limit)}`;
}

/** 单个文件的展示用绝对路径。 */
function fileUnder(root: string, ...parts: string[]): string {
  return join(root, ...parts);
}

/** 任务目录是否已提交到指定 checkout 的当前分支（`git ls-files --error-unmatch`）。 */
async function taskCommitted(exec: ExecFn, checkout: string, task: string): Promise<boolean> {
  const result = await git(exec, checkout, ["ls-files", "--error-unmatch", "--", `${TASK_PREFIX}${task}`]);
  return result.code === 0;
}

/**
 * worktree 的未提交改动。任务目录只有**整体未跟踪**时才整块放过（up 刚搬进来的形态：
 * 它随分支走，未提交时必然是 untracked）。一旦任务目录里有任何已被跟踪的文件，
 * 目录里的新增/修改/删除全部算脏——否则 `git worktree remove --force` 会静默丢掉
 * 「已跟踪 task.json + 新增未跟踪 design.md」这种半提交状态。
 */
async function uncommittedFiles(
  exec: ExecFn,
  cwd: string,
  task: string,
): Promise<{ files: string[]; taskTracked: boolean } | null> {
  const result = await git(exec, cwd, ["status", "--porcelain"]);
  if (result.code !== 0) {
    return null;
  }
  const taskTracked = await taskCommitted(exec, cwd, task);
  const prefix = `${TASK_PREFIX}${task}`;
  const files: string[] = [];
  for (const line of result.stdout.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    // 形如 ` M path` / `?? path` / `R  old -> new`
    const raw = line.slice(3);
    const path = raw.includes(" -> ") ? raw.split(" -> ").pop()! : raw;
    const cleaned = path.replace(/^"|"$/g, "").replace(/\/$/, "");
    // git 会把完全未跟踪的目录折叠成 `?? .nonllis/`，所以父目录也要算进来
    const underTaskDir =
      cleaned === prefix || cleaned.startsWith(`${prefix}/`) || prefix.startsWith(`${cleaned}/`);
    if (underTaskDir && !taskTracked) {
      continue;
    }
    files.push(cleaned);
  }
  return { files, taskTracked };
}

/** 在 `git worktree list` 的结果里按规范化路径找条目。 */
function findEntry(entries: WorktreeEntry[], path: string): WorktreeEntry | null {
  const target = canonicalPath(path);
  for (const entry of entries) {
    if (canonicalPath(entry.path) === target) {
      return entry;
    }
  }
  return null;
}

/** 任务解析：显式参数优先，否则取本会话指针；两者都没有时给出可操作提示。 */
function resolveTaskName(
  params: WorktreeParams,
  ws: Workspace,
): { ok: true; name: string } | { ok: false; error: string } {
  if (params.task !== undefined) {
    const name = params.task.trim();
    if (!isValidTaskName(name)) {
      return { ok: false, error: `invalid task name: ${params.task}` };
    }
    return { ok: true, name };
  }
  // 用 readOwnPointer 而不是 readActiveTask：后者在 stale 时会写墓碑，
  // 而这里跑在所有守卫之前（R6：拒绝路径必须零写盘）。stale 清理留给 nonllis_task。
  const own = readOwnPointer(ws);
  if (own === null || own.task === null) {
    return { ok: false, error: "no active task in this session; pass task: <name>" };
  }
  // legacy 镜像不做校验（pointers.ts 交给 readActiveTask 处理），而这里绕过了那一层：
  // 名字会进 taskDir()/模板渲染，必须在入口挡住 `../` 之类的路径
  if (!isValidTaskName(own.task)) {
    return { ok: false, error: "invalid task name in the session pointer; pass task: <name>" };
  }
  return { ok: true, name: own.task };
}

/** 模板变量集合（静态占位符 + 动态 `port.<name>`，见 worktree-config.ts 的 TemplateVars）。 */
function templateVars(
  ws: Workspace,
  task: string,
  slug: string,
  base: string,
  branch: string,
): TemplateVars {
  return { repo: basename(ws.repoRoot), slug, task, base, branch };
}

interface WorktreePlan {
  task: string;
  slug: string;
  branch: string;
  path: string;
  base: string;
}

/**
 * 计算目标 worktree 的路径与分支。
 * slug 不合法、模板未知占位符都已在校验期处理；这里只关心 base 与最终路径。
 */
async function planWorktree(
  ws: Workspace,
  config: WorktreeConfig,
  task: string,
  params: WorktreeParams,
  exec: ExecFn,
): Promise<{ ok: true; plan: WorktreePlan } | { ok: false; error: string }> {
  const slugResult = slugForTask(task, params.slug);
  if (!slugResult.ok) {
    return slugResult;
  }
  const { slug } = slugResult;
  let base = params.base;
  if (base === undefined) {
    const current = await git(exec, ws.repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const name = current.code === 0 ? current.stdout.trim() : "";
    base = name === "" || name === "HEAD" ? "main" : name;
  }
  const branch = renderTemplate(config.branch, templateVars(ws, task, slug, base, ""));
  const path = resolve(ws.repoRoot, renderTemplate(config.root, templateVars(ws, task, slug, base, branch)));
  // 校验期用 sample vars 判过逃逸，这里再用真实变量复核一次（{base} 可能渲染出 `.` 之类）
  const rel = relative(ws.repoRoot, path);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    return { ok: false, error: `rendered worktree path is inside the main checkout: ${path}` };
  }
  // 分支名合法性交给 git 自己判，避免 hook 模式下把一个非法名字传给项目脚本
  const refCheck = await git(exec, ws.repoRoot, ["check-ref-format", "--branch", branch]);
  if (refCheck.code !== 0) {
    return { ok: false, error: `invalid branch name: ${branch} (from branch template "${config.branch}")` };
  }
  return { ok: true, plan: { task, slug, branch, path, base } };
}

interface HookRun {
  ok: boolean;
  code: number;
  killed: boolean;
  stdout: string;
  stderr: string;
  seconds: number;
}

/** 跑一条 hook：argv 渲染占位符，不经 shell，cwd 固定在主 checkout。 */
async function runHook(
  exec: ExecFn,
  name: HookName,
  hook: HookConfig,
  vars: TemplateVars,
  cwd: string,
  options: WorktreeRunOptions,
): Promise<HookRun> {
  const argv = hook.command.map((part) => renderTemplate(part, vars));
  const started = Date.now();
  try {
    const result = await exec(argv[0], argv.slice(1), {
      cwd,
      timeout: hook.timeout_seconds * 1000,
      signal: options.signal,
    });
    return {
      ok: result.code === 0 && result.killed === false,
      code: result.code,
      killed: result.killed ?? false,
      stdout: result.stdout,
      stderr: result.stderr,
      seconds: (Date.now() - started) / 1000,
    };
  } catch (error) {
    return {
      ok: false,
      code: -1,
      killed: false,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
      seconds: (Date.now() - started) / 1000,
    };
  }
}

/** hook 结果的展示块（exit code + 时长 + 两路输出尾部）。 */
function hookReport(label: string, run: HookRun): string {
  const lines = [`Hook ${label}: exit ${run.code} (${run.seconds.toFixed(1)}s)`];
  const out = tail(run.stdout);
  const err = tail(run.stderr);
  if (out !== "") {
    lines.push(`--- stdout ---\n${out}`);
  }
  if (err !== "") {
    lines.push(`--- stderr ---\n${err}`);
  }
  return lines.join("\n");
}

/** 任务目录的 task.json 位置：worktree 优先，其次主 checkout（建任务后没搬过的情况）。 */
function locateTaskJson(ws: Workspace, name: string, worktreePath?: string): string | null {
  const candidates = [
    ...(worktreePath === undefined ? [] : [fileUnder(worktreePath, TASK_PREFIX, name, "task.json")]),
    fileUnder(ws.repoRoot, TASK_PREFIX, name, "task.json"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** 读 task.json 并归一成「找不到」/「读不懂」两类错误。 */
function loadTask(
  ws: Workspace,
  name: string,
  worktreePath?: string,
): { ok: true; task: TaskJson; file: string } | { ok: false; error: string } {
  const file = locateTaskJson(ws, name, worktreePath);
  if (file === null) {
    return { ok: false, error: `task ${name} not found in ${ws.repoRoot} or its worktrees` };
  }
  const read = readTaskJson(file);
  if (!read.ok) {
    return { ok: false, error: `cannot read ${file}: ${read.problem}` };
  }
  return { ok: true, task: read.task, file };
}

/** 任务是否已归档到主 checkout（`tasks/archive/*\/<name>`）。 */
function isArchivedInMain(repoRoot: string, name: string): boolean {
  const archiveRoot = join(repoRoot, ".nonllis", "tasks", "archive");
  let months: string[];
  try {
    months = readdirSync(archiveRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return false;
  }
  return months.some((month) => existsSync(join(archiveRoot, month, name)));
}

/** 目录内容签名（路径 + 内容），用于区分「已合流的同内容副本」与「真的分叉」。 */
function dirSignature(dir: string): string {
  const hash = createHash("sha256");
  const walk = (current: string, prefix: string): void => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(current, entry.name), rel);
      } else {
        try {
          readFileSync(join(current, entry.name));
          hash.update(`${rel}\n${readFileSync(join(current, entry.name), "utf8")}\n`);
        } catch {
          // 读不到就只算文件名——足以让「明显不同」的副本被判为不同
          hash.update(`${rel}\n?\n`);
        }
      }
    }
  };
  walk(dir, "");
  return hash.digest("hex");
}

/** hook 命令首项是否可执行（含 `/` 时按 repoRoot 解析，否则在 PATH 里找）。 */
function isCommandExecutable(repoRoot: string, command: string): boolean {
  const candidates = command.includes("/")
    ? [isAbsolute(command) ? command : resolve(repoRoot, command)]
    : (process.env.PATH ?? "")
        .split(":")
        .filter((dir) => dir !== "")
        .map((dir) => join(dir, command));
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      // 继续找下一个
    }
  }
  return false;
}

/** 列出某个 checkout 里的任务目录名（跳过 archive）。 */
function listTaskNames(checkout: string): string[] {
  const dir = fileUnder(checkout, ".nonllis", "tasks");
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "archive" && isValidTaskName(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// up
// ---------------------------------------------------------------------------

/** 声明式装配结果：补齐后的模板变量 + 要进状态文件的字段。 */
interface Provisioned {
  vars: TemplateVars;
  state: { slot?: number; ports?: Record<string, number>; project?: string; env: string[] };
  reports: string[];
}

/**	eslot 号的注入行形态（非负整数），非法返回 null。 */
function intOrNull(value: string | undefined): number | null {
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
}

/**
 * `create:"nonllis"` 下 worktree 建好后的声明式装配：slot → env → steps.up。
 * 没配 slots/env/steps 时全部跳过，返回空结果（旧配置的字节行为不变）。
 * 失败即停，调用方保证此时任务目录未搬。
 */
async function provisionUp(
  exec: ExecFn,
  ws: Workspace,
  config: WorktreeConfig,
  plan: WorktreePlan,
  vars: TemplateVars,
  options: WorktreeRunOptions,
): Promise<({ ok: true } & Provisioned) | { ok: false; error: string }> {
  let stateVars: TemplateVars = vars;
  const state: Provisioned["state"] = { env: [] };
  const collected: string[] = [];
  if (config.slots !== undefined) {
    // 其他 worktree 的 env 文件是占用源之一：git worktree list 里除主仓与本次目标之外的路径
    const others = (await listWorktrees(exec, ws))
      .map((entry) => entry.path)
      .filter((path) => canonicalPath(path) !== canonicalPath(ws.repoRoot) && canonicalPath(path) !== canonicalPath(plan.path))
      .filter((path) => existsSync(path));
    const allocation = await allocateSlot(exec, ws.repoRoot, config.slots, config.env, others, { signal: options.signal });
    if (!allocation.ok) {
      return allocation;
    }
    const slot = String(allocation.value.slot);
    if (config.slots.project !== undefined) {
      const project = renderTemplate(config.slots.project, { ...stateVars, slot });
      const missing = /\{([A-Za-z0-9_.-]+)\}/.exec(project);
      if (missing !== null) {
        return { ok: false, error: `slots.project renders {${missing[1]}} with no value — configure slots or drop the placeholder` };
      }
      stateVars = { ...stateVars, project };
    }
    stateVars = {
      ...stateVars,
      slot,
      ...Object.fromEntries(Object.entries(allocation.value.ports).map(([groupName, port]) => [`port.${groupName}`, String(port)])),
    };
    state.slot = allocation.value.slot;
    state.ports = allocation.value.ports;
    state.project = stateVars.project;
    collected.push(`Slot: ${slot} (ports ${Object.entries(allocation.value.ports).map(([n, p]) => `${n}=${p}`).join(", ")})`);
    for (const line of allocation.value.evidence) {
      collected.push(`  occupied: ${line}`);
    }
  }
  if (config.env !== undefined && config.env.length > 0) {
    const rendered = renderEnvFiles(plan.path, ws.repoRoot, config.env, stateVars);
    if (!rendered.ok) {
      return rendered;
    }
    state.env = rendered.value.map((entry) => entry.target);
    for (const entry of rendered.value) {
      const applied = Object.entries(entry.applied)
        .map(([key, value]) => `${key}=${value}`)
        .join(", ");
      collected.push(`Env: ${entry.target}${applied === "" ? "" : ` (${applied})`}`);
    }
  }
  if (config.steps?.up !== undefined) {
    const run = await runSteps(exec, "up", config.steps.up, stateVars, plan.path, { signal: options.signal });
    if (!run.ok) {
      return run;
    }
    collected.push(...run.value);
  }
  return { ok: true, vars: stateVars, state, reports: collected };
}

async function actionUp(
  params: WorktreeParams,
  ws: Workspace,
  config: WorktreeConfig,
  exec: ExecFn,
  options: WorktreeRunOptions,
): Promise<ActionResult> {
  if (ws.isWorktree) {
    return { ok: false, error: `up must run in the main checkout: ${ws.repoRoot}` };
  }
  const resolved = resolveTaskName(params, ws);
  if (!resolved.ok) {
    return resolved;
  }
  const { name } = resolved;

  const sourceDir = taskDir(ws.repoRoot, name);
  if (!existsSync(sourceDir)) {
    return {
      ok: false,
      error: `task ${name} is not in this checkout (${sourceDir}); run nonllis_task list to see where it lives`,
    };
  }

  const planned = await planWorktree(ws, config, name, params, exec);
  if (!planned.ok) {
    return planned;
  }
  const { plan } = planned;

  // --- 守卫（全部在写盘之前）---
  const entries = await listWorktrees(exec, ws);
  const registered = findEntry(entries, plan.path);
  if (registered !== null) {
    return { ok: false, error: `worktree is already registered: ${plan.path} (${registered.branch ?? "detached"})` };
  }
  const branchExists = await git(exec, ws.repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${plan.branch}`]);
  if (branchExists.code === 0) {
    return { ok: false, error: `branch already exists: ${plan.branch} — pick another slug or delete the branch first` };
  }
  for (const entry of entries) {
    if (canonicalPath(entry.path) === canonicalPath(ws.repoRoot)) {
      continue;
    }
    if (existsSync(fileUnder(entry.path, TASK_PREFIX, name))) {
      return { ok: false, error: `task ${name} already lives in the worktree ${entry.path} — adopt it there instead` };
    }
  }
  // base 上若已提交过同名任务目录，新 worktree 会自带一份副本 → 搬进去就成了两份。
  // 这条预检放在任何写盘（含 force 清空目录）之前。
  const onBase = await git(exec, ws.repoRoot, ["cat-file", "-e", `${plan.base}:${TASK_PREFIX}${name}`]);
  if (onBase.code === 0) {
    return {
      ok: false,
      error: [
        `the task dir is already committed on ${plan.base} (${TASK_PREFIX}${name}) — the new worktree would get a second copy.`,
        `Keep the task dir uncommitted before up: it gets committed on the task branch instead.`,
      ].join("\n"),
    };
  }
  if (existsSync(plan.path)) {
    if (!params.force) {
      return {
        ok: false,
        error: `path already exists: ${plan.path} — pass force: true only if it is an empty leftover`,
      };
    }
    if (!statSync(plan.path).isDirectory()) {
      return { ok: false, error: `path exists and is a file, not a directory: ${plan.path}` };
    }
    if (readdirSync(plan.path).length > 0) {
      return { ok: false, error: `path exists and is not empty: ${plan.path}` };
    }
    rmSync(plan.path, { recursive: true, force: true });
  }


  // --- 创建 worktree ---
  // 父目录先建好：git worktree add 只创建最后一层，slot 目录层级（../x-wt/slug）在裸机上往往不存在
  mkdirSync(dirname(plan.path), { recursive: true });
  const vars = templateVars(ws, name, plan.slug, plan.base, plan.branch);
  const reports: string[] = [];
  let stateVars: TemplateVars = { ...vars, root: plan.path };
  if (config.create === "hook") {
    const hook = config.hooks.up!;
    const run = await runHook(exec, "up", hook, vars, ws.repoRoot, options);
    reports.push(hookReport("up", run));
    if (!run.ok) {
      return {
        ok: false,
        error: [
          `hooks.up failed${run.killed ? " (timeout or cancelled)" : ""}; the task dir was not moved and this worktree is still unregistered.`,
          `Inspect the state (nonllis_worktree status), then either nonllis_worktree down force: true or delete ${plan.path} before retrying.`,
          hookReport("up", run),
        ].join("\n"),
      };
    }
    const after = await listWorktrees(exec, ws);
    const created = findEntry(after, plan.path);
    if (created === null || (created.branch ?? "") !== plan.branch) {
      return {
        ok: false,
        error: `hooks.up finished but git worktree list has no ${plan.path} on ${plan.branch} — inspect it, then nonllis_worktree down`,
      };
    }
    reports.push(`Verified worktree ${plan.path} on ${plan.branch}`);
  } else {
    const add = await git(
      exec,
      ws.repoRoot,
      ["worktree", "add", "-b", plan.branch, plan.path, plan.base],
      60_000,
    );
    if (add.code !== 0) {
      return { ok: false, error: `git worktree add failed: ${tail(add.stderr || add.stdout)}` };
    }
    reports.push(`Created worktree ${plan.path} on ${plan.branch} (from ${plan.base})`);
    // --- 声明式装配：slot → env → steps（任何一步失败都不搬任务目录，worktree 保留现场给 down） ---
    const provisioned = await provisionUp(exec, ws, config, plan, stateVars, options);
    if (!provisioned.ok) {
      return {
        ok: false,
        error: [
          provisioned.error,
          `The task dir was not moved. Fix the cause, then either nonllis_worktree down force: true and retry up, or finish the remaining steps by hand in ${plan.path}.`,
        ].join("\n"),
      };
    }
    stateVars = provisioned.vars;
    // 状态文件在搬任务目录之前落盘：它是注入 `Worktree env:` 的数据源，与会话指针无关
    writeWorktreeState(ws.repoRoot, {
      task: name,
      slug: plan.slug,
      path: relativeCheckout(ws.repoRoot, plan.path),
      branch: plan.branch,
      ...(provisioned.state.slot !== undefined ? { slot: provisioned.state.slot } : {}),
      ...(provisioned.state.ports !== undefined ? { ports: provisioned.state.ports } : {}),
      ...(provisioned.state.project !== undefined ? { project: provisioned.state.project } : {}),
      ...(provisioned.state.env.length > 0 ? { env: provisioned.state.env } : {}),
    });
    reports.push(...provisioned.reports);
  }

  // --- 搬任务目录（rename，不复制）---
  const targetDir = taskDir(plan.path, name);
  if (existsSync(targetDir)) {
    return { ok: false, error: `target task dir already exists: ${targetDir} — refusing to merge two copies` };
  }
  try {
    mkdirSync(dirname(targetDir), { recursive: true });
    renameSync(sourceDir, targetDir);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: `cannot move the task dir into the worktree: ${reason}\nmove it manually: mv ${sourceDir} ${targetDir}`,
    };
  }
  reports.push(`Task dir moved to ${plan.path}`);

  // --- task.json.branch：只在空 / base / 同值时写，其它值留给人确认 ---
  let branchLine = `Branch: ${plan.branch}`;
  const read = readTaskJson(fileUnder(targetDir, "task.json"));
  if (!read.ok) {
    branchLine = `Branch: ${plan.branch} (task.json unreadable: ${read.problem})`;
  } else if (read.task.branch === null || read.task.branch === plan.base || read.task.branch === plan.branch) {
    writeTaskJson(fileUnder(targetDir, "task.json"), { ...read.task, branch: plan.branch });
    branchLine = `Branch: ${plan.branch} (task.json updated)`;
  } else if (read.task.branch !== plan.branch) {
    branchLine = `Branch: ${plan.branch} (task.json still says ${read.task.branch}; left untouched)`;
  }

  // --- 本会话指针：改为指向 worktree 里的任务根，不清空 ---
  // 会话 cwd 固定在主 checkout（pi 会话的 cwd 不可变），任务根却随分支进了 worktree；
  // 指针的 checkout 字段就是「任务根在哪」的权威来源——留着它，主仓会话继续持有任务，
  // readActiveTask 按指针找到 worktree 里的目录，注入随之显示 Task: (in worktree …) 与 Code root。
  const checkoutRel = relativeCheckout(ws.repoRoot, plan.path);
  writeOwnPointer(ws, name, plan.branch, checkoutRel);
  reports.push(`This session's pointer now points at the task in the worktree (${checkoutRel}).`);

  return {
    ok: true,
    text: [
      `Up ${name}`,
      `Worktree: ${plan.path}`,
      branchLine,
      ...reports,
      `Code root: ${plan.path}`,
      `Note: this session's cwd stays in the main checkout — use absolute paths under the Code root for file tools and \`git -C ${plan.path}\` for git.`,
      `Next: nonllis_task start confirms the task in this session (idempotent when already in_progress); opening a separate session is optional (cd ${plan.path} && pi).`,
    ].join("\n"),
  };
}

// ---------------------------------------------------------------------------
// merge
// ---------------------------------------------------------------------------

async function actionMerge(
  params: WorktreeParams,
  ws: Workspace,
  config: WorktreeConfig,
  exec: ExecFn,
  options: WorktreeRunOptions,
): Promise<ActionResult> {
  if (ws.isWorktree) {
    return { ok: false, error: `merge must run in the main checkout: ${ws.repoRoot}` };
  }
  const resolved = resolveTaskName(params, ws);
  if (!resolved.ok) {
    return resolved;
  }
  const { name } = resolved;

  const planned = await planWorktree(ws, config, name, params, exec);
  if (!planned.ok) {
    return planned;
  }
  const { plan } = planned;

  const entries = await listWorktrees(exec, ws);
  const entry = findEntry(entries, plan.path);
  if (entry === null) {
    return { ok: false, error: `no worktree for ${name} at ${plan.path} — run nonllis_worktree up first` };
  }
  if (!existsSync(plan.path)) {
    return {
      ok: false,
      error: `worktree ${plan.path} is registered but missing on disk — run git worktree prune, then check nonllis_worktree status`,
    };
  }
  const loaded = loadTask(ws, name, plan.path);
  if (!loaded.ok) {
    return loaded;
  }
  if (loaded.task.status !== "in_progress") {
    return { ok: false, error: `merge needs an in_progress task (status: ${loaded.task.status})` };
  }

  const status = await uncommittedFiles(exec, plan.path, name);
  if (status === null) {
    return { ok: false, error: `cannot read git status in ${plan.path}` };
  }
  // 任务目录只在 worktree 里且未提交 → 合流后它也回不到主 checkout（untracked 不参与 merge），
  // 结果会是「合流成功但收口找不到任务」，所以在合流前就拦（taskTracked 来自同一次 git status 调用）
  if (existsSync(taskDir(plan.path, name)) && !status.taskTracked) {
    return {
      ok: false,
      error: [
        `the task dir in ${plan.path} is not committed on ${entry.branch ?? plan.branch} — commit it first,`,
        "otherwise it cannot come back to the main checkout and archive cannot find it.",
      ].join(" "),
    };
  }
  if (status.files.length > 0 && !params.allow_dirty) {
    return {
      ok: false,
      error: [
        `worktree has uncommitted changes (${status.files.length}):`,
        ...status.files.slice(0, 5).map((file) => `  ${file}`),
        "Commit or stash them, or pass allow_dirty: true.",
      ].join("\n"),
    };
  }

  const branchName = entry.branch ?? plan.branch;
  const useHook = config.hooks.merge !== undefined && params.no_hook !== true;
  const merging = await git(exec, ws.repoRoot, ["rev-parse", "-q", "--verify", "MERGE_HEAD"]);
  if (merging.code === 0 && !useHook) {
    return {
      ok: false,
      error: `a merge is already in progress in ${ws.repoRoot} — finish it or run git merge --abort first`,
    };
  }
  const reports: string[] = [];
  if (loaded.task.branch !== null && loaded.task.branch !== branchName) {
    reports.push(`Branch note: task.json records ${loaded.task.branch}, the worktree is on ${branchName}.`);
  }
  const vars = templateVars(ws, name, plan.slug, plan.base, branchName);

  // 声明式门禁（steps.merge）：在内建 git merge 之前跑，失败则零 git 写
  if (config.steps?.merge !== undefined && params.no_hook !== true) {
    const state = readWorktreeState(ws.repoRoot, name);
    const gateVars: TemplateVars = {
      ...vars,
      root: plan.path,
      ...(state?.slot !== undefined ? { slot: String(state.slot) } : {}),
      ...(state?.project !== undefined ? { project: state.project } : {}),
      ...(state?.ports !== undefined
        ? Object.fromEntries(Object.entries(state.ports).map(([groupName, port]) => [`port.${groupName}`, String(port)]))
        : {}),
    };
    const gate = await runSteps(exec, "merge", config.steps.merge, gateVars, ws.repoRoot, { signal: options.signal });
    if (!gate.ok) {
      return { ok: false, error: `nothing was merged by nonllis.\n${gate.error}` };
    }
    reports.push(...gate.value);
  }

  if (useHook && config.hooks.merge !== undefined) {
    const run = await runHook(exec, "merge", config.hooks.merge, vars, ws.repoRoot, options);
    reports.push(hookReport("merge", run));
    if (!run.ok) {
      return {
        ok: false,
        error: [
          `hooks.merge failed${run.killed ? " (timeout or cancelled)" : ""}; nothing was merged by nonllis.`,
          hookReport("merge", run),
        ].join("\n"),
      };
    }
  } else {
    const current = await git(exec, ws.repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const currentBranch = current.code === 0 ? current.stdout.trim() : "";
    if (currentBranch === branchName) {
      return {
        ok: false,
        error: `the main checkout is on ${branchName} itself — switch to ${plan.base} before merging`,
      };
    }
    const merge = await git(exec, ws.repoRoot, ["merge", "--no-ff", "--no-edit", branchName], 120_000);
    if (merge.code !== 0) {
      return { ok: false, error: `git merge --no-ff failed: ${tail(merge.stderr || merge.stdout)}` };
    }
    reports.push(`Merged ${branchName} into ${currentBranch || "the current branch"} (git merge --no-ff)`);
  }

  // 合流成功但任务目录没回到主 checkout：不自动搬（那会复活旧副本），只报告，且**不写指针**
  // （写一条指向不存在目录的指针，下一轮就会被判 stale，收口时反而更乱）
  const backInMain = existsSync(taskDir(ws.repoRoot, name));
  if (backInMain) {
    reports.push("Task dir: present in the main checkout");
    // 合流完成即回到主 checkout 收口：把本会话指针指向该任务，archive/journal 立刻可用
    const mainBranch = await git(exec, ws.repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
    writeOwnPointer(ws, name, mainBranch.code === 0 ? mainBranch.stdout.trim() : null, ".");
  } else {
    reports.unshift(
      `Anomaly: task dir is NOT in the main checkout after merge — restore it from ${branchName} before archive (this session's pointer was left untouched).`,
    );
  }

  return {
    ok: true,
    text: [
      `Merged ${name}`,
      ...reports,
      "Next: /nonllis-finish — archive in the main checkout (journal too).",
    ].join("\n"),
  };
}

// ---------------------------------------------------------------------------
// down
// ---------------------------------------------------------------------------

/**
 * 拆除 worktree 后的分支处置。`create:"nonllis"`：已合入 `upstream`（基底）→ `git branch -d`；
 * 未合流保留并报告，`force` 才 `-D`。`create:"hook"`：分支归项目脚本管，只报告现状。
 *
 * 「已合流」用 `merge-base --is-ancestor <branch> <upstream>` 判，不用 `branch -d` 的退出码：
 * `-d` 看的是「当前所在分支 / 上游」是否包含它，而合流目标（线分支）未必是执行目录所在的分支
 * ——polyrepo 在主检出上跑 `-d` 会把已合入线分支的任务分支误判成未合流。
 */
async function retireBranch(
  exec: ExecFn,
  repoRoot: string,
  branch: string,
  upstream: string | null,
  force: boolean,
  create: WorktreeConfig["create"],
): Promise<string[]> {
  const exists = await git(exec, repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (exists.code !== 0) {
    return [`Branch: ${branch} no longer exists`];
  }
  if (create === "hook") {
    return [`Branch: ${branch} still exists (not deleted by nonllis)`];
  }
  if (force) {
    const removal = await git(exec, repoRoot, ["branch", "-D", branch]);
    return removal.code === 0
      ? [`Branch: ${branch} deleted (-D)`]
      : [`Branch: ${branch} could not be deleted: ${tail(removal.stderr || removal.stdout)}`];
  }
  const merged =
    upstream !== null &&
    (await git(exec, repoRoot, ["merge-base", "--is-ancestor", `refs/heads/${branch}`, `refs/heads/${upstream}`])).code === 0;
  if (!merged) {
    return [
      `Branch: ${branch} not merged into ${upstream ?? "(no upstream)"}; left untouched — merge it first, or pass force: true to delete`,
    ];
  }
  // 已合入 upstream 已由 is-ancestor 判定；这里用 -D 是因为 `-d` 只认 HEAD 所在分支 / 上游，
  // 在主检出上删一个「合入了别的分支」的分支会被它误拒
  const removal = await git(exec, repoRoot, ["branch", "-D", branch]);
  return removal.code === 0
    ? [`Branch: ${branch} deleted (-d, merged into ${upstream})`]
    : [`Branch: ${branch} could not be deleted: ${tail(removal.stderr || removal.stdout)}`];
}

async function actionDown(
  params: WorktreeParams,
  ws: Workspace,
  config: WorktreeConfig,
  exec: ExecFn,
  options: WorktreeRunOptions,
): Promise<ActionResult> {
  if (ws.isWorktree) {
    return { ok: false, error: `down must run in the main checkout: ${ws.repoRoot}` };
  }
  const resolved = resolveTaskName(params, ws);
  if (!resolved.ok) {
    return resolved;
  }
  const { name } = resolved;

  const planned = await planWorktree(ws, config, name, params, exec);
  if (!planned.ok) {
    return planned;
  }
  const { plan } = planned;

  const entries = await listWorktrees(exec, ws);
  const entry = findEntry(entries, plan.path);
  if (entry === null) {
    if (!existsSync(plan.path)) {
      // worktree 已不在，但分支 / 状态文件可能还留着（上次 down 在分支处置前失败、或 hook 没删分支）：
      // create:"nonllis" 下顺手把分支保险丝再走一遍，让 down 真正幂等到「什么都不剩」
      const leftover = await retireBranch(exec, ws.repoRoot, plan.branch, plan.base, params.force === true, config.create);
      removeWorktreeState(ws.repoRoot, name);
      return { ok: true, text: [`No worktree for ${name} (already down).`, ...leftover].join("\n") };
    }
    // 半装配残留（hook 建了目录但没注册成功）：force 才允许清，且不碰 git（它不认识这个目录）
    if (!params.force) {
      return {
        ok: false,
        error: [
          `path exists but is not registered in git worktree list: ${plan.path}`,
          "Inspect it, or pass force: true to delete the leftover directory.",
        ].join("\n"),
      };
    }
    try {
      rmSync(plan.path, { recursive: statSync(plan.path).isDirectory(), force: true });
    } catch (error) {
      return { ok: false, error: `cannot delete ${plan.path}: ${error instanceof Error ? error.message : String(error)}` };
    }
    return {
      ok: true,
      text: [`Down ${name}`, `Removed unregistered leftover: ${plan.path}`, "Branch: left untouched"].join("\n"),
    };
  }

  const loaded = loadTask(ws, name, plan.path);
  const loadedOk = loaded.ok ? loaded : null;
  const reports: string[] = [];

  // 主仓已归档 → 任务在仓库层面已收口，worktree 副本里的 in_progress 只是过期视图
  const archived = isArchivedInMain(ws.repoRoot, name);
  const status = archived ? "completed" : loadedOk?.task.status ?? null;
  if (status !== null) {
    if (status === "in_progress" && !params.force) {
      return {
        ok: false,
        error: `task ${name} is in_progress — merge it first (nonllis_worktree merge), or pass force: true to tear down unmerged work`,
      };
    }
    reports.push(
      archived
        ? "Task status: completed (archived in the main checkout)"
        : `Task status: ${status} (worktree is being retired)`,
    );
  }

  const changes = await uncommittedFiles(exec, plan.path, name);
  if (changes === null) {
    return { ok: false, error: `cannot read git status in ${plan.path}` };
  }
  if (changes.files.length > 0 && !params.force) {
    return {
      ok: false,
      error: [
        `worktree has uncommitted changes (${changes.files.length}):`,
        ...changes.files.slice(0, 5).map((file) => `  ${file}`),
        "Commit or stash them, or pass force: true.",
      ].join("\n"),
    };
  }

  // 任务目录若只存在于 worktree 且未提交，down 会把它删掉——这是最容易丢工作的一条路径
  const taskInWorktree = existsSync(taskDir(plan.path, name));
  if (taskInWorktree && !params.force) {
    if (!changes.taskTracked) {
      return {
        ok: false,
        error: [
          `the task dir in ${plan.path} is not committed — down would delete it.`,
          `Commit it on the branch first, or merge, or pass force: true to discard it.`,
        ].join("\n"),
      };
    }
  }

  const downBranch = entry.branch ?? plan.branch;
  const state = readWorktreeState(ws.repoRoot, name);

  // --- 回收 ---
  if (config.hooks.down !== undefined && params.no_hook !== true) {
    const vars = templateVars(ws, name, plan.slug, plan.base, downBranch);
    const run = await runHook(exec, "down", config.hooks.down, vars, ws.repoRoot, options);
    reports.push(hookReport("down", run));
    if (!run.ok) {
      return {
        ok: false,
        error: [
          `hooks.down failed${run.killed ? " (timeout or cancelled)" : ""}; the worktree may still be there.`,
          hookReport("down", run),
        ].join("\n"),
      };
    }
  } else {
    // 声明式清理步骤：在拆 worktree 之前跑（cwd = worktree 根；compose down 这类命令要读它）
    if (config.steps?.down !== undefined && params.no_hook !== true) {
      const downVars: TemplateVars = {
        ...templateVars(ws, name, plan.slug, plan.base, downBranch),
        root: plan.path,
        ...(state?.slot !== undefined ? { slot: String(state.slot) } : {}),
        ...(state?.project !== undefined ? { project: state.project } : {}),
        ...(state?.ports !== undefined
          ? Object.fromEntries(Object.entries(state.ports).map(([groupName, port]) => [`port.${groupName}`, String(port)]))
          : {}),
      };
      const cleanup = await runSteps(exec, "down", config.steps.down, downVars, plan.path, { signal: options.signal });
      if (!cleanup.ok) {
        return { ok: false, error: `the worktree was left in place.\n${cleanup.error}` };
      }
      reports.push(...cleanup.value);
    }
    // 守卫已经判过「哪些改动可接受」，这里用 --force：否则 git 会因为我们主动放行的
    // 任务目录/未跟踪文件而拒绝删除，出现「工具说可以、git 说不行」的僵局
    const remove = await git(exec, ws.repoRoot, ["worktree", "remove", "--force", plan.path], 60_000);
    if (remove.code !== 0) {
      return { ok: false, error: `git worktree remove failed: ${tail(remove.stderr || remove.stdout)}` };
    }
    await git(exec, ws.repoRoot, ["worktree", "prune"]);
    reports.push(`Removed worktree ${plan.path}`);
  }

  if (existsSync(plan.path)) {
    return {
      ok: false,
      error: `worktree still present after down: ${plan.path} — remove it manually or check the hook`,
    };
  }

  // 分支保险丝：create:"nonllis" 下由 nonllis 自己管——已合流 `branch -d`（git 兜底拒删未合流分支），
  // 未合流则保留并报告，force 才 -D。create:"hook" 维持「分支归 hook 管」，只报告现状。
  reports.push(...(await retireBranch(exec, ws.repoRoot, downBranch, plan.base, params.force === true, config.create)));
  removeWorktreeState(ws.repoRoot, name);

  // 本会话指针若正指向被拆掉的 worktree（up 后直接 down force 放弃任务）→ 清掉，
  // 否则下一轮注入会出 "Stale pointer cleared"、status 报 pointer target missing 的噪音。
  const own = readOwnPointer(ws);
  if (
    own !== null &&
    own.task === name &&
    own.checkout !== null &&
    own.checkout !== "." &&
    canonicalPath(join(ws.repoRoot, own.checkout)) === canonicalPath(plan.path)
  ) {
    clearOwnPointer(ws, name);
    reports.push("This session's pointer pointed at the removed worktree and was cleared.");
  }

  return {
    ok: true,
    text: [`Down ${name}`, ...reports].join("\n"),
  };
}

// ---------------------------------------------------------------------------
// polyrepo 任务树（members 非空）
// ---------------------------------------------------------------------------

/**
 * polyrepo 任务目录的 task.json 路径：按候选序（线优先于平铺）取第一个存在的；
 * 活任务都没有时回落到归档目录（`tasks/archive/<month>/<name>`，月份按名降序取最新命中）——
 * 归档之后收尾还差一步 `down`，它要读回任务的线名（`task.json.line`）。
 */
function polyTaskJson(ws: Workspace, name: string): string | null {
  const live = taskDirsFor(ws, name).map((dir) => join(dir, "task.json")).find((file) => existsSync(file));
  return live ?? archivedTaskJson(ws.checkoutRoot, name);
}

/** 归档目录里的 task.json（`<checkoutRoot>/.nonllis/tasks/archive/<YYYY-MM>/<name>/task.json`）；没有 → null。 */
function archivedTaskJson(checkoutRoot: string, name: string): string | null {
  const archiveRoot = join(checkoutRoot, ".nonllis", "tasks", "archive");
  let months: string[];
  try {
    months = readdirSync(archiveRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse(); // 降序：同名跨月归档（archive 只拦当月重名）时取最新那份
  } catch {
    return null;
  }
  for (const month of months) {
    const file = join(archiveRoot, month, name, "task.json");
    if (existsSync(file)) {
      return file;
    }
  }
  return null;
}

/** 读 polyrepo 任务目录的 task.json；找不到 / 读不懂给统一文案。archive=true 表示命中归档目录。 */
function loadPolyTask(
  ws: Workspace,
  name: string,
): { ok: true; task: TaskJson; file: string; archived: boolean } | { ok: false; error: string } {
  const file = polyTaskJson(ws, name);
  if (file === null) {
    return { ok: false, error: `task ${name} not found under ${ws.checkoutRoot} (looked in tasks/, tasks/lines/*, and tasks/archive/*)` };
  }
  const read = readTaskJson(file);
  if (!read.ok) {
    return { ok: false, error: `cannot read ${file}: ${read.problem}` };
  }
  const archived = pathIsUnderArchive(file);
  return { ok: true, task: read.task, file, archived };
}

/** 任务 json 路径是否落在归档目录 `tasks/archive/<month>/<name>/task.json` 里。 */
function pathIsUnderArchive(file: string): boolean {
  return /[\\/]\.nonllis[\\/]tasks[\\/]archive[\\/][^\\/]+[\\/][^\\/]+[\\/]task\.json$/.test(file);
}

/** 一个成员仓在任务树里的落点与基底。 */
interface MemberPlan {
  id: string;
  /** 成员仓在纪律根里的相对 posix 路径（manifest 的 path）。 */
  path: string;
  /** 成员仓主检出（`git worktree add` 的 cwd；也是 `worktree remove` 的 cwd）。 */
  mainCheckout: string;
  /** 该线常驻检出（任务分支合入的目标；基底取它的当前分支）。 */
  lineCheckout: string;
  /** 任务树里该成员仓的绝对路径。 */
  worktree: string;
  /** 线检出当前分支（实测值）；漂移检查拿它和 `base` 比。 */
  currentBase: string;
  /** 权威基底：已绑定 worktree 的任务取 `task.json.extra.worktree_bases[id]`（up 时记录，漂移时仍指向真基底），否则 = `currentBase`。 */
  base: string;
}

interface PolyPlan {
  task: string;
  slug: string;
  line: string;
  branch: string;
  /** 任务树根（相对纪律根的 posix 路径）。 */
  rootRel: string;
  root: string;
  members: MemberPlan[];
  base: string;
}

/**
 * 解析 polyrepo 计划：线名、成员仓、基底、分支、任务树根。
 * 守卫全部在这里（只读），任何一条不过就不进写盘段。
 */
async function planPoly(
  ws: Workspace,
  config: WorktreeConfig,
  task: string,
  params: WorktreeParams,
  exec: ExecFn,
): Promise<{ ok: true; plan: PolyPlan } | { ok: false; error: string }> {
  if (ws.repos === undefined) {
    return {
      ok: false,
      error: "worktree.json declares members but .nonllis/repos.json is missing — polyrepo task trees need the manifest",
    };
  }
  const slugResult = slugForTask(task, params.slug);
  if (!slugResult.ok) {
    return slugResult;
  }
  const { slug } = slugResult;

  // 任务目录按 polyrepo 候选序找（线目录优先于平铺，归档目录兜底，见 spec/polyrepo.md §任务目录契约）
  const taskJsonFile = polyTaskJson(ws, task);
  // 线：task.json.line → 任务目录路径 tasks/lines/<line>/<task> → 报错（不猜）。两级来源都过线名白名单：
  // 线名随后拼进 lines/<line>/<repo.path>，手改 task.json 的 line 含 `..` 会逃出线目录
  let line: string | null = null;
  // up 时记录的基底（task.json.extra.worktree_bases）：只有任务还绑定着 worktree 才采信——
  // down 之后该字段被清掉，此时 up 建新树必须取线检出当前分支，不能被残留的旧基底带偏
  let recordedBases: Record<string, unknown> | null = null;
  if (taskJsonFile !== null) {
    const read = readTaskJson(taskJsonFile);
    if (read.ok && typeof read.task.line === "string" && isValidLineName(read.task.line)) {
      line = read.task.line;
    } else {
      const m = /[\\/]\.nonllis[\\/]tasks[\\/]lines[\\/]([^\\/]+)[\\/]/.exec(taskJsonFile);
      if (m !== null && isValidLineName(m[1]!)) {
        line = m[1]!;
      }
    }
    const bound = read.ok && read.task.extra?.worktree_path !== undefined && read.task.extra?.worktree_path !== null;
    if (bound) {
      const bases = read.task.extra?.worktree_bases;
      if (bases !== null && typeof bases === "object") {
        recordedBases = bases as Record<string, unknown>;
      }
    }
  }
  if (line === null) {
    return { ok: false, error: `task ${task} has no line; polyrepo task trees need one (task.json.line or tasks/lines/<line>/)` };
  }
  const manifest = loadReposConfig(ws.checkoutRoot);
  // 任务树挂在每线一份的常驻检出上；manifest 没声明 lines 段就没有「线检出」这个概念，不该猜一个目录名
  if (!manifest.ok || manifest.config.lines === undefined) {
    return { ok: false, error: 'polyrepo task trees need a "lines" section in .nonllis/repos.json (line checkouts to build on)' };
  }
  const linesDir = manifest.config.lines.dir;

  const members: MemberPlan[] = [];
  for (const id of config.members ?? []) {
    const repo = ws.repos.find((item) => item.id === id);
    if (repo === undefined) {
      return { ok: false, error: `worktree.json members include "${id}" but .nonllis/repos.json does not declare it` };
    }
    const mainCheckout = resolve(ws.checkoutRoot, repo.path);
    const lineCheckout = resolve(ws.checkoutRoot, linesDir, line, repo.path);
    members.push({ id, path: repo.path, mainCheckout, lineCheckout, worktree: "", base: "", currentBase: "" });
  }

  const first = members[0]!;
  const branch = renderTemplate(config.branch, templateVars(ws, task, slug, "", ""));
  const refCheck = await git(exec, ws.checkoutRoot, ["check-ref-format", "--branch", branch.replaceAll("{line}", line)]);
  if (refCheck.code !== 0) {
    return { ok: false, error: `invalid branch name: ${branch.replaceAll("{line}", line)} (from branch template "${config.branch}")` };
  }
  const vars: TemplateVars = { ...templateVars(ws, task, slug, "", ""), line, root: "" };
  const rootRel = renderTemplate(config.root, vars);
  const root = resolve(ws.repoRoot, rootRel);
  const rootRelPosix = relativeCheckout(ws.repoRoot, root);

  for (const member of members) {
    member.worktree = join(root, member.path);
    if (!existsSync(member.lineCheckout)) {
      return {
        ok: false,
        error: `line checkout missing: ${member.lineCheckout} — create the ${line} line checkout first`,
      };
    }
    const current = await git(exec, member.lineCheckout, ["rev-parse", "--abbrev-ref", "HEAD"]);
    const currentBase = current.code === 0 ? current.stdout.trim() : "";
    if (currentBase === "" || currentBase === "HEAD") {
      return { ok: false, error: `cannot determine the base branch of ${member.lineCheckout} (detached or not a git checkout)` };
    }
    const recorded = recordedBases?.[member.id];
    member.currentBase = currentBase;
    member.base = typeof recorded === "string" && recorded !== "" ? recorded : currentBase;
  }

  const renderedBranch = branch.replaceAll("{line}", line);
  return {
    ok: true,
    plan: { task, slug, line, branch: renderedBranch, rootRel: rootRelPosix, root, members, base: first.base },
  };
}

/** 模板变量：polyrepo 版（含 line / root / task.json 里的 bases）。 */
function polyVars(plan: PolyPlan, ws: Workspace): TemplateVars {
  return {
    repo: basename(ws.repoRoot),
    slug: plan.slug,
    task: plan.task,
    base: plan.base,
    branch: plan.branch,
    line: plan.line,
    root: plan.root,
  };
}

async function actionPolyUp(
  params: WorktreeParams,
  ws: Workspace,
  config: WorktreeConfig,
  exec: ExecFn,
  options: WorktreeRunOptions,
): Promise<ActionResult> {
  if (ws.isWorktree) {
    return { ok: false, error: `up must run in a main checkout: ${ws.checkoutRoot}` };
  }
  const resolved = resolveTaskName(params, ws);
  if (!resolved.ok) {
    return resolved;
  }
  const { name } = resolved;
  const planned = await planPoly(ws, config, name, params, exec);
  if (!planned.ok) {
    return planned;
  }
  const { plan } = planned;
  const reports: string[] = [];

  // --- 守卫（全部在写盘之前）---
  // 注：manifest / 线 / 成员仓 / 基底 / 分支名校验在 planPoly（只读）里，先于这两条 task.json 守卫；
  // 顺序是为了让「无 repos.json / 无线任务」这类配置错误在任何任务上下文下都先报出来。
  const loaded = loadPolyTask(ws, name);
  if (!loaded.ok) {
    return loaded;
  }
  const { task: taskJson, file: taskJsonFile } = loaded;
  if (loaded.archived) {
    return { ok: false, error: `task ${name} is archived (${taskJsonFile}) — nonllis_worktree up needs a live task` };
  }
  if (taskJson.extra?.worktree_path !== undefined && taskJson.extra.worktree_path !== null) {
    return { ok: false, error: `task ${name} already has a worktree bound: ${String(taskJson.extra.worktree_path)} — down it first` };
  }
  for (const member of plan.members) {
    const branchExists = await git(exec, member.mainCheckout, ["rev-parse", "--verify", "--quiet", `refs/heads/${plan.branch}`]);
    if (branchExists.code === 0) {
      return { ok: false, error: `branch already exists in ${member.id}: ${plan.branch} — pick another slug or delete the branch first` };
    }
    if (existsSync(member.worktree)) {
      if (!params.force || readdirSync(member.worktree).length > 0) {
        return { ok: false, error: `path already exists: ${member.worktree} — pass force: true only if it is an empty leftover` };
      }
      rmSync(member.worktree, { recursive: true, force: true });
    }
  }

  // --- 创建：按成员序，失败回滚已建成员 ---
  mkdirSync(plan.root, { recursive: true });
  const created: MemberPlan[] = [];
  for (const member of plan.members) {
    const add = await git(exec, member.mainCheckout, ["worktree", "add", "-b", plan.branch, member.worktree, member.base], 60_000);
    if (add.code !== 0) {
      for (const done of created) {
        await git(exec, done.mainCheckout, ["worktree", "remove", "--force", done.worktree]);
        await git(exec, done.mainCheckout, ["branch", "-D", plan.branch]);
      }
      rmSync(plan.root, { recursive: true, force: true });
      return {
        ok: false,
        error: [
          `git worktree add failed for ${member.id}: ${tail(add.stderr || add.stdout)}`,
          created.length > 0 ? `rolled back: ${created.map((m) => m.id).join(", ")}` : "nothing to roll back",
        ].join("\n"),
      };
    }
    created.push(member);
    reports.push(`Created ${member.id} worktree ${member.worktree} on ${plan.branch} (from ${member.base})`);
  }

  // --- 声明式装配（相对任务树根；vars 含 line）---
  let stateVars = polyVars(plan, ws);
  const provisioned = await provisionUp(exec, ws, config, { task: name, slug: plan.slug, branch: plan.branch, path: plan.root, base: plan.base }, stateVars, options);
  if (!provisioned.ok) {
    return {
      ok: false,
      error: [
        provisioned.error,
        `The member worktrees were left in place. Fix the cause, then nonllis_worktree down force: true and retry up.`,
      ].join("\n"),
    };
  }
  stateVars = provisioned.vars;
  reports.push(...provisioned.reports);

  // --- task.json 绑定（任务目录不动）---
  const bases: Record<string, string> = {};
  for (const member of plan.members) {
    bases[member.id] = member.base;
  }
  writeTaskJson(taskJsonFile, {
    ...taskJson,
    branch: plan.branch,
    extra: {
      ...taskJson.extra,
      worktree_path: plan.rootRel,
      base_branch: plan.base,
      worktree_bases: bases,
    },
  });
  writeWorktreeState(ws.repoRoot, {
    task: name,
    slug: plan.slug,
    path: plan.rootRel,
    branch: plan.branch,
    ...(provisioned.state.slot !== undefined ? { slot: provisioned.state.slot } : {}),
    ...(provisioned.state.ports !== undefined ? { ports: provisioned.state.ports } : {}),
    ...(provisioned.state.project !== undefined ? { project: provisioned.state.project } : {}),
    ...(provisioned.state.env.length > 0 ? { env: provisioned.state.env } : {}),
  });

  return {
    ok: true,
    text: [
      `Up ${name} (line ${plan.line})`,
      ...reports,
      `Task tree: ${plan.root}`,
      `Branch: ${plan.branch} (${plan.members.map((m) => `${m.id}←${m.base}`).join(", ")})`,
      `Code root: ${plan.members.map((m) => `${m.id}=${m.worktree}`).join(", ")}`,
      `Note: the task dir stays in ${ws.checkoutRoot}; this session's pointer is untouched.`,
    ].join("\n"),
  };
}

async function actionPolyMerge(
  params: WorktreeParams,
  ws: Workspace,
  config: WorktreeConfig,
  exec: ExecFn,
  options: WorktreeRunOptions,
): Promise<ActionResult> {
  if (ws.isWorktree) {
    return { ok: false, error: `merge must run in a main checkout: ${ws.checkoutRoot}` };
  }
  const resolved = resolveTaskName(params, ws);
  if (!resolved.ok) {
    return resolved;
  }
  const { name } = resolved;
  const planned = await planPoly(ws, config, name, params, exec);
  if (!planned.ok) {
    return planned;
  }
  const { plan } = planned;
  const loaded = loadPolyTask(ws, name);
  if (!loaded.ok) {
    return loaded;
  }
  if (loaded.task.status !== "in_progress") {
    return { ok: false, error: `merge needs an in_progress task (status: ${loaded.task.status})` };
  }
  // 归档任务不合并：archive 的半状态（目录已移、json 还是 in_progress）下 status 守卫拦不住
  if (loaded.archived) {
    return { ok: false, error: `task ${name} is archived (${loaded.file}) — nothing merged` };
  }
  const reports: string[] = [];
  const dirtyMembers: string[] = [];
  const dirtyLineCheckouts: string[] = [];
  const driftedLineCheckouts: string[] = [];
  for (const member of plan.members) {
    const registered = (await worktreeListOf(exec, member.mainCheckout)).some((entry) => canonicalPath(entry.path) === canonicalPath(member.worktree));
    if (!registered || !existsSync(member.worktree)) {
      return { ok: false, error: `no worktree for ${member.id} at ${member.worktree} — run nonllis_worktree up first` };
    }
    const changes = await uncommittedFiles(exec, member.worktree, name);
    if (changes === null) {
      return { ok: false, error: `cannot read git status in ${member.worktree} — nothing merged` };
    }
    if (changes.files.length > 0) {
      dirtyMembers.push(`${member.id} (${changes.files.length})`);
    }
    // 线检出脏：只看已跟踪文件（`--untracked-files=no`）——untracked 文件不会被 merge 卷进提交，
    // 而 tracked 改动会跟着 merge 进合并提交（旧 twt.sh 的口径）。`allow_dirty` 只管任务树，不绕过这条。
    // 读不出状态就拒（fail-closed）：守卫自己失效比误拒更难发现。
    const lineStatus = await git(exec, member.lineCheckout, ["status", "--porcelain", "--untracked-files=no"]);
    if (lineStatus.code !== 0) {
      return { ok: false, error: `cannot read git status in ${member.lineCheckout} — nothing merged` };
    }
    const trackedChanges = lineStatus.stdout.split("\n").filter((line) => line.trim() !== "");
    if (trackedChanges.length > 0) {
      dirtyLineCheckouts.push(`${member.id} (${trackedChanges.length})`);
    }
    // 分支漂移：基底以 up 时记录的 `worktree_bases[id]`（= member.base）为准，不信任线检出的当前分支——
    // 线检出切到别的分支时把任务合进去是无声的灾难，宁可拒。
    if (member.currentBase !== member.base) {
      driftedLineCheckouts.push(
        `${member.id} line checkout ${member.lineCheckout} is on ${member.currentBase}, expected ${member.base} — align ${member.lineCheckout} back to ${member.base} first`,
      );
    }
  }
  if (dirtyMembers.length > 0 && !params.allow_dirty) {
    return {
      ok: false,
      error: `worktrees have uncommitted changes: ${dirtyMembers.join(", ")} — commit or stash them, or pass allow_dirty: true`,
    };
  }
  if (dirtyLineCheckouts.length > 0) {
    return {
      ok: false,
      error: `line checkouts have tracked uncommitted changes: ${dirtyLineCheckouts.join(", ")} — commit or stash them in the line checkout first; nothing merged`,
    };
  }
  if (driftedLineCheckouts.length > 0) {
    return {
      ok: false,
      error: [
        "line checkout branch drifted since nonllis_worktree up — nothing merged:",
        ...driftedLineCheckouts.map((line) => `  ${line}`),
      ].join("\n"),
    };
  }
  if (config.steps?.merge !== undefined && params.no_hook !== true) {
    const state = readWorktreeState(ws.repoRoot, name);
    const gateVars: TemplateVars = {
      ...polyVars(plan, ws),
      ...(state?.slot !== undefined ? { slot: String(state.slot) } : {}),
      ...(state?.project !== undefined ? { project: state.project } : {}),
      ...(state?.ports !== undefined
        ? Object.fromEntries(Object.entries(state.ports).map(([groupName, port]) => [`port.${groupName}`, String(port)]))
        : {}),
    };
    const gate = await runSteps(exec, "merge", config.steps.merge, gateVars, ws.checkoutRoot, { signal: options.signal });
    if (!gate.ok) {
      return { ok: false, error: `nothing was merged by nonllis.\n${gate.error}` };
    }
    reports.push(...gate.value);
  }

  // 逐成员 --no-ff 合入线分支；冲突立即 abort，已合成员重跑幂等
  for (const member of plan.members) {
    const current = await git(exec, member.lineCheckout, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (current.code !== 0 || current.stdout.trim() !== member.base) {
      return {
        ok: false,
        error: [
          `${member.id} line checkout ${member.lineCheckout} is on ${current.stdout.trim() || "?"}, expected ${member.base} — nothing merged for it`,
          ...reports,
        ].join("\n"),
      };
    }
    const headBefore = await git(exec, member.lineCheckout, ["rev-parse", "HEAD"]);
    const merge = await git(exec, member.lineCheckout, ["merge", "--no-ff", "--no-edit", plan.branch], 120_000);
    if (merge.code !== 0) {
      await git(exec, member.lineCheckout, ["merge", "--abort"]);
      return {
        ok: false,
        error: [
          `git merge --no-ff failed in ${member.id} (aborted, line checkout left clean): ${tail(merge.stderr || merge.stdout)}`,
          ...reports,
        ].join("\n"),
      };
    }
    // 部分失败后重跑：已合成员 git 回「Already up to date」（exit 0，文案随 locale 变），别再报成「合了」——
    // 用 HEAD 是否前进判断，不解析输出文本
    const headAfter = await git(exec, member.lineCheckout, ["rev-parse", "HEAD"]);
    const already = headBefore.code === 0 && headAfter.code === 0 && headBefore.stdout.trim() === headAfter.stdout.trim();
    reports.push(
      already ? `Already merged ${plan.branch} into ${member.base} (${member.id}, idempotent)` : `Merged ${plan.branch} into ${member.base} (${member.id})`,
    );
  }
  return {
    ok: true,
    text: [
      `Merged ${name} (line ${plan.line})`,
      ...reports,
      `Task dir: ${loaded.file}`,
      "Next: /nonllis-finish — archive and journal in the discipline root, then nonllis_worktree down.",
    ].join("\n"),
  };
}

async function actionPolyDown(
  params: WorktreeParams,
  ws: Workspace,
  config: WorktreeConfig,
  exec: ExecFn,
  options: WorktreeRunOptions,
): Promise<ActionResult> {
  if (ws.isWorktree) {
    return { ok: false, error: `down must run in a main checkout: ${ws.checkoutRoot}` };
  }
  const resolved = resolveTaskName(params, ws);
  if (!resolved.ok) {
    return resolved;
  }
  const { name } = resolved;
  const planned = await planPoly(ws, config, name, params, exec);
  if (!planned.ok) {
    return planned;
  }
  const { plan } = planned;
  const reports: string[] = [];

  const loaded = loadPolyTask(ws, name);
  const archived = isArchivedInMain(ws.repoRoot, name) || isArchivedInMain(ws.checkoutRoot, name);
  const status = archived ? "completed" : loaded.ok ? loaded.task.status : null;
  if (status === "in_progress" && !params.force) {
    return {
      ok: false,
      error: `task ${name} is in_progress — merge it first (nonllis_worktree merge), or pass force: true to tear down unmerged work`,
    };
  }

  const dirtyMembers: string[] = [];
  for (const member of plan.members) {
    if (!existsSync(member.worktree)) {
      continue;
    }
    const changes = await uncommittedFiles(exec, member.worktree, name);
    if (changes !== null && changes.files.length > 0) {
      dirtyMembers.push(`${member.id} (${changes.files.length})`);
    }
  }
  if (dirtyMembers.length > 0 && !params.force) {
    return {
      ok: false,
      error: `worktrees have uncommitted changes: ${dirtyMembers.join(", ")} — commit or stash them, or pass force: true`,
    };
  }

  if (config.steps?.down !== undefined && params.no_hook !== true && existsSync(plan.root)) {
    const state = readWorktreeState(ws.repoRoot, name);
    const downVars: TemplateVars = {
      ...polyVars(plan, ws),
      ...(state?.slot !== undefined ? { slot: String(state.slot) } : {}),
      ...(state?.project !== undefined ? { project: state.project } : {}),
      ...(state?.ports !== undefined
        ? Object.fromEntries(Object.entries(state.ports).map(([groupName, port]) => [`port.${groupName}`, String(port)]))
        : {}),
    };
    const cleanup = await runSteps(exec, "down", config.steps.down, downVars, plan.root, { signal: options.signal });
    if (!cleanup.ok) {
      return { ok: false, error: `the task tree was left in place.\n${cleanup.error}` };
    }
    reports.push(...cleanup.value);
  }

  // 逐成员拆（由内向外），分支保险丝每成员各判一次；分支未合流不算失败（报告即可）
  const leftovers: string[] = [];
  for (const member of plan.members) {
    if (existsSync(member.worktree)) {
      const remove = await git(exec, member.mainCheckout, ["worktree", "remove", "--force", member.worktree], 60_000);
      if (remove.code !== 0) {
        return {
          ok: false,
          error: [`git worktree remove failed for ${member.id}: ${tail(remove.stderr || remove.stdout)}`, ...reports].join("\n"),
        };
      }
      await git(exec, member.mainCheckout, ["worktree", "prune"]);
      reports.push(`Removed ${member.id} worktree ${member.worktree}`);
    }
    leftovers.push(...(await retireBranch(exec, member.mainCheckout, plan.branch, member.base, params.force === true, config.create)));
  }
  rmSync(plan.root, { recursive: true, force: true });
  removeWorktreeState(ws.repoRoot, name);

  // task.json 解绑：worktree_path / worktree_bases 清掉，branch / base_branch 保留为历史
  const taskJsonFile = polyTaskJson(ws, name);
  if (taskJsonFile !== null) {
    const read = readTaskJson(taskJsonFile);
    if (read.ok) {
      const extra = { ...read.task.extra };
      delete extra.worktree_path;
      delete extra.worktree_bases;
      writeTaskJson(taskJsonFile, { ...read.task, extra });
    }
  }
  return { ok: true, text: [`Down ${name} (line ${plan.line})`, ...reports, ...leftovers, "Task json: worktree_path cleared"].join("\n") };
}

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------

async function actionStatus(ws: Workspace, exec: ExecFn): Promise<ActionResult> {
  const loaded = loadWorktreeConfig(ws.repoRoot);
  const lines: string[] = [];
  const anomalies: string[] = [];

  if (loaded.ok) {
    const { config } = loaded;
    lines.push(
      `config: ${loaded.file} (create: ${config.create}, root: ${config.root}, branch: ${config.branch})`,
    );
    const hookText = (["up", "merge", "down"] as const)
      .map((name) => {
        const hook = config.hooks[name];
        return hook === undefined ? `${name}=not configured` : `${name}=${hook.command.join(" ")} (${hook.timeout_seconds}s)`;
      })
      .join(", ");
    lines.push(`hooks: ${hookText}`);
    // 声明式部分：slots / env / steps 摘要（没配就不出这一行，旧配置的 status 字节不变）
    const declarative = [
      config.members !== undefined ? `members=${config.members.join(",")}` : null,
      config.slots !== undefined
        ? `slots=${config.slots.range[0]}..${config.slots.range[1]} ports=${Object.entries(config.slots.ports).map(([n, b]) => `${n}:${b}`).join(",")}`
        : null,
      config.env !== undefined ? `env=${config.env.map((entry) => entry.target).join(",")}` : null,
      ...(["up", "merge", "down"] as const)
        .filter((phase) => config.steps?.[phase] !== undefined)
        .map((phase) => `steps.${phase}=${config.steps![phase]!.length}`),
    ].filter((item): item is string => item !== null);
    if (declarative.length > 0) {
      lines.push(`provision: ${declarative.join(" ")}`);
    }
  } else {
    lines.push(`config: ${loaded.missing ? "no .nonllis/worktree.json" : `invalid — ${loaded.error}`}`);
  }

  const entries = await listWorktrees(exec, ws);
  const worktreeRows = entries.filter((entry) => canonicalPath(entry.path) !== canonicalPath(ws.repoRoot));

  lines.push("worktrees:");
  if (worktreeRows.length === 0) {
    lines.push("  (none)");
  }
  const checks: string[] = [];
  // hook 命令能不能跑：等到真要 up/merge/down 才发现 python3 不在 PATH，代价太大
  if (loaded.ok) {
    for (const hookName of ["up", "merge", "down"] as const) {
      const hook = loaded.config.hooks[hookName];
      if (hook === undefined) {
        continue;
      }
      checks.push(
        isCommandExecutable(ws.repoRoot, hook.command[0])
          ? `ok   hooks.${hookName} command found (${hook.command[0]})`
          : `warn hooks.${hookName} command not found: ${hook.command[0]}`,
      );
    }
  }
  for (const entry of worktreeRows) {
    const label = displayCheckout(ws, entry.path);
    if (!existsSync(entry.path)) {
      anomalies.push(`worktree path missing on disk: ${entry.path} (run git worktree prune)`);
      lines.push(`  ${label}  ${entry.branch ?? "detached"}  missing on disk`);
      continue;
    }
    const dirty = await dirtyCount(exec, entry.path);
    const tasks = listTaskNames(entry.path);
    const dirtyText = dirty === null ? "n/a" : dirty === 0 ? "clean" : `${dirty} dirty`;
    const taskText = tasks.length === 0 ? "no tasks" : `task ${tasks.join(", ")}`;
    lines.push(`  ${label}  ${entry.branch ?? "detached"}  ${dirtyText}  ${taskText}`);

    for (const name of tasks) {
      const read = readTaskJson(fileUnder(entry.path, TASK_PREFIX, name, "task.json"));
      if (read.ok && read.task.branch === null) {
        checks.push(`warn ${label} ${name}/task.json records no branch (up writes it; stale copy?)`);
      } else if (read.ok && entry.branch !== null && read.task.branch !== entry.branch) {
        checks.push(`warn ${label} branch is ${entry.branch}, ${name}/task.json says ${read.task.branch}`);
      } else if (read.ok) {
        checks.push(`ok   ${label} branch matches ${name}/task.json`);
      }
      const committed = await taskCommitted(exec, entry.path, name);
      if (!committed) {
        checks.push(`warn ${label} ${name} is untracked (down would delete it)`);
      }
      const mainCopy = taskDir(ws.repoRoot, name);
      if (existsSync(mainCopy)) {
        // 合流后、拆除前两边各有一份是正常的；只有内容分叉才是 anomaly
        if (dirSignature(mainCopy) === dirSignature(taskDir(entry.path, name))) {
          checks.push(`ok   ${name} also in ${label} with identical content (merged, not yet torn down)`);
        } else {
          anomalies.push(`duplicate task dir with different content: ${name} in main and ${label}`);
        }
      }
    }
    const sessionsDir = fileUnder(entry.path, ".nonllis", "RUNTIME", "sessions");
    let hasSessionFiles = false;
    try {
      hasSessionFiles = existsSync(sessionsDir) && readdirSync(sessionsDir).some((file) => file.endsWith(".json"));
    } catch {
      // 权限/竞态：只读诊断不该因此崩掉
      hasSessionFiles = false;
    }
    if (hasSessionFiles) {
      anomalies.push(`session pointer inside a worktree: ${label}/.nonllis/RUNTIME/sessions`);
    }
  }

  // 配置能渲染出路径、目录也在，但 git 不认识它 → 半装配残留
  if (loaded.ok && !ws.isWorktree) {
    for (const name of listTaskNames(ws.repoRoot)) {
      if (!existsSync(taskDir(ws.repoRoot, name))) {
        continue;
      }
      const slug = slugForTask(name);
      if (!slug.ok) {
        continue;
      }
      const rendered = resolve(
        ws.repoRoot,
        renderTemplate(loaded.config.root, {
          repo: basename(ws.repoRoot),
          slug: slug.slug,
          task: name,
          base: "main",
          branch: renderTemplate(loaded.config.branch, { repo: basename(ws.repoRoot), slug: slug.slug, task: name, base: "main", branch: "" }),
        }),
      );
      if (existsSync(rendered) && findEntry(entries, rendered) === null) {
        anomalies.push(`worktree not registered: ${rendered} (task ${name} still in the main checkout)`);
      }
    }
  }

  // 指针：报告性检查（worktree 里出现 RUNTIME 已经单独报过 anomaly）
  const pointers = readAllPointers(ws.repoRoot);
  if (pointers.length > 0) {
    lines.push("pointers:");
    for (const entry of pointers) {
      const own = entry.key === ws.sessionKey ? " (this session)" : "";
      lines.push(`  session ${entry.key.slice(0, 8)} → ${entry.pointer.task} @ ${entry.pointer.checkout}${own}`);
    }
  }

  // 状态文件（注入 `Worktree env:` 的数据源）：指向不存在的 worktree = 拆除后没清，要报出来
  const states = listWorktreeStates(ws.repoRoot);
  if (states.length > 0) {
    lines.push("state files:");
    for (const state of states) {
      const abs = join(ws.repoRoot, state.path);
      const registered = findEntry(entries, abs) !== null;
      const slotText = state.slot !== undefined ? ` slot=${state.slot}` : "";
      const envText = state.env !== undefined && state.env.length > 0 ? ` env=${state.env.join(",")}` : "";
      lines.push(`  ${state.task} → ${state.path} (${state.branch}${slotText}${envText})`);
      if (!existsSync(abs)) {
        anomalies.push(`state file points at a missing worktree: ${state.task} → ${state.path} (nonllis_worktree down cleans it)`);
      } else if (!registered) {
        anomalies.push(`state file points at an unregistered worktree: ${state.task} → ${state.path}`);
      } else {
        checks.push(`ok   ${state.task} state file matches a registered worktree`);
      }
    }
  }

  lines.push("checks:");
  if (checks.length === 0) {
    lines.push("  (none)");
  }
  for (const check of checks) {
    lines.push(`  ${check}`);
  }

  lines.push("anomalies:");
  if (anomalies.length === 0) {
    lines.push("  none");
  }
  for (const anomaly of anomalies) {
    lines.push(`  ${anomaly}`);
  }

  return { ok: true, text: lines.join("\n") };
}

/** 展示用 checkout 路径：主 checkout 写 `main`，worktree 用相对 repoRoot 的 posix 路径。 */
function displayCheckout(ws: Workspace, path: string): string {
  const label = relativeCheckout(canonicalPath(ws.repoRoot), canonicalPath(path));
  return label === "." ? "main" : label;
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

/**
 * 执行 `nonllis_worktree` 的一个动作。
 * 配置缺失/损坏时只有 status 还能跑（它本身就是用来报告这种状态的）；其余动作直接失败。
 */
export async function runWorktreeAction(
  params: WorktreeParams,
  ws: Workspace,
  exec: ExecFn,
  options: WorktreeRunOptions = {},
): Promise<ActionResult> {
  // 先判 checkout：worktree 里的 up/merge/down 无论配置如何都无法执行，
  // 报「回主 checkout」比报「配置坏了/没配置」更有用
  if (params.action !== "status" && ws.isWorktree) {
    return { ok: false, error: `${params.action} must run in the main checkout: ${ws.repoRoot}` };
  }
  const loaded = loadWorktreeConfig(ws.repoRoot);
  if (!loaded.ok && params.action !== "status") {
    return { ok: false, error: loaded.error };
  }
  if (!loaded.ok) {
    return actionStatus(ws, exec);
  }
  const { config } = loaded;
  // polyrepo 任务树（members 非空）走独立的一组动作：任务目录不搬、逐成员仓建/合/拆
  const poly = config.members !== undefined;
  switch (params.action) {
    case "up":
      return poly ? actionPolyUp(params, ws, config, exec, options) : actionUp(params, ws, config, exec, options);
    case "merge":
      return poly ? actionPolyMerge(params, ws, config, exec, options) : actionMerge(params, ws, config, exec, options);
    case "down":
      return poly ? actionPolyDown(params, ws, config, exec, options) : actionDown(params, ws, config, exec, options);
    case "status":
      return actionStatus(ws, exec);
    default:
      return { ok: false, error: `unknown action: ${String(params.action)}` };
  }
}
