/**
 * 两端主会话共用的派发上下文。只读本轮已解析的工作区和会话指针，
 * 不从子任务文本、旧镜像或进程环境推断写入目标。
 */
import { existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { taskTreeRepos } from "../extensions/nonllis/context.ts";
import { readSessionPointer } from "../extensions/nonllis/pointers.ts";
import { safeRelativePath } from "../extensions/nonllis/provision.ts";
import { loadReposConfig } from "../extensions/nonllis/repos-config.ts";
import { readActiveTask, readTaskJson, type TaskJson } from "../extensions/nonllis/tasks.ts";
import { repoViewsFor, type RepoView, type Workspace } from "../extensions/nonllis/workspace.ts";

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
  const read = readTaskJson(join(active.dir, "task.json"));
  if (!read.ok || read.task.status === "completed") return null;
  const task = read.task;
  if (ws.lineWarning !== undefined) return { warning: `Line ignored: ${ws.lineWarning}` };
  if (task.name !== active.name) return { warning: "Verify task.json name before dispatch." };
  // 单仓以实际命中的目录为准。指针记录的 checkout 可能已经随 merge 改变。
  if (!ws.repos) {
    return { task, dir: active.dir, root: dirname(dirname(dirname(active.dir))), worktreePath: null };
  }

  // 未定线主会话接续线任务时，启动时的成员仓视图仍指向主检出。
  // readActiveTask 已校验目录、声明和指针的一致性，但允许跨线只读查看旧任务。
  const line = active.line ?? task.line ?? ws.line ?? readSessionPointer(ws.repoRoot, ws.sessionKey)?.line ?? null;
  if (ws.line && ws.line !== line) return { warning: "Switch back to the task's customer line before dispatch." };
  const path = task.extra?.worktree_path;
  const worktreePath = safeRelativePath(path);
  if (path != null && worktreePath === null) return { warning: "Invalid task worktree_path. Verify code roots before dispatch." };
  const root = ws.checkoutRoot;
  let repos = ws.repos;
  if (worktreePath !== null) {
    const members = taskTreeRepos(ws, worktreePath, task.extra?.worktree_bases);
    if ("warning" in members) return members;
    repos = members;
  } else if (line !== ws.line) {
    const config = loadReposConfig(root);
    if (!config.ok) return { warning: "Cannot resolve customer line repositories." };
    repos = repoViewsFor(root, config.config, line);
  }
  return { task, dir: active.dir, root, repos, line, worktreePath };
}

/** 只给路径与待补充的本次派发字段。长路径不能截断后当作可用的写入目标。 */
export function renderDelegateContext(ctx: DelegateContext): string {
  const { task, dir, root, repos, line } = ctx;
  const design = join(dir, "design.md");
  const paths = repos?.map(repo => {
    const fallback = repo.fallback ? " (main checkout fallback, verify first)" : "";
    return `${repo.id}=${repo.root}${fallback}`;
  });
  const lines = [
    `Active task: ${relative(root, dir).split(sep).join("/")}`,
    `PRD: ${join(dir, "prd.md")}`,
    ...(existsSync(design) ? [`Design: ${design}`] : []),
    `Spec index: ${join(root, ".nonllis/spec/index.md")}`,
    ...(repos ? [`Customer line: ${line ?? "(none)"}`] : []),
    `Dispatch paths: ${paths?.join(", ") ?? root}`,
  ];
  // Codex Hook 还需容纳状态块、启动信息和项目追加规则，给路径留出固定预算。
  if (lines.some(text => /[\x00-\x1f\u2028\u2029]/.test(text)) || lines.join("\n").length > 1800) {
    return "Dispatch paths unsafe or too long. Verify absolute paths before delegation.";
  }
  lines.push(task.status === "planning"
    ? "Planning: read-only delegation only. Main session saves research/ reports."
    : "Default read-only. Specify exclusive writable files for implementation. For review add boundaries, changed files and check commands/results.");
  lines.push("Add goal, acceptance criteria and verification. Sub-agents must not delegate, manage lifecycle or write to git.");
  return lines.join("\n");
}
