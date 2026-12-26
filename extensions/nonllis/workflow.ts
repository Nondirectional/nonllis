/**
 * workflow.ts — workflow.md 的定位与 [workflow-state:*] 块解析。
 *
 * 设计（design.md §3.4）：
 * - 定位顺序：项目覆盖 `.nonllis/workflow.md` 优先；否则按派发模式选择包内 workflow.md 或 workflow-solo.md。
 *   `workflow.local.md` 只在项目根找（它是"项目特例追加"，package 级没有意义）。
 * - 工作流文件是唯一事实源：缺块就是缺块，代码不内置任何兜底文案，
 *   由上层（context.ts）在注入文本里写明 `[missing workflow-state:<status> block in <file>]`。
 *
 * 本模块是纯函数（只做字符串处理 + 文件读取），不做写操作；单测直接喂字符串。
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ompRoleNames } from "../../delegate/skills.mjs";
import type { DelegateMode } from "../../delegate/toggle.ts";
import type { Capabilities } from "./capabilities.ts";
import type { Tier } from "./tier.ts";

/** workflow 块标签允许的字符：`[workflow-state:planning]` 里的 `planning` 部分。 */
const STATUS_NAME = "[A-Za-z0-9_-]+";

/**
 * 解析文本里的所有 [workflow-state:STATUS]...[/workflow-state:STATUS] 块。
 *
 * 规则（design.md §3.4）：
 * - 正文用 DOTALL 语义匹配（`.` 也吃换行）；
 * - 同名块出现多次时取第一个（后出现的忽略，避免项目覆盖文件里手滑写两份导致注入翻倍）；
 * - 结束标签不匹配的块（比如忘了写 `[/workflow-state:x]`）整体跳过；
 * - 状态名 `[A-Za-z0-9_-]+` 之外的字符不允许，所以未知状态（如 `[workflow-state:foo bar]`）不会误匹配。
 *
 * 返回 Map<status, 块正文（不含标签行；保留内部换行与缩进，由上层 trim）>。
 */
export function parseWorkflowBlocks(text: string): Map<string, string> {
  const blocks = new Map<string, string>();
  // 全局正则逐个扫块；\1 反向引用保证开闭标签的状态名一致
  const pattern = new RegExp(
    `\\[workflow-state:(${STATUS_NAME})\\]([\\s\\S]*?)\\[/workflow-state:\\1\\]`,
    "g",
  );
  for (const match of text.matchAll(pattern)) {
    const status = match[1];
    if (!blocks.has(status)) {
      blocks.set(status, match[2]);
    }
  }
  return blocks;
}

/** workflow.md 的来源：项目覆盖还是 package 内置。 */
export type WorkflowSource = "project" | "package";

/**
 * resolveWorkflow 的返回值。
 * - `source` / `file`：主 workflow.md 的来源与绝对路径；
 * - `blocks`：主文件解析出的所有块；
 * - `local`：`.nonllis/workflow.local.md` 的全文（不存在为 null）；
 * - `missing`：调用方关心的 status 里哪些块缺失（由调用方传入关心的状态集合）。
 */
export interface ResolvedWorkflow {
  source: WorkflowSource;
  file: string;
  blocks: Map<string, string>;
  local: string | null;
  missing: string[];
}

/**
 * 定位并解析 workflow.md。
 *
 * @param root        项目根（含 `.nonllis/` 的目录）
 * @param packageRoot package 根（内置 workflow.md 所在目录）
 * @param statuses    调用方关心的状态集合（如 ["no_task","planning","in_progress"]），用于计算 missing
 */
export function resolveWorkflow(
  root: string,
  packageRoot: string,
  statuses: readonly string[],
  solo = false,
  coreOnly = false,
): ResolvedWorkflow {
  const projectFile = join(root, ".nonllis", "workflow.md");
  const packageFile = join(packageRoot, solo ? "workflow-solo.md" : "workflow.md");

  let source: WorkflowSource;
  let file: string;
  let text: string;
  if (existsSync(projectFile)) {
    // 项目覆盖：整体替换默认 workflow（design.md D4）
    source = "project";
    file = projectFile;
    text = readFileSync(projectFile, "utf8");
  } else {
    source = "package";
    file = packageFile;
    // 内置文件随 package 发布，理论上一定存在；防御性兜底为空文本（各状态块都会报 missing）
    text = !coreOnly && existsSync(packageFile) ? readFileSync(packageFile, "utf8") : "";
  }

  const localFile = join(root, ".nonllis", "workflow.local.md");
  const local = existsSync(localFile) ? readFileSync(localFile, "utf8") : null;

  const blocks = parseWorkflowBlocks(text);
  const missing = statuses.filter((status) => !blocks.has(status));

  return { source, file, blocks, local, missing };
}

/** 启动回执与后续轮次共用同一套内置规则。项目块和追加项不是宿主模板。 */
export function hostWorkflow(
  root: string, packageRoot: string, statuses: readonly string[],
  host: Capabilities["host"], delegation: DelegateMode, coreOnly = false,
): ResolvedWorkflow {
  const solo = delegation === "off" || typeof delegation === "object";
  const workflow = resolveWorkflow(root, packageRoot, statuses, solo, coreOnly);
  if (workflow.source === "project" || coreOnly) return workflow;
  if (typeof delegation === "object") {
    // 配置损坏时不得展示明确关闭派发才有的自检授权。
    const pending = workflow.blocks.get("review_pending");
    if (pending) workflow.blocks.set("in_progress", pending);
    else workflow.blocks.delete("in_progress");
  } else if (!solo) {
    for (const [status, body] of workflow.blocks) {
      // omp 受管角色仅接受已绑定的活动任务。
      let text = delegation === "review" || (host === "omp" && status === "no_task")
        ? body.replace(/ On only: .*$/gm, "") : body;
      if (host === "omp") text = ompRoleNames(text)
        .replaceAll("via acp_delegate", "via native task")
        .replace("no design or independent review.", "no design. Self-check for routine validation only.");
      workflow.blocks.set(status, text);
    }
  }
  workflow.missing = statuses.filter(status => !workflow.blocks.has(status));
  return workflow;
}

/** 同一行既是启动回执中的阈值，也是状态块中的档位分支。 */
export function workflowTier(line: string): Tier | undefined {
  return /^- `(trivial|normal|large)`/.exec(line)?.[1] as Tier | undefined;
}
