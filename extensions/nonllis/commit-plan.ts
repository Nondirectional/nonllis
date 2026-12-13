/**
 * commit-plan.ts — 提交计划（`commit_plan`）与归档时的笔数核对。
 *
 * 设计（任务 12-14-batch-gates）：
 * - 门禁批量化 = 把「实现后再问一次能不能提交」提前到 `prd` 批准时**预授权**提交形态。
 *   预授权要成立，就必须在收尾时能被机器核对，否则只是一句空头承诺。
 * - **`commits` 的口径是「工作提交笔数」，不含收尾提交**：`archive` 在收尾提交之前执行，
 *   那一刻尾提交还不存在。若按「工作+收尾」计数，任何计划都会 100% 误报不符。
 *   这也与 journal 的 `commits` 口径一致（只填工作提交 oid）。
 * - 核对依据是工作提交正文里的 `Task: <name>` 归属行（spec/commit-workflow.md §任务归属），
 *   统计走 `git log --fixed-strings --grep`。
 * - **零匹配一律降级为“跳过”**，不是“不符”：旧任务没有这一行，历史仓里也常见，
 *   把它判成不符会制造大量假阳性，逼人去绕过工具。
 * - `commit_plan` 是可选的。缺省时归档行为与引入本模块前逐字节一致。
 *
 * 本模块是纯函数，不读盘、不跑 git。
 */

/** 预授权的提交形态。`commits` 是**工作提交笔数**（不含收尾提交）；`shape` 只用于人读。 */
export interface CommitPlan {
  commits: number;
  shape: string[];
}

/** 允许预授权的最大笔数；超过这个数说明任务该拆了，不是该批。 */
export const MAX_PLANNED_COMMITS = 10;

/** 笔数是否是合法的正整数（1..MAX）。 */
export function isValidCommitCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_PLANNED_COMMITS
  );
}

/**
 * 工作提交笔数 → 形态标签。第 1 笔恒为 `work`，其余（典型是独立的 `docs(spec)` 提交）
 * 统一记为 `extra`。收尾提交不在其中——它在核对之后才产生。
 */
export function shapeFor(commits: number): string[] {
  return ["work", ...Array.from({ length: Math.max(0, commits - 1) }, () => "extra")];
}

/** 由笔数构造计划；非法笔数返回 null（调用方报错，不猜）。 */
export function buildCommitPlan(commits: number): CommitPlan | null {
  if (!isValidCommitCount(commits)) {
    return null;
  }
  return { commits, shape: shapeFor(commits) };
}

/**
 * 从 task.json 的原始值解析计划。
 *
 * 宽松：只要求 `commits` 是合法笔数；`shape` 缺失或非字符串数组则按笔数重算
 * （它是展示信息，不值得因为手改坏了就当成损坏）。
 */
export function parseCommitPlan(value: unknown): CommitPlan | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const commits = (value as Record<string, unknown>).commits;
  if (!isValidCommitCount(commits)) {
    return null;
  }
  const rawShape = (value as Record<string, unknown>).shape;
  const shape =
    Array.isArray(rawShape) && rawShape.every((item) => typeof item === "string")
      ? (rawShape as string[])
      : shapeFor(commits);
  return { commits, shape };
}

/** 归档时对「预授权笔数 vs 实际统计」的裁决。 */
export type CommitPlanVerdict = "skip" | "ok" | "mismatch";

/**
 * 裁决规则（顺序有意为之）：
 *
 * 1. 没有计划 → `skip`：未预授权的任务走旧路径，行为与引入本模块前一致。
 * 2. 统计失败（`null`）→ `skip`：非 git / 超时，不能因此阻断归档。
 * 3. 统计为 0 → `skip`：**没有可统计的归属**，不是“零提交”。旧任务没写
 *    `Task: <name>` 行，判成不符会制造假阳性。
 * 4. 与计划一致 → `ok`；否则 `mismatch`（由调用方要求一次补充确认）。
 */
export function commitPlanVerdict(
  planned: number | undefined,
  found: number | null,
): CommitPlanVerdict {
  if (planned === undefined) {
    return "skip";
  }
  if (found === null || found === 0) {
    return "skip";
  }
  return found === planned ? "ok" : "mismatch";
}
