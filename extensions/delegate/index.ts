/**
 * Pi 主会话的异步派发、等待、取消、Fleet 与模型配置。
 * 移植自 pi-acp-delegate f3ac6b2（MIT，见同目录 LICENSE）。
 * 子进程仍加载扩展以使用其他宿主能力，在注册入口前按深度退出。
 *
 * 用户级派发开关由 delegate/toggle.ts 读取：
 * off 或设置异常时跳过派发入口，只保留模型配置；review 仅注册受管只读评审入口，
 * 并在实际派发前复核角色与工具白名单。提示用 before_agent_start 注入，
 * 让主模型知道本次运行的调度规则，同时不占用工具清单。
 */

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import { Type } from "typebox";
import type { Component } from "@earendil-works/pi-tui";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";

import { roleGuidelines } from "../../delegate/guidance.ts";
import { recoveryWarning } from "../nonllis/capabilities.ts";
import { checkedPath } from "../nonllis/close-files.ts";
import { REPOS_CONFIG_FILE } from "../nonllis/repos-config.ts";
import { findRoot } from "../nonllis/runtime.ts";
import { sessionView } from "../nonllis/session-line.ts";
import { readActiveTask } from "../nonllis/tasks.ts";
import { resolvePolyWorkspace, sanitizeSessionKey } from "../nonllis/workspace.ts";
import { delegateMode, delegationChanged, staleDelegation, modeNotice, effectiveWorkflow, workflowMode } from "../../delegate/toggle.ts";
import { discoverAgents, findAgent, formatAgentList, roleFiles, type AgentConfig } from "./agents.ts";
import {
  currentDepth,
  formatModelArg,
  resolvePerCallTimeoutMs,
  resolvePolicy,
  resolveWaitTimeoutMs,
  shouldInjectSystemNote,
  THINKING_LEVELS,
  type Policy,
} from "./config.ts";
import { DELEGATE_SYSTEM_NOTE, NOTIFICATION_NOTE, NOTIFY_CUSTOM_TYPE, Notifier, alreadyDelivered, formatWaitBody } from "./notify.ts";
import { Runner, type DelegateRun } from "./runner.ts";
import { fleetSnapshot, fmtDuration, plain, widgetLines, widgetModel, widgetSegments } from "./fleet.ts";
import { automatic, candidates, chooseRun, type Selection } from "./auto.ts";
import { registerSubmodel } from "./submodel.ts";

// pi-tui 由 pi 宿主以 ESM 别名提供（jiti 模块映射），createRequire 走的是 CJS 解析，看不到它——
// 曾经因此一直 require 失败、/acp-fleet overlay 从没真正显示过。改用动态 import()，结果缓存在模块级；
// 同步回调（消息渲染器）只读已到的缓存，没到就降级，不能因为一个 UI 包让整个扩展加载失败。
type PiTui = typeof import("@earendil-works/pi-tui");
let tui: PiTui | null = null;
const tuiReady: Promise<PiTui | null> = import("@earendil-works/pi-tui").then(
  (m) => (tui = m),
  () => null,
);
/** 同步读缓存；没加载完或拿不到返回 null。 */
function piTui(): PiTui | null {
  return tui;
}

/** 一次性宿主（print/json/SDK）没有"后台"可言，异步会自动降级为同步。 */
function hostIsOneShot(mode: string | undefined): boolean {
  if (process.env.PI_ACP_DELEGATE_FORCE_SYNC === "1") return true;
  return mode !== "tui" && mode !== "rpc";
}

interface DelegateInput {
  agent: string;
  task?: string;
  resumeFrom?: string;
  cwd?: string;
  model?: string;
  thinkingLevel?: string;
  selection?: Selection;
  async?: boolean;
  showThinking?: boolean;
  timeoutMinutes?: number;
}

type ToolRes = {
  content: { type: "text"; text: string }[];
  details: unknown;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number; cost: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number } };
};

function text(s: string, details?: unknown): ToolRes {
  return { content: [{ type: "text", text: s }], details };
}

function usageOf(run: DelegateRun): ToolRes["usage"] | undefined {
  const u = run.state.usage;
  return u.totalTokens > 0
    ? { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, totalTokens: u.totalTokens, cost: u.cost }
    : undefined;
}

/** 打开 /acp-fleet 的函数；命令与快捷键共用。 */
type OpenFleet = (ctx: ExtensionContext) => Promise<void>;

/**
 * Pi 1.9 在 agent_before_settle 前已清空 agent.signal，RPC abort 又要等该回调返回。
 * 仅在 CLI 正在消费 stdin 的等待窗口旁听 LF 分帧，既不接管输入也不回复客户端。
 * 只保留小型命令，跳过大型 prompt 和图片，避免复制整个 RPC 输入流。
 */
function observeRpcAbort(abort: () => void): (() => void) | undefined {
  const input = process.stdin;
  if (input.isTTY || !input.readableFlowing || !input.listenerCount("data")) return;
  let pending = "";
  let skip = false;
  const onData = (chunk: Buffer | string) => {
    const text = chunk.toString();
    let start = 0;
    while (start < text.length) {
      const end = text.indexOf("\n", start);
      const stop = end < 0 ? text.length : end;
      if (pending.length + stop - start > 65536) skip = true;
      if (!skip) pending += text.slice(start, stop);
      if (end < 0) return;
      if (!skip) {
        try {
          if (JSON.parse(pending)?.type === "abort") abort();
        } catch {
          // 不完整或非法输入由 Pi 自己报告。
        }
      }
      pending = "";
      skip = false;
      start = end + 1;
    }
  };
  input.on("data", onData);
  return () => input.off("data", onData);
}

const HEARTBEAT_INTERVAL_MS = 60_000;
/** pi 1.8.0 的 Esc 原始字节序列（无修饰键的裸 ESC）。非 Windows 终端发送 \x1b。 */
const RAW_ESC = "\x1b";

/** 角色加载时已按包内模板收紧工具。评审再核对最终角色和来源，拒绝同名自定义正文。 */
function trustedReviewer(role: AgentConfig | undefined): boolean {
  return role?.name.toLowerCase() === "reviewer" && !!role.trustedBuiltin && !!role.tools;
}

export default function (pi: ExtensionAPI) {
  if (currentDepth() > 0) return;
  const mode = delegateMode("pi");
  const initialWorkflow = workflowMode("pi");
  const changed = () => delegationChanged(mode, delegateMode("pi"));
  if (mode === "off" || typeof mode === "object") {
    pi.on("before_agent_start", (event) => {
      event.systemPromptOptions.sections.nonllis_delegation = modeNotice(changed() ? { warning: staleDelegation } : mode);
    });
    registerSubmodel(pi);
    return;
  }
  const policy: Policy = resolvePolicy();
  const reviewOnly = mode === "review";

  // 通知管理器需要 runner，runner 的 onDone 又要通知——先用一个可变引用把它们接起来。
  let notifier: Notifier | null = null;
  // 只中止主会话等待，子进程仍由 cancel 和 shutdown 管理。
  let settle: AbortController | undefined;
  const runner = new Runner(policy, {
    onStart: () => updateWidget(),
    onDone: (run) => {
      updateWidget();
      notifier?.enqueue(run);
    },
    // 子代理每次工具调用开始/结束都即时刷新 widget 的"正在干什么"列
    onActivity: () => requestWidgetRender(),
  });
  notifier = new Notifier(pi, runner, policy, reviewOnly);

  // ── widget：编辑器下方（状态栏上方）常驻，一行一个正在跑的子代理 ─────────────
  //   角色 · 工作时长 · 任务标题 · 最近活动
  //
  // 两种宿主两种做法：
  //   TUI  用组件工厂（setWidget 的第二个重载）：render(width) 直接拿到可用宽度，不用猜终端列宽；
  //        组件只建一次，每秒/每次活动只 invalidate + requestRender，不重建组件树。
  //   RPC  setWidget 只认字符串数组（走 extension_ui_request，客户端自己渲染），按需推。
  //   print/json（hasUI=false）没有 UI，完全不碰。
  //
  // TUI 组件不在运行数归零时销毁：setWidget(undefined) 会让 pi 丢掉组件，下次派发得重建；
  // 而"没有任务"时 render() 返回空行就够了，不占高度。
  let widgetTimer: ReturnType<typeof setInterval> | null = null;
  let widgetDirty = true; // 组件 render 缓存失效标记
  /**
   * 当前会话的 ExtensionUIContext（session_start 时存下）。setWidget/setStatus 只在 ctx.ui 上，不在 pi 上。
   * setStatus 的用途：settle 等待期间每 60s 写一条状态文本。RPC 下每次调用都产生一条
   * extension_ui_request 协议记录（宿主把它当活动心跳）；TUI 下显示在 footer 状态栏。
   */
  let widgetUi: Pick<ExtensionUIContext, "setWidget" | "setStatus"> | null = null;
  /** TUI 组件的宿主句柄：有它就走 invalidate + requestRender，没有就走字符串数组。 */
  let widgetTui: { requestRender(): void } | null = null;

  /** 心跳定时器：有活 run 时每 60s 一次（见 updateHeartbeat）。 */
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  /** 心跳/状态文本的起点：本波（连续有活 run 的时期）开始的时间。 */
  let heartbeatStartedAt = 0;

  /** 是否存在还没终态的 run（running 或排队）。 */
  function hasLiveRuns(): boolean {
    for (const r of runner.runs.values()) {
      if (r.status === "running" || r.status === "queued") return true;
    }
    return false;
  }

  /**
   * 把 policy.errorStreakLimit 的 "auto" 落成数字（跟随 pi 的 retry.maxRetries + 2）。
   * pi.getSettings() 在扩展加载期会抛 notInitialized，只有 session_start 绑定后才可用，
   * 所以在 session_start 里调。任何失败都留在 pi 默认值上，不能让会话起不来。
   */
  function resolveStreakLimit(): void {
    try {
      const s = pi.getSettings?.() as { retry?: { maxRetries?: unknown } } | undefined;
      runner.setErrorStreakLimit(typeof s?.retry?.maxRetries === "number" ? s.retry.maxRetries : undefined);
    } catch {
      runner.setErrorStreakLimit(undefined);
    }
  }

  /**
   * 心跳：只要有活 run 就每 60s 写一条 setStatus。
   *
   * 为什么需要它：RPC 宿主（如 nontica daemon）把"stdout 上有任何可解析协议记录"当活动信号，
   * 主会话长静默（尤其 acp_delegate_wait 阻塞、settle 等待）期间会被误判卡死。
   * setStatus 在 RPC 下每次调用都写一条 extension_ui_request，不进会话文件、不进 LLM 上下文；
   * TUI 下只是 footer 状态栏的一行文本。没有 ui（print/json，hasUI=false）时整个心跳跳过。
   */
  function updateHeartbeat() {
    if (!hasLiveRuns()) {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (heartbeatStartedAt !== 0) {
        heartbeatStartedAt = 0;
        widgetUi?.setStatus("acp-delegate", undefined); // 清除 footer 状态
      }
      return;
    }
    if (heartbeatStartedAt === 0) heartbeatStartedAt = Date.now();
    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(() => {
        if (!widgetUi) return;
        const waited = fmtDuration(Date.now() - heartbeatStartedAt);
        widgetUi.setStatus("acp-delegate", `等待 ${runner.activeCount + runner.queuedCount} 个子代理 · 已等 ${waited}`);
      }, HEARTBEAT_INTERVAL_MS);
      heartbeatTimer.unref?.(); // 不拖住进程退出；session_shutdown 时显式清掉
    }
  }

  /** 请求重绘：TUI 下让组件缓存失效并请求渲染；其它宿主改推字符串数组。 */
  function requestWidgetRender() {
    widgetDirty = true;
    if (widgetTui) {
      widgetTui.requestRender();
      return;
    }
    pushWidgetLines();
  }

  /** 没有 TUI 组件时的降级路径（RPC）：按当前状态推/清字符串数组 widget。 */
  function pushWidgetLines() {
    if (!widgetUi) return;
    const lines = widgetLines(runner, Date.now());
    widgetUi.setWidget("acp-delegate", lines.length === 0 ? undefined : lines, { placement: "belowEditor" });
  }

  /** 运行数变化（起跑/结束）时调：按需起停走秒定时器与心跳，并重绘。 */
  function updateWidget() {
    updateHeartbeat();
    if (runner.activeCount === 0 && runner.queuedCount === 0) {
      if (widgetTimer) {
        clearInterval(widgetTimer);
        widgetTimer = null;
      }
    } else if (!widgetTimer) {
      // 只负责走秒（活动变化另有 onActivity 即时刷新）。unref：不让定时器拖住进程退出。
      widgetTimer = setInterval(() => requestWidgetRender(), 1000);
      widgetTimer.unref?.();
    }
    requestWidgetRender();
  }

  // ── 工具实现 ───────────────────────────────────────────────────────────
  function resolveCwd(input: DelegateInput, ctxCwd: string): string {
    if (!input.cwd) return ctxCwd;
    const p = isAbsolute(input.cwd) ? input.cwd : resolve(ctxCwd, input.cwd);
    if (!existsSync(p) || !statSync(p).isDirectory()) throw new Error(`cwd 不是有效目录: ${p}`);
    return p;
  }

  // 单仓也记录清单缺席。排队期间新增、撤除或替换清单都需要重新选择工作区。
  function manifestSnapshot(root: string) {
    const path = checkedPath(root, REPOS_CONFIG_FILE);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  }

  async function runDelegate(input: DelegateInput, ctx: ExtensionContext, signal?: AbortSignal): Promise<ToolRes> {
    if (changed()) return text(staleDelegation);
    const depth = currentDepth();
    if (depth + 1 > policy.maxDepth) {
      return text(
        `已拒绝：嵌套深度超限（当前 ${depth}，上限 ${policy.maxDepth}）。\n` +
          (depth >= 1
            ? "你是子代理，不应再派子代理。若任务过大，做完能做的部分并在汇报里说明「需要拆分」，由主会话决定。\n"
            : ""),
      );
    }
    const ctxCwd = ctx.cwd ?? process.cwd();
    const agents = discoverAgents(ctxCwd);
    const role = typeof input?.agent === "string" ? findAgent(agents, input.agent) : undefined;
    // Pi 的单次工具没有批量协议。拒绝混入列表或续跑参数，避免在旧上下文中评审。
    if (reviewOnly && (!trustedReviewer(role) || Array.isArray(input) || "tasks" in input || "agents" in input || "batch" in input)) {
      return text("review 模式仅允许内置只读 reviewer 参与独立评审。请检查角色配置并单独派发。");
    }
    if (!role) return text(`未知角色 "${input.agent}"。可用角色：\n${formatAgentList(agents)}`);

    let task = (input.task ?? "").trim();
    if (reviewOnly && input.resumeFrom !== undefined) {
      return text("review 模式禁止续跑，独立评审需在新上下文重新派发。");
    }
    const resumeRun = input.resumeFrom ? runner.runs.get(input.resumeFrom) : undefined;
    if (input.resumeFrom && !resumeRun) return text(`resumeFrom "${input.resumeFrom}" 不是本会话已知的 runId。`);
    if (resumeRun && resumeRun.agent.toLowerCase() !== role.name.toLowerCase()) {
      return text(`禁止跨角色续跑：原角色为 ${resumeRun.agent}，${role.name} 需独立派发。`);
    }
    if (resumeRun && (!resumeRun.sessionFile || !existsSync(resumeRun.sessionFile))) {
      return text("该 run 尚无可用会话文件，无法续跑。");
    }
    if (resumeRun && [...runner.runs.values()].some(r =>
      r.sessionFile === resumeRun.sessionFile && (r.status === "running" || r.status === "queued"))) {
      return text("该会话仍在运行，请先等待或取消后再续跑。");
    }
    if (resumeRun && !task) task = resumeRun.task; // 续跑不给 task 就沿用原任务
    if (!task) return text("task 不能为空。");

    // 模型/思考：input > 项目偏好 > 角色文件 > 父会话。父模型从 ctx.model 拿（provider/id）。
    const parentModel = ctx.model?.provider && ctx.model?.id ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
    const requested = resolveCwd(input, resumeRun?.cwd ?? ctxCwd);
    const cwd = realpathSync(requested);
    let decision;
    try {
      decision = chooseRun(role, input, parentModel, automatic(role) ? candidates(() => ctx.modelRegistry.getAvailable()) : [], model => {
        // 续跑可能从会话恢复不同等级。无法核实时不猜测宿主默认值。
        if (resumeRun) return;
        const settings = SettingsManager.create(cwd);
        if (settings.drainErrors().length) return;
        const slash = model.indexOf("/");
        return settings.getModelThinkingLevel(model.slice(0, slash), model.slice(slash + 1)) ??
          settings.getDefaultThinkingLevel() ?? "medium"; // Pi SDK DEFAULT_THINKING_LEVEL
      });
    } catch (error) {
      return text("未派发 " + role.name + "：" + (error as Error).message);
    }
    const { spec: ms, report } = decision;
    // Pi 优先精确匹配完整模型 ID。自动路径必须分传，避免把 a 和 low 解析成另一个模型 a:low。
    const modelArg = automatic(role) ? ms.model : formatModelArg(ms);
    const oneShot = hostIsOneShot(ctx.mode);
    const wantAsync = input.async !== false && !oneShot;
    const timeoutMs = resolvePerCallTimeoutMs(
      input.timeoutMinutes,
      wantAsync ? policy.asyncTimeoutMs : policy.syncTimeoutMs,
    );

    // 工作流关闭后，仍可独立协作。不能通过指定别的 cwd 或续跑绕过当前任务的只读限制。
    const workflow = effectiveWorkflow(initialWorkflow, workflowMode("pi"));
    const readOnly = role.trustedBuiltin && role.name.toLowerCase() !== "worker" && role.tools;
    const recheck: Array<() => boolean> = [];
    if (workflow !== "on" && !readOnly) {
      if (typeof workflow === "object") return text(workflow.warning);
      // 首次异步查询前同时固定两个目录。目标就是交给 spawn 的 cwd，不再按链接重新选取。
      const targets = Array.from(new Set([ctxCwd, requested]), original => {
        const dir = original === requested ? cwd : realpathSync(original);
        const root = findRoot(dir);
        return { original, dir, root, identity: statSync(dir), manifest: root && manifestSnapshot(root) };
      });
      for (const { original, dir, root, identity, manifest } of targets) {
        recheck.push(() => {
          const now = statSync(dir);
          return realpathSync(original) !== dir || now.dev !== identity.dev || now.ino !== identity.ino || findRoot(dir) !== root;
        });
        if (!root) continue;
        const key = sanitizeSessionKey(ctx.sessionManager.getSessionId());
        const ws = await resolvePolyWorkspace(pi.exec, root, dir, key, process.env);
        const restricted = () => {
          if (manifestSnapshot(root) !== manifest) return true;
          const view = sessionView(ws, undefined, true);
          return !!(ws.configError || ws.lineWarning || (view && !view.ok) || recoveryWarning(ws) ||
            readActiveTask(view?.ok ? view.ws : ws, { readOnly: true }));
        };
        if (restricted()) {
          return text("Workflow: off. 任务或工作区受限，禁止委派写入。核实状态并恢复工作流。" + recoveryWarning(ws));
        }
        recheck.push(restricted);
      }
      if (recheck.some(restricted => restricted())) return text("Workflow: off. 工作区已变化，禁止委派写入。");
    }

    // runId 与会话文件路径都由 Runner.create 统一生成（<outDir>/<runId>.session.jsonl），
    // 保证两者永远一致；续跑时 resumeSessionFile 指向旧 run 的会话文件。
    if (changed()) return text(staleDelegation);
    const run = runner.create(
      {
        agentName: role.name,
        systemPrompt: role.systemPrompt,
        tools: role.tools,
        modelArg,
        thinkingArg: automatic(role) || !modelArg ? ms.thinking : undefined,
        cwd,
        resumeSessionFile: resumeRun?.sessionFile,
        depth: depth + 1,
        maxDepth: policy.maxDepth,
        childSync: oneShot,
        sync: !wantAsync,
      },
      {
        task, resumedFrom: resumeRun?.runId, timeoutMs, parentSignal: signal,
        beforeSpawn() {
          if (changed()) return staleDelegation;
          if (!readOnly) {
            const latest = effectiveWorkflow(initialWorkflow, workflowMode("pi"));
            if (typeof latest === "object") return latest.warning;
            if (recheck.some(restricted => restricted())) return "Workflow: off. 工作区受限，禁止委派写入。";
          }
        },
      },
    );
    updateWidget(); // 起跑/排队：开始走秒并重绘

    if (wantAsync) {
      return text(
        report + `已派发 **${role.name}** (runId \`${run.runId}\`)，后台运行中。\n` +
          `结果文件: ${run.outFile}\n` +
          `不要轮询。需要结果时用 acp_delegate_wait({ runId: "${run.runId}" })，或等完成通知自动送达。\n` +
          `看门狗: 空闲 ${policy.idleTimeoutMs ? Math.round(policy.idleTimeoutMs / 60000) + "m" : "关"} / 总时限 ${timeoutMs ? Math.round(timeoutMs / 60000) + "m" : "关"}。`,
        { runId: run.runId, agent: role.name, async: true },
      );
    }

    // 同步：父就在这等。
    // 由子进程看门狗执行硬时限，避免信号送达前同步宿主先返回“仍在运行”。
    const done = await runner.wait(run);
    const result = waitResult(done, timeoutMs ?? 0);
    if (report) result.content.unshift({ type: "text", text: report });
    return result;
  }

  /** 等待和同步派发共用交付记录，已发通知时只提示读取路径。 */
  function waitResult(run: DelegateRun, waitedMs: number): ToolRes {
    if (run.status === "running" || run.status === "queued") {
      return text(
        `${run.agent} (runId \`${run.runId}\`) 仍在${run.status === "queued" ? "排队" : "运行"}，等待 ${Math.round(waitedMs / 1000)}s 后超时。\n` +
          `完成后会有通知；也可以再次 acp_delegate_wait。结果文件（部分输出）: ${run.outFile}`,
        { runId: run.runId, status: run.status },
      );
    }
    // 通知只提供路径，等待和读取才提供正文。任一方式完成交付后，后续等待都不再返回全文。
    // 漏掉 consumed 会让同一 runId 的第二次 wait 再吐一遍全文（reviewer 发现；之前的 RPC 测试
    // 恰好因为另一次 flush 把它当 lost 带上才没暴露）。
    if (run.injected || run.consumed || run.readSuppressed) {
      return text(alreadyDelivered(run), { runId: run.runId, status: run.status });
    }
    run.consumed = true; // 正文由此结果交付；通知不再发
    const res = text(formatWaitBody(run, reviewOnly), { runId: run.runId, status: run.status });
    const u = usageOf(run);
    if (u) res.usage = u;
    return res;
  }

  const ThinkingEnum = Type.Union(THINKING_LEVELS.map((t) => Type.Literal(t)));

  const reviewDescription = reviewOnly
    ? "仅用于达到独立评审条件时派发内置只读 reviewer。拒绝其他角色、批量请求与续跑。角色如下\n" +
      formatAgentList(roleFiles(process.cwd()).filter(trustedReviewer))
    : null;

  pi.registerTool({
    name: "acp_delegate",
    label: "ACP Delegate",
    description: reviewDescription ??
      "派发独立任务。同步返回结果，异步返回 runId。角色如下\n" + formatAgentList(roleFiles(process.cwd())),
    promptSnippet: reviewOnly
      ? "Delegate an independent read-only reviewer only when the review threshold is met."
      : "Delegate with self-contained scope and evidence.",
    promptGuidelines: reviewOnly ? ["仅派发必需的独立只读 reviewer。禁止子代理再次派发。"] : roleGuidelines(""),
    parameters: Type.Object({
      agent: Type.String({ description: reviewOnly ? "仅 reviewer（独立只读评审）" : "角色名（见角色清单）" }),
      // review 每次新开上下文，不能只给旧 runId。执行入口仍拒绝直接传入的续跑参数。
      ...(reviewOnly ? {
        task: Type.String({ description: "完整的评审范围、候选补丁和验证证据" }),
      } : {
        task: Type.Optional(Type.String({ description: "完整、自包含的任务描述" })),
        resumeFrom: Type.Optional(Type.String({ description: "续跑：同一角色已存在 run 的 runId" })),
      }),
      cwd: Type.Optional(Type.String({ description: "子代理工作目录，默认当前目录" })),
      model: Type.Optional(Type.String({ description: "仅供用户明确单次指定，provider/id[:thinking]。自动选择用 selection 填具体值。" })),
      thinkingLevel: Type.Optional(ThinkingEnum),
      selection: Type.Optional(Type.Object({
        model: Type.Optional(Type.String()),
        thinkingLevel: Type.Optional(ThinkingEnum),
        reason: Type.String(),
      }, { description: "派发前用 subagent_models list 查角色自动项与可用组合，再从候选中填写具体 model 与 thinkingLevel（不要传 auto 字面量）并附简短理由。按任务风险、上下文和成本选择。economy 优先经济，balanced 平衡风险，quality 优先可靠。外层 model 和 thinkingLevel 仅供用户明确单次指定。" })),
      async: Type.Optional(Type.Boolean({ description: "默认 true（一次性宿主自动降级同步）" })),
      showThinking: Type.Optional(Type.Boolean({ description: "兼容字段，暂未使用" })),
      timeoutMinutes: Type.Optional(Type.Number({ description: "本次硬时限（分钟），覆盖默认" })),
    }, reviewOnly ? { additionalProperties: false } : {}),
    async execute(_id, input: DelegateInput, signal, _onUpdate, ctx) {
      return runDelegate(input, ctx ?? { cwd: process.cwd(), mode: process.env.PI_ACP_DELEGATE_FORCE_SYNC === "1" ? "print" : "tui", hasUI: false, ui: undefined as never }, signal);
    },
  });

  pi.registerTool({
    name: "acp_delegate_wait",
    label: "ACP Delegate Wait",
    description:
      "阻塞等待，不轮询。超时不取消。已通知时用 read 读取结果文件。",
    promptSnippet: "Wait by runId. Do not poll.",
    parameters: Type.Object({
      runId: Type.String(),
      timeout: Type.Optional(Type.Integer({ description: "最长等待毫秒；≤1000 视为秒" })),
    }),
    async execute(_id, input: { runId: string; timeout?: number }, signal) {
      const run = runner.runs.get(input.runId);
      if (!run) return text(`未知 runId "${input.runId}"（本会话没有这个 run）。`);
      const ms = resolveWaitTimeoutMs(input.timeout);
      // Esc 只停止本次等待，不杀后台进程。
      const done = await runner.wait(run, ms, signal);
      return waitResult(done, ms);
    },
  });

  pi.registerTool({
    name: "acp_delegate_cancel",
    label: "ACP Delegate Cancel",
    description: reviewOnly ? "取消排队或运行中的评审，保留结果。取消后评审仍待完成。" : "取消排队或运行中的任务，保留结果。会话已落盘可用 resumeFrom 续跑。",
    parameters: Type.Object({ runId: Type.String() }),
    async execute(_id, input: { runId: string }) {
      const before = runner.runs.get(input.runId);
      if (!before) return text(`未知 runId "${input.runId}"。`);
      const wasQueued = before.status === "queued";
      const run = runner.cancel(input.runId)!;
      updateWidget();
      const res = text(
        run.status === "cancelled" && wasQueued
          ? `已取消排队中的 **${run.agent}** (runId \`${run.runId}\`)。`
          : `已发送终止信号给 **${run.agent}** (runId \`${run.runId}\`)；部分输出保留在 ${run.outFile}`,
        { runId: run.runId },
      );
      const u = usageOf(run);
      if (u) res.usage = u;
      return res;
    },
  });

  // ── /submodel 与 subagent_models：按角色切换模型 / 思考等级（submodel.ts）────
  // 角色文件每次派发现读，所以改完下一次 acp_delegate 即生效，不需要重启会话。
  registerSubmodel(pi);

  // ── 系统提示附录：让模型懂通知的规矩 ─────────────────────────────────
  // 用 sections 而不是返回 systemPrompt：pi 会按 section 做 diff 与前缀缓存，
  // 返回整段 systemPrompt 则每轮都是一次 cache miss（见 extensions.md before_agent_start）。
  //
  // 只给主会话：子代理进程同样加载了本扩展，但它的职责是把活干完、把结论写在最终回复里，
  // 既不该等谁的通知，更不该再派子代理。把这段注进去等于在系统提示里告诉它"你可以派发"，
  // 与「禁止嵌套派发」正面打架（实测子代理系统提示里它占 6%），所以深度 >0 一律跳过。
  // 角色文件（agents/*.md）里的行为约束才是子代理该看的那份。
  if (shouldInjectSystemNote()) {
    pi.on("before_agent_start", (event) => {
      const opts = (event as { systemPromptOptions?: { sections?: Record<string, string> } }).systemPromptOptions;
      if (!opts) return;
      opts.sections ??= {};
      // 项目外单独加载时也要有模式提示；与 nonllis/index.ts 共用同一键，避免重复段落。
      if (changed()) {
        opts.sections.nonllis_delegation = modeNotice({ warning: staleDelegation });
        return;
      }
      if (reviewOnly) opts.sections.nonllis_delegation = modeNotice("review");
      opts.sections["acp-delegate-notifications"] = reviewOnly ? NOTIFICATION_NOTE : DELEGATE_SYSTEM_NOTE;
    });
  }

  // ── 通知在 TUI 里的渲染：去掉外层标签，状态行上色 ─────────────────────
  pi.registerMessageRenderer("acp-delegate-notify", (message, _opts, theme) => {
    const T = piTui()?.Text;
    const body = String(message.content)
      .replace(/<\/?acp_delegate_notifications>/g, "")
      .trim();
    // 同步回调：只读已到的缓存。扩展加载时已发起 import()，到第一条通知时基本都已就绪
    if (!T) {
      return { render: () => body.split("\n"), invalidate() {} };
    }
    const colored = body
      .split("\n")
      .map((l) =>
        l.startsWith("[acp_delegate FAILED") ? theme.fg("error", l)
        : l.startsWith("[acp_delegate") ? theme.fg("accent", l)
        : l,
      )
      .join("\n");
    return new T(colored, 1, 0);
  });

  // ── /acp-fleet 与快捷键 ───────────────────────────────────────────────
  const openFleet: OpenFleet = async (ctx) => {
    const width = 100;
    const snap = (sel: number) => fleetSnapshot(runner, sel, Date.now(), width);
    if (ctx.mode !== "tui" || !ctx.hasUI) {
      ctx.ui.notify?.(snap(0));
      return;
    }
    // 命令处理器是 async：这里可以等模块到位
    const tuiMod = (await tuiReady) ?? piTui();
    if (!tuiMod) {
      // pi-tui 拿不到（极端情况）：退化为纯文本，不能让 /acp-fleet 把宿主搞崩
      ctx.ui.notify?.(snap(0));
      return;
    }
    const { truncateToWidth: tw, matchesKey } = tuiMod;
    await ctx.ui.custom(
      async (t, theme, _kb, done) => {
        let sel = 0;
        let offset = 0;
        const comp: Component = {
          render(w: number): string[] {
            const n = Math.max(1, runner.runs.size);
            sel = ((sel % n) + n) % n;
            const lines = snap(sel).split("\n");
            const innerW = Math.max(10, w - 4);
            const border = (c: string) => theme.fg("border", c);
            const h = Math.max(6, (t.terminal.rows ?? 40) - 5);
            offset = Math.min(offset, Math.max(0, lines.length - h));
            const body = lines.slice(offset, offset + h).map((l) => border("│ ") + tw(l, innerW) + border(" │"));
            return [
              border(`╭${"─".repeat(innerW + 1)}╮`),
              border("│ ") + theme.fg("accent", tw(" acp-fleet  ↑↓ 选择 · Esc 关闭", innerW)) + border(" │"),
              ...body,
              border(`╰${"─".repeat(innerW + 1)}╯`),
            ];
          },
          invalidate() {},
          handleInput(data: string) {
            if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || data === "q") done(undefined);
            else if (matchesKey(data, "up") || data === "k") { sel -= 1; this.invalidate(); }
            else if (matchesKey(data, "down") || data === "j") { sel += 1; this.invalidate(); }
            else if (matchesKey(data, "pageDown")) offset += 10;
            else if (matchesKey(data, "pageUp")) offset = Math.max(0, offset - 10);
            t.requestRender();
          },
        };
        return comp;
      },
      { overlay: true, overlayOptions: { anchor: "center", width: 100, maxHeight: 40 } },
    );
  };
  pi.registerCommand("acp-fleet", { description: "查看本会话的子代理运行列表", handler: async (_args, ctx) => openFleet(ctx) });
  if (policy.fleetShortcut) pi.registerShortcut(policy.fleetShortcut as never, { description: "打开 acp-fleet", handler: openFleet });

  // ── agent_before_settle：主模型要 settle 时等子代理终态，并接管完成通知的投递 ──
  //
  // 要解决的两个真实失效（都在 RPC 宿主 nontica daemon 下发现）：
  //   A. 派发后不 wait：主模型拿到 runId 就结束本轮 → steer 队列为空 → pi 发 agent_settled →
  //      宿主一收到就关 stdin → pi 关停 → session_shutdown 把还在跑的子代理连带杀掉，通知永远送不到。
  //   B. wait 中被宿主打断：宿主的 idle 看门狗只认 stdout 协议记录，长静默（子代理还在跑）被误判卡死。
  //
  // 机制：有未投递的后台 run 时，本 handler 阻塞到它们全部终态，然后用 entries + continue:true
  // 把完成通知作为新一轮的起点注入——pi 就不会发 agent_settled，宿主也不会关 stdin。
  // 心跳另算：只要有活 run，updateHeartbeat() 每 60s 写一条 setStatus（RPC 下是 stdout 协议记录）。
  pi.on("agent_before_settle", async (event, ctx) => {
    if (!notifier || event.outcome === "aborted") return undefined;
    // 零开销路径：没有需要本扩展出面的 run 就直接返回，不做任何事。
    const all = [...runner.runs.values()];
    const live = all.filter((r) => r.status === "running" || r.status === "queued");
    const hasPendingNotification = all.some(
      (r) =>
        // 上一轮刚终态、flush 定时器还没来得及跑的 run：也接管过来，消除定时器与 settle 的竞态。
        r.notifyQueued &&
        !r.consumed &&
        !r.injected &&
        !r.readSuppressed &&
        (r.status === "completed" || r.status === "failed" || r.status === "cancelled"),
    );
    if (live.length === 0 && !hasPendingNotification) return undefined;

    // 接管投递：等待期间 enqueue() 只标记、不再起 flush 定时器；顺手撤掉可能在等待前刚挂上的定时器。
    notifier.beginSettleWait();
    const controller = new AbortController();
    settle = controller;
    const abort = () => controller.abort();
    const signal = ctx.signal;
    let unsubscribe: (() => void) | undefined;
    try {
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
      if (ctx.mode === "tui" && ctx.hasUI) {
        // Pi 的内置 Esc 快捷键不可覆写，在输入分发前只消费本次等待的 Esc。
        unsubscribe = ctx.ui.onTerminalInput(data => {
          if (data !== RAW_ESC || controller.signal.aborted) return;
          abort();
          return { consume: true };
        });
      } else if (ctx.mode === "rpc" && !signal) {
        unsubscribe = observeRpcAbort(abort);
      }
      await Promise.all(live.map(run => runner.wait(run, undefined, controller.signal)));
    } finally {
      signal?.removeEventListener("abort", abort);
      unsubscribe?.();
      settle = undefined;
      notifier.endSettleWait();
    }
    if (controller.signal.aborted) return undefined;
    // 等待结束，把待通知的 run（等待期间新终态的 + 等待前已入队的）一次性拼装投递。
    const batch = notifier.settleBatch();
    if (batch.length === 0) return undefined; // 全被 wait/read 抢走：不注入不 continue，避免空转一轮
    const { content, runs } = notifier.compose(batch);
    notifier.markInjected(runs);
    return {
      entries: [
        {
          type: "custom_message",
          customType: NOTIFY_CUSTOM_TYPE,
          content,
          display: true,
          details: { runs: runs.map((r) => r.runId) },
        },
      ],
      continue: true,
    };
  });

  // ── 事件钩子 ───────────────────────────────────────────────────────────
  // widget 是会话级 UI：session_start 时装配，session_shutdown 时拆掉。
  // /new、/resume、/reload 都会走这对钩子（旧实例 shutdown → 新实例 start），不会留孤儿组件。
  pi.on("session_start", async (_event, ctx) => {
    // 连续错误阈值的 "auto" 要读 pi 的 retry.maxRetries：getSettings() 在扩展加载期会抛
    // notInitialized，只有 session_start 绑定后才可用（bindExtensions 之后才 emit 本事件，
    // TUI / RPC / print 一次性宿主都走这条路，且都先于任何工具调用）。失败只是留在 pi 默认值上。
    resolveStreakLimit();
    if (!ctx.hasUI) return; // print/json 没有 UI，什么都不做
    widgetUi = ctx.ui;
    if (ctx.mode !== "tui") return; // RPC：只走 pushWidgetLines 的字符串数组
    // 等 pi-tui 到位再装配组件；拿不到就退回字符串数组，不让 widget 拖垮扩展
    if (!(await tuiReady)) return;
    ctx.ui.setWidget(
      "acp-delegate",
      (t, theme) => {
        widgetTui = t;
        let cachedWidth = -1;
        let cachedLines: string[] = [];
        return {
          render(width: number): string[] {
            if (!widgetDirty && cachedWidth === width) return cachedLines;
            widgetDirty = false;
            cachedWidth = width;
            const m = widgetModel(runner, Date.now());
            if (m.rows.length === 0) return (cachedLines = []);
            const inner = Math.max(0, width - 2); // 留出左右各 1 列边距
            const lines = [theme.fg("dim", m.head)];
            for (const row of m.rows) {
              const s = widgetSegments(row, inner);
              // icon 段已含对齐空格（▶/⏳ 都是 3 列），直接接角色列。title/activity 先 strip：
              // truncateToWidth 截断时会在省略号前插一个裸 reset，行内无颜色时它多余，行尾时则被下一行的 fg 盖掉
              lines.push(
                theme.fg("accent", s.icon) +
                  theme.fg("accent", s.agent) +
                  " " +
                  theme.fg("muted", s.duration) +
                  "  " +
                  plain(s.title) +
                  (s.activity ? theme.fg("dim", ` · ${plain(s.activity)}`) : ""),
              );
            }
            if (m.more > 0) lines.push(theme.fg("dim", `… 还有 ${m.more} 个，/acp-fleet 查看`));
            return (cachedLines = lines);
          },
          invalidate() {
            widgetDirty = true;
          },
          dispose() {
            if (widgetTui === t) widgetTui = null;
          },
        };
      },
      { placement: "belowEditor" },
    );
    // 装配完立刻按当前状态刷一次
    requestWidgetRender();
  });
  pi.on("session_shutdown", () => {
    notifier?.shutdown();
    runner.shutdownAll();
    settle?.abort();
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    heartbeatStartedAt = 0;
    if (widgetTimer) {
      clearInterval(widgetTimer);
      widgetTimer = null;
    }
    widgetTui = null;
    widgetUi = null;
  });
  // tool_call 时工具尚未执行，无法判断是否真的读到结论。
  // 子代理 usage 交给 pi 计入会话统计（footer / /session）
  pi.on("tool_result", (event) => {
    if (event.toolName === "read" || event.toolName === "bash") notifier?.markRead(event);
    const ev = event as { toolName?: string; usage?: ToolRes["usage"] };
    if ((ev.toolName === "acp_delegate" || ev.toolName === "acp_delegate_wait" || ev.toolName === "acp_delegate_cancel") && ev.usage) {
      pi.appendUsage?.({ kind: "subagent", note: ev.toolName, usage: ev.usage } as never);
    }
  });
}
