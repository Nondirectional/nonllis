/**
 * index.ts — nonllis 扩展入口（design.md §3.2）。
 *
 * 职责只有四件：
 * 1. `session_start`：定位项目根；无条件注册 `nonllis_init`（未 init 项目也要能调），
 *    root 非 null 时再注册 `nonllis_task` / `nonllis_journal` 并置 firstTurn 标记
 *    （reload/new/resume 都会触发本事件，标记随之重置——design-notes F4）。
 * 2. `before_agent_start`：每轮重算并赋值 `sections.nonllis_state`（sections 每轮从空开始，
 *    必须每轮重新赋值——design-notes F1）；首轮额外赋值 `sections.nonllis_startup`。
 * 3. 模块级注册 `/nonllis-journal` 命令（不依赖 root，未 init 时提示先跑 init）。
 * 4. 定义三个 tool；业务逻辑分别在 init.ts / tasks.ts / journal.ts，git 查询经注入的 exec 走 pi.exec。
 *
 * 硬约束：section 值是裸文本，不包 XML 标签（F3）——pi 会按 key 名自动包裹。
 */

import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStateSection, buildStartupSection, readJournalInfo, type RepoGitInfo, type StartupOpts, type WorktreeEnvInput } from "./context.ts";
import { branch, dirtyCount, type ExecFn } from "./git.ts";
import { runInit, type InitOptions, type ReposManifestInput } from "./init.ts";
import { parseJournalArgs, runJournal } from "./journal.ts";
import { readWorktreeState, safeRelativePath } from "./provision.ts";
import { loadReposConfig } from "./repos-config.ts";
import { collectChangedFiles, loadSpecMetas, routeSpecs, type CodeRootInput } from "./spec-routing.ts";
import { readActiveTask, readTaskJson, runTaskAction, type TaskActionParams } from "./tasks.ts";
import { resolveWorkflow } from "./workflow.ts";
import { runWorktreeAction, type WorktreeParams } from "./worktree.ts";
import { fallbackWorkspace, resolvePolyWorkspace, resolveWorkspace, sanitizeSessionKey, type Workspace } from "./workspace.ts";

/** 本文件所在目录（<packageRoot>/extensions/nonllis/），package 根是它的上两级。 */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(MODULE_DIR, "..", "..");

/** 每轮关心的 workflow 状态块集合（design.md §3.3）。 */
const WORKFLOW_STATUSES = ["no_task", "planning", "in_progress"] as const;

/** 会话内共享的可变状态：root 为 null 表示本会话未启用 nonllis。 */
let root: string | null = null;
/** 工作区视图（checkout 根 + 主工作树 + sessionKey）；session_start 时解析，工具调用复用。 */
let workspace: Workspace | null = null;
/** 首轮标记：session_start 置 true，首轮 before_agent_start 用掉（F4：reload/new/resume 会重置）。 */
let firstTurn = false;

/**
 * 从 dir 逐级向上查找第一个含 `.nonllis/` 的目录。
 * 以 `.nonllis` 目录存在为准，不看 `.pi`——避免撞上全局配置目录（沿用 Trellis 的教训）。
 */
export function findRoot(dir: string): string | null {
  let current = resolve(dir);
  // parent === self 说明已到文件系统根
  for (;;) {
    // M5：只认目录。`.nonllis` 若是普通文件（误创建/残留），existsSync 会误判为已 init，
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
 * 把 pi.exec 适配成 git.ts 需要的 ExecFn：透传 timeout / signal，cwd 取**调用方传的**，
 * 没传才回落到会话 cwd。
 *
 * ⚠️ 展开顺序是契约：`cwd` 必须放在 `...opts` 之后取 `opts?.cwd ?? cwd`，不能写成
 * `{ ...opts, cwd }`——那会把调用方每次传的目录无条件覆盖掉。polyrepo 的全部
 * 跨仓查询（journal 跨仓 oid、注入 Repo 行、doctor repos 段、start 记录的 branch）
 * 都靠调用方传入成员仓根，覆盖之后一律落到会话 cwd 所在的仓。
 * 回落用会话 cwd 而不是交给 pi 自己兜底：pi 的缺省是**扩展加载时**的目录，比工具
 * 调用现场的 ctx.cwd 旧，agent 中途切目录后会退化到旧目录。
 * 每个 action 调用现场构造（cwd 来自 ctx），避免闭包持有过期会话状态。
 */
export function makeExecFn(piExec: ExtensionAPI["exec"], cwd: string): ExecFn {
  return (command, args, opts) => piExec(command, args, { ...opts, cwd: opts?.cwd ?? cwd });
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
): Promise<{ worktreeEnv?: WorktreeEnvInput; specsToRead?: string[] }> {
  const active = readActiveTask(ws);
  if (active === null || active.stale || active.dir === null) {
    return {};
  }
  const out: { worktreeEnv?: WorktreeEnvInput; specsToRead?: string[] } = {};
  const state = readWorktreeState(ws.repoRoot, active.name);
  if (state !== null) {
    out.worktreeEnv = {
      ...(state.slot !== undefined ? { slot: state.slot } : {}),
      ...(state.ports !== undefined ? { ports: state.ports } : {}),
      ...(state.project !== undefined ? { project: state.project } : {}),
      ...(state.env !== undefined ? { env: state.env } : {}),
    };
  }

  // 代码根：polyrepo 按 task.json.worktree_path（任务树）或 ws.repos 根；单仓按任务目录所在 checkout
  const read = readTaskJson(join(active.dir, "task.json"));
  const task = read.ok ? read.task : null;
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
 * 扩展入口：pi 通过 package.json 的 pi.extensions 加载本文件的默认导出。
 */
export default function nonllisExtension(pi: ExtensionAPI): void {
  /**
   * `nonllis_task` 工具（design.md §3.5）。
   * 定义放在入口闭包内：execute 要通过闭包拿 pi 实例（pi.exec 跑 git 查询）。
   * 用 defineTool 保持参数类型推断；错误一律 isError: true + 文本说明，不抛异常。
   */
  const nonllisTaskTool = defineTool({
    name: "nonllis_task",
    label: "nonllis task",
    description: [
      "Manage the nonllis task lifecycle for this project (.nonllis/tasks/).",
      "Actions: create (make task dir + prd.md template, set active; needs title),",
      "start (gate: prd.md must contain real Requirements and Acceptance Criteria; sets in_progress, records branch;",
      "adopts an already in_progress task when this session has no pointer),",
      "finish (clear this session's active-task pointer), archive (mark completed, move to tasks/archive/YYYY-MM/;",
      "main checkout only), list (tasks newest first, * marks this session's task; cross-checkout view),",
      "current (show this session's active task), status (doctor: checkouts, tasks, pointers, anomalies across worktrees).",
    ].join(" "),
    promptSnippet: "Create/start/finish/archive/list nonllis tasks",
    promptGuidelines: [
      "Use nonllis_task before modifying any repository file when Status is no_task.",
      "Use nonllis_task with action start only after the user has approved prd.md.",
    ],
    parameters: Type.Object({
      action: StringEnum(["create", "start", "finish", "archive", "list", "current", "status"] as const),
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
              "create/start 可选：任务档位。trivial 不写 design、不派独立 reviewer（主模型逐行复核 diff）、提交仍为两笔；large 强制按 ≤45 分钟切片；只能升不能降。省略时 start 推断（prd 的 Tier: 声明 > design.md 存在 → large > normal），永不推断 trivial",
          },
        ),
      ),
      commits: Type.Optional(
        Type.Number({
          description:
            "start 可选：预授权本任务的**工作提交**笔数（1..10，不含收尾提交——archive 在收尾提交之前执行）。写进 task.json 的 commit_plan；archive 时比对带 `Task: <name>` 的提交数，不符要求 confirmCommits。省略则不写计划、归档不核对",
        }),
      ),
      confirmCommits: Type.Optional(
        Type.Boolean({
          description: "archive 可选：接受与 commit_plan 不一致的实际工作提交笔数（一次补充确认），并跳过笔数统计；不绕过未 squash 的 wip 检查点守卫",
        }),
      ),
    }),

    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      // 工具只在 root 确立后才注册，这里理论上必非 null；防御性兜底
      const activeWs = workspace ?? (root === null ? null : fallbackWorkspace(root));
      if (activeWs === null) {
        return {
          isError: true,
          content: [{ type: "text", text: "nonllis is not active in this project (no .nonllis/ directory)." }],
          details: undefined,
        };
      }
      // StringEnum 返回 pi-schema 的 Schema 而非 typebox TSchema，params 的联合类型
      // 推断不出精确字面量；运行时已有 schema 校验，这里收窄一次即可
      const result = await runTaskAction(params as TaskActionParams, activeWs, PACKAGE_ROOT, makeExecFn(pi.exec, ctx.cwd));
      if (!result.ok) {
        // design.md §3.5：错误返回 isError 结果，不抛异常
        return {
          isError: true,
          content: [{ type: "text", text: result.error }],
          details: undefined,
        };
      }
      return {
        content: [{ type: "text", text: result.text }],
        details: undefined,
      };
    },
  });

  /**
   * `nonllis_init` 工具（design.md §3.6）：创建 .nonllis/ 骨架 + AGENTS.md 标记块。
   * 执行时以 ctx.cwd 为项目根，不依赖 root（未 init 项目也要能调）。
   * 重复执行是幂等的：已有文件不覆盖，返回 created/skipped 清单。
   * polyrepo（背景见 `spec/polyrepo-manifest.md`）：可选 repos / lines 参数生成 .nonllis/repos.json；
   * 都省略 = 单仓项目，走既有路径（返回文本逐字节不变）。
   */
  const nonllisInitTool = defineTool({
    name: "nonllis_init",
    label: "nonllis init",
    description: [
      "Initialize the nonllis workflow skeleton in this project (.nonllis/ with spec/tasks/workspace/RUNTIME",
      "plus a managed NONLLIS block in AGENTS.md). Idempotent: existing files are never overwritten.",
      "Pass repos (and optionally lines) to generate .nonllis/repos.json for polyrepo projects",
      "(discipline root + member git repos + customer lines); omit for single-repo.",
      "The extension picks up the new .nonllis/ directory automatically from the next turn — no /reload needed.",
    ].join(" "),
    promptSnippet: "Create the .nonllis/ skeleton and AGENTS.md block for this project",
    // repos / lines 都可省（省略 = 单仓，既有行为）；嵌套对象字段也全部可选，
    // 补缺（dir 缺省 lines、lines.repos 缺省全部成员仓、path 回填）由 init.ts 的
    // buildManifestInput + validateReposConfig 统一做，schema 只声明输入形态。
    parameters: Type.Object({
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
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      // 参数层错误：lines 依赖 repos（线是成员仓的分组），没有成员仓声明就没有意义。
      // 这类错误在进 runInit 之前就拦截——runInit 不用为此再写一条校验（复用不另写一套）。
      if (params.lines !== undefined && params.repos === undefined) {
        return {
          isError: true,
          content: [{ type: "text", text: "`lines` requires `repos` — declare the member repos first." }],
          details: undefined,
        };
      }
      // repos 缺省 → 第三参整个不传（undefined）：runInit 用 options?.repos 判断，
      // 单仓路径与历史逐字节一致（零退化护栏，背景见 `spec/polyrepo.md` §单仓 ↔ polyrepo 行为差异）。有 repos 时 lines 直接透传，
      // 补缺与校验都在 init.ts / repos-config.ts 里做，这里不做任何加工。
      let options: InitOptions | undefined;
      if (params.repos !== undefined) {
        // 先把 manifest 造完再装进 options：避免对 options.repos 二次赋值时
        // 让 TS 把 options 当 possibly undefined（非空断言是更坏的先例）。
        const manifest: ReposManifestInput = params.lines !== undefined
          ? { repos: params.repos, lines: params.lines }
          : { repos: params.repos };
        options = { repos: manifest };
      }
      const result = await runInit(ctx.cwd, PACKAGE_ROOT, options);
      if (!result.ok) {
        return { isError: true, content: [{ type: "text", text: result.error }], details: undefined };
      }
      const lines = [
        result.created.length > 0
          ? `Created:\n${result.created.map((f) => `- ${f}`).join("\n")}`
          : "Created: (nothing — everything already existed)",
        result.skipped.length > 0
          ? `Skipped (already exist, untouched):\n${result.skipped.map((f) => `- ${f}`).join("\n")}`
          : undefined,
        `AGENTS.md: ${result.agentsMd}`, // created | updated
        "The extension activates automatically from the next turn (before_agent_start re-reads the disk) — no /reload needed.",
        // polyrepo 专属行（design.md §4）：非 polyrepo 时为 undefined，被 filter 剔除，
        // 保证单仓返回文本与历史逐字节一致。n 用参数里的成员仓数；lines 存在才追加线目录段。
        params.repos !== undefined
          ? `Repos: .nonllis/repos.json — ${params.repos.length} repo(s)${
            params.lines !== undefined ? `, lines under ${params.lines.dir ?? "lines"}` : ""
          }`
          : undefined,
      ].filter((line) => line !== undefined);
      return { content: [{ type: "text", text: lines.join("\n") }], details: undefined };
    },
  });

  /**
   * `nonllis_journal` 工具（design.md §4）：追加一条 session 条目并更新 index.md。
   * 与 /nonllis-journal 命令共用 runJournal；只在 root 非 null（已 init）时注册。
   */
  const nonllisJournalTool = defineTool({
    name: "nonllis_journal",
    label: "nonllis journal",
    description: [
      "Append a session entry to the project journal (.nonllis/workspace/non/journal-N.md) and update its index.md",
      "(current-status / active-documents / session-history blocks). Rotates to a new Part automatically at ~2000 lines.",
      "Commit oids are verified with git before anything is written — an unresolvable oid fails the whole entry.",
    ].join(" "),
    promptSnippet: "Record a session entry in the nonllis journal",
    promptGuidelines: [
      "Use nonllis_journal once at task finish, after nonllis_task archive, with the task's commit oids from git log.",
    ],
    parameters: Type.Object({
      title: Type.String({ description: "条目标题（也是无任务时的 Task 行）" }),
      summary: Type.String({ description: "一句话摘要" }),
      commits: Type.Optional(Type.String({ description: "逗号分隔的 commit oid；省略 = planning session" })),
      decisions: Type.Optional(Type.Array(Type.String(), { description: "决策清单（可选）" })),
      tests: Type.Optional(Type.Array(Type.String(), { description: "测试清单（可选）" })),
      next: Type.Optional(Type.Array(Type.String(), { description: "下一步清单（可选）" })),
      task: Type.Optional(Type.String({ description: "任务目录名；省略取 active 指针，无 active 则用 title" })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      // 工具只在 root 确立后才注册，这里理论上必非 null；防御性兜底
      const activeWs = workspace ?? (root === null ? null : fallbackWorkspace(root));
      if (activeWs === null) {
        return {
          isError: true,
          content: [{ type: "text", text: "nonllis is not active in this project (no .nonllis/ directory)." }],
          details: undefined,
        };
      }
      const result = await runJournal(params, activeWs, makeExecFn(pi.exec, ctx.cwd));
      if (!result.ok) {
        return { isError: true, content: [{ type: "text", text: result.error }], details: undefined };
      }
      return { content: [{ type: "text", text: result.text }], details: undefined };
    },
  });

  /**
   * `nonllis_worktree` 工具：worktree 的生命周期与体检。
   * 只在 .nonllis/worktree.json 声明的项目里有用；配置缺失时动作本身返回可读错误，
   * 所以不按配置有无决定注册与否（否则模型连「为什么没有这个工具」都看不到）。
   */
  const nonllisWorktreeTool = defineTool({
    name: "nonllis_worktree",
    label: "nonllis worktree",
    description: [
      "Manage the task worktrees declared by .nonllis/worktree.json (path/branch templates + optional up/merge/down hooks).",
      "Actions: up (create the worktree and branch, move the task dir into it, point this session's pointer at the task in the worktree;",
      "needs hooks.up when create is \"hook\"), merge (merge the task branch into the main checkout, then point this session at the task),",
      "down (retire the worktree; refuses in_progress tasks, dirty worktrees and uncommitted task dirs unless force; never deletes the branch),",
      "status (config, worktrees, checks, anomalies).",
      "up/merge/down must run in the main checkout; the task dir moves with the branch and is never copied.",
    ].join(" "),
    promptSnippet: "Create/merge/tear down task worktrees",
    promptGuidelines: [
      "Use nonllis_worktree only when the project has .nonllis/worktree.json; otherwise use git directly.",
      "Use nonllis_worktree up before starting a task that needs its own worktree; this session keeps the task (the pointer moves to the worktree) — run nonllis_task start here to confirm it (idempotent when already in_progress), and edit files via the injected Code root. Opening a separate session in the worktree is optional.",
      "Run archive and journal in the main checkout after nonllis_worktree merge.",
    ],
    parameters: Type.Object({
      action: StringEnum(["up", "merge", "down", "status"] as const),
      task: Type.Optional(Type.String({ description: "任务目录名；省略取本会话 active 指针" })),
      slug: Type.Optional(Type.String({ description: "显式 slug（默认由任务名去 MM-DD- 前缀推导）" })),
      base: Type.Optional(Type.String({ description: "up 的基线分支/提交；默认主 checkout 当前分支" })),
      force: Type.Optional(Type.Boolean({ description: "up：清空目录残留；down：允许拆 in_progress / 脏 / 未提交任务目录的 worktree，或清理未注册残留" })),
      allow_dirty: Type.Optional(Type.Boolean({ description: "merge：允许 worktree 有未提交改动" })),
      no_hook: Type.Optional(Type.Boolean({ description: "merge/down：跳过项目 hook，用内建 git 行为" })),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const activeWs = workspace ?? (root === null ? null : fallbackWorkspace(root));
      if (activeWs === null) {
        return {
          isError: true,
          content: [{ type: "text", text: "nonllis is not active in this project (no .nonllis/ directory)." }],
          details: undefined,
        };
      }
      // worktree 动作（worktree.ts 的 git 包装 / hook 执行）都显式传 cwd，与其他工具共用
      // 同一个适配器即可；不必再维护一套「不回落 cwd」的分叉实现。
      const exec = makeExecFn(pi.exec, ctx.cwd);
      // defineTool 的类型推导把 action 推成 unknown（StringEnum 的泛型限制），这里收窄回联合类型
      const result = await runWorktreeAction(params as WorktreeParams, activeWs, exec, { signal });
      if (!result.ok) {
        return { isError: true, content: [{ type: "text", text: result.error }], details: undefined };
      }
      return { content: [{ type: "text", text: result.text }], details: undefined };
    },
  });

  /**
   * `/nonllis-journal` 命令（design.md §4）：用户手动记录 journal 的入口，
   * 与 nonllis_journal 工具共用 runJournal。注册放在模块级（命令不依赖 root）。
   * 结果用 ctx.ui.notify 展示（hasUI 守卫：print/JSON 模式下 notify 不可用）。
   */
  pi.registerCommand("nonllis-journal", {
    description: "Append a session entry to the nonllis journal",
    handler: async (args, ctx) => {
      const parsed = parseJournalArgs(args);
      if (!parsed.ok) {
        if (ctx.hasUI) ctx.ui.notify(`/nonllis-journal: ${parsed.error}`, "error");
        return;
      }
      const projectRoot = findRoot(ctx.cwd);
      if (projectRoot === null) {
        if (ctx.hasUI) ctx.ui.notify("nonllis is not active here (no .nonllis/ directory). Run /nonllis-init first.", "error");
        return;
      }
      const commandWs = await resolveWorkspace(
        makeExecFn(pi.exec, ctx.cwd),
        projectRoot,
        sanitizeSessionKey(ctx.sessionManager.getSessionId()),
      );
      const result = await runJournal(parsed.params, commandWs, makeExecFn(pi.exec, ctx.cwd));
      if (ctx.hasUI) {
        ctx.ui.notify(result.ok ? result.text : result.error, result.ok ? "info" : "error");
      }
    },
  });

  // --- 会话开始：定位项目根，决定扩展是否启用 ---
  pi.on("session_start", async (_event, ctx) => {
    root = findRoot(ctx.cwd);
    // F4：session_start 在 startup/reload/new/resume/fork 时都会触发，
    // 首轮标记在这里重置；/new 之后首轮注入能重新出现。
    firstTurn = root !== null;
    // 双根解析：checkout 根（当前目录所在工作区）+ 主工作树（仓库级状态的家）；失败降级为单根。
    // 现在还要把 cwd 与 env 传进去：findRoot 找到纪律根后 cwd 被丢弃，线身份（在 lines/<line>/...
    // 下开会话）就丢了；env 用于 NONLLIS_LINE 显式指定线。两者都是推线/成员仓视图的输入。
    workspace = root === null
      ? null
      : await resolvePolyWorkspace(
          makeExecFn(pi.exec, ctx.cwd),
          root,
          ctx.cwd,
          sanitizeSessionKey(ctx.sessionManager.getSessionId()),
          process.env,
        );
    // nonllis_init 无条件注册（design.md §3.2/§3.6）：未 init 的项目里模型也要能调它——
    // 否则「把项目接上 nonllis」这种自主初始化在 run 中没有入口。执行时以 ctx.cwd 为项目根。
    pi.registerTool(nonllisInitTool);
    if (root !== null) {
      // 文档：session_start 内注册工具即时生效，无需 /reload
      pi.registerTool(nonllisTaskTool);
      pi.registerTool(nonllisJournalTool);
      pi.registerTool(nonllisWorktreeTool);
    }
    // root 为 null：只留 nonllis_init，其余不注册也不注入（完全静默）
  });

  // --- 每轮注入（design.md §3.2）---
  pi.on("before_agent_start", async (event, ctx) => {
    if (root === null) {
      return;
    }
    const ws = workspace ?? fallbackWorkspace(root);

    // 1) 解析 workflow：项目覆盖优先，回退 package 内置；缺块由 context 可见报错
    const workflow = resolveWorkflow(root, PACKAGE_ROOT, WORKFLOW_STATUSES);
    // 2) 每轮状态段（sections 每轮从空开始，必须每轮重新赋值——F1）。
    //    worktree 装配状态与 spec 路由要读盘 / 跑 git，所以异步采集后交给纯函数构造
    const state = buildStateSection({ ws, workflow, ...(await collectInjectionExtras(ws, makeExecFn(pi.exec, ctx.cwd))) });

    const sections = event.systemPromptOptions.sections;
    sections.nonllis_state = state;

    // 3) 首轮环境段：git 与 journal 查询只发生在这里，失败都降级不阻塞
    if (firstTurn) {
      const exec = makeExecFn(pi.exec, ctx.cwd);
      // journal 是仓库级状态：worktree 里读到的是分叉副本，统一读主 checkout（背景见 `spec/worktree.md`）
      const journalInfo = readJournalInfo(ws.repoRoot);
      // lines.dir / env 从 repos.json 同步读（纯读盘，开销可忽略）；不塞进 Workspace，
      // 让既有字段与 return 保持原样。读失败时 configError 已让 state 段出 warning，
      // startup 段退化为单仓形态（查纪律根的 Branch），不输出 Line:/Repo: 行。
      const configResult = ws.repos !== undefined ? loadReposConfig(root) : null;
      if (ws.repos !== undefined && configResult !== null && configResult.ok) {
        // polyrepo：分支/脏文件要查每个成员仓，而不是纪律根。
        // 为什么 polyrepo 下不查纪律根的 Branch：根仓只纳管 .trellis/ 等纪律文件，分支与业务代码无关；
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
        sections.nonllis_startup = buildStartupSection(ws, { repos }, journalInfo, workflow, opts);
      } else {
        // 单仓 / manifest 非法：既有逻辑一行不变，查纪律根的 Branch。
        const [branchName, dirty] = await Promise.all([branch(exec, root), dirtyCount(exec, root)]);
        sections.nonllis_startup = buildStartupSection(ws, { branch: branchName, dirty }, journalInfo, workflow);
      }
      firstTurn = false;
    }
  });
}
