/** 主会话一次只加载用户点名的建议。不要把用户正文或项目内容插入系统提示。 */
const advice = {
  fix: "已指定接续任务时先核实并按授权启动。用最小反例复现旧错，沿调用链修根因。同一反例和相邻正常路径都要复验。",
  feature: "规划只给方案。获准开发后接续任务，验证边界与兼容性。若用户暂缓收尾，禁止尝试提交、归档或调用收尾工具。必审任务须取得本次独立通过结论才能提交收尾，失败或证据失效须复验复审。",
  refactor: "先接续已获批的任务，找出调用方并记录可观察行为。用同一输入对照改前改后，检查错误、顺序与副作用。遵守暂缓提交和归档要求。",
  performance: "从入口追到重复操作，说明次数随输入规模如何变化。区分观测和推测。允许实测时用同一负载对照结果与耗时，未测不声称提速。",
  research: "只读追踪真实调用顺序，核对配置生效点、分支和异步边界。用直接证据说明原因，标明仍无法确认的环节。",
  architecture: "核对已有约定与授权。要求互斥时指出冲突和可行取舍。只有缺少影响方案的决定时才追问。条件已足就直接给出方案和验证方法。规划阶段不实施。",
  review: "只读核对当前改动与调用方，按验收条件确认验证证据仍适用。报告缺陷时给出位置、触发条件和影响。无缺陷不凑数，说明未验证项。主会话自查不代替必需的独立评审。",
};
export const guideNames = Object.freeze(Object.keys(advice));

// 仅匹配独占首行的标记。引用、正文中的同名词和多重选择不触发。
function selected(prompt) {
  const first = /^\[nonllis:([a-z]+)\][ \t]*\r?\n/.exec(prompt);
  if (!first) return null;
  const rest = prompt.slice(first[0].length).trimStart();
  if (!rest || rest.startsWith("[nonllis:")) return null;
  return guideNames.includes(first[1]) ? first[1] : null;
}

/** 状态构造成功后才启用本轮建议。项目规则和标题也可能引用警告文案，不能扫描整个提示。 */
export function taskGuide(prompt, caps, onGuide) {
  let ready = false;
  return {
    onReady() { ready = true; },
    render(startup = "", budget = Infinity) {
      // 启动段可能因跨检出绑定变化而直接返回警告。只检查宿主生成的段首。
      if (!ready || startup.startsWith("[nonllis-warning]") ||
          typeof prompt !== "string" || !prompt.trim() || caps.workflow !== "on" ||
          !["off", "review", "on"].includes(caps.delegation)) return "";
      const name = selected(prompt);
      if (!name) return "";
      const text = "本轮建议（" + name + "），遵守用户指定格式和项目约束，不改变权限或审批评审要求。" + advice[name];
      if (text.length > budget) return "";
      onGuide?.(name);
      return text;
    },
  };
}
