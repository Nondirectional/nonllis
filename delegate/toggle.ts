/** 宿主和 CLI 共用一个用户级标记。只有明确关闭才改变评审要求。 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { modelHome } from "../cli/home.ts";

export type DelegateHost = "codex" | "pi";
export const disabledMarker = "nonllis delegate off\n";
export const markerPath = (home: string) => join(home, "nonllis-delegate.disabled");

export function isDisabled(path: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== disabledMarker.length ||
      readFileSync(path, "utf8") !== disabledMarker) {
    throw new Error("无法识别派发设置，请检查 " + path);
  }
  return true;
}

export type DelegateMode = "on" | "off" | { warning: string };

export function delegateMode(host: DelegateHost, env = process.env): DelegateMode {
  try {
    return isDisabled(markerPath(modelHome(host, process.cwd(), env))) ? "off" : "on";
  } catch (error) {
    return { warning: error instanceof Error ? error.message : String(error) };
  }
}

export function modeNotice(mode: DelegateMode): string {
  if (mode === "on") return "";
  if (mode === "off") return "Delegation: off. 当前设置覆盖此前的 nonllis 调度规则。仅用主模型，保留审批要求。所有档位逐行自检并完整验证，通过后可按授权提交和收尾，日志记录自检。";
  return "[nonllis-warning] " + mode.warning + "。暂停派发，保留原有独立评审要求，修复设置后重启。";
}
