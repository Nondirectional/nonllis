/** 从 pi 的原文派生 Codex 资源。只转换宿主入口、委派方式和仓库内链接，状态规则由 workflow.md 统一维护。 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { skillReferences } from "../delegate/release.mjs";
import { aliases, entries, piSource } from "../delegate/skills.mjs";

const names = entries.map((suffix) => `nonllis-${suffix}`);
// Codex 将插件技能登记在插件命名空间内。短名能出现在技能列表，但不会触发正文加载。
const invocation = (name) => `$nonllis:${name}`;
const skillRef = new RegExp(`(?<![\\w$:.\\/-])(?:\\/)?(${names.join("|")})(?![\\w/-])`, "g");

const footer = `## Codex 宿主约束

根线程管理 MCP 与派发，子代理不得代行生命周期或再派发。先核对当前任务，接续须读原 PRD 并按名 start。仅明确 \`Delegation: off\` 时全档位逐行自检、完整验证，归档后再记自检日志。\`Delegation: review\` 时主会话独立完成调研、规划、实现和验证，受管派发只接受独立只读 \`acp_reviewer\`，不主动派发其他角色。\`Delegation: on\` 时使用原生 \`acp_\` 角色，支持时用 \`fork_context=false\`。强制评审不可用时标记待独立评审，阻断提交与收尾，不得伪称通过。`;

const dispatch = `### Sub-agent dispatch
- **Codex host constraints**. When delegation is enabled, use native Codex threads and named roles, with fork_context=false when supported. If required independent review is unavailable, keep the review pending and never claim an independent reviewer ran. **Sub-agents never own lifecycle writes**. Only the root thread may manage tasks, worktrees, and the journal.`;

/** 原文件采用单行 description，允许 YAML 普通文本和 JSON 双引号字符串。格式变更时让构建立刻失败。 */
function sourceSkill(text, path) {
  const parts = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  const desc = parts?.[1].match(/^description:\s*(.+)$/m)?.[1].trim();
  if (!desc) throw new Error(`Missing description in ${path}`);
  return { description: desc.startsWith('"') ? JSON.parse(desc) : desc, body: parts[2] };
}

function adapt(text) {
  return text
    .replace(/`\/nonllis-journal [^`]*`/g, "`/nonllis-journal`")
    .replaceAll("`--task`", "`task`")
    .replaceAll("`prompts/`", "提示模板")
    .replaceAll("`.nonllis/spec/commit-workflow.md`", "`workflow.md` 的提交门禁")
    .replaceAll("../.nonllis/spec/interaction.md", "references/interaction.md")
    .replace(/^<!-- nonllis:start -->$/gm, "")
    .replace(/^请求参数 \$ARGUMENTS$/gm, "")
    .replaceAll("`.nonllis/spec/interaction.md`", "交互规范")
    .replace(/skills\/(nonllis-[a-z-]+)\/SKILL\.md/g, "$1")
    .replaceAll("`acp_delegate`", "Codex 原生子线程")
    .replaceAll("via acp_delegate", "via native Codex threads (fork_context=false when supported)")
    // journal 的 dispatch: worker=N reviewer=N 是跨宿主统计字段，保持原键名。
    .replace(/\b(researcher|planner|oracle|worker|reviewer)\b(?!\s*=)/g, "acp_$1")
    .replaceAll("本会话下一轮起扩展自动生效（每轮 `before_agent_start` 自动识别），无需 `/reload`", "本会话下次输入时 Codex Hook 将加载新项目，无需重启")
    .replaceAll("用 package 内置", "用插件内置")
    .replace(skillRef, (_, name) => invocation(name));
}

// 旧名只定位到核心技能的一个操作。相对路径由宿主给出的技能目录解析。
function aliasBody(key) {
  const [target, section] = aliases[key];
  const guards = {
    status: "只读查询，不启动任务，不写入。",
    brainstorm: "仅规划，未经批准不得启动。",
    "before-dev": "只准备上下文，不执行验收或收尾。",
    "update-spec": "只判断和沉淀规范，不提交。",
    journal: "仅用 nonllis_journal 单独记录。手动记录不归档、不提交，不调用 close。",
  };
  const disabled = key === "status" ? "" : "Workflow 关闭时停止转发，提示恢复。";
  return `${disabled}保留原请求和全部参数，仅用本轮附带的对应章节。缺少时读取 [${section}](../nonllis-${target}/SKILL.md#${section})。
${guards[key]}`;
}

export function buildSkills(sourceRoot, pluginRoot) {
  for (const path of [sourceRoot, pluginRoot]) {
    if (!path || !isAbsolute(path)) throw new TypeError("Expected non-empty absolute paths");
  }
  const read = (path) => readFileSync(join(sourceRoot, path), "utf8");
  const written = [];
  function write(path, content) {
    const file = join(pluginRoot, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content.trimEnd() + "\n");
    written.push(file);
  }
  for (const suffix of entries) {
    const name = `nonllis-${suffix}`;
    const path = piSource(suffix);
    const skill = path ? sourceSkill(read(path), path) : { description: "手动追加一条日志，保留当前任务状态。" };
    const description = `${adapt(skill.description)} (${invocation(name)})`;
    const header = `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---`;
    const body = aliases[suffix] ? aliasBody(suffix) : adapt(skill.body).trim() + "\n\n" + footer;
    write(`skills/${name}/SKILL.md`, `${header}\n\n${body}`);
  }
  const interaction = read(".nonllis/spec/interaction.md").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
  write("skills/nonllis-start/references/interaction.md", adapt(interaction).replaceAll("test/unit/docs.test.ts", "文档契约测试"));
  for (const path of skillReferences) write(path, adapt(read(path)));
  write("workflow.md", adapt(read("workflow.md")).replace(/^### Sub-agent dispatch$/m, dispatch));
  write("workflow-solo.md", adapt(read("workflow-solo.md")));
  return written;
}
