/**
 * context.ts 的单测（design.md §3.3 / §10）：给定目录树 → 期望文本快照。
 * 覆盖 no_task / planning / in_progress / warning 四种形态，外加 startup 段。
 * 文本不含时间戳/随机值，可直接断言完整字符串（字节级稳定）。
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildStartupSection,
  buildStateSection,
  buildWarning,
  readJournalInfo,
} from "../../extensions/nonllis/context.ts";
import type { ResolvedWorkflow } from "../../extensions/nonllis/workflow.ts";
import { resolveWorkflow } from "../../extensions/nonllis/workflow.ts";
import { fallbackWorkspace } from "../../extensions/nonllis/workspace.ts";

/** 临时项目根脚手架。 */
function makeRoot(): string {
  const root = join(tmpdir(), `nonllis-test-ctx-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(root, ".nonllis"), { recursive: true });
  return root;
}

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** package 内置 workflow 的三个块（与真实 workflow.md 相同的结构）。 */
const PACKAGE_WF = [
  "# workflow",
  "",
  "[workflow-state:no_task]",
  "No active task. Call nonllis_task create first.",
  "[/workflow-state:no_task]",
  "",
  "[workflow-state:planning]",
  "Task is in planning. Write prd.md and get approval.",
  "[/workflow-state:planning]",
  "",
  "[workflow-state:in_progress]",
  "Implementation allowed. Dispatch worker via acp_delegate.",
  "[/workflow-state:in_progress]",
].join("\n");

/** 建好 package 端 workflow.md 的假 package 根。 */
function makePackageRoot(): string {
  const packageRoot = join(tmpdir(), `nonllis-test-ctxpkg-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(join(packageRoot, "workflow.md"), PACKAGE_WF, "utf8");
  cleanedDirs.push(packageRoot);
  return packageRoot;
}

const STATUSES = ["no_task", "planning", "in_progress"] as const;

function buildState(root: string, packageRoot: string): string {
  return buildStateSection({
    ws: fallbackWorkspace(root, "test"),
    workflow: resolveWorkflow(root, packageRoot, STATUSES),
  });
}

describe("buildStateSection", () => {
  it("no_task：状态行 + no_task 面包屑块", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();

    const text = buildState(root, packageRoot);
    expect(text).toBe(
      [
        "Status: no_task",
        "Next: No active task. Call nonllis_task create first.",
        "",
        "No active task. Call nonllis_task create first.",
      ].join("\n") + "\n",
    );
  });

  it("planning：Task 行 + Artifacts 行 + planning 面包屑块", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();

    const name = "12-10-demo";
    const dir = join(root, ".nonllis", "tasks", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "演示任务", status: "planning",
        created_at: "2026-12-10", completed_at: null, branch: null, parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    writeFileSync(join(dir, "prd.md"), "# 演示任务\n", "utf8");
    writeFileSync(join(dir, "design.md"), "# design\n", "utf8");
    writePointerFile(root, name);

    const text = buildState(root, packageRoot);
    expect(text).toBe(
      [
        "Status: planning",
        `Task: ${name} (演示任务)`,
        "Artifacts: prd.md, design.md",
        "Next: Task is in planning. Write prd.md and get approval.",
        "",
        "Task is in planning. Write prd.md and get approval.",
      ].join("\n") + "\n",
    );
  });

  it("in_progress：research/ 目录计入 Artifacts", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();

    const name = "12-11-work";
    const dir = join(root, ".nonllis", "tasks", name);
    mkdirSync(join(dir, "research"), { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "work", status: "in_progress",
        created_at: "2026-12-11", completed_at: null, branch: "main", parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    writePointerFile(root, name);

    const text = buildState(root, packageRoot);
    expect(text).toContain("Status: in_progress");
    expect(text).toContain("Artifacts: research");
    expect(text).toContain("Next: Implementation allowed. Dispatch worker via acp_delegate.");
  });

  it("workflow.local.md 内容追加在面包屑之后", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();
    writeFileSync(join(root, ".nonllis", "workflow.local.md"), "Project rule: run pnpm lint first.", "utf8");

    const text = buildState(root, packageRoot);
    expect(text).toContain("Project rule: run pnpm lint first.");
    // local 内容在面包屑正文之后
    expect(text.indexOf("No active task. Call nonllis_task create first."))
      .toBeLessThan(text.indexOf("Project rule: run pnpm lint first."));
  });

  it("缺当前状态的块 → Next 行可见报错", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    // 覆盖文件只有 no_task 块
    writeFileSync(
      join(root, ".nonllis", "workflow.md"),
      "[workflow-state:no_task]\nonly block\n[/workflow-state:no_task]",
      "utf8",
    );
    // active 任务是 planning → 需要的 planning 块缺失
    const name = "12-10-p";
    const dir = join(root, ".nonllis", "tasks", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "t", status: "planning",
        created_at: "2026-12-10", completed_at: null, branch: null, parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    writePointerFile(root, name);

    const text = buildState(root, packageRootIfUnused());
    expect(text).toContain(
      `[missing workflow-state:planning block in ${join(root, ".nonllis", "workflow.md")}]`,
    );
  });

  it("stale 指针：清理 + 段首提示行，状态按 no_task", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();
    writePointerFile(root, "99-99-ghost");

    const text = buildState(root, packageRoot);
    expect(text).toContain("Stale pointer cleared: 99-99-ghost");
    expect(text).toContain("Status: no_task");
    // 指针文件已被删除
    expect(require("node:fs").existsSync(join(root, ".nonllis", "RUNTIME", "active-task"))).toBe(false);
  });

  it("task.json 损坏 → [nonllis-warning] 段", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();
    const name = "12-10-bad";
    mkdirSync(join(root, ".nonllis", "tasks", name), { recursive: true });
    writeFileSync(join(root, ".nonllis", "tasks", name, "task.json"), "{broken json", "utf8");
    writePointerFile(root, name);

    const text = buildState(root, packageRoot);
    expect(text.startsWith("[nonllis-warning]")).toBe(true);
    expect(text).toContain(name);
    expect(text).toContain("invalid JSON");
  });
});

describe("buildStartupSection", () => {
  it("完整信息：branch/dirty/journal/spec/workflow 四行", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();
    const workflow = resolveWorkflow(root, packageRoot, STATUSES);

    const text = buildStartupSection(
      fallbackWorkspace(root),
      { branch: "main", dirty: 3 },
      { file: ".nonllis/workspace/non/journal-2.md", lines: 410, sessions: 12 },
      workflow,
    );
    expect(text).toBe(
      [
        "Checkout: main",
        "Branch: main | dirty: 3 paths",
        "Journal: .nonllis/workspace/non/journal-2.md (410 lines, 12 sessions)",
        "Spec index: .nonllis/spec/index.md",
        "Workflow: package default",
      ].join("\n"),
    );
  });

  it("非 git / 无 journal / 项目覆盖 → 各行降级显示", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    writeFileSync(
      join(root, ".nonllis", "workflow.md"),
      "[workflow-state:no_task]\nx\n[/workflow-state:no_task]",
      "utf8",
    );
    const workflow = resolveWorkflow(root, makePackageRoot(), STATUSES);

    const text = buildStartupSection(fallbackWorkspace(root), null, null, workflow);
    expect(text).toBe(
      [
        "Checkout: main",
        "Branch: n/a | dirty: n/a paths",
        "Journal: (no journal yet)",
        "Spec index: .nonllis/spec/index.md",
        "Workflow: .nonllis/workflow.md",
      ].join("\n"),
    );
  });
});

describe("readJournalInfo", () => {
  it("取 N 最大的 journal，统计行数与 Session 数", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const ws = join(root, ".nonllis", "workspace", "non");
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(ws, "journal-1.md"), "# part 1\n## Session 1: a\n", "utf8");
    writeFileSync(
      join(ws, "journal-2.md"),
      "# part 2\n## Session 5: b\nbody\n## Session 6: c\nbody\n",
      "utf8",
    );

    const info = readJournalInfo(root);
    expect(info).not.toBeNull();
    expect(info?.file).toBe(".nonllis/workspace/non/journal-2.md");
    expect(info?.lines).toBe(5);
    expect(info?.sessions).toBe(2);
  });

  it("无 workspace → null", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    expect(readJournalInfo(root)).toBeNull();
  });
});

describe("buildWarning", () => {
  it("warning 文本以 [nonllis-warning] 开头", () => {
    const text = buildWarning(["Active task x is broken", "Fix task.json"]);
    expect(text).toBe("[nonllis-warning]\nActive task x is broken\nFix task.json");
  });
});

// ---------------------------------------------------------------------------
// 测试辅助
// ---------------------------------------------------------------------------

/** 写 active-task 指针文件。 */
function writePointerFile(root: string, name: string): void {
  mkdirSync(join(root, ".nonllis", "RUNTIME"), { recursive: true });
  writeFileSync(join(root, ".nonllis", "RUNTIME", "active-task"), name, "utf8");
}

/** 占位：某些用例不需要 packageRoot 但 resolveWorkflow 需要一个路径。 */
function packageRootIfUnused(): string {
  return join(tmpdir(), "nonllis-unused-package-root");
}

// 引用类型确保 import 不被裁剪（ResolvedWorkflow 用于类型标注文档）
type _Workflow = ResolvedWorkflow;

// ---------------------------------------------------------------------------
// worktree 支持（任务 12-10-worktree-p0p1：prd R5）
// ---------------------------------------------------------------------------

/** 写一个会话指针文件（相对 repoRoot 的 checkout 路径）。 */
function writeSessionPointer(repoRoot: string, key: string, task: string, checkout = "."): void {
  const dir = join(repoRoot, ".nonllis", "RUNTIME", "sessions");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${key}.json`),
    JSON.stringify({ task, checkout, branch: null, updated_at: "2026-12-10T00:00:00.000Z" }) + "\n",
    "utf8",
  );
}

/** 写一个任务目录（title/status 可指定）。 */
function writeTask(root: string, name: string, title: string, status: string, branch: string | null = null): void {
  const dir = join(root, ".nonllis", "tasks", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "task.json"),
    JSON.stringify({
      name, title, status, created_at: "2026-12-10", completed_at: null, branch, parent: null, notes: "",
    }) + "\n",
    "utf8",
  );
}

describe("worktree：startup 与 state 注入（R5）", () => {
  it("startup：worktree 的 Checkout 行带相对路径与主 checkout 名", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const wt = join(root, "..", `${root.split("/").pop()}-wt`);
    cleanedDirs.push(wt);
    const workflow = resolveWorkflow(root, makePackageRoot(), STATUSES);
    const ws = { checkoutRoot: wt, repoRoot: root, isWorktree: true, sessionKey: "s1" };

    const text = buildStartupSection(ws, { branch: "feat/x", dirty: 2 }, null, workflow);
    expect(text.split("\n")[0]).toBe(`Checkout: ../${root.split("/").pop()}-wt (worktree of ${root.split("/").pop()})`);
    expect(text).toContain("Branch: feat/x | dirty: 2 paths");
  });

  it("state：Others 行列出别的会话的任务（按任务名排序）且重复注入字节一致", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();
    writeTask(root, "12-10-a", "A", "in_progress");
    writeTask(root, "12-10-b", "B", "planning");
    writeSessionPointer(root, "s1", "12-10-a");
    writeSessionPointer(root, "s2", "12-10-b");
    const ws = { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "s1" };
    const workflow = resolveWorkflow(root, packageRoot, STATUSES);

    const first = buildStateSection({ ws, workflow });
    const second = buildStateSection({ ws, workflow });
    expect(first).toBe(second); // 注入稳定性
    expect(first).toContain("Status: in_progress");
    expect(first).toContain("Task: 12-10-a (A)");
    expect(first).toContain("Others: 12-10-b (planning, main)");
    expect(first).not.toContain("12-10-a (in_progress, main)");
  });

  it("state：任务目录只在 worktree → Task 行标出 (in worktree ...)", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const wt = join(root, "..", `${root.split("/").pop()}-wt`);
    cleanedDirs.push(wt);
    mkdirSync(join(wt, ".nonllis", "tasks"), { recursive: true });
    writeTask(wt, "12-10-w", "W", "in_progress", "feat/w");
    writeSessionPointer(root, "s1", "12-10-w", "../" + (wt.split("/").pop() ?? ""));

    const workflow = resolveWorkflow(root, makePackageRoot(), STATUSES);
    const text = buildStateSection({
      ws: { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "s1" },
      workflow,
    });
    expect(text).toContain("Task: 12-10-w (W) (in worktree ../");
    expect(text).toContain("Status: in_progress");
  });
});


describe("worktree：任务目录只在主 checkout（R5）", () => {
  it("worktree 会话的 Task 行标 (in the main checkout)", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const wt = join(root, "..", `${root.split("/").pop()}-wt`);
    cleanedDirs.push(wt);
    mkdirSync(join(wt, ".nonllis", "tasks"), { recursive: true });
    writeTask(root, "12-10-mainonly", "只在主仓", "in_progress", "feat/x");
    writeSessionPointer(root, "s1", "12-10-mainonly", ".");

    const workflow = resolveWorkflow(root, makePackageRoot(), STATUSES);
    const text = buildStateSection({
      ws: { checkoutRoot: wt, repoRoot: root, isWorktree: true, sessionKey: "s1" },
      workflow,
    });
    expect(text).toContain("Task: 12-10-mainonly (只在主仓) (in the main checkout)");
    expect(text).toContain("Status: in_progress");
  });
});
