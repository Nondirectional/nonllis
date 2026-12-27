/**
 * 两端主会话共用的派发上下文。只读本轮已解析的工作区和会话指针，
 * 不从子任务文本、旧镜像或进程环境推断写入目标。
 */
import { existsSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { readSessionPointer } from "../extensions/nonllis/pointers.ts";
import { loadWorktreeConfig, renderTemplate, slugForTask } from "../extensions/nonllis/worktree-config.ts";
import { readWorktreeState, safeRelativePath, worktreeStateFile } from "../extensions/nonllis/provision.ts";
import { loadReposConfig } from "../extensions/nonllis/repos-config.ts";
import { readActiveTask, readTaskJson, resolveTaskTarget, taskDir, taskDirectoryAbsent, taskPathWarning, type TaskJson } from "../extensions/nonllis/tasks.ts";
import type { ExecFn } from "../extensions/nonllis/git.ts";
import { checkoutStamp, fallbackWorkspace, projectWorktrees, repoViewsFor, taskTreeRepos, type RepoView, type Workspace } from "../extensions/nonllis/workspace.ts";

export interface DelegateContext {
  task: TaskJson;
  dir: string;
  root: string;
  line?: string | null;
  repos?: RepoView[];
  worktreePath: string | null;
}

/**
 * 只读快照供规范路由和派发共用。无任务或指针损坏时返回 null，由状态段解释原因。
 * 镜像兼容读取不授予接管权，线或任务树不可信时阻止派发。
 */
export function readDelegateContext(ws: Workspace): DelegateContext | { warning: string } | null {
  if (ws.configError !== undefined) return null;
  const active = readActiveTask(ws, { readOnly: true });
  if (!active || active.stale || !active.dir) return null;
  if (active.source !== "session") return null;
  if (!ws.repos && active.checkout && ws.inspectionRoots) {
    const owner = resolve(ws.repoRoot, active.checkout);
    const dir = taskDir(owner, active.name);
    if (dir !== active.dir && (!ws.inspectionRoots.has(owner) || !taskDirectoryAbsent(owner, active.name))) {
      return { warning: "Task exists in both the current checkout and the session checkout. Verify the task directory." };
    }
  }
  const warning = taskPathWarning(ws.repos ? ws.checkoutRoot : dirname(dirname(dirname(active.dir))), active.dir);
  if (warning) return { warning };
  const read = readTaskJson(join(active.dir, "task.json"));
  if (!read.ok || read.task.status === "completed") return null;
  const line = active.line ?? read.task.line ?? ws.line ?? readSessionPointer(ws.repoRoot, ws.sessionKey)?.line ?? null;
  return taskContext(ws, { name: active.name, dir: active.dir }, read.task, line);
}

/** 采集前后核对同一份 Git 登记。旧任务可没有 branch，仍不能把两个分支的结果合并。 */
export async function inspectionGuard(ws: Workspace, ctx: DelegateContext, exec: ExecFn) {
  const before: string[] = [];
  const stamp = checkoutStamp(ctx.root, ctx.repos);
  const warning = await inspectionWarning(ws, ctx, exec, before);
  return {
    warning,
    async changed() {
      if (warning) return true;
      const after: string[] = [];
      if (before.length && await inspectionWarning(ws, ctx, exec, after)) return true;
      return stamp !== checkoutStamp(ctx.root, ctx.repos) || JSON.stringify(before) !== JSON.stringify(after);
    },
  };
}

/** 物理路径存在仍可能是旧址复用。仅将成员仓当前登记、且 Git 公共目录一致的工作树作为代码根。 */
export async function inspectionWarning(ws: Workspace, ctx: DelegateContext, exec: ExecFn, identities?: string[]) {
  function registered(path: string, entry?: { branch: string | null }) {
    if (!entry) return false;
    identities?.push(JSON.stringify([path, entry.branch]));
    return true;
  }
  if (ctx.root !== ws.checkoutRoot || ws.isWorktree) {
    // 在关联检出本身打开的会话也要由主检出确认登记，不能把当前目录当作自身的证明。
    const owner = ctx.root === ws.checkoutRoot ? fallbackWorkspace(ws.repoRoot) : ws;
    const tree = (await projectWorktrees(exec, owner, undefined, ctx.root)).find(entry => entry.path === ctx.root);
    if (!registered(ctx.root, tree)) return "Verify the active task checkout before inspection.";
  }
  if (!ctx.worktreePath) return;
  const manifest = loadReposConfig(ws.repoRoot);
  const warning = "Verify task worktree ownership before inspection.";
  if (!manifest.ok || !ctx.repos?.length) return warning;
  // 自定义树可能位于客户线容器外。同一成员仓可有多个客户的工作树，须同时核对任务绑定。
  const state = readWorktreeState(ws.repoRoot, ctx.task.name);
  if (!state && existsSync(worktreeStateFile(ws.repoRoot, ctx.task.name))) return warning;
  if (state && (state.task !== ctx.task.name || state.path !== ctx.worktreePath)) return warning;
  // 先 up 再 start 的旧任务会记录常驻成员分支。建树记录和模板优先，最终仍须匹配 Git。
  const config = loadWorktreeConfig(ws.repoRoot);
  let branch = state?.branch;
  if (config.ok && config.config.members?.length) {
    const slug = slugForTask(ctx.task.name, state?.slug || undefined);
    if (!slug.ok || !ctx.line) return warning;
    const vars = { repo: basename(ws.repoRoot), task: ctx.task.name, slug: slug.slug, line: ctx.line, root: "", base: "", branch: "" };
    const expected = renderTemplate(config.config.branch, vars);
    if (resolve(ws.repoRoot, renderTemplate(config.config.root, vars)) !== resolve(ws.repoRoot, ctx.worktreePath) ||
        (branch && expected !== branch)) return warning;
    branch = expected;
  }
  branch ??= ctx.task.branch ?? undefined;
  for (const repo of ctx.repos) {
    const member = manifest.config.repos.find(item => item.id === repo.id);
    if (!member) return warning;
    const root = resolve(ws.repoRoot, manifest.config.root, member.path);
    if (root === repo.root || root !== resolve(ws.repoRoot, repo.path)) return warning;
    const memberWs = fallbackWorkspace(root);
    if (memberWs.checkoutRoot !== root) return warning;
    const trees = await projectWorktrees(exec, memberWs, undefined, repo.root);
    if (!registered(repo.root, trees.find(entry => entry.path === repo.root && (!branch || entry.branch === branch)))) return warning;
  }
}

/** 点名查看不写会话指针。多检出同名时不能自动替用户选择代码根。 */
export async function inspectTask(ws: Workspace, name: string, exec: ExecFn, availableLines: readonly string[]) {
  const error = ws.configError || ws.lineWarning;
  if (error) return { ok: false as const, error };
  const roots = new Set([ws.checkoutRoot]);
  if (!ws.repos) for (const tree of await projectWorktrees(exec, ws)) roots.add(tree.path);
  const matches = [];
  for (const checkoutRoot of roots) {
    const target = resolveTaskTarget({ ...ws, checkoutRoot }, name);
    if (!target.ok) return target;
    if (!target.dir) continue;
    const warning = taskPathWarning(checkoutRoot, target.dir);
    if (warning) return { ok: false as const, error: warning };
    matches.push({ name, dir: target.dir, line: target.line });
  }
  if (matches.length !== 1) return { ok: false as const, error: "Missing or ambiguous task. Check customer line and nonllis_task status." };
  const selected = matches[0];
  const read = readTaskJson(join(selected.dir, "task.json"));
  if (!read.ok) return { ok: false as const, error: read.problem };
  // 任务目录可能比客户线检出存活更久。只接受 sessionView 验证过的实际目录，禁止借链接或缺失配置回退到其他线。
  if ((selected.line && !availableLines.includes(selected.line)) || (read.task.line && selected.line !== read.task.line)) {
    return { ok: false as const, error: "Restore the customer line configuration before inspection." };
  }
  const resolved = taskContext(ws, selected, read.task, selected.line ?? ws.line ?? null);
  if ("warning" in resolved) return { ok: false as const, error: resolved.warning };
  if (resolved.line && resolved.repos && !resolved.worktreePath) {
    // 客户线目录本身合法时，成员目录仍可能经过链接指向另一条线。
    const config = loadReposConfig(ws.checkoutRoot);
    const lines = config.ok ? config.config.lines : undefined;
    if (!lines || lines.repos.some(member => {
      const repo = resolved.repos?.find(item => item.id === member.id);
      // 普通线成员缺失时保留现有主检出回退。绑定任务树仍须逐一通过成员登记校验。
      if (!repo) return true;
      const expected = repo.fallback ? resolve(ws.checkoutRoot, repo.path)
        : resolve(ws.checkoutRoot, lines.dir, resolved.line!, member.path);
      return repo.root !== expected || !existsSync(expected);
    })) return { ok: false as const, error: "Verify customer line member paths before inspection." };
  }
  const warning = await inspectionWarning(ws, resolved, exec);
  if (warning) return { ok: false as const, error: warning };
  const paths = renderDelegateContext(resolved, false, "Inspected task");
  return { ok: true as const, text: "Read-only, no adoption. Status: " + read.task.status + "\n" + paths };
}

function taskContext(ws: Workspace, active: { name: string; dir: string }, task: TaskJson, line: string | null): DelegateContext | { warning: string } {
  if (ws.lineWarning !== undefined) return { warning: `Line ignored: ${ws.lineWarning}` };
  if (task.name !== active.name) return { warning: "Verify task.json name before dispatch." };
  // 单仓以实际命中的目录为准。指针记录的 checkout 可能已经随 merge 改变。
  if (!ws.repos) {
    return { task, dir: active.dir, root: dirname(dirname(dirname(active.dir))), worktreePath: null };
  }

  // 未定线主会话接续线任务时，启动时的成员仓视图仍指向主检出。
  // readActiveTask 已校验目录、声明和指针的一致性，但允许跨线只读查看旧任务。
  if (ws.line && ws.line !== line) return { warning: "Switch back to the task's customer line before dispatch." };
  const path = task.extra?.worktree_path;
  const worktreePath = safeRelativePath(path);
  if (path != null && worktreePath === null) return { warning: "Invalid task worktree_path. Verify code roots before dispatch." };
  const root = ws.checkoutRoot;
  let repos = ws.repos;
  if (worktreePath !== null) {
    const members = taskTreeRepos(ws, worktreePath, task.extra?.worktree_bases, line);
    if ("warning" in members) return members;
    repos = members;
  } else if (line !== ws.line) {
    const config = loadReposConfig(root);
    if (!config.ok) return { warning: "Cannot resolve customer line repositories." };
    repos = repoViewsFor(root, config.config, line);
  }
  return { task, dir: active.dir, root, repos, line, worktreePath };
}

/** 只给路径与任务特有约束；共享派发规则归 guidance，避免同轮重复。 */
export function renderDelegateContext(ctx: DelegateContext, dispatch = true, label = "Active task"): string {
  const { task, dir, root, repos, line } = ctx;
  const design = join(dir, "design.md");
  const paths = repos?.map(repo => {
    const fallback = repo.fallback ? " (main checkout fallback, verify first)" : "";
    return `${repo.id}=${repo.root}${fallback}`;
  });
  const lines = [
    `${label}: ${relative(root, dir).split(sep).join("/")}`,
    `PRD: ${join(dir, "prd.md")}`,
    ...(existsSync(design) ? [`Design: ${design}`] : []),
    `Spec index: ${join(root, ".nonllis/spec/index.md")}`,
    ...(repos ? [`Customer line: ${line ?? "(none)"}`] : []),
    `${dispatch ? "Dispatch paths" : "Code paths"}: ${paths?.join(", ") ?? root}`,
  ];
  // Codex Hook 还需容纳状态块、启动信息和项目追加规则，给路径留出固定预算。
  if (lines.some(text => /[\x00-\x1f\u2028\u2029]/.test(text)) || lines.join("\n").length > 1800) {
    if (!dispatch) return "Code paths unsafe or too long. Verify absolute paths before editing.";
    return "Dispatch paths unsafe or too long. Verify absolute paths before delegation.";
  }
  if (dispatch && task.status === "planning") {
    lines.push("Planning: read-only delegation only. Main saves research/.");
  }
  return lines.join("\n");
}
