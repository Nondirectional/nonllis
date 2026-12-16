/**
 * worktree-config.ts — `.nonllis/worktree.json` 的解析、校验与模板渲染。
 *
 * 纯函数为主：只有 loadWorktreeConfig 读盘，其余都可单测。所有失败返回 `{ ok:false, error }`，
 * 不抛异常——工具层把 error 原样交给模型（与 tasks/journal 的错误风格一致）。
 *
 * 设计要点：
 * - 校验期就拒绝「路径落在 repoRoot 之内」（单仓）：否则 `git worktree add` 会把工作树建进
 *   自己的工作树。polyrepo（`members` 非空）例外——成员仓 worktree 本来就在纪律根的 lines/ 下。
 * - 未知占位符直接报错：`{slugx}` 这类拼写错误会渲染成一个真实路径，事后很难发现。
 * - `create: "hook"` 必须配 `hooks.up`：交给项目脚本创建时，缺少 hook 等于什么都没发生。
 * - 同一相位 `steps.<phase>` 与 `hooks.<phase>` 互斥：两条路都跑会重复装配，跑哪条由配置说清。
 */

import { readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";

/** 配置文件相对 repoRoot 的路径。 */
export const CONFIG_FILE = ".nonllis/worktree.json";

/** 未配置 timeout_seconds 时的默认值（秒）。 */
export const DEFAULT_TIMEOUT_SECONDS = 600;

/** timeout_seconds 上限：再长就应该由人盯着跑，而不是让工具阻塞对话。 */
export const MAX_TIMEOUT_SECONDS = 3600;

/** 支持的 hook 名（也是配置里 hooks / steps 对象的合法键）。 */
export const HOOK_NAMES = ["up", "merge", "down"] as const;
export type HookName = (typeof HOOK_NAMES)[number];

/** 模板里允许出现的静态占位符（`port.<name>` 是动态的，见 PORT_PREFIX）。 */
export const PLACEHOLDERS = ["repo", "slug", "task", "base", "branch", "root", "line", "slot", "project"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** `{port.<name>}` 的前缀：名字必须在 `slots.ports` 里声明。 */
export const PORT_PREFIX = "port.";

/** 模板变量表：静态占位符 + `port.<name>`（键是去掉花括号的完整名字）。 */
export type TemplateVars = Record<string, string | undefined>;

/** 一条 hook：argv（不经 shell）+ 超时秒数。 */
export interface HookConfig {
  command: string[];
  timeout_seconds: number;
}

export interface WorktreeHooks {
  up?: HookConfig;
  merge?: HookConfig;
  down?: HookConfig;
}

/** 一个声明式步骤：一条命令 + 可选 cwd（相对该相位根目录）+ 超时。 */
export interface StepConfig {
  name?: string;
  command: string[];
  cwd?: string;
  timeout_seconds: number;
}

/** 端口组 / slot 分配配置。 */
export interface SlotsConfig {
  /** slot 号范围 `[lo, hi]`（含端点，lo >= 1）。 */
  range: [number, number];
  /** 端口组：`name -> 基数`，slot N 的端口 = 基数 + N。 */
  ports: Record<string, number>;
  /** 端口组之外的项目标识模板（如 compose project 名）。 */
  project?: string;
  /** 项目自定义占用源（如 docker 容器/卷）：stdout 每行/空白分隔的整数 slot 号。 */
  occupied?: HookConfig;
}

/** 一条环境文件渲染配置。 */
export interface EnvConfig {
  /** 模板路径（相对 worktree 根）。 */
  template: string;
  /** 目标路径（相对 worktree 根）。 */
  target: string;
  /** 覆盖/追加的键值（值可含占位符）。 */
  set?: Record<string, string>;
  /** 从主 checkout 的某个 env 文件继承指定键（`set` 同名键优先）。 */
  inherit?: { from: string; keys: string[] };
}

export interface WorktreeConfig {
  /** 谁创建 worktree：nonllis 自己，还是项目 hook。 */
  create: "nonllis" | "hook";
  /** worktree 路径模板（相对 repoRoot；单仓渲染后必须落在 repoRoot 之外）。 */
  root: string;
  /** 分支模板，默认 `feat/{slug}`。 */
  branch: string;
  /** polyrepo 任务树的成员仓 id（非空 = 启用 polyrepo 模式）。 */
  members?: string[];
  /** 端口组 / slot 分配。 */
  slots?: SlotsConfig;
  /** 环境文件渲染（按序）。 */
  env?: EnvConfig[];
  /** 声明式步骤（按相位；与同相位 hooks 互斥）。 */
  steps?: Partial<Record<HookName, StepConfig[]>>;
  hooks: WorktreeHooks;
}

/** loadWorktreeConfig 的结果；missing 用于工具层给出「先创建配置」而不是「配置坏了」。 */
export type ConfigResult =
  | { ok: true; config: WorktreeConfig; file: string }
  | { ok: false; error: string; missing: boolean };

/** 渲染模板：只替换已知占位符，未知的 `{...}` 原样保留（校验期已拒绝，运行期不会遇到）。 */
export function renderTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : value;
  });
}

/**
 * 模板里出现的未知占位符（去重，按出现顺序）。
 * `port.<name>` 只在 `portNames` 声明过该名字时算已知；其余静态名见 PLACEHOLDERS。
 */
export function unknownPlaceholders(template: string, portNames: readonly string[] = []): string[] {
  const found = template.match(/\{[A-Za-z0-9_.-]+\}/g) ?? [];
  const unknown = found
    .map((token) => token.slice(1, -1))
    .filter((name) => {
      if ((PLACEHOLDERS as readonly string[]).includes(name)) {
        return false;
      }
      if (name.startsWith(PORT_PREFIX)) {
        return !portNames.includes(name.slice(PORT_PREFIX.length));
      }
      return true;
    });
  return [...new Set(unknown)];
}

/**
 * 校验期用的样本值：只为了把模板渲染成可判定的路径，不参与真实运行。
 * slug/task 取合法形状，保证 `root` 的结构能被检查。
 */
function sampleVars(repoRoot: string): Record<Placeholder, string> {
  return {
    repo: basename(repoRoot),
    slug: "sample-slug",
    task: "12-10-sample-task",
    base: "main",
    branch: "feat/sample-slug",
    root: "/sample/root",
    line: "sample-line",
    slot: "1",
    project: "sample-project",
  };
}

/** 渲染后的路径是否落在 repoRoot 之内（含相等）。 */
function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** 相对路径且不含 `..` 段（env 的 template/target、step 的 cwd 共用口径）。 */
function isSafeRelative(value: string): boolean {
  if (isAbsolute(value) || value.includes("\\")) {
    return false;
  }
  return !value.split("/").some((part) => part === "..");
}

/** 校验 root/branch 模板；返回错误文本或 null。 */
function checkTemplate(
  field: string,
  template: unknown,
  portNames: readonly string[],
): string | null {
  if (typeof template !== "string" || template.trim() === "") {
    return `worktree.json: "${field}" must be a non-empty string`;
  }
  const unknown = unknownPlaceholders(template, portNames);
  if (unknown.length > 0) {
    return `worktree.json: "${field}" uses unknown placeholder {${unknown[0]}} (allowed: ${allowedPlaceholderList(portNames)})`;
  }
  return null;
}

/** 错误文案里的允许占位符清单（静态名 + 已声明的 port 名）。 */
function allowedPlaceholderList(portNames: readonly string[]): string {
  const staticNames = PLACEHOLDERS.map((p) => `{${p}}`);
  const dynamic = portNames.map((n) => `{${PORT_PREFIX}${n}}`);
  return [...staticNames, ...dynamic].join(" ");
}

/** 校验一条 hook。 */
function checkHook(
  name: string,
  raw: unknown,
  portNames: readonly string[] = [],
): { ok: true; hook: HookConfig } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: `worktree.json: ${name} must be an object` };
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.command) || obj.command.length === 0) {
    return { ok: false, error: `worktree.json: ${name}.command must be a non-empty array of strings` };
  }
  const command: string[] = [];
  for (const part of obj.command) {
    if (typeof part !== "string" || part.trim() === "") {
      return { ok: false, error: `worktree.json: ${name}.command must be a non-empty array of strings` };
    }
    // 空白命令会在运行时变成一个语焉不详的 ENOENT，这里就拦住
    const unknown = unknownPlaceholders(part, portNames);
    if (unknown.length > 0) {
      return { ok: false, error: `worktree.json: ${name}.command uses unknown placeholder {${unknown[0]}}` };
    }
    command.push(part);
  }
  const timeout = obj.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS;
  if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1 || timeout > MAX_TIMEOUT_SECONDS) {
    return {
      ok: false,
      error: `worktree.json: ${name}.timeout_seconds must be an integer 1..${MAX_TIMEOUT_SECONDS}`,
    };
  }
  return { ok: true, hook: { command, timeout_seconds: timeout } };
}

/** 校验 `slots`；返回 portNames 供后续模板校验用。 */
function checkSlots(
  raw: unknown,
): { ok: true; slots: SlotsConfig } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'worktree.json: "slots" must be an object' };
  }
  const obj = raw as Record<string, unknown>;
  const range = obj.range;
  if (
    !Array.isArray(range) ||
    range.length !== 2 ||
    !Number.isInteger(range[0]) ||
    !Number.isInteger(range[1]) ||
    range[0] < 1 ||
    range[0] > range[1]
  ) {
    return { ok: false, error: 'worktree.json: "slots.range" must be [lo, hi] with 1 <= lo <= hi' };
  }
  if (typeof obj.ports !== "object" || obj.ports === null || Array.isArray(obj.ports)) {
    return { ok: false, error: 'worktree.json: "slots.ports" must map names to positive integers' };
  }
  const ports: Record<string, number> = {};
  for (const [name, value] of Object.entries(obj.ports as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9_-]+$/.test(name) || typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      return { ok: false, error: 'worktree.json: "slots.ports" must map names to positive integers' };
    }
    ports[name] = value;
  }
  if (Object.keys(ports).length === 0) {
    return { ok: false, error: 'worktree.json: "slots.ports" must map names to positive integers' };
  }
  const portNames = Object.keys(ports);
  // 端口 = 基数 + slot，range 上端加上基数必须仍在 65535 内：越界的 slot 会让 net.listen 同步抛
  // ERR_SOCKET_BADPORT（是 throw 不是 error 事件），校验期挡住比运行期兜底可靠
  const maxPort = Math.max(...Object.values(ports)) + range[1];
  if (maxPort > 65535) {
    return {
      ok: false,
      error: 'worktree.json: "slots.ports" base + "slots.range"[1] must stay below 65536',
    };
  }
  let project: string | undefined;
  if (obj.project !== undefined) {
    if (typeof obj.project !== "string" || obj.project.trim() === "") {
      return { ok: false, error: 'worktree.json: "slots.project" must be a string' };
    }
    const unknown = unknownPlaceholders(obj.project, portNames);
    if (unknown.length > 0) {
      return { ok: false, error: `worktree.json: "slots.project" uses unknown placeholder {${unknown[0]}}` };
    }
    project = obj.project;
  }
  let occupied: HookConfig | undefined;
  if (obj.occupied !== undefined) {
    const checked = checkHook("slots.occupied", obj.occupied, portNames);
    if (!checked.ok) {
      return checked;
    }
    occupied = checked.hook;
  }
  return {
    ok: true,
    slots: {
      range: [range[0], range[1]] as [number, number],
      ports,
      ...(project !== undefined ? { project } : {}),
      ...(occupied !== undefined ? { occupied } : {}),
    },
  };
}

/** 校验一条 env 渲染配置。 */
function checkEnvEntry(
  raw: unknown,
  index: number,
  portNames: readonly string[],
): { ok: true; env: EnvConfig } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: `worktree.json: "env" entries need "template" and "target"` };
  }
  const obj = raw as Record<string, unknown>;
  for (const field of ["template", "target"] as const) {
    const value = obj[field];
    if (typeof value !== "string" || value.trim() === "") {
      return { ok: false, error: `worktree.json: "env" entries need "template" and "target"` };
    }
    if (!isSafeRelative(value)) {
      return { ok: false, error: `worktree.json: env "${field}" must be a relative path without ".."` };
    }
    const unknown = unknownPlaceholders(value, portNames);
    if (unknown.length > 0) {
      return { ok: false, error: `worktree.json: env[${index}].${field} uses unknown placeholder {${unknown[0]}}` };
    }
  }
  let set: Record<string, string> | undefined;
  if (obj.set !== undefined) {
    if (typeof obj.set !== "object" || obj.set === null || Array.isArray(obj.set)) {
      return { ok: false, error: 'worktree.json: env "set" values must be strings' };
    }
    set = {};
    for (const [key, value] of Object.entries(obj.set as Record<string, unknown>)) {
      if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        return { ok: false, error: 'worktree.json: env "set" values must be strings' };
      }
      const unknown = unknownPlaceholders(value, portNames);
      if (unknown.length > 0) {
        return { ok: false, error: `worktree.json: env[${index}].set.${key} uses unknown placeholder {${unknown[0]}}` };
      }
      set[key] = value;
    }
  }
  let inherit: { from: string; keys: string[] } | undefined;
  if (obj.inherit !== undefined) {
    if (typeof obj.inherit !== "object" || obj.inherit === null || Array.isArray(obj.inherit)) {
      return { ok: false, error: 'worktree.json: env "inherit.keys" must be a non-empty array of strings' };
    }
    const inh = obj.inherit as Record<string, unknown>;
    if (typeof inh.from !== "string" || inh.from.trim() === "" || !isSafeRelative(inh.from)) {
      return { ok: false, error: 'worktree.json: env "inherit.from" must be a relative path without ".."' };
    }
    if (
      !Array.isArray(inh.keys) ||
      inh.keys.length === 0 ||
      inh.keys.some((key) => typeof key !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
    ) {
      return { ok: false, error: 'worktree.json: env "inherit.keys" must be a non-empty array of strings' };
    }
    inherit = { from: inh.from, keys: inh.keys as string[] };
  }
  return {
    ok: true,
    env: {
      template: obj.template as string,
      target: obj.target as string,
      ...(set !== undefined ? { set } : {}),
      ...(inherit !== undefined ? { inherit } : {}),
    },
  };
}

/** 校验一个相位的 steps 数组。 */
function checkSteps(
  phase: HookName,
  raw: unknown,
  portNames: readonly string[],
): { ok: true; steps: StepConfig[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: `worktree.json: "steps.${phase}" must be a non-empty array` };
  }
  const steps: StepConfig[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const label = `steps.${phase}[${i}]`;
    const item = raw[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return { ok: false, error: `worktree.json: ${label}.command must be a non-empty array of strings` };
    }
    const obj = item as Record<string, unknown>;
    const checked = checkHook(label, { ...obj, timeout_seconds: obj.timeout_seconds }, portNames);
    if (!checked.ok) {
      return checked;
    }
    let cwd: string | undefined;
    if (obj.cwd !== undefined) {
      if (typeof obj.cwd !== "string" || obj.cwd.trim() === "" || !isSafeRelative(obj.cwd)) {
        return { ok: false, error: `worktree.json: ${label}.cwd must be a relative path without ".."` };
      }
      const unknown = unknownPlaceholders(obj.cwd, portNames);
      if (unknown.length > 0) {
        return { ok: false, error: `worktree.json: ${label}.cwd uses unknown placeholder {${unknown[0]}}` };
      }
      cwd = obj.cwd;
    }
    let name: string | undefined;
    if (obj.name !== undefined) {
      if (typeof obj.name !== "string" || obj.name.trim() === "") {
        return { ok: false, error: `worktree.json: ${label}.name must be a non-empty string` };
      }
      name = obj.name;
    }
    steps.push({
      ...(name !== undefined ? { name } : {}),
      command: checked.hook.command,
      ...(cwd !== undefined ? { cwd } : {}),
      timeout_seconds: checked.hook.timeout_seconds,
    });
  }
  return { ok: true, steps };
}

/**
 * 校验整份配置。`repoRoot` 只用于判断 root 是否逃进自己的工作树。
 * 错误文案是契约（测试按子串断言），改动前先改 spec/worktree.md。
 */
export function validateWorktreeConfig(
  raw: unknown,
  repoRoot: string,
): { ok: true; config: WorktreeConfig } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "worktree.json must be a JSON object" };
  }
  const obj = raw as Record<string, unknown>;

  const create = obj.create ?? "nonllis";
  if (create !== "nonllis" && create !== "hook") {
    return { ok: false, error: 'worktree.json: "create" must be "nonllis" or "hook"' };
  }

  // members：polyrepo 任务树的成员仓 id；非空才启用 polyrepo 模式（root 可在纪律根之内）
  let members: string[] | undefined;
  if (obj.members !== undefined) {
    if (
      !Array.isArray(obj.members) ||
      obj.members.length === 0 ||
      obj.members.some((id) => typeof id !== "string" || id.trim() === "" || /\s/.test(id)) ||
      new Set(obj.members).size !== obj.members.length
    ) {
      return { ok: false, error: 'worktree.json: "members" must be a non-empty array of repo ids' };
    }
    members = obj.members as string[];
  }

  // slots 先校验：它声明的 port 名是其余模板里 {port.<name>} 的白名单
  let slots: SlotsConfig | undefined;
  let portNames: string[] = [];
  if (obj.slots !== undefined) {
    const checked = checkSlots(obj.slots);
    if (!checked.ok) {
      return checked;
    }
    slots = checked.slots;
    portNames = Object.keys(slots.ports);
  }

  if (typeof obj.root !== "string" || obj.root.trim() === "") {
    return { ok: false, error: 'worktree.json: "root" must be a non-empty relative path' };
  }
  if (isAbsolute(obj.root)) {
    return { ok: false, error: 'worktree.json: "root" must be a non-empty relative path' };
  }
  const rootError = checkTemplate("root", obj.root, portNames);
  if (rootError !== null) {
    return { ok: false, error: rootError };
  }
  const rendered = resolve(repoRoot, renderTemplate(obj.root, sampleVars(repoRoot)));
  // 单仓：worktree 不能建进自己的工作树。polyrepo（members 非空）：成员仓 worktree 本来就在
  // 纪律根的 lines/ 之下，必须放行——这条差异由 members 显式声明，不靠猜。
  if (members === undefined && isInside(canonicalRepoRoot(repoRoot), rendered)) {
    return { ok: false, error: 'worktree.json: "root" must resolve outside the main checkout' };
  }

  const branchTemplate = (obj.branch ?? "feat/{slug}") as string;
  const branchError = checkTemplate("branch", branchTemplate, portNames);
  if (branchError !== null) {
    return { ok: false, error: branchError };
  }

  const hooks: WorktreeHooks = {};
  if (obj.hooks !== undefined) {
    if (typeof obj.hooks !== "object" || obj.hooks === null || Array.isArray(obj.hooks)) {
      return { ok: false, error: 'worktree.json: "hooks" must be an object' };
    }
    const hooksObj = obj.hooks as Record<string, unknown>;
    for (const key of Object.keys(hooksObj)) {
      if (!HOOK_NAMES.includes(key as HookName)) {
        return { ok: false, error: `worktree.json: unknown hook "${key}" (allowed: ${HOOK_NAMES.join(", ")})` };
      }
    }
    for (const name of HOOK_NAMES) {
      const value = hooksObj[name];
      if (value === undefined) {
        continue;
      }
      const checked = checkHook(`hooks.${name}`, value, portNames);
      if (!checked.ok) {
        return { ok: false, error: checked.error };
      }
      hooks[name] = checked.hook;
    }
  }

  let env: EnvConfig[] | undefined;
  if (obj.env !== undefined) {
    if (!Array.isArray(obj.env)) {
      return { ok: false, error: 'worktree.json: "env" entries need "template" and "target"' };
    }
    env = [];
    for (let i = 0; i < obj.env.length; i += 1) {
      const checked = checkEnvEntry(obj.env[i], i, portNames);
      if (!checked.ok) {
        return checked;
      }
      env.push(checked.env);
    }
  }

  const steps: Partial<Record<HookName, StepConfig[]>> = {};
  if (obj.steps !== undefined) {
    if (typeof obj.steps !== "object" || obj.steps === null || Array.isArray(obj.steps)) {
      return { ok: false, error: 'worktree.json: "steps" must be an object' };
    }
    const stepsObj = obj.steps as Record<string, unknown>;
    for (const key of Object.keys(stepsObj)) {
      if (!HOOK_NAMES.includes(key as HookName)) {
        return { ok: false, error: `worktree.json: unknown step phase "${key}" (allowed: ${HOOK_NAMES.join(", ")})` };
      }
    }
    for (const phase of HOOK_NAMES) {
      const value = stepsObj[phase];
      if (value === undefined) {
        continue;
      }
      if (hooks[phase] !== undefined) {
        return { ok: false, error: `worktree.json: steps.${phase} and hooks.${phase} are mutually exclusive` };
      }
      const checked = checkSteps(phase, value, portNames);
      if (!checked.ok) {
        return { ok: false, error: checked.error };
      }
      steps[phase] = checked.steps;
    }
  }

  if (create === "hook" && hooks.up === undefined) {
    return { ok: false, error: 'worktree.json: create "hook" requires hooks.up' };
  }

  return {
    ok: true,
    config: {
      create,
      root: obj.root as string,
      branch: branchTemplate,
      ...(members !== undefined ? { members } : {}),
      ...(slots !== undefined ? { slots } : {}),
      ...(env !== undefined ? { env } : {}),
      ...(Object.keys(steps).length > 0 ? { steps } : {}),
      hooks,
    },
  };
}

/** repoRoot 可能不存在（测试里的假路径），此时规范化没有意义，直接原样用。 */
function canonicalRepoRoot(repoRoot: string): string {
  try {
    return realpathSync(repoRoot);
  } catch {
    return resolve(repoRoot);
  }
}

/** 读并校验配置；文件不存在时 missing=true（不是错误，只是还没启用）。 */
export function loadWorktreeConfig(repoRoot: string): ConfigResult {
  const file = join(repoRoot, CONFIG_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return {
      ok: false,
      missing: true,
      error: `no .nonllis/worktree.json in ${repoRoot} — create it first (schema: .nonllis/spec/worktree.md)`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      missing: false,
      error: `worktree.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const validated = validateWorktreeConfig(parsed, repoRoot);
  if (!validated.ok) {
    return { ok: false, missing: false, error: validated.error };
  }
  return { ok: true, config: validated.config, file };
}

/** slug 合法形状：小写字母数字开头，其后允许 `-`。 */
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/** 任务名的日期前缀（`12-10-`）。 */
const DATE_PREFIX_RE = /^\d{2}-\d{2}-/;

/**
 * 从任务名推导 slug：显式 slug 优先，否则去掉 `MM-DD-` 前缀。
 * 仍不合法时报错要求显式传 slug——不替用户猜（猜出来的 worktree 目录名会污染 compose project 等标识）。
 */
export function slugForTask(task: string, explicit?: string): { ok: true; slug: string } | { ok: false; error: string } {
  const candidate = explicit !== undefined ? explicit.trim() : task.replace(DATE_PREFIX_RE, "");
  if (!SLUG_RE.test(candidate)) {
    return {
      ok: false,
      error: `cannot derive a slug from task "${task}"; pass slug: <lowercase-letters-digits-dashes>`,
    };
  }
  return { ok: true, slug: candidate };
}
