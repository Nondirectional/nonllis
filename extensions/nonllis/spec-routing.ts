/**
 * spec-routing.ts — 按改动文件路由 spec：解析 `.nonllis/spec/` 下全部 `.md` 的 front matter `applies-to`，
 * 与任务改动文件（工作区 + 分支相对基线的 diff）匹配，产出该读的 spec 路径列表。
 *
 * 只给路径不给正文：spec 的哲学是「路由表不是必读清单」，注入命中路径让模型按 `read-when`
 * 自行决定读哪几份；贴正文会把上下文撑爆。
 *
 * 约束：
 * - 每次 git 调用都带超时，失败一律降级为「没采到」而不是报错——注入路径不能被一次 git 失败拖垮。
 * - front matter 解析与 `docs.test.ts` 同款极简口径：`key:`、`  - item`、标量；结束分隔符独占一行。
 * - 匹配规则三条：完全相等 / 目录前缀 / 含 `*` 的简单 glob（`**` 跨目录，`*` 不跨）。
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
function listMarkdownFiles(dir: string, prefix = ""): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...listMarkdownFiles(join(dir, entry.name), rel));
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
 * 返回 null 表示这层不参与（调用方 continue）。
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
  for (const file of listMarkdownFiles(specRoot)) {
    if (file === "index.md" || !inSpecLayer(file, line)) {
      continue;
    }
    let text: string;
    try {
      text = readFileSync(join(specRoot, file), "utf8");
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
  if (entry === changedPath || changedPath.startsWith(`${entry}/`)) {
    return true;
  }
  const glob = globToRegExp(entry);
  return glob !== null && glob.test(changedPath);
}

/** 解析 `git status --porcelain` 输出为路径列表（rename 取新路径；去引号；保留目录尾 `/`）。 */
export function parsePorcelainPaths(stdout: string): string[] {
  const out: string[] = [];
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
    return result.code === 0 ? result.stdout : null;
  } catch {
    return null;
  }
}

/**
 * 在某个代码根解析 base：候选序取第一个存在的 ref（本地分支或远端跟踪分支）。
 * 一次 `for-each-ref` 批量问全部候选——注入每轮都跑，逐个 `rev-parse` 会把进程数乘上候选数。
 */
export async function resolveBase(exec: ExecFn, codeRoot: string, candidates: string[]): Promise<string | null> {
  const wanted = [...new Set(candidates.filter((c) => c !== ""))];
  if (wanted.length === 0) {
    return null;
  }
  const patterns = wanted.flatMap((c) => [`refs/heads/${c}`, `refs/remotes/${c}`]);
  const out = await query(exec, codeRoot, ["for-each-ref", "--format=%(refname)", "--", ...patterns]);
  if (out === null) {
    return null;
  }
  const present = new Set(out.split("\n").map((l) => l.trim()).filter((l) => l !== ""));
  for (const candidate of wanted) {
    if (present.has(`refs/heads/${candidate}`) || present.has(`refs/remotes/${candidate}`)) {
      return candidate;
    }
  }
  return null;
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
  /** 每个代码根采到了什么（调试 / status 用）。 */
  roots: Array<{ root: string; base: string | null; status: number; diff: number }>;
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
  const roots: CollectedChanges["roots"] = [];
  for (const input of inputs) {
    const prefix = input.prefix ?? "";
    const push = (rel: string): void => {
      const clean = rel.replace(/^\.\//, "");
      if (clean === "") {
        return;
      }
      paths.add(clean);
      if (prefix !== "") {
        paths.add(`${prefix}/${clean}`);
      }
    };
    // -uall：未跟踪目录不折叠成 `dir/`，逐文件列出——否则 `frontend/` 命中不了 `frontend/src` 这类 applies-to
    const status = await query(exec, input.root, ["status", "--porcelain", "--untracked-files=all"]);
    const statusPaths = status === null ? [] : parsePorcelainPaths(status);
    for (const path of statusPaths) {
      push(path);
    }
    const base = await resolveBase(exec, input.root, input.bases);
    let diffPaths: string[] = [];
    if (base !== null) {
      const diff = await query(exec, input.root, ["diff", "--name-only", `${base}...HEAD`]);
      diffPaths = diff === null ? [] : diff.split("\n").map((line) => line.trim()).filter((line) => line !== "");
      for (const path of diffPaths) {
        push(path);
      }
    }
    roots.push({ root: input.root, base, status: statusPaths.length, diff: diffPaths.length });
  }
  return { paths: [...paths].sort(), roots };
}

/**
 * 路由：改动文件命中哪些 spec。返回相对 spec 根的 posix 路径（去重、排序）。
 */
export function routeSpecs(metas: SpecMeta[], changed: string[]): string[] {
  const hit = new Set<string>();
  for (const meta of metas) {
    if (changed.some((path) => meta.appliesTo.some((entry) => appliesToMatches(entry, path)))) {
      hit.add(meta.file.split("\\").join("/"));
    }
  }
  return [...hit].sort();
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
