/**
 * context.ts — 注入文本构造：nonllis_state（每轮）/ nonllis_startup（仅首轮）/ warning。
 *
 * 设计（design.md §3.3）：
 * - section 值是**裸文本**，不含外层 XML 标签——pi 会按 sections 的 key 名自动包裹（design-notes F3），
 *   自己再包一层会变成双层标签。
 * - 文本只由盘上状态决定：不含时间戳、随机值；状态不变则字节不变（PRD §3.1 注入稳定性）。
 * - 可见降级：
 *   - active 指针指向不存在的目录 → 视为 no_task，段首加一行 `Stale pointer ignored: <name>`
 *     （只读快照保留指针，见 design.md §9）。
 *   - active 任务的 task.json 损坏 → 整段替换为 [nonllis-warning]，说清哪个文件、什么问题、建议命令。
 *   - polyrepo（design.md §3）：startup 多一行 Line: 与每成员仓一行 Repo:（替代纪律根的 Branch:）；
 *     state 多 configError / lineWarning 两种可见降级。单仓形态逐字节不变（既有完整快照是护栏）。
 */

import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { readMetadataText } from "./atomic.ts";
import { checkedPath } from "./close-files.ts";
import { dirname, join, resolve, sep } from "node:path";
import { loadReposConfig } from "./repos-config.ts";
import { safeRelativePath } from "./provision.ts";
import { formatSpecList } from "./spec-routing.ts";
import { readAllPointers } from "./pointers.ts";
import { readActiveTask, readTaskJson, TASKS_DIR, taskDir } from "./tasks.ts";
import type { Tier } from "./tier.ts";
import { checkoutRelPath, relativeCheckout, repoName, type RepoView, type Workspace } from "./workspace.ts";
import { workflowTier, type ResolvedWorkflow } from "./workflow.ts";

/** 任务目录里可能出现的产物（design.md §2：prd/design 可选，research/ 可选）。 */
const ARTIFACT_NAMES = ["prd.md", "design.md", "research"];

/** `.nonllis/` 下的固定路径（design.md §2）。 */
const SPEC_INDEX = ".nonllis/spec/index.md";
const WORKSPACE_DIR = ".nonllis/workspace/non";

/** journal 尚未建立时的占位文本。 */
const NO_JOURNAL = "(no journal yet)";
/** 非 git 仓库时 branch / dirty 的占位（design.md §9 错误矩阵最后一行）。 */
const N_A = "n/a";

/** 目录才认（spec 层目录 / 成员仓目录判据）；stat 失败一律按不存在处理，不阻塞注入。 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** 单个成员仓的 git 查询结果（startup 段用；detached 由调用方从 branch === "HEAD" 标出）。 */
export interface RepoGitState {
  branch: string | null;
  dirty: number | null;
  detached?: boolean;
}

/** 带 id 的版本，供 index.ts 按 ws.repos 顺序组装、buildStartupSection 按 id 对齐。 */
export interface RepoGitInfo extends RepoGitState {
  id: string;
}

/**
 * startup 段的 git 输入：单仓一个结果，polyrepo 一份 repos 数组，非 git 传 null。
 * 用联合而不是可选字段，是为了让既有调用点（传单对象 / null）的输出逐字节不变。
 */
export type StartupGitInput =
  | { branch: string | null; dirty: number | null }
  | { repos: RepoGitInfo[] }
  | null;

/**
 * startup 段需要的额外信息。Workspace 刻意不存 manifest（保持既有字段与 return 不变），
 * 所以 lines.dir / lines.env 由调用方从 repos.json 同步读出后传进来。
 */
export interface StartupOpts {
  linesDir?: string;
  linesEnv?: string;
}

// ---------------------------------------------------------------------------
// warning 段
// ---------------------------------------------------------------------------

/** 构造可见降级的 warning 文本：说清哪个文件、什么问题、建议命令。 */
export function buildWarning(lines: string[]): string {
  return ["[nonllis-warning]", ...lines].join("\n");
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
 * `Code root:` 行（`spec/worktree.md` §任务根与代码根）：告诉模型代码实际在哪。
 * - 单仓：任务目录不在会话 checkout 之下时，给出任务根所在 checkout 的绝对路径
 *   （主仓会话里的 worktree 任务，或 worktree 会话里的主仓任务）；
 * - polyrepo：task.json 的 `worktree_path`（任务树脚本写的相对纪律根路径）可信时，
 *   按 manifest 顺序只列参与建树的成员仓代码根；
 * - 任务就在会话 cwd 所在 checkout 且无 worktree_path 时返回 null（注入字节不变）。
 */
function buildCodeRootLine(
  ws: Workspace,
  taskDirPath: string | null,
  taskCheckoutRel: string | null,
  treeRepos: RepoView[] | null,
): string | null {
  if (taskDirPath === null) {
    return null;
  }
  if (ws.repos !== undefined) {
    if (treeRepos === null) {
      return null;
    }
    const roots = treeRepos.map((repo) => `${repo.id}=${repo.root}`);
    return `Code root: ${roots.join(", ")}`;
  }
  if (taskCheckoutRel === null) {
    return null;
  }
  return `Code root: ${join(ws.repoRoot, taskCheckoutRel)}`;
}

// ---------------------------------------------------------------------------
// nonllis_state（每轮）
// ---------------------------------------------------------------------------

/** 供 buildStateSection 使用的输入。 */
/** `Worktree env:` 行的输入（provision.ts 的状态文件字段，见 `spec/worktree.md` §状态文件）。 */
export interface WorktreeEnvInput {
  slot?: number;
  ports?: Record<string, number>;
  project?: string;
  env?: string[];
}

export interface StateInput {
  /** 只在当前绑定和工作流状态块均可用于本轮操作时通知，诊断分支不会触发。 */
  onReady?: () => void;
  /** 会话任务的已核实路径，与项目追加规则分开。 */
  taskPaths?: string;
  /** 一次会话的工作区视图（checkout 根 + 主 checkout 根 + sessionKey）。 */
  ws: Workspace;
  /** 已解析的 workflow（来自 resolveWorkflow）。 */
  workflow: ResolvedWorkflow;
  coreOnly?: boolean;
  /** 活动任务的 worktree 装配状态（状态文件可读时才传；单仓与 polyrepo 任务树都有）。 */
  worktreeEnv?: WorktreeEnvInput;
  /** 按改动文件路由到的 spec 路径（相对 spec 根）；空 / 未采到不传。 */
  specsToRead?: string[];
}

/**
 * `Worktree env:` 行：字段固定顺序 slot → ports → project → env，缺省跳过；全空返回 null。
 * 端口按状态文件里的对象顺序（即配置顺序），无时间戳——同盘两次构造字节一致。
 */
export function buildWorktreeEnvLine(env: WorktreeEnvInput): string | null {
  const parts: string[] = [];
  if (env.slot !== undefined) {
    parts.push(`slot=${env.slot}`);
  }
  if (env.ports !== undefined && Object.keys(env.ports).length > 0) {
    parts.push(`ports=${Object.entries(env.ports).map(([name, port]) => `${name}:${port}`).join(",")}`);
  }
  if (env.project !== undefined && env.project !== "") {
    parts.push(`project=${env.project}`);
  }
  if (env.env !== undefined && env.env.length > 0) {
    parts.push(`env=${env.env.join(",")}`);
  }
  return parts.length === 0 ? null : `Worktree env: ${parts.join(" ")}`;
}

/**
 * 构造每轮注入的状态段。
 *
 * 形态（design.md §3.3）：
 *   Stale pointer ignored: <name>   ← 仅当本轮忽略失效指针
 *   Status: no_task | planning | in_progress
 *   Task: <name> (<title>)          ← no_task 时省略
 *   Artifacts: prd.md, design.md    ← 任务目录实际存在的产物
 *   Next: <面包屑块首行>            ← 缺块时写 [missing workflow-state:<status> block in <file>]
 *
 *   <面包屑块正文>
 *   <workflow.local.md 内容，若存在>
 *
 * active 任务的 task.json 损坏 → 返回 [nonllis-warning] 段而不是状态段。
 */
export function buildStateSection(input: StateInput): string {
  const { ws, workflow } = input;

  // manifest（repos.json）非法是最高优先级的可见降级：整段替换为 warning。
  if (ws.configError !== undefined) {
    return buildWarning([
      `repos.json is invalid: ${ws.configError}`,
      "Fix or remove .nonllis/repos.json — until then nonllis runs in single-repo mode.",
    ]);
  }

  const active = readActiveTask(ws, { readOnly: true });
  if (active?.conflict) return buildWarning([active.conflict]);

  // 只读模式保留失效指针，避免 Hook 在工具核对目录和客户线之前改变项目，
  // 状态按 no_task 继续，不算损坏
  const staleName = active !== null && active.stale ? active.name : null;
  // 指针失效但任务其实活在别的 checkout（worktree）→ 只在本 checkout 视为无任务，不谎称已清理
  const staleShared = active !== null && active.stale && active.sharedElsewhere === true;

  // 确定当前状态；active 任务的数据损坏则整段降级为 warning（design 原则 5：可见降级）
  let status: string;
  let taskName: string | null = null;
  let taskTitle: string | null = null;
  let taskDirPath: string | null = null;
  let taskTier: Tier | undefined;
  let treeRepos: RepoView[] | null = null;
  if (active === null || active.stale || active.dir === null) {
    status = "no_task";
  } else {
    const read = readTaskJson(join(active.dir, "task.json"));
    if (!read.ok) {
      return buildWarning([
        `Active task ${active.name} is broken: ${read.problem}`,
        `Fix or remove .nonllis/tasks/${active.name}/task.json`,
      ]);
    }
    // 已完成任务不再参与工作树归属核验，不能用旧路径构造代码根。保留项目自己的完成态约束。
    if (read.task.status === "completed") {
      const block = workflow.source === "project" ? workflow.blocks.get("completed") : undefined;
      return buildWarning([
        "Stale pointer ignored: " + active.name + " is completed. Verify task status before continuing.",
        ...(block ? [block.trim()] : []),
        ...(workflow.local ? [workflow.local.trim()] : []),
      ]);
    }
    status = read.task.status;
    taskName = read.task.name;
    taskTitle = read.task.title;
    taskDirPath = active.dir;
    taskTier = read.task.tier;
    const path = safeRelativePath(read.task.extra?.worktree_path);
    if (ws.repos && path !== null) {
      const members = taskTreeRepos(ws, path, read.task.extra?.worktree_bases, active.line ?? read.task.line ?? ws.line);
      if ("warning" in members) return buildWarning([members.warning]);
      treeRepos = members;
    }
  }

  // Artifacts：任务目录实际存在的产物文件/目录（任务目录可能在别的 checkout）
  const artifacts: string[] = [];
  if (taskName !== null && taskDirPath !== null) {
    for (const artifactName of ARTIFACT_NAMES) {
      if (existsSync(join(taskDirPath, artifactName))) {
        artifacts.push(artifactName);
      }
    }
  }

  // 任务目录不在本 checkout 时标出它实际所在的 checkout（背景见 `spec/worktree.md`）。
  // 单仓沿用既有反推；polyrepo 下任务目录恒在纪律根（checkoutRoot）之下，优先看是否落在某成员仓里。
  const taskCheckoutRel =
    taskDirPath === null || taskDirPath.startsWith(ws.checkoutRoot + sep)
      ? null
      : relativeCheckout(ws.repoRoot, dirname(dirname(dirname(taskDirPath))));
  let taskWhere: string | null;
  if (ws.repos !== undefined) {
    // 用 ws.repos === undefined 判单仓；line 为 null 时仍是 polyrepo，不能靠真值判断。
    const inRepo =
      taskDirPath === null
        ? undefined
        : ws.repos.find(
            (repo) => taskDirPath === repo.root || taskDirPath.startsWith(repo.root + sep),
          );
    taskWhere = inRepo === undefined ? null : ` (in ${inRepo.id})`;
  } else {
    taskWhere =
      taskCheckoutRel === null
        ? null
        : taskCheckoutRel === "."
          ? " (in the main checkout)"
          : ` (in worktree ${taskCheckoutRel})`;
  }

  // Next 行 + 面包屑正文来自 workflow.md 的当前状态块；缺块可见报错，不静默兜底。
  // 内置块的档位分支只按当前档位精简，项目覆盖与 workflow.local.md 始终保留原文。
  const block = workflow.source === "package"
    ? narrowWorkflowBlock(workflow.blocks.get(status), status, taskTier ?? "normal")
    : workflow.blocks.get(status);
  // 首行已在 Next 展示。只有内置块能省去这一行，项目覆盖应保留完整正文。
  const trimmed = block?.trim();
  const [first, ...rest] = trimmed?.split("\n") ?? [];
  const body = workflow.source === "package" ? rest.join("\n").trim() : trimmed;
  const nextLine = block === undefined
    ? `[missing workflow-state:${status} block in ${workflow.file}] Stop and restore it before acting.`
    : first?.trim() || `(empty workflow-state block) Stop and restore ${status} in ${workflow.file} before acting.`;

  const lines: string[] = [];
  // env 指向不存在的线目录：提示放首行（在 Stale pointer 之前），不改后续状态判定。
  if (ws.lineWarning !== undefined) {
    lines.push(`Line ignored: ${ws.lineWarning}`);
  }
  if (staleName !== null) {
    const reason = staleShared ? "its task directory lives in another checkout" : "read-only snapshot";
    lines.push(`Stale pointer ignored: ${staleName} (${reason}). Verify task before editing.`);
  }
  lines.push(`Status: ${status}`);
  if (status === "no_task") lines.push(`Spec index: ${SPEC_INDEX}`);
  // 未定线会话跟随 active 任务的线（`spec/polyrepo.md` §注入契约）：任务在线目录 →
  // 每轮声明会话当前线，spec 分层与代码落点由既有契约（shared 通用规范 + lines/<line> 业务契约）驱动。
  // 有线会话 / 无 active / 平铺任务不出现本行（state 段字节不变）；finish 清指针后自然消失。
  if (ws.line === null && taskName !== null && active !== null && typeof active.line === "string") {
    lines.push(`Line: ${active.line} (from active task)`);
  }
  if (taskName !== null && taskTitle !== null) {
    lines.push(`Task: ${taskName} (${taskTitle})${taskWhere ?? ""}`);
  }
  // Code root 行（`spec/worktree.md` §任务根与代码根）：任务根 ≠ 会话 cwd 所在 checkout、
  // 或 polyrepo 任务树绑定存在时，告诉模型代码在哪；两者都不成立时不出本行（注入字节不变）。
  const codeRootLine = buildCodeRootLine(ws, taskDirPath, taskCheckoutRel, treeRepos);
  // Core 不能从仅供兼容的旧镜像推导代码根。跨检出和成员仓由宿主校验后提供 taskPaths。
  if (codeRootLine !== null && (!input.coreOnly || input.taskPaths)) {
    lines.push(codeRootLine);
  }
  // 装配状态行：有状态文件才出（无数据时注入字节与改造前一致）
  if (input.worktreeEnv !== undefined) {
    const envLine = buildWorktreeEnvLine(input.worktreeEnv);
    if (envLine !== null) {
      lines.push(envLine);
    }
  }
  // 档位行（背景见 `spec/tier.md` §注入）：只在 task.json 真的带 tier 时出现。
  // 旧任务不迁移，所以它们的注入字节与改造前逐字节一致。
  if (taskTier !== undefined) {
    lines.push(`Tier: ${taskTier}`);
  }
  // spec 路由行：改动文件命中 applies-to 的 spec（只给路径）；零命中不出行
  if (input.specsToRead !== undefined && input.specsToRead.length > 0) {
    lines.push(`Specs to read: ${formatSpecList(input.specsToRead)}`);
  }
  const others = buildOthersLine(ws, taskName);
  if (others !== null) {
    lines.push(others);
  }
  if (artifacts.length > 0) {
    lines.push(`Artifacts: ${artifacts.join(", ")}`);
  }
  if (input.coreOnly) {
    lines.push(status === "no_task" ? "Next: Read specs or nonllis_task status. No automatic adoption."
      : "Next: Read-only. Verify the original PRD and customer line before resuming with Workflow enabled.");
    if (workflow.source === "project") {
      lines.push("Project rules (.nonllis/workflow.md). Stop on conflict.");
      if (!body) lines.push(nextLine);
    }
  } else {
    lines.push(`Next: ${nextLine}`);
    if (staleName === null && ws.lineWarning === undefined && first?.trim()) input.onReady?.();
  }
  lines.push("");

  // 面包屑块正文（trim 掉块标签留下的首尾空白行）
  if (body) {
    lines.push(body);
    lines.push("");
  }
  if (input.taskPaths) lines.push(input.taskPaths, "");
  // workflow.local.md（项目特例追加，design.md D4）原样跟在面包屑之后
  if (workflow.local !== null) {
    lines.push(workflow.local.trim());
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

/** 只按当前档位精简内置 in_progress 块，保留通用规则与命中档位的分支。 */
function narrowWorkflowBlock(
  block: string | undefined,
  status: string,
  tier: Tier,
): string | undefined {
  if (block === undefined || status !== "in_progress") return block;
  const kept: string[] = [];
  for (const line of block.split("\n")) {
    const match = workflowTier(line);
    if (match && match !== tier) continue;
    kept.push(line);
  }
  return kept.join("\n");
}

/**
 * `Others:` 行——其他会话正在做的任务（只读视图，背景见 `spec/worktree.md`）。
 * 排序键固定（任务名），最多 3 条；任务目录读不到（已归档/已被删）不列入，由 `status` 报 anomaly。
 */
function buildOthersLine(ws: Workspace, ownTask: string | null): string | null {
  const rows: { task: string; status: string; checkout: string; line: string | null }[] = [];
  const seen = new Set<string>();
  for (const entry of readAllPointers(ws.repoRoot, !!ws.inspectionRoots)) {
    if (entry.key === ws.sessionKey || entry.pointer.task === ownTask || seen.has(entry.pointer.task)) {
      continue;
    }
    const base = resolve(ws.repoRoot, entry.pointer.checkout);
    if (ws.inspectionRoots) {
      if (!ws.inspectionRoots.has(base)) continue;
      try {
        const file = checkedPath(base, TASKS_DIR + "/" + entry.pointer.task + "/task.json");
        if (lstatSync(file).nlink !== 1) continue;
      } catch { continue; }
    }
    const dir = taskDir(base, entry.pointer.task);
    const read = readTaskJson(join(dir, "task.json"));
    if (!read.ok) {
      continue;
    }
    seen.add(entry.pointer.task);
    // 线标签取任务自己的 task.json.line（create 时写入）：别人的任务属于哪条客户线看它自己的档案，
    // 不能拿本会话的 ws.line 去标——平铺任务 / 别线的任务会被错标。旧 task.json 无 line 字段 → 不加标签。
    rows.push({
      task: entry.pointer.task,
      status: read.task.status,
      checkout: entry.pointer.checkout,
      line: typeof read.task.line === "string" ? read.task.line : null,
    });
  }
  if (rows.length === 0) {
    return null;
  }
  rows.sort((a, b) => a.task.localeCompare(b.task));
  const shown = rows.slice(0, 3).map((row) => {
    const checkout = row.checkout === "." ? "main" : row.checkout;
    // 三段式 `${task} (${status}, ${checkout}${lineTag})`；任务没有 line 字段（平铺 / 旧数据）→ 不加
    const lineTag = row.line !== null ? `, ${row.line}` : "";
    return `${row.task} (${row.status}, ${checkout}${lineTag})`;
  });
  if (rows.length > 3) {
    shown.push(`+${rows.length - 3} more`);
  }
  return `Others: ${shown.join(", ")}`;
}

// ---------------------------------------------------------------------------
// nonllis_startup（仅首轮）
// ---------------------------------------------------------------------------

/** journal 统计信息（由 readJournalInfo 从盘上算出）。 */
export interface JournalInfo {
  file: string;
  lines: number;
  sessions: number;
}

/** startup 段第 2 行的 journal 描述。 */
function formatJournalLine(info: JournalInfo | null): string {
  if (info === null) return NO_JOURNAL;
  return `${info.file} (${info.lines} lines, ${info.sessions} sessions)`;
}

/**
 * `Line:` 行——客户线身份与来源（design.md §3.1）。三态：
 *   hy (from cwd) / hy (from NONLLIS_LINE) / (none — …)
 * 用 ws.line === undefined 判单仓；line 为 null 表示多仓但无线，不能靠真值判断。
 * (none) 是受支持的形态（未定线会话可操作所有线的任务，start 后由 state 段跟随），
 * 只有配置客户线时才提示选线。
 */
export function formatLine(ws: Workspace, opts?: StartupOpts, coreOnly = false): string {
  if (ws.line !== undefined && ws.line !== null) {
    const source = ws.lineSource === "env" && opts?.linesEnv !== undefined
      ? `from ${opts.linesEnv}`
      : `from ${ws.lineSource ?? "cwd"}`;
    return `Line: ${ws.line} (${source})`;
  }
  // (none)：未定线是受支持的用法——所有线的任务都可操作，start 某条线的任务后
  // 会话即跟随该线（state 段 `Line: <l> (from active task)` 行）。
  if (coreOnly) return opts?.linesDir ? "Line: (none — read-only, see nonllis_line list)" : "Line: (none — read-only)";
  const tail = opts?.linesDir ? "; use nonllis_line use to select one" : "";
  return `Line: (none — all lines' tasks are operable; starting one adopts its line${tail})`;
}

/**
 * `Repo <id>:` 行——单个成员仓的分支/脏文件数（design.md §3.1）。
 * branch === "HEAD"（detached 时 git rev-parse 的返回）或 detached 标记 → `detached`；
 * null（非 git / 查询失败）→ `n/a`；fallback:true → 行尾 `(main checkout fallback)`。
 */
export function formatRepoLine(
  repo: RepoView,
  info: { branch: string | null; dirty: number | null; detached?: boolean },
): string {
  const detached = info.detached === true || info.branch === "HEAD";
  const branch = detached ? "detached" : info.branch ?? N_A;
  const dirty = info.dirty ?? N_A;
  const fallback = repo.fallback ? " (main checkout fallback)" : "";
  return `Repo ${repo.id}: ${branch} | dirty: ${dirty} paths${fallback}`;
}

/**
 * `Spec layers:` 行——只列存在的层，形态 `a → b`（design.md §3.3）。
 * 两层是**分工**不是覆盖（`.nonllis/spec/polyrepo-spec-layers.md`）：shared = 与分支无关的规范，
 * line = 该线业务契约；索引可以两层并存、各列各的，同一份内容不要两层各写一份。
 * 无线 / 线目录不存在 → 不出本行；shared 目录不存在则省略它。只做指针层，不做文件级合并。
 */
function specLayersLine(ws: Workspace): string | null {
  if (ws.line === undefined || ws.line === null) return null;
  const specRoot = join(ws.checkoutRoot, ".nonllis", "spec");
  const lineDir = join(specRoot, "lines", ws.line);
  if (!isDirectory(lineDir)) return null;
  const shared = join(specRoot, "shared");
  const layers = isDirectory(shared)
    ? [".nonllis/spec/shared/**", `.nonllis/spec/lines/${ws.line}/**`]
    : [`.nonllis/spec/lines/${ws.line}/**`];
  return `Spec layers: ${layers.join(" → ")}`;
}

/**
 * 构造首轮注入的 startup 段。
 *
 * 形态（design.md §3.3）：
 *   单仓（逐字节不变）：
 *     Checkout: main | <worktree 相对路径> (worktree of <repo 目录名>)
 *     Branch: <branch> | dirty: <n> paths
 *     Journal: .nonllis/workspace/non/journal-N.md (<lines> lines, <sessions> sessions)
 *     Spec index: .nonllis/spec/index.md
 *     Workflow: package default | .nonllis/workflow.md
 *   polyrepo（ws.repos 存在且传 repos 输入）：
 *     Checkout: main
 *     Line: hy (from cwd)
 *     Repo <id>: <branch> | dirty: <n> paths   ← 每成员仓一行，替代 Branch 行
 *     Journal: …
 *     Spec index: …
 *     Spec layers: …                             ← 仅 spec/lines/<line> 存在时
 *     Workflow: …
 *
 * @param ws          工作区视图（决定 Checkout 行；非 git / 主仓时只有一行 main）
 * @param gitInfo     单仓 branch/dirty 结果、polyrepo 的 repos 数组，或 null（非 git）
 * @param journalInfo journal 统计（调用方传 **repoRoot** 的统计）；null（还没建 journal）时显示 (no journal yet)
 * @param workflow    已解析的 workflow（决定 Workflow 行显示内置还是项目覆盖）
 * @param opts        polyrepo 的 lines.dir / lines.env（从 repos.json 读，不塞进 Workspace）
 */
export function buildStartupSection(
  ws: Workspace,
  gitInfo: StartupGitInput,
  journalInfo: JournalInfo | null,
  workflow: ResolvedWorkflow,
  opts?: StartupOpts,
  coreOnly = false,
): string {
  const source = coreOnly ? "off" : workflow.source === "project" ? ".nonllis/workflow.md" : "package default";
  const checkout = ws.isWorktree
    ? `${checkoutRelPath(ws)} (worktree of ${repoName(ws)})`
    : "main";

  // ws.repos === undefined 判单仓；即便有 repos 视图但调用方传单对象（如 manifest 非法）
  // 也走单仓形态——单仓既有 5 行一字不变（既有完整快照是护栏）。
  const poly = ws.repos !== undefined && gitInfo !== null && "repos" in gitInfo;
  const lines: string[] = [`Checkout: ${checkout}`];
  if (ws.repos !== undefined && gitInfo !== null && "repos" in gitInfo) {
    lines.push(formatLine(ws, opts, coreOnly));
    // 按成员仓视图顺序对齐查询结果：缺失的查询项补 n/a，避免行错位。
    const infoById = new Map(gitInfo.repos.map((r) => [r.id, r]));
    for (const repo of ws.repos) {
      const info = infoById.get(repo.id) ?? { branch: null, dirty: null };
      lines.push(formatRepoLine(repo, info));
    }
  } else {
    // 单仓形态：既有 Branch 行逐字节不变。
    const single = gitInfo !== null && "repos" in gitInfo ? null : gitInfo;
    lines.push(`Branch: ${single?.branch ?? N_A} | dirty: ${single?.dirty ?? N_A} paths`);
  }
  lines.push(`Journal: ${formatJournalLine(journalInfo)}`);
  lines.push(`Spec index: ${SPEC_INDEX}`);
  if (poly) {
    const specLayers = specLayersLine(ws);
    if (specLayers !== null) lines.push(specLayers);
  }
  lines.push(`Workflow: ${source}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// journal 统计（index.ts 组装 startup 段时调用）
// ---------------------------------------------------------------------------

/**
 * 读 journal 统计：取 `.nonllis/workspace/non/` 下 journal-N.md 中 N 最大的一份，
 * 数总行数与 `## Session N` 条目数。workspace/journal 未建立 → null；
 * 读盘出错也按 null 处理（startup 段不能被 journal 问题阻塞）。
 */
export function readJournalInfo(root: string): JournalInfo | null {
  let entries: string[];
  try {
    // 外部日志也会有合法的卷名。枚举前先核对目录，选卷后再核对文件自身。
    entries = readdirSync(checkedPath(root, WORKSPACE_DIR, true));
  } catch {
    return null;
  }
  let best: { file: string; n: number } | null = null;
  for (const name of entries) {
    const m = /^journal-(\d+)\.md$/.exec(name);
    if (m === null) continue;
    const n = Number(m[1]);
    if (best === null || n > best.n) best = { file: name, n };
  }
  if (best === null) return null;

  try {
    const file = checkedPath(root, WORKSPACE_DIR + "/" + best.file);
    if (lstatSync(file).nlink !== 1) return null;
    const text = readMetadataText(file);
    return {
      file: `${WORKSPACE_DIR}/${best.file}`,
      // 行数与 wc -l 语义一致：以换行符个数计（尾随换行不额外算一行）
      lines: text.split("\n").length - (text.endsWith("\n") ? 1 : 0),
      sessions: (text.match(/^## Session \d+/gm) ?? []).length,
    };
  } catch {
    return null;
  }
}
