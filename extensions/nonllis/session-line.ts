/** 宿主绑定只用于核对请求来源。每次调用重新叠加会话选择与任务归属，避免同轮切线读到旧视图。 */
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readDelegateContext } from "../../delegate/context.ts";
import { writeFileAtomic } from "./atomic.ts";
import { checkedPath, PENDING, readRecord } from "./close-files.ts";
import { formatLine } from "./context.ts";
import { readOwnPointer, readSessionPointer, RUNTIME_DIR, type OwnPointer } from "./pointers.ts";
import { loadReposConfig, type ReposConfig } from "./repos-config.ts";
import { resolveTaskTarget } from "./tasks.ts";
import { isValidLineName, repoViewsFor, sanitizeSessionKey, type Workspace } from "./workspace.ts";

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
function availableLines(root: string, dir: string): string[] {
  try {
    const container = resolve(realpathSync(root), dir);
    if (realpathSync(container) !== container) return [];
    return readdirSync(container, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && isValidLineName(entry.name))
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
export function sessionView(host: Workspace, override?: string | null): View | Failure | null {
  const manifest = host.repos ? loadReposConfig(host.checkoutRoot) : null;
  if (!manifest?.ok || !manifest.config.lines) {
    // 已有偏好的会话不能因为客户线配置被删除就转而创建平台任务。
    if (readSelection(preferenceFile(host)) !== null) {
      return { ...fail("Saved customer line has no configuration. Restore repos.json lines or run nonllis_line clear."), missingConfig: true };
    }
    // 单次指定客户线不会保存偏好。清单缺失时仍按全部线检查自有指针，
    // 防止单仓的失效指针清理或下一次 create 覆盖尚未收尾的任务。
    const pointer = readSessionPointer(host.repoRoot, host.sessionKey);
    if (pointer?.task && pointer.line) {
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
  const available = availableLines(host.checkoutRoot, lines.dir);
  const hint = `Use nonllis_line use or clear. Available lines: ${available.join(", ") || "(none)"}.`;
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

export function describeLine(view: View): string {
  const { ws, config, selected, task } = view;
  const ctx = readDelegateContext(ws);
  const paths = ctx && "warning" in ctx ? [ctx.warning] :
    (ctx?.repos ?? ws.repos ?? []).map(r => `Repo ${r.id}: ${r.root}${r.fallback ? " (main checkout fallback)" : ""}`);
  return [
    formatLine(ws, { linesDir: config.lines!.dir, linesEnv: config.lines!.env }),
    `Session default: ${selected ?? "(none)"} | Active task: ${task ?? "(none)"}`,
    ...paths,
  ].join("\n");
}

export function runLineAction(ws: Workspace, params: Record<string, unknown>) {
  const { action, line } = params;
  if (!["list", "current", "use", "clear"].includes(String(action))) return fail("Invalid nonllis_line action.");
  if (action !== "use" && line !== undefined) return fail("Only use accepts line.");
  if (action === "use" && typeof line !== "string") return fail("use requires line.");
  const view = sessionView(ws, action === "clear" ? null : typeof line === "string" ? line : undefined);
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
  return { ok: true as const, text: list + describeLine(view) };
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
