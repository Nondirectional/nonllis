/**
 * Codex 技能构建（codex/skills.mjs）的回归测试。
 *
 * 重点盯住四类回归：
 * 1. 生成物结构与接口：同步函数、四个核心流程 + 五个兼容入口 + 默认工作流；
 * 2. 派生可追踪：修改原文（技能、prompt、workflow、交互规范）必须反映到产物，且不碰原 pi 文件；
 * 3. 宿主适配：不依赖 pi 专属委托工具/斜杠命令，保留原门禁并明确独立评审不可用的边界；
 * 4. 独立可用：交互规范随插件打包，生成文档里的相对链接与 `$技能` 引用都能落地。
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseWorkflowBlocks } from "../../extensions/nonllis/workflow.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const PI_SKILLS = [
  "nonllis-before-dev",
  "nonllis-brainstorm",
  "nonllis-check",
  "nonllis-update-spec",
] as const;

const PI_COMMANDS = [
  "nonllis-init",
  "nonllis-start",
  "nonllis-status",
  "nonllis-finish",
  "nonllis-journal",
] as const;

const ALL_SKILLS = [...PI_SKILLS, ...PI_COMMANDS];
const CORE = ["nonllis-init", "nonllis-start", "nonllis-check", "nonllis-finish"];
const INTERACTION_RESOURCE = "references/interaction.md";

type BuildSkills = (sourceRoot: string, pluginRoot: string) => string[];

let buildSkills: BuildSkills = () => {
  throw new Error("buildSkills module not loaded");
};

beforeAll(async () => {
  // 用变量 URL 动态加载纯 ESM 脚本：它没有 .d.ts，静态 import 会触发 TS7016。
  const moduleUrl = pathToFileURL(join(REPO_ROOT, "codex", "skills.mjs")).href;
  const mod = (await import(moduleUrl)) as { buildSkills: BuildSkills };
  buildSkills = mod.buildSkills;
});

const tempDirs: string[] = [];

afterAll(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `nonllis-codex-skills-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

/** 复制一份独立的原文夹具，用来验证“改原文 → 产物跟着变”且不污染真实仓库。 */
function copySourceFixture(): string {
  const root = makeTemp("source");
  cpSync(join(REPO_ROOT, "skills"), join(root, "skills"), { recursive: true });
  cpSync(join(REPO_ROOT, "prompts"), join(root, "prompts"), { recursive: true });
  cpSync(join(REPO_ROOT, "workflow-solo.md"), join(root, "workflow-solo.md"));
  cpSync(join(REPO_ROOT, "workflow.md"), join(root, "workflow.md"));
  mkdirSync(join(root, ".nonllis", "spec"), { recursive: true });
  cpSync(
    join(REPO_ROOT, ".nonllis", "spec", "interaction.md"),
    join(root, ".nonllis", "spec", "interaction.md"),
  );
  return root;
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out.sort();
}

function read(pluginRoot: string, relativePath: string): string {
  return readFileSync(join(pluginRoot, relativePath), "utf8");
}

function skillPath(name: string): string {
  return join("skills", name, "SKILL.md");
}

/** 解析生成的 SKILL.md front matter（只取本测试关心的 name / description）。 */
function frontMatter(text: string): { name: string; description: string } {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  expect(match, "SKILL.md 缺 front matter").not.toBeNull();
  const data: Record<string, string> = {};
  for (const line of match![1].split("\n")) {
    const at = line.indexOf(":");
    if (at === -1) continue;
    const key = line.slice(0, at).trim();
    let value = line.slice(at + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      value = JSON.parse(value) as string;
    }
    data[key] = value;
  }
  return { name: data.name ?? "", description: data.description ?? "" };
}

/** 从 markdown 提取本地相对链接（跳过 URL、锚点与占位符）。 */
function localMarkdownLinks(text: string): string[] {
  const links: string[] = [];
  for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = match[1].trim();
    if (target.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.includes("<")) continue;
    links.push(target.split("#")[0]!);
  }
  return links;
}

describe("Codex skills 构建：产物布局与同步接口", () => {
  it("同步生成四个核心流程、五个兼容入口、默认工作流与打包的交互规范", () => {
    const pluginRoot = makeTemp("plugin");
    const written = buildSkills(REPO_ROOT, pluginRoot);

    // 同步函数：调用返回时文件已经落盘（返回数组而不是 Promise）。
    expect(Array.isArray(written)).toBe(true);

    for (const name of ALL_SKILLS) {
      const file = join(pluginRoot, skillPath(name));
      expect(existsSync(file), `缺技能 ${name}`).toBe(true);
      expect(written).toContain(file);
    }
    expect(existsSync(join(pluginRoot, "workflow.md"))).toBe(true);
    expect(existsSync(join(pluginRoot, "skills", "nonllis-start", INTERACTION_RESOURCE))).toBe(true);
    expect(written).toContain(join(pluginRoot, "skills", "nonllis-start", INTERACTION_RESOURCE));
    expect(written.every((path) => isAbsolute(path) && existsSync(path))).toBe(true);
  });

  it("每个技能都有合法 front matter，name 与目录一致且 description 含 $技能调用", () => {
    const pluginRoot = makeTemp("plugin");
    buildSkills(REPO_ROOT, pluginRoot);
    for (const name of ALL_SKILLS) {
      const text = read(pluginRoot, skillPath(name));
      const meta = frontMatter(text);
      expect(meta.name).toBe(name);
      expect(meta.description.length).toBeGreaterThan(20);
      expect(meta.description.length).toBeLessThanOrEqual(1024);
      expect(meta.description).toContain(`$nonllis:${name}`);
      expect(meta.description).not.toContain("\n");
    }
  });

  it("非绝对路径或空路径参数被拒绝", () => {
    const pluginRoot = makeTemp("plugin");
    expect(() => buildSkills("relative/source", pluginRoot)).toThrow(/absolute/i);
    expect(() => buildSkills(REPO_ROOT, "relative/plugin")).toThrow(/absolute/i);
    expect(() => buildSkills("", pluginRoot)).toThrow(/non-empty/i);
  });
});

describe("Codex skills 构建：从共用原文派生", () => {
  it("修改原文技能 / prompt / workflow / 交互规范后产物跟着变化，且原版文件不被改写", () => {
    const source = copySourceFixture();
    const pluginBefore = makeTemp("plugin-before");
    buildSkills(source, pluginBefore);

    const sourceFiles = [
      "skills/nonllis-check/SKILL.md",
      "prompts/nonllis-status.md",
      "workflow.md",
      ".nonllis/spec/interaction.md",
    ];
    const originalContents = new Map(sourceFiles.map((file) => [file, readFileSync(join(source, file), "utf8")]));

    // 夹具原文写入唯一标记，随后确认所有对应产物都能看到该标记。
    writeFileSync(
      join(source, "skills/nonllis-check/SKILL.md"),
      `${originalContents.get("skills/nonllis-check/SKILL.md")}\n\n<!-- regression-marker-check -->\n`,
      "utf8",
    );
    const statusSource = originalContents.get("prompts/nonllis-status.md")!;
    writeFileSync(
      join(source, "prompts/nonllis-status.md"),
      `${statusSource.replace("description: 查看 nonllis 当前状态", "description: 查看 nonllis 当前状态（变体）")}\n\n<!-- regression-marker-status -->\n`,
      "utf8",
    );
    writeFileSync(
      join(source, "workflow.md"),
      `${originalContents.get("workflow.md")}\n\n<!-- regression-marker-workflow -->\n`,
      "utf8",
    );
    writeFileSync(
      join(source, ".nonllis/spec/interaction.md"),
      `${originalContents.get(".nonllis/spec/interaction.md")}\n\n<!-- regression-marker-interaction -->\n`,
      "utf8",
    );

    const pluginAfter = makeTemp("plugin-after");
    buildSkills(source, pluginAfter);

    expect(read(pluginBefore, skillPath("nonllis-check"))).not.toContain("regression-marker-check");
    expect(read(pluginAfter, skillPath("nonllis-check"))).toContain("regression-marker-check");
    expect(read(pluginBefore, skillPath("nonllis-status"))).not.toContain("regression-marker-status");
    expect(read(pluginAfter, skillPath("nonllis-status"))).not.toContain("regression-marker-status"); // 兼容入口只共享描述。
    expect(frontMatter(read(pluginAfter, skillPath("nonllis-status"))).description).toContain("（变体）");
    expect(read(pluginBefore, "workflow.md")).not.toContain("regression-marker-workflow");
    expect(read(pluginAfter, "workflow.md")).toContain("regression-marker-workflow");
    expect(read(pluginAfter, "skills/nonllis-start/references/interaction.md")).toContain(
      "regression-marker-interaction",
    );

    // 构建只读原文：输入夹具内容除我们上面的显式修改外没有被构建过程改动。
    expect(readFileSync(join(source, "skills/nonllis-check/SKILL.md"), "utf8")).toContain("regression-marker-check");
    expect(readFileSync(join(source, "prompts/nonllis-status.md"), "utf8")).toContain("regression-marker-status");
  });

  it("构建真实仓库原文不会修改原 pi 文件", () => {
    const protectedFiles = [
      ...PI_SKILLS.map((name) => `skills/${name}/SKILL.md`),
      "prompts/nonllis-init.md",
      "prompts/nonllis-start.md",
      "prompts/nonllis-status.md",
      "prompts/nonllis-finish.md",
      "workflow.md",
      ".nonllis/spec/interaction.md",
    ];
    const before = new Map(protectedFiles.map((file) => [file, readFileSync(join(REPO_ROOT, file), "utf8")]));
    const pluginRoot = makeTemp("plugin");
    buildSkills(REPO_ROOT, pluginRoot);
    for (const file of protectedFiles) {
      expect(readFileSync(join(REPO_ROOT, file), "utf8"), `${file} 被构建改写了`).toBe(before.get(file));
    }
    // 原版目录里也不应凭空多出生成物。
    expect(walkFiles(join(REPO_ROOT, "prompts")).some((file) => file.includes("SKILL.md"))).toBe(false);
  });
});

describe("Codex skills 构建：宿主适配", () => {
  let pluginRoot = "";

  beforeAll(() => {
    pluginRoot = makeTemp("adapted");
    buildSkills(REPO_ROOT, pluginRoot);
  });

  it("生成物不含 pi 专属委托工具、斜杠命令与只对源码仓成立的路径", () => {
    const mdFiles = [
      join(pluginRoot, "workflow.md"),
      ...ALL_SKILLS.map((name) => join(pluginRoot, skillPath(name))),
    ];
    const forbidden: Array<{ label: string; pattern: RegExp }> = [
      { label: "Pi 模板参数", pattern: /\$ARGUMENTS/ },
      { label: "acp_delegate", pattern: /acp_delegate/ },
      { label: "斜杠 nonllis 命令", pattern: /(?<!\.\.)\/nonllis-(?:init|start|status|finish|journal)\b/ },
      { label: "before_agent_start", pattern: /before_agent_start/ },
      { label: "/reload", pattern: /\/reload/ },
      { label: "docs/polyrepo-rollout.md", pattern: /docs\/polyrepo-rollout\.md/ },
      { label: "skills/.../SKILL.md 源路径", pattern: /skills\/nonllis-[a-z-]+\/SKILL\.md/ },
      { label: "prompts/ 源路径", pattern: /prompts\// },
    ];
    for (const file of mdFiles) {
      const text = readFileSync(file, "utf8");
      for (const { label, pattern } of forbidden) {
        expect(text, `${relative(pluginRoot, file)} 仍含 ${label}`).not.toMatch(pattern);
      }
    }
  });

  it("五角色按原生名派发，保持工作流门禁和跨宿主日志格式", () => {
    const workflow = read(pluginRoot, "workflow.md");
    const blocks = parseWorkflowBlocks(workflow);
    expect(blocks.get("planning")).toContain("$nonllis:nonllis-start plan");
    expect(blocks.get("planning")).toContain("acp_researcher");
    for (const role of ["researcher", "planner", "oracle"]) {
      expect(workflow).toContain("acp_" + role);
      expect(read(pluginRoot, skillPath("nonllis-start"))).toContain("acp_" + role);
    }
    for (const role of ["worker", "reviewer"]) expect(blocks.get("in_progress")).toContain("acp_" + role);
    expect(blocks.get("in_progress")).toContain("fork_context=false");
    expect(workflow.trim().split("\n").length).toBeLessThanOrEqual(80);
    expect(workflow).toContain("Delegation: review");
    expect(workflow).toContain("acp_reviewer");
    expect(workflow).toContain("On only:");
    expect(workflow).toMatch(/\| `normal` \|.*命中阈值才派（见 `### Sub-agent dispatch`） \| 建议 \|/);
    const dispatchAt = workflow.search(/^### Sub-agent dispatch$/m);
    expect(dispatchAt).toBeGreaterThan(0);
    const dispatchSection = workflow.slice(dispatchAt, workflow.indexOf("\n[workflow-state:", dispatchAt));
    expect(dispatchSection).toContain("Codex host constraints");
    expect(blocks.get("in_progress")).toContain("On only: When it saves total cost");
    expect(read(pluginRoot, skillPath("nonllis-check"))).toContain("`acp_reviewer` 只读");
    expect(read(pluginRoot, skillPath("nonllis-check"))).toContain("`acp_worker`");
    expect(read(pluginRoot, skillPath("nonllis-finish"))).toContain("dispatch: worker=1(~3m) reviewer=1(~8m)");
    for (const name of CORE) {
      const skill = read(pluginRoot, skillPath(name));
      expect(skill).not.toMatch(/`(?:researcher|planner|oracle|worker|reviewer)`|acp_acp_/);
      expect(skill).toContain("fork_context=false");
      expect(skill).toContain("`Delegation: review` 时主会话独立完成调研、规划、实现和验证，受管派发只接受独立只读 `acp_reviewer`");
      expect(skill).toContain("强制评审不可用时标记待独立评审，阻断提交与收尾，不得伪称通过");
    }
  });

  it("交付可暂缓收尾，归档和日志发生部分失败时核对实际落盘结果", () => {
    for (const workflow of ["workflow.md", "workflow-solo.md"]) {
      const blocks = parseWorkflowBlocks(read(pluginRoot, workflow));
      expect(blocks.get("in_progress")).toContain("If asked to defer, stop before commit, archive and journal.");
    }
    const check = read(pluginRoot, skillPath("nonllis-check"));
    expect(check).toMatch(/暂缓提交或归档.*不得提交.*nonllis_journal/);
    expect(check).toMatch(/变更和验证均未变.*不能凭启动记录或 DONE 放行/);
    const finish = read(pluginRoot, skillPath("nonllis-finish"));
    expect(finish).toMatch(/用户暂缓提交或归档.*journal 一起暂缓/);
    expect(finish).toContain("禁止盲目重放");
    expect(finish).toContain("已移动目录、task.json、已写日志和索引");
    expect(read(pluginRoot, skillPath("nonllis-check"))).toContain("单仓遵循本项目索引。仅 polyrepo");
    const journal = read(pluginRoot, skillPath("nonllis-journal"));
    expect(journal).toContain("手动记录不归档、不提交");
    expect(journal).not.toContain("刚归档的任务目录名");
  });

  it("技能与工作流使用 $技能调用、实际 MCP 工具名与原评审门禁", () => {
    const workflow = read(pluginRoot, "workflow.md");
    expect(workflow).toContain("### Gates");
    expect(workflow).toContain("### Task tiers");
    expect(workflow).toContain("### Sub-agent dispatch");
    expect(workflow).toContain("start gate");
    expect(workflow).toContain("PRD approval authorizes necessary local commits within scope");
    expect(workflow).not.toMatch(/commit_plan|confirmCommits|commits=|work commit count/);
    expect(workflow).toContain("Codex host constraints");
    expect(workflow).toContain("never claim an independent reviewer ran");
    expect(workflow).toContain("Sub-agents never own lifecycle writes");
    expect(workflow).toContain("$nonllis:nonllis-check prepare");
    expect(workflow).toContain("$nonllis:nonllis-check");
    expect(workflow).toContain("$nonllis:nonllis-finish");
    expect(workflow).toContain("nonllis_task");
    expect(workflow).toContain("nonllis_worktree");
    expect(workflow).toContain("merge each into its line checkout");
    const paths = read(pluginRoot, "skills/nonllis-check/references/paths.md");
    expect(paths).toContain("任务目录和指针留在纪律根");
    expect(paths).toContain("逐仓合入对应客户线检出");

    const check = read(pluginRoot, skillPath("nonllis-check"));
    expect(check).toContain("`trivial`");
    expect(check).toContain("`normal`");
    expect(check).toContain("`large`");
    expect(check).toContain("diff` > 300");
    expect(check).toContain("待独立评审");
    expect(check).toContain("不得伪称");
    expect(check).toContain("Codex 宿主");
    expect(check).toContain("生命周期");

    const expectedTools: Record<string, string[]> = {
      "nonllis-init": ["nonllis_init"],
      "nonllis-start": ["nonllis_task", "nonllis_worktree"],
      "nonllis-finish": ["nonllis_task", "nonllis_journal", "nonllis_worktree"],
    };
    for (const name of CORE) {
      const text = read(pluginRoot, skillPath(name));
      expect(text, `${name} 缺 $技能调用`).toContain(`$nonllis:${name}`);
      expect(text).toContain("待独立评审");
      expect(text).toContain("不得代行生命周期");
      for (const tool of expectedTools[name] ?? []) {
        expect(text, `${name} 缺 MCP 工具 ${tool}`).toContain(tool);
      }
    }
  });

  it("工作流与技能里的 $nonllis-* 引用都指向本次生成的技能，没有悬空入口", () => {
    const known = new Set(ALL_SKILLS);
    const files = [
      join(pluginRoot, "workflow.md"),
      ...ALL_SKILLS.map((name) => join(pluginRoot, skillPath(name))),
    ];
    const seen = new Set<string>();
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\$nonllis:(nonllis-[a-z-]+)/g)) {
        seen.add(match[1]);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
    for (const name of seen) {
      expect(known, `悬空技能引用 $${name}`).toContain(name);
    }
  });

  it("接续已有任务优先于创建新任务", () => {
    const text = read(pluginRoot, skillPath("nonllis-start"));
    expect(text).toMatch(/no_task` 时先检查是否要接续已有任务。/);
    const resume = text.split("## resume")[1].split("## plan")[0];
    expect(resume).toMatch(/`name`.*完整任务目录名.*日期前缀/);
    expect(resume).toContain("不以标题、简称或路径试启动");
    expect(resume).toContain("请求恢复不代表批准");
    expect(resume).toContain("不要重建已有任务");
    expect(text).toContain("nonllis_task create");
  });

  it("小改免任务与 close 双端一致，详细评审字段只在 finish 技能", () => {
    const workflow = parseWorkflowBlocks(read(pluginRoot, "workflow.md"));
    const solo = parseWorkflowBlocks(read(pluginRoot, "workflow-solo.md"));
    for (const [label, blocks] of [["workflow", workflow], ["workflow-solo", solo]] as const) {
      const noTask = blocks.get("no_task") ?? "";
      expect(noTask).toContain("接续先核对任务、PRD 和授权。nonllis_task start 的 name 填完整任务目录名。");
      expect(noTask, `${label} 缺小改条件`).toContain(
        "限单仓单层、至多两文件，不改契约和核心不变量",
      );
      expect(noTask, `${label} 缺正式任务分流`).toContain("For other edits, call nonllis_task create first");
      expect(noTask, `${label} 仍先要求所有改动建任务`).not.toContain("For new edits, call nonllis_task create first");
    }
    const progress = workflow.get("in_progress") ?? "";
    expect(progress).toContain('`nonllis_task` `action: "close"`');
    expect(progress).toContain("$nonllis:nonllis-finish");
    expect(progress).not.toContain('outcome: "passed"');
    expect(progress).not.toContain("review.commits");
    const soloProgress = solo.get("in_progress") ?? "";
    expect(soloProgress).toContain("$nonllis:nonllis-finish");
    expect(soloProgress).not.toContain("review.source");

    const finish = read(pluginRoot, skillPath("nonllis-finish"));
    expect(finish).toMatch(/`review\.outcome` 必填 `"passed"`/);
    expect(finish).toContain("完整 OID 列表");
    expect(finish).toContain("`review.source` 必填");
    expect(finish).toContain("工具不独立认证线程身份");
    expect(finish).toContain("仅用于异常手动恢复");
    expect(finish).toContain("不重复执行 `close` 已完成的步骤");

    const start = read(pluginRoot, skillPath("nonllis-start"));
    expect(start).toContain("符合小改边界");
    expect(start).toContain("一次调用");
    expect(start).not.toContain("review.commits");
  });

  it("五个旧名称直接定位到唯一核心章节，保留参数且不内嵌第二份流程", () => {
    const aliases = [
      ["status", "start", "status", "只读查询"],
      ["brainstorm", "start", "plan", "未经批准不得启动"],
      ["before-dev", "check", "prepare", "不执行验收"],
      ["update-spec", "check", "spec", "不提交"],
      ["journal", "finish", "journal", "不调用 close"],
    ];
    expect(readdirSync(join(pluginRoot, "skills")).sort()).toEqual([...ALL_SKILLS].sort());
    for (const [key, owner, operation, guard] of aliases) {
      const alias = read(pluginRoot, skillPath("nonllis-" + key));
      expect(alias).toContain("保留原请求和全部参数");
      expect(alias).toContain(guard);
      expect(alias).not.toMatch(/^## /m);
      expect(alias).toContain(`(../nonllis-${owner}/SKILL.md#${operation})`);
      expect(CORE).toContain("nonllis-" + owner);
      const target = read(pluginRoot, skillPath("nonllis-" + owner));
      expect(target.split(`\n## ${operation}\n`)).toHaveLength(2);
    }
    for (const file of ["workflow.md", "workflow-solo.md"]) {
      expect(read(pluginRoot, file)).not.toMatch(/nonllis-(status|brainstorm|before-dev|update-spec|journal)\b/);
    }
  });

  it("生成的默认工作流仍可被 parseWorkflowBlocks 解析出三个状态块", () => {
    const blocks = parseWorkflowBlocks(read(pluginRoot, "workflow.md"));
    const solo = parseWorkflowBlocks(read(pluginRoot, "workflow-solo.md"));
    expect(solo.get("in_progress")).toContain("$nonllis:nonllis-check");
    expect(solo.get("in_progress")).not.toMatch(/acp_|reviewer/);
    expect([...blocks.keys()].sort()).toEqual(["in_progress", "no_task", "planning"]);
    for (const body of blocks.values()) {
      expect(body.trim().length).toBeGreaterThan(20);
    }
  });
});

describe("Codex skills 构建：独立可用与无死链", () => {
  let pluginRoot = "";

  beforeAll(() => {
    pluginRoot = makeTemp("standalone");
    buildSkills(REPO_ROOT, pluginRoot);
  });

  it("start plan 引用的交互规范随技能打包且内容可用", () => {
    const brainstorm = read(pluginRoot, skillPath("nonllis-start"));
    const resource = join(pluginRoot, "skills", "nonllis-start", INTERACTION_RESOURCE);
    expect(brainstorm).toContain(INTERACTION_RESOURCE);
    expect(brainstorm).toContain("填完模板三节就展示 PRD 请求批准");
    expect(brainstorm).toContain("只有用户明确批准");
    expect(brainstorm).toContain("`large` 必写");
    expect(statSync(resource).isFile()).toBe(true);
    const text = readFileSync(resource, "utf8");
    for (const clause of ["推荐项恒定排在第一位", "门禁不等于决策", "`all A`", "| 候选项编号 | `A` `B` `C` … |"]) {
      expect(text, `交互规范缺条款：${clause}`).toContain(clause);
    }
    expect(text).not.toContain("../../.nonllis/spec/interaction.md");
    expect(text).not.toContain("test/unit/docs.test.ts");
  });

  it("所有生成文档中的相对 markdown 链接都能在插件目录内解析", () => {
    const mdFiles = walkFiles(pluginRoot).filter((file) => file.endsWith(".md"));
    const foundLinks: string[] = [];
    for (const file of mdFiles) {
      const text = readFileSync(file, "utf8");
      for (const target of localMarkdownLinks(text)) {
        foundLinks.push(target);
        const resolved = resolve(dirname(file), target);
        expect(existsSync(resolved), `${relative(pluginRoot, file)} 的链接 ${target} 不存在`).toBe(true);
      }
    }
    expect(foundLinks).toContain(INTERACTION_RESOURCE);
  });

  it("生成物不嵌入源码目录绝对路径，可整体移走独立加载", () => {
    const mdFiles = walkFiles(pluginRoot).filter((file) => file.endsWith(".md"));
    for (const file of mdFiles) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toContain(REPO_ROOT);
    }
  });
});
