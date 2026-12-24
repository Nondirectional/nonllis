/** 构建与宿主共用的兼容入口。只在显式调用时读取包内固定章节。 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// 唯一的入口清单。Pi 的 journal 由扩展直接注册，不能再发同名模板。
export const core = { init: "prompt", start: "prompt", check: "skill", finish: "prompt" };
export const aliases = {
  status: ["start", "status", "prompt"],
  brainstorm: ["start", "plan", "skill"],
  "before-dev": ["check", "prepare", "skill"],
  "update-spec": ["check", "spec", "skill"],
  journal: ["finish", "journal", "command"],
};
export const entries = [...Object.keys(core), ...Object.keys(aliases)];
export function piSource(key) {
  const kind = core[key] ?? aliases[key][2];
  if (kind === "command") return null;
  return kind === "prompt" ? `prompts/nonllis-${key}.md` : `skills/nonllis-${key}/SKILL.md`;
}

/**
 * 只附上插件自有的说明。参数仍在用户消息里，不插入宿主指引，也不用于拼接文件名。
 * 不匹配正文提及、多轮历史或其他命令。缺少资源时兼容入口仍提供相对链接。
 */
export function aliasContext(host, root, prompt) {
  if (typeof prompt !== "string") return "";
  const key = host === "codex"
    ? /^\s*\$nonllis:nonllis-([a-z-]+)(?=\s|$)/.exec(prompt)?.[1]
    : prompt.startsWith("<!-- nonllis:status -->") ? "status"
      : /^<skill name="nonllis-([a-z-]+)" location="/.exec(prompt)?.[1];
  if (!Object.hasOwn(aliases, key) || (host === "pi" && key === "journal")) return "";
  const [target, section] = aliases[key];
  const file = host === "pi" ? piSource(target) : `skills/nonllis-${target}/SKILL.md`;
  try {
    const text = readFileSync(join(root, file), "utf8").replaceAll("\r\n", "\n");
    const parts = text.split(`\n## ${section}\n`);
    if (parts.length !== 2) return "";
    const body = parts[1].split("\n## ")[0].trim();
    if (!body) return "";
    const base = body.includes("](") ? `相对链接以 ${dirname(join(root, file))} 为准。` : "";
    return `本轮仅供对应请求参考（nonllis-${target} / ${section}）。遵守项目约束和当前模式，不授权额外操作。${base}\n${body}`;
  } catch {
    // 未完整安装时不能从项目目录猜测替代资源。
  }
  return "";
}
