import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, readdirSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { ompHome } from "../cli/home.ts";
import { ompSetting } from "../delegate/toggle.ts";
import { readDelegateContext, inspectionWarning, inspectTask } from "../delegate/context.ts";
import { recoveryWarning, type Capabilities } from "../extensions/nonllis/capabilities.ts";
import type { ExecFn } from "../extensions/nonllis/git.ts";
import { buildManifestInput, type ReposManifestInput } from "../extensions/nonllis/init.ts";
import { validateReposConfig } from "../extensions/nonllis/repos-config.ts";
import { checkedPath } from "../extensions/nonllis/close-files.ts";
import { findRoot } from "../extensions/nonllis/runtime.ts";
import { readSessionPointer, sessionFile } from "../extensions/nonllis/pointers.ts";
import { resolveWorkspace, parseWorktreeList, fallbackWorkspace, repoViewsFor, resolveLine, resolvePolyWorkspace, isValidLineName, checkoutLocationMatches, projectWorktrees } from "../extensions/nonllis/workspace.ts";
import { sessionView } from "../extensions/nonllis/session-line.ts";

export interface Context {
  cwd: string;
  agent: { kind: string };
  sessionManager: { getSessionId(): string };
}

export function identity(ctx: Context) {
  if (ctx.agent?.kind !== "main") throw new Error("Main session required");
  const id = ctx.sessionManager.getSessionId();
  if (typeof id !== "string" || !id.trim() || !isAbsolute(ctx.cwd)) throw new Error("Invalid omp binding");
  // The shared filename sanitizer clips at 80 characters and replaces separators.
  return { cwd: realpathSync(ctx.cwd), key: "omp-" + createHash("sha256").update(id, "utf16le").digest("hex") };
}

export function settings(home: string, env = process.env): Capabilities {
  try {
    if (ompHome(undefined, undefined, env).agent !== home || !lstatSync(home).isDirectory()) throw new Error("Invalid omp profile");
    const delegation = ompSetting(home, "delegate").mode;
    return { host: "omp", delegation, workflow: ompSetting(home, "workflow").disabled ? "off" : "on" };
  } catch (error) {
    const warning = String(error);
    return { host: "omp", delegation: { warning }, workflow: { warning } };
  }
}

export function executor(host: { exec: ExecFn }, cwd: string, signal?: AbortSignal): ExecFn {
  return (cmd, args, options) => host.exec(cmd, args, {
    ...options, cwd: options?.cwd ?? cwd,
    signal: signal && options?.signal ? AbortSignal.any([signal, options.signal]) : signal ?? options?.signal,
  });
}

function checkPath(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && ((!stat.isFile() && !stat.isDirectory()) || (stat.isFile() && stat.nlink !== 1))) throw new Error("Unsafe path: " + path);
  return stat;
}

function regular(path: string) {
  const stat = checkPath(path);
  if (stat && !stat.isFile()) throw new Error("Expected regular file: " + path);
  return stat;
}

function contents(file: string) {
  return regular(file) ? readFileSync(file, "utf8") : null;
}

// Keep recovery and project policies visible even when a bad manifest prevents binding.
// Do not guess a task or load package lifecycle instructions on this path.
export async function diagnostics(
  ctx: Context, exec: ExecFn, onRule?: (file: string, kind: "project" | "local") => void,
) {
  const { cwd, key } = identity(ctx);
  const root = findRoot(cwd);
  if (!root) return "";
  checkedPath(root, ".nonllis", true);
  const ws = await resolveWorkspace(exec, root, key);
  const messages: string[] = [];
  try {
    checkedPath(ws.repoRoot, ".nonllis/RUNTIME", true);
    messages.push(recoveryWarning(ws));
  } catch { messages.push("Cannot verify pending close. Preserve project state."); }
  for (const file of ["workflow.md", "workflow.local.md"]) {
    const path = join(root, ".nonllis", file);
    try {
      if (regular(path)) {
        messages.push("Project rules: " + file + "\n" + readFileSync(path, "utf8"));
        onRule?.(path, file === "workflow.md" ? "project" : "local");
      }
    } catch { messages.push("Cannot verify project rules: " + file); }
  }
  return messages.filter(Boolean).join("\n");
}

// Check the writable metadata tree, including a not-yet-active task selected by name.
function metadata(path: string, depth = 1) {
  if (!checkPath(path)?.isDirectory()) return;
  if (depth > 0) for (const name of readdirSync(path)) metadata(join(path, name), depth - 1);
}

// A .git file can refer to a linked checkout. The shared single-root fallback
// is safe for display only when the host can rule out a different pointer root.
async function verifyCheckout(root: string, exec: ExecFn, expected?: string) {
  if (!checkoutLocationMatches(root)) throw new Error("Invalid checkout");
  const file = join(root, ".git");
  if (!checkPath(file)?.isFile()) return;
  const listing = await exec("git", ["worktree", "list", "--porcelain"], { cwd: root, timeout: 3000 });
  if (listing.code !== 0 || listing.killed) throw new Error("Cannot verify Git checkout");
  const { main, entries } = parseWorktreeList(listing.stdout);
  if (!main || !entries.some(entry => entry.path === root) || (expected && realpathSync(main) !== expected)) {
    throw new Error("Unverified Git checkout ownership");
  }
}

export function verifyInit(cwd: string, key: string, params: ReposManifestInput) {
  if (!params.repos) return;
  const manifest = validateReposConfig(buildManifestInput(params), cwd);
  if (!manifest.ok) throw new Error(manifest.error);
  const { lines } = manifest.config;
  if (lines?.dir) checkedPath(cwd, lines.dir, true);
  const { line, source, warning } = resolveLine(cwd, cwd, lines, process.env);
  if (warning) throw new Error("Invalid customer line for init");
  const host = { ...fallbackWorkspace(cwd, key), sessionOnly: true, cwd, line, lineSource: source,
    repos: repoViewsFor(cwd, manifest.config, line) };
  const view = sessionView(host, undefined, true, { ...manifest, file: join(cwd, ".nonllis/repos.json") });
  if (view && !view.ok) throw new Error(view.error);
}

export async function bind(ctx: Context, exec: ExecFn, capabilities: Capabilities) {
  const { cwd, key } = identity(ctx);
  const root = findRoot(cwd);
  const location = (path: string) => {
    const stat = lstatSync(path);
    return [stat.dev, stat.ino];
  };
  const origin = location(cwd);
  checkedPath(cwd, ".nonllis", true);
  if (!root) {
    await verifyCheckout(cwd, exec);
    if (findRoot(cwd)) throw new Error("Project appeared during initialization");
    regular(join(cwd, "AGENTS.md"));
    return { cwd, key, ws: null, exec, capabilities, available: [], stamp: JSON.stringify([cwd, key, null, origin]) };
  }
  checkedPath(root, ".nonllis", true);
  for (const file of ["repos.json", "worktree.json", "workflow.md", "workflow.local.md", ".gitignore"]) {
    regular(join(root, ".nonllis", file));
  }
  regular(join(root, "AGENTS.md"));
  const ws = { ...await resolvePolyWorkspace(exec, root, cwd, key, process.env), sessionOnly: true };
  await verifyCheckout(root, exec, ws.repoRoot);
  if (ws.configError) throw new Error(ws.configError);
  // A project can name an arbitrary environment variable. Never echo its invalid value.
  if (ws.lineWarning) throw new Error("Invalid customer line. Check the configured environment variable.");
  for (const base of new Set([root, ws.repoRoot])) {
    for (const path of ["RUNTIME", "RUNTIME/sessions", "RUNTIME/lines", "tasks", "tasks/lines", "workspace/non", "spec"]) {
      checkedPath(base, ".nonllis/" + path, true);
    }
    const dir = join(base, ".nonllis");
    metadata(join(dir, "RUNTIME"), 2);
    metadata(join(dir, "tasks"));
    metadata(join(dir, "tasks/lines"), 2);
    metadata(join(dir, "workspace"));
    metadata(join(dir, "workspace/non"));
    regular(join(dir, "RUNTIME/active-task"));
    regular(join(dir, "workspace/non/index.md"));
    regular(join(dir, "workspace/non/journal-1.md"));
    regular(join(dir, "spec/index.md"));
  }
  const manifest = join(root, ".nonllis/repos.json");
  const config = contents(manifest);
  // The worktree executor uses the main checkout even for status in a linked tree.
  const snapshot = () => JSON.stringify([
    contents(join(ws.repoRoot, ".nonllis/worktree.json")),
    contents(join(root, ".nonllis/workflow.md")), contents(join(root, ".nonllis/workflow.local.md")),
  ]);
  const policy = snapshot();
  if (config !== null && !ws.repos) throw new Error("Unresolved manifest");
  const file = sessionFile(ws.repoRoot, key);
  const own = readSessionPointer(ws.repoRoot, key);
  if (checkPath(file) && (!own || (own.line != null && !isValidLineName(own.line)))) throw new Error("Invalid session pointer");
  if (own?.task) {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    if (raw.checkout !== own.checkout || (raw.line ?? null) !== own.line) throw new Error("Invalid session pointer");
    const path = resolve(ws.repoRoot, own.checkout);
    if (path !== root && path !== ws.repoRoot && !(await projectWorktrees(exec, ws, undefined, path)).length) {
      throw new Error("Unregistered task checkout");
    }
  }
  const view = sessionView(ws, undefined, true);
  if (view && !view.ok) {
    if (!view.invalidSelection && !view.missingConfig) throw new Error(view.error);
    if (own?.task) {
      const cleared = sessionView(ws, null, true);
      if (!cleared?.ok) throw new Error(view.error);
      const active = readDelegateContext(cleared.ws);
      if (!active || "warning" in active || await inspectionWarning(cleared.ws, active, exec)) throw new Error(view.error);
    }
    const selection = join(ws.repoRoot, ".nonllis/RUNTIME/lines", key + ".json");
    const saved = contents(selection);
    return { cwd, key, ws, exec, capabilities, available: [], repair: view.error,
      stamp: JSON.stringify([ws, config, policy, own, origin, saved, view.error]) };
  }
  const effective = view?.ws ?? ws;
  const active = readDelegateContext(effective);
  if (active) {
    const warning = "warning" in active ? active.warning : await inspectionWarning(effective, active, exec);
    if (warning) throw new Error(warning);
  }
  const stamp = JSON.stringify([ws, effective, config, policy, own, active, view?.selected, origin,
    location(root), location(join(root, ".nonllis")), location(ws.repoRoot)]);
  if (config !== contents(manifest) || policy !== snapshot() ||
      JSON.stringify(own) !== JSON.stringify(readSessionPointer(ws.repoRoot, key))) {
    throw new Error("Workspace changed during inspection");
  }
  const live = identity(ctx);
  if (key !== live.key || cwd !== live.cwd || findRoot(cwd) !== root) throw new Error("Changed omp binding");
  const project = JSON.stringify([location(ws.repoRoot), config, policy, ws.line, view?.selected]);
  return { cwd, key, ws, exec, capabilities, stamp, project, taskLine: view?.active ?? null, available: view?.available ?? [] };
}

// A named handoff can target another checkout or a task outside the current line.
export async function verifyStart(binding: Awaited<ReturnType<typeof bind>>, name?: string) {
  const { ws, exec, available } = binding;
  if (!ws) throw new Error("Missing workspace");
  const target = name ?? readSessionPointer(ws.repoRoot, ws.sessionKey)?.task;
  if (!target) throw new Error("Missing task");
  const check = await inspectTask(ws.repos ? { ...ws, line: null } : ws, target, exec, available);
  if (!check.ok) throw new Error(check.error);
}
