/**
 * worktree-config.ts — `.nonllis/worktree.json` 的解析、校验与模板渲染（任务 12-10-worktree-p2 的 design.md §1）。
 *
 * 纯函数为主：只有 loadWorktreeConfig 读盘，其余都可单测。所有失败返回 `{ ok:false, error }`，
 * 不抛异常——工具层把 error 原样交给模型（与 tasks/journal 的错误风格一致）。
 *
 * 设计要点：
 * - 校验期就拒绝「路径落在 repoRoot 之内」：否则 `git worktree add` 会把工作树建进自己的工作树。
 * - 未知占位符直接报错：`{slugx}` 这类拼写错误会渲染成一个真实路径，事后很难发现。
 * - `create: "hook"` 必须配 `hooks.up`：交给项目脚本创建时，缺少 hook 等于什么都没发生。
 */

import { readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";

/** 配置文件相对 repoRoot 的路径。 */
export const CONFIG_FILE = ".nonllis/worktree.json";

/** 未配置 timeout_seconds 时的默认值（秒）。 */
export const DEFAULT_TIMEOUT_SECONDS = 600;

/** timeout_seconds 上限：再长就应该由人盯着跑，而不是让工具阻塞对话。 */
export const MAX_TIMEOUT_SECONDS = 3600;

/** 支持的 hook 名（也是配置里 hooks 对象的合法键）。 */
export const HOOK_NAMES = ["up", "merge", "down"] as const;
export type HookName = (typeof HOOK_NAMES)[number];

/** 模板里允许出现的占位符。 */
export const PLACEHOLDERS = ["repo", "slug", "task", "base", "branch"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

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

export interface WorktreeConfig {
  /** 谁创建 worktree：nonllis 自己，还是项目 hook。 */
  create: "nonllis" | "hook";
  /** worktree 路径模板（相对 repoRoot，渲染后必须落在 repoRoot 之外）。 */
  root: string;
  /** 分支模板，默认 `feat/{slug}`。 */
  branch: string;
  hooks: WorktreeHooks;
}

/** loadWorktreeConfig 的结果；missing 用于工具层给出「先创建配置」而不是「配置坏了」。 */
export type ConfigResult =
  | { ok: true; config: WorktreeConfig; file: string }
  | { ok: false; error: string; missing: boolean };

/** 渲染模板：只替换已知占位符，未知的 `{...}` 原样保留（校验期已拒绝，运行期不会遇到）。 */
export function renderTemplate(
  template: string,
  vars: Partial<Record<Placeholder, string>>,
): string {
  return template.replace(/\{([A-Za-z0-9_-]+)\}/g, (match, name: string) => {
    const value = vars[name as Placeholder];
    return value === undefined ? match : value;
  });
}

/** 模板里出现的未知占位符（去重，按出现顺序）。 */
export function unknownPlaceholders(template: string): string[] {
  const found = template.match(/\{[A-Za-z0-9_-]+\}/g) ?? [];
  const unknown = found
    .map((token) => token.slice(1, -1))
    .filter((name) => !PLACEHOLDERS.includes(name as Placeholder));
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
  };
}

/** 渲染后的路径是否落在 repoRoot 之内（含相等）。 */
function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** 校验 root/branch 模板；返回错误文本或 null。 */
function checkTemplate(field: "root" | "branch", template: unknown): string | null {
  if (typeof template !== "string" || template.trim() === "") {
    return `worktree.json: "${field}" must be a non-empty string`;
  }
  const unknown = unknownPlaceholders(template);
  if (unknown.length > 0) {
    return `worktree.json: "${field}" uses unknown placeholder {${unknown[0]}} (allowed: ${PLACEHOLDERS.map((p) => `{${p}}`).join(" ")})`;
  }
  return null;
}

/** 校验一条 hook。 */
function checkHook(name: HookName, raw: unknown): { ok: true; hook: HookConfig } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: `worktree.json: hooks.${name} must be an object` };
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.command) || obj.command.length === 0) {
    return { ok: false, error: `worktree.json: hooks.${name}.command must be a non-empty array of strings` };
  }
  const command: string[] = [];
  for (const part of obj.command) {
    if (typeof part !== "string" || part.trim() === "") {
      return { ok: false, error: `worktree.json: hooks.${name}.command must be a non-empty array of strings` };
    }
    // 空白命令会在运行时变成一个语焉不详的 ENOENT，这里就拦住
    const unknown = unknownPlaceholders(part);
    if (unknown.length > 0) {
      return { ok: false, error: `worktree.json: hooks.${name}.command uses unknown placeholder {${unknown[0]}}` };
    }
    command.push(part);
  }
  const timeout = obj.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS;
  if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1 || timeout > MAX_TIMEOUT_SECONDS) {
    return {
      ok: false,
      error: `worktree.json: hooks.${name}.timeout_seconds must be an integer 1..${MAX_TIMEOUT_SECONDS}`,
    };
  }
  return { ok: true, hook: { command, timeout_seconds: timeout } };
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

  if (typeof obj.root !== "string" || obj.root.trim() === "") {
    return { ok: false, error: 'worktree.json: "root" must be a non-empty relative path' };
  }
  if (isAbsolute(obj.root)) {
    return { ok: false, error: 'worktree.json: "root" must be a non-empty relative path' };
  }
  const rootError = checkTemplate("root", obj.root);
  if (rootError !== null) {
    return { ok: false, error: rootError };
  }
  const rendered = resolve(repoRoot, renderTemplate(obj.root, sampleVars(repoRoot)));
  if (isInside(canonicalRepoRoot(repoRoot), rendered)) {
    return { ok: false, error: 'worktree.json: "root" must resolve outside the main checkout' };
  }

  const branchTemplate = obj.branch ?? "feat/{slug}";
  const branchError = checkTemplate("branch", branchTemplate);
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
      const checked = checkHook(name, value);
      if (!checked.ok) {
        return { ok: false, error: checked.error };
      }
      hooks[name] = checked.hook;
    }
  }

  if (create === "hook" && hooks.up === undefined) {
    return { ok: false, error: 'worktree.json: create "hook" requires hooks.up' };
  }

  return {
    ok: true,
    config: { create, root: obj.root, branch: branchTemplate as string, hooks },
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
