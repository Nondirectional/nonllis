/** 明确列出发布文件。源码目录也可能有本机覆盖、备份或未跟踪文件，不能按目录或后缀递归收集。 */
import { copyFileSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { roleNames } from "./models.mjs";

const files = (dir, names, ext) => names.split(" ").map(name => dir + "/" + name + ext);
const skills = "before-dev brainstorm check update-spec";
const commands = "finish init start status";
const plugin = "dist/codex/plugins/nonllis";
export const templates = files("templates", "prd spec-index workspace-index workspace-journal", ".md");
export const skillReferences = [
  "skills/nonllis-before-dev/references/paths.md",
  "skills/nonllis-check/references/checklist.md",
  "skills/nonllis-update-spec/references/write-guide.md",
];

export const releaseFiles = [
  "dist/cli.mjs", "install.mjs", "package.json", "LICENSE", "README.md", "workflow.md", "workflow-solo.md",
  "agents/_shared/subagent-conduct.md", ...roleNames.map(name => "agents/" + name + ".md"),
  "delegate/models.mjs", "delegate/context.ts", "delegate/guidance.ts", "delegate/toggle.ts", "cli/home.ts",
  "extensions/delegate/LICENSE",
  ...files("extensions/delegate", "agents config events fleet index model-edit notify runner submodel", ".ts"),
  ...files("extensions/nonllis", "atomic close close-files close-evidence context git index init journal pointers provision repos-config " +
    "runtime session-line spec-routing task-name tasks tier tools workflow workspace worktree-config worktree", ".ts"),
  ...files("prompts", commands, ".md").map(path => path.replace("prompts/", "prompts/nonllis-")),
  ...skills.split(" ").map(name => "skills/nonllis-" + name + "/SKILL.md"),
  ...skillReferences,
  ...templates,
  ...files("codex/delegate", "cli installer source", ".mjs"), "codex/delegate/conduct.md",
  ...files("codex/delegate/skills", "acp-delegate submodel", "/SKILL.md"),
  "dist/codex/.agents/plugins/marketplace.json",
  ...[".codex-plugin/plugin.json", ".mcp.json", "hook.cjs", "hooks/hooks.json", "mcp.cjs", "workflow.md", "workflow-solo.md",
    "skills/nonllis-brainstorm/references/interaction.md", ...skillReferences, ...templates,
    ...[skills, commands, "journal"].join(" ").split(" ").map(name => "skills/nonllis-" + name + "/SKILL.md"),
  ].map(path => plugin + "/" + path),
];

export function copyFiles(root, dest, paths) {
  for (const path of paths) {
    let source = root;
    for (const part of path.split("/")) {
      source = join(source, part);
      if (lstatSync(source).isSymbolicLink()) throw new Error("拒绝打包符号链接 " + source);
    }
    if (!lstatSync(source).isFile()) throw new Error("打包输入必须是普通文件 " + path);
    const target = join(dest, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
}
