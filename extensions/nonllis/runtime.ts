/**
 * runtime.ts — 不含 pi SDK 的共享运行时：找项目根、采集每轮附加信息与渲染注入段。
 *
 * 为什么单独抽出来：pi 扩展与 Codex CLI 插件都要在每轮把同一份盘上状态渲染成
 * 注入文本，业务逻辑只留这一份，避免两端各写一套后漂移。
 *
 * 约束：
 * - 本文件不 import 任何 pi 包（构建插件时脱离 pi 也能运行）。
 * - 不做进程级会话缓存：`ws` 由调用方用 `resolvePolyWorkspace` 显式构造后传入，
 *   同一状态重复调用输出字节一致。
 * - 所有 git / 盘查询失败都降级，绝不阻塞注入。
 */

import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  buildStartupSection,
  buildStateSection,
  readJournalInfo,
  type RepoGitInfo,
  type StartupOpts,
  type WorktreeEnvInput,
} from "./context.ts";
import { branch, dirtyCount, type ExecFn } from "./git.ts";
import { readWorktreeState, safeRelativePath } from "./provision.ts";
import { loadReposConfig } from "./repos-config.ts";
import { collectChangedFiles, loadSpecMetas, routeSpecs, type CodeRootInput } from "./spec-routing.ts";
import { readActiveTask, readTaskJson } from "./tasks.ts";
import { resolveWorkflow } from "./workflow.ts";
import type { Workspace } from "./workspace.ts";

/** 每轮关心的 workflow 状态块集合。 */
const WORKFLOW_STATUSES = ["no_task", "planning", "in_progress"] as const;

/**
 * 从 dir 逐级向上查找第一个含 `.nonllis/` 的目录。
 * 以 `.nonllis` 目录存在为准，不看 `.pi`——避免撞上全局配置目录（沿用 Trellis 的教训）。
 */
export function findRoot(dir: string): string | null {
  let current = resolve(dir);
  // parent === self 说明已到文件系统根
  for (;;) {
    // 只认目录。`.nonllis` 若是普通文件（误创建/残留），existsSync 会误判为已 init，
    // 这里 stat 失败或非目录都视为不存在，继续向上找
    if (isDirectory(join(current, ".nonllis"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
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
 * 每轮注入的额外输入（见 context.ts StateInput 的两个可选字段）。
 * - worktreeEnv：活动任务的状态文件（provision.ts 写，hook 模式可由项目脚本写）；
 * - specsToRead：改动文件命中 applies-to 的 spec 路径。
 * 全部只读、带超时、失败降级为空：注入路径不能被一次 git 失败拖垮。
 */
export async function collectInjectionExtras(
  ws: Workspace,
  exec: ExecFn,
  options: { readOnly?: boolean } = {},
): Promise<{ worktreeEnv?: WorktreeEnvInput; specsToRead?: string[] }> {
  const active = readActiveTask(ws, options);
  if (active === null || active.stale || active.dir === null) {
    return {};
  }
  const out: { worktreeEnv?: WorktreeEnvInput; specsToRead?: string[] } = {};
  const state = readWorktreeState(ws.repoRoot, active.name);
  const read = readTaskJson(join(active.dir, "task.json"));
  const task = read.ok ? read.task : null;
  // polyrepo 文件名只含任务名，必须再核对绑定路径，避免串用另一条线的端口或项目。
  if (state !== null && state.task === active.name &&
      (ws.repos === undefined || state.path === safeRelativePath(task?.extra?.worktree_path))) {
    out.worktreeEnv = {
      ...(state.slot !== undefined ? { slot: state.slot } : {}),
      ...(state.ports !== undefined ? { ports: state.ports } : {}),
      ...(state.project !== undefined ? { project: state.project } : {}),
      ...(state.env !== undefined ? { env: state.env } : {}),
    };
  }

  // 代码根：polyrepo 按 task.json.worktree_path（任务树）或 ws.repos 根；单仓按任务目录所在 checkout
  const inputs: CodeRootInput[] = [];
  const bases = (id?: string): string[] => {
    const extras = task?.extra ?? {};
    const perRepo = extras.worktree_bases;
    const base = perRepo !== null && typeof perRepo === "object" && id !== undefined
      ? (perRepo as Record<string, unknown>)[id]
      : undefined;
    return [typeof base === "string" ? base : "", typeof extras.base_branch === "string" ? extras.base_branch : "", "main", "master"];
  };
  if (ws.repos !== undefined) {
    const worktreePath = safeRelativePath(task?.extra?.worktree_path);
    for (const repo of ws.repos) {
      const root = worktreePath !== null ? resolve(ws.checkoutRoot, worktreePath, repo.path) : repo.root;
      if (existsSync(root)) {
        inputs.push({ root, prefix: repo.path, bases: bases(repo.id) });
      }
    }
    inputs.push({ root: ws.checkoutRoot, bases: bases() });
  } else {
    // 单仓：spec 是分支作用域，任务目录在哪就到哪查（主仓会话持有 worktree 任务时即 worktree）
    const taskCheckout = active.checkout !== null ? resolve(ws.repoRoot, active.checkout) : ws.checkoutRoot;
    inputs.push({ root: existsSync(taskCheckout) ? taskCheckout : ws.checkoutRoot, bases: bases() });
  }
  const specRoot = join(ws.repos !== undefined ? ws.checkoutRoot : inputs[0]!.root, ".nonllis", "spec");
  // polyrepo 按线过滤层（ws.repos 存在时 ws.line 为 string | null）；单仓传 undefined 全收
  const metas = loadSpecMetas(specRoot, ws.repos !== undefined ? ws.line : undefined);
  if (metas.length === 0) {
    return out;
  }
  const changes = await collectChangedFiles(exec, inputs);
  const routed = routeSpecs(metas, changes.paths);
  if (routed.length > 0) {
    out.specsToRead = routed.map((file) => `.nonllis/spec/${file}`);
  }
  return out;
}

/**
 * 渲染每轮状态段（`nonllis_state` 的裸文本，不含外层 XML 标签）。
 *
 * @param ws          调用方用 resolvePolyWorkspace 构造的工作区视图
 * @param exec        只读 git 查询用的执行器
 * @param packageRoot package 根（内置 workflow.md 所在目录）
 * @returns 状态段文本；状态不变时重复调用逐字节一致
 */
export async function renderState(
  ws: Workspace,
  exec: ExecFn,
  packageRoot: string,
  options: { readOnly?: boolean } = {},
): Promise<string> {
  // 项目覆盖的 workflow.md 优先，回退 package 内置；缺块由 context 可见报错
  const workflow = resolveWorkflow(ws.checkoutRoot, packageRoot, WORKFLOW_STATUSES);
  // worktree 装配状态与 spec 路由要读盘 / 跑 git，异步采集后交给纯函数构造
  const extras = await collectInjectionExtras(ws, exec, options);
  return buildStateSection({ ws, workflow, ...extras, ...options });
}

/**
 * 渲染首轮启动摘要段（`nonllis_startup` 的裸文本），含分支 / 脏文件 / journal 统计。
 *
 * @param ws          调用方用 resolvePolyWorkspace 构造的工作区视图
 * @param exec        只读 git 查询用的执行器
 * @param packageRoot package 根（内置 workflow.md 所在目录）
 * @returns 启动摘要段文本；git / journal 查询失败均降级为占位，不抛异常
 */
export async function renderStartup(
  ws: Workspace,
  exec: ExecFn,
  packageRoot: string,
): Promise<string> {
  const root = ws.checkoutRoot;
  const workflow = resolveWorkflow(root, packageRoot, WORKFLOW_STATUSES);
  // journal 是仓库级状态：worktree 里读到的是分叉副本，统一读主 checkout（背景见 `spec/worktree.md`）
  const journalInfo = readJournalInfo(ws.repoRoot);
  // lines.dir / env 从 repos.json 同步读（纯读盘，开销可忽略）；不塞进 Workspace，
  // 让既有字段与 return 保持原样。读失败时 configError 已让 state 段出 warning，
  // startup 段退化为单仓形态（查纪律根的 Branch），不输出 Line:/Repo: 行。
  const configResult = ws.repos !== undefined ? loadReposConfig(root) : null;
  if (ws.repos !== undefined && configResult !== null && configResult.ok) {
    // polyrepo：分支/脏文件要查每个成员仓，而不是纪律根。
    // 为什么 polyrepo 下不查纪律根的 Branch：根仓只纳管 .nonllis 等纪律文件，分支与业务代码无关；
    // 在 lines/hy/backend 开会话时模型关心的是 backend/frontend 的分支和脏文件，
    // 所以逐成员仓查询并输出 Repo 行。branch 返回 "HEAD" 即 detached。
    const repos: RepoGitInfo[] = await Promise.all(
      ws.repos.map(async (r): Promise<RepoGitInfo> => {
        const [b, d] = await Promise.all([branch(exec, r.root), dirtyCount(exec, r.root)]);
        return { id: r.id, branch: b, dirty: d, ...(b === "HEAD" ? { detached: true } : {}) };
      }),
    );
    const lines = configResult.config.lines;
    const opts: StartupOpts | undefined =
      lines === undefined
        ? undefined
        : { linesDir: lines.dir, ...(lines.env !== undefined ? { linesEnv: lines.env } : {}) };
    return buildStartupSection(ws, { repos }, journalInfo, workflow, opts);
  }
  // 单仓 / manifest 非法：既有逻辑一行不变，查纪律根的 Branch。
  const [branchName, dirty] = await Promise.all([branch(exec, root), dirtyCount(exec, root)]);
  return buildStartupSection(ws, { branch: branchName, dirty }, journalInfo, workflow);
}
