/** 独立 CLI 只枚举用户角色和随包模板。宿主的 discoverAgents 会按 cwd 加载项目覆盖。 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { roleNames, validateAuto, type RolePreferences } from "../delegate/models.mjs";
import { normalizeThinking, splitModelSpec, THINKING_LEVELS } from "../extensions/delegate/config.ts";
import { policyFlags, builtinPreference, verifyModelFields, editModelFields, parseModelSpec, parseThinkingSpec, splitFrontmatter, type Change } from "../extensions/delegate/model-edit.ts";

type Edit = { path: string; before: string | null; after: string };
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function fields(src: string, path: string) {
  const header = splitFrontmatter(src);
  let data;
  try {
    data = parse(header.lines.join("\n"));
  } catch {
    throw new Error("无法解析 Pi 角色文件 " + path);
  }
  if (!header.has || typeof data?.name !== "string" || typeof data.description !== "string" ||
      (data.model !== undefined && typeof data.model !== "string") ||
      (data.thinking !== undefined && data.thinking !== "auto" && !normalizeThinking(data.thinking))) {
    throw new Error("Pi 角色字段无效 " + path);
  }
  if (data.auto !== undefined) validateAuto(data.auto, THINKING_LEVELS);
  return data as RolePreferences & { name: string };
}

function snapshot(root: string, home: string) {
  const dir = join(home, "agents");
  for (const path of [home, dir]) {
    const info = stat(path);
    if (info && !info.isDirectory()) throw new Error("拒绝链接或非目录 " + path);
  }
  // Pi 以 frontmatter.name 识别角色。按文件名写入会意外覆盖用户的其他角色。
  const users = new Map<string, string>();
  for (const entry of stat(dir) ? readdirSync(dir) : []) {
    if (!entry.endsWith(".md")) continue;
    const path = join(dir, entry);
    if (!stat(path)?.isFile()) throw new Error("拒绝链接或非普通文件 " + path);
    const src = readFileSync(path, "utf8");
    if (!splitFrontmatter(src).has && !roleNames.includes(entry.slice(0, -3))) continue;
    const name = fields(src, path).name.trim().toLowerCase();
    if (!roleNames.includes(name)) continue;
    if (users.has(name)) throw new Error("用户角色重名 " + name);
    users.set(name, path);
  }
  return roleNames.map(name => {
    const user = users.get(name);
    const path = user ?? join(dir, name + ".md");
    if (!user && stat(path)) throw new Error("用户角色文件冲突 " + path);
    const src = readFileSync(user ?? join(root, "agents", name + ".md"), "utf8");
    const data = fields(src, path);
    if (data.name.trim().toLowerCase() !== name) throw new Error("角色文件已改变 " + path);
    return { name, path, src, data, before: user ? src : null };
  });
}

function describe(data: RolePreferences) {
  const spec = splitModelSpec(data.model);
  return [spec.model ?? "继承", data.thinking ?? spec.thinking ?? "继承"].join(" / ") +
    (data.model === "auto" || data.thinking === "auto" ? " strategy=" + (data.auto?.strategy ?? "balanced") + " maxThinking=" + (data.auto?.maxThinking ?? "未设") : "");
}

function parseChange([action, , value, level]: string[]): Change {
  if (action === "reset") return value ? { [value]: null } : { model: null, thinking: null };
  const change = action === "thinking" ? parseThinkingSpec(value) : parseModelSpec(value, level);
  if ("error" in change) throw new Error(change.error);
  if (change.model && /[\x00-\x1f\x7f]/.test(change.model)) throw new Error("模型 ID 含控制字符");
  return change;
}

/** 列表、预览和提交使用相同的初始快照，避免确认期间覆盖外部修改。 */
export function piModels(root: string, home: string, commit: (files: Edit[]) => void) {
  const initial = snapshot(root, home);
  return {
    levels: THINKING_LEVELS,
    current: Object.fromEntries(initial.map(({ name, data }) => [name, splitModelSpec(data.model).model])),
    list() {
      for (const role of initial) {
        console.log(role.name, describe(role.data), role.before === null ? "内置模板，写入" : "用户角色", role.path);
      }
    },
    change(args: string[], dryRun: boolean) {
      const positional = [...args];
      const change = { ...policyFlags(positional), ...parseChange(positional) };
      const fresh = snapshot(root, home);
      const edits: Edit[] = [];
      for (const [index, role] of initial.entries()) {
        if (args[1] !== "all" && args[1] !== role.name) continue;
        const { name, path, before, src, data } = role;
        if (fresh[index].path !== path || fresh[index].before !== before || fresh[index].src !== src) {
          throw new Error("角色已改变，请重新打开菜单 " + path);
        }
        const after = editModelFields(src, data, change);
        const next = fields(after, path);
        verifyModelFields(data, next, change, path);
        console.log(name, describe(data), "→", describe(next), path);
        if (src !== after) edits.push({ path, before, after: before === null ? builtinPreference(after) : after });
      }
      if (dryRun) return console.log("仅预览，未写入文件。");
      commit(edits);
      console.log("已更新", edits.length, "个 Pi 角色，下次派发生效。");
    },
  };
}
