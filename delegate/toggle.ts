/** 宿主和 CLI 共用分宿主的用户级设置。只有明确关闭才改变评审要求。 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { modelHome } from "../cli/home.ts";

export type DelegateHost = "codex" | "pi";
export type DelegateState = "on" | "review" | "off";
export const workflowMarker = "nonllis workflow off\n";
export const workflowMarkerPath = (home: string) => join(home, "nonllis-workflow.disabled");
export const disabledMarker = "nonllis delegate off\n";
export const reviewMarker = "nonllis delegate review\n";
export const markerPath = (home: string) => join(home, "nonllis-delegate.disabled");
export const reviewMarkerPath = (home: string) => join(home, "nonllis-delegate.review");

export function hasMarker(path: string, expected: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== expected.length ||
      readFileSync(path, "utf8") !== expected) {
    throw new Error("无法识别" + (expected === workflowMarker ? "工作流" : "派发") + "设置，请检查 " + path);
  }
  return true;
}

export function isDisabled(path: string): boolean {
  return hasMarker(path, disabledMarker);
}

/** 两个标记共存时无法判定用户意图，由调用方告警并保留必需评审。 */
export function modeFromHome(home: string): DelegateState {
  const disabled = markerPath(home);
  const reviewing = reviewMarkerPath(home);
  // 从同一份目录清单判定两者是否缺失。逐个探测可能跨越一次切换及其回滚，误判为 on。
  let files: string[];
  try {
    // 不区分大小写的卷会保留原始拼写。先统一比较，再用标准路径核实内容和文件身份。
    files = readdirSync(home).map(name => name.toLowerCase());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "on";
    throw error;
  }
  // 区分大小写的卷允许同一标记出现多个拼写。保留重复项，在写入前一并拒绝。
  const offName = basename(disabled);
  const reviewName = basename(reviewing);
  const markers = files.filter(name => name === offName || name === reviewName);
  if (markers.length > 1) throw new Error("无法识别派发设置，两个标记冲突，请检查 " + disabled + " 与 " + reviewing + " 的所有大小写形式");
  const off = markers[0] === offName;
  const review = markers[0] === reviewName;
  if ((off && !isDisabled(disabled)) || (review && !hasMarker(reviewing, reviewMarker))) {
    throw new Error("读取期间派发设置发生变化，请重新查询 " + home);
  }
  return off ? "off" : review ? "review" : "on";
}

export type DelegateMode = DelegateState | { warning: string };

export function delegateMode(host: DelegateHost, env = process.env): DelegateMode {
  try {
    return modeFromHome(modelHome(host, process.cwd(), env));
  } catch (error) {
    return { warning: error instanceof Error ? error.message : String(error) };
  }
}

/** 旧实例的角色和审批指引不可热切换。配置损坏也不能沿用旧权限。 */
export function delegationChanged(initial: DelegateMode, current: DelegateMode): boolean {
  if (typeof initial === "object" && typeof current === "object") return initial.warning !== current.warning;
  return initial !== current;
}

export const staleDelegation = "派发设置已变化或无法核实，暂停派发和流程写入，请检查设置并重启宿主。";

export function modeNotice(mode: DelegateMode, reviewer: "reviewer" | "nonllis_reviewer" | "acp_reviewer" = "reviewer"): string {
  if (mode === "on") return "";
  if (mode === "off") return "Delegation: off. 当前设置覆盖此前的 nonllis 调度规则。仅用主模型，保留审批要求。所有档位逐行自检并完整验证，仅在获准收尾并归档后记自检日志。";
  if (mode === "review") return `Delegation: review. 覆盖旧 nonllis 调度规则。主会话独立调研、规划、实现和验证，仅派发必需评审。达到门槛必须独立只读 ${reviewer} 评审，失败、缺失或证据失效阻止提交与收尾。修复后复验、独立复审，禁止自检替代。保留显式用户指令、项目约束和宿主权限。项目规则与当前模式冲突时明确报告，保留必需评审门槛。`;
  return "[nonllis-warning] " + mode.warning + "。暂停派发，保留原有独立评审要求，修复设置后重启。";
}

export type WorkflowMode = "on" | "off" | { warning: string };

/** 只接受本工具生成的标记。即使在区分大小写的卷上也拒绝多种拼写共存。 */
export function workflowFromHome(home: string): "on" | "off" {
  const path = workflowMarkerPath(home);
  let names: string[];
  try {
    names = readdirSync(home).filter(n => n.toLowerCase() === basename(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "on";
    throw error;
  }
  if (!names.length) return "on";
  if (names.length !== 1 || !hasMarker(path, workflowMarker)) {
    throw new Error("工作流标记冲突或已变化，请检查 " + path);
  }
  return "off";
}

export function workflowMode(host: DelegateHost, env = process.env): WorkflowMode {
  try {
    return workflowFromHome(modelHome(host, process.cwd(), env));
  } catch (error) {
    return { warning: error instanceof Error ? error.message : String(error) };
  }
}

/** 会话和当前设置都允许时才能写入，避免旧工具表跨越开关切换。 */
export function effectiveWorkflow(initial: WorkflowMode, current: WorkflowMode): WorkflowMode {
  if (typeof current === "object") return current;
  if (typeof initial === "object") return initial;
  return current === initial ? current : { warning: "Workflow 设置已变化，请重新启动宿主并新开会话。" };
}

export const ompEnabled = (home: string) => ({
  path: join(home, "nonllis-omp-delegate.enabled"), content: "nonllis delegate on\n",
});

/** omp 默认只评审。即使宿主共享 agent 目录，也不能读写 Pi 的同名偏好。 */
export function ompSetting(home: string, kind: "workflow" | "delegate") {
  const file = "nonllis-omp-" + kind + ".disabled";
  const path = join(home, file);
  const content = kind === "workflow" ? workflowMarker : disabledMarker;
  const dir = lstatSync(home, { throwIfNoEntry: false });
  if (dir && !dir.isDirectory()) throw new Error("Invalid omp agent directory " + home);
  const on = ompEnabled(home);
  const names = dir ? readdirSync(home).map(n => n.toLowerCase()).filter(n =>
    n === file || (kind === "delegate" && n === basename(on.path))) : [];
  const enabled = names[0] === basename(on.path);
  const marker = enabled ? on : { path, content };
  if (names.length && (names.length !== 1 || !hasMarker(marker.path, marker.content))) {
    throw new Error("Invalid omp setting " + marker.path);
  }
  const disabled = names.length > 0 && !enabled;
  const mode: DelegateState = disabled ? "off" : enabled || kind === "workflow" ? "on" : "review";
  return { path, content, disabled, mode };
}
