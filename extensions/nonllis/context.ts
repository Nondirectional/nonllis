/**
 * context.ts — 注入文本构造：nonllis_state（每轮）/ nonllis_startup（仅首轮）/ warning。
 *
 * 设计（design.md §3.3）：
 * - section 值是**裸文本**，不含外层 XML 标签——pi 会按 sections 的 key 名自动包裹（design-notes F3），
 *   自己再包一层会变成双层标签。
 * - 文本只由盘上状态决定：不含时间戳、随机值；状态不变则字节不变（PRD §3.1 注入稳定性）。
 * - 可见降级：
 *   - active 指针指向不存在的目录 → 视为 no_task，段首加一行 `Stale pointer cleared: <name>`
 *     （指针本身已在 readActiveTask 里删除，design.md §9）。
 *   - active 任务的 task.json 损坏 → 整段替换为 [nonllis-warning]，说清哪个文件、什么问题、建议命令。
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readActiveTask, readTaskJson, TASKS_DIR } from "./tasks.ts";
import type { ResolvedWorkflow } from "./workflow.ts";

/** 任务目录里可能出现的产物（design.md §2：prd/design 可选，research/ 可选）。 */
const ARTIFACT_NAMES = ["prd.md", "design.md", "research"];

/** `.nonllis/` 下的固定路径（design.md §2）。 */
const SPEC_INDEX = ".nonllis/spec/index.md";
const WORKSPACE_DIR = ".nonllis/workspace/non";

/** journal 尚未建立时的占位文本。 */
const NO_JOURNAL = "(no journal yet)";
/** 非 git 仓库时 branch / dirty 的占位（design.md §9 错误矩阵最后一行）。 */
const N_A = "n/a";

// ---------------------------------------------------------------------------
// warning 段
// ---------------------------------------------------------------------------

/** 构造可见降级的 warning 文本：说清哪个文件、什么问题、建议命令。 */
export function buildWarning(lines: string[]): string {
  return ["[nonllis-warning]", ...lines].join("\n");
}

// ---------------------------------------------------------------------------
// nonllis_state（每轮）
// ---------------------------------------------------------------------------

/** 供 buildStateSection 使用的输入。 */
export interface StateInput {
  /** 项目根（含 `.nonllis/`）。 */
  root: string;
  /** 已解析的 workflow（来自 resolveWorkflow）。 */
  workflow: ResolvedWorkflow;
}

/**
 * 构造每轮注入的状态段。
 *
 * 形态（design.md §3.3）：
 *   Stale pointer cleared: <name>   ← 仅当本轮清掉了失效指针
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
  const { root, workflow } = input;
  const active = readActiveTask(root);

  // 指针 stale：readActiveTask 已删掉指针，这里把这件事说给模型听（design.md §9），
  // 状态按 no_task 继续，不算损坏
  const staleCleared = active !== null && active.stale ? active.name : null;

  // 确定当前状态；active 任务的数据损坏则整段降级为 warning（design 原则 5：可见降级）
  let status: string;
  let taskName: string | null = null;
  let taskTitle: string | null = null;
  if (active === null || active.stale) {
    status = "no_task";
  } else {
    const read = readTaskJson(join(root, TASKS_DIR, active.name, "task.json"));
    if (!read.ok) {
      return buildWarning([
        `Active task ${active.name} is broken: ${read.problem}`,
        `Fix or remove .nonllis/tasks/${active.name}/task.json`,
      ]);
    }
    status = read.task.status;
    taskName = read.task.name;
    taskTitle = read.task.title;
  }

  // Artifacts：任务目录实际存在的产物文件/目录
  const artifacts: string[] = [];
  if (taskName !== null) {
    const dir = join(root, TASKS_DIR, taskName);
    for (const artifactName of ARTIFACT_NAMES) {
      if (existsSync(join(dir, artifactName))) {
        artifacts.push(artifactName);
      }
    }
  }

  // Next 行 + 面包屑正文来自 workflow.md 的当前状态块；缺块可见报错，不静默兜底
  const block = workflow.blocks.get(status);
  const nextLine =
    block === undefined
      ? `[missing workflow-state:${status} block in ${workflow.file}]`
      : firstNonEmptyLine(block) ?? "(empty workflow-state block)";

  const lines: string[] = [];
  if (staleCleared !== null) {
    lines.push(`Stale pointer cleared: ${staleCleared}`);
  }
  lines.push(`Status: ${status}`);
  if (taskName !== null && taskTitle !== null) {
    lines.push(`Task: ${taskName} (${taskTitle})`);
  }
  if (artifacts.length > 0) {
    lines.push(`Artifacts: ${artifacts.join(", ")}`);
  }
  lines.push(`Next: ${nextLine}`);
  lines.push("");

  // 面包屑块正文（trim 掉块标签留下的首尾空白行）
  if (block !== undefined) {
    lines.push(block.trim());
    lines.push("");
  }
  // workflow.local.md（项目特例追加，design.md D4）原样跟在面包屑之后
  if (workflow.local !== null) {
    lines.push(workflow.local.trim());
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

/** 取文本第一个非空行（`Next:` 行的来源）。 */
function firstNonEmptyLine(text: string): string | null {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed !== "") {
      return trimmed;
    }
  }
  return null;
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
 * 构造首轮注入的 startup 段。
 *
 * 形态（design.md §3.3）：
 *   Branch: <branch> | dirty: <n> paths
 *   Journal: .nonllis/workspace/non/journal-N.md (<lines> lines, <sessions> sessions)
 *   Spec index: .nonllis/spec/index.md
 *   Workflow: package default | .nonllis/workflow.md
 *
 * @param root        项目根（决定 journal/spec 的相对路径展示）
 * @param gitInfo     branch/dirty 查询结果；null（非 git 仓库）时显示 n/a
 * @param journalInfo journal 统计；null（还没建 journal）时显示 (no journal yet)
 * @param workflow    已解析的 workflow（决定 Workflow 行显示内置还是项目覆盖）
 */
export function buildStartupSection(
  root: string,
  gitInfo: { branch: string | null; dirty: number | null } | null,
  journalInfo: JournalInfo | null,
  workflow: ResolvedWorkflow,
): string {
  void root; // 保留参数：路径常量当前按 design 固定，未来如需按 root 定制可启用
  const branchText = gitInfo?.branch ?? N_A;
  const dirtyText = gitInfo?.dirty ?? N_A;
  const source = workflow.source === "project" ? ".nonllis/workflow.md" : "package default";

  return [
    `Branch: ${branchText} | dirty: ${dirtyText} paths`,
    `Journal: ${formatJournalLine(journalInfo)}`,
    `Spec index: ${SPEC_INDEX}`,
    `Workflow: ${source}`,
  ].join("\n");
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
  const dir = join(root, WORKSPACE_DIR);
  let entries: string[];
  try {
    entries = readdirSync(dir);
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
    const text = readFileSync(join(dir, best.file), "utf8");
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
