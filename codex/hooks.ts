/** Hook 的返回值作为 developer 消息累积。每轮明确覆盖旧状态，压缩后即使没有新输入也能恢复。 */
import { renderStartup, renderState, type PromptTrace } from "../extensions/nonllis/runtime.ts";
import { coreNotice, type Capabilities } from "../extensions/nonllis/capabilities.ts";
import { aliasContext } from "../delegate/skills.mjs";
import { taskGuide } from "../delegate/guides.mjs";
import { delegateMode, workflowMode } from "../delegate/toggle.ts";
import { codexDispatch, codexNotice, enabledNotice, mapping, skillMapping } from "./guidance.ts";
import { bind, recordTurn, sessionKey, turnId, type Binding, type Host } from "./session.ts";

const latest = "Current nonllis snapshot. Supersedes all earlier task state, including inherited or resumed history.";

function bounded(text: string): string {
  // 避免大量旧窗口或超长项目覆盖文件把当前任务与下一步挤出上下文。
  const trimmed = text.replace(/^Others: .{600,}$/gm, (line) => `${line.slice(0, 580)}… (see nonllis_task list)`);
  if (trimmed.length <= 10000) return trimmed;
  return `${trimmed.slice(0, 8500)}\n[nonllis-warning] Long snapshot. Read the full workflow and project overrides before acting.\n${trimmed.slice(-1200)}`;
}

/** 只构造本次 Hook 的文本。轮次凭据只允许真实主线程在 runHook 中写入。 */
export async function codexContext(
  name: "SessionStart" | "UserPromptSubmit", event: Record<string, unknown>,
  bound: Binding, packageRoot: string, trace: PromptTrace = {},
) {
  const { ws, exec } = bound;
  const { delegation } = bound;
  const caps: Capabilities = { host: "codex", workflow: bound.workflow, delegation };
  const coreOnly = caps.workflow !== "on";
  const notice = [codexNotice(delegation), coreNotice(caps)].filter(Boolean).join("\n");
  if (!ws) {
    // 项目外新会话默认静默。恢复的历史可能仍带有此前的关闭指令。
    const inherited = name === "SessionStart" && ["resume", "compact", "fork"].includes(String(event.source));
    if (!notice && !inherited) return {};
    const outside = inherited && delegation === "on" ? [enabledNotice, notice].filter(Boolean).join("\n") : notice;
    return { hookSpecificOutput: { hookEventName: name, additionalContext: outside } };
  }
  const parts: string[] = notice ? [notice] : [];
  if (name === "SessionStart") {
    if (delegation === "on") parts.push(codexDispatch);
    // 压缩和普通多仓输入还会生成状态段，届时只记录一次实际规则。
    parts.push(await renderStartup(ws, exec, packageRoot, caps, event.source === "compact" ? undefined : trace.source));
  }
  const guide = taskGuide(event.prompt, caps, trace.onGuide);
  let startup: string | undefined;
  if (name === "UserPromptSubmit" || event.source === "compact") {
    parts.push(latest);
    if (name === "UserPromptSubmit" && ws.repos) {
      startup = await renderStartup(ws, exec, packageRoot, caps);
      parts.push(startup);
    }
    parts.push(await renderState(ws, exec, packageRoot, {
      capabilities: caps, source: trace.source, onReady: guide.onReady,
    }));
    if (!coreOnly) parts.push(delegation === "on" ? mapping : skillMapping);
  }
  const snapshot = parts.join("\n");
  const state = bounded(snapshot);
  // 兼容说明不能挤掉当前任务和项目覆盖。预算不足时使用技能内的相对链接。
  let alias: { file: string; section: string } | undefined;
  const operation = !coreOnly && name === "UserPromptSubmit"
    ? aliasContext("codex", packageRoot, event.prompt, value => { alias = value; }) : "";
  const include = !!operation && snapshot.length + operation.length < 10000;
  if (include && alias) trace.onAlias?.(alias);
  const suggestion = !include && name === "UserPromptSubmit" ? guide.render(startup, 9999 - snapshot.length) : "";
  const extra = include ? operation : suggestion;
  const additionalContext = extra ? extra + "\n" + state : state;
  return { hookSpecificOutput: { hookEventName: name, additionalContext } };
}

type HookResult = {
  systemMessage?: string;
  hookSpecificOutput?: { hookEventName: unknown; additionalContext: string };
};

export async function runHook(event: Record<string, unknown>, host: Host): Promise<HookResult> {
  try {
    const name = event.hook_event_name;
    if (name !== "SessionStart" && name !== "UserPromptSubmit") return {};
    // 原生子线程的输入 Hook 与主线程共用 session_id，却有独立的 turn_id。
    // 必须在记录轮次前返回，否则子线程会覆盖主线程的 MCP 校验依据。
    if (event.agent_id != null || event.agent_type != null) return {};
    const key = sessionKey(event.session_id);
    const bound = await bind(event.cwd, key, host.env);
    if (name === "UserPromptSubmit") {
      // 即使没有项目，也要让本轮的显式 init 能验证目标目录。
      recordTurn(host.dataDir, { key, turn: turnId(event.turn_id) }, bound);
    }
    return await codexContext(name, event, bound, host.packageRoot);
  } catch (error) {
    const systemMessage = `nonllis: ${error instanceof Error ? error.message : String(error)}`;
    const delegation = delegateMode("codex", host.env);
    const notice = [codexNotice(delegation), coreNotice({
      host: "codex", workflow: workflowMode("codex", host.env), delegation,
    })].filter(Boolean).join("\n");
    return { systemMessage, hookSpecificOutput: {
      hookEventName: event.hook_event_name,
      additionalContext: `${latest} [nonllis-warning] Cannot verify this workspace. Resolve the warning before editing.${notice ? `\n${notice}` : ""}`,
    } };
  }
}
