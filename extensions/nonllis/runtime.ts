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

import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { capabilitySummary, coreNotice, memberPaths, recoveryWarning, type Capabilities } from "./capabilities.ts";
import { modeNotice, type DelegateMode } from "../../delegate/toggle.ts";
import { inspectionGuard, readDelegateContext, renderDelegateContext, type DelegateContext } from "../../delegate/context.ts";
import {
  buildStartupSection,
  buildStateSection,
  readJournalInfo,
  type RepoGitInfo,
  type StartupOpts,
  type WorktreeEnvInput,
} from "./context.ts";
import { branch, dirtyCount, type ExecFn } from "./git.ts";
import { readWorktreeState } from "./provision.ts";
import { loadReposConfig } from "./repos-config.ts";
import { readOwnPointer } from "./pointers.ts";
import { routingWorkspace, specAdvice, specReasons } from "./spec-advice.ts";
import { sameSessionView, sessionView } from "./session-line.ts";
import { taskGuide, type GuideObserver } from "../../delegate/guides.mjs";
import { readActiveTask, readTaskJson } from "./tasks.ts";
import { hostWorkflow, resolveWorkflow, type ResolvedWorkflow } from "./workflow.ts";
import { aliasContext, ompCommitRule, type AliasObserver } from "../../delegate/skills.mjs";
import { checkoutStamp, type Workspace } from "./workspace.ts";

/** 记录实际读取的来源，避免预览在渲染后重新猜测优先级。 */
export type WorkflowSourceObserver = (workflow: ResolvedWorkflow) => void;
export type PromptTrace = { source?: WorkflowSourceObserver; onAlias?: AliasObserver; onGuide?: GuideObserver };
const WORKFLOW_STATUSES = ["no_task", "planning", "in_progress"] as const;
const CHANGED = "[nonllis-warning] Active checkout changed. Inspect the task again.";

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
 * 每轮注入的额外输入（见 context.ts StateInput 的可选字段）。
 * - worktreeEnv：活动任务的状态文件（provision.ts 写，hook 模式可由项目脚本写）；
 * - specsToRead / specReasons：计划和实际改动命中的规范路径及摘要。
 * 全部只读、带超时、失败降级为空：注入路径不能被一次 git 失败拖垮。
 */
export async function collectInjectionExtras(
  ws: Workspace,
  exec: ExecFn,
  _options: { readOnly?: boolean } = {},
): Promise<{ worktreeEnv?: WorktreeEnvInput; specsToRead?: string[]; specReasons?: string }> {
  ws = await routingWorkspace(ws, exec);
  const view = sessionView(ws);
  if (view && !view.ok) return {};
  const effective = view?.ws ?? ws;
  const ctx = readDelegateContext(effective);
  if (!ctx || !("task" in ctx)) return {};
  const guard = await inspectionGuard(effective, ctx, exec);
  if (guard.warning) return {};
  const extras = await collectExtras(effective, exec, ctx);
  return !await guard.changed() && sameSessionView(ws, view) &&
    JSON.stringify(ctx) === JSON.stringify(readDelegateContext(effective)) ? extras : {};
}

async function collectExtras(ws: Workspace, exec: ExecFn, ctx: DelegateContext) {
  const { task, worktreePath } = ctx;
  const out: { worktreeEnv?: WorktreeEnvInput; specsToRead?: string[]; specReasons?: string } = {};
  const state = readWorktreeState(ws.repoRoot, task.name);
  // polyrepo 文件名只含任务名，必须再核对绑定路径，避免串用另一条线的端口或项目。
  if (state !== null && state.task === task.name &&
      (ws.repos === undefined || state.path === worktreePath)) {
    out.worktreeEnv = {
      ...(state.slot !== undefined ? { slot: state.slot } : {}),
      ...(state.ports !== undefined ? { ports: state.ports } : {}),
      ...(state.project !== undefined ? { project: state.project } : {}),
      ...(state.env !== undefined ? { env: state.env } : {}),
    };
  }

  try {
    const { matches } = await specAdvice(ctx, exec);
    if (matches.length) {
      out.specsToRead = matches.map(match => match.file);
      const reasons = specReasons(matches);
      if (reasons) out.specReasons = reasons;
    }
  } catch { /* 不可信的规范路径不参与路由，仍返回当前任务与装配信息。 */ }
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
  options: { delegation?: DelegateMode; capabilities?: Capabilities; source?: WorkflowSourceObserver; onReady?: () => void } = {},
): Promise<string> {
  const coreOnly = !!options.capabilities && options.capabilities.workflow !== "on";
  ws = await routingWorkspace(ws, exec);
  const hostWs = ws;
  const view = sessionView(hostWs, undefined, coreOnly);
  if (view && !view.ok) return `[nonllis-warning] ${view.error}`;
  if (view) ws = view.ws;
  // 项目覆盖的 workflow.md 优先，回退 package 内置；缺块由 context 可见报错
  const delegation = options.capabilities?.delegation ?? options.delegation ?? "on";
  const host = options.capabilities?.host ?? "pi";
  const managed = !coreOnly && host === "omp";
  const workflow = hostWorkflow(ws.checkoutRoot, packageRoot, WORKFLOW_STATUSES, host, delegation, coreOnly);
  options.source?.(workflow);
  // worktree 装配状态与 spec 路由要读盘 / 跑 git，异步采集后交给纯函数构造
  const before = readDelegateContext(ws);
  const guard = before && "task" in before ? await inspectionGuard(ws, before, exec) : undefined;
  if (guard?.warning) return "[nonllis-warning] " + guard.warning;
  const extras = before && "task" in before ? await collectExtras(ws, exec, before) : {};
  // git 查询期间可能发生切换或归档。按最新指针渲染，丢弃旧任务的环境与规范。
  if (guard && (await guard.changed() || !sameSessionView(hostWs, view, coreOnly))) return CHANGED;
  const current = before && "task" in before ? readDelegateContext(ws) : before;
  if (current && "warning" in current) return `[nonllis-warning]\n${current.warning}\n`;
  if (current && "task" in current && before && "task" in before && (coreOnly || current.worktreePath || before.worktreePath) &&
      (current.root !== before.root || current.worktreePath !== before.worktreePath ||
       current.dir !== before.dir || JSON.stringify(current.repos) !== JSON.stringify(before.repos))) {
    return CHANGED;
  }
  // 路径是恢复任务所需的状态。只在允许派发时附带交接说明。
  const dispatch = !coreOnly && (delegation === "on" || (delegation === "review" && current?.task.status === "in_progress"));
  const taskPaths = current ? renderDelegateContext(current, dispatch) : undefined;
  const unchanged = before && "task" in before && before.dir === current?.dir &&
    before.worktreePath === current.worktreePath && before.line === current.line &&
    before.root === current.root && JSON.stringify(before.repos) === JSON.stringify(current.repos) &&
    JSON.stringify(before.task) === JSON.stringify(current.task);
  const state = buildStateSection({ ws, workflow, coreOnly, ...(unchanged ? extras : {}), taskPaths, onReady: options.onReady });
  if (managed && current?.task.status === "in_progress") return state.trimEnd() + "\n" + ompCommitRule(delegation) + "\n";
  if (!coreOnly) return state;
  return [recoveryWarning(ws), state].filter(Boolean).join("\n");
}

// 旧项目的无主镜像可用于显示任务归属，但不会生成派发上下文，也不得用预览补写会话指针。
function hasLiveMirror(ws: Workspace, name: string): boolean {
  if (ws.sessionOnly) return false;
  const pointer = readActiveTask(ws, { readOnly: true });
  if (!pointer?.dir || pointer.source === "session" || pointer.name !== name) return false;
  const read = readTaskJson(join(pointer.dir, "task.json"));
  return read.ok && read.task.name === name && read.task.status !== "completed";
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
  caps?: Capabilities,
  source?: WorkflowSourceObserver,
): Promise<string> {
  return startupPart(ws, exec, packageRoot, caps, source);
}

// 组合渲染时把启动段的登记复核推迟到状态段之后，两段之间也可能换分支。
async function startupPart(
  ws: Workspace, exec: ExecFn, packageRoot: string, caps?: Capabilities, source?: WorkflowSourceObserver,
  deferCheck?: (changed: () => Promise<boolean>) => void,
): Promise<string> {
  const coreOnly = !!caps && caps.workflow !== "on";
  ws = await routingWorkspace(ws, exec);
  const hostWs = ws;
  const view = sessionView(hostWs, undefined, coreOnly);
  if (view && !view.ok) return `[nonllis-warning] ${view.error}`;
  if (view) ws = view.ws;
  let guard: Awaited<ReturnType<typeof inspectionGuard>> | undefined;
  if (view || ws.repos || ws.isWorktree) {
    const active = readDelegateContext(ws);
    if (active && "warning" in active) return `[nonllis-warning] ${active.warning}`;
    // 选线层为中断收尾保留目录归属。启动摘要只有在任务仍有效时才能据此推荐成员代码根。
    if (view?.task && (active
      ? active.task.name !== view.task || (view.active && active.line !== view.active)
      : !hasLiveMirror(ws, view.task))) {
      return "[nonllis-warning] Stale pointer or changed task. Verify task status and customer line before continuing.";
    }
    if (active && (active.worktreePath || ws.isWorktree)) {
      guard = await inspectionGuard(ws, active, exec);
      if (guard.warning) return "[nonllis-warning] " + guard.warning;
      if (active.worktreePath) ws = { ...ws, repos: active.repos };
    }
  }
  const root = ws.checkoutRoot;
  const stamp = checkoutStamp(root, ws.repos);
  const changed = async () => {
    if (guard && deferCheck) deferCheck(guard.changed);
    else if (await guard?.changed()) return true;
    return stamp !== checkoutStamp(root, ws.repos) || !sameSessionView(hostWs, view, coreOnly);
  };
  const solo = caps?.delegation === "off" || typeof caps?.delegation === "object";
  const workflow = resolveWorkflow(root, packageRoot, WORKFLOW_STATUSES, solo, coreOnly);
  source?.(workflow);
  const withSource = (text: string) => caps ? capabilitySummary(ws, caps) + "\n" + text : text;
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
    if (await changed()) return CHANGED;
    const lines = configResult.config.lines;
    const opts: StartupOpts | undefined =
      lines === undefined
        ? undefined
        : { linesDir: lines.dir, ...(lines.env !== undefined ? { linesEnv: lines.env } : {}) };
    const summary = withSource(buildStartupSection(ws, { repos }, journalInfo, workflow, opts, coreOnly));
    if (!view) return coreOnly ? summary + "\n" + memberPaths(ws) : summary;
    return [
      summary,
      memberPaths(ws),
      coreOnly ? "Use nonllis_line current/list for read-only inspection." : "For a single customer task pass line to nonllis_task create. To set a session default use nonllis_line use, then continue immediately. Ask once only if the intended customer line is unclear.",
    ].join("\n");
  }
  // 单仓 / manifest 非法：既有逻辑一行不变，查纪律根的 Branch。
  const [branchName, dirty] = await Promise.all([branch(exec, root), dirtyCount(exec, root)]);
  if (await changed()) return CHANGED;
  return withSource(buildStartupSection(ws, { branch: branchName, dirty }, journalInfo, workflow, undefined, coreOnly));
}

/** 三端共享最终核对。任一段的异步查询都可能让另一段中的分支、代码路径或规范过时。 */
export async function renderSnapshot(
  ws: Workspace, exec: ExecFn, packageRoot: string, caps: Capabilities,
  options: { startup: boolean; state: boolean; source?: WorkflowSourceObserver; onReady?: () => void },
) {
  const host = await routingWorkspace(ws, exec);
  const binding = () => {
    const view = sessionView(host, undefined, caps.workflow !== "on");
    const ws = view?.ok ? view.ws : host;
    const active = !view || view.ok ? readDelegateContext(ws) : null;
    const repos = active && "task" in active ? active.repos : ws.repos;
    return JSON.stringify([readOwnPointer(host), view, host.repos && !view && loadReposConfig(host.checkoutRoot),
      active, checkoutStamp(ws.checkoutRoot, repos)]);
  };
  // 恢复时可能只有启动摘要。任务、清单或检出变化时，任何一段都不能单独沿用旧绑定。
  const before = binding();
  let ready = false;
  let startupChanged: (() => Promise<boolean>) | undefined;
  const startup = options.startup
    ? await startupPart(host, exec, packageRoot, caps, options.state ? undefined : options.source,
      changed => { startupChanged = changed; }) : undefined;
  const state = options.state ? await renderState(host, exec, packageRoot, {
    capabilities: caps, source: options.source, onReady: () => { ready = true; },
  }) : undefined;
  if (startup === CHANGED || state === CHANGED || await startupChanged?.() || before !== binding()) {
    return options.state ? { startup: undefined, state: CHANGED } : { startup: CHANGED, state: undefined };
  }
  if (ready) options.onReady?.();
  return { startup, state };
}

/** Pi 每轮重建 sections。预览与扩展只共享文本构造，不共享工具注册和首轮标记。 */
export async function renderPiSections(
  workspace: Workspace | null | Promise<Workspace | null>, exec: ExecFn, packageRoot: string, caps: Capabilities,
  options: { firstTurn: boolean; prompt?: string; target?: Record<string, string> } & PromptTrace,
): Promise<Record<string, string>> {
  // Pi 遇到扩展异常仍可能发出请求。先把只读限制写入宿主，再等待工作区和项目规则。
  const sections = options.target ?? {};
  if (caps.workflow !== "on") sections.nonllis_core = coreNotice(caps);
  const ws = await workspace;
  if (!ws) return sections;

  if (caps.delegation !== "on") sections.nonllis_delegation = modeNotice(caps.delegation);
  const guide = taskGuide(options.prompt, caps, options.onGuide);
  const snapshot = await renderSnapshot(ws, exec, packageRoot, caps, {
    startup: options.firstTurn || !!ws.repos, state: true, source: options.source, onReady: guide.onReady,
  });
  sections.nonllis_state = snapshot.state!;
  if (caps.workflow === "on" && options.prompt) {
    // Pi 展开模板时不带来源。相对链接必须从包内解析。
    if (options.prompt.startsWith("<!-- nonllis:start -->")) {
      sections.nonllis_template = `nonllis-start 模板目录（相对链接基准） ${resolve(packageRoot, "prompts")}`;
    }
    const section = aliasContext("pi", packageRoot, options.prompt, options.onAlias);
    if (section) sections.nonllis_operation = section;
  }
  if (snapshot.startup) sections.nonllis_startup = snapshot.startup;
  else delete sections.nonllis_startup;
  const suggestion = guide.render(sections.nonllis_startup);
  if (suggestion) sections.nonllis_guide = suggestion;
  return sections;
}
