/** 宿主绑定只用于核对请求来源。每次调用重新叠加会话选择与任务归属，避免同轮切线读到旧视图。 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { ExecFn } from "./git.ts";
import { inspectionWarning, readDelegateContext } from "../../delegate/context.ts";
import { writeFileAtomic } from "./atomic.ts";
import { checkedPath, PENDING, readRecord } from "./close-files.ts";
import { formatLine } from "./context.ts";
import { readOwnPointer, readSessionPointer, RUNTIME_DIR, type OwnPointer } from "./pointers.ts";
import { loadReposConfig, type ReposConfig } from "./repos-config.ts";
import { resolveTaskTarget } from "./tasks.ts";
import { checkoutLocationMatches, isValidLineName, repoViewsFor, sanitizeSessionKey, type Workspace } from "./workspace.ts";

type Failure = { ok: false; error: string; invalidSelection?: boolean; missingConfig?: boolean };
type View = {
  ok: true;
  ws: Workspace;
  config: ReposConfig;
  available: string[];
  selected: string | null;
  task: string | null;
  active: string | null;
};

function fail(error: string): Failure {
  return { ok: false, error };
}

// 任务目录可能在客户线检出删除后仍存在，不能据此接受新选择。
function availableLines(root: string, lines: NonNullable<ReposConfig["lines"]>): string[] {
  try {
    const container = resolve(realpathSync(root), lines.dir);
    if (realpathSync(container) !== container) return [];
    return readdirSync(container, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && isValidLineName(entry.name))
      // 线目录和成员可能分别被链接替换。缺失成员沿用原有 fallback，链接不能作为另一条线的检出。
      .filter(entry => lines.repos.every(member => {
        const lineRoot = resolve(container, entry.name);
        const path = resolve(lineRoot, member.path);
        if (path !== lineRoot && !path.startsWith(lineRoot + sep)) return false;
        try {
          return !lstatSync(path, { throwIfNoEntry: false }) || (realpathSync(path) === path && checkoutLocationMatches(path));
        } catch { return false; }
      }))
      .map(entry => entry.name).sort();
  } catch {
    return [];
  }
}

function preferenceFile(ws: Workspace): string | null {
  const key = ws.sessionKey;
  return key === "default" || key !== sanitizeSessionKey(key)
    ? null : join(ws.repoRoot, RUNTIME_DIR, "lines", key + ".json");
}

function readSelection(file: string | null): string | null | Failure {
  if (!file) return null;
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (typeof value?.line === "string") return value.line;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
  }
  return fail("Invalid saved customer line");
}

function withLine(ws: Workspace, config: ReposConfig, line: string | null, lineSource: Workspace["lineSource"]): Workspace {
  return { ...ws, line, lineSource, repos: repoViewsFor(ws.checkoutRoot, config, line) };
}

function conflict(task: string | null, line: string): Failure {
  return fail(`Active task ${task} belongs to ${line}. Finish or archive it before changing customer lines.`);
}

/** 指针来自已校验的宿主会话。用户指定的目标线不能用于缩小旧指针的查找范围。 */
export function pointerTarget(ws: Workspace, name: string, pointer: OwnPointer) {
  const different = ws.repos && ws.line && pointer.line && pointer.line !== ws.line;
  if (different) {
    const allLines = { ...ws, line: null };
    const target = resolveTaskTarget(allLines, name);
    if (!target.ok || (target.dir && target.line === pointer.line)) return target;
    // 临时线任务刚移入归档、尚未清指针时中断。宿主绑定早于工具执行，必须在这里识别原线。
    // 仅接续恢复记录指向的同一份归档，普通陈旧指针仍按原规则处理。
    if (!target.dir) {
      try {
        const pending = readRecord<{ name: string; line: string | null; dest: string }>(checkedPath(ws.checkoutRoot, PENDING));
        if (pending?.name === name && pending.line === pointer.line) {
          const moved = resolveTaskTarget(allLines, name, true);
          if (!moved.ok) return moved;
          if (moved.archived && moved.dir === checkedPath(ws.checkoutRoot, pending.dest, true)) {
            return { ...moved, line: pending.line };
          }
        }
      } catch (error) {
        return fail(`Cannot recover customer line. Inspect ${PENDING}: ${String(error)}`);
      }
    }
  }
  return resolveTaskTarget(ws, name);
}

/** override 仅用于预检 use / clear，不提前改动偏好文件。 */
export function sessionView(
  host: Workspace, override?: string | null, coreOnly = false,
  // init 尚未写入清单，先用候选值核对真实目录和会话选线。
  manifest = host.repos ? loadReposConfig(host.checkoutRoot) : null,
): View | Failure | null {
  // 未列入 lines.repos 的共享仓和缺失线成员的回退路径也必须属于主检出。
  if (manifest?.ok && coreOnly) {
    const { root, repos, lines } = manifest.config;
    const container = lines && resolve(host.checkoutRoot, lines.dir);
    try {
      for (const repo of repos) {
        const path = resolve(host.checkoutRoot, root, repo.path);
        if (lines && container && path.startsWith(container + sep)) {
          // 线容器也可收纳主检出。只有实际落在合法客户线的成员目录内才算冲突。
          const candidate = relative(container, path).split(sep)[0];
          if (isValidLineName(candidate) && lines.repos.some(member => {
            const checkout = resolve(container, candidate, member.path);
            return path === checkout || path.startsWith(checkout + sep);
          })) return fail("Main repository path overlaps customer lines. Verify repos.json.");
        }
        if (path !== host.checkoutRoot) checkedPath(host.checkoutRoot, relative(host.checkoutRoot, path).split(sep).join("/"), true);
      }
    } catch { return fail("Invalid main repository path. Verify repos.json and member directories."); }
  }
  if (!manifest?.ok || !manifest.config.lines) {
    // 已有偏好的会话不能因为客户线配置被删除就转而创建平台任务。
    if (readSelection(preferenceFile(host)) !== null) {
      return { ...fail(coreOnly ? "Restore repos.json lines to inspect the saved customer line." : "Saved customer line has no configuration. Restore repos.json lines or run nonllis_line clear."), missingConfig: true };
    }
    // 单次指定客户线不会保存偏好。清单缺失时仍按全部线检查自有指针，
    // 防止单仓的失效指针清理或下一次 create 覆盖尚未收尾的任务。
    // 旧会话没有 line 字段。Core 仍须从任务目录与 task.json 核实归属，不能直接展示主检出。
    const pointer = coreOnly ? readOwnPointer(host) : readSessionPointer(host.repoRoot, host.sessionKey);
    if (pointer?.task && (coreOnly || pointer.line)) {
      const target = resolveTaskTarget({ ...host, line: null }, pointer.task);
      if (!target.ok) return target;
      if (target.dir && target.line) {
        return fail(`Active task ${pointer.task} belongs to ${target.line}. Restore repos.json lines before continuing.`);
      }
    }
    if (manifest && !manifest.ok) return fail(manifest.error);
    return null;
  }
  const config = manifest.config;
  const lines = manifest.config.lines;
  if (host.lineWarning) return fail(host.lineWarning);
  const available = availableLines(host.checkoutRoot, lines);
  const hint = `${coreOnly ? "Verify customer line paths." : "Use nonllis_line use or clear."} Available lines: ${available.join(", ") || "(none)"}.`;
  const selected = override === undefined ? readSelection(preferenceFile(host)) : override;
  if (selected !== null && (typeof selected !== "string" || !available.includes(selected))) {
    const error = typeof selected === "string" ? "Invalid customer line" : selected.error;
    return { ...fail(`${error}. ${hint}`), invalidSelection: true };
  }
  if (host.line && !available.includes(host.line)) return fail(`Invalid host line. ${hint}`);
  const pointer = readOwnPointer(host);
  const name = pointer?.task;
  const target = name ? pointerTarget(host, name, pointer) : null;
  if (target && !target.ok) return target;
  const task = target?.dir ? name ?? null : null;
  const active = target?.dir ? target.line : null;
  if (active && !available.includes(active)) return fail(`Missing checkout for task ${task} (${active}). Restore it. ${hint}`);
  const fallback = selected ?? host.line ?? null;
  if (override !== undefined && active && fallback && active !== fallback) return conflict(task, active);
  const ws = withLine(host, config, active ?? fallback, active ? "active task" : selected ? "session" : host.lineSource);
  return { ok: true, ws, config, available, selected, task, active };
}

/** 异步查询后从原宿主重新选线。用上次的有效视图重算，会在清除选择后错误地回退到旧线。 */
export function sameSessionView(host: Workspace, before: View | null, coreOnly = false): boolean {
  const after = sessionView(host, undefined, coreOnly);
  if (!before || !after) return before === after;
  return after.ok && before.task === after.task && before.selected === after.selected && before.active === after.active &&
    before.ws.line === after.ws.line && JSON.stringify(before.config) === JSON.stringify(after.config) &&
    JSON.stringify(before.ws.repos) === JSON.stringify(after.ws.repos);
}

export function describeLine(view: View, coreOnly = false, ctx = readDelegateContext(view.ws)): string {
  const { ws, config, selected, task } = view;
  const paths = ctx && "warning" in ctx ? [ctx.warning] :
    (ctx?.repos ?? ws.repos ?? []).map(r => `Repo ${r.id}: ${r.root}${r.fallback ? " (main checkout fallback)" : ""}`);
  return [
    formatLine(ws, { linesDir: config.lines!.dir, linesEnv: config.lines!.env }, coreOnly),
    `Session default: ${selected ?? "(none)"} | Active task: ${task ?? "(none)"}`,
    ...paths,
  ].join("\n");
}

export async function runLineAction(ws: Workspace, params: Record<string, unknown>, exec: ExecFn, coreOnly = false) {
  const { action, line } = params;
  if (!["list", "current", "use", "clear"].includes(String(action))) return fail("Invalid nonllis_line action.");
  if (action !== "use" && line !== undefined) return fail("Only use accepts line.");
  if (action === "use" && typeof line !== "string") return fail("use requires line.");
  const view = sessionView(ws, action === "clear" ? null : typeof line === "string" ? line : undefined, coreOnly);
  if (!view) return fail("Customer lines require a lines configuration in .nonllis/repos.json.");
  if (!view.ok) {
    // 损坏的偏好不能阻断发现有效选项。
    if (action === "list" && view.invalidSelection) return { ok: true as const, text: view.error };
    if (!view.missingConfig || action !== "clear") return view;
  }
  if (action === "use" || action === "clear") {
    const file = preferenceFile(ws);
    if (!file) return fail("Selecting a customer line requires a stable session ID.");
    try {
      if (action === "clear") rmSync(file, { force: true });
      else {
        mkdirSync(dirname(file), { recursive: true });
        writeFileAtomic(file, JSON.stringify({ line }) + "\n");
      }
    } catch (error) {
      return fail(`Cannot save customer line: ${String(error)}`);
    }
  }
  if (!view.ok) return { ok: true as const, text: "Session default cleared. No customer lines configured." };
  const list = action === "list" ? `Available lines: ${view.available.map(l => l === view.ws.line ? "*" + l : l).join(", ") || "(none)"}\n` : "";
  const ctx = readDelegateContext(view.ws);
  if (coreOnly && ctx && "task" in ctx) {
    const warning = await inspectionWarning(view.ws, ctx, exec);
    if (warning) return fail(warning);
  }
  return { ok: true as const, text: list + describeLine(view, coreOnly, ctx) };
}

/** 显式点名的历史任务可能属于已结束的临时线，不能把会话默认线写回归档。 */
export function toolWorkspace(host: Workspace, view: View, name: string, params: Record<string, unknown>): Workspace | Failure {
  const { ws, active, config, task, available } = view;
  if (name === "nonllis_task" && params.action === "create") {
    const requested = params.line === undefined ? ws.line : params.line;
    if (requested === null) return ws;
    if (typeof requested !== "string" || !available.includes(requested)) {
      return fail(`Invalid customer line. Available lines: ${available.join(", ") || "(none)"}.`);
    }
    if (active && requested !== active) return conflict(task, active);
    // 线检出与任务目录是两棵独立的树，校验前者无法排除后者经过链接写到别处。
    let path = host.checkoutRoot;
    for (const part of [".nonllis", "tasks", "lines", requested]) {
      path = join(path, part);
      const entry = lstatSync(path, { throwIfNoEntry: false });
      if (entry && !entry.isDirectory()) return fail(`Invalid task directory: ${path}`);
    }
    return params.line === undefined ? ws : withLine(host, config, requested, "explicit");
  }
  const closing = name === "nonllis_task" && params.action === "close";
  const historical = closing || name === "nonllis_journal" || name === "nonllis_worktree";
  const targetName = historical && !closing ? params.task : params.name;
  if (typeof targetName !== "string" || targetName === task) return ws;
  if (!historical && !["start", "finish", "archive"].includes(String(params.action))) return ws;
  const lookup = active || !host.line || view.selected || historical ? { ...host, line: null } : ws;
  const target = resolveTaskTarget(lookup, targetName, historical);
  if (!target.ok) return target;
  if (active && active !== target.line && (target.line || params.action === "start")) return conflict(task, active);
  if (!target.line) return ws;
  if ((!historical || closing) && !available.includes(target.line)) return fail(`Missing checkout for ${target.line}.`);
  return withLine(host, config, target.line, "explicit");
}
