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
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseWorkflowBlocks } from "../../extensions/nonllis/workflow.ts";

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

  it("start plan 引用 interaction.md，不复制规范正文", () => {
    const skill = readFileSync(join(REPO_ROOT, "prompts/nonllis-start.md"), "utf8");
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

// ---------------------------------------------------------------------------
// spec 分层加载（任务 12-14-spec-layering）
// ---------------------------------------------------------------------------

/** 解析极简 YAML front matter：只认 `key:`、`  - item`、标量三种行，够用即可。 */
function parseFrontMatter(
  text: string,
): Record<string, string | string[]> | null {
  if (!text.startsWith("---\n")) {
    return null;
  }
  // 结束分隔符必须独占一行（`\n---\n`）：`max-lines: 140---\n` 这种坏形态
  // ——一次正则替换事故的产物——找不到该分隔符，整份 front matter 视为缺失
  const end = text.indexOf("\n---\n", 4);
  if (end === -1) {
    return null;
  }
  const result: Record<string, string | string[]> = {};
  let currentList: string[] | null = null;
  for (const line of text.slice(4, end).split("\n")) {
    const listItem = /^\s+-\s+(.*)$/.exec(line);
    if (listItem !== null && currentList !== null) {
      currentList.push(listItem[1].trim());
      continue;
    }
    const scalar = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (scalar !== null) {
      const [, key, value] = scalar;
      if (value === "") {
        currentList = [];
        result[key] = currentList;
      } else {
        currentList = null;
        result[key] = value.trim();
      }
    }
  }
  return result;
}

function specFiles(): string[] {
  return readdirSync(SPEC_DIR)
    .filter((name) => name.endsWith(".md"))
    .sort();
}

describe("spec 分层：每份 spec 的 front matter", () => {
  it("至少 8 份 spec（防止目录配置错导致空跑通过）", () => {
    expect(specFiles().length).toBeGreaterThanOrEqual(8);
  });

  it.each(specFiles())("%s 有 applies-to / read-when / max-lines 三字段", (name) => {
    const meta = parseFrontMatter(readFileSync(join(SPEC_DIR, name), "utf8"));
    expect(meta, `${name} 缺 front matter`).not.toBeNull();
    expect(Array.isArray(meta?.["applies-to"]) && (meta?.["applies-to"] as string[]).length > 0).toBe(true);
    expect(typeof meta?.["read-when"]).toBe("string");
    expect(typeof meta?.["max-lines"]).toBe("string");
  });

  it.each(specFiles())("%s 行数不超过自己的 max-lines（超限的处理是拆，不是调大上限）", (name) => {
    const text = readFileSync(join(SPEC_DIR, name), "utf8");
    const meta = parseFrontMatter(text);
    const limit = Number.parseInt(String(meta?.["max-lines"]), 10);
    expect(Number.isFinite(limit)).toBe(true);
    const lines = text.replace(/\n+$/, "").split("\n").length;
    expect(lines, `${name} ${lines} 行 > max-lines ${limit}`).toBeLessThanOrEqual(limit);
  });

  it("拆出的两份文件在母文件里有跳转指针（旧引用不悬空）", () => {
    const parent = readFileSync(join(SPEC_DIR, "polyrepo.md"), "utf8");
    expect(parent).toContain("## Manifest：`.nonllis/repos.json`");
    expect(parent).toContain("./polyrepo-manifest.md");
    expect(parent).toContain("## ExecFn 适配器契约（index.ts `makeExecFn`）");
    expect(parent).toContain("./polyrepo-execfn.md");
    // 母文件不再承载正文
    expect(parent).not.toContain("repos.json must be a JSON object");
    expect(parent).not.toContain("piExec(command, args, { ...opts, cwd })");
  });
});

describe("spec 分层：index.md 是路由表", () => {
  const index = readFileSync(join(SPEC_DIR, "index.md"), "utf8");

  it.each(specFiles().filter((n) => n !== "index.md"))("index.md 登记了 %s", (name) => {
    expect(index).toContain(`./${name}`);
  });

  it("路由表按「你要改什么」组织，而不是按文件清单", () => {
    expect(index).toContain("## 按改动路由");
    expect(index).toContain("| 你要改什么 | 必读 |");
  });

  it("零命中时有兜底指引，且明说不要全量读", () => {
    expect(index).toContain("零命中");
    expect(index).toContain("不要全量读");
  });
});

/** 读一份 spec 的 applies-to（与 before-dev 的「按改动路径路由」同一口径）。 */
function appliesTo(name: string): string[] {
  const meta = parseFrontMatter(readFileSync(join(SPEC_DIR, name), "utf8"));
  const list = meta?.["applies-to"];
  return Array.isArray(list) ? list : [];
}

/** 一个改动文件集合命中哪些 spec（`applies-to` 条目可带目录前缀，如 `prompts`）。 */
function routeSpecs(changed: string[]): string[] {
  return specFiles()
    .filter((name) => name !== "index.md")
    .filter((name) => {
      const paths = appliesTo(name);
      return changed.some((file) => paths.some((p) => file === p || file.startsWith(`${p}/`)));
    });
}

describe("spec 分层：按改动路径路由的实际效果", () => {
  it("front matter 的结束分隔符必须独占一行（坏形态返回 null）", () => {
    expect(parseFrontMatter("---\napplies-to:\n  - a\nmax-lines: 3---\n# x\n")).toBeNull();
    expect(parseFrontMatter("---\napplies-to:\n  - a\nmax-lines: 3\n---\n# x\n")).toEqual({
      "applies-to": ["a"],
      "max-lines": "3",
    });
  });

  it("pi 入口保留执行器，共享工具模块承载 slug 与提交契约", () => {
    expect(routeSpecs(["extensions/nonllis/index.ts"])).toEqual(["polyrepo-execfn.md"]);
    expect(routeSpecs(["extensions/nonllis/tools.ts"])).toEqual(["codex-cli.md", "commit-workflow.md", "task-dir.md"]);
  });

  it("只改 init.ts 的 repos 参数 → 只命中 polyrepo-manifest", () => {
    expect(routeSpecs(["extensions/nonllis/init.ts"])).toEqual(["polyrepo-manifest.md"]);
  });

  it("只改 pointers.ts → 只命中 worktree", () => {
    expect(routeSpecs(["extensions/nonllis/pointers.ts"])).toEqual(["worktree.md"]);
  });

  it("纯文档改动（start + finish）命中 interaction + commit-workflow，且不超过总量 35%", () => {
    const hit = routeSpecs(["prompts/nonllis-start.md", "prompts/nonllis-finish.md"]);
    expect(hit).toContain("interaction.md");
    expect(hit).toContain("commit-workflow.md");
    const total = specFiles().reduce((sum, n) => sum + readFileSync(join(SPEC_DIR, n), "utf8").length, 0);
    const bytes = hit.reduce((sum, n) => sum + readFileSync(join(SPEC_DIR, n), "utf8").length, 0);
    expect(bytes / total).toBeLessThan(0.35);
  });

  it("tasks.ts 是主干：改它命中全部任务系统 spec（这是事实，不是路由失败）", () => {
    const hit = routeSpecs(["extensions/nonllis/tasks.ts"]);
    for (const n of ["tier.md", "commit-workflow.md", "task-dir.md", "worktree.md", "polyrepo.md", "polyrepo-execfn.md"]) {
      expect(hit, `tasks.ts 应路由到 ${n}`).toContain(n);
    }
    // 实测约 76%——tasks.ts 是 start/archive 行为的所在处，这些 spec 都约束它的行为，命中是对的。
    // 把这条断言钉在这里是为了让数字**可见**：它涨了说明有 spec 的 applies-to 写宽了。
    const total = specFiles().reduce((sum, n) => sum + readFileSync(join(SPEC_DIR, n), "utf8").length, 0);
    const bytes = hit.reduce((sum, n) => sum + readFileSync(join(SPEC_DIR, n), "utf8").length, 0);
    expect(bytes / total).toBeLessThan(0.8);
  });

  it("每个 applies-to 条目都指向真实存在的路径（防止写错路径让路由静默失效）", () => {
    for (const name of specFiles()) {
      if (name === "index.md") continue;
      for (const p of appliesTo(name)) {
        // 允许两类"类型路径"：polyrepo 才有的可选文件（.nonllis/repos.json / worktree.json）
        // 与目录前缀（prompts）。写错真实源码路径才是错——那会让路由静默失效。
        const isOptionalConfig = p.startsWith(".nonllis/") && p.endsWith(".json");
        const isDirPrefix = !p.includes(".");
        if (!isOptionalConfig && !isDirPrefix) {
          expect(existsSync(join(REPO_ROOT, p)), `${name} applies-to 指向不存在的 ${p}`).toBe(true);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// spec 分层按内容性质（任务 12-14-spec-layer-policy）
// ---------------------------------------------------------------------------
describe("spec 分层：按内容性质分工，不建跨线交付模型", () => {
  it("判据是「内容是否依赖某条线的分支」，不是「几条线有」", () => {
    const judge = readFileSync(join(SPEC_DIR, "polyrepo-spec-layers.md"), "utf8");
    expect(judge).toContain("是否依赖某条线的分支");
    // 线 spec 的边界：只写本线为真的事，多条线可各一份副本
    expect(judge).toContain("不写其他线的落地状态");
    expect(judge).toContain("各线各一份");
  });

  // 旧口径的核心命题各不相同（“只有这条线这样”“别的线也该有→shared”“覆盖层”“同相对路径”），
  // 按文件逐个列出，避免“删掉一个词就漏掉整条命题”的空洞断言。
  const OLD_WORDING: Array<{ file: string; label: string; forbidden: string[] }> = [
    {
      file: "skills/nonllis-check/SKILL.md",
      label: "落点规则",
      forbidden: ["覆盖层", "同相对路径", "同步债", "别的线也该有", "客户差异"],
    },
    {
      file: "skills/nonllis-check/references/paths.md",
      label: "阅读顺序",
      forbidden: ["覆盖层", "同相对路径", "同步债", "别的线也该有"],
    },
    {
      file: "prompts/nonllis-start.md",
      label: "start 的 polyrepo 条目",
      forbidden: ["覆盖层", "同相对路径", "同步债", "别的线也该有"],
    },
  ];

  it.each(OLD_WORDING)("$file（$label）不再出现旧口径的判据词", ({ file, forbidden }) => {
    const text = readFileSync(join(REPO_ROOT, file), "utf8");
    for (const word of forbidden) {
      expect(text, `${file} 仍含旧口径词「${word}」`).not.toContain(word);
    }
  });

  it("判据只有一句话：手册与判据文件必须同源", () => {
    for (const file of ["skills/nonllis-check/SKILL.md", ".nonllis/spec/polyrepo-spec-layers.md"]) {
      expect(readFileSync(join(REPO_ROOT, file), "utf8"), `${file} 丢了判据句`).toContain("是否依赖某条线的分支");
    }
  });

  it("polyrepo 契约指向判据文件，且不再写「spec 线覆盖」", () => {
    const parent = readFileSync(join(SPEC_DIR, "polyrepo.md"), "utf8");
    expect(parent).toContain("./polyrepo-spec-layers.md");
    expect(parent).not.toContain("spec 线覆盖");
  });
});

describe("派发手册与收尾门禁", () => {
  const skill = (name: string) => readFileSync(join(SKILLS_DIR, "nonllis-" + name, "SKILL.md"), "utf8");

  it.each(["start", "check"])("%s 的只读调研由主会话保存", name => {
    expect(name === "check" ? skill(name) : readFileSync(join(REPO_ROOT, "prompts/nonllis-start.md"), "utf8")).toMatch(/researcher.*planner.*oracle.*只读.*主会话.*research\//);
  });

  it("关闭模式适用于规划、执行、检查、规范、接续与收尾", () => {
    const prompts = ["start", "finish"].map(name => readFileSync(join(REPO_ROOT, "prompts/nonllis-" + name + ".md"), "utf8"));
    for (const text of [skill("check"), ...prompts]) {
      expect(text).toContain("Delegation: off");
      expect(text).toContain("Delegation: review");
    }
    expect(skill("check")).toMatch(/所有档位.*逐行复核.*复验.*提交和收尾.*自检/);
  });

  it("评审只读，强制评审未完成时不允许按自检收尾", () => {
    const check = skill("check");
    expect(check).toContain("`reviewer` 只读");
    expect(check).toContain("交实现者修复并复验");
    expect(check).toContain("不可用自检替代");
    expect(check).toMatch(/基点.*部分暂存.*依赖.*命令.*实测/);
    expect(check).toMatch(/收到回执和提交前.*核对/);
    expect(check).not.toContain("发现问题直接修复");
    const spec = check.split("## spec")[1];
    expect(spec).toMatch(/Delegation: off.*逐行自检.*完整验证/);
    expect(spec).toMatch(/Delegation: review.*on.*large.*命中阈值.*normal.*必须先通过独立只读评审/);
    expect(spec).toMatch(/校验未通过.*必需评审缺失.*停止写入/);
    const finish = readFileSync(join(REPO_ROOT, "prompts/nonllis-finish.md"), "utf8");
    expect(finish).toMatch(/large.*命中阈值.*normal.*独立只读/);
    expect(finish).not.toContain("自检结论已进 journal");
  });
});

describe("自动收尾与小改免任务的双端契约", () => {
  const read = (file: string) => readFileSync(join(REPO_ROOT, file), "utf8");

  it("finish 技能承载 close 详细字段、来源边界与人工恢复", () => {
    const finish = read("prompts/nonllis-finish.md");
    expect(finish).toMatch(/`review\.outcome` 必填 `"passed"`/);
    expect(finish).toContain("`review.commits` 必须是本次全部工作提交的完整 OID 列表");
    expect(finish).toContain("`review.source` 必填");
    expect(finish).toContain("主会话负责核对宿主中的真实评审身份和内容，工具不独立认证线程身份");
    expect(finish).toContain("仅用于异常手动恢复");
    expect(finish).toMatch(/部分暂存.*依赖.*复验.*复审/);
    expect(finish).toContain("结论未知");
    expect(finish).toContain("不重复执行 `close` 已完成的步骤");
  });

  it("普通与单模型工作流的 no_task 都用 For other edits 区分正式任务", () => {
    for (const file of ["workflow.md", "workflow-solo.md"]) {
      const blocks = parseWorkflowBlocks(read(file));
      const noTask = blocks.get("no_task") ?? "";
      expect(noTask, `${file} 缺小改条件`).toContain("限单仓单层、至多两文件，不改契约和核心不变量");
      expect(noTask, `${file} 缺正式任务分流`).toContain("For other edits, call nonllis_task create first");
      expect(noTask, `${file} 仍先要求所有改动建任务`).not.toContain("For new edits, call nonllis_task create first");
    }
  });

  it("按实际风险补充检查，无法复现时不得编造旧错或替换原校验", () => {
    const check = read("skills/nonllis-check/SKILL.md");
    const checklist = read("skills/nonllis-check/references/checklist.md");
    expect(check).toMatch(/已有.*测试.*用户.*范围/);
    expect(check).toMatch(/未复现.*未运行.*不能.*失败/);
    expect(check).toContain("不替代原有校验");
    expect(checklist).toMatch(/修复.*相同输入.*正常/);
    expect(checklist).toMatch(/接口.*调用方.*旧.*错误/);
    expect(checklist).toMatch(/状态.*中断.*重放.*并发/);
    expect(checklist).toMatch(/重试.*上限.*副作用/);
    expect(checklist).toContain("无缺陷");
    expect(checklist).toContain("不覆盖用户改动");
  });

  it("start、check 与 README 对齐两条路径", () => {
    const start = read("prompts/nonllis-start.md");
    expect(start).toContain("符合小改边界");
    expect(start).toContain("其他需要改文件的新工作调用 `nonllis_task create`");
    expect(start).toContain('`nonllis_task` `action: "close"`');
    expect(start).toContain("一次调用");
    expect(start).toContain("/nonllis-finish");

    const check = read("skills/nonllis-check/SKILL.md");
    expect(check).toContain("不得退回自检或手动分步绕过");
    expect(check).toContain("无活动任务的小改免任务");

    const spec = check.split("## spec")[1];
    expect(spec).toContain("无活动任务的小改免任务");
    expect(spec).toContain("不代行提交、归档或日志");
    expect(check).toMatch(/prepare[\s\S]*verify[\s\S]*## spec/);
    expect(start.split("## status")[1].split("## resume")[0]).toContain("`nonllis_task status`");
    expect(start).toMatch(/## status[\s\S]*只读查询[\s\S]*旧 Summary、Next Steps/);

    for (const file of ["skills/nonllis-check/SKILL.md", "prompts/nonllis-start.md"]) {
      const text = read(file);
      expect(text, `${file} 缺小改边界`).toContain("小改");
      expect(text, `${file} 缺已有任务例外`).toMatch(/已有任务（含显式 `trivial`）/);
    }

    const readme = read("README.md");
    expect(readme).toContain('`action: "close"`');
    expect(readme).toContain("无活动任务");
    expect(readme).toContain("不独立认证身份");
    expect(readme).toContain("旧项目可显式运行新版 `nonllis init` 刷新 `AGENTS.md` 受管块");
  });

  it("init 说明旧项目刷新方式并保留块外内容、定制工作流与数据", () => {
    const initPrompt = read("prompts/nonllis-init.md");
    expect(initPrompt).toContain("显式运行新版 `nonllis init`");
    expect(initPrompt).toContain("块外内容、定制工作流与已存任务数据保留");
    expect(initPrompt).toContain("升级不扫描改写其他项目");
  });
});
