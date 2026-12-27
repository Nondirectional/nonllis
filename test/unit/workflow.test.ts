/**
 * workflow.ts 的解析单测（design.md §3.4 / §10）。
 * parseWorkflowBlocks 是纯函数，直接喂字符串。
 */

import { describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorkflowBlocks, resolveWorkflow } from "../../extensions/nonllis/workflow.ts";
import { renderState } from "../../extensions/nonllis/runtime.ts";
import { resolveWorkspace } from "../../extensions/nonllis/workspace.ts";
import { makeCloseRepo } from "../fixtures/close.ts";

describe("parseWorkflowBlocks", () => {
  it("解析正常块", () => {
    const text = [
      "intro text",
      "[workflow-state:no_task]",
      "No active task. Create one.",
      "[/workflow-state:no_task]",
      "",
      "[workflow-state:planning]",
      "Task is in planning.",
      "Second line.",
      "[/workflow-state:planning]",
    ].join("\n");

    const blocks = parseWorkflowBlocks(text);
    expect(blocks.size).toBe(2);
    expect(blocks.get("no_task")).toBe("\nNo active task. Create one.\n");
    expect(blocks.get("planning")).toBe("\nTask is in planning.\nSecond line.\n");
  });

  it("重复块取第一个", () => {
    const text = [
      "[workflow-state:no_task]",
      "first",
      "[/workflow-state:no_task]",
      "[workflow-state:no_task]",
      "second",
      "[/workflow-state:no_task]",
    ].join("\n");

    const blocks = parseWorkflowBlocks(text);
    expect(blocks.size).toBe(1);
    expect(blocks.get("no_task")).toContain("first");
    expect(blocks.get("no_task")).not.toContain("second");
  });

  it("未知状态名也照常解析（状态由 task.json 决定，不白名单）", () => {
    const text = [
      "[workflow-state:weird_state-1]",
      "content",
      "[/workflow-state:weird_state-1]",
    ].join("\n");
    const blocks = parseWorkflowBlocks(text);
    expect(blocks.get("weird_state-1")).toContain("content");
  });

  it("缺结束标签的块整体跳过，不误吞后续内容", () => {
    const text = [
      "[workflow-state:broken]",
      "no closing tag",
      "[workflow-state:no_task]",
      "fine",
      "[/workflow-state:no_task]",
    ].join("\n");
    const blocks = parseWorkflowBlocks(text);
    expect(blocks.has("broken")).toBe(false);
    expect(blocks.get("no_task")).toContain("fine");
  });

  it("非标签名状态（带空格/中文）不匹配，缺块可见报错由上层负责", () => {
    const blocks = parseWorkflowBlocks("[workflow-state:foo bar]\nx\n[/workflow-state:foo bar]");
    expect(blocks.size).toBe(0);
  });

  it("空文本返回空 Map", () => {
    expect(parseWorkflowBlocks("").size).toBe(0);
  });
});

describe("resolveWorkflow", () => {
  /** 建一个临时"项目根 + 假 package 根"，测覆盖/追加/缺块三种定位路径。 */
  function makeScaffold(projectWorkflow: string | null, localWorkflow: string | null) {
    const root = join(tmpdir(), `nonllis-test-wf-${process.pid}-${Math.random().toString(36).slice(2)}`);
    const packageRoot = join(tmpdir(), `nonllis-test-pkg-${process.pid}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(join(root, ".nonllis"), { recursive: true });
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(join(packageRoot, "workflow.md"), "package default", "utf8");
    if (projectWorkflow !== null) {
      writeFileSync(join(root, ".nonllis/workflow.md"), projectWorkflow, "utf8");
    }
    if (localWorkflow !== null) {
      writeFileSync(join(root, ".nonllis/workflow.local.md"), localWorkflow, "utf8");
    }
    return {
      root,
      packageRoot,
      cleanup: () => {
        rmSync(root, { recursive: true, force: true });
        rmSync(packageRoot, { recursive: true, force: true });
      },
    };
  }

  it("项目覆盖文件存在 → source=project，内容来自项目", () => {
    const s = makeScaffold(
      "[workflow-state:planning]\nproject block\n[/workflow-state:planning]",
      null,
    );
    try {
      const wf = resolveWorkflow(s.root, s.packageRoot, ["planning"]);
      expect(wf.source).toBe("project");
      expect(wf.file).toBe(join(s.root, ".nonllis", "workflow.md"));
      expect(wf.blocks.get("planning")).toContain("project block");
      expect(wf.local).toBeNull();
      expect(wf.missing).toEqual([]);
    } finally {
      s.cleanup();
    }
  });

  it("项目无覆盖 → 回退 package 内置；workflow.local.md 被读出", () => {
    const s = makeScaffold(null, "local extra rules");
    try {
      const wf = resolveWorkflow(s.root, s.packageRoot, ["planning"]);
      expect(wf.source).toBe("package");
      expect(wf.blocks.size).toBe(0);
      expect(wf.missing).toEqual(["planning"]);
      expect(wf.local).toBe("local extra rules");
    } finally {
      s.cleanup();
    }
  });

  it("missing 列出所有关心但缺失的状态", () => {
    const s = makeScaffold(
      "[workflow-state:no_task]\nx\n[/workflow-state:no_task]",
      null,
    );
    try {
      const wf = resolveWorkflow(s.root, s.packageRoot, ["no_task", "planning", "in_progress"]);
      expect(wf.missing).toEqual(["planning", "in_progress"]);
    } finally {
      s.cleanup();
    }
  });
});

describe("默认工作流的实际注入", () => {
  const text = readFileSync(join(process.cwd(), "workflow.md"), "utf8");
  const blocks = parseWorkflowBlocks(text);

  it("控制每轮面包屑与全文预算", () => {
    expect([...blocks.keys()]).toEqual(["no_task", "planning", "in_progress"]);
    expect(text.trim().split("\n").length).toBeLessThanOrEqual(80);
    const lines = [...blocks.values()].flatMap(body => body.trim().split("\n"));
    expect(lines.length).toBeLessThanOrEqual(15);
  });

  it("PRD 按范围授权，工作提交可拆合，归档保留任务归属", () => {
    expect(blocks.get("planning")).toContain("local commits within scope");
    const progress = blocks.get("in_progress")!;
    expect(text).toContain("split independently reversible changes");
    expect(progress).toContain("Task: <name>");
    expect(progress).toContain("approval for scope changes");
    expect(text).not.toMatch(/commit_plan|confirmCommits|commits=|work commit count/);
  });

  it("单项调研无需建任务，规划只派只读调研，获批后可下放单项实现", () => {
    expect(text).toMatch(/With an active task,.*Active task:.*PRD/);
    expect(blocks.get("no_task")).toMatch(/No active task.*Answer directly.*On only:.*even one lookup.*researcher.*total cost/i);
    expect(blocks.get("no_task")).toContain("Answer directly in requested format.");
    expect(blocks.get("planning")).toMatch(/total cost.*even one investigation.*read-only .researcher/);
    expect(blocks.get("in_progress")).toMatch(/total cost.*even one approved implementation or test.*worker/);
  });

  it("规划只读，执行按档位评审，修复与复验交回实现者", () => {
    expect(blocks.get("planning")).toMatch(/No product edits.*Load nonllis-start plan.*read-only .*researcher/);
    expect(text).toMatch(/researcher.*planner.*oracle/);
    const progress = blocks.get("in_progress")!;
    expect(progress).toMatch(/trivial.*no design or independent review/);
    expect(progress).toMatch(/normal.*≥2 top-level directories.*invariants.*public interfaces.*300.*test coverage/);
    expect(progress).toMatch(/large.*Always require independent read-only .*reviewer/);
    expect(progress).toContain("Implementers fix, retest and resubmit");
    expect(progress).toContain("stay pending and block commits");
  });

  it("no_task 区分小改与正式任务，close 门禁明确评审字段与人工恢复", () => {
    const noTask = blocks.get("no_task")!;
    expect(noTask).toContain("限单仓单层、至多两文件，不改契约和核心不变量");
    expect(noTask).toContain("For other edits, call nonllis_task create first");
    expect(noTask).not.toContain("For new edits, call nonllis_task create first");
    expect(noTask).toContain("提交须另获授权");
    expect(noTask).toContain("存疑或超界先停，保留并说明改动，建任务获批再继续");
    expect(noTask).toContain("先读规范，逐行自检并全量验证");

    expect(text).toContain("**Small-edit exception (no active task)**");
    expect(text).toMatch(/skip PRD, approval, archive and journal/);
    expect(text).toMatch(/Git commit needs separate authorization/);
    expect(text).toMatch(/Existing tasks, including `trivial`, follow their original flow/);
    expect(text).toContain('`outcome: "passed"`');
    expect(text).toContain("complete `commits` (all work OIDs)");
    expect(text).toContain("main verifies reviewer identity, tool does not");
    expect(text).toMatch(/old `finish`\/`archive`\/`nonllis_journal` stay for manual recovery/i);
  });

  it("常驻 in_progress 块只保留 close 概要，详细评审字段留在 finish 技能", () => {
    const progress = blocks.get("in_progress")!;
    expect(progress).toContain('`nonllis_task` `action: "close"`');
    expect(progress).toContain("/nonllis-finish for");
    expect(text).toContain("manual recovery");
    expect(progress).not.toContain('outcome: "passed"');
    expect(progress).not.toContain("review.commits");
    expect(progress).not.toContain("review.source");
  });
});

it("单模型内置状态块覆盖三个阶段，保留审批、切片和验证门禁", () => {
  const blocks = parseWorkflowBlocks(readFileSync(join(process.cwd(), "workflow-solo.md"), "utf8"));
  expect([...blocks.keys()]).toEqual(["no_task", "planning", "in_progress", "review_pending"]);
  expect([...blocks.values()].join("")).not.toMatch(/acp_|reviewer|delegate|dispatch/);
  expect(blocks.get("no_task")).toContain("Answer directly in requested format.");
  expect(blocks.get("no_task")).toContain("限单仓单层、至多两文件，不改契约和核心不变量");
  expect(blocks.get("no_task")).toContain("For other edits, call nonllis_task create first");
  expect(blocks.get("no_task")).not.toContain("For new edits, call nonllis_task create first");
  expect(blocks.get("planning")).toContain("get approval before nonllis_task start");
  expect(blocks.get("in_progress")).toMatch(/large.*45-minute/);
  expect(blocks.get("in_progress")).toMatch(/every tier.*review every diff line.*full checks.*retest.*journal/);
  expect(blocks.get("in_progress")).toContain("Task: <name>");
  expect(blocks.get("in_progress")).toContain('`nonllis_task` `action: "close"`');
  expect(blocks.get("in_progress")).toContain("/nonllis-finish for");
  expect(blocks.get("in_progress")).not.toContain('outcome: "passed"');
  expect(blocks.get("in_progress")).not.toContain("review.source");
});

it.each([
  ["trivial", "no design or independent review"],
  ["normal", "no added test coverage"],
  ["large", "Always require independent read-only"],
])("review 在三个阶段仅去掉内置可选派发，保留 %s 门槛和项目指引", async (tier, rule) => {
  const fx = makeCloseRepo();
  try {
    const ws = await resolveWorkspace(fx.exec, fx.root, "close-test");
    const render = async () => {
      const state = await renderState(ws, fx.exec, process.cwd(), { delegation: "review" });
      expect(state).not.toMatch(/On only:|researcher|planner|oracle|worker|read-only delegation/);
      return state;
    };
    expect(await render()).toContain("仅无任务");
    const created = await fx.call({ action: "create", title: "Review mode", slug: "review-mode", tier });
    expect(created.ok, created.text).toBe(true);
    const name = /\.nonllis\/tasks\/(\S+)/.exec(created.text)![1];
    expect(await render()).toContain("Planning only");
    fx.write(`.nonllis/tasks/${name}/prd.md`, "# Goal\n\n## Requirements\n\n- work\n\n## Acceptance Criteria\n\n- [ ] pass\n");
    const started = await fx.call({ action: "start", name }, { delegation: { delegation: "review" } });
    expect(started.ok, started.text).toBe(true);
    const progress = await render();
    expect(progress).toContain(rule);
    expect(progress).toContain(`Active task: .nonllis/tasks/${name}`);
    fx.write(".nonllis/workflow.local.md", "Local On only: keep this rule");
    fx.write(".nonllis/workflow.md", "[workflow-state:in_progress]\nProject On only: keep this rule\n[/workflow-state:in_progress]");
    const custom = await renderState(ws, fx.exec, process.cwd(), { delegation: "review" });
    expect(custom).toContain("Local On only: keep this rule");
    expect(custom).toContain("Project On only: keep this rule");
  } finally {
    fx.cleanup();
  }
});

it("跨轮重读单模型档位和项目覆盖，缺档按 normal，只有 large 注入切片要求", async () => {
  const fx = makeCloseRepo();
  try {
    const ws = await resolveWorkspace(fx.exec, fx.root, "close-test");
    const render = () => renderState(ws, fx.exec, process.cwd(), { delegation: "off" });
    const created = await fx.call({ action: "create", title: "Single", slug: "single" });
    expect(created.ok).toBe(true);
    const name = /\.nonllis\/tasks\/(\S+)/.exec(created.text)![1];
    const dir = ".nonllis/tasks/" + name;
    const record = JSON.parse(readFileSync(join(fx.root, dir, "task.json"), "utf8"));
    expect(await render()).toContain("Planning only");
    for (const tier of [undefined, "trivial", "normal", "large"]) {
      fx.write(dir + "/task.json", JSON.stringify({ ...record, status: "in_progress", tier }));
      const state = await render();
      expect(state).toBe(await render());
      expect(state.includes("≤45-minute")).toBe(tier === "large");
      expect(state).toContain("review every diff line and new file");
      expect(state).toContain("approval for scope changes");
      expect(state).toContain("stop before commit, archive and journal");
      expect(state).not.toMatch(/reviewer|Planning only/);
    }
    fx.write(".nonllis/workflow.md", "[workflow-state:in_progress]\nCustom rules\n- `trivial`: keep even on large\n[/workflow-state:in_progress]");
    fx.write(".nonllis/workflow.local.md", "Local rules");
    const updated = await render();
    expect(updated).toContain("- `trivial`: keep even on large");
    expect(updated).toContain("Local rules");
    expect(updated).not.toContain("≤45-minute");
  } finally {
    fx.cleanup();
  }
});
