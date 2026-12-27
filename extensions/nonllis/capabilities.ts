/** 两端共享能力摘要和恢复指引。用户设置不写入项目，项目里的任务和规则也不会因切换而失效。 */
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DelegateHost, DelegateMode, WorkflowMode } from "../../delegate/toggle.ts";
import { PENDING } from "./close-files.ts";
import type { Workspace } from "./workspace.ts";

export type Capabilities = { host: DelegateHost | "omp"; workflow: WorkflowMode; delegation: DelegateMode };

function source(mode: DelegateMode): string {
  return typeof mode === "object" ? "blocked" : mode + (mode === "on" ? " (default)" : " (user)");
}

/** 成员标识可能与实际路径不同，未配置客户线时也需要给出两者的对应关系。 */
export function memberPaths(ws: Workspace): string {
  if (!ws.repos?.length) return "";
  const paths = ws.repos.map(repo => repo.id + "=" + repo.root + (repo.fallback ? " (main checkout fallback)" : ""));
  return "Member paths: " + paths.join(", ").replace(/[\x00-\x1f\u2028\u2029]/g, "?");
}

/** 仅在启动和显式查询展示设置来源，项目规则按当次检出解析。 */
export function capabilitySummary(ws: Workspace, caps: Capabilities): string {
  const rules = ["workflow.md", "workflow.local.md"].filter(file => existsSync(join(ws.checkoutRoot, ".nonllis", file)));
  const delegation = caps.host === "omp" && caps.delegation === "on" ? "on (user)" :
    caps.host === "omp" && caps.delegation === "review" ? "review" : source(caps.delegation);
  return `Core: ${ws.checkoutRoot.replace(/[\x00-\x1f\u2028\u2029]/g, "?")} | ${caps.host} Workflow ${source(caps.workflow)} | Delegate ${delegation}` +
    (rules.length ? " | Project: " + rules.join(", ") : "");
}

/** 关闭工作流仅影响内置流程。恢复记录即使损坏也要保留，禁止开启新的收尾。 */
export function recoveryWarning(ws: Workspace): string {
  const warnings: string[] = [];
  try {
    if (lstatSync(join(ws.repoRoot, PENDING), { throwIfNoEntry: false })) {
      warnings.push("Pending close: " + PENDING + "。保留现场，恢复 Workflow 后回主检出按原证据重试 close。");
    }
    const agents = join(ws.checkoutRoot, "AGENTS.md");
    const file = lstatSync(agents, { throwIfNoEntry: false });
    if (file && (!file.isFile() || file.size > 1024 * 1024 ||
        /^- Tasks: .* — create via nonllis_task before modifying files/m.test(readFileSync(agents, "utf8")))) {
      warnings.push("AGENTS.md 可能强制要求先建任务。核实规则，冲突时停止改动并恢复 Workflow。");
    }
  } catch {
    warnings.push("无法核实收尾或 AGENTS.md，请先检查权限，暂停改动。");
  }
  return warnings.join("\n");
}

/** 也用于项目外的显式旧技能，防止在未初始化目录自动运行 init。 */
export function coreNotice({ host, workflow }: Capabilities): string {
  if (workflow === "on") return "";
  const reason = typeof workflow === "object" ? "[nonllis-warning] " + workflow.warning + " 修复设置后重启。" : "";
  const boundary = "即使获准提交，仍禁止代写 .nonllis/ 任务、归档和日志。";
  if (host === "omp") return `Workflow: off. ${reason}nonllis 只读，仅可查询状态。保留项目规则和审批评审，冲突时停止改动。${boundary}检查当前 omp profile 的工作流设置并重启。`;
  return `Workflow: off. ${reason}nonllis 只读，可用 nonllis_task status 加 name 定位。跳过内置流程，不加载写入章节。保留项目规则与审批评审，冲突或已有任务时停止相关改动。${boundary}恢复用 nonllis workflow on ${host} 并新开会话。`;
}
