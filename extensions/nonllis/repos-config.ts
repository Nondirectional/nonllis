/**
 * repos-config.ts — `.nonllis/repos.json` 的解析与校验（任务 12-11-polyrepo-support）。
 *
 * manifest 是 polyrepo 模式的总开关：纪律根下有这个文件就启用多成员仓视图与客户线，
 * 没有就退回单仓模式（既有代码路径一字不改）。本模块是叶模块，只依赖 node:fs /
 * node:path，避免与 workspace.ts 形成循环依赖。校验以纯函数为主，只有 loadReposConfig
 * 读盘；所有失败都返回 { ok:false } 而不是抛异常，由调用层做可见降级。
 *
 * 为什么这里要求「path 必须落在纪律根之内」：
 *   这和 worktree.json 的「root 必须落在主检出之外」正好相反。worktree.json 描述的是
 *   即将新建的 git worktree 放哪，建进自己里面会自我嵌套，所以要「在外」；repos.json
 *   描述的是已经存在的成员仓，如果某个成员仓的 path 逃到纪律根之外，那它其实是另一个
 *   平台的项目，nonllis 不该把它当自己的成员仓去注入状态、查分支。所以这里反过来要「在内」。
 *
 * root 的语义：各成员仓 path 的基准目录，相对纪律根，缺省 "."（成员仓就在纪律根之下）。
 *   校验时先确认 root 自己仍在纪律根之内，再用 root + path 合成每个成员仓的落点检查。
 *
 * 错误文案即契约：文案逐字来自 .nonllis/spec/polyrepo.md 的校验错误表，测试按子串断言，
 *   改文案前先改 spec。未知字段一律忽略（向前兼容），返回规范化后的全新对象。
 */

import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

/** 配置文件相对纪律根的路径。 */
export const REPOS_CONFIG_FILE = ".nonllis/repos.json";

/** 一条成员仓声明；label 缺省回填为 id。 */
export interface RepoEntry {
  id: string;
  path: string;
  label: string;
}

/** 线里某个成员仓的声明；path 相对 <lines.dir>/<line>。 */
export interface LinesRepoEntry {
  id: string;
  path: string;
}

/** 线配置：dir 是线目录容器，env 是可选的线名环境变量，repos 是线用到的成员仓。 */
export interface LinesConfig {
  dir: string;
  env?: string;
  repos: LinesRepoEntry[];
}

/** 规范化后的 manifest：root 缺省 "."，repos 必填，lines 可选。 */
export interface ReposConfig {
  root: string;
  repos: RepoEntry[];
  lines?: LinesConfig;
}

/** loadReposConfig 的结果；missing 区分「还没启用」与「配置坏了」两种失败。 */
export type ReposConfigResult =
  | { ok: true; config: ReposConfig; file: string }
  | { ok: false; missing: true; error: string }
  | { ok: false; missing: false; error: string };

/** child 是否落在 parent 之内（含相等）。relative 以 ".." 开头或本身就是绝对路径即在外。 */
function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * 纪律根可能不存在（测试里的假路径），此时 realpath 没有意义，退化为绝对路径。
 * 与 worktree-config.ts 的 canonicalRepoRoot 同做法，但保持叶模块不跨包 import。
 */
function canonicalRoot(disciplineRoot: string): string {
  try {
    return realpathSync(disciplineRoot);
  } catch {
    return resolve(disciplineRoot);
  }
}

/**
 * 非空相对路径：字符串、去空白后非空、不是绝对路径，且不含反斜杠。
 * 与 pointers.ts 的 safeCheckout 口径一致：反斜杠在 posix 上会被当成文件名的一部分，
 * 看起来像路径分隔符却静默失效，所以这里直接拒绝（归入既有两类错误，不另设文案）。
 */
function isNonEmptyRelative(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && !isAbsolute(value) && !value.includes("\\");
}

/**
 * 校验并规范化整份 manifest。`disciplineRoot` 只用于路径落点判定，不要求真实存在。
 * 文案是契约（子串断言），改动前先改 spec/polyrepo.md。
 */
export function validateReposConfig(
  raw: unknown,
  disciplineRoot: string,
): { ok: true; config: ReposConfig } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, error: "repos.json must be a JSON object" };
  }
  const obj = raw as Record<string, unknown>;

  if (!Array.isArray(obj.repos) || obj.repos.length === 0) {
    return { ok: false, error: 'repos.json: "repos" must be a non-empty array' };
  }

  // 先校验 root 本身，再用它合成每个 repos[i].path 做落点检查。
  // root 缺省 '.'；显式 null 也算「存在但非字符串」，要走校验报错。
  const rootValue = obj.root === undefined ? "." : obj.root;
  if (!isNonEmptyRelative(rootValue)) {
    return { ok: false, error: 'repos.json: "root" must be a non-empty relative path' };
  }
  const root = rootValue;
  const base = canonicalRoot(disciplineRoot);
  if (!isInside(base, resolve(disciplineRoot, root))) {
    return { ok: false, error: 'repos.json: "root" must resolve inside the discipline root' };
  }

  // id 唯一性检查要在逐条校验时同步维护集合，重复即报错并点名实际 id。
  const declaredIds = new Set<string>();
  const repos: RepoEntry[] = [];
  for (let i = 0; i < obj.repos.length; i++) {
    const item: unknown = obj.repos[i];
    const row = typeof item === "object" && item !== null && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : {};

    const id = row.id;
    if (typeof id !== "string" || !/^[a-z0-9-]+$/.test(id)) {
      return { ok: false, error: `repos.json: repos[${i}].id must match ^[a-z0-9-]+$` };
    }
    if (declaredIds.has(id)) {
      return { ok: false, error: `repos.json: duplicate repo id "${id}"` };
    }
    declaredIds.add(id);

    const path = row.path;
    if (!isNonEmptyRelative(path) || !isInside(base, resolve(disciplineRoot, root, path))) {
      return { ok: false, error: `repos.json: repos[${i}].path must resolve inside the discipline root` };
    }

    // label 可选：非字符串就当没写，回填 id（字符串含空串则原样保留）。
    const label = typeof row.label === "string" ? row.label : id;
    repos.push({ id, path, label });
  }

  let lines: LinesConfig | undefined;
  if (obj.lines !== undefined) {
    if (typeof obj.lines !== "object" || obj.lines === null || Array.isArray(obj.lines)) {
      return { ok: false, error: 'repos.json: "lines" must be an object' };
    }
    const linesObj = obj.lines as Record<string, unknown>;

    if (!isNonEmptyRelative(linesObj.dir)) {
      return { ok: false, error: 'repos.json: "lines.dir" must be a non-empty relative path' };
    }
    // lines.dir 也必须落在纪律根之内，否则线容器本身跑到外面，线内检出会脱离纪律根。
    if (!isInside(base, resolve(disciplineRoot, linesObj.dir))) {
      return { ok: false, error: 'repos.json: "lines.dir" must resolve inside the discipline root' };
    }
    // 运行期不再容错（resolveLine 的 cwd 分支不做 ./ 与尾斜杠归一），靠校验期规范化：
    // relative 会消掉 './' 与尾 '/'，再统一成 posix 分隔符写回 config.lines.dir。
    // 上面已通过 isInside，所以结果绝不会是绝对路径。
    const dir = relative(disciplineRoot, resolve(disciplineRoot, linesObj.dir)).split("\\").join("/");

    // env 可选：非字符串就忽略，不进规范化对象。
    const env = typeof linesObj.env === "string" ? linesObj.env : undefined;

    if (!Array.isArray(linesObj.repos) || linesObj.repos.length === 0) {
      return { ok: false, error: 'repos.json: "lines.repos" must be a non-empty array' };
    }
    const linesRepos: LinesRepoEntry[] = [];
    for (let i = 0; i < linesObj.repos.length; i++) {
      const item: unknown = linesObj.repos[i];
      const row = typeof item === "object" && item !== null && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};

      const id = row.id;
      if (typeof id !== "string" || !declaredIds.has(id)) {
        return { ok: false, error: `repos.json: lines.repos[${i}].id "${String(id)}" is not declared in repos` };
      }
      const path = row.path;
      if (!isNonEmptyRelative(path)) {
        return { ok: false, error: `repos.json: lines.repos[${i}].path must be a non-empty relative path` };
      }
      // 基准是每个可能的线目录 <lines.dir>/<line>，所以用占位线名 "x" 代替真实线：
      // 要求 <lines.dir>/x/<path> 仍落在 <lines.dir>/x（线目录）之内，挡住 ../backend 逃出线目录。
      const linesBase = resolve(disciplineRoot, linesObj.dir, "x");
      if (!isInside(linesBase, resolve(disciplineRoot, linesObj.dir, "x", path))) {
        return { ok: false, error: `repos.json: lines.repos[${i}].path must resolve inside the line directory` };
      }
      linesRepos.push({ id, path });
    }

    // 字段顺序固定为 dir, env（有才保留）, repos，保证同盘状态字节稳定。
    lines = { dir, ...(env !== undefined ? { env } : {}), repos: linesRepos };
  }

  return { ok: true, config: { root, repos, ...(lines !== undefined ? { lines } : {}) } };
}

/** 读并校验配置；文件不存在时 missing=true（表示单仓模式，不是错误）。 */
export function loadReposConfig(disciplineRoot: string): ReposConfigResult {
  const file = join(disciplineRoot, REPOS_CONFIG_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return {
      ok: false,
      missing: true,
      error: `no .nonllis/repos.json in ${disciplineRoot} (single-repo mode)`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      missing: false,
      error: `repos.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  try {
    const validated = validateReposConfig(parsed, disciplineRoot);
    if (!validated.ok) {
      return { ok: false, missing: false, error: validated.error };
    }
    return { ok: true, config: validated.config, file };
  } catch (error) {
    // 防御性兜底：读盘入口绝不抛异常，任何意外都变成可展示的错误文本。
    return {
      ok: false,
      missing: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
