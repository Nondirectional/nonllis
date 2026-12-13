/**
 * tier.ts — 任务档位（trivial / normal / large）。
 *
 * 设计（任务 12-14-tier-task-flow，prd 同名）：
 * - 档位是**盘上状态**（`task.json` 的 `tier` / `tier_base`），不做会话内推断；否则注入文本
 *   会随会话历史变化，违反 `docs/design.md:274`「文本只由盘上状态决定，同一状态字节一致」。
 * - 自动推断只发生在 `start`，且**只往保守方向推**：拿不准一律 `normal`（prd Q1=A）。
 *   「没写 design.md」不是 trivial 的证据（缺少证据 ≠ 证据表明简单），所以 `trivial`
 *   **永不自动推断**，只能显式声明：`create`/`start` 的 `tier` 参数，或 prd 里的一行
 *   `Tier: trivial`（供人写、供扩展读）。
 * - 档位只能升不能降（prd Q3=A）：任务尾段把自己降成 trivial 等于自己省掉 reviewer。
 *   `tier_base` 记录 start 定的基线，`archive` 用它兜底校验。
 *
 * 本模块是纯函数，不读盘、不写盘；证据由调用方采集后传入。
 */

/** 档位枚举，顺序即严格度（rank 用于升降判定）。 */
export type Tier = "trivial" | "normal" | "large";

/** 允许的档位值，按严格度升序；索引即 rank。 */
export const TIERS: readonly Tier[] = ["trivial", "normal", "large"];

/** 默认档位：一切「拿不准」都落这里。 */
export const DEFAULT_TIER: Tier = "normal";

/** 类型守卫：未知值（旧 task.json / 手改错字）不得当作档位使用。 */
export function isTier(value: unknown): value is Tier {
  return value === "trivial" || value === "normal" || value === "large";
}

/** 严格度序号：trivial=0 < normal=1 < large=2。升降比较只用它。 */
export function tierRank(tier: Tier): number {
  return TIERS.indexOf(tier);
}

/** `inferTier` 的输入：start 时能从盘上看到的两类证据。 */
export interface TierEvidence {
  /** 任务目录里是否存在 `design.md`（它的触发条件本就是新增接口 / 数据结构 / 跨模块取舍）。 */
  hasDesign: boolean;
  /** prd.md 里是否有一行显式 `Tier: <tier>` 声明；无声明为 null。 */
  declared: Tier | null;
}

/**
 * start 时的档位推断：显式声明 > design.md 存在（→ large）> 默认 normal。
 *
 * 三条路径各有依据，都不猜：
 * 1. `declared`：人已经在 prd 里写了档位，尊重它（人比启发式更懂范围）；
 * 2. `hasDesign`：`design.md` 的既有触发条件是「新增接口 / 数据结构变更 / ≥3 模块取舍」，
 *    这正好是 `large` 的判据，属于**正向证据**；
 * 3. 兜底 `normal`：`trivial` 需要正向证据才能断言，而 start 时刻没有任何盘上信号能证明
 *    「这次改动不会跨层」，所以不能往 trivial 推。
 */
export function inferTier(evidence: TierEvidence): Tier {
  if (evidence.declared !== null) {
    return evidence.declared;
  }
  if (evidence.hasDesign) {
    return "large";
  }
  return DEFAULT_TIER;
}

/**
 * 从 prd.md 正文解析 `Tier:` 声明行。
 *
 * 接受的形态（前导 `>`、`*`、`-`、空白都允许，大小写不敏感）：
 *   `Tier: trivial` / `> Tier: large` / `- Tier: normal`
 * 只认三个合法档位名，其他值（`Tier: 见上`、`Tier: TBD`）视为无声明——宁可落 normal，
 * 也不把一个看不懂的字符串当成档位。
 */
export function parseTierDeclaration(prd: string): Tier | null {
  for (const rawLine of prd.split("\n")) {
    const line = rawLine.replace(/^[\s>*\-]+/, "").trim();
    const match = /^tier\s*:\s*([A-Za-z]+)\s*$/i.exec(line);
    if (match === null) {
      continue;
    }
    const value = match[1].toLowerCase();
    if (isTier(value)) {
      return value;
    }
  }
  return null;
}

/** `resolveTier` 的结果：成功时给出最终档位与是否发生了升档。 */
export type TierResolution =
  | { ok: true; tier: Tier; base: Tier; upgraded: boolean; downgraded: false }
  | { ok: false; error: string };

/** `resolveTier` 的输入。 */
export interface TierResolutionInput {
  /** 调用方显式请求的档位（`create` / `start` 的 tier 参数）；未传为 undefined。 */
  requested: Tier | undefined;
  /** task.json 里已有的档位；旧文件无此字段为 undefined。 */
  current: Tier | undefined;
  /** task.json 里的基线（start 时定下的档位）；旧文件 / 未 start 为 undefined。 */
  base: Tier | undefined;
  /** start 时采集到的证据，用于推断。 */
  evidence: TierEvidence;
}

/**
 * 决定 start 应写入的档位，并执行「只能升不能降」规则。
 *
 * - 没有显式请求：沿用已有档位，否则推断（这是首次 start 的常见路径）。
 * - 有显式请求：与「历史最高档」（base 与 current 的高者）比较，降档拒绝。
 * - `base` 只在缺省时设定一次：它是「本任务从哪一档开始」的永久记录，归档时用来兜底。
 */
export function resolveTier(input: TierResolutionInput): TierResolution {
  const inferred = inferTier(input.evidence);
  const effectiveCurrent = input.current ?? input.base ?? inferred;

  if (input.requested === undefined) {
    return {
      ok: true,
      tier: effectiveCurrent,
      base: input.base ?? effectiveCurrent,
      upgraded: false,
      downgraded: false,
    };
  }

  // 首次设定档位（旧 task.json 无 tier/tier_base，且未传过）：这是基线决策本身，不是降档，
  // 直接采纳。降档只对「已经承诺过的档位」有意义。
  if (input.current === undefined && input.base === undefined) {
    return { ok: true, tier: input.requested, base: input.requested, upgraded: false, downgraded: false };
  }

  // 降档的参照系是「历史最高档」，而不是单看 base 或单看 current：
  // - 只看 base：先升到 large 再降回 normal 会被误认为合法（恰是最常见的规避 reviewer 路径）；
  // - 只看 current：手改 task.json 把 current 改低后，base 记录的档位就被绕过。
  // 取两者的高者，两条路都堵死。
  const baseTier = input.base ?? effectiveCurrent;
  const floor = tierRank(baseTier) >= tierRank(effectiveCurrent) ? baseTier : effectiveCurrent;
  if (tierRank(input.requested) < tierRank(floor)) {
    return {
      ok: false,
      error: [
        `Cannot lower the tier of this task: ${floor} -> ${input.requested}.`,
        `Tiers may only be raised (trivial -> normal -> large).`,
        `Rationale: lowering at the end of a task silently skips the review it should have had (prd Q3=A).`,
        `If the scope really shrank, keep the tier and note it in the journal instead.`,
      ].join("\n"),
    };
  }

  return {
    ok: true,
    tier: input.requested,
    base: floor,
    upgraded: tierRank(input.requested) > tierRank(effectiveCurrent),
    downgraded: false,
  };
}
