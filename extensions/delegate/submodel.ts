/**
 * submodel.ts — /submodel 命令与 subagent_models 工具：按角色切换模型 / 思考等级
 *
 * 只管本扩展（acp-delegate）的子代理角色。target 两组，命令里沿用历史的 `bc:` 前缀：
 *   bc:<role>     写该角色文件的 frontmatter model: / thinking:。角色清单来自 discoverAgents()，
 *                 所以项目级 .pi/agents/ 的自定义角色同样可以配置。下次 acp_delegate 派发即生效。
 *   bc:thinking   批量给全部角色写 thinking:（逐角色覆盖仍用 bc:<role>）
 *
 * model 格式：provider/id（例如 magpie/auto/deepseek-v4.1-flash）；
 * 可写成 provider/id:high，等价于额外传 thinking=high。
 *
 * 只在主会话可用：子代理不改角色配置（它的职责是把活干完），与「禁止嵌套派发」同一口径。
 *
 * 来历：原先是独立扩展 subagent-models（还管 Trellis 的子代理模型），现已并入本扩展，
 * 并且只管本扩展自己的角色。
 */

import { mkdirSync, readFileSync, rmSync, lstatSync } from "node:fs";
import { dirname } from "node:path";

import { Type } from "typebox";
import { writeFileAtomic } from "../nonllis/atomic.ts";
import { defineTool, parseFrontmatter, type ExtensionAPI, type ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

import { discoverAgents, preferencePath, roleFiles, type AgentConfig } from "./agents.ts";
import { policyFlags, builtinPreference, verifyModelFields, editModelFields, isThinkingLevel, parseModelSpec, parseThinkingSpec, THINKING_TEXT, type Change } from "./model-edit.ts";
export { parseModelSpec, parseThinkingSpec, setFrontmatterField, type Change } from "./model-edit.ts";
import { automatic, candidates } from "./auto.ts";
import { isSubagent, THINKING_LEVELS } from "./config.ts";

// ---------------------------------------------------------------------------
// 目标（target）
// ---------------------------------------------------------------------------

/** 批量 thinking 目标的 id。 */
export const THINKING_TARGET_ID = "bc:thinking";

/** `bc:<role>` 的前缀。历史命名（前身方案叫 bc），保留是为了命令习惯不变。 */
export const TARGET_PREFIX = "bc:";

export type Target =
  | { kind: "role"; id: string; short: string; role: string; file: string; supportsThinking: true }
  | { kind: "thinking"; id: typeof THINKING_TARGET_ID; short: typeof THINKING_TARGET_ID; supportsThinking: false };

/**
 * 全部可配置的目标：agents 里的每个角色一个，外加批量 thinking。
 * 调用方传 agents 是为了让"列目标"和"改文件"看到同一份清单（selftest 也借此注入假角色）。
 */
export function buildTargets(agents: AgentConfig[]): Target[] {
  const out: Target[] = [];
  for (const a of agents) {
    out.push({ kind: "role", id: `${TARGET_PREFIX}${a.name}`, short: `${TARGET_PREFIX}${a.name}`, role: a.name, file: preferencePath(a), supportsThinking: true });
  }
  out.push({ kind: "thinking", id: THINKING_TARGET_ID, short: THINKING_TARGET_ID, supportsThinking: false });
  return out;
}

/**
 * 按 id 找目标（大小写不敏感；`bc:reviewer` 与不带前缀的 `reviewer` 都认）。
 * 先按完整 id 精确匹配，再回退到裸角色名：若有人自定义了一个叫 `thinking` 的角色，
 * 裸写 `thinking` 命中的是批量目标 `bc:thinking`，带前缀的 `bc:thinking` 不受影响。
 */
export function findTarget(targets: Target[], id: string): Target | undefined {
  const wanted = id.trim().toLowerCase();
  if (wanted === "all" && targets.some(t => t.id.toLowerCase() === "bc:all")) return undefined;
  if (wanted === "all") return { kind: "role", role: "*", id: "all", short: "all", file: "", supportsThinking: true };
  // 1) 完整 id；2) 去掉 bc: 前缀后的 id（bc:thinking → thinking，让批量目标不会被同名角色抢走）；
  // 3) 裸角色名。前两步只在"非角色目标"上回退，所以自定义角色叫 thinking 时，裸写 thinking 仍命中批量目标。
  return (
    targets.find((t) => t.id.toLowerCase() === wanted) ??
    targets.find((t) => t.kind !== "role" && t.id.toLowerCase() === `${TARGET_PREFIX}${wanted}`) ??
    targets.find((t) => t.kind === "role" && t.role.toLowerCase() === wanted)
  );
}

export type ApplyResult =
  | { ok: true; summary: string; effect: string; warning?: string }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// 读取当前值 / 模型列表
// ---------------------------------------------------------------------------

/** 注册表的最小接口。真实宿主传 ctx.modelRegistry；selftest 传假对象。 */
export interface ModelRegistryLike {
  find(provider: string, id: string): unknown;
  getAvailable(): unknown[];
  getAll(): unknown[];
}

/** 命令与工具的 ctx 里，本模块用得到的那部分。 */
export interface SubmodelCtx {
  cwd: string;
  model?: { provider: string; id: string } | undefined;
  modelRegistry: ModelRegistryLike;
  hasUI: boolean;
}

type ChatModel = { provider: string; id: string; name?: string; type?: string };

function sessionModelRef(ctx: SubmodelCtx): string | undefined {
  return ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
}

function inheritText(ctx: SubmodelCtx): string {
  const ref = sessionModelRef(ctx);
  return `继承主会话${ref ? ` (${ref})` : ""}`;
}

/** 角色当前生效的 model / thinking，取自已解析的 AgentConfig（与派发时读到的值同源）。 */
function describeRole(agent: AgentConfig | undefined, ctx: SubmodelCtx): string {
  if (!agent) return "未找到角色文件";
  const parts = [agent.model ?? `(model 默认 → ${inheritText(ctx)})`];
  if (agent.thinking) parts.push(`thinking=${agent.thinking}`);
  if (agent.model === "auto" || agent.thinking === "auto") {
    parts.push("strategy=" + (agent.auto?.strategy ?? "balanced"), "maxThinking=" + (agent.auto?.maxThinking ?? "未设"));
  }
  for (const key of ["model", "thinking", "strategy", "maxThinking"] as const) {
    const origin = agent.origins?.[key];
    if (origin && origin !== agent.filePath) parts.push(`${key} 由 ${origin} 覆盖`);
  }
  return parts.join(" · ");
}

/** 批量 thinking 的现状：全部角色一致就给一个值，否则逐个列出。 */
export function describeThinkingSummary(agents: AgentConfig[]): string {
  if (agents.length === 0) return "（没有角色）";
  const distinct = new Set(agents.map((a) => a.thinking ?? "(未设)"));
  if (distinct.size === 1) {
    const v = [...distinct][0];
    return v === "(未设)" ? "thinking 未设 → pi 默认" : `thinking=${v}`;
  }
  return agents.map((a) => `${a.name}=${a.thinking ?? "(未设)"}`).join(" · ");
}

/** 配置表：角色一行一个（下一行是文件路径），末尾是批量 thinking 的汇总。 */
export function buildTable(agents: AgentConfig[], ctx: SubmodelCtx): string {
  const lines: string[] = ["子代理模型配置", "", "▸ acp_delegate 角色"];
  for (const a of agents) {
    lines.push(`  ${(TARGET_PREFIX + a.name).padEnd(24)} ${describeRole(a, ctx)}`);
    lines.push(`  ${"".padEnd(24)} ${scope(a)}`);
    const warning = registryWarning(a.model, ctx);
    if (warning) lines.push(`  ⚠ ${warning}`);
  }
  if (agents.some(automatic)) {
    const choices = candidates(() => ctx.modelRegistry.getAvailable());
    lines.push("自动选择候选（selection 须从下列 model / levels 中填具体 model 与 thinkingLevel，不要传 auto；须满足固定项和上限）", JSON.stringify(choices));
  }
  if (agents.length === 0) lines.push("  （没有找到任何角色文件）");
  lines.push(`  ${THINKING_TARGET_ID.padEnd(24)} ${describeThinkingSummary(agents)}`);
  lines.push("", "写入 Pi 角色文件，下次 acp_delegate 派发重读。.nonllis/agents.json 中 Pi 或共享配置优先，本命令不改该文件。");
  lines.push(`修改：/submodel（交互）· /submodel set <${TARGET_PREFIX}role> <provider/id[:thinking]|auto> · /submodel reset <${TARGET_PREFIX}role> [model|thinking]`);
  return lines.join("\n");
}

function listModels(ctx: SubmodelCtx): Array<{ value: string; label: string }> {
  let models: unknown[] = [];
  try {
    models = ctx.modelRegistry.getAvailable() ?? [];
  } catch {
    models = [];
  }
  if (models.length === 0) {
    try {
      models = ctx.modelRegistry.getAll() ?? [];
    } catch {
      models = [];
    }
  }
  const seen = new Set<string>();
  const out: Array<{ value: string; label: string }> = [];
  for (const raw of models) {
    const m = raw as ChatModel;
    if (!m || typeof m.provider !== "string" || typeof m.id !== "string") continue;
    if (m.type !== undefined && m.type !== "chat") continue;
    const value = `${m.provider}/${m.id}`;
    if (seen.has(value)) continue;
    seen.add(value);
    const name = m.name && m.name !== m.id ? ` · ${m.name}` : "";
    out.push({ value, label: `${m.provider}${name}   [${value}]` });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

// ---------------------------------------------------------------------------
// 写入
// ---------------------------------------------------------------------------

/** 对 pi 模型注册表做校验（仅警告，不阻断：可能是刚加的模型还没进注册表）。 */
function registryWarning(model: string | null | undefined, ctx: SubmodelCtx): string | undefined {
  if (!model || model === "auto") return undefined;
  const slash = model.indexOf("/");
  const provider = slash > 0 ? model.slice(0, slash) : "";
  const id = slash > 0 ? model.slice(slash + 1) : "";
  if (!provider || !id) return undefined;
  try {
    if (!ctx.modelRegistry.find(provider, id)) {
      return `模型 ${model} 不在当前 pi 模型注册表中，子进程 pi 可能无法启动，请检查 ~/.pi/agent/models.json / 凭据`;
    }
  } catch {
    return `无法验证模型 ${model} 是否在当前 Pi 注册表中`;
  }
  return undefined;
}

function scope(agent: AgentConfig): string {
  const location = agent.source === "project" ? "项目" : "用户";
  const source = agent.source === "builtin" ? "（当前使用包内模板）" : "";
  return `${location}角色文件 ${preferencePath(agent)}${source}`;
}

interface Edit {
  file: string;
  before?: string;
  after: string;
}

/** 一次性检查整批文件。内置模板只作为初始内容，已有同名文件即使解析失败也不能覆盖。 */
function prepareEdit(role: AgentConfig, change: Change): Edit {
  const file = preferencePath(role);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (role.source === "builtin" ? !!stat : !stat?.isFile()) {
    throw new Error(`角色文件冲突、缺失或非普通文件：${file}`);
  }
  const src = readFileSync(role.filePath, "utf8");
  const { frontmatter } = parseFrontmatter<Record<string, unknown>>(src);
  if (frontmatter.name !== role.name || typeof frontmatter.description !== "string") {
    throw new Error(`角色文件已变更：${role.filePath}`);
  }
  const after = editModelFields(role.source === "builtin" ? builtinPreference(src) : src, frontmatter, change);
  const updated = parseFrontmatter<Record<string, unknown>>(after).frontmatter;
  verifyModelFields(frontmatter, updated, change, file);
  return { file, before: stat ? src : undefined, after };
}

/** 先校验角色与项目配置，再原子替换文件。部分失败时倒序还原，保留并报告并发修改。 */
export function applyChange(agents: AgentConfig[], target: Target | undefined, change: Change, ctx: SubmodelCtx): ApplyResult {
  if (!target) return { ok: false, error: `未知 target。可用：${buildTargets(agents).map((t) => t.id).join(", ")}` };
  if (change.thinking != null && change.thinking !== "auto" && !isThinkingLevel(change.thinking)) {
    return { ok: false, error: `无效 thinking "${change.thinking}"，可选：${THINKING_TEXT}` };
  }
  if (target.kind === "thinking" && (change.thinking === "auto" || change.strategy !== undefined || change.maxThinking !== undefined)) {
    return { ok: false, error: "批量自动配置请明确指定 all，如 /submodel set all thinking auto" };
  }
  if (target.kind === "thinking" && change.model !== undefined) return { ok: false, error: "bc:thinking 只改 thinking" };
  if (change.model === undefined && change.thinking === undefined) return { ok: false, error: "未提供需要修改的字段" };
  if (change.model != null) {
    const parsed = parseModelSpec(change.model, undefined);
    if ("error" in parsed) return { ok: false, error: parsed.error };
  }
  const roles = target.kind === "thinking" || target.id === "all" ? agents : agents.filter(a => a.name === target.role);
  if (!roles.length) return { ok: false, error: "没有可写的角色文件" };
  const written: Edit[] = [];
  try {
    // 交互选择期间配置可能已被修改，不能依赖打开菜单时的快照。
    const fresh = discoverAgents(ctx.cwd);
    const edits = roles.map(role => {
      const current = fresh.find(a => a.name === role.name);
      if (!current || current.filePath !== role.filePath) throw new Error(`角色来源已改变：${role.filePath}`);
      return prepareEdit(role, change);
    });
    for (const edit of edits) {
      if (edit.before === edit.after) continue;
      mkdirSync(dirname(edit.file), { recursive: true });
      writeFileAtomic(edit.file, edit.after);
      written.push(edit);
    }
    const after = discoverAgents(ctx.cwd);
    const lines = roles.map(role => {
      const active = after.find(a => a.name === role.name);
      if (!active || active.filePath !== preferencePath(role)) throw new Error(`无法读回：${preferencePath(role)}`);
      return `bc:${role.name} → ${describeRole(active, ctx)}\n${scope(active)}`;
    });
    return {
      ok: true,
      summary: `${target.short} 已写入 ${written.length} 个角色文件\n${lines.join("\n")}`,
      effect: "下次 acp_delegate 派发即生效；.nonllis/agents.json 中的项目覆盖优先。",
      warning: registryWarning(change.model, ctx),
    };
  } catch (error) {
    const failed: string[] = [];
    for (const { file, before, after } of written.reverse()) {
      try {
        if (readFileSync(file, "utf8") !== after) failed.push(file);
        else if (before === undefined) rmSync(file);
        else writeFileAtomic(file, before);
      } catch { failed.push(file); }
    }
    return { ok: false, error: String(error) + (failed.length ? `；未能恢复：${failed.join("、")}` : "") };
  }
}

/** 可单独清除 model 或 thinking。省略字段时保留旧命令的双字段重置语义。 */
export function resetTarget(agents: AgentConfig[], target: Target | undefined, ctx: SubmodelCtx, field?: string): ApplyResult {
  if (field && field !== "model" && field !== "thinking") return { ok: false, error: "reset 只接受 model 或 thinking" };
  const change = field ? { [field]: null } : target?.kind === "thinking" ? { thinking: null } : { model: null, thinking: null };
  return applyChange(agents, target, change, ctx);
}

export function formatResult(r: ApplyResult): string {
  if (!r.ok) return `❌ ${r.error}`;
  return [`✅ ${r.summary}`, r.effect, r.warning ? `⚠ ${r.warning}` : undefined].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------------------
// 交互流程
// ---------------------------------------------------------------------------

const INHERIT = "⟲ 清除角色文件的 model、thinking 和自动策略（项目覆盖保留）";
const MANUAL = "⌨ 手动输入 provider/id …";
const KEEP = "（保持不变）";
const CLEAR = "（清除）";

async function interactive(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
  const agents = discoverAgents(ctx.cwd);
  if (!ctx.hasUI) {
    pi.sendMessage({ customType: "submodel-status", content: buildTable(agents, ctx), display: true });
    return;
  }

  const targets = buildTargets(agents);
  const byLabel = new Map<string, Target>();
  const items: string[] = [];
  for (const t of targets) {
    const current = t.kind === "thinking" ? describeThinkingSummary(agents) : describeRole(agents.find((a) => a.name === t.role), ctx);
    const dest = t.kind === "role" ? scope(agents.find(a => a.name === t.role)!) : "所有 Pi 角色文件";
    const label = `${t.short.padEnd(24)} ${current} · 写入${dest}`;
    byLabel.set(label, t);
    items.push(label);
  }

  const batch = "all · 全部角色";
  if (findTarget(targets, "all")) items.push(batch);
  const picked = await ctx.ui.select("子代理模型：选择要配置的目标（Esc 取消）", items);
  if (picked === undefined) return;
  const target = picked === batch ? findTarget(targets, "all") : byLabel.get(picked);
  if (!target) return;

  const change: Change = {};
  if (target.kind === "thinking") {
    const v = await ctx.ui.select(`${target.short}：所有 Pi 角色文件的 thinking（项目覆盖保留）`, [CLEAR, ...THINKING_LEVELS]);
    if (v === undefined) return;
    change.thinking = v === CLEAR ? null : v;
  } else {
    const models = listModels(ctx);
    const choice = await ctx.ui.select(`${target.short}：选择模型`, [INHERIT, MANUAL, KEEP, CLEAR, "auto", ...models.map((m) => m.label)]);
    if (choice === undefined) return;
    if (choice === INHERIT) {
      change.model = null;
      change.thinking = null;
    } else if (choice === CLEAR) {
      change.model = null;
    } else if (choice === "auto") {
      change.model = "auto";
    } else if (choice === MANUAL) {
      const v = await ctx.ui.input(`${target.short}：输入模型 provider/id（可带 :thinking 后缀）`, "magpie/auto/deepseek-v4.1-flash:high");
      if (v === undefined) return;
      const spec = parseModelSpec(v, undefined);
      if ("error" in spec) return ctx.ui.notify(`❌ ${spec.error}`, "error");
      Object.assign(change, spec);
    } else if (choice !== KEEP) {
      const hit = models.find((m) => m.label === choice);
      if (!hit) return;
      change.model = hit.value;
    }
    if (choice !== INHERIT) {
      const tv = await ctx.ui.select(`${target.short}：thinking level`, [KEEP, CLEAR, ...THINKING_LEVELS, "auto"]);
      if (tv === undefined) return;
      if (tv !== KEEP) change.thinking = tv === CLEAR ? null : tv;
    }
  }

  if (change.model === "auto" || change.thinking === "auto") {
    const strategy = await ctx.ui.select("自动策略", [KEEP, "balanced", "economy", "quality"]);
    if (!strategy) return;
    const cap = await ctx.ui.select("思考上限", [KEEP, "inherit", ...THINKING_LEVELS]);
    if (!cap) return;
    if (strategy !== KEEP) change.strategy = strategy;
    if (cap !== KEEP) change.maxThinking = cap;
  }
  if (change.model === undefined && change.thinking === undefined) return;
  const affected = target.kind === "thinking" || target.id === "all" ? agents : agents.filter(a => a.name === target.role);
  const preview = affected.map(a => a.name + " · " + preferencePath(a) + "\n当前 " + describeRole(a, ctx));
  const updates = Object.entries(change).map(([key, value]) =>
    key + " → " + (value === null || value === "inherit" && key === "maxThinking" ? "清除" : value));
  if (change.model === null && change.thinking === null) updates.push("自动策略与上限 → 清除");
  const summary = [...updates, "项目覆盖保留，未列字段不变。", ...preview].join("\n");
  if (!await ctx.ui.confirm("确认写入 " + target.short, summary)) return;
  const latest = discoverAgents(ctx.cwd);
  for (const role of affected) {
    const current = latest.find(a => a.name === role.name);
    if (!current || current.filePath !== role.filePath || describeRole(current, ctx) !== describeRole(role, ctx)) {
      return ctx.ui.notify("角色偏好已改变，请重新打开菜单", "warning");
    }
  }
  const result = target.kind === "thinking" && change.thinking === null ? resetTarget(agents, target, ctx) : applyChange(agents, target, change, ctx);
  ctx.ui.notify(formatResult(result), result.ok ? "info" : "error");
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

const USAGE_SET = `用法：/submodel set bc:<role> <provider/id[:thinking]|auto> [thinking] · /submodel set bc:<role> thinking <level> · /submodel set ${THINKING_TARGET_ID} <${THINKING_TEXT}>`;

/** 主会话专用。子进程既不注册模型工具，也不提供配置命令。 */
export function registerSubmodel(pi: ExtensionAPI): void {
  if (isSubagent()) return;

  pi.registerCommand("submodel", {
    description: "查看/修改 acp_delegate 角色使用的模型（无参数进入交互）",
    getArgumentCompletions: (prefix) => {
      const parts = prefix.split(/\s+/);
      if (parts.length <= 1) {
        const hit = ["show", "list", "set", "reset"].filter((s) => s.startsWith(prefix));
        return hit.length ? hit.map((s) => ({ value: s, label: s })) : null;
      }
      if (parts.length === 2 && (parts[0] === "set" || parts[0] === "reset")) {
        const ids = buildTargets(roleFiles(process.cwd())).map((t) => t.id);
        const hit = ids.filter((id) => id.startsWith(parts[1].toLowerCase()));
        return hit.length ? hit.map((id) => ({ value: `${parts[0]} ${id}`, label: id })) : null;
      }
      return null;
    },
    handler: async (args, ctx) => {
      const raw = args.trim();
      // 无参数：交互（TUI/RPC）；没有 UI 的宿主直接把配置表发出来
      if (!raw) return interactive(pi, ctx);

      const agents = discoverAgents(ctx.cwd);
      const targets = buildTargets(agents);
      const [sub, ...rest] = raw.split(/\s+/);
      const targetIds = targets.map((t) => t.id).join(", ");

      if (sub === "show" || sub === "list" || sub === "status") {
        pi.sendMessage({ customType: "submodel-status", content: buildTable(agents, ctx), display: true });
        return;
      }
      if (sub === "set" || sub === "reset") {
        let flags: Change = {};
        try {
          if (sub === "set") flags = policyFlags(rest);
        } catch (error) {
          return ctx.ui.notify((error as Error).message, "warning");
        }
        const [targetId, modelSpec, thinkingArg] = rest;
        if (!targetId) return ctx.ui.notify(sub === "set" ? USAGE_SET : "用法：/submodel reset <target>", "warning");
        const target = findTarget(targets, targetId);
        if (!target) return ctx.ui.notify(`未知 target "${targetId}"。可用：${targetIds}`, "warning");
        if (sub === "reset") {
          if (rest.length > 2) return ctx.ui.notify("用法：/submodel reset <target> [model|thinking]", "warning");
          const r = resetTarget(agents, target, ctx, modelSpec);
          return ctx.ui.notify(formatResult(r), r.ok ? "info" : "error");
        }
        if (!modelSpec) return ctx.ui.notify(USAGE_SET, "warning");
        if (rest.length > (target.kind === "thinking" ? 2 : 3)) return ctx.ui.notify(USAGE_SET, "warning");
        const spec = target.kind === "thinking" ? parseThinkingSpec(modelSpec)
          : modelSpec === "thinking" ? parseThinkingSpec(thinkingArg) : parseModelSpec(modelSpec, thinkingArg);
        if ("error" in spec) return ctx.ui.notify(`❌ ${spec.error}`, "error");
        const r = applyChange(agents, target, { ...spec, ...flags }, ctx);
        return ctx.ui.notify(formatResult(r), r.ok ? "info" : "error");
      }
      ctx.ui.notify(`未知子命令 "${sub}"。可用：/submodel · show · set · reset`, "warning");
    },
  });

  pi.registerTool(
    defineTool({
      name: "subagent_models",
      label: "子代理模型配置",
      description:
        `Pi 角色模型。list 查 target。set 支持 all 和 auto，指定 target 和 model(provider/id[:thinking]) 或 thinking，${THINKING_TARGET_ID} 只改 thinking。reset 需 target，可指定 field。先复述目标和动作。仅写 Pi 角色，.nonllis/agents.json 优先且不变。`,
      parameters: Type.Object({
        action: Type.Union([Type.Literal("list"), Type.Literal("set"), Type.Literal("reset")]),
        field: Type.Optional(Type.Union([Type.Literal("model"), Type.Literal("thinking")])),
        target: Type.Optional(Type.String({ description: `${THINKING_TARGET_ID} | bc:<role>，例如 bc:reviewer` })),
        model: Type.Optional(Type.String({ description: "provider/id，例如 magpie/auto/deepseek-v4.1-flash；可带 :level 后缀" })),
        thinking: Type.Optional(Type.String({ description: THINKING_TEXT })),
        strategy: Type.Optional(Type.String({ description: "economy | balanced | quality" })),
        maxThinking: Type.Optional(Type.String({ description: "思考上限，inherit 清除" })),
      }),
      async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
        const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], details: { action: params.action, target: params.target } });
        const sctx: SubmodelCtx = { cwd: ctx.cwd, model: ctx.model, modelRegistry: ctx.modelRegistry, hasUI: ctx.hasUI };
        const agents = discoverAgents(ctx.cwd);
        if (params.action === "list") return text(buildTable(agents, sctx));

        const targets = buildTargets(agents);
        if (!params.target) return text(`需要 target。可用：${targets.map((t) => t.id).join(", ")}`);
        const target = findTarget(targets, params.target);
        if (!target) return text(`未知 target "${params.target}"。可用：${targets.map((t) => t.id).join(", ")}`);
        if (params.action === "reset") return text(formatResult(resetTarget(agents, target, sctx, params.field)));

        const spec =
          target.kind === "thinking"
            ? parseThinkingSpec(params.thinking ?? params.model)
            : params.model
              ? parseModelSpec(params.model, params.thinking)
              : parseThinkingSpec(params.thinking);
        if ("error" in spec) return text(`❌ ${spec.error}`);
        return text(formatResult(applyChange(agents, target, { ...spec, strategy: params.strategy, maxThinking: params.maxThinking }, sctx)));
      },
    }),
  );
}
