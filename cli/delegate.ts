/** 预检所有目标，避免第二个宿主配置异常时只切换一端。 */
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { disabledMarker, hasMarker, markerPath, modeFromHome, reviewMarker, reviewMarkerPath,
  type DelegateHost, type DelegateState } from "../delegate/toggle.ts";
import { modelHome, sameHostDirectory } from "./home.ts";

function markerFor(home: string, mode: DelegateState) {
  if (mode === "on") return null;
  return mode === "off"
    ? { path: markerPath(home), content: disabledMarker }
    : { path: reviewMarkerPath(home), content: reviewMarker };
}

function matches(marker: { path: string; content: string }) {
  try { return hasMarker(marker.path, marker.content); }
  catch { return false; }
}

/** 独占创建后用路径读回，再允许删旧标记。部分写入或权限异常时仅清理自己的文件。 */
function createMarker(marker: { path: string; content: string }) {
  const fd = openSync(marker.path, "wx", 0o600);
  let own;
  try {
    try {
      own = fstatSync(fd);
      writeFileSync(fd, marker.content);
    } finally {
      closeSync(fd);
    }
    if (!hasMarker(marker.path, marker.content)) throw new Error("设置读回失败 " + marker.path);
  } catch (error) {
    const current = lstatSync(marker.path, { throwIfNoEntry: false });
    if (own && current?.dev === own.dev && current.ino === own.ino && current.nlink === 1) unlinkSync(marker.path);
    throw error;
  }
}

/** 先独占新标记，再删旧标记。中断时至多出现冲突，避免两者都缺失而意外开启日常派发。 */
function change(home: string, before: DelegateState, after: DelegateState) {
  if (modeFromHome(home) !== before) throw new Error("派发设置在切换期间发生变化，拒绝覆盖 " + home);
  const old = markerFor(home, before);
  const next = markerFor(home, after);
  if (next) {
    mkdirSync(home, { recursive: true });
    createMarker(next);
  }
  if (!old) return;
  try {
    if (!matches(old)) throw new Error("设置读回失败 " + old.path);
    unlinkSync(old.path);
  } catch (error) {
    if (next) {
      if (!matches(old)) throw new Error("外部已修改旧标记，未自动撤销 " + next.path);
      if (!matches(next)) throw new Error("外部已修改新建标记，未自动撤销 " + next.path);
      unlinkSync(next.path);
    }
    throw error;
  }
}

export function setDelegation(action: "on" | "off" | "review" | "status", target: DelegateHost | "all", root: string, env: NodeJS.ProcessEnv) {
  if (!env) throw new Error("缺少宿主环境");
  if (action !== "status" && sameHostDirectory(env, [markerPath, reviewMarkerPath])) {
    throw new Error("Codex 与 Pi 的用户目录相同，无法独立设置派发，请分别指定目录。");
  }
  const hosts: DelegateHost[] = target === "all" ? ["codex", "pi"] : [target];
  const entries = hosts.map(host => {
    const home = modelHome(host, process.cwd(), env);
    if (home === resolve(root) || home.startsWith(resolve(root) + sep)) {
      throw new Error("全局配置目录不能位于发行包内");
    }
    return { host, home, before: modeFromHome(home) };
  });
  if (action !== "status") {
    const changed = [];
    try {
      for (const entry of entries) {
        if (entry.before === action) continue;
        change(entry.home, entry.before, action);
        changed.push(entry);
        if (modeFromHome(entry.home) !== action) throw new Error("设置读回失败 " + entry.home);
      }
    } catch (error) {
      const failures = [String(error)];
      for (const entry of changed.reverse()) {
        try {
          if (modeFromHome(entry.home) === entry.before) continue;
          change(entry.home, action, entry.before);
          if (modeFromHome(entry.home) !== entry.before) throw new Error("设置读回失败 " + entry.home);
        } catch (cause) { failures.push(entry.host + " 回滚失败 " + String(cause)); }
      }
      for (const { host, home } of entries) {
        try { failures.push(host + " " + modeFromHome(home)); }
        catch { failures.push(host + " 状态未知"); }
      }
      throw new Error(failures.join("\n"));
    }
  }
  const lines = entries.map(({ host, before }) => host + " " + (action === "status" ? before : action));
  if (action !== "status") lines.push("请重新启动宿主并新开会话。");
  return lines.join("\n");
}
