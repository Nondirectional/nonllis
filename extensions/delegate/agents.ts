/**
 * Pi 角色按包、用户、项目三层发现，提示词由最具体的角色文件决定。
 * 包内模板始终只读，避免启动时复制后掩盖升级。模型按字段叠加项目偏好，
 * 调用方只传主会话目录，子进程的工作目录不能改变配置来源。
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONFIG_DIR_NAME,
  getAgentDir,
  parseFrontmatter,
} from "@earendil-works/pi-coding-agent";

import { validateAuto, readProjectModels, type RolePreferences } from "../../delegate/models.mjs";
import { BUILTIN_PROMPT } from "./model-edit.ts";
import { findRoot } from "../nonllis/runtime.ts";
import { THINKING_LEVELS, normalizeThinking, splitModelSpec } from "./config.ts";

export interface AgentConfig {
  name: string;
  description: string;
  /** 工具白名单；undefined = 不限制（用 pi 默认全集）。 */
  tools?: string[];
  /** 默认模型 `provider/id`，可带 `:<thinking>` 后缀。 */
  model?: string;
  /** 默认思考等级。 */
  thinking?: string;
  auto?: RolePreferences["auto"];
  /** frontmatter 声明引入的共享片段名（提示词分层 L2），自检断言用；undefined = 没写 include。 */
  include?: string[];
  /** 来自包内模板，或正文仅引用包内模板（含 builtinPreference 写入的用户偏好）且无额外 include。 */
  trustedBuiltin?: boolean;
  /** 系统提示词正文。 */
  systemPrompt: string;
  source: "builtin" | "user" | "project";
  /** 每个字段都可能来自不同文件，供 /submodel 展示实际生效的覆盖。 */
  origins?: Partial<Record<"model" | "thinking" | "strategy" | "maxThinking", string>>;
  filePath: string;
}

/**
 * frontmatter 名单的两种合法写法：`tools: read, bash` / `include: [a, b]` 或 `include: a`。
 * tools 和 include 的格式要求相同，共用这一个解析器。
 */
function parseNameList(value: unknown): string[] | undefined {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const names = raw
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.trim())
    .filter(Boolean);
  return names.length > 0 ? names : undefined;
}

/**
 * 把 include 名单展开成拼好的片段文本（提示词分层 L2）。
 * 纯函数、只读：每个名字先找 roleDir/_shared/<名字>.md（用户级/项目级可覆盖包内默认），
 * 再找 pkgAgentsDir/_shared/<名字>.md（包内默认）；取文件全文直接用（片段不是角色，
 * 就算误写了 frontmatter 也无妨，反正不会被当角色解析）。多个片段按 include 顺序用空行拼。
 * 找不到的名字：warn 一次并跳过，不抛错——片段缺失不该让角色整个不可用。
 */
export function resolveIncludes(
  names: string[],
  roleDir: string,
  pkgAgentsDir: string,
  warn: (msg: string) => void,
): string {
  const parts: string[] = [];
  for (const n of names) {
    const candidates = [join(roleDir, "_shared", `${n}.md`), join(pkgAgentsDir, "_shared", `${n}.md`)];
    const hit = candidates.find(existsSync);
    if (!hit) {
      warn(`[acp-delegate] 角色 include "${n}" 未找到：已查找 ${candidates.join("、")}`);
      continue;
    }
    try {
      parts.push(readFileSync(hit, "utf-8"));
    } catch (e) {
      warn(`[acp-delegate] 读取 include "${n}"（${hit}）失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return parts.join("\n\n");
}

function loadAgentsFromDir(dir: string, source: AgentConfig["source"], templates: AgentConfig[] = []): AgentConfig[] {
  const out: AgentConfig[] = [];
  if (!existsSync(dir)) return out;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries.sort()) {
    if (!name.endsWith(".md")) continue;
    const filePath = join(dir, name);
    let parsed: { frontmatter: Record<string, unknown>; body: string };
    try {
      if (!statSync(filePath).isFile()) continue;
      parsed = parseFrontmatter<Record<string, unknown>>(readFileSync(filePath, "utf-8"));
    } catch {
      console.error(`[acp-delegate] 无法读取或解析角色文件 ${filePath}`);
      continue; // 单个坏文件不能拖垮整个目录
    }
    const { frontmatter, body } = parsed;
    // name 和 description 是硬性要求：缺了模型就无法在工具列表里正确选角色，直接跳过。
    if (typeof frontmatter.name !== "string" || typeof frontmatter.description !== "string") {
      console.error(`[acp-delegate] 跳过角色文件 ${filePath}：frontmatter 缺 name 或 description`);
      continue;
    }
    const roleName = frontmatter.name.trim();
    const template = findAgent(templates, roleName);
    const inherited = body.trim() === BUILTIN_PROMPT ? template : undefined;
    let include = parseNameList(frontmatter.include);
    const ceiling = template?.tools;
    const requestedTools = parseNameList(frontmatter.tools);
    let tools = requestedTools;
    const packaged = join(packageDir(), "agents");
    let fragments: string;
    if (ceiling) {
      // 同名旧角色可以收紧工具集，不能扩大。交集为空时保留 []，明确要求 Pi 禁用工具。
      tools = frontmatter.tools === undefined ? ceiling : ceiling.filter(t => requestedTools?.includes(t));
    }
    if (inherited || ceiling) {
      const extra = (include ?? []).filter(n => n !== "subagent-conduct");
      include = ["subagent-conduct", ...extra];
      // 内置提示词已包含当前守则。引用模板的 worker 也不能被用户目录的旧守则遮蔽。
      // 自定义只读正文则只强制加入包内守则，仍保留额外片段。
      fragments = [
        inherited?.systemPrompt ?? readFileSync(join(packaged, "_shared", "subagent-conduct.md"), "utf8"),
        resolveIncludes(extra, dir, packaged, console.error),
      ].filter(Boolean).join("\n\n");
    } else {
      fragments = resolveIncludes(include ?? [], dir, packaged, console.error);
    }
    const agent: AgentConfig = {
      name: roleName,
      description: inherited?.description ?? frontmatter.description.trim(),
      systemPrompt: [fragments, inherited ? "" : body.trim()]
        .filter(Boolean)
        .join("\n\n"),
      source,
      filePath,
    };
    if (tools) agent.tools = tools;
    if (include) agent.include = include;
    // 额外 include 可以插入自定义正文，不能把这种偏好当成包内评审员。
    if (source === "builtin" || (inherited && include?.every(n => n === "subagent-conduct"))) agent.trustedBuiltin = true;
    if (typeof frontmatter.model === "string" && frontmatter.model.trim()) agent.model = frontmatter.model.trim();
    if (typeof frontmatter.thinking === "string") {
      const t = frontmatter.thinking === "auto" ? "auto" : normalizeThinking(frontmatter.thinking);
      if (t) agent.thinking = t;
      else if (agent.model === "auto") throw new Error(filePath + " 无效的固定思考等级");
      else console.error(`[acp-delegate] ${filePath} 的 thinking=${JSON.stringify(frontmatter.thinking)} 不是合法等级，忽略`);
    }
    if (frontmatter.auto !== undefined) {
      validateAuto(frontmatter.auto, THINKING_LEVELS, filePath);
      agent.auto = frontmatter.auto;
    }
    out.push(agent);
  }
  return out;
}

/**
 * 只读扩展自带的内置角色模板（不掺用户/项目级覆盖）。自检用它断言"随包发布的默认值"，
 * 与用户机器上已被定制过的 ~/.pi/agent/agents/ 解耦。
 */
export function builtinAgentTemplates(): AgentConfig[] {
  return loadAgentsFromDir(join(packageDir(), "agents"), "builtin");
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 从 cwd 一直往上找最近的 `.pi/agents` 目录（项目级角色）。 */
function findNearestProjectAgentsDir(cwd: string): string | null {
  let cur = cwd;
  for (;;) {
    const candidate = join(cur, CONFIG_DIR_NAME, "agents");
    if (isDir(candidate)) return candidate;
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/** 保留旧角色的 model: provider/id:level 写法，避免改 model 时意外丢失等级。 */
function overlay(agent: AgentConfig, prefs: RolePreferences, origin: string): void {
  const { model, thinking } = splitModelSpec(prefs.model);
  const level = prefs.thinking ?? thinking;
  agent.origins ??= {};
  if (prefs.auto) {
    agent.auto = { ...agent.auto, ...prefs.auto };
    for (const key of ["strategy", "maxThinking"] as const) {
      if (prefs.auto[key] !== undefined) agent.origins[key] = origin;
    }
  }
  if (model) {
    agent.model = model;
    agent.origins.model = origin;
  }
  if (level) {
    agent.thinking = level;
    agent.origins.thinking = origin;
  }
}

/** 只读角色文件。注册工具时只需角色说明，错误的项目配置不应让整个扩展无法加载。 */
export function roleFiles(cwd: string): AgentConfig[] {
  const map = new Map<string, AgentConfig>();
  const project = findNearestProjectAgentsDir(cwd);
  const templates = builtinAgentTemplates();
  const all = [
    ...templates,
    ...loadAgentsFromDir(join(getAgentDir(), "agents"), "user", templates),
    ...(project ? loadAgentsFromDir(project, "project", templates) : []),
  ];
  for (const role of all) {
    const name = role.name.toLowerCase();
    const previous = map.get(name);
    // 自定义角色原本可以删除模板中的 thinking 来恢复 Pi 默认值，不能再从模板补回。
    const effective = { ...role };
    if (role.source === "project" && previous?.source === "user") {
      overlay(effective, previous, previous.filePath);
    }
    overlay(effective, role, role.filePath);
    map.set(name, effective);
  }
  return [...map.values()];
}

/** 每次派发或改动前重读配置。解析失败向调用方报错，避免写入被无效配置遮蔽的偏好。 */
export function discoverAgents(cwd: string): AgentConfig[] {
  const roles = roleFiles(cwd);
  const root = findRoot(cwd);
  if (root) {
    const models = readProjectModels(root, "pi");
    for (const role of roles) {
      const name = role.name.toLowerCase();
      if (Object.hasOwn(models, name)) overlay(role, models[name], join(root, ".nonllis", "agents.json"));
    }
  }
  return roles;
}

/** 内置角色首次显式定制时写入用户目录。旧的 .pi/agents 角色继续原地修改。 */
export function preferencePath(role: AgentConfig): string {
  return role.source === "builtin" ? join(getAgentDir(), "agents", basename(role.filePath)) : role.filePath;
}

export function findAgent(agents: AgentConfig[], name: string): AgentConfig | undefined {
  const n = name.trim().toLowerCase();
  return agents.find((a) => a.name.toLowerCase() === n);
}

/** 给模型看的角色清单，拼进工具描述里。 */
export function formatAgentList(agents: AgentConfig[]): string {
  if (agents.length === 0) return "（没有找到任何角色文件）";
  return agents
    .map((a) => `- ${a.name} (${a.source}): ${a.description}${a.tools ? ` [工具: ${a.tools.join(",") || "无"}]` : " [工具: 全集]"}`)
    .join("\n");
}

/** 本扩展自身的安装目录（extensions/delegate/）。 */
export function extensionDir(): string {
  return dirname(fileURLToPath(import.meta.url));
}

/** 两个扩展入口共用根清单，子进程依此定位包内资源。 */
export function packageDir(): string {
  return dirname(dirname(extensionDir()));
}
