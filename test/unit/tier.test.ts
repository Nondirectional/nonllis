/**
 * tier.ts 的纯函数单测（任务 12-14-tier-task-flow）。
 *
 * 覆盖 prd 的三条验收路径：推断矩阵（声明 / design.md / 兜底）、rank 顺序、
 * 以及「只能升不能降」的降档拒绝。
 */

import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIER,
  TIERS,
  inferTier,
  isTier,
  parseTierDeclaration,
  resolveTier,
  tierRank,
  type Tier,
} from "../../extensions/nonllis/tier.ts";

describe("isTier", () => {
  it("只认三个合法档位名", () => {
    expect(isTier("trivial")).toBe(true);
    expect(isTier("normal")).toBe(true);
    expect(isTier("large")).toBe(true);
  });

  it("大小写、空值、旧字段一律不认", () => {
    expect(isTier("Trivial")).toBe(false);
    expect(isTier("")).toBe(false);
    expect(isTier(undefined)).toBe(false);
    expect(isTier(null)).toBe(false);
    expect(isTier(1)).toBe(false);
  });
});

describe("tierRank", () => {
  it("trivial < normal < large", () => {
    expect(tierRank("trivial")).toBeLessThan(tierRank("normal"));
    expect(tierRank("normal")).toBeLessThan(tierRank("large"));
  });

  it("TIERS 顺序与 rank 一致（改顺序等于改升降语义）", () => {
    expect([...TIERS].sort((a, b) => tierRank(a) - tierRank(b))).toEqual([
      "trivial",
      "normal",
      "large",
    ]);
  });
});

describe("parseTierDeclaration", () => {
  it("解析裸声明行", () => {
    expect(parseTierDeclaration("## Goal\n\nTier: trivial\n")).toBe("trivial");
  });

  it("允许前导引用符 / 列表符 / 缩进 / 大小写", () => {
    expect(parseTierDeclaration("> Tier: large")).toBe("large");
    expect(parseTierDeclaration("- Tier: normal")).toBe("normal");
    expect(parseTierDeclaration("* TIER: TRIVIAL")).toBe("trivial");
    expect(parseTierDeclaration("   Tier:   large   ")).toBe("large");
  });

  it("无声明返回 null（不是默认档位——推断由 inferTier 负责）", () => {
    expect(parseTierDeclaration("# 标题\n\n## Goal\n\n随便写点")).toBeNull();
    expect(parseTierDeclaration("")).toBeNull();
  });

  it("看不懂的值当作无声明，不猜", () => {
    expect(parseTierDeclaration("Tier: 见上")).toBeNull();
    expect(parseTierDeclaration("Tier: TBD")).toBeNull();
    expect(parseTierDeclaration("Tier:")).toBeNull();
  });

  it("正文里提到档位名但不在 Tier 行上不算声明", () => {
    expect(parseTierDeclaration("这属于 large 范围的改动")).toBeNull();
    expect(parseTierDeclaration("tiered cache")).toBeNull();
  });
});

describe("inferTier（三条推断路径）", () => {
  it("路径 1：prd 显式声明优先于一切", () => {
    expect(inferTier({ declared: "trivial", hasDesign: true })).toBe("trivial");
    expect(inferTier({ declared: "normal", hasDesign: false })).toBe("normal");
  });

  it("路径 2：有 design.md 推 large（正向证据）", () => {
    expect(inferTier({ declared: null, hasDesign: true })).toBe("large");
  });

  it("路径 3：无证据兜底 normal——绝不推 trivial", () => {
    expect(inferTier({ declared: null, hasDesign: false })).toBe("normal");
    expect(DEFAULT_TIER).toBe("normal");
  });
});

describe("resolveTier（只能升不能降）", () => {
  const noEvidence = { hasDesign: false, declared: null };

  it("无显式请求：沿用已有档位，并只在缺省时设定基线", () => {
    const kept = resolveTier({ requested: undefined, current: "large", base: "large", evidence: noEvidence });
    expect(kept).toMatchObject({ ok: true, tier: "large", base: "large", upgraded: false });

    const fresh = resolveTier({ requested: undefined, current: undefined, base: undefined, evidence: noEvidence });
    expect(fresh).toMatchObject({ ok: true, tier: "normal", base: "normal" });

    const fromDesign = resolveTier({
      requested: undefined,
      current: undefined,
      base: undefined,
      evidence: { hasDesign: true, declared: null },
    });
    expect(fromDesign).toMatchObject({ ok: true, tier: "large", base: "large" });
  });

  it("显式请求：同级与升档都放行，升档标记 upgraded", () => {
    const same = resolveTier({ requested: "normal", current: "normal", base: "normal", evidence: noEvidence });
    expect(same).toMatchObject({ ok: true, tier: "normal", upgraded: false });

    const up = resolveTier({ requested: "large", current: "trivial", base: "trivial", evidence: noEvidence });
    expect(up).toMatchObject({ ok: true, tier: "large", base: "trivial", upgraded: true });

    // 恢复后继续用已升档的实施要求，不能用起始档位决定是否必审。
    const resumed = resolveTier({ requested: undefined, current: "large", base: "normal", evidence: noEvidence });
    expect(resumed).toMatchObject({ ok: true, tier: "large", base: "normal", upgraded: false });
  });

  it("首次 start 显式请求：基线跟着请求走", () => {
    const fresh = resolveTier({ requested: "trivial", current: undefined, base: undefined, evidence: noEvidence });
    expect(fresh).toMatchObject({ ok: true, tier: "trivial", base: "trivial" });
  });

  it("降档被拒，且参照系是 tier_base 而不是 current", () => {
    const direct = resolveTier({ requested: "trivial", current: "large", base: "large", evidence: noEvidence });
    expect(direct.ok).toBe(false);
    if (!direct.ok) {
      expect(direct.error).toContain("Cannot lower the tier");
      expect(direct.error).toContain("large -> trivial");
    }

    // 先升到 large 再想降回 normal：current 也是 large，base 是 normal，但降档参照 base
    // → 这条用例锁住「先升后降」这条规避路径
    const afterUpgrade = resolveTier({ requested: "normal", current: "large", base: "normal", evidence: noEvidence });
    expect(afterUpgrade.ok).toBe(false);
  });

  it("基线缺失时以 current 兜底（旧 task.json 没有 tier_base）", () => {
    const legacy = resolveTier({ requested: "trivial", current: "large", base: undefined, evidence: noEvidence });
    expect(legacy.ok).toBe(false);
  });
});
