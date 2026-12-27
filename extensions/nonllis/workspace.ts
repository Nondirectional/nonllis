/**
 * workspace.ts — 双根解析：checkout 根（离 cwd 最近的 `.nonllis/`）与仓库主工作树根。
 *
 * 设计（`docs/design.md §3.1`）：
 * - 主工作树判定用 `git worktree list --porcelain` 的**首条** `worktree <path>`
 *   （git 文档保证 main 在前；与 Trellis `common/git.py main_worktree_root` 同口径）。
 * - 全部失败降级：非 git / code!==0 / 首条路径不存在 → `repoRoot = checkoutRoot`、`isWorktree = false`，
 *   绝不阻塞状态注入（沿用 git.ts 的降级原则）。
 * - 本模块不 import pi：exec 由调用方注入，单测直接喂 porcelain 文本。
 *
 * 此外，本模块还负责「纪律根 + cwd + N 个成员仓 + 线」的视图：
 *   先跑既有的 resolveWorkspace 拿到根仓双根，再叠加 .nonllis/repos.json 推导 line / repos。
 *   manifest 缺失就是单仓模式（总回滚点）；所有新字段都可选，正是为了让既有的
 *   fallbackWorkspace / resolveWorkspace 返回值和测试里的 wsFor 字面量一个字都不用改。
 */

import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { readMetadataText } from "./atomic.ts";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { branch, type ExecFn } from "./git.ts";
import { loadReposConfig, type LinesConfig, type ReposConfig } from "./repos-config.ts";

/** git 查询超时（与 git.ts 一致：不拖慢状态注入）。 */
const GIT_TIMEOUT_MS = 3000;

/** porcelain 里的一条 worktree 记录。 */
export interface WorktreeEntry {
  /** 绝对路径。 */
  path: string;
  /** HEAD sha；缺失为 null。 */
  head: string | null;
  /** 分支名（去掉 `refs/heads/`）；detached 时为 null。 */
  branch: string | null;
  /** detached HEAD。 */
  detached: boolean;
  /** 裸仓（bare）：porcelain 里只有一行 `bare` 标签，没有工作树。 */
  bare: boolean;
}

/** parseWorktreeList 的结果：main 为主工作树路径（首条），entries 含全部（含 main）。 */
export interface WorktreeParse {
  main: string | null;
  entries: WorktreeEntry[];
}

/**
 * 解析 `git worktree list --porcelain` 输出。
 *
 * 记录之间用空行分隔；每条形如：
 *   worktree /abs/main
 *   HEAD 1234abc
 *   branch refs/heads/main
 * （detached 时用 `detached` 行代替 branch；locked / prunable 等附加行忽略）
 */
export function parseWorktreeList(stdout: string): WorktreeParse {
  const entries: WorktreeEntry[] = [];
  let current: WorktreeEntry | null = null;

  const flush = (): void => {
    if (current !== null && current.path !== "") {
      entries.push(current);
    }
    current = null;
  };

  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      flush();
      continue;
    }
    const space = line.indexOf(" ");
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? "" : line.slice(space + 1);

    if (key === "worktree") {
      flush();
      current = { path: value, head: null, branch: null, detached: false, bare: false };
      continue;
    }
    if (current === null) {
      continue; // 首条 worktree 行之前的内容一律忽略
    }
    if (key === "HEAD") {
      current.head = value;
    } else if (key === "branch") {
      current.branch = value.replace(/^refs\/heads\//, "");
    } else if (key === "detached") {
      current.detached = true;
    } else if (key === "bare") {
      current.bare = true;
    }
  }
  flush();

  return { main: entries.length > 0 ? entries[0].path : null, entries };
}

/**
 * 会话指针的 key：把 pi session id（uuid 形态）净化成安全文件名。
 * 其他平台 / 测试环境可能没有 session id，统一落到 `default`。
 */
export function sanitizeSessionKey(id: string | null | undefined): string {
  if (id === null || id === undefined) {
    return "default";
  }
  const cleaned = id
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .slice(0, 80);
  return cleaned === "" || cleaned === "." || cleaned === ".." ? "default" : cleaned;
}

/** 一个成员仓在会话里的视图（polyrepo 才有；见 spec/polyrepo.md §成员仓视图）。 */
export interface RepoView {
  /** manifest 里的 id。 */
  id: string;
  /** manifest 的 label，缺省回填 id。 */
  label: string;
  /** manifest 里的 path 相对纪律根的 posix 路径（= config.root + path 规范化；任务树 Code root 拼接用）。 */
  path: string;
  /** 成员仓根的绝对路径（canonicalPath 之后）。 */
  root: string;
  /** 相对纪律根的 posix 路径，注入与错误文案用。 */
  rel: string;
  /** true = 线里的检出目录不存在，回退到了主检出。 */
  fallback: boolean;
}

/**
 * 一次会话的工作区视图。
 * - `checkoutRoot`：findRoot 结果（当前 checkout，任务目录与代码在这里）
 * - `repoRoot`：主工作树（仓库级状态：RUNTIME 指针、journal 的唯一写者）
 * - `isWorktree`：当前 checkout 是否 linked worktree
 * - `sessionKey`：会话指针文件名
 *
 * 下面这些字段全是可选的：单仓项目根本没有这些概念，可选能让既有 4 字段返回值
 * （以及测试里的 wsFor 字面量）保持原样，TypeScript 结构类型自然兼容。
 * `line === undefined` 表示单仓（没有 manifest）；`line === null` 表示多仓但无线。
 */
export interface Workspace {
  /** 严格隔离的宿主只按会话恢复，旧镜像无法证明归属。 */
  sessionOnly?: boolean;
  /** 离线预览只读取本检出及已核验 Git 归属的任务。该限制同时作用于自己的指针和其他窗口摘要。 */
  inspectionRoots?: ReadonlySet<string>;
  checkoutRoot: string;
  repoRoot: string;
  isWorktree: boolean;
  sessionKey: string;
  /** canonicalPath(ctx.cwd)：线身份只能从 cwd 推出来，findRoot 之后它被丢掉了。 */
  cwd?: string;
  /** 线名；多仓无线为 null；单仓为 undefined。 */
  line?: string | null;
  /** 宿主绑定与运行时选择分开，工具和提示必须显示实际来源。 */
  lineSource?: "env" | "cwd" | "none" | "session" | "active task" | "explicit";
  /** 成员仓视图，按 manifest 顺序；单仓为 undefined。 */
  repos?: RepoView[];
  /**
   * manifest（repos.json）非法时的错误文本。不该让会话启动失败，交给注入层
   * 整段替换成 warning；与 lineWarning 分开，因为两者注入形态不同。
   */
  configError?: string;
  /**
   * `resolveLine` 的可见告警（env 指向不存在的线目录）；与 `configError`（manifest 非法）
   * 分开，因为注入形态不同：前者是 state 段首行的一行提示，后者整段替换为 warning。
   */
  lineWarning?: string;
}

/**
 * 路径规范化：真实路径优先（macOS 上 /tmp → /private/tmp，`git worktree list` 打印的是后者；
 * 不统一会让同一个目录被判成「两个 checkout」）。路径不存在时退回 resolve。
 */
export function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** 非 git / 解析失败时的降级工作区（与改造前行为等价：单根）。 */
export function fallbackWorkspace(checkoutRoot: string, sessionKey = "default"): Workspace {
  const root = canonicalPath(checkoutRoot);
  return { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: sanitizeSessionKey(sessionKey) };
}

/** 路径存在且是目录；stat 抛错（不存在/无权限）返回 false。 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** 线名白名单：只接受字母数字、点、下划线、连字符，且不能是 `.` / `..`（防路径穿越）。 */
const LINE_NAME_RE = /^[A-Za-z0-9._-]+$/;

/**
 * 合法线名：走白名单防路径穿越，并排除 `.` / `..` 与 git 元数据目录 `.git`
 * （后者虽然匹配白名单，但它是仓库内部目录，绝不能当成客户线）。
 * 导出供 tasks.ts 复用：未定线会话扫 tasks/lines/<l>/ 候选根时用同一套线名白名单，
 * 避免两处各自定义产生口径漂移。
 */
export function isValidLineName(name: string): boolean {
  return LINE_NAME_RE.test(name) && name !== "." && name !== ".." && name !== ".git";
}

/**
 * 从 cwd 与 env 推断客户线（纯函数，见 spec/polyrepo.md §线判据）。
 *
 * 优先级：lines 未配置 → 无线；env 显式指定 → 命中目录就用，指错就报 warning 且不回退；
 * 否则看 cwd 是否落在 `<lines.dir>/<name>/...` 之下。env 由调用方传入（运行时是
 * process.env），本函数不直接读 process.env，方便单测喂假环境变量。
 *
 * 为什么 env 指错不回退 cwd：显式指定优先于隐式推断，静默改用 cwd 等于掩盖用户拼错的线名，
 * 可能让人以为自己在 hy 线工作、实际却切到了别的线。
 */
export function resolveLine(
  disciplineRoot: string,
  cwd: string,
  lines: LinesConfig | undefined,
  env: Record<string, string | undefined>,
): { line: string | null; source: "env" | "cwd" | "none"; warning?: string } {
  // 没有 lines 段 = 多仓但无线，直接收口。
  if (lines === undefined) {
    return { line: null, source: "none" };
  }

  const rootCanonical = canonicalPath(disciplineRoot);
  const linesRoot = resolve(rootCanonical, lines.dir);

  // 1) env 显式指定优先：非空值就认，指错也绝不悄悄改用 cwd。
  const envName = lines.env;
  if (envName !== undefined) {
    const value = env[envName];
    if (typeof value === "string" && value.trim() !== "") {
      // env 与 cwd 两个来源必须过同一道线名白名单：env 没有这道检查时，"../x"、"."、"a/b"
      // 都能靠目录存在混入 line，随后被拼进 tasks/lines/<line>/ 与指针，形成路径穿越。
      // trim 后再校验（尾随空格不该成为线名的一部分），命中时用 trim 后的名字。
      const name = value.trim();
      if (isValidLineName(name) && isDirectory(resolve(linesRoot, name))) {
        return { line: name, source: "env" };
      }
      // warning 里的环境变量名用 lines.env 的实际值，不能硬编码 NONLLIS_LINE；
      // 文案里的值保留原始 value，方便用户对照自己输入的内容排查。
      return {
        line: null,
        source: "none",
        warning: `${envName}=${value} is not a line directory under ${lines.dir}/`,
      };
    }
  }

  // 2) cwd 推断：用 relative 判层级，不用字符串前缀（避免 lines/hy2 被当成 lines/hy）。
  const cwdCanonical = canonicalPath(cwd);
  const rel = relative(rootCanonical, cwdCanonical);
  // 纪律根之外（rel 以 .. 开头）或就在根上（rel 为空）都走不到线分支。
  if (rel === "" || rel === ".." || rel.startsWith("../")) {
    return { line: null, source: "none" };
  }
  const parts = rel.split(/[\\/]/);
  // 形如 <lines.dir>/<name> 或 <lines.dir>/<name>/...（name 后必须还有子目录才算「之下」的深层，
  // 但恰为 <lines.dir>/<name> 本身也算命中）。
  const dirParts = lines.dir.split(/[\\/]/).filter((p) => p !== "" && p !== ".");
  if (parts.length < dirParts.length + 1) {
    return { line: null, source: "none" };
  }
  const matchesDir = dirParts.every((part, i) => parts[i] === part);
  if (!matchesDir) {
    return { line: null, source: "none" };
  }
  const name = parts[dirParts.length];
  if (!isValidLineName(name)) {
    return { line: null, source: "none" };
  }
  const lineDir = resolve(linesRoot, name);
  if (!isDirectory(lineDir)) {
    return { line: null, source: "none" };
  }
  // 到这里 parts 至少是 <lines.dir>/<name>，cwd 恰在线目录或其子目录都算命中。
  return { line: name, source: "cwd" };
}

/**
 * 按 manifest 顺序解析已校验的任务树相对路径。up 只记录实际参与建树的成员，
 * 旧任务缺少 worktree_bases 时只认有 .git 标记的检出，避免把普通目录当作仓库。
 * 只读探测，绑定损坏或已登记检出缺失返回警告，不能切回常驻检出代写。
 */
export function taskTreeRepos(
  ws: Workspace,
  worktreePath: string,
  bases: unknown,
  line = ws.line,
): RepoView[] | { warning: string } {
  // 与 planPoly 一致，任务树相对主检出。两份清单可能来自不同分支，均须核实客户线边界。
  const manifest = loadReposConfig(ws.checkoutRoot);
  const main = ws.checkoutRoot === ws.repoRoot ? manifest : loadReposConfig(ws.repoRoot);
  const tree = resolve(ws.repoRoot, worktreePath);
  const invalidLine = { warning: "Invalid customer line for task worktree. Verify the task binding." };
  if (!tree.startsWith(ws.repoRoot + sep)) return { warning: "Invalid task worktree root." };
  if (ws.checkoutRoot !== ws.repoRoot && (!main.ok || !manifest.ok || (line && !main.config.lines))) {
    return invalidLine;
  }
  // 自定义任务树可以放在客户线容器之外。容器内只接受本线的独立子目录，不能复用常驻检出。
  const roots = new Map([[ws.repoRoot, main], [ws.checkoutRoot, manifest]]);
  function validLocation(path: string) {
    for (const [base, config] of roots) {
      if (!config.ok || !config.config.lines) continue;
      const lines = config.config.lines;
      const container = resolve(base, lines.dir);
      if (path !== container && !path.startsWith(container + sep)) continue;
      const own = line && resolve(container, line);
      if (!own || !path.startsWith(own + sep) || lines.repos.some(member => {
        const permanent = resolve(own, member.path);
        return path === permanent || path.startsWith(permanent + sep);
      })) return false;
    }
    return true;
  }
  if (!validLocation(tree)) return invalidLine;
  // 嵌套的独立项目或其他关联检出也可能含有同名客户线。
  for (let dir = tree; dir !== ws.repoRoot; dir = dirname(dir)) {
    if (existsSync(join(dir, ".nonllis"))) return invalidLine;
  }
  const repos: RepoView[] = [];
  const invalid = { warning: "Invalid worktree_bases. Verify task tree membership before editing." };
  if (bases !== undefined && (!bases || typeof bases !== "object" || Array.isArray(bases))) return invalid;
  for (const repo of ws.repos ?? []) {
    if (bases !== undefined && !Object.hasOwn(bases, repo.id)) continue;
    const root = resolve(tree, repo.path);
    if ((root !== tree && !root.startsWith(tree + sep)) || !validLocation(root)) return invalidLine;
    if (!existsSync(join(root, ".git"))) {
      if (bases === undefined) continue;
      return { warning: `Missing task worktree checkout for ${repo.id}. Check nonllis_worktree status.` };
    }
    // 任务树由外部脚本装配，.git 存在并不能排除树根或成员经链接指向另一客户。
    try {
      if (realpathSync(root) !== root) return { warning: "Invalid linked task worktree. Verify member paths." };
    } catch { return { warning: "Cannot verify task worktree member paths." }; }
    repos.push({ ...repo, root, rel: relativeCheckout(ws.checkoutRoot, root), fallback: false });
  }
  // 数量不符也可能是 manifest 删掉了原成员，不能把剩余部分说成完整任务树。
  if (bases !== undefined && repos.length !== Object.keys(bases).length) return invalid;
  return repos.length ? repos : { warning: "No task worktree checkouts found. Check nonllis_worktree status." };
}

/**
 * 算出每个成员仓在会话里的视图（纯函数，见 spec/polyrepo.md §成员仓视图）。
 *
 * 无线：都指向主检出。有线：在 lines.repos 里按 id 找线内路径，目录存在就用它；
 * 不存在（线里没这个仓的检出）就回退主检出并标 fallback:true。
 * 这条线本来就不含某仓时（lines.repos 没声明它），用主检出且不标 fallback。
 */
export function repoViewsFor(
  disciplineRoot: string,
  config: ReposConfig,
  line: string | null,
): RepoView[] {
  const rootCanonical = canonicalPath(disciplineRoot);
  return config.repos.map((repo) => {
    const mainRoot = canonicalPath(resolve(rootCanonical, config.root, repo.path));
    const rel = relativeCheckout(rootCanonical, mainRoot);
    // manifest path 相对 config.root；Code root 拼接要的是相对纪律根的路径（含 config.root 前缀），
    // 所以单独算一份——有线时 rel 会变成线检出的相对路径，不能拿它当成员仓的 manifest path 用。
    const manifestPath = relativeCheckout(rootCanonical, mainRoot);

    if (line === null || config.lines === undefined) {
      return { id: repo.id, label: repo.label, path: manifestPath, root: mainRoot, rel, fallback: false };
    }

    const lineRepo = config.lines.repos.find((item) => item.id === repo.id);
    if (lineRepo === undefined) {
      // 这条线本来就不含该仓：主检出是正常落点，不算回退。
      return { id: repo.id, label: repo.label, path: manifestPath, root: mainRoot, rel, fallback: false };
    }

    const lineRootRaw = resolve(rootCanonical, config.lines.dir, line, lineRepo.path);
    if (!isDirectory(lineRootRaw)) {
      // 线检出目录缺失：回退主检出，让注入能标 (main checkout fallback)。
      return { id: repo.id, label: repo.label, path: manifestPath, root: mainRoot, rel, fallback: true };
    }
    const lineRoot = canonicalPath(lineRootRaw);
    return {
      id: repo.id,
      label: repo.label,
      path: manifestPath,
      root: lineRoot,
      rel: relativeCheckout(rootCanonical, lineRoot),
      fallback: false,
    };
  });
}

/**
 * polyrepo 入口：先跑既有 resolveWorkspace（根仓双根不变），再叠加 manifest 视图。
 *
 * 为什么不直接读 process.env：运行时由调用方（index.ts 的 session_start）传进来即可，
 * 单测就能喂假 env；放在这里读会让函数与全局状态耦合、难以复现 env 指错线的场景。
 * 任何异常都降级成 {...base, cwd}，绝不阻塞会话启动（与 resolveWorkspace 的降级原则一致）。
 */
export async function resolvePolyWorkspace(
  exec: ExecFn,
  disciplineRoot: string,
  cwd: string,
  sessionKey: string,
  env: Record<string, string | undefined>,
): Promise<Workspace> {
  const base = await resolveWorkspace(exec, disciplineRoot, sessionKey);
  const cwdCanonical = canonicalPath(cwd);
  try {
    const result = loadReposConfig(disciplineRoot);
    if (!result.ok) {
      if (result.missing) {
        // 总回滚点：没 manifest 就是单仓，只多一个 cwd，其余字段一个不加。
        return { ...base, cwd: cwdCanonical };
      }
      // manifest 非法：可见降级，不抛；错误放 configError，交给注入层整段替换成 warning。
      // 此时不解析线，因此不设 lineWarning。
      return { ...base, cwd: cwdCanonical, configError: result.error };
    }

    const { line, source, warning } = resolveLine(
      disciplineRoot,
      cwdCanonical,
      result.config.lines,
      env,
    );
    const repos = repoViewsFor(disciplineRoot, result.config, line);
    return {
      ...base,
      cwd: cwdCanonical,
      line,
      lineSource: source,
      repos,
      // env 指错线不是 manifest 坏了：告警单独放 lineWarning，注入层只在 state 段首行出提示。
      ...(warning !== undefined ? { lineWarning: warning } : {}),
    };
  } catch {
    // 防御性兜底：任何意外（坏路径、fs 权限等）都退回单仓视图，不抛。
    return { ...base, cwd: cwdCanonical };
  }
}

/**
 * 解析工作区：`git worktree list --porcelain` 的首条为主工作树。
 * 任何失败都降级为单根，不抛异常。
 */
export async function resolveWorkspace(
  exec: ExecFn,
  checkoutRoot: string,
  sessionKey: string,
): Promise<Workspace> {
  const key = sanitizeSessionKey(sessionKey);
  const checkout = canonicalPath(checkoutRoot);
  let stdout: string | null = null;
  try {
    const result = await exec("git", ["worktree", "list", "--porcelain"], {
      cwd: checkout,
      timeout: GIT_TIMEOUT_MS,
    });
    if (result.code === 0) {
      stdout = result.stdout;
    }
  } catch {
    stdout = null;
  }
  if (stdout === null) {
    return fallbackWorkspace(checkout, key);
  }

  const parsed = parseWorktreeList(stdout);
  // 首条必须是真实存在的目录：prune 之后的残留记录不能拿来当 repoRoot
  if (parsed.main === null || !isDirectory(parsed.main)) {
    return fallbackWorkspace(checkout, key);
  }
  // 裸仓（bare + linked worktree）：没有主工作树，收口指令无处执行 → 降级单根
  if (parsed.entries[0].bare) {
    return fallbackWorkspace(checkout, key);
  }
  const main = canonicalPath(parsed.main);
  if (main === checkout) {
    return { checkoutRoot: checkout, repoRoot: checkout, isWorktree: false, sessionKey: key };
  }
  // 只有「第 2..N 条 linked worktree」才算 worktree：monorepo 子目录自带 `.nonllis/` 时
  // checkoutRoot 既不是主工作树也不在列表里，必须降级，否则会把子目录误判成 worktree。
  const isLinked = parsed.entries
    .slice(1)
    .some((entry) => canonicalPath(entry.path) === checkout);
  if (!isLinked) {
    return fallbackWorkspace(checkout, key);
  }
  return { checkoutRoot: checkout, repoRoot: main, isWorktree: true, sessionKey: key };
}

/** 任意 checkout 路径相对 repoRoot 的展示路径（posix 分隔符）。 */
export function relativeCheckout(repoRoot: string, checkoutRoot: string): string {
  const rel = relative(repoRoot, checkoutRoot);
  return rel === "" ? "." : rel.split("\\").join("/");
}

/** checkout 相对 repoRoot 的展示路径：主 checkout 为 `.`，worktree 为 `../x-wt/slug` 之类的 posix 路径。 */
export function checkoutRelPath(ws: Workspace): string {
  return relativeCheckout(ws.repoRoot, ws.checkoutRoot);
}

/** repoRoot 的目录名（注入里 `worktree of <name>` 用）。 */
export function repoName(ws: Workspace): string {
  return basename(ws.repoRoot);
}

/**
 * 在任意目录跑 `git worktree list --porcelain`，列出该仓库的全部 worktree 记录；
 * 非 git / 命令失败返回空数组（调用方降级）。Step 0.8 的 doctor 需要按成员仓根查询，
 * 不能绑死在 ws.checkoutRoot 上，所以单独抽一个入口。
 */
export async function worktreeListOf(exec: ExecFn, dir: string): Promise<WorktreeEntry[]> {
  try {
    const result = await exec("git", ["worktree", "list", "--porcelain"], {
      cwd: dir,
      timeout: GIT_TIMEOUT_MS,
    });
    if (result.code !== 0) {
      return [];
    }
    return parseWorktreeList(result.stdout).entries;
  } catch {
    return [];
  }
}

/** 列出当前仓库的全部 worktree 记录；非 git / 命令失败返回空数组（调用方降级）。 */
export async function listWorktrees(exec: ExecFn, ws: Workspace): Promise<WorktreeEntry[]> {
  return worktreeListOf(exec, ws.checkoutRoot);
}

/** 关联检出的 .git 和管理目录里的 gitdir 必须互相指向，防止目录搬移后误读旧登记。 */
export function checkoutLocationMatches(dir: string): boolean {
  try { return gitDirectory(dir) !== false; }
  catch { return false; }
}

// 没有 Git 的普通项目仍可读取本地任务。只有已知损坏或指向其他检出的标记才拒绝。
function gitDirectory(dir: string): string | null | false {
  const file = resolve(dir, ".git");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isDirectory()) return file;
  if (!stat.isFile()) return false;
  const link = /^gitdir: (.+)$/.exec(readMetadataText(file).trimEnd());
  if (!link) return false;
  const admin = resolve(dir, link[1]);
  // 子模块与独立 git-dir 也使用文件形式的 .git，但没有 worktree 专用的 commondir。
  if (!existsSync(resolve(admin, "commondir"))) return admin;
  const back = readMetadataText(resolve(admin, "gitdir")).trimEnd();
  return realpathSync(resolve(admin, back)) === file ? admin : false;
}

/** 只在本次查询内比较检出。换分支会替换 HEAD，普通文件改动和索引刷新不应使快照失效。 */
export function checkoutStamp(root: string, repos?: RepoView[]): string {
  const roots = new Set([root, ...(repos ?? []).map(repo => repo.root)]);
  function stamp(file: string) {
    const stat = lstatSync(file, { bigint: true });
    return [stat.dev, stat.ino, stat.birthtimeNs, stat.isFile() ? stat.ctimeNs : 0n].join("/");
  }
  return JSON.stringify([...roots].map(dir => {
    try {
      if (realpathSync(dir) !== dir) return false;
      const admin = gitDirectory(dir);
      if (!admin) return admin;
      return [dir, stamp(resolve(dir, ".git")), stamp(resolve(admin, "HEAD"))];
    } catch { return false; }
  }));
}

/** Git 会从独立子项目向上找到外层仓库。只在当前项目本身是该仓检出时才跨工作树读任务。 */
export async function projectWorktrees(
  exec: ExecFn, ws: Workspace, missing?: WorktreeEntry[], target?: string,
): Promise<WorktreeEntry[]> {
  const entries = await listWorktrees(exec, ws);
  if (!entries.length || entries[0].bare || canonicalPath(entries[0].path) !== ws.repoRoot ||
      !entries.some(entry => canonicalPath(entry.path) === ws.checkoutRoot)) return [];
  // 未 prune 的旧地址可能已被另一项目复用。向每个候选检出确认顶层目录和 Git 公共目录。
  const identity = async (cwd: string, entry?: WorktreeEntry) => {
    try {
      if (!checkoutLocationMatches(cwd)) return null;
      // 查询返回时分支可能已经切换。只观察 Git 列出的候选，不能预先探测指针里的任意目录。
      const before = checkoutStamp(cwd);
      const args = ["rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir"];
      if (entry) args.push("--symbolic-full-name", "HEAD");
      const result = await exec("git", args, { cwd, timeout: GIT_TIMEOUT_MS });
      if (before !== checkoutStamp(cwd)) return null;
      const [top, common, ref] = result.stdout.trimEnd().split("\n");
      if (entry && ref !== (entry.detached ? "HEAD" : "refs/heads/" + entry.branch)) return null;
      if (result.code === 0 && top && common && canonicalPath(top) === cwd) return canonicalPath(common);
    } catch { /* 无法确认归属时不跨检出读取。 */ }
    return null;
  };
  const common = entries.length > 1 && await identity(ws.checkoutRoot);
  const confirmed = [];
  for (const entry of entries) {
    const dir = resolve(entry.path);
    if (target && dir !== target) continue;
    if (!existsSync(dir)) {
      missing?.push(entry);
      continue;
    }
    if (canonicalPath(dir) !== dir) continue;
    if (dir === ws.checkoutRoot || (common && await identity(dir, entry) === common)) confirmed.push(entry);
  }
  return confirmed;
}

/** 任务目录是否已提交到当前分支（`git ls-files --error-unmatch`）；非 git / 失败按「未提交」处理。 */
async function taskCommitted(exec: ExecFn, checkoutRoot: string, task: string): Promise<boolean> {
  try {
    const result = await exec(
      "git",
      ["ls-files", "--error-unmatch", "--", `.nonllis/tasks/${task}`],
      { cwd: checkoutRoot, timeout: GIT_TIMEOUT_MS },
    );
    return result.code === 0;
  } catch {
    return false;
  }
}

/**
 * `archive` / `journal` 这类「仓库级动作」在 worktree 里执行时的拒绝文案。
 * 文案即契约（测试按子串断言）：必须给出当前分支、主 checkout 绝对路径与下一步；
 * archive 还要说明任务目录是否已提交到分支（未提交才追加「先提交再合流」那行）。
 */
export async function repoLevelActionError(
  exec: ExecFn,
  ws: Workspace,
  action: "archive" | "journal",
  task?: string,
): Promise<string> {
  const branchName = await branch(exec, ws.checkoutRoot);
  // 分离头也有有效的 Git 查询结果，仍需与可合流的分支区别显示。
  const where = branchName === null || branchName === "HEAD" ? "detached HEAD" : branchName;
  const head = `${action} is a repo-level action; this checkout is a worktree (${where}).`;
  if (action === "archive") {
    const lines = [head, `Run it in the main checkout: ${ws.repoRoot}`];
    if (task === undefined) {
      lines.push("The task directory lives on the task branch: commit it there, merge into main, then archive in the main checkout.");
    } else {
      const committed = await taskCommitted(exec, ws.checkoutRoot, task);
      lines.push(
        committed
          ? "The task directory is committed on this branch: merge it into main, then archive in the main checkout."
          : "The task directory is not committed on this branch yet — commit it, merge it into main, then archive in the main checkout.",
      );
    }
    return lines.join("\n");
  }
  return [
    head,
    `Run it in the main checkout: ${ws.repoRoot} (the nonllis_journal tool there, or /nonllis-journal).`,
    "Commit oids are validated against the same repository, so nothing needs to be rewritten.",
  ].join("\n");
}
