/**
 * 文档类契约的断言（任务 12-14-decision-qa-format）。
 *
 * 这些规则没有代码执行点——`extensions/` 不解析对话文本，全靠 agent 每轮读
 * `.nonllis/spec/interaction.md`。所以唯一能自动守的是两件事：
 *
 * 1. 规范正文的五条必备条款没被删掉（改了规则就得改断言，不能悄悄降级成"没规矩"）；
 * 2. 执行手册（`skills/**\/SKILL.md`）的正文里不出现被禁的编号形态，且不复制规范正文
 *    （复制必然漂移，规范只有一份事实源）。
 *
 * **不断言** `spec/polyrepo.md` 之类的历史文件：那里用 `①②③` 做行内列举是正当用法
 * （禁令的作用域是"可作答的编号"），一刀切会让断言变成噪音。
 */

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SPEC_DIR = join(REPO_ROOT, ".nonllis", "spec");
const SKILLS_DIR = join(REPO_ROOT, "skills");

/** 去掉围栏代码块后的正文（反面示例允许出现在代码块里）。 */
function proseOnly(text: string): string {
  const out: string[] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    if (line.trimStart().startsWith("```")) {
      inside = !inside;
      continue;
    }
    if (!inside) {
      out.push(line);
    }
  }
  return out.join("\n");
}

/** 被禁的编号形态（作用于"可作答的编号"，故只在 SKILL 正文里查）。 */
const FORBIDDEN_FORMS: Array<{ name: string; pattern: RegExp }> = [
  { name: "圆圈数字", pattern: /[①-⑳]/ },
  { name: "罗马数字小写", pattern: /[ⅰ-ⅹ]/ },
  { name: "中文序号「一、」", pattern: /一、/ },
  { name: "「A)」式选项号", pattern: /(?:^|[^A-Za-z])[A-Z]\)/ },
];

function skillFiles(): string[] {
  return readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(SKILLS_DIR, entry.name, "SKILL.md"))
    .filter((file) => {
      try {
        readFileSync(file);
        return true;
      } catch {
        return false;
      }
    })
    .sort();
}

describe("交互规范：spec/interaction.md 的必备条款", () => {
  const spec = readFileSync(join(SPEC_DIR, "interaction.md"), "utf8");

  it.each([
    ["编号表", "| 问题编号 | `Q1`"],
    ["候选项编号", "| 候选项编号 | `A` `B` `C`"],
    ["all A 语义", "`all A`"],
    ["推荐置首", "推荐项恒定排在第一位"],
    ["门禁不等于决策", "门禁不等于决策"],
    ["可回溯性", "回溯到题面与候选项"],
  ])("含条款：%s", (_label, needle) => {
    expect(spec).toContain(needle);
  });

  it("明确禁令只作用于「可作答的编号」，不波及普通行文", () => {
    expect(spec).toContain("禁令的**作用域是\"可作答的编号\"**");
  });
});

describe("执行手册：skills/**/SKILL.md", () => {
  it("至少找到四个 skill（防止 glob 写错导致空跑通过）", () => {
    expect(skillFiles().length).toBeGreaterThanOrEqual(4);
  });

  it.each(skillFiles())("%s 的正文不出现被禁编号形态", (file) => {
    const prose = proseOnly(readFileSync(file, "utf8"));
    for (const { name, pattern } of FORBIDDEN_FORMS) {
      expect(prose, `${file} 正文出现${name}`).not.toMatch(pattern);
    }
  });

  it("brainstorm 引用 interaction.md，不复制规范正文", () => {
    const skill = readFileSync(join(SKILLS_DIR, "nonllis-brainstorm", "SKILL.md"), "utf8");
    expect(skill).toContain("interaction.md");
    // 规范正文（编号表 / 回答语法表）只该在 spec 里出现一次
    expect(skill).not.toContain("| 候选项编号 |");
  });
});

describe("design.md §6 是 workflow.md 的逐字副本", () => {
  /**
   * 防复发：T1（12-14-tier-task-flow）改 `workflow.md` 时漏了 §6，两处当场漂移。
   * §6 的标题写着「全文」，漂移就是契约违约——所以用断言把它钉住，
   * 而不是靠"记得同步"。
   */
  function section6(text: string): string | null {
    const header = "## 6. workflow.md（package 内置默认，全文）";
    const at = text.indexOf(header);
    if (at === -1) {
      return null;
    }
    const match = /```markdown\n([\s\S]*?)\n```/.exec(text.slice(at));
    return match === null ? null : match[1];
  }

  it("§6 的代码块与 workflow.md 逐字节一致", () => {
    const design = readFileSync(join(REPO_ROOT, "docs", "design.md"), "utf8");
    const workflow = readFileSync(join(REPO_ROOT, "workflow.md"), "utf8").replace(/\n+$/, "");
    expect(section6(design)).toBe(workflow);
  });

  it("§6 存在且非空（防止断言在结构变化后空跑通过）", () => {
    const design = readFileSync(join(REPO_ROOT, "docs", "design.md"), "utf8");
    const copy = section6(design);
    expect(copy).not.toBeNull();
    expect((copy ?? "").length).toBeGreaterThan(500);
  });
});
