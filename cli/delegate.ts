/** 预检所有目标，避免第二个宿主配置异常时只切换一端。 */
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { ompEnabled, ompSetting, disabledMarker, hasMarker, markerPath, modeFromHome, reviewMarker, reviewMarkerPath,
  workflowMarker, workflowMarkerPath, workflowFromHome, type DelegateHost, type DelegateState } from "../delegate/toggle.ts";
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

const delegation = { label: "派发", read: modeFromHome, marker: markerFor };
const workflow = {
  label: "工作流", read: workflowFromHome,
  marker: (home: string, mode: DelegateState) => mode === "on" ? null : { path: workflowMarkerPath(home), content: workflowMarker },
};

/** 先独占新标记，再删旧标记。中断时至多出现冲突，避免两者都缺失而意外开启日常派发。 */
function change(setting: typeof delegation, home: string, before: DelegateState, after: DelegateState) {
  if (setting.read(home) !== before) throw new Error(setting.label + "设置在切换期间发生变化，拒绝覆盖 " + home);
  const old = setting.marker(home, before);
  const next = setting.marker(home, after);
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
  return configure(delegation, action, target, root, env);
}

export function setWorkflow(action: "on" | "off" | "status", target: DelegateHost | "all", root: string, env: NodeJS.ProcessEnv) {
  return configure(workflow, action, target, root, env);
}

function configure(setting: typeof delegation, action: DelegateState | "status", target: DelegateHost | "all", root: string, env: NodeJS.ProcessEnv) {
  if (!env) throw new Error("缺少宿主环境");
  if (action !== "status" && sameHostDirectory(env, [markerPath, reviewMarkerPath, workflowMarkerPath])) {
    throw new Error("Codex 与 Pi 的用户目录相同，无法独立设置" + setting.label + "，请分别指定目录。");
  }
  const hosts: DelegateHost[] = target === "all" ? ["codex", "pi"] : [target];
  const entries = hosts.map(host => {
    const home = modelHome(host, process.cwd(), env);
    if (home === resolve(root) || home.startsWith(resolve(root) + sep)) {
      throw new Error("全局配置目录不能位于发行包内");
    }
    return { host, home, before: setting.read(home) };
  });
  if (action !== "status") {
    const changed = [];
    try {
      for (const entry of entries) {
        if (entry.before === action) continue;
        change(setting, entry.home, entry.before, action);
        changed.push(entry);
        if (setting.read(entry.home) !== action) throw new Error("设置读回失败 " + entry.home);
      }
    } catch (error) {
      const failures = [String(error)];
      for (const entry of changed.reverse()) {
        try {
          if (setting.read(entry.home) === entry.before) continue;
          change(setting, entry.home, action, entry.before);
          if (setting.read(entry.home) !== entry.before) throw new Error("设置读回失败 " + entry.home);
        } catch (cause) { failures.push(entry.host + " 回滚失败 " + String(cause)); }
      }
      for (const { host, home } of entries) {
        try { failures.push(host + " " + setting.read(home)); }
        catch { failures.push(host + " 状态未知"); }
      }
      throw new Error(failures.join("\n"));
    }
  }
  const lines = entries.map(({ host, home, before }) => {
    const mode = action === "status" ? before : action;
    const source = mode === "on" ? "默认" : workflowMarkerPath(home);
    return host + " " + mode + (setting === workflow ? " (" + source + ")" : "");
  });
  if (action !== "status") lines.push("请重新启动宿主并新开会话。");
  return lines.join("\n");
}

export function setOmpSetting(home: string, kind: "workflow" | "delegate", action: string) {
  const marker = ompSetting(home, kind);
  const setting = {
    label: "omp " + kind,
    read: (dir: string) => ompSetting(dir, kind).mode,
    marker: (dir: string, mode: DelegateState) => mode === "off" ? marker :
      kind === "delegate" && mode === "on" ? ompEnabled(dir) : null,
  };
  if (action !== "status" && action !== "on" && action !== "off" && !(action === "review" && kind === "delegate")) {
    throw new Error("Invalid omp " + kind + " action");
  }
  if (action !== "status" && action !== marker.mode) change(setting, home, marker.mode, action);
  const current = setting.read(home);
  if (action !== "status" && current !== action) throw new Error("Cannot verify " + marker.path);
  return "omp " + current + " (" + (setting.marker(home, current)?.path ?? "default") + ")" +
    (action === "status" ? "" : " 请重新启动宿主并新开会话。");
}
