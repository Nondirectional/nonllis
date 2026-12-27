/**
 * spec-routing.ts — 解析当前作用域内的规范元数据，将计划路径与实际改动匹配到规范。
 * 计划和 Git 来源的归并规则在 spec-advice.ts。
 *
 * 只给路径不给正文：spec 的哲学是「路由表不是必读清单」，注入命中路径让模型按 `read-when`
 * 自行决定读哪几份；贴正文会把上下文撑爆。
 *
 * 约束：
 * - 每次 git 调用都带超时，失败一律降级为「没采到」而不是报错——注入路径不能被一次 git 失败拖垮。
 * - front matter 解析与 `docs.test.ts` 同款极简口径：`key:`、`  - item`、标量；结束分隔符独占一行。
 * - 匹配规则三条：完全相等 / 目录前缀 / 含 `*` 的简单 glob（`**` 跨目录，`*` 不跨）。
 */

import { lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkoutLocationMatches } from "./workspace.ts";
import { readMetadataText } from "./atomic.ts";
import type { ExecFn } from "./git.ts";

/** git 查询超时（与 workspace.ts 一致）。 */
const GIT_TIMEOUT_MS = 3000;

/** 注入行最多列几条 spec；超出部分折叠成 `+N more`。 */
export const SPEC_LIST_LIMIT = 6;

/** 极简 front matter；`applies-to` 列表 + `read-when` 字符串，缺任一返回 null。 */
export interface SpecMeta {
  /** 相对 spec 根的 posix 路径。 */
  file: string;
  appliesTo: string[];
  readWhen: string;
}

/** 解析 front matter（与 test/unit/docs.test.ts 的 parseFrontMatter 同口径）。 */
export function parseFrontMatter(text: string): Record<string, string | string[]> | null {
  if (!text.startsWith("---\n")) {
    return null;
  }
  const end = text.indexOf("\n---\n", 4);
  if (end === -1) {
    return null;
  }
  const result: Record<string, string | string[]> = {};
  let currentList: string[] | null = null;
  for (const line of text.slice(4, end).split("\n")) {
    const listItem = /^\s+-\s+(.*)$/.exec(line);
    if (listItem !== null && currentList !== null) {
      currentList.push(listItem[1].trim());
      continue;
    }
    const scalar = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (scalar !== null) {
      const [, key, value] = scalar;
      if (value === "") {
        currentList = [];
        result[key] = currentList;
      } else {
        currentList = null;
        result[key] = value.trim();
      }
    }
  }
  return result;
}

/** 递归列出目录下全部 `.md`（排序保证稳定；目录缺失返回空）。 */
function listMarkdownFiles(dir: string, line?: string | null, prefix = ""): string[] {
  let entries;
  try {
    if (!lstatSync(dir).isDirectory()) return [];
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    // 在进入其他客户目录前过滤。路径可能直接显示在宿主的单行摘要中。
    if (/[\\\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(entry.name) || !inSpecLayer(rel, line)) continue;
    if (entry.isDirectory()) {
      if (rel === "lines" && line === null) continue;
      out.push(...listMarkdownFiles(join(dir, entry.name), line, rel));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push(rel);
    }
  }
  return out;
}

/**
 * polyrepo 的 spec 分层过滤（判据见 `polyrepo-spec-layers.md`：线 spec 只写本线为真的事）：
 * - `line` 为字符串 → 只收 `shared/**` 与 `lines/<line>/**`；
 * - `line === null`（未定线会话）→ 只收 `shared/**`；
 * - `undefined`（单仓）→ 全收。
 * 平铺的旧规范继续按原有路径规则匹配。
 */
export function inSpecLayer(file: string, line: string | null | undefined): boolean {
  if (line === undefined) {
    return true;
  }
  if (file.startsWith("lines/")) {
    return typeof line === "string" && (file === `lines/${line}` || file.startsWith(`lines/${line}/`));
  }
  return true;
}

/**
 * 读 spec 根下全部带 front matter 的 spec。根 `index.md` 是路由表本身（它的 applies-to 只指向
 * 自己），不参与匹配；子目录的 `index.md`（如 `shared/backend/index.md`）是真实的层路由节点，照常参与。
 * 没有三字段 / 缺 applies-to 的文件跳过；polyrepo 按 `line` 过滤层（见 inSpecLayer）。
 */
export function loadSpecMetas(specRoot: string, line?: string | null): SpecMeta[] {
  const metas: SpecMeta[] = [];
  for (const file of listMarkdownFiles(specRoot, line)) {
    if (file === "index.md" || !inSpecLayer(file, line)) {
      continue;
    }
    let text: string;
    try {
      const path = join(specRoot, file);
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1) continue;
      text = readMetadataText(path);
    } catch {
      continue;
    }
    const meta = parseFrontMatter(text);
    const appliesTo = meta?.["applies-to"];
    const readWhen = meta?.["read-when"];
    if (!Array.isArray(appliesTo) || appliesTo.length === 0 || typeof readWhen !== "string") {
      continue;
    }
    metas.push({ file, appliesTo: appliesTo.map(String), readWhen });
  }
  return metas;
}

/**
 * 把含 `*` 的 applies-to 条目编译成正则（单个 `*` 不跨目录；双星号跨目录，且后面紧跟斜杠时允许零层目录）；
 * 无通配符返回 null。
 */
export function globToRegExp(entry: string): RegExp | null {
  if (!entry.includes("*")) {
    return null;
  }
  let pattern = "";
  for (let i = 0; i < entry.length; i += 1) {
    if (entry[i] === "*") {
      if (entry[i + 1] === "*") {
        // 双星号后紧跟斜杠 → 零或多层目录；其余位置的双星号 → 任意字符
        if (entry[i + 2] === "/") {
          pattern += "(?:[^/]+/)*";
          i += 2;
        } else {
          pattern += ".*";
          i += 1;
        }
      } else {
        pattern += "[^/]*";
      }
    } else {
      // 非 glob 字符按字面量转义（含点号、括号等正则元字符）
      // 路径里只会有字母数字与 - _ . / 等：非字母数字、非 / - _ 的一律按字面量转义
      pattern += entry[i]!.replace(/[^A-Za-z0-9/_-]/g, (ch) => `\\${ch}`);
    }
  }
  return new RegExp(`^${pattern}$`);
}

/**
 * 一条 applies-to 条目是否命中某个改动文件：
 * 完全相等 / 目录前缀（`path.startsWith(entry + "/")`）/ glob 全匹配。
 */
export function appliesToMatches(entry: string, changedPath: string): boolean {
  return matchKind(entry, changedPath, globToRegExp(entry)) !== null;
}

function matchKind(entry: string, path: string, pattern: RegExp | null) {
  if (entry === path) return "exact";
  if (entry.endsWith("/") ? path.startsWith(entry) || entry.slice(0, -1) === path : path.startsWith(entry + "/")) return "directory";
  return pattern?.test(path) ? "glob" : null;
}

/** 解析 `git status --porcelain` 输出为路径列表（rename 取新路径；去引号；保留目录尾 `/`）。 */
export function parsePorcelainPaths(stdout: string): string[] {
  const out: string[] = [];
  if (stdout.includes("\0")) {
    // -z 不转义路径，改名和复制的源文件单列在目标之后。保留旧格式供已有适配器使用。
    const records = stdout.split("\0");
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (record.length <= 3) continue;
      out.push(record.slice(3));
      if (/[RC]/.test(record.slice(0, 2))) i++;
    }
    return out;
  }
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    const raw = line.slice(3);
    let path = raw.includes(" -> ") ? raw.split(" -> ").pop()! : raw;
    path = path.replace(/^"|"$/g, "");
    // 被引号包裹的路径里 git 会转义 `\"` 与 `\\`
    path = path.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    out.push(path);
  }
  return out;
}

/** 一条 git 命令；失败返回 null（不抛）。 */
async function query(exec: ExecFn, cwd: string, args: string[]): Promise<string | null> {
  try {
    const result = await exec("git", args, { cwd, timeout: GIT_TIMEOUT_MS });
    return result.code === 0 && !result.killed ? result.stdout : null;
  } catch {
    return null;
  }
}

/** 一次确认 Git 顶层和全部候选。没有基线仍能查 status，顶层不符则不能借用外仓。 */
async function inspectBase(exec: ExecFn, codeRoot: string, candidates: string[]) {
  if (!checkoutLocationMatches(codeRoot)) return null;
  const wanted = [...new Set(candidates.filter(c =>
    c && c.length <= 1024 && !c.startsWith("-") && !/[\x00-\x20\x7f*?[\]\\:~^]/.test(c)))];
  const patterns = wanted.flatMap(c => [`--glob=refs/heads/${c}*`, `--glob=refs/remotes/${c}*`]);
  const out = await query(exec, codeRoot, ["rev-parse", "--show-toplevel", "--symbolic-full-name", ...patterns]);
  if (out === null) return null;
  const [top, ...refs] = out.split(/\r?\n/);
  if (!top || resolve(top) !== resolve(codeRoot)) return null;
  // --glob 会同时列出同前缀分支。只接受完整名称，避免同名标签影响 diff。
  const present = new Set(refs);
  for (const candidate of wanted) {
    const ref = [`refs/heads/${candidate}`, `refs/remotes/${candidate}`].find(r => present.has(r));
    if (ref) return { base: candidate, ref };
  }
  return { base: null, ref: null };
}

export async function resolveBase(exec: ExecFn, codeRoot: string, candidates: string[]): Promise<string | null> {
  return (await inspectBase(exec, codeRoot, candidates))?.base ?? null;
}

export interface CodeRootInput {
  /** 代码根绝对路径。 */
  root: string;
  /** 改动路径要加的前缀（polyrepo 成员仓的 path；纪律根 / 单仓为 ""）。 */
  prefix?: string;
  /** base 候选序，第一个存在的生效。 */
  bases: string[];
}

export interface CollectedChanges {
  /** 相对 spec 根的候选匹配串（已加前缀）。 */
  paths: string[];
  /** 规范追溯要区分同名文件，保留成员前缀与原名的对应关系。 */
  files: Array<{ root: string; prefix: string; relative: string }>;
  /** 每个代码根采到了什么（调试 / status 用）。 */
  roots: Array<{ root: string; base: string | null; status: number; diff: number; incomplete?: boolean }>;
}

/**
 * 采集改动文件：每个代码根 `git status --porcelain -uall` ∪ `git diff --name-only <base>...HEAD`。
 * `base` 为 null（没有任何候选存在，比如刚 init 还没提交）时只取 status。
 */
export async function collectChangedFiles(
  exec: ExecFn,
  inputs: CodeRootInput[],
): Promise<CollectedChanges> {
  const paths = new Set<string>();
  const files: CollectedChanges["files"] = [];
  const roots: CollectedChanges["roots"] = [];
  for (const input of inputs) {
    const verified = await inspectBase(exec, input.root, input.bases);
    if (!verified) {
      roots.push({ root: input.root, base: null, status: 0, diff: 0, incomplete: true });
      continue;
    }
    const { base, ref } = verified;
    const prefix = input.prefix ?? "";
    const seen = new Set<string>();
    const push = (rel: string): void => {
      const clean = rel.replace(/^\.\//, "");
      if (clean === "" || seen.has(clean)) return;
      seen.add(clean);
      files.push({ root: input.root, prefix, relative: clean });
      paths.add(clean);
      if (prefix !== "") {
        paths.add(`${prefix}/${clean}`);
      }
    };
    // -uall：未跟踪目录不折叠成 `dir/`，逐文件列出——否则 `frontend/` 命中不了 `frontend/src` 这类 applies-to
    const status = await query(exec, input.root, ["status", "--porcelain", "--untracked-files=all", "-z"]);
    const statusPaths = status === null ? [] : parsePorcelainPaths(status);
    for (const path of statusPaths) {
      push(path);
    }
    let diffPaths: string[] = [];
    let incomplete = status === null;
    if (ref !== null) {
      const diff = await query(exec, input.root, ["diff", "--name-only", "-z", `${ref}...HEAD`]);
      if (diff === null) incomplete = true;
      else diffPaths = diff.split(diff.includes("\0") ? "\0" : "\n").filter(Boolean);
      for (const path of diffPaths) {
        push(path);
      }
    }
    roots.push({ root: input.root, base, status: statusPaths.length, diff: diffPaths.length, ...(incomplete && { incomplete }) });
  }
  return { paths: [...paths].sort(), files, roots };
}

/**
 * 路由：改动文件命中哪些 spec。返回相对 spec 根的 posix 路径（去重、排序）。
 */
export function routeSpecs(metas: SpecMeta[], changed: string[]): string[] {
  return explainSpecs(metas, changed.map(path => ({ path, source: "changed" }))).map(match => match.file);
}

/** 注入行正文：`a, b, c` 或 `a, b, +N more`；空数组返回 null（整行省略）。 */
export function formatSpecList(files: string[], limit = SPEC_LIST_LIMIT): string | null {
  if (files.length === 0) {
    return null;
  }
  const shown = files.slice(0, limit);
  const more = files.length - shown.length;
  return more > 0 ? `${shown.join(", ")}, +${more} more` : shown.join(", ");
}

export interface SpecCandidate {
  path: string;
  source: "planned" | "changed" | "both";
  /** 成员内相对路径仅用于规则匹配，不能覆盖完整路径的来源。 */
  memberPath?: string;
}

export type SpecHit = SpecCandidate & { rule: string; kind: "exact" | "directory" | "glob" };
export type SpecMatch = { file: string; hits: SpecHit[] };

/** 宿主每份规范只取首条依据，详情查询才展开全部命中，避免把大仓的匹配矩阵留在上下文里。 */
export function explainSpecs(
  metas: SpecMeta[], paths: SpecCandidate[], all = false, members: string[] = [],
): SpecMatch[] {
  const found = new Map<string, SpecHit[]>();
  for (const meta of metas) {
    const file = meta.file.split("\\").join("/");
    const rules = [...new Set(meta.appliesTo)].filter(Boolean).map(rule => ({
      rule, glob: globToRegExp(rule),
      // 显式以成员路径开头的规则只与完整路径比，避免 frontend/backend/x 命中 backend/x。
      scoped: members.some(prefix => rule === prefix || rule.startsWith(prefix + "/")),
    }));
    const hits: SpecHit[] = [];
    candidates: for (const { path, source, memberPath } of paths) {
      for (const { rule, glob, scoped } of rules) {
        const direct = matchKind(rule, path, glob);
        const kind = direct ?? (memberPath && !scoped ? matchKind(rule, memberPath, glob) : null);
        if (!kind) continue;
        hits.push({ path, source, rule, kind, ...(!direct && { memberPath }) });
        if (!all) break candidates;
      }
    }
    if (hits.length) found.set(file, hits);
  }
  return [...found.keys()].sort().map(file => ({ file, hits: found.get(file)! }));
}
