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
import { describeLine, runLineAction, sessionView, toolWorkspace } from "./session-line.ts";
import type { ExecFn } from "./git.ts";
import { runInit, type InitOptions, type ReposManifestInput } from "./init.ts";
import { runJournal, type JournalParams } from "./journal.ts";
import { runTaskAction, type TaskActionParams } from "./tasks.ts";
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
    id: Type.String({ description: "repo id, ^[a-z0-9-]+$ (e.g. backend)" }),
    path: Type.String({ description: "repo dir relative to the discipline root (e.g. backend)" }),
    label: Type.Optional(Type.String({ description: "display name; defaults to id" })),
  }), { description: "polyrepo: member repos under the discipline root; omit for a single-repo project" })),
  lines: Type.Optional(Type.Object({
    dir: Type.Optional(Type.String({ description: "line container dir relative to the discipline root (e.g. lines); default lines" })),
    env: Type.Optional(Type.String({ description: "env var name that names the line explicitly (e.g. NONLLIS_LINE)" })),
    repos: Type.Optional(Type.Array(Type.Object({
      id: Type.String({ description: "member repo id (must be declared in repos)" }),
      path: Type.Optional(Type.String({ description: "subdir under <lines.dir>/<line>/; defaults to the member repo path" })),
    }))),
  }, { description: "customer-line config; omit = multiple repos without lines" })),
});

export const lineParameters = Type.Object({
  action: stringEnum(["list", "current", "use", "clear"] as const),
  line: Type.Optional(Type.String({ description: "Required only for use. Select an existing customer line for this session." })),
});

/** `nonllis_task` 的参数 schema。 */
export const taskParameters = Type.Object({
  action: stringEnum(["create", "start", "finish", "archive", "list", "current", "status"] as const),
  line: Type.Optional(Type.String({ description: "create only: assign this task to an existing customer line without changing the session default." })),
  title: Type.Optional(Type.String({ description: "create 时必填：任务标题" })),
  name: Type.Optional(
    Type.String({ description: "start/finish/archive 的目标任务目录名；finish/current 可省略（取 active）" }),
  ),
  slug: Type.Optional(
    Type.String({
      description:
        "create 可选：目录名 slug（不含日期，MM-DD- 前缀由工具自动加），默认由 title 生成",
    }),
  ),
  parent: Type.Optional(Type.String({ description: "create 可选：父任务目录名（仅记录）" })),
  tier: Type.Optional(
    Type.Union(
      [Type.Literal("trivial"), Type.Literal("normal"), Type.Literal("large")],
      {
        description:
          "create/start 可选：任务档位。trivial 不写 design、不派独立 reviewer（主模型逐行复核 diff）；large 强制按 ≤45 分钟切片；只能升不能降。省略时 start 推断（prd 的 Tier: 声明 > design.md 存在 → large > normal），永不推断 trivial",
      },
    ),
  ),
});

/** `nonllis_journal` 的参数 schema。 */
export const journalParameters = Type.Object({
  title: Type.String({ description: "条目标题（也是无任务时的 Task 行）" }),
  summary: Type.String({ description: "一句话摘要" }),
  commits: Type.Optional(Type.String({ description: "逗号分隔的 commit oid；省略 = planning session" })),
  decisions: Type.Optional(Type.Array(Type.String(), { description: "决策清单（可选）" })),
  tests: Type.Optional(Type.Array(Type.String(), { description: "测试清单（可选）" })),
  next: Type.Optional(Type.Array(Type.String(), { description: "下一步清单（可选）" })),
  task: Type.Optional(Type.String({ description: "任务目录名；省略取 active 指针，无 active 则用 title" })),
});

/** `nonllis_worktree` 的参数 schema。 */
export const worktreeParameters = Type.Object({
  action: stringEnum(["up", "merge", "down", "status"] as const),
  task: Type.Optional(Type.String({ description: "任务目录名；省略取本会话 active 指针" })),
  slug: Type.Optional(Type.String({ description: "显式 slug（默认由任务名去 MM-DD- 前缀推导）" })),
  base: Type.Optional(Type.String({ description: "up 的基线分支/提交；默认主 checkout 当前分支" })),
  force: Type.Optional(Type.Boolean({ description: "up：清空目录残留；down：允许拆 in_progress / 脏 / 未提交任务目录的 worktree，或清理未注册残留。内建模式会强删未合流分支，须先明确确认" })),
  allow_dirty: Type.Optional(Type.Boolean({ description: "merge：允许 worktree 有未提交改动" })),
  no_hook: Type.Optional(Type.Boolean({ description: "merge/down：跳过项目 hook，用内建 git 行为" })),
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
    description: [
      "Initialize the nonllis workflow skeleton in this project (.nonllis/ with spec/tasks/workspace/RUNTIME",
      "plus a managed NONLLIS block in AGENTS.md). Idempotent: existing files are never overwritten.",
      "Pass repos (and optionally lines) to generate .nonllis/repos.json for polyrepo projects",
      "(discipline root + member git repos + customer lines); omit for single-repo.",
      "The extension picks up the new .nonllis/ directory automatically from the next turn — no /reload needed.",
    ].join(" "),
    inputSchema: initParameters,
  },
  {
    name: "nonllis_line",
    description: "List customer lines, show current code roots, use a session default or clear it. For 设置 NONLLIS_LINE=sf call use with line sf, then continue the pending request immediately. No restart or shell export needed.",
    inputSchema: lineParameters,
  },
  {
    name: "nonllis_task",
    description: [
      "Manage the nonllis task lifecycle for this project (.nonllis/tasks/).",
      "Actions: create (make task dir + prd.md template, set active; needs title; pass line for a single customer task from the project root),",
      "start (gate: prd.md must contain real Requirements and Acceptance Criteria; sets in_progress, records branch;",
      "adopts an already in_progress task when this session has no pointer),",
      "finish (clear this session's active-task pointer), archive (mark completed, move to tasks/archive/YYYY-MM/;",
      "main checkout only), list (tasks newest first, * marks this session's task; cross-checkout view),",
      "current (show this session's active task), status (doctor: checkouts, tasks, pointers, anomalies across worktrees).",
    ].join(" "),
    inputSchema: taskParameters,
  },
  {
    name: "nonllis_journal",
    description: [
      "Append a session entry to the project journal (.nonllis/workspace/non/journal-N.md) and update its index.md",
      "(current-status / active-documents / session-history blocks). Rotates to a new Part automatically at ~2000 lines.",
      "Commit oids are verified with git before anything is written — an unresolvable oid fails the whole entry.",
    ].join(" "),
    inputSchema: journalParameters,
  },
  {
    name: "nonllis_worktree",
    description: [
      "Manage the task worktrees declared by .nonllis/worktree.json (path/branch templates + optional up/merge/down hooks).",
      "Actions: up (create the worktree and branch, move the task dir into it, point this session's pointer at the task in the worktree;",
      "needs hooks.up when create is \"hook\"), merge (merge the task branch into the main checkout, then point this session at the task),",
      "down (retire the worktree; refuses in_progress tasks, dirty worktrees and uncommitted task dirs unless force; built-in mode deletes merged branches and force can delete unmerged branches),",
      "status (config, worktrees, checks, anomalies).",
      "up/merge/down must run in the main checkout; the task dir moves with the branch and is never copied.",
    ].join(" "),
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
      const result = await runTaskAction(
        params as unknown as TaskActionParams,
        ctx.ws,
        ctx.packageRoot,
        ctx.exec,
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
      );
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
