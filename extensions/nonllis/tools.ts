/**
 * tools.ts — nonllis 工具的参数契约与业务入口（无 pi SDK 依赖）。
 *
 * pi 与 Codex CLI 的 MCP 共用这里的 `toolDefinitions` 与 `executeTool`：
 * - 参数 schema 只定义一份，pi 的 `defineTool` 与 MCP 的 `inputSchema` 取同一对象，
 *   避免两端枚举 / 必填项漂移；
 * - `executeTool` 只做参数规则与动作分发，协议包装（isError、content 等）由各宿主自己做。
 *
 * 约束：
 * - 本文件不 import 任何 pi 包；schema 用 TypeBox 直接构造纯 JSON Schema。
 * - 旧实现依赖 pi-ai 的 StringEnum，这里改用 Type.Unsafe 生成同形状的
 *   `{ type: "string", enum: [...] }`，pi 与 MCP 都能直接消费。
 * - 业务守卫（指针、拒写、归档校验等）全部在 init/tasks/journal/worktree 里，
 *   这里不另写一套，保持两端错误文案逐字一致。
 */

import { Value } from "typebox/value";
import { Type, type TUnsafe } from "typebox";
import { inspectionGuard, inspectTask, readDelegateContext } from "../../delegate/context.ts";
import { routingWorkspace, startSpecNotes } from "./spec-advice.ts";
import { capabilitySummary, coreNotice, memberPaths, recoveryWarning, type Capabilities } from "./capabilities.ts";
import { runClose, type SelectiveClose } from "./close.ts";
import { describeLine, runLineAction, sameSessionView, sessionView, toolWorkspace } from "./session-line.ts";
import type { ExecFn } from "./git.ts";
import { runInit, type InitOptions, type ReposManifestInput } from "./init.ts";
import { runJournal, type JournalParams } from "./journal.ts";
import { readActiveTask, runTaskAction, type StartCheck, type StartView, type TaskActionParams } from "./tasks.ts";
import { runWorktreeAction, type WorktreeParams } from "./worktree.ts";
import type { Workspace } from "./workspace.ts";

/** 未初始化项目里调用非 init 工具的统一错误（与 pi 工具此前的错误文案逐字一致）。 */
const NOT_ACTIVE_ERROR = "nonllis is not active in this project (no .nonllis/ directory).";

/**
 * 字符串枚举 schema：等价于旧 pi-ai `StringEnum` 的 `{ type: "string", enum: [...] }`，
 * 同时保留 TypeBox 的静态字面量类型推断。
 */
function stringEnum<T extends readonly string[]>(
  values: T,
  options?: { description?: string },
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({
    type: "string",
    enum: values as unknown as T[number][],
    ...(options?.description !== undefined ? { description: options.description } : {}),
  });
}

/** `nonllis_init` 的参数 schema（repos / lines 补缺与校验在 init.ts / repos-config.ts）。 */
export const initParameters = Type.Object({
  repos: Type.Optional(Type.Array(Type.Object({
    id: Type.String({ description: "^[a-z0-9-]+$" }),
    path: Type.String({ description: "Relative to discipline root" }),
    label: Type.Optional(Type.String({ description: "Defaults to id" })),
  }), { description: "Polyrepo only" })),
  lines: Type.Optional(Type.Object({
    dir: Type.Optional(Type.String({ description: "Default lines" })),
    env: Type.Optional(Type.String({ description: "Line env var" })),
    repos: Type.Optional(Type.Array(Type.Object({
      id: Type.String({ description: "Member id" }),
      path: Type.Optional(Type.String({ description: "Under <dir>/<line>, default repo path" })),
    }))),
  }, { description: "Requires repos" })),
});

export const lineParameters = Type.Object({
  action: stringEnum(["list", "current", "use", "clear"] as const),
  line: Type.Optional(Type.String({ description: "Existing line for use" })),
});

/** `nonllis_task` 的参数 schema。 */
export const taskParameters = Type.Object({
  action: stringEnum(["create", "start", "finish", "archive", "close", "list", "current", "status"] as const),
  summary: Type.Optional(Type.String({ description: "close: one sentence" })),
  tests: Type.Optional(Type.Array(Type.String({ description: "Command + verified pass" }))),
  decisions: Type.Optional(Type.Array(Type.String())),
  next: Type.Optional(Type.Array(Type.String())),
  review: Type.Optional(Type.Object({
    kind: stringEnum(["self", "independent"] as const),
    outcome: Type.Literal("passed"),
    source: Type.Optional(Type.String({ description: "Independent thread/report" })),
    conclusion: Type.String({ description: "Scope + explicit pass" }),
    commits: Type.Array(Type.String({ description: "Full work OID (%H), include task commits" })),
  })),
  line: Type.Optional(Type.String({ description: "create: task line" })),
  title: Type.Optional(Type.String({ description: "Required to create" })),
  name: Type.Optional(
    Type.String({ description: "Task dir (close required)" }),
  ),
  slug: Type.Optional(
    Type.String({ description: "不含日期，MM-DD- 自动加。默认 title" }),
  ),
  parent: Type.Optional(Type.String({ description: "create parent dir" })),
  tier: Type.Optional(
    Type.Union(
      [Type.Literal("trivial"), Type.Literal("normal"), Type.Literal("large")],
      { description: "Raise only. Explicit trivial. PRD Tier > design.md (large) > normal." },
    ),
  ),
});

/** `nonllis_journal` 的参数 schema。 */
export const journalParameters = Type.Object({
  title: Type.String(),
  summary: Type.String({ description: "One sentence" }),
  commits: Type.Optional(Type.String({ description: "Verified OIDs (CSV), omit for planning." })),
  decisions: Type.Optional(Type.Array(Type.String())),
  tests: Type.Optional(Type.Array(Type.String())),
  next: Type.Optional(Type.Array(Type.String())),
  task: Type.Optional(Type.String({ description: "Default active or title" })),
});

/** `nonllis_worktree` 的参数 schema。 */
export const worktreeParameters = Type.Object({
  action: stringEnum(["up", "merge", "down", "status"] as const),
  task: Type.Optional(Type.String({ description: "Default active task" })),
  slug: Type.Optional(Type.String({ description: "Default task without MM-DD-" })),
  base: Type.Optional(Type.String({ description: "up: default main checkout branch" })),
  force: Type.Optional(Type.Boolean({ description: "Confirm first. up clears stale dir. down may delete dirty/active trees, unregistered dirs and unmerged branches." })),
  allow_dirty: Type.Optional(Type.Boolean({ description: "merge with dirty tree" })),
  no_hook: Type.Optional(Type.Boolean({ description: "Skip merge/down hook" })),
});

/** 按工具名索引的参数 schema（pi 的 defineTool 直接取用，保证与 toolDefinitions 同源）。 */
export const toolParameters = {
  nonllis_init: initParameters,
  nonllis_task: taskParameters,
  nonllis_line: lineParameters,
  nonllis_journal: journalParameters,
  nonllis_worktree: worktreeParameters,
};

/** 只读宿主只列出能执行的查询。调用仍核验当轮权限，防止缓存的完整工具表绕过限制。 */
export const coreTools = {
  nonllis_task: { description: "Inspect status. Optional name locates PRD and code roots without adoption.", inputSchema: Type.Object({ action: stringEnum(["status"] as const), name: Type.Optional(Type.String()) }, { additionalProperties: false }) },
  nonllis_line: { description: "Inspect customer lines", inputSchema: Type.Object({ action: stringEnum(["list", "current"] as const) }, { additionalProperties: false }) },
  nonllis_worktree: { description: "Inspect worktree status", inputSchema: Type.Object({ action: stringEnum(["status"] as const) }, { additionalProperties: false }) },
};

/** 工具定义：`inputSchema` 是可直接序列化给 MCP 的 JSON Schema。 */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: object;
}

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "nonllis_init",
    description: "Init .nonllis/ and AGENTS.md without overwrite. Active next turn.",
    inputSchema: initParameters,
  },
  {
    name: "nonllis_line",
    description: "Customer lines and roots. use sets the session line immediately.",
    inputSchema: lineParameters,
  },
  {
    name: "nonllis_task",
    description: "start after PRD approval or to adopt. After work + task commits, close in main once " +
      "with name, summary, tests[], review (all work OIDs, source if independent). " +
      "Commits archive + journal. Manual recovery: finish clears pointer, archive moves task.",
    inputSchema: taskParameters,
  },
  {
    name: "nonllis_journal",
    description: "Journal + index after archive or by explicit request only.",
    inputSchema: journalParameters,
  },
  {
    name: "nonllis_worktree",
    description: "status anywhere. Main checkout only otherwise. up moves task except in polyrepo. Polyrepo merges members into line checkouts.",
    inputSchema: worktreeParameters,
  },
];

/** `executeTool` 的执行上下文。`ws` 为 null 表示当前目录未初始化（只有 init 可执行）。 */
export interface ToolContext {
  ws: Workspace | null;
  cwd: string;
  exec: ExecFn;
  packageRoot: string;
  signal?: AbortSignal;
  startView?: StartView;
  capabilities?: Capabilities;
  selectiveClose?: SelectiveClose;
}

/** 业务结果：失败时只回错误文本，由宿主统一包装成 isError。 */
export type ToolExecuteResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

/**
 * 执行一个 nonllis 工具动作。所有业务守卫都在被调用的模块里，本函数只负责
 * 参数规则（init 的 lines 依赖 repos）与分发。
 *
 * @param name   工具名（nonllis_init / nonllis_task / nonllis_journal / nonllis_worktree）
 * @param params 已校验的参数对象
 * @param ctx    执行上下文；ws 为 null 时除 init 外都返回未初始化错误
 * @returns ok=true 带结果文本；ok=false 带错误文本（不抛异常）
 */
export async function executeTool(
  name: string,
  params: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolExecuteResult> {
  const caps = ctx.capabilities;
  const coreOnly = !!caps && caps.workflow !== "on";
  if (coreOnly) {
    // current/list 的旧语义可能清理过期指针，必须在 init 和切线的提前返回之前判定。
    const tool = Object.hasOwn(coreTools, name) ? coreTools[name as keyof typeof coreTools] : undefined;
    if (!tool || !Value.Check(tool.inputSchema, params)) return { ok: false, error: coreNotice(caps) };
  }
  if (name === "nonllis_init") return executeBoundTool(name, params, ctx);
  if (!ctx.ws) return { ok: false, error: NOT_ACTIVE_ERROR };
  if (name === "nonllis_line") return runLineAction(ctx.ws, params, ctx.exec, coreOnly);
  if (name === "nonllis_task" && params.action !== "close" &&
      ["summary", "tests", "review", "decisions", "next"].some(key => key in params)) {
    return { ok: false, error: "Only nonllis_task close accepts close-out evidence." };
  }
  if (params.line !== undefined && (name !== "nonllis_task" || params.action !== "create")) {
    return { ok: false, error: "Only nonllis_task create accepts line." };
  }
  const view = sessionView(ctx.ws, undefined, coreOnly);
  if (!view && params.line !== undefined) {
    return { ok: false, error: "Customer lines require a lines configuration in .nonllis/repos.json." };
  }
  if (view && !view.ok) return view;
  const ws = view ? toolWorkspace(ctx.ws, view, name, params) : ctx.ws;
  if ("error" in ws) return ws;
  const start = name === "nonllis_task" && params.action === "start";
  const expected = start ? params.name ?? readActiveTask(ws, { readOnly: true })?.name : undefined;
  let checkoutChanged: StartCheck | undefined;
  const bound = { ...ctx, ws };
  if (start) bound.startView = { ...ctx.startView, onCheckout: changed => { checkoutChanged = changed; } };
  const result = await executeBoundTool(name, params, bound, view?.available);
  if (!result.ok || name === "nonllis_journal" || ["list", "status"].includes(String(params.action))) return result;
  if (!view && !start) return result;
  const host = start ? await routingWorkspace(ctx.ws, ctx.exec) : ctx.ws;
  const after = sessionView(host);
  let text = result.text;
  if (start) {
    // 启动会写指针，还会异步获取各仓分支。必须在更新后的宿主视图中核对实际启动的任务。
    const current = after?.ok ? after.ws : host;
    const active = readDelegateContext(current);
    if ((after && !after.ok) || !!after !== !!view || current.line !== ws.line ||
        JSON.stringify(current.repos) !== JSON.stringify(ws.repos) ||
        !active || !("task" in active) || expected !== active.task.name || active.task.status !== "in_progress" ||
        !checkoutChanged || checkoutChanged(active.dir, active.task)) {
      // 原回执可能带上已失效的分支或工作树，不能把它和新检出的规范放在一起。
      return { ok: true, text: "[nonllis-warning] Start succeeded but the task or checkout changed. Verify current task and paths before editing." };
    }
    const guard = await inspectionGuard(current, active, ctx.exec);
    if (!guard.warning) {
      try {
        text = [text, ...await startSpecNotes(active)].join("\n");
      } catch {
        text += "\nVerify planned paths and spec index before editing.";
      }
    }
    if (await guard.changed() || checkoutChanged(active.dir, active.task) || !sameSessionView(host, after) ||
        JSON.stringify(active) !== JSON.stringify(readDelegateContext(current))) {
      return { ok: true, text: "[nonllis-warning] Start succeeded. Verify task worktree ownership and customer line before editing." };
    }
  }
  return after ? { ok: true, text: text + "\n" + (after.ok ? describeLine(after) : after.error) } : { ok: true, text };
}

async function executeBoundTool(name: string, params: Record<string, unknown>, ctx: ToolContext, availableLines: readonly string[] = []): Promise<ToolExecuteResult> {
  switch (name) {
    case "nonllis_init": {
      // 参数层错误：lines 依赖 repos（线是成员仓的分组），没有成员仓声明就没有意义。
      // 这类错误在进 runInit 之前就拦截——runInit 不用为此再写一条校验（复用不另写一套）。
      if (params.lines !== undefined && params.repos === undefined) {
        return { ok: false, error: "`lines` requires `repos` — declare the member repos first." };
      }
      const repos = params.repos as ReposManifestInput["repos"] | undefined;
      const lines = params.lines as ReposManifestInput["lines"] | undefined;
      // repos 缺省 → 第三参整个不传（undefined）：runInit 用 options?.repos 判断，
      // 单仓路径与历史逐字节一致（背景见 `spec/polyrepo.md` §单仓 ↔ polyrepo 行为差异）。
      // 有 repos 时 lines 直接透传，补缺与校验都在 init.ts / repos-config.ts 里做。
      let options: InitOptions | undefined;
      if (repos !== undefined) {
        // 先把 manifest 造完再装进 options：避免对 options.repos 二次赋值时
        // 让 TS 把 options 当 possibly undefined（非空断言是更坏的先例）。
        const manifest: ReposManifestInput = lines !== undefined
          ? { repos, lines }
          : { repos };
        options = { repos: manifest };
      }
      const result = await runInit(ctx.cwd, ctx.packageRoot, options);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }
      const textLines: (string | undefined)[] = [
        result.created.length > 0
          ? `Created:\n${result.created.map((f) => `- ${f}`).join("\n")}`
          : "Created: (nothing — everything already existed)",
        result.skipped.length > 0
          ? `Skipped (already exist, untouched):\n${result.skipped.map((f) => `- ${f}`).join("\n")}`
          : undefined,
        `AGENTS.md: ${result.agentsMd}`, // created | updated
        "The extension activates automatically from the next turn (before_agent_start re-reads the disk) — no /reload needed.",
        // polyrepo 专属行：非 polyrepo 时为 undefined，被 filter 剔除，
        // 保证单仓返回文本与历史逐字节一致。n 用参数里的成员仓数；lines 存在才追加线目录段。
        repos !== undefined
          ? `Repos: .nonllis/repos.json — ${repos.length} repo(s)${
            lines !== undefined ? `, lines under ${lines.dir ?? "lines"}` : ""
          }`
          : undefined,
      ];
      return { ok: true, text: textLines.filter((line): line is string => line !== undefined).join("\n") };
    }
    case "nonllis_task": {
      if (ctx.ws === null) {
        return { ok: false, error: NOT_ACTIVE_ERROR };
      }
      if (params.action === "close") {
        if (ctx.capabilities?.host === "omp" && !ctx.selectiveClose) return { ok: false, error: "Missing omp commit strategy." };
        return runClose(params, ctx.ws, ctx.exec, ctx.capabilities?.delegation ?? ctx.startView?.delegation, ctx.signal, ctx.selectiveClose);
      }
      const result = params.action === "status" && typeof params.name === "string" && ctx.capabilities && ctx.capabilities.workflow !== "on"
        ? await inspectTask(ctx.ws, params.name, ctx.exec, availableLines)
        : await runTaskAction(params as unknown as TaskActionParams, ctx.ws, ctx.packageRoot, ctx.exec, {
          ...ctx.startView,
          ...(ctx.capabilities && { host: ctx.capabilities.host, delegation: ctx.capabilities.delegation }),
        });
      if (result.ok && params.action === "status" && ctx.capabilities) {
        const caps = ctx.capabilities;
        return { ok: true, text: [capabilitySummary(ctx.ws, caps), coreNotice(caps),
          caps.workflow === "on" ? "" : recoveryWarning(ctx.ws),
          caps.workflow !== "on" && !params.name && !availableLines.length ? memberPaths(ctx.ws) : "",
          result.text].filter(Boolean).join("\n") };
      }
      return result.ok ? { ok: true, text: result.text } : { ok: false, error: result.error };
    }
    case "nonllis_journal": {
      if (ctx.ws === null) {
        return { ok: false, error: NOT_ACTIVE_ERROR };
      }
      const result = await runJournal(
        params as unknown as JournalParams,
        ctx.ws,
        ctx.exec,
      ).catch(error => ({ ok: false as const, error: String(error) }));
      return result.ok ? { ok: true, text: result.text } : { ok: false, error: result.error };
    }
    case "nonllis_worktree": {
      if (ctx.ws === null) {
        return { ok: false, error: NOT_ACTIVE_ERROR };
      }
      // worktree 动作（worktree.ts 的 git 包装 / hook 执行）都显式传 cwd，与其他工具共用 exec。
      const result = await runWorktreeAction(
        params as unknown as WorktreeParams,
        ctx.ws,
        ctx.exec,
        { signal: ctx.signal },
      );
      return result.ok ? { ok: true, text: result.text } : { ok: false, error: result.error };
    }
    default:
      return { ok: false, error: `Unknown nonllis tool: ${name}` };
  }
}
