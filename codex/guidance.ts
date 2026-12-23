/** Codex 会累积 Hook 上下文，完整指引随会话启动或首次初始化提供，普通轮次只刷新状态。 */
import { modeNotice, type DelegateMode } from "../delegate/toggle.ts";
import { dispatchPolicy, roleGuidelines } from "../delegate/guidance.ts";

export const enabledNotice = "Delegation: on. 本次设置覆盖旧会话中的 nonllis 调度规则。";

export const codexDispatch = [
  enabledNotice,
  dispatchPolicy,
  ...roleGuidelines("acp_"),
  "用原生子线程，支持时 fork_context=false。记录分工，补充发原线程，评审另开新线程。见 $acp-delegate。",
].join("\n");

export const codexReview = "仅用独立只读 acp_reviewer，新开原生线程，支持时 fork_context=false。禁止子代理再派发。保留原生宿主能力，生命周期由主会话管理。见 $acp-delegate。";

export const skillMapping = "Map /nonllis-* references to $nonllis:nonllis-* skills.";
export const mapping = skillMapping + " Use Codex agents for host-specific delegation. Keep lifecycle tools in the main thread. If required independent review is unavailable, report it as pending.";

/** 复用同一份启动与首次初始化指引，确保历史状态不会重新启用可选派发。 */
export function codexNotice(mode: DelegateMode): string {
  const notice = modeNotice(mode);
  return mode === "review" ? `${notice}\n${codexReview}` : notice;
}
