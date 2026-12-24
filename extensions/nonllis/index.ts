/**
 * index.ts — nonllis 的 pi 扩展适配层。
 *
 * pi 专属的注册与协议包装都在这里：
 * 1. `session_start`：定位项目根并记录会话键；Workflow 开启时注册 `nonllis_init`（未 init 项目也要能调），
 *    root 非 null 时再注册 `nonllis_line` / `nonllis_task` / `nonllis_journal` / `nonllis_worktree` 并置 firstTurn 标记
 *    （reload/new/resume 都会触发本事件，标记随之重置）。
 * 2. `before_agent_start`：每轮从共享 runtime 重新渲染 `sections.nonllis_state`；
 *    首轮和多仓项目每轮额外赋值 `sections.nonllis_startup`。
 * 3. 关闭工作流时仅注册查询工具。模块级注册 `/nonllis-journal` 命令（不依赖 root，未 init 时提示先跑 init）。
 * 4. 定义工具；参数 schema 与业务执行都在 tools.ts，与 Codex CLI 的 MCP 同源。
 *
 * 硬约束：
 * - section 值是裸文本，不包 XML 标签（pi 会按 key 名自动包裹）。
 * - 本文件之外不得出现 pi SDK 依赖；共享逻辑放 runtime.ts / tools.ts。
 */

import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExecFn } from "./git.ts";
import { parseJournalArgs } from "./journal.ts";
import { aliasContext } from "../../delegate/skills.mjs";
import { coreNotice, type Capabilities } from "./capabilities.ts";
import { delegateMode, delegationChanged, staleDelegation, modeNotice, workflowMode, effectiveWorkflow } from "../../delegate/toggle.ts";
import { collectInjectionExtras, findRoot, renderStartup, renderState } from "./runtime.ts";
import { coreTools, executeTool as executeShared, toolDefinitions, toolParameters } from "./tools.ts";
import { resolvePolyWorkspace, sanitizeSessionKey } from "./workspace.ts";

/** 本文件所在目录（<packageRoot>/extensions/nonllis/），package 根是它的上两级。 */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(MODULE_DIR, "..", "..");

/** 取工具描述（从共享定义里读，保证 pi 与 MCP 文案同源）。 */
function toolDescription(name: string): string {
  const definition = toolDefinitions.find((item) => item.name === name);
  if (definition === undefined) {
    throw new Error(`missing tool definition: ${name}`);
  }
  return definition.description;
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

// 保留既有导出供测试与外部调用方使用；实现已移到无 pi 依赖的 runtime.ts。
export { collectInjectionExtras, findRoot };

/**
 * 扩展入口：pi 通过 package.json 的 pi.extensions 加载本文件的默认导出。
 */
export default function nonllisExtension(pi: ExtensionAPI): void {
  // 子进程会重新加载同一包。任务指针和生命周期工具只属于派发它的主会话。
  if (Number(process.env.PI_ACP_DELEGATE_DEPTH) > 0) return;
  // 一个进程可承载多个 Pi 实例，宿主绑定只在各自的扩展实例内复用。
  const delegation = delegateMode("pi");
  const initial = workflowMode("pi");
  const capabilities = (): Capabilities => {
    const current = delegateMode("pi");
    if (delegationChanged(delegation, current)) {
      const blocked = { warning: staleDelegation };
      return { host: "pi", delegation: blocked, workflow: blocked };
    }
    return { host: "pi", delegation: current, workflow: effectiveWorkflow(initial, workflowMode("pi")) };
  };
  // 包括手动日志在内的所有入口都在完成工作区解析后重读开关。
  const executeTool = (name: string, params: Record<string, unknown>, ctx: Parameters<typeof executeShared>[2]) =>
    executeShared(name, params, { ...ctx, capabilities: capabilities() });
  let root: string | null = null;
  let sessionKey = "default";
  // 清单可能在同一轮内增删客户线配置，不能复用旧的成员仓或宿主线。
  const currentWorkspace = (cwd: string) => root === null ? null
    : resolvePolyWorkspace(makeExecFn(pi.exec, cwd), root, cwd, sessionKey, process.env);
  let firstTurn = false;

  const nonllisLineTool = defineTool({
    name: "nonllis_line",
    label: "nonllis line",
    description: toolDescription("nonllis_line"),
    promptSnippet: "List/select/clear customer line",
    parameters: toolParameters.nonllis_line,
    async execute(_id, params, _signal, _update, ctx) {
      const result = await executeTool("nonllis_line", params, {
        ws: await currentWorkspace(ctx.cwd), cwd: ctx.cwd, exec: makeExecFn(pi.exec, ctx.cwd), packageRoot: PACKAGE_ROOT,
      });
      if (!result.ok) return { isError: true, content: [{ type: "text", text: result.error }], details: undefined };
      return { content: [{ type: "text", text: result.text }], details: undefined };
    },
  });

  /**
   * `nonllis_task` 工具。
   * 参数 schema 与执行都来自共享 tools.ts；这里只包一层 pi 的结果协议。
   * 错误一律 isError: true + 文本说明，不抛异常。
   */
  const nonllisTaskTool = defineTool({
    name: "nonllis_task",
    label: "nonllis task",
    description: toolDescription("nonllis_task"),
    promptSnippet: "Task lifecycle",
    promptGuidelines: [
      "Follow the project workflow for task-free small edits. Create a task before other edits.",
      "Use nonllis_task with action start only after the user has approved prd.md.",
    ],
    parameters: toolParameters.nonllis_task,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const result = await executeTool("nonllis_task", params as unknown as Record<string, unknown>, {
        startView: { delegation },
        signal,
        ws: await currentWorkspace(ctx.cwd),
        cwd: ctx.cwd,
        exec: makeExecFn(pi.exec, ctx.cwd),
        packageRoot: PACKAGE_ROOT,
      });
      if (!result.ok) {
        // 错误返回 isError 结果，不抛异常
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
   * `nonllis_init` 工具：创建 .nonllis/ 骨架 + AGENTS.md 标记块。
   * 执行时以 ctx.cwd 为项目根，不依赖 root（未 init 项目也要能调它）。
   * 重复执行是幂等的：已有文件不覆盖，返回 created/skipped 清单。
   * polyrepo（背景见 `spec/polyrepo-manifest.md`）：可选 repos / lines 参数生成 .nonllis/repos.json；
   * 都省略 = 单仓项目，走既有路径（返回文本逐字节不变）。
   */
  const nonllisInitTool = defineTool({
    name: "nonllis_init",
    label: "nonllis init",
    description: toolDescription("nonllis_init"),
    promptSnippet: "Create .nonllis/ skeleton",
    parameters: toolParameters.nonllis_init,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const result = await executeTool("nonllis_init", params as unknown as Record<string, unknown>, {
        // init 不依赖已有工作区：未初始化项目里 ws 为 null 也允许执行
        ws: null,
        cwd: ctx.cwd,
        exec: makeExecFn(pi.exec, ctx.cwd),
        packageRoot: PACKAGE_ROOT,
      });
      if (!result.ok) {
        return { isError: true, content: [{ type: "text", text: result.error }], details: undefined };
      }
      return { content: [{ type: "text", text: result.text }], details: undefined };
    },
  });

  /**
   * `nonllis_journal` 工具：追加一条 session 条目并更新 index.md。
   * 与 /nonllis-journal 命令共用 runJournal；只在 root 非 null（已 init）时注册。
   */
  const nonllisJournalTool = defineTool({
    name: "nonllis_journal",
    label: "nonllis journal",
    description: toolDescription("nonllis_journal"),
    promptSnippet: "Record journal entry",
    promptGuidelines: [
      "close records the journal. Use nonllis_journal separately only for manual entries or verified recovery.",
    ],
    parameters: toolParameters.nonllis_journal,
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const result = await executeTool("nonllis_journal", params as unknown as Record<string, unknown>, {
        ws: await currentWorkspace(ctx.cwd),
        cwd: ctx.cwd,
        exec: makeExecFn(pi.exec, ctx.cwd),
        packageRoot: PACKAGE_ROOT,
      });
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
    description: toolDescription("nonllis_worktree"),
    promptSnippet: "Manage task worktrees",
    promptGuidelines: [
      "Use nonllis_worktree only when the project has .nonllis/worktree.json; otherwise use git directly.",
      "After nonllis_worktree up, confirm via nonllis_task start here. Single repo moves the task and pointer. Polyrepo keeps both and uses member worktrees. Edit via absolute code roots.",
      "Run archive and journal in the main checkout after nonllis_worktree merge.",
    ],
    parameters: toolParameters.nonllis_worktree,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const result = await executeTool("nonllis_worktree", params as unknown as Record<string, unknown>, {
        ws: await currentWorkspace(ctx.cwd),
        cwd: ctx.cwd,
        exec: makeExecFn(pi.exec, ctx.cwd),
        packageRoot: PACKAGE_ROOT,
        signal,
      });
      if (!result.ok) {
        return { isError: true, content: [{ type: "text", text: result.error }], details: undefined };
      }
      return { content: [{ type: "text", text: result.text }], details: undefined };
    },
  });

  /**
   * `/nonllis-journal` 命令：用户手动记录 journal 的入口，
   * 与 nonllis_journal 工具共用 runJournal。注册放在模块级（命令不依赖 root）。
   * 结果用 ctx.ui.notify 展示（hasUI 守卫：print/JSON 模式下 notify 不可用）。
   */
  pi.registerCommand("nonllis-journal", {
    description: "Append a session entry to the nonllis journal",
    handler: async (args, ctx) => {
      const current = capabilities();
      if (current.workflow !== "on") {
        if (ctx.hasUI) ctx.ui.notify(coreNotice(current), "error");
        return;
      }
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
      const commandWs = await resolvePolyWorkspace(
        makeExecFn(pi.exec, ctx.cwd),
        projectRoot,
        ctx.cwd,
        sanitizeSessionKey(ctx.sessionManager.getSessionId()),
        process.env,
      );
      const result = await executeTool("nonllis_journal", { ...parsed.params }, {
        ws: commandWs, cwd: ctx.cwd, exec: makeExecFn(pi.exec, ctx.cwd), packageRoot: PACKAGE_ROOT,
      });
      if (ctx.hasUI) {
        ctx.ui.notify(result.ok ? result.text : result.error, result.ok ? "info" : "error");
      }
    },
  });

  // --- 会话开始：定位项目根，决定扩展是否启用 ---
  pi.on("session_start", async (_event, ctx) => {
    root = findRoot(ctx.cwd);
    // session_start 在 startup/reload/new/resume/fork 时都会触发，
    // 首轮标记在这里重置；/new 之后首轮注入能重新出现。
    firstTurn = root !== null;
    sessionKey = root === null ? "default" : sanitizeSessionKey(ctx.sessionManager.getSessionId());
    if (initial !== "on") {
      if (root !== null) {
        for (const [name, { description, inputSchema }] of Object.entries(coreTools)) {
          pi.registerTool({
            name, label: description, description, parameters: inputSchema,
            async execute(_id, params, signal, _update, ctx) {
              const result = await executeTool(name, params, {
                ws: await currentWorkspace(ctx.cwd), cwd: ctx.cwd, exec: makeExecFn(pi.exec, ctx.cwd),
                packageRoot: PACKAGE_ROOT, signal,
              });
              return { isError: !result.ok, content: [{ type: "text", text: result.ok ? result.text : result.error }], details: undefined };
            },
          });
        }
      }
      return;
    }
    // 工作流启用时，未 init 的项目里模型也要能调它——
    // 否则「把项目接上 nonllis」这种自主初始化在 run 中没有入口。执行时以 ctx.cwd 为项目根。
    pi.registerTool(nonllisInitTool);
    if (root !== null) {
      // 默认会话不保证有 tool_search。保留静态入口，避免切线或恢复时丢失工具。
      pi.registerTool(nonllisTaskTool);
      pi.registerTool(nonllisLineTool);
      pi.registerTool(nonllisJournalTool);
      pi.registerTool(nonllisWorktreeTool);
    }
    // root 为 null：只留 nonllis_init，其余不注册也不注入（完全静默）
  });

  // --- 每轮注入 ---
  pi.on("before_agent_start", async (event, ctx) => {
    const caps = capabilities();
    const sections = event.systemPromptOptions.sections;
    if (caps.workflow !== "on") sections.nonllis_core = coreNotice(caps);
    const ws = await currentWorkspace(ctx.cwd);
    if (!ws) return;
    const exec = makeExecFn(pi.exec, ctx.cwd);

    // 每轮状态段（sections 每轮从空开始，必须每轮重新赋值）；
    // workflow / worktree 装配状态 / spec 路由的采集都在共享 runtime 里。
    const state = await renderState(ws, exec, PACKAGE_ROOT, { capabilities: caps });
    if (caps.delegation !== "on") sections.nonllis_delegation = modeNotice(caps.delegation);
    sections.nonllis_state = state;
    if (caps.workflow === "on" && event.messageType === "user") {
      // Pi 展开模板只传正文，不附文件位置。相对引用应从包内解析，不能取项目同名文件。
      if (event.prompt.startsWith("<!-- nonllis:start -->")) {
        sections.nonllis_template = `nonllis-start 模板目录（相对链接基准） ${resolve(PACKAGE_ROOT, "prompts")}`;
      }
      const section = aliasContext("pi", PACKAGE_ROOT, event.prompt);
      if (section) sections.nonllis_operation = section;
    }

    // 多仓会话可中途切线，刷新成员仓 Git 视图和规范层。
    if (firstTurn || ws.repos) {
      sections.nonllis_startup = await renderStartup(ws, exec, PACKAGE_ROOT, caps);
      firstTurn = false;
    }
  });
}
