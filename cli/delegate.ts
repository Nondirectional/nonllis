/** 预检所有目标，避免第二个宿主配置异常时只切换一端。 */
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { disabledMarker, isDisabled, markerPath, type DelegateHost } from "../delegate/toggle.ts";
import { modelHome, sameHostDirectory } from "./home.ts";

function change(path: string, off: boolean) {
  if (off) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, disabledMarker, { flag: "wx", mode: 0o600 });
  } else if (isDisabled(path)) {
    unlinkSync(path);
  }
}

export function setDelegation(action: "on" | "off" | "status", target: DelegateHost | "all", root: string, env: NodeJS.ProcessEnv) {
  if (!env) throw new Error("缺少宿主环境");
  if (action !== "status" && sameHostDirectory(env)) {
    throw new Error("Codex 与 Pi 的用户目录相同，无法独立设置派发，请分别指定目录。");
  }
  const hosts: DelegateHost[] = target === "all" ? ["codex", "pi"] : [target];
  const entries = hosts.map(host => {
    const home = modelHome(host, process.cwd(), env);
    if (home === resolve(root) || home.startsWith(resolve(root) + sep)) {
      throw new Error("全局配置目录不能位于发行包内");
    }
    const path = markerPath(home);
    return { host, path, before: isDisabled(path) };
  });
  if (action !== "status") {
    const off = action === "off";
    const changed = [];
    try {
      for (const entry of entries) {
        if (entry.before === off) continue;
        change(entry.path, off);
        changed.push(entry);
        if (isDisabled(entry.path) !== off) throw new Error("设置读回失败 " + entry.path);
      }
    } catch (error) {
      const failures = [String(error)];
      for (const entry of changed.reverse()) {
        try { change(entry.path, entry.before); }
        catch (cause) { failures.push(entry.host + " 回滚失败 " + String(cause)); }
      }
      for (const { host, path } of entries) {
        try { failures.push(host + (isDisabled(path) ? " off" : " on")); }
        catch { failures.push(host + " 状态未知"); }
      }
      throw new Error(failures.join("\n"));
    }
  }
  const lines = entries.map(({ host, before }) => host + " " + (action === "status" ? before ? "off" : "on" : action));
  if (action !== "status") lines.push("请重新启动宿主并新开会话。");
  return lines.join("\n");
}
