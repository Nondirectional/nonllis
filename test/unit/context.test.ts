/**
 * context.ts 的单测（design.md §3.3 / §10）：给定目录树 → 期望文本快照。
 * 覆盖 no_task / planning / in_progress / warning 四种形态，外加 startup 段。
 * 文本不含时间戳/随机值，可直接断言完整字符串（字节级稳定）。
 */

import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildStartupSection,
  buildStateSection,
  buildWarning,
  readJournalInfo,
} from "../../extensions/nonllis/context.ts";
import { loadReposConfig } from "../../extensions/nonllis/repos-config.ts";
import type { ResolvedWorkflow } from "../../extensions/nonllis/workflow.ts";
import { resolveWorkflow } from "../../extensions/nonllis/workflow.ts";
import { canonicalPath, fallbackWorkspace, repoViewsFor, type RepoView, type Workspace } from "../../extensions/nonllis/workspace.ts";
import { makePolyrepo } from "../fixtures/polyrepo.ts";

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

function buildState(root: string, packageRoot: string, solo = false): string {
  return buildStateSection({
    ws: fallbackWorkspace(root, "test"),
    workflow: resolveWorkflow(root, packageRoot, STATUSES, solo),
  });
}

const FORMAT_RULE = "Answer directly in requested format.";

describe("buildStateSection", () => {
  it("no_task：状态行 + no_task 面包屑块", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();

    const text = buildState(root, packageRoot);
    expect(text).toBe(
      [
        "Status: no_task",
        "Spec index: .nonllis/spec/index.md",
        "Next: No active task. Call nonllis_task create first.",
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

  it("两种包内 workflow 的实际注入：no_task 严格遵循用户指定格式且更短", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const delegated = buildState(root, process.cwd());
    const solo = buildState(root, process.cwd(), true);
    for (const [text, previousLength] of [[delegated, 729], [solo, 531]] as const) {
      expect(text.length).toBeLessThan(previousLength);
      expect(text).toContain("Next: No active task.");
      expect(text.split(FORMAT_RULE)).toHaveLength(2);
      expect(text.split("接续先核对任务、PRD 和授权。nonllis_task start 的 name 填完整任务目录名。")).toHaveLength(2);
      expect(text.split("call nonllis_task create first")).toHaveLength(2);
      expect(text.split("限单仓单层、至多两文件，不改契约和核心不变量")).toHaveLength(2);
      expect(text.split("For other edits, call nonllis_task create first")).toHaveLength(2);
      expect(text).not.toContain("For new edits, call nonllis_task create first");
      expect(text.trim().split("\n").filter((line) => line.startsWith("Next:"))).toHaveLength(1);
      expect(text.split("No active task.")).toHaveLength(2);
    }
    expect(delegated).toContain("delegate even one lookup");
    expect(solo).not.toContain("delegate");
  });

  it("真实默认内置 workflow：三档与缺档都只出一次 Next，按档位裁剪 in_progress", () => {
    const cases: Array<{ tier?: string }> = [{ tier: "trivial" }, { tier: "normal" }, { tier: "large" }, {}];
    for (const { tier } of cases) {
      const root = makeRoot();
      cleanedDirs.push(root);
      const name = "12-23-tier-next";
      const dir = join(root, ".nonllis", "tasks", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "task.json"),
        JSON.stringify({
          name, title: "tier next", status: "in_progress",
          created_at: "2026-12-23", completed_at: null, branch: "main", parent: null, notes: "",
          ...(tier !== undefined ? { tier } : {}),
        }) + "\n",
        "utf8",
      );
      writePointerFile(root, name);

      const text = buildState(root, process.cwd());
      const rows = text.trim().split("\n");
      expect(rows.filter((line) => line.startsWith("Next:")), tier ?? "missing").toHaveLength(1);
      expect(text.split("Implementation allowed.")).toHaveLength(2);
      expect(text).toContain('`nonllis_task` `action: "close"`');
      expect(text).toContain("/nonllis-finish for");
      expect(text).not.toContain('outcome: "passed"');
      const expected = tier === "trivial" || tier === "normal" || tier === "large" ? tier : "normal";
      expect(rows.some((line) => /^- `\w+`/.test(line))).toBe(true);
      expect(rows.filter((line) => /^- `(trivial|normal|large)`/.test(line))).toHaveLength(1);
      expect(rows.find((line) => /^- `(trivial|normal|large)`/.test(line))).toContain(`\`${expected}\``);
      expect(text).toContain("Run full checks.");
      expect(/self-check every diff line and new file/i.test(text)).toBe(expected !== "large");
      if (expected === "normal") expect(text).toMatch(/no added test coverage\.\n  Otherwise self-check/i);
      expect(text).toContain("Missing, failed, cancelled or stale required reviews stay pending and block commits and close-out.");
    }
  });

  it("项目覆盖与 workflow.local.md 原样保留，不套用内置去重和档位裁剪", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const name = "12-23-override";
    const dir = join(root, ".nonllis", "tasks", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "override", status: "in_progress",
        created_at: "2026-12-23", completed_at: null, branch: "main", parent: null, notes: "",
        tier: "trivial",
      }) + "\n",
      "utf8",
    );
    writePointerFile(root, name);
    writeFileSync(
      join(root, ".nonllis", "workflow.md"),
      "[workflow-state:in_progress]\nProject only line.\n- `trivial`: project trivial\n- `normal`: project normal\n- `large`: project large\n[/workflow-state:in_progress]",
      "utf8",
    );
    writeFileSync(join(root, ".nonllis", "workflow.local.md"), "Local - `large`: local large", "utf8");

    const text = buildState(root, process.cwd());
    expect(text).toContain("Next: Project only line.\n\nProject only line.\n");
    expect(text).toContain("- `trivial`: project trivial");
    expect(text).toContain("- `normal`: project normal");
    expect(text).toContain("- `large`: project large");
    expect(text).toContain("Local - `large`: local large");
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

  it("stale 指针：保留 + 段首提示行，状态按 no_task", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = makePackageRoot();
    writePointerFile(root, "99-99-ghost");

    const text = buildState(root, packageRoot);
    expect(text).toContain("Stale pointer ignored: 99-99-ghost");
    expect(text).toContain("Status: no_task");
    expect(buildState(root, packageRoot)).toBe(text);
    expect(readFileSync(join(root, ".nonllis", "RUNTIME", "active-task"), "utf8").trim()).toBe("99-99-ghost");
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
    // Code root 行：任务根在 worktree 时给出绝对路径，紧跟 Task 行
    const rows = text.split("\n");
    const taskIdx = rows.findIndex((l) => l.startsWith("Task:"));
    expect(rows[taskIdx + 1]).toBe(`Code root: ${wt}`);
  });

  it("state：任务就在会话 checkout → 不出 Code root 行（注入字节不变）", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    writeTask(root, "12-10-here", "H", "in_progress");
    writeSessionPointer(root, "s1", "12-10-here");

    const workflow = resolveWorkflow(root, makePackageRoot(), STATUSES);
    const text = buildStateSection({
      ws: { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "s1" },
      workflow,
    });
    expect(text).toContain("Task: 12-10-here (H)");
    expect(text).not.toContain("Code root:");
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

// ---------------------------------------------------------------------------
// polyrepo：注入（任务 12-11-polyrepo-support，design.md §3 / §10）
// ---------------------------------------------------------------------------

/**
 * polyrepo 注入用例全部用真 git 夹具（makePolyrepo），无 git 环境整体跳过——
 * 与 test/unit/workspace.test.ts 的 `GIT_AVAILABLE` 守卫同款写法。
 * 每条用例独立 mkdtempSync + cleanup()，不共享盘状态，避免用例间串味。
 */
describe.skipIf(spawnSync("git", ["--version"]).status !== 0)("polyrepo：注入", () => {
  /** 建好 package 端 workflow 的假 package 根，并登记到全局清理队列。 */
  function polyPackageRoot(): string {
    return makePackageRoot();
  }

  /** 从夹具的 manifest 算出 RepoView[]，喂给手搓的 ws 字面量。 */
  function views(fx: ReturnType<typeof makePolyrepo>, line: string | null): RepoView[] {
    const loaded = loadReposConfig(fx.platform);
    if (!loaded.ok) throw new Error(`fixture manifest invalid: ${loaded.error}`);
    return repoViewsFor(fx.platform, loaded.config, line);
  }

  /** 手搓一个 polyrepo 的工作区字面量（不依赖 resolvePolyWorkspace，刻意只测注入层）。 */
  function polyWs(
    fx: ReturnType<typeof makePolyrepo>,
    overrides: Partial<Workspace> = {},
  ): Workspace {
    const repos = views(fx, "hy");
    return {
      checkoutRoot: canonicalPath(fx.platform),
      repoRoot: canonicalPath(fx.platform),
      isWorktree: false,
      sessionKey: "s1",
      cwd: canonicalPath(fx.lineRepo("hy", "backend")),
      line: "hy",
      lineSource: "cwd",
      repos: [repos[0], repos[1]],
      ...overrides,
    };
  }

  /** 建线目录与 shared 目录（spec/lines/hy 与 spec/shared）。 */
  function makeSpecLayers(fx: ReturnType<typeof makePolyrepo>, withShared: boolean): void {
    mkdirSync(join(fx.platform, ".nonllis", "spec", "lines", "hy"), { recursive: true });
    if (withShared) {
      mkdirSync(join(fx.platform, ".nonllis", "spec", "shared"), { recursive: true });
    }
  }

  /** 写一个会话指针（相对 repoRoot 的 checkout 路径）。 */
  function writePolyPointer(fx: ReturnType<typeof makePolyrepo>, key: string, task: string, checkout = "."): void {
    const dir = join(fx.platform, ".nonllis", "RUNTIME", "sessions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({ task, checkout, branch: null, updated_at: "2026-12-11T00:00:00.000Z" }) + "\n",
      "utf8",
    );
  }

  /** 写一个任务目录（status 可指定）。 */
  function writePolyTask(fx: ReturnType<typeof makePolyrepo>, dir: string, name: string, status: string): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: name, status, created_at: "2026-12-11", completed_at: null,
        branch: null, parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
  }

  it("回归锚点：无 repos / line 字段 + 单对象 gitInfo → 与既有完整快照逐字相同", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const workflow = resolveWorkflow(root, polyPackageRoot(), STATUSES);

    const text = buildStartupSection(
      fallbackWorkspace(root),
      { branch: "main", dirty: 3 },
      { file: ".nonllis/workspace/non/journal-2.md", lines: 410, sessions: 12 },
      workflow,
    );
    // 直接复用既有期望字符串：既有快照是单仓形态的护栏，polyrepo 不能碰它。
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

  it("polyrepo startup 完整快照（cwd 在 lines/hy/backend，backend 干净、frontend 脏）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    makeSpecLayers(fx, true);
    fx.makeDirty(fx.lineRepo("hy", "frontend"));
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);
    const ws = polyWs(fx);
    const opts = { linesDir: "lines", linesEnv: "NONLLIS_LINE" };
    const info = {
      repos: [
        { id: "backend", branch: "DMS/HY/main", dirty: 0 },
        { id: "frontend", branch: "dev/stand-alone-obio", dirty: 1 },
      ],
    };

    const text = buildStartupSection(ws, info, null, workflow, opts);
    expect(text).toBe(
      [
        "Checkout: main",
        "Line: hy (from cwd)",
        "Repo backend: DMS/HY/main | dirty: 0 paths",
        "Repo frontend: dev/stand-alone-obio | dirty: 1 paths",
        "Journal: (no journal yet)",
        "Spec index: .nonllis/spec/index.md",
        "Spec layers: .nonllis/spec/shared/** → .nonllis/spec/lines/hy/**",
        "Workflow: package default",
      ].join("\n"),
    );
    // polyrepo 形态不输出 Branch 行（它由每仓的 Repo 行替代）。
    expect(text).not.toContain("Branch:");
  });

  it("Line: 三态 + env 未配置", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);
    const info = { repos: [{ id: "backend", branch: "main", dirty: 0 }] };
    const opts = { linesDir: "lines", linesEnv: "NONLLIS_LINE" };

    // 1) env 来源
    const envWs = polyWs(fx, { line: "yt", lineSource: "env" });
    expect(buildStartupSection(envWs, info, null, workflow, opts)).toContain("Line: yt (from NONLLIS_LINE)");

    // 2) 无线（line 为 null，仍是 polyrepo，不应被判成单仓）；
    //    未定线是受支持的用法——文案中性，不再把根目录会话表述为错误用法（prd R6）
    const noneWs = polyWs(fx, { line: null, lineSource: "none" });
    expect(buildStartupSection(noneWs, info, null, workflow, opts)).toContain(
      "Line: (none — all lines' tasks are operable; starting one adopts its line; use nonllis_line use to select one)",
    );

    // 3) 未传 linesEnv：括号里不提 set 提示
    expect(buildStartupSection(noneWs, info, null, workflow, { linesDir: "lines" })).toContain(
      "Line: (none — all lines' tasks are operable; starting one adopts its line; use nonllis_line use to select one)",
    );
  });

  it("Repo: 变体 n/a / detached / fallback", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);

    const backend = views(fx, "hy")[0];
    const info = {
      repos: [
        { id: "backend", branch: null, dirty: null },
        { id: "frontend", branch: "HEAD", dirty: 2 },
      ],
    };
    const text = buildStartupSection(polyWs(fx), info, null, workflow, { linesDir: "lines", linesEnv: "NONLLIS_LINE" });
    expect(text).toContain("Repo backend: n/a | dirty: n/a paths");
    expect(text).toContain("Repo frontend: detached | dirty: 2 paths");

    // detached:true 单独也生效（即便 branch 不是 "HEAD"）
    expect(buildStartupSection(
      polyWs(fx),
      { repos: [{ id: "backend", branch: "main", dirty: 0, detached: true }] },
      null, workflow,
    )).toContain("Repo backend: detached | dirty: 0 paths");

    // fallback:true → 行尾标记
    const fallbackRepo: RepoView = { ...backend, fallback: true };
    expect(buildStartupSection(
      polyWs(fx, { repos: [fallbackRepo] }),
      { repos: [{ id: "backend", branch: "main", dirty: 0 }] },
      null, workflow,
    )).toContain("Repo backend: main | dirty: 0 paths (main checkout fallback)");
  });

  it("Spec layers: 仅列存在的层（shared 省略 / 无线 / 线目录不存在）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);
    const opts = { linesDir: "lines", linesEnv: "NONLLIS_LINE" };
    const info = { repos: [{ id: "backend", branch: "main", dirty: 0 }] };

    // 只建 lines/hy → 省略 shared
    makeSpecLayers(fx, false);
    expect(buildStartupSection(polyWs(fx), info, null, workflow, opts)).toContain(
      "Spec layers: .nonllis/spec/lines/hy/**",
    );

    // 无线 → 无此行
    expect(buildStartupSection(polyWs(fx, { line: null, lineSource: "none" }), info, null, workflow, opts))
      .not.toContain("Spec layers:");

    // 线目录不存在 → 无此行（把 hy 线删掉）
    rmSync(join(fx.platform, ".nonllis", "spec", "lines", "hy"), { recursive: true, force: true });
    expect(buildStartupSection(polyWs(fx), info, null, workflow, opts)).not.toContain("Spec layers:");
  });

  it("state 段：configError 整段 warning 优先于一切；lineWarning 首行", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);

    // configError → 整段替换为两行 warning
    expect(buildStateSection({ ws: polyWs(fx, { configError: "repos: bad" }), workflow })).toBe(
      [
        "[nonllis-warning]",
        "repos.json is invalid: repos: bad",
        "Fix or remove .nonllis/repos.json — until then nonllis runs in single-repo mode.",
      ].join("\n"),
    );

    // lineWarning → state 段首行提示，后续 Status 等照常
    const warnText = buildStateSection({
      ws: polyWs(fx, { lineWarning: "NONLLIS_LINE=nope is not a line directory under lines/" }),
      workflow,
    });
    expect(warnText.split("\n")[0]).toBe(
      "Line ignored: NONLLIS_LINE=nope is not a line directory under lines/",
    );
    expect(warnText).toContain("Status: no_task");

    // 两者同时存在 → configError 整段替换优先，lineWarning 不出现
    const both = buildStateSection({
      ws: polyWs(fx, {
        configError: "repos: bad",
        lineWarning: "NONLLIS_LINE=nope is not a line directory under lines/",
      }),
      workflow,
    });
    expect(both).not.toContain("Line ignored:");
    expect(both.startsWith("[nonllis-warning]")).toBe(true);
  });

  it("state 段：Task 尾注——纪律根下无尾注；成员仓下标 (in backend)", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);
    const name = "12-11-x";

    // 任务目录建在纪律根（不在任何成员仓下）+ 本会话指针 → Task 行无 (in <repoId>) 尾注
    writePolyTask(fx, join(fx.platform, ".nonllis", "tasks", name), name, "in_progress");
    writePolyPointer(fx, "s1", name);
    const text = buildStateSection({ ws: polyWs(fx), workflow });
    expect(text).toContain(`Task: ${name} (${name})`);
    expect(text).not.toContain("(in backend)");
    expect(text).not.toContain("(in frontend)");

    // 任务目录建在 backend 线检出，指针 checkout 指向它（换个名字避免被纪律根的同名任务抢先命中）
    // → readActiveTask 命中该目录，context 检测到它落在 ws.repos[0].root 之下 → Task 行标 (in backend)。
    const memberName = "12-11-y";
    const memberDir = fx.lineRepo("hy", "backend");
    writePolyTask(fx, join(memberDir, ".nonllis", "tasks", memberName), memberName, "in_progress");
    writePolyPointer(fx, "s1", memberName, "lines/hy/backend");
    const text2 = buildStateSection({ ws: polyWs(fx), workflow });
    expect(text2).toContain(`Task: ${memberName} (${memberName}) (in backend)`);
  });

  it("A10 state 段：未定线会话跟随 active 任务的线（Line: <l> (from active task)）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);

    // 线任务 + 本会话指针（指针不带 line 字段——多根候选序① 直接命中线目录）
    const name = "12-11-yt-active";
    writePolyTask(fx, join(fx.platform, ".nonllis", "tasks", "lines", "yt", name), name, "in_progress");
    writePolyPointer(fx, "s1", name);
    const text = buildStateSection({ ws: polyWs(fx, { line: null, lineSource: "none" }), workflow });
    expect(text).toContain("Line: yt (from active task)");
    expect(text).toContain(`Task: ${name} (${name})`);
    expect(text).not.toContain("(in backend)");
    // 行序：Line 在 Status 之后、Task 之前
    const rows = text.split("\n");
    const statusIdx = rows.findIndex((l) => l.startsWith("Status:"));
    const lineIdx = rows.findIndex((l) => l === "Line: yt (from active task)");
    const taskIdx = rows.findIndex((l) => l.startsWith("Task:"));
    expect(lineIdx).toBe(statusIdx + 1);
    expect(taskIdx).toBe(lineIdx + 1);

    // 有线会话不出此行（startup 段已有 Line: 行，state 段字节不变）
    const boundText = buildStateSection({ ws: polyWs(fx), workflow });
    expect(boundText).not.toContain("(from active task)");

    // 平铺任务（无 line 归属）→ 不出此行
    const flatName = "12-11-flat-active";
    writePolyTask(fx, join(fx.platform, ".nonllis", "tasks", flatName), flatName, "in_progress");
    writePolyPointer(fx, "s1", flatName);
    const flatText = buildStateSection({ ws: polyWs(fx, { line: null, lineSource: "none" }), workflow });
    expect(flatText).not.toContain("(from active task)");
    expect(flatText).toContain(`Task: ${flatName} (${flatName})`);

    // 指针清空（finish 后）→ 行消失，回到 no_task
    rmSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s1.json"));
    const afterText = buildStateSection({ ws: polyWs(fx, { line: null, lineSource: "none" }), workflow });
    expect(afterText).not.toContain("(from active task)");
    expect(afterText).toContain("Status: no_task");
  });

  it("Others: 线标签来自任务自己的 task.json.line，非本会话的线", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);

    // 1) 平铺任务（task.json 无 line 字段）→ 不加线标签，哪怕本会话在 hy 线
    writePolyTask(fx, join(fx.platform, ".nonllis", "tasks", "12-10-other"), "12-10-other", "planning");
    writePolyPointer(fx, "s2", "12-10-other");
    const text = buildStateSection({ ws: polyWs(fx, { line: "hy", lineSource: "cwd" }), workflow });
    expect(text).toContain("Others: 12-10-other (planning, main)");

    // 2) task.json 带 "line":"yt" → 标它自己的线 yt（本会话在 hy，不受影响）
    const dir = join(fx.platform, ".nonllis", "tasks", "12-10-other");
    const raw = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
    raw.line = "yt";
    writeFileSync(join(dir, "task.json"), `${JSON.stringify(raw)}\n`, "utf8");
    const text2 = buildStateSection({ ws: polyWs(fx, { line: "hy", lineSource: "cwd" }), workflow });
    expect(text2).toContain("Others: 12-10-other (planning, main, yt)");
  });

  it("state 段：task.json.worktree_path → Code root 行按成员仓列出（不可信路径不出现）", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);
    const name = "12-11-wt";
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "hy", name);
    writePolyTask(fx, dir, name, "in_progress");
    writePolyPointer(fx, "s1", name);
    const file = join(dir, "task.json");
    const raw = JSON.parse(readFileSync(file, "utf8"));
    raw.worktree_path = "lines/hy/wt/foo";
    // 旧任务没有基底表，按检出标记识别成员，兼容 .git 文件和目录。
    mkdirSync(join(fx.platform, raw.worktree_path, "backend/.git"), { recursive: true });
    mkdirSync(join(fx.platform, raw.worktree_path, "frontend"), { recursive: true });
    writeFileSync(join(fx.platform, raw.worktree_path, "frontend/.git"), "gitdir: ../metadata");
    writeFileSync(file, `${JSON.stringify(raw)}\n`, "utf8");

    const text = buildStateSection({ ws: polyWs(fx), workflow });
    expect(text).toContain(
      `Code root: backend=${resolve(fx.platform, "lines/hy/wt/foo/backend")}, frontend=${resolve(fx.platform, "lines/hy/wt/foo/frontend")}`,
    );
    const rows = text.split("\n");
    const taskIdx = rows.findIndex((l) => l.startsWith("Task:"));
    expect(rows[taskIdx + 1].startsWith("Code root:")).toBe(true);

    // 同目录出现其他仓也不能扩大 up 当时绑定的成员范围。
    raw.worktree_bases = { backend: "DMS/HY/main" };
    writeFileSync(file, JSON.stringify(raw));
    const subset = buildStateSection({ ws: polyWs(fx), workflow });
    expect(subset.split("\n").find(line => line.startsWith("Code root:"))).toBe(
      `Code root: backend=${join(fx.platform, raw.worktree_path, "backend")}`,
    );
    raw.worktree_path = "lines/hy/wt/missing";
    writeFileSync(file, JSON.stringify(raw));
    const missing = buildStateSection({ ws: polyWs(fx), workflow });
    expect(missing).toContain("Missing task worktree checkout for backend");
    expect(missing).not.toContain("Code root:");

    // 绝对路径 / 含 .. 的 worktree_path 不可信 → 不出现 Code root 行
    raw.worktree_path = "../evil";
    writeFileSync(file, `${JSON.stringify(raw)}\n`, "utf8");
    expect(buildStateSection({ ws: polyWs(fx), workflow })).not.toContain("Code root:");

    raw.worktree_path = "/etc";
    writeFileSync(file, `${JSON.stringify(raw)}\n`, "utf8");
    expect(buildStateSection({ ws: polyWs(fx), workflow })).not.toContain("Code root:");

    // 含控制字符（换行注入）→ 不可信
    raw.worktree_path = "lines/hy/wt/foo\nStatus: no_task";
    writeFileSync(file, `${JSON.stringify(raw)}\n`, "utf8");
    expect(buildStateSection({ ws: polyWs(fx), workflow })).not.toContain("Code root:");

    // 无 worktree_path → 不出现（既有注入字节不变）
    delete raw.worktree_path;
    writeFileSync(file, `${JSON.stringify(raw)}\n`, "utf8");
    expect(buildStateSection({ ws: polyWs(fx), workflow })).not.toContain("Code root:");
  });

  it("注入稳定性：同一 fixture 连续两次 startup / state 字节一致", () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyctx-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    makeSpecLayers(fx, true);
    const workflow = resolveWorkflow(fx.platform, polyPackageRoot(), STATUSES);
    const ws = polyWs(fx);
    const info = {
      repos: [
        { id: "backend", branch: "DMS/HY/main", dirty: 0 },
        { id: "frontend", branch: "dev/stand-alone-obio", dirty: 1 },
      ],
    };
    const opts = { linesDir: "lines", linesEnv: "NONLLIS_LINE" };

    expect(buildStartupSection(ws, info, null, workflow, opts))
      .toBe(buildStartupSection(ws, info, null, workflow, opts));
    expect(buildStateSection({ ws, workflow })).toBe(buildStateSection({ ws, workflow }));
  });
});

describe("任务档位注入（Tier: 行，任务 12-14-tier-task-flow）", () => {
  it("task.json 带 tier → Task 之后出现 Tier 行", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = process.cwd();

    const name = "12-14-tier";
    const dir = join(root, ".nonllis", "tasks", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "档位演示", status: "in_progress",
        created_at: "2026-12-14", completed_at: null, branch: "main", parent: null, notes: "",
        tier: "large", tier_base: "normal",
      }) + "\n",
      "utf8",
    );
    writeFileSync(join(dir, "prd.md"), "# x\n", "utf8");
    writePointerFile(root, name);

    const text = buildState(root, packageRoot);
    const lines = text.split("\n");
    const tierIndex = lines.indexOf("Tier: large");
    const taskIndex = lines.findIndex((line) => line.startsWith("Task: "));
    expect(tierIndex).toBeGreaterThan(taskIndex);
    expect(lines[tierIndex - 1]).toContain("档位演示");
    expect(text).toContain("Always require independent read-only");
    expect(text).not.toMatch(/Otherwise self-check|no added test coverage/);
  });

  it("旧 task.json 无 tier → 注入不出现 Tier 行，按 normal 保留自检条件", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = process.cwd();
    writeTask(root, "12-14-legacy", "旧任务", "in_progress", "main");
    writePointerFile(root, "12-14-legacy");

    const text = buildState(root, packageRoot);
    expect(text).not.toContain("Tier:");
    expect(text).toContain("no added test coverage.\n  Otherwise self-check");
    expect(text).not.toContain("≤45-minute");
  });

  it("同一状态重复注入字节一致（含 Tier 行）", () => {
    const root = makeRoot();
    cleanedDirs.push(root);
    const packageRoot = process.cwd();

    const name = "12-14-stable";
    const dir = join(root, ".nonllis", "tasks", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "稳定", status: "planning",
        created_at: "2026-12-14", completed_at: null, branch: null, parent: null, notes: "",
        tier: "trivial", tier_base: "trivial",
      }) + "\n",
      "utf8",
    );
    writePointerFile(root, name);

    const planning = buildState(root, packageRoot);
    expect(planning).toBe(buildState(root, packageRoot));
    expect(planning).toContain("Tier: trivial");
    expect(planning).toContain("Planning only");
    expect(planning).not.toMatch(/Run full checks|Self-check every diff line/);
  });
});

// ---------------------------------------------------------------------------
// Worktree env: / Specs to read: 两行
// ---------------------------------------------------------------------------

describe("Worktree env: 行", () => {
  type Extras = Pick<Parameters<typeof buildStateSection>[0], "worktreeEnv" | "specsToRead">;
  function stateWith(extras: Extras): string {
    const root = makeRoot();
    cleanedDirs.push(root);
    writeTask(root, "12-10-env", "E", "in_progress", "feat/env");
    writeSessionPointer(root, "s1", "12-10-env");
    const workflow = resolveWorkflow(root, makePackageRoot(), STATUSES);
    return buildStateSection({
      ws: { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "s1" },
      workflow,
      ...extras,
    });
  }

  it("字段固定顺序 slot → ports → project → env，位置在 Task 之后、Tier 之前", () => {
    const text = stateWith({
      worktreeEnv: { slot: 2, ports: { pg: 5434, api: 8082 }, project: "erp-wt-env", env: ["deploy/.env"] },
      specsToRead: [".nonllis/spec/worktree.md", ".nonllis/spec/tier.md"],
    });
    const rows = text.split("\n");
    const taskIdx = rows.findIndex((l) => l.startsWith("Task:"));
    expect(rows[taskIdx + 1]).toBe("Worktree env: slot=2 ports=pg:5434,api:8082 project=erp-wt-env env=deploy/.env");
    expect(rows[taskIdx + 2]).toBe("Specs to read: .nonllis/spec/worktree.md, .nonllis/spec/tier.md");
  });

  it("缺省字段跳过；全空对象不出行；未传时注入字节不变", () => {
    const partial = stateWith({ worktreeEnv: { slot: 3 } });
    expect(partial).toContain("\nWorktree env: slot=3\n");
    expect(partial).not.toContain("ports=");
    expect(stateWith({ worktreeEnv: {} })).not.toContain("Worktree env:");
    expect(stateWith({ specsToRead: [] })).not.toContain("Specs to read:");
    expect(stateWith({})).toBe(
      stateWith({ worktreeEnv: undefined, specsToRead: undefined }),
    );
  });

  it("超出上限折叠成 +N more", () => {
    const text = stateWith({ specsToRead: ["a.md", "b.md", "c.md", "d.md", "e.md", "f.md", "g.md", "h.md"] });
    expect(text).toContain("Specs to read: a.md, b.md, c.md, d.md, e.md, f.md, +2 more");
  });
});
