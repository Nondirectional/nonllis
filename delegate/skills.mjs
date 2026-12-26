/** 构建与宿主共用的兼容入口。只在显式调用时读取包内固定章节。 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { roleNames } from "./models.mjs";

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

/** Only transform role references in packaged templates. Preserve journal
 * fields, project rules and user input, which may name other native agents. */
export function ompRoleNames(text) {
  return text.replace(/`([a-z]+)`/g, (match, name) => roleNames.includes(name) ? "`nonllis_" + name + "`" : match);
}

// Both the live state and explicit omp commands must describe the same
// commit gate. A routine self-check cannot authorize a managed commit.
export function ompCommitRule(mode = "review") {
  if (!["review", "on", "off"].includes(mode)) return "暂停提交与收尾，核实派发设置并重启，保留独立评审要求。";
  const evidence = mode === "off"
    ? "在预览中填写 self，附逐行自检通过结论。"
    : "所有档位（包括 trivial 和未命中阈值的 normal）须用原生 task 单独派发只读 nonllis_reviewer，取得对预览补丁的独立评审通过结论。常规自检不能替代。";
  return "omp 每笔正式工作提交都要按 /nonllis-finish 预览并选择性提交。" + evidence + "保留更严格的项目要求。";
}

export function piSource(key) {
  const kind = core[key] ?? aliases[key][2];
  if (kind === "command") return null;
  return kind === "prompt" ? `prompts/nonllis-${key}.md` : `skills/nonllis-${key}/SKILL.md`;
}

/** 宿主、预览与兼容入口共用相同的包内正文和章节边界。 */
export function readEntry(root, host, key, expandAlias = false) {
  if (!entries.includes(key)) throw new Error("Unknown nonllis entry");
  const [target, section] = expandAlias && Object.hasOwn(aliases, key) ? aliases[key] : [key];
  const path = host === "codex" ? `skills/nonllis-${target}/SKILL.md` : piSource(target);
  if (!path) return { target, file: null, body: "" }; // Pi 的 journal 由原生命令处理。
  const file = join(root, path);
  let body = readFileSync(file, "utf8").replaceAll("\r\n", "\n").replace(/^---\n[\s\S]*?\n---\n/, "");
  if (section) {
    const parts = body.split(`\n## ${section}\n`);
    if (parts.length !== 2) throw new Error("Missing nonllis section: " + section);
    body = parts[1].split("\n## ")[0];
  }
  if (!body.trim()) throw new Error("Empty nonllis entry: " + key);
  return { target, section, file, body: body.trim() };
}

/**
 * 只附上插件自有的说明。参数仍在用户消息里，不插入宿主指引，也不用于拼接文件名。
 * 不匹配正文提及、多轮历史或其他命令。缺少资源时兼容入口仍提供相对链接。
 */
export function aliasContext(host, root, prompt, onAlias) {
  if (typeof prompt !== "string") return "";
  const key = host === "codex"
    ? /^\s*\$nonllis:nonllis-([a-z-]+)(?=\s|$)/.exec(prompt)?.[1]
    : prompt.startsWith("<!-- nonllis:status -->") ? "status"
      : /^<skill name="nonllis-([a-z-]+)" location="/.exec(prompt)?.[1];
  if (!Object.hasOwn(aliases, key) || (host === "pi" && key === "journal")) return "";
  try {
    const { target, section, file, body } = readEntry(root, host, key, true);
    const base = body.includes("](") ? `相对链接以 ${dirname(file)} 为准。` : "";
    onAlias?.({ file, section });
    return `本轮仅供对应请求参考（nonllis-${target} / ${section}）。遵守项目约束和当前模式，不授权额外操作。${base}\n${body}`;
  } catch {
    // 未完整安装时不能从项目目录猜测替代资源。
  }
  return "";
}
