/**
 * workspace.ts — 双根解析：checkout 根（离 cwd 最近的 `.nonllis/`）与仓库主工作树根。
 *
 * 设计（任务 12-10-worktree-p0p1 的 design.md §3.1）：
 * - 主工作树判定用 `git worktree list --porcelain` 的**首条** `worktree <path>`
 *   （git 文档保证 main 在前；与 Trellis `common/git.py main_worktree_root` 同口径）。
 * - 全部失败降级：非 git / code!==0 / 首条路径不存在 → `repoRoot = checkoutRoot`、`isWorktree = false`，
 *   绝不阻塞状态注入（沿用 git.ts 的降级原则）。
 * - 本模块不 import pi：exec 由调用方注入，单测直接喂 porcelain 文本。
 */

import { realpathSync, statSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { branch, type ExecFn } from "./git.ts";

/** git 查询超时（与 git.ts 一致：不拖慢状态注入）。 */
const GIT_TIMEOUT_MS = 3000;

/** porcelain 里的一条 worktree 记录。 */
export interface WorktreeEntry {
  /** 绝对路径。 */
  path: string;
  /** HEAD sha；缺失为 null。 */
  head: string | null;
  /** 分支名（去掉 `refs/heads/`）；detached 时为 null。 */
  branch: string | null;
  /** detached HEAD。 */
  detached: boolean;
  /** 裸仓（bare）：porcelain 里只有一行 `bare` 标签，没有工作树。 */
  bare: boolean;
}

/** parseWorktreeList 的结果：main 为主工作树路径（首条），entries 含全部（含 main）。 */
export interface WorktreeParse {
  main: string | null;
  entries: WorktreeEntry[];
}

/**
 * 解析 `git worktree list --porcelain` 输出。
 *
 * 记录之间用空行分隔；每条形如：
 *   worktree /abs/main
 *   HEAD 1234abc
 *   branch refs/heads/main
 * （detached 时用 `detached` 行代替 branch；locked / prunable 等附加行忽略）
 */
export function parseWorktreeList(stdout: string): WorktreeParse {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;

  const flush = (): void => {
    if (current !== null && current.path !== "") {
      entries.push(current);
    }
    current = null;
  };

  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      flush();
      continue;
    }
    const space = line.indexOf(" ");
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? "" : line.slice(space + 1);

    if (key === "worktree") {
      flush();
      current = { path: value, head: null, branch: null, detached: false, bare: false };
      continue;
    }
    if (current === null) {
      continue; // 首条 worktree 行之前的内容一律忽略
    }
    if (key === "HEAD") {
      current.head = value;
    } else if (key === "branch") {
      current.branch = value.replace(/^refs\/heads\//, "");
    } else if (key === "detached") {
      current.detached = true;
    } else if (key === "bare") {
      current.bare = true;
    }
  }
  flush();

  return { main: entries.length > 0 ? entries[0].path : null, entries };
}

/**
 * 会话指针的 key：把 pi session id（uuid 形态）净化成安全文件名。
 * 其他平台 / 测试环境可能没有 session id，统一落到 `default`。
 */
export function sanitizeSessionKey(id: string | null | undefined): string {
  if (id === null || id === undefined) {
    return "default";
  }
  const cleaned = id
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .slice(0, 80);
  return cleaned === "" || cleaned === "." || cleaned === ".." ? "default" : cleaned;
}

/**
 * 一次会话的工作区视图。
 * - `checkoutRoot`：findRoot 结果（当前 checkout，任务目录与代码在这里）
 * - `repoRoot`：主工作树（仓库级状态：RUNTIME 指针、journal 的唯一写者）
 * - `isWorktree`：当前 checkout 是否 linked worktree
 * - `sessionKey`：会话指针文件名
 */
export interface Workspace {
  checkoutRoot: string;
  repoRoot: string;
  isWorktree: boolean;
  sessionKey: string;
}

/**
 * 路径规范化：真实路径优先（macOS 上 /tmp → /private/tmp，`git worktree list` 打印的是后者；
 * 不统一会让同一个目录被判成「两个 checkout」）。路径不存在时退回 resolve。
 */
export function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** 非 git / 解析失败时的降级工作区（与改造前行为等价：单根）。 */
export function fallbackWorkspace(checkoutRoot: string, sessionKey = "default"): Workspace {
  const root = canonicalPath(checkoutRoot);
  return { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: sanitizeSessionKey(sessionKey) };
}

/** 路径存在且是目录；stat 抛错（不存在/无权限）返回 false。 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * 解析工作区：`git worktree list --porcelain` 的首条为主工作树。
 * 任何失败都降级为单根，不抛异常。
 */
export async function resolveWorkspace(
  exec: ExecFn,
  checkoutRoot: string,
  sessionKey: string,
): Promise<Workspace> {
  const key = sanitizeSessionKey(sessionKey);
  const checkout = canonicalPath(checkoutRoot);
  let stdout: string | null = null;
  try {
    const result = await exec("git", ["worktree", "list", "--porcelain"], {
      cwd: checkout,
      timeout: GIT_TIMEOUT_MS,
    });
    if (result.code === 0) {
      stdout = result.stdout;
    }
  } catch {
    stdout = null;
  }
  if (stdout === null) {
    return fallbackWorkspace(checkout, key);
  }

  const parsed = parseWorktreeList(stdout);
  // 首条必须是真实存在的目录：prune 之后的残留记录不能拿来当 repoRoot
  if (parsed.main === null || !isDirectory(parsed.main)) {
    return fallbackWorkspace(checkout, key);
  }
  // 裸仓（bare + linked worktree）：没有主工作树，收口指令无处执行 → 降级单根
  if (parsed.entries[0].bare) {
    return fallbackWorkspace(checkout, key);
  }
  const main = canonicalPath(parsed.main);
  if (main === checkout) {
    return { checkoutRoot: checkout, repoRoot: checkout, isWorktree: false, sessionKey: key };
  }
  // 只有「第 2..N 条 linked worktree」才算 worktree：monorepo 子目录自带 `.nonllis/` 时
  // checkoutRoot 既不是主工作树也不在列表里，必须降级，否则会把子目录误判成 worktree。
  const isLinked = parsed.entries
    .slice(1)
    .some((entry) => canonicalPath(entry.path) === checkout);
  if (!isLinked) {
    return fallbackWorkspace(checkout, key);
  }
  return { checkoutRoot: checkout, repoRoot: main, isWorktree: true, sessionKey: key };
}

/** 任意 checkout 路径相对 repoRoot 的展示路径（posix 分隔符）。 */
export function relativeCheckout(repoRoot: string, checkoutRoot: string): string {
  const rel = relative(repoRoot, checkoutRoot);
  return rel === "" ? "." : rel.split("\\").join("/");
}

/** checkout 相对 repoRoot 的展示路径：主 checkout 为 `.`，worktree 为 `../x-wt/slug` 之类的 posix 路径。 */
export function checkoutRelPath(ws: Workspace): string {
  return relativeCheckout(ws.repoRoot, ws.checkoutRoot);
}

/** repoRoot 的目录名（注入里 `worktree of <name>` 用）。 */
export function repoName(ws: Workspace): string {
  return basename(ws.repoRoot);
}

/** 列出当前仓库的全部 worktree 记录；非 git / 命令失败返回空数组（调用方降级）。 */
export async function listWorktrees(exec: ExecFn, ws: Workspace): Promise<WorktreeEntry[]> {
  try {
    const result = await exec("git", ["worktree", "list", "--porcelain"], {
      cwd: ws.checkoutRoot,
      timeout: GIT_TIMEOUT_MS,
    });
    if (result.code !== 0) {
      return [];
    }
    return parseWorktreeList(result.stdout).entries;
  } catch {
    return [];
  }
}

/** 任务目录是否已提交到当前分支（`git ls-files --error-unmatch`）；非 git / 失败按「未提交」处理。 */
async function taskCommitted(exec: ExecFn, checkoutRoot: string, task: string): Promise<boolean> {
  try {
    const result = await exec(
      "git",
      ["ls-files", "--error-unmatch", "--", `.nonllis/tasks/${task}`],
      { cwd: checkoutRoot, timeout: GIT_TIMEOUT_MS },
    );
    return result.code === 0;
  } catch {
    return false;
  }
}

/**
 * `archive` / `journal` 这类「仓库级动作」在 worktree 里执行时的拒绝文案。
 * 文案即契约（测试按子串断言）：必须给出当前分支、主 checkout 绝对路径与下一步；
 * archive 还要说明任务目录是否已提交到分支（未提交才追加「先提交再合流」那行）。
 */
export async function repoLevelActionError(
  exec: ExecFn,
  ws: Workspace,
  action: "archive" | "journal",
  task?: string,
): Promise<string> {
  const branchName = await branch(exec, ws.checkoutRoot);
  // detached 时 `git rev-parse --abbrev-ref HEAD` 返回 "HEAD"（exit 0），不是 null
  const where = branchName === null || branchName === "HEAD" ? "detached HEAD" : branchName;
  const head = `${action} is a repo-level action; this checkout is a worktree (${where}).`;
  if (action === "archive") {
    const lines = [head, `Run it in the main checkout: ${ws.repoRoot}`];
    if (task === undefined) {
      lines.push("The task directory lives on the task branch: commit it there, merge into main, then archive in the main checkout.");
    } else {
      const committed = await taskCommitted(exec, ws.checkoutRoot, task);
      lines.push(
        committed
          ? "The task directory is committed on this branch: merge it into main, then archive in the main checkout."
          : "The task directory is not committed on this branch yet — commit it, merge it into main, then archive in the main checkout.",
      );
    }
    return lines.join("\n");
  }
  return [
    head,
    `Run it in the main checkout: ${ws.repoRoot} (the nonllis_journal tool there, or /nonllis-journal).`,
    "Commit oids are validated against the same repository, so nothing needs to be rewritten.",
  ].join("\n");
}
