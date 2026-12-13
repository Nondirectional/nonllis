/**
 * commit-plan.ts 的纯函数单测（任务 12-14-batch-gates）。
 *
 * 重点锁两件事：
 * 1. `shapeFor` 的三段结构（work / extra* / close-out）；
 * 2. `commitPlanVerdict` 的零匹配降级——这是唯一不制造假阳性的口径。
 */

import { describe, expect, it } from "vitest";
import {
  MAX_PLANNED_COMMITS,
  buildCommitPlan,
  commitPlanVerdict,
  isValidCommitCount,
  parseCommitPlan,
  shapeFor,
} from "../../extensions/nonllis/commit-plan.ts";

describe("isValidCommitCount", () => {
  it("接受 1..10 的整数", () => {
    expect(isValidCommitCount(1)).toBe(true);
    expect(isValidCommitCount(2)).toBe(true);
    expect(isValidCommitCount(MAX_PLANNED_COMMITS)).toBe(true);
  });

  it("拒绝 0 / 负数 / 小数 / 超上限 / 非数字", () => {
    expect(isValidCommitCount(0)).toBe(false);
    expect(isValidCommitCount(-1)).toBe(false);
    expect(isValidCommitCount(1.5)).toBe(false);
    expect(isValidCommitCount(MAX_PLANNED_COMMITS + 1)).toBe(false);
    expect(isValidCommitCount("2")).toBe(false);
    expect(isValidCommitCount(undefined)).toBe(false);
    expect(isValidCommitCount(Number.NaN)).toBe(false);
  });
});

describe("shapeFor（只数工作提交，不含收尾提交）", () => {
  it("1 笔工作提交", () => {
    expect(shapeFor(1)).toEqual(["work"]);
  });

  it("2 笔工作提交：多余的记作 extra（典型是独立的 docs(spec) 提交）", () => {
    expect(shapeFor(2)).toEqual(["work", "extra"]);
    expect(shapeFor(3)).toEqual(["work", "extra", "extra"]);
  });

  it("收尾提交不出现在 shape 里（archive 在它之前执行）", () => {
    expect(shapeFor(1)).not.toContain("close-out");
    expect(shapeFor(2)).not.toContain("close-out");
  });
});

describe("buildCommitPlan", () => {
  it("合法笔数生成 commits + shape", () => {
    expect(buildCommitPlan(1)).toEqual({ commits: 1, shape: ["work"] });
  });

  it("非法笔数返回 null（调用方报错，不猜）", () => {
    expect(buildCommitPlan(0)).toBeNull();
    expect(buildCommitPlan(99)).toBeNull();
  });
});

describe("parseCommitPlan", () => {
  it("解析合法对象", () => {
    expect(parseCommitPlan({ commits: 1, shape: ["work"] })).toEqual({
      commits: 1,
      shape: ["work"],
    });
  });

  it("shape 缺失或坏掉时按笔数重算（它是展示信息，不算损坏）", () => {
    expect(parseCommitPlan({ commits: 3 })).toEqual({
      commits: 3,
      shape: ["work", "extra", "extra"],
    });
    expect(parseCommitPlan({ commits: 2, shape: [1, 2] })).toEqual({
      commits: 2,
      shape: ["work", "extra"],
    });
  });

  it("commits 非法 / 非对象一律视为缺失", () => {
    expect(parseCommitPlan({ commits: 0 })).toBeNull();
    expect(parseCommitPlan({ commits: "2" })).toBeNull();
    expect(parseCommitPlan(null)).toBeNull();
    expect(parseCommitPlan("2")).toBeNull();
    expect(parseCommitPlan(undefined)).toBeNull();
  });
});

describe("commitPlanVerdict（零匹配降级是核心口径）", () => {
  it("没有计划 → skip（未预授权的任务走旧路径）", () => {
    expect(commitPlanVerdict(undefined, 3)).toBe("skip");
    expect(commitPlanVerdict(undefined, null)).toBe("skip");
  });

  it("统计失败 → skip（非 git / 超时，不能因此阻断归档）", () => {
    expect(commitPlanVerdict(2, null)).toBe("skip");
  });

  it("统计为 0 → skip（没有可统计的归属，不是「零提交」）", () => {
    expect(commitPlanVerdict(2, 0)).toBe("skip");
  });

  it("一致 → ok；不一致 → mismatch", () => {
    expect(commitPlanVerdict(2, 2)).toBe("ok");
    expect(commitPlanVerdict(2, 1)).toBe("mismatch");
    expect(commitPlanVerdict(2, 3)).toBe("mismatch");
  });
});
