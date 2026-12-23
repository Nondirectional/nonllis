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

import { Type, type TUnsafe } from "typebox";
import { runClose } from "./close.ts";
import { describeLine, runLineAction, sessionView, toolWorkspace } from "./session-line.ts";
import type { ExecFn } from "./git.ts";
import { runInit, type InitOptions, type ReposManifestInput } from "./init.ts";
import { runJournal, type JournalParams } from "./journal.ts";
import { runTaskAction, type StartView, type TaskActionParams } from "./tasks.ts";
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
  tests: Type.Optional(Type.Array(Type.String({ description: "Command + verified pass, e.g. npm test passed" }))),
  decisions: Type.Optional(Type.Array(Type.String())),
  next: Type.Optional(Type.Array(Type.String())),
  review: Type.Optional(Type.Object({
    kind: stringEnum(["self", "independent"] as const),
    outcome: Type.Literal("passed"),
    source: Type.Optional(Type.String({ description: "Independent review thread or report" })),
    conclusion: Type.String({ description: "Reviewed scope and explicit passing result" }),
    commits: Type.Array(Type.String({ description: "Full reviewed work OID (%H), including task files" })),
  })),
  line: Type.Optional(Type.String({ description: "create only, task-local line" })),
  title: Type.Optional(Type.String({ description: "Required to create" })),
  name: Type.Optional(
    Type.String({ description: "Task dir, required for close" }),
  ),
  slug: Type.Optional(
    Type.String({ description: "create 不含日期，MM-DD- 前缀由工具自动加。默认取 title" }),
  ),
  parent: Type.Optional(Type.String({ description: "create parent dir" })),
  tier: Type.Optional(
    Type.Union(
      [Type.Literal("trivial"), Type.Literal("normal"), Type.Literal("large")],
      { description: "create/start: raise only. Explicit trivial. Default PRD Tier > design.md (large) > normal." },
    ),
  ),
});

/** `nonllis_journal` 的参数 schema。 */
export const journalParameters = Type.Object({
  title: Type.String(),
  summary: Type.String({ description: "One sentence" }),
  commits: Type.Optional(Type.String({ description: "Verified OIDs, comma-separated. Omit for planning." })),
  decisions: Type.Optional(Type.Array(Type.String())),
  tests: Type.Optional(Type.Array(Type.String())),
  next: Type.Optional(Type.Array(Type.String())),
  task: Type.Optional(Type.String({ description: "Task dir, default active or title" })),
});

/** `nonllis_worktree` 的参数 schema。 */
export const worktreeParameters = Type.Object({
  action: stringEnum(["up", "merge", "down", "status"] as const),
  task: Type.Optional(Type.String({ description: "Task dir, default active" })),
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

/** 工具定义：`inputSchema` 是可直接序列化给 MCP 的 JSON Schema。 */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: object;
}

export const toolDefinitions: ToolDefinition[] = [
  {
    name: "nonllis_init",
    description: "Initialize .nonllis/ and AGENTS.md. Preserves existing files. Active next turn.",
    inputSchema: initParameters,
  },
  {
    name: "nonllis_line",
    description: "List/select/clear customer lines and show code roots. To set NONLLIS_LINE=sf, call use with line sf and continue immediately.",
    inputSchema: lineParameters,
  },
  {
    name: "nonllis_task",
    description: "create formal task. start after approval or to adopt. close in main once after committing work + task files. " +
      "Required: name, summary, tests[], review {kind, outcome:'passed', conclusion, commits:[all full work OIDs], source if independent}. " +
      "Archives, journals and commits close-out. finish clears pointer. archive only moves task.",
    inputSchema: taskParameters,
  },
  {
    name: "nonllis_journal",
    description: "Journal after archive or by explicit request only. Updates index. Invalid OIDs rejected.",
    inputSchema: journalParameters,
  },
  {
    name: "nonllis_worktree",
    description: "status anywhere. Main checkout only for up, merge, down. Single repo moves task on up. Polyrepo keeps task and pointer, merges each member into its line checkout.",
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
  if (name === "nonllis_init") return executeBoundTool(name, params, ctx);
  if (!ctx.ws) return { ok: false, error: NOT_ACTIVE_ERROR };
  if (name === "nonllis_line") return runLineAction(ctx.ws, params);
  if (name === "nonllis_task" && params.action !== "close" &&
      ["summary", "tests", "review", "decisions", "next"].some(key => key in params)) {
    return { ok: false, error: "Only nonllis_task close accepts close-out evidence." };
  }
  if (params.line !== undefined && (name !== "nonllis_task" || params.action !== "create")) {
    return { ok: false, error: "Only nonllis_task create accepts line." };
  }
  const view = sessionView(ctx.ws);
  if (!view) {
    if (params.line !== undefined) return { ok: false, error: "Customer lines require a lines configuration in .nonllis/repos.json." };
    return executeBoundTool(name, params, ctx);
  }
  if (!view.ok) return view;
  const ws = toolWorkspace(ctx.ws, view, name, params);
  if ("error" in ws) return ws;
  const result = await executeBoundTool(name, params, { ...ctx, ws });
  if (!result.ok || name === "nonllis_journal" || ["list", "status"].includes(String(params.action))) return result;
  const after = sessionView(ctx.ws);
  return after ? { ok: true, text: result.text + "\n" + (after.ok ? describeLine(after) : after.error) } : result;
}

async function executeBoundTool(name: string, params: Record<string, unknown>, ctx: ToolContext): Promise<ToolExecuteResult> {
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
        return runClose(params, ctx.ws, ctx.exec, ctx.startView?.delegation, ctx.signal);
      }
      const result = await runTaskAction(
        params as unknown as TaskActionParams,
        ctx.ws,
        ctx.packageRoot,
        ctx.exec,
        ctx.startView,
      );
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
