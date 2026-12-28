import { getSupportedThinkingLevels, type Api, type Model } from "@earendil-works/pi-ai";
import type { RolePreferences } from "../../delegate/models.mjs";
import { normalizeThinking, resolveRunModel, splitModelSpec, THINKING_LEVELS } from "./config.ts";

export interface Selection {
  model?: string;
  thinkingLevel?: string;
  reason: string;
}

export function automatic(role: RolePreferences) {
  return role.model === "auto" || role.thinking === "auto";
}

export function candidates(getAvailable: () => unknown[]) {
  try {
    return (getAvailable() as Model<Api>[]).filter(m => m.provider && m.id && typeof m.reasoning === "boolean")
      .map(m => ({
        model: m.provider + "/" + m.id, levels: getSupportedThinkingLevels(m),
        context: m.contextWindow, inputCost: m.cost?.input, outputCost: m.cost?.output,
      }));
  } catch {
    return [];
  }
}

/** model / thinkingLevel 保留给用户单次指定。主会话选择只能填充自动项。 */
export function chooseRun(role: RolePreferences, input: { model?: string; thinkingLevel?: string; selection?: Selection },
  parent: string | undefined, available: ReturnType<typeof candidates>, inherited?: (model: string) => string | undefined) {
  const specified = splitModelSpec(input.model);
  const choice = input.selection;
  const effort = input.thinkingLevel ?? specified.thinking;
  // auto 只是角色偏好的保留值：selection 必须由主会话填候选里的具体值，不能把 auto 当占位符传下去。
  if (specified.model === "auto" || choice?.model === "auto") {
    throw new Error("auto 是角色偏好保留值，selection 不接受 auto 字面量，请先用 subagent_models list 查询候选并填具体 model 与 thinkingLevel");
  }
  if (!automatic(role)) {
    if (choice) throw new Error("当前角色未开启自动选择");
    return { spec: resolveRunModel(input, role, parent), report: "" };
  }
  const autoModel = role.model === "auto" && !specified.model;
  const autoLevel = role.thinking === "auto" && !effort;
  if ((!autoModel && choice?.model !== undefined) || (!autoLevel && choice?.thinkingLevel !== undefined)) {
    throw new Error("自动选择不能覆盖固定、继承或单次指定字段");
  }
  const cap = normalizeThinking(role.auto?.maxThinking);
  const strategy = role.auto?.strategy ?? "balanced";
  const model = specified.model ?? (autoModel ? choice?.model : role.model ?? parent);
  const level = effort ?? (autoLevel ? choice?.thinkingLevel : role.thinking);
  const thinking = normalizeThinking(level);
  const effective = level === undefined && model ? normalizeThinking(inherited?.(model)) : thinking;
  if (level === undefined && !autoLevel && !effective) throw new Error("无法核实 Pi 继承等级，停止派发");
  if (level !== undefined && !thinking) throw new Error("非法思考等级");
  if (cap && (!effective || THINKING_LEVELS.indexOf(effective) > THINKING_LEVELS.indexOf(cap))) {
    throw new Error("无法保证思考上限 " + cap);
  }
  let reason = choice?.reason.trim() || "单次指定";
  if (!available.length) {
    if (cap || !autoModel || !autoLevel || !parent) throw new Error("无实时清单，无法核实固定项或上限，停止派发");
    reason = "无实时清单，回退父模型和 Pi 默认等级";
    return { spec: { model: parent }, report: describe(parent, undefined) };
  }
  const missing = [
    autoModel && !choice?.model ? "selection.model" : "",
    autoLevel && !choice?.thinkingLevel ? "selection.thinkingLevel" : "",
  ].filter(Boolean);
  if (missing.length) {
    throw new Error("请先用 subagent_models list 查询候选，在 " + missing.join(" 与 ") + " 中填写具体值");
  }
  if ((autoModel || autoLevel) && !choice?.reason.trim()) {
    throw new Error("请先用 subagent_models list 查询候选，在 selection 中提交具体值与简短理由");
  }
  const candidate = available.find(c => c.model === model);
  if (model && splitModelSpec(model).thinking) throw new Error("模型 ID 与等级后缀冲突");
  if (!candidate || (autoLevel && !thinking) || (effective && !candidate.levels.includes(effective))) {
    throw new Error("模型或等级不在可用组合中，请检查 subagent_models list");
  }
  return { spec: { model, thinking }, report: describe(candidate.model, effective) };

  function describe(id: string, selected?: string) {
    return `请求 ${specified.model ?? role.model ?? "继承"}/${effort ?? role.thinking ?? "继承"}，策略 ${strategy}，选择 ${id}/${selected ?? "Pi 默认"}，${reason}。宿主实际值未确认。\n`;
  }
}
