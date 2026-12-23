/** Codex 会累积 Hook 上下文，完整指引随会话启动或首次初始化提供，普通轮次只刷新状态。 */
import { dispatchPolicy, roleGuidelines } from "../delegate/guidance.ts";

export const enabledNotice = "Delegation: on. 本次设置覆盖旧会话中的 nonllis 单模型模式。";

export const codexDispatch = [
  enabledNotice,
  dispatchPolicy,
  ...roleGuidelines("acp_"),
  "派发时使用 Codex 原生子线程，支持时关闭历史复制。详细步骤见 $acp-delegate。记录分工与线程的对应关系，补充信息优先发回原线程，独立评审使用全新上下文。",
].join("\n");
