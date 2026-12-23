/** Codex 会累积 Hook 上下文，完整指引随会话启动或首次初始化提供，普通轮次只刷新状态。 */
import { dispatchPolicy, roleGuidelines } from "../delegate/guidance.ts";

export const enabledNotice = "Delegation: on. 本次设置覆盖旧会话中的 nonllis 单模型模式。";

export const codexDispatch = [
  enabledNotice,
  dispatchPolicy,
  ...roleGuidelines("acp_"),
  "用原生子线程，支持时 fork_context=false。记录分工，补充发原线程，评审另开新线程。见 $acp-delegate。",
].join("\n");
