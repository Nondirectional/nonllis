/**
 * tasks.ts 的单测（design.md §3.5 / §10）：临时目录里走 create→start→finish→archive 全链路，
 * 外加 start 门禁失败、指针 stale 清理、list 排序等错误矩阵路径。
 * exec 全部用假函数注入，不碰真 git。
 */

import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import {
  isValidTaskName,
  localDate,
  locateTaskDir as locateTaskDirRaw,
  readActiveTask as readActiveTaskRaw,
  readPointer,
  readTaskJson,
  runTaskAction as runTaskActionRaw,
  taskRootsFor,
  validatePrd,
  writePointer,
  writeTaskJson,
  type TaskActionParams,
  type TaskJson,
} from "../../extensions/nonllis/tasks.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";
import { loadReposConfig } from "../../extensions/nonllis/repos-config.ts";
import { canonicalPath, fallbackWorkspace, relativeCheckout, repoViewsFor, resolveWorkspace, type Workspace } from "../../extensions/nonllis/workspace.ts";
import { readAllPointers } from "../../extensions/nonllis/pointers.ts";
import { makePolyrepo } from "../fixtures/polyrepo.ts";

const progressBlock = "[workflow-state:in_progress]\nWait for approval.\n[/workflow-state:in_progress]\n";

/** 每个用例独立的临时项目根 + 假 package 根（带 prd.md 模板）。 */
function makeRoot(): { root: string; packageRoot: string; cleanup: () => void } {
  const root = join(tmpdir(), `nonllis-test-tasks-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const packageRoot = join(tmpdir(), `nonllis-test-pkg-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(root, ".nonllis", "tasks"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "RUNTIME"), { recursive: true });
  mkdirSync(join(packageRoot, "templates"), { recursive: true });
  writeFileSync(join(packageRoot, "workflow.md"), progressBlock);
  writeFileSync(
    join(packageRoot, "templates", "prd.md"),
    "# <title>\n\n## Goal\n\n<一句话>\n\n## Requirements\n\n- \n\n## Acceptance Criteria\n\n- [ ] \n",
    "utf8",
  );
  return {
    root,
    packageRoot,
    cleanup: () => {
      rmSync(root, { recursive: true, force: true });
      rmSync(packageRoot, { recursive: true, force: true });
    },
  };
}

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 单仓测试的工作区视图（sessionKey 固定，非 worktree）。 */
function wsFor(root: string) {
  return fallbackWorkspace(root, "test");
}

/** 既有用例以「单根」调用；worktree 场景在专门的用例里直接传 Workspace。 */
async function runTaskAction(
  params: TaskActionParams,
  root: string,
  packageRoot: string,
  exec: ExecFn,
) {
  return runTaskActionRaw(params, wsFor(root), packageRoot, exec);
}

/** 同上：以单根的 Workspace 读 active 指针。 */
function readActiveTask(root: string) {
  return readActiveTaskRaw(wsFor(root));
}

/** 假 exec：非 git 仓库语义（code 128），或按 cwd 决定。 */
const notGitExec: ExecFn = async () => ({ stdout: "", stderr: "not a repo", code: 128, killed: false });

/** 假 exec：假装在分支 feat-x 上、工作区干净。 */
const gitExec: ExecFn = async (_cmd, args) => {
  if (args[0] === "rev-parse") {
    return { stdout: "refs/heads/feat-x\n", stderr: "", code: 0, killed: false };
  }
  return { stdout: "", stderr: "", code: 0, killed: false };
};

function taskJsonFile(root: string, name: string): string {
  return join(root, ".nonllis", "tasks", name, "task.json");
}

function readTask(root: string, name: string): TaskJson {
  const read = readTaskJson(taskJsonFile(root, name));
  if (!read.ok) throw new Error(read.problem);
  return read.task;
}

/** 给 prd.md 填上真实内容，让它能过 start 门禁。 */
function fillPrd(root: string, name: string): void {
  writeFileSync(
    join(root, ".nonllis", "tasks", name, "prd.md"),
    "# demo\n\n## Goal\n\nDo it\n\n## Requirements\n\n- must work\n\n## Acceptance Criteria\n\n- [ ] tests pass\n",
    "utf8",
  );
}

describe("nonllis_task full lifecycle", () => {
  it("create → start → finish → archive 全链路", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);

    // --- create ---
    const created = await runTaskAction({ action: "create", title: "加登录页" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = (created as { ok: true; text: string }).text.split("\n")[0].replace("Created .nonllis/tasks/", "");
    expect(name).toMatch(/^\d{2}-\d{2}-[a-z0-9-]+$/);

    const task = readTask(s.root, name);
    expect(task.status).toBe("planning");
    expect(task.title).toBe("加登录页");
    expect(task.completed_at).toBeNull();
    expect(task.branch).toBeNull();
    expect(task.notes).toBe("");
    // task.json 字段顺序固定（design §2）
    const rawJson = JSON.parse(readFileSync(taskJsonFile(s.root, name), "utf8"));
    expect(Object.keys(rawJson)).toEqual([
      "name", "title", "status", "created_at", "completed_at", "branch", "parent", "notes",
    ]);
    // prd.md 模板已写出，首行换成真实标题
    const prd = readFileSync(join(s.root, ".nonllis", "tasks", name, "prd.md"), "utf8");
    expect(prd).toContain("# 加登录页");
    expect(prd).toContain("## Requirements");
    // active 指针已设置
    expect(readActiveTask(s.root)?.name).toBe(name);

    // --- start（先校验门禁失败路径）---
    const gateBlocked = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    expect(gateBlocked.ok).toBe(false);
    if (!gateBlocked.ok) {
      expect(gateBlocked.error).toContain("Requirements");
      expect(gateBlocked.error).toContain("Acceptance Criteria");
    }
    // 门禁失败不改变状态
    expect(readTask(s.root, name).status).toBe("planning");

    fillPrd(s.root, name);
    const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    expect(started.ok).toBe(true);
    if (started.ok) expect(started.text).toContain(`Read ${join(s.root, ".nonllis", "tasks", name, "prd.md")} per nonllis-check prepare. Verify after edits.`);
    if (started.ok) expect(started.text).not.toContain("$nonllis:");
    const startedTask = readTask(s.root, name);
    expect(startedTask.status).toBe("in_progress");
    // 非 git 仓库：branch 为 null 而不是报错（design §9 错误矩阵最后一行）
    expect(startedTask.branch).toBeNull();

    // --- finish ---
    const finished = await runTaskAction({ action: "finish" }, s.root, s.packageRoot, notGitExec);
    expect(finished.ok).toBe(true);
    // finish 只清指针，状态保持 in_progress（design §3.5）
    expect(readTask(s.root, name).status).toBe("in_progress");
    expect(readActiveTask(s.root)).toBeNull();

    // --- archive ---
    // 归档月份 = 当前年份 + 任务目录名前两位（MM）；目录名本身不含年份，年份取执行时
    const month = `${new Date().getFullYear()}-${name.slice(0, 2)}`;
    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(archived.ok).toBe(true);
    const archivePath = join(s.root, ".nonllis", "tasks", "archive", month, name, "task.json");
    expect(existsSync(archivePath)).toBe(true);
    // 归档后 task.json 仍可读（status=completed、completed_at 已写）
    const archivedJson = readTaskJson(archivePath);
    expect(archivedJson.ok).toBe(true);
    if (archivedJson.ok) {
      expect(archivedJson.task.status).toBe("completed");
      expect(archivedJson.task.completed_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(existsSync(join(s.root, ".nonllis", "tasks", name))).toBe(false);
    // archive 后指针不会指向它
    expect(readActiveTask(s.root)).toBeNull();
  });

  it("start 记录 git 分支（exec 注入生效）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    fillPrd(s.root, name);

    const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, gitExec);
    expect(started.ok).toBe(true);
    expect(readTask(s.root, name).branch).toBe("feat-x");
  });
});

describe("task.json 未知顶层键透传", () => {
  it("start / finish / archive 写盘后，项目脚本字段（worktree_path / meta.twt）原样保留", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    fillPrd(s.root, name);

    // 模拟任务树脚本（twt.sh）向 task.json 写入的绑定字段
    const file = taskJsonFile(s.root, name);
    const original = JSON.parse(readFileSync(file, "utf8"));
    original.worktree_path = "lines/hy/wt/demo";
    original.base_branch = "DMS/HY/main";
    original.meta = { twt: { line: "hy", backend_base: "DMS/HY/main", frontend_base: "dev/stand-alone-obio" } };
    writeFileSync(file, `${JSON.stringify(original, null, 2)}\n`, "utf8");

    const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    expect(started.ok).toBe(true);
    const afterStart = JSON.parse(readFileSync(file, "utf8"));
    expect(afterStart.worktree_path).toBe("lines/hy/wt/demo");
    expect(afterStart.base_branch).toBe("DMS/HY/main");
    expect(afterStart.meta).toEqual({ twt: { line: "hy", backend_base: "DMS/HY/main", frontend_base: "dev/stand-alone-obio" } });
    // 已知字段在前，额外键按原键顺序跟在后面
    expect(Object.keys(afterStart)).toEqual([
      "name", "title", "status", "created_at", "completed_at", "branch", "parent", "notes",
      "tier", "tier_base",
      "worktree_path", "base_branch", "meta",
    ]);

    const finished = await runTaskAction({ action: "finish", name }, s.root, s.packageRoot, notGitExec);
    expect(finished.ok).toBe(true);

    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(archived.ok).toBe(true);
    const month = `${new Date().getFullYear()}-${name.slice(0, 2)}`;
    const archivedFile = join(s.root, ".nonllis", "tasks", "archive", month, name, "task.json");
    const afterArchive = JSON.parse(readFileSync(archivedFile, "utf8"));
    expect(afterArchive.worktree_path).toBe("lines/hy/wt/demo");
    expect(afterArchive.meta.twt.line).toBe("hy");
  });

  it("无额外键：read → write 往返字节与原文一致（旧 task.json 不迁移）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    const file = taskJsonFile(s.root, name);
    const before = readFileSync(file, "utf8");
    const read = readTaskJson(file);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.task.extra).toBeUndefined();
    const out = join(s.root, "roundtrip.json");
    writeTaskJson(out, read.task);
    expect(readFileSync(out, "utf8")).toBe(before);
  });
});

describe("nonllis_task create specifics", () => {
  it("create 缺 title → 错误", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const result = await runTaskAction({ action: "create" }, s.root, s.packageRoot, notGitExec);
    expect(result.ok).toBe(false);
  });

  it("显式 slug 撞名 → 错误；title 派生 slug 撞名 → 自动 -2", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);

    const first = await runTaskAction({ action: "create", title: "demo", slug: "demo-a" }, s.root, s.packageRoot, notGitExec);
    expect(first.ok).toBe(true);
    const dup = await runTaskAction({ action: "create", title: "demo", slug: "demo-a" }, s.root, s.packageRoot, notGitExec);
    expect(dup.ok).toBe(false);

    // 同 title 连建两次：目录名已存在，自动去重为 <MM-DD>-demo-2
    const firstPlain = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(firstPlain.ok).toBe(true);
    const second = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(second.ok).toBe(true);
    const active = readActiveTask(s.root)!.name;
    expect(active).toMatch(/-demo-2$/);
  });

  it("显式 slug 已带 MM-DD- 前缀 → 剥掉再拼当天日期，不产生双前缀", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const today = localDate().slice(5);

    const created = await runTaskAction(
      { action: "create", title: "修双前缀", slug: `${today}-yt-premade-form-freeze-on-apply` },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    expect(name).toBe(`${today}-yt-premade-form-freeze-on-apply`);
    expect(name.startsWith(`${today}-${today}-`)).toBe(false);
    expect(existsSync(join(s.root, ".nonllis", "tasks", name))).toBe(true);
  });

  it("slug 带不带 MM-DD- 前缀等价：同一目录名，第二次 create 按显式 slug 撞名报错", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const today = localDate().slice(5);

    const bare = await runTaskAction({ action: "create", title: "x", slug: "foo" }, s.root, s.packageRoot, notGitExec);
    expect(bare.ok).toBe(true);
    expect(readActiveTask(s.root)!.name).toBe(`${today}-foo`);

    const prefixed = await runTaskAction(
      { action: "create", title: "x", slug: `${today}-foo` },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(prefixed.ok).toBe(false);
    if (!prefixed.ok) {
      expect(prefixed.error).toContain(`Task directory already exists: .nonllis/tasks/${today}-foo`);
    }
    // 盘上只有一个目录：没有生成过双前缀副本
    const dirs = readdirSync(join(s.root, ".nonllis", "tasks"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(dirs).toEqual([`${today}-foo`]);
  });

  it("title 里带日期不剥（title 是自然语言，只有显式 slug 才剥）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const today = localDate().slice(5);

    // 旧行为：title 整体 slugify → "12-12-fix-prefix"，日期作为标题内容保留；这条路径本任务不改
    const created = await runTaskAction(
      { action: "create", title: `${today} fix prefix` },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(created.ok).toBe(true);
    expect(readActiveTask(s.root)!.name).toBe(`${today}-${today}-fix-prefix`);
  });

  it("多重前缀全剥：事故产物形状 12-12-12-12-foo 也落回 12-12-foo", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const today = localDate().slice(5);

    const created = await runTaskAction(
      { action: "create", title: "x", slug: `${today}-${today}-foo` },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(created.ok).toBe(true);
    expect(readActiveTask(s.root)!.name).toBe(`${today}-foo`);
  });

  it("剥完为空（12-12- / 12-12）→ 视为未传 slug，回退 title 派生且撞名走 -2", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const today = localDate().slice(5);

    // 先用 title "demo" 建一个：<today>-demo
    const first = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(first.ok).toBe(true);
    expect(readActiveTask(s.root)!.name).toBe(`${today}-demo`);

    // slug 只剩前缀：不能变成 <today>-task，也不能报 conflict，而要按 title 派生自动 -2
    for (const slug of [`${today}-`, `${today}`]) {
      const created = await runTaskAction({ action: "create", title: "demo", slug }, s.root, s.packageRoot, notGitExec);
      expect(created.ok).toBe(true);
      expect(readActiveTask(s.root)!.name).toMatch(new RegExp(`^${today}-demo-\\d+$`));
    }
    // 没有 <today>-task 这种无意义目录
    expect(existsSync(join(s.root, ".nonllis", "tasks", `${today}-task`))).toBe(false);
  });

  it("空白与锚定：前后空白被忽略；2026-12-12-foo 不会被咬掉开头", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const today = localDate().slice(5);

    const padded = await runTaskAction(
      { action: "create", title: "x", slug: `  ${today}-foo  ` },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(padded.ok).toBe(true);
    expect(readActiveTask(s.root)!.name).toBe(`${today}-foo`);

    // 年-月-日 形状：前缀组必须是 `MM-DD` 后接 `-` 或结尾，`2026-` 不匹配，整体作为 slug 保留
    const ymd = await runTaskAction(
      { action: "create", title: "x", slug: "2026-12-12-foo" },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(ymd.ok).toBe(true);
    expect(readActiveTask(s.root)!.name).toBe(`${today}-2026-12-12-foo`);

    // 不是 MM-DD 形态的不被咬半截
    for (const [slug, expected] of [
      ["12-12foo", `${today}-12-12foo`],
      ["12-123-foo", `${today}-12-123-foo`],
      ["12-1-foo", `${today}-12-1-foo`],
    ] as const) {
      const created = await runTaskAction({ action: "create", title: "x", slug }, s.root, s.packageRoot, notGitExec);
      expect(created.ok).toBe(true);
      expect(readActiveTask(s.root)!.name).toBe(expected);
    }
  });
});

describe("nonllis_task pointer handling", () => {
  it("stale 指针被清理并上报", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    // 手工写一个指向不存在任务的指针
    writePointer(s.root, "99-99-ghost");

    // start status 走只读诊断。随后显式 current 仍能看到并清理同一个过期指针。
    const report = await runTaskAction({ action: "status" }, s.root, s.packageRoot, notGitExec);
    expect(report.ok && report.text).toContain("99-99-ghost");
    expect(readPointer(s.root)).toBe("99-99-ghost");

    // current 动作发现 stale、清理指针并把这件事报告出来
    const current = await runTaskAction({ action: "current" }, s.root, s.packageRoot, notGitExec);
    expect(current.ok).toBe(true);
    if (current.ok) {
      expect(current.text).toContain("Stale active-task pointer cleared");
      expect(current.text).toContain("99-99-ghost");
    }
    // 指针文件已被删除
    expect(readActiveTask(s.root)).toBeNull();
  });

  it("finish 显式 name 且不指向 active 时不误清指针", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const a = await runTaskAction({ action: "create", title: "a", slug: "aa" }, s.root, s.packageRoot, notGitExec);
    expect(a.ok).toBe(true);
    const b = await runTaskAction({ action: "create", title: "b", slug: "bb" }, s.root, s.packageRoot, notGitExec);
    expect(b.ok).toBe(true);
    const activeName = readActiveTask(s.root)!.name;

    // 两个任务的目录名都从 create 结果里拿，不硬编码日期
    const createdNames = [a, b].map((r) =>
      r.ok ? (r as { ok: true; text: string }).text.split("\n")[0].replace("Created .nonllis/tasks/", "") : "",
    );
    const otherName = createdNames.find((n) => n !== activeName)!;

    // finish 另一个（非 active）任务：指针保持指向 active
    const finished = await runTaskAction({ action: "finish", name: otherName }, s.root, s.packageRoot, notGitExec);
    expect(finished.ok).toBe(true);
    expect(readActiveTask(s.root)?.name).toBe(activeName);
  });
});

describe("nonllis_task list & current", () => {
  it("list 按 created_at 倒序、标 active、broken 任务可见", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);

    await runTaskAction({ action: "create", title: "old task", slug: "old" }, s.root, s.packageRoot, notGitExec);
    // 造一个 created_at 更早的任务（手工写盘）
    const older = "01-01-old";
    mkdirSync(join(s.root, ".nonllis", "tasks", older), { recursive: true });
    writeFileSync(
      taskJsonFile(s.root, older),
      JSON.stringify({
        name: older, title: "older", status: "completed",
        created_at: "2026-01-01", completed_at: null, branch: null, parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    // 造一个损坏任务
    mkdirSync(join(s.root, ".nonllis", "tasks", "13-13-broken"), { recursive: true });
    writeFileSync(taskJsonFile(s.root, "13-13-broken"), "{not json", "utf8");

    const result = await runTaskAction({ action: "list" }, s.root, s.packageRoot, notGitExec);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const lines = result.text.split("\n");
      // 最新创建的（active）在最前
      expect(lines[0]).toMatch(/^\*/);
      // older 排在中间
      const olderIdx = lines.findIndex((l) => l.includes("01-01-old"));
      expect(olderIdx).toBeGreaterThan(0);
      // broken 可见，不导致整条失败
      expect(result.text).toContain("broken");
    }
  });

  it("current 无 active → No active task", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const result = await runTaskAction({ action: "current" }, s.root, s.packageRoot, notGitExec);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toBe("No active task.");
    }
  });
});

describe("nonllis_task archive 失败路径（review B1/M3）", () => {
  it("archive：目标已存在 → ok:false，状态与目录都没变", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo", slug: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    fillPrd(s.root, name);
    expect((await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec)).ok).toBe(true);

    // 预先造出归档目标（含一个 task.json，模拟上次归档残留）
    const month = `${new Date().getFullYear()}-${name.slice(0, 2)}`;
    const dest = join(s.root, ".nonllis", "tasks", "archive", month, name);
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, "task.json"), "{}");

    const result = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("already exists");
    // B1：源目录还在 tasks/ 下，task.json 仍是 in_progress（先检查目标，什么都不动）
    expect(existsSync(join(s.root, ".nonllis", "tasks", name))).toBe(true);
    expect(readTask(s.root, name).status).toBe("in_progress");
    // 指针保持指向它（archive 没走到清指针那一步）
    expect(readPointer(s.root)).toBe(name);
  });

  it("archive：tasks/archive 是普通文件 → ok:false 不抛，原 task.json 仍 in_progress、目录仍在 tasks/、指针仍在（B1）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo", slug: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    fillPrd(s.root, name);
    expect((await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec)).ok).toBe(true);

    // 把归档根目录换成一个普通文件，模拟「tasks/archive 被外部动过」的损坏形态：
    // B1 新顺序下 mkdirSync/renameSync 失败 → ok:false，源目录与 task.json 原封不动
    rmSync(join(s.root, ".nonllis", "tasks", "archive"), { recursive: true, force: true });
    writeFileSync(join(s.root, ".nonllis", "tasks", "archive"), "not a dir");

    const result = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Cannot move");
      expect(result.error).toContain("Nothing was changed");
    }
    // 原 task.json 仍为 in_progress（B1：先移动再写 json，失败时不再有「已标 completed 但目录没动」的半状态）
    expect(readTask(s.root, name).status).toBe("in_progress");
    expect(existsSync(join(s.root, ".nonllis", "tasks", name, "task.json"))).toBe(true);
    // 指针保持指向它
    expect(readPointer(s.root)).toBe(name);
    // tasks/archive 那个普通文件没被破坏
    expect(readFileSync(join(s.root, ".nonllis", "tasks", "archive"), "utf8")).toBe("not a dir");
  });

  it("archive：tasks/<name> 是普通文件 → ok:false 不抛（readTaskJson 失败路径）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo", slug: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    fillPrd(s.root, name);
    expect((await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec)).ok).toBe(true);

    // 把任务目录本身换成一个普通文件
    rmSync(join(s.root, ".nonllis", "tasks", name), { recursive: true });
    writeFileSync(join(s.root, ".nonllis", "tasks", name), "not a dir");

    const result = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Cannot archive");
    // 那个普通文件原样保留
    expect(readFileSync(join(s.root, ".nonllis", "tasks", name), "utf8")).toBe("not a dir");
  });

  it("name 含路径分隔符 → ok:false 'invalid task name'，盘上无任何变化（M3）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    for (const bad of ["../x", "a/b", "a\\\\b", "..", ".", ""]) {
      for (const action of ["start", "finish", "archive"] as const) {
        const result = await runTaskAction({ action, name: bad }, s.root, s.packageRoot, notGitExec);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toBe("invalid task name");
      }
    }
    // tasks/ 下没有多出任何目录（校验在碰盘之前拒绝）
    expect(existsSync(join(s.root, ".nonllis", "tasks", "x"))).toBe(false);
  });

  it("指针内容为 ../x → 视为 stale 被清除（M3）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    writePointer(s.root, "../x");

    const current = await runTaskAction({ action: "current" }, s.root, s.packageRoot, notGitExec);
    expect(current.ok).toBe(true);
    if (current.ok) expect(current.text).toContain("Stale active-task pointer cleared");
    expect(readActiveTask(s.root)).toBeNull();
    // tasks/ 上层没有多出任何东西（../x 没被拿来拼路径碰盘）
    expect(existsSync(join(s.root, "x"))).toBe(false);
  });

  it("isValidTaskName 边界", () => {
    expect(isValidTaskName("12-10-add-login")).toBe(true);
    expect(isValidTaskName("12-10-add")).toBe(true);
    expect(isValidTaskName("")).toBe(false);
    expect(isValidTaskName("   ")).toBe(false);
    expect(isValidTaskName(".")).toBe(false);
    expect(isValidTaskName("..")).toBe(false);
    expect(isValidTaskName("a/b")).toBe(false);
    expect(isValidTaskName("a\\\\b")).toBe(false);
  });
});

describe("validatePrd (start gate)", () => {
  it("实际模板只预填三节，短 PRD 与旧版附加节均可校验", () => {
    const template = readFileSync(join(process.cwd(), "templates/prd.md"), "utf8");
    expect(validatePrd(template).ok).toBe(false);
    expect(template.match(/^## .+$/gm)).toEqual(["## Goal", "## Requirements", "## Acceptance Criteria"]);
    const short = template.replace("<title>", "统一搜索空结果提示")
      .replace("<一句话：要达成什么>", "搜索无结果时提示用户更换关键词。")
      .replace(/^-$/m, "- 只改 search/ 下的两处提示和对应测试，不改查询逻辑。")
      .replace("- [ ]", "- [ ] 无结果时两处均显示“请更换关键词”，有结果时保持原样。");
    expect(short.trim().split("\n")).toHaveLength(10);
    expect(validatePrd(short).ok).toBe(true);
    expect(validatePrd(short.split("## Acceptance Criteria")[0]).ok).toBe(false);
    expect(validatePrd(short + "\n## Plan（可选）\n\n- 检查提示\n\n## Decisions（可选）\n").ok).toBe(true);
  });

  it("占位壳不通过", () => {
    const template = "# t\n\n## Requirements\n\n- \n\n## Acceptance Criteria\n\n- [ ] \n";
    const result = validatePrd(template);
    expect(result.ok).toBe(false);
  });

  it("真实条目通过；两节各需至少一条", () => {
    const ok = validatePrd("# t\n\n## Requirements\n\n- real req\n\n## Acceptance Criteria\n\n- [ ] done\n");
    expect(ok.ok).toBe(true);

    const half = validatePrd("# t\n\n## Requirements\n\n- real req\n\n## Acceptance Criteria\n\n- [ ] \n");
    expect(half.ok).toBe(false);
  });

  it("勾选后的 acceptance item 也算真实条目", () => {
    const checked = validatePrd("# t\n\n## Requirements\n\n- real\n\n## Acceptance Criteria\n\n- [x] done\n");
    expect(checked.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// worktree 支持（任务 12-10-worktree-p0p1：prd R2/R3/R4/R6/R7）
// ---------------------------------------------------------------------------

/** 单根临时项目 + 可选的 linked worktree，带一个按 porcelain 语义回答的假 git。 */
interface WorktreeRepo {
  main: string;
  wts: string[];
  exec: ExecFn;
}

function makeWorktreeRepo(options: {
  worktrees?: number;
  main?: string;
  tracked?: string[];
  history?: string[];
  dirty?: Record<string, number>;
  branches?: Record<string, string>;
} = {}): WorktreeRepo {
  const main = options.main ?? realpathSync(mkdtempSync(join(tmpdir(), `nonllis-test-wt-main-${process.pid}-`)));
  mkdirSync(join(main, ".nonllis", "tasks"), { recursive: true });
  mkdirSync(join(main, ".nonllis", "RUNTIME"), { recursive: true });
  cleanedDirs.push(main);

  const wts: string[] = [];
  for (let i = 0; i < (options.worktrees ?? 0); i += 1) {
    const wt = realpathSync(mkdtempSync(join(tmpdir(), `nonllis-test-wt-${i}-${process.pid}-`)));
    mkdirSync(join(wt, ".nonllis", "tasks"), { recursive: true });
    mkdirSync(join(wt, ".nonllis", "RUNTIME"), { recursive: true });
    cleanedDirs.push(wt);
    wts.push(wt);
  }

  const tracked = new Set(options.tracked ?? []);
  const history = new Set(options.history ?? []);

  const exec: ExecFn = async (_command, args, opts) => {
    const cwd = resolve(opts?.cwd ?? main);
    if (args[0] === "worktree" && args[1] === "list") {
      const lines = [`worktree ${main}`, "HEAD aaa", "branch refs/heads/main", ""];
      for (const wt of wts) {
        lines.push(`worktree ${wt}`, "HEAD bbb", `branch refs/heads/feat/wt`, "");
      }
      return { stdout: lines.join("\n"), stderr: "", code: 0, killed: false };
    }
    if (args[0] === "rev-parse") {
      if (args.includes("--git-common-dir")) {
        const ref = cwd === main ? "refs/heads/main" : "refs/heads/feat/wt";
        return { stdout: [cwd, join(main, ".git"), ref].join("\n"), stderr: "", code: 0 };
      }
      const name = options.branches?.[cwd] ?? (cwd === main ? "main" : "feat/wt");
      return { stdout: name === "HEAD" ? "HEAD\n" : `refs/heads/${name}\n`, stderr: "", code: 0, killed: false };
    }
    if (args[0] === "status") {
      const dirty = options.dirty?.[cwd] ?? 0;
      return { stdout: Array.from({ length: dirty }, () => "M file").join("\n"), stderr: "", code: 0, killed: false };
    }
    if (args[0] === "ls-files") {
      const path = args[args.length - 1];
      return { stdout: tracked.has(path) ? `${path}\n` : "", stderr: "", code: tracked.has(path) ? 0 : 1, killed: false };
    }
    if (args[0] === "log") {
      const path = args[args.length - 1];
      return { stdout: history.has(path) ? "abc123 init\n" : "", stderr: "", code: 0, killed: false };
    }
    return { stdout: "", stderr: "unexpected", code: 128, killed: false };
  };

  return { main, wts, exec };
}

/** 在某个 checkout 里复制一份任务目录（模拟「任务工件随分支走」）。 */
function copyTask(from: string, to: string, name: string): void {
  const src = join(from, ".nonllis", "tasks", name);
  const dest = join(to, ".nonllis", "tasks", name);
  mkdirSync(dest, { recursive: true });
  for (const file of readdirSync(src)) {
    writeFileSync(join(dest, file), readFileSync(join(src, file), "utf8"), "utf8");
  }
}

/** 用指定 checkout 建会话工作区。 */
async function workspaceOf(repo: WorktreeRepo, checkoutRoot: string, sessionKey: string): Promise<Workspace> {
  return resolveWorkspace(repo.exec, checkoutRoot, sessionKey);
}

async function createStartedTask(
  repo: WorktreeRepo,
  root: string,
  sessionKey: string,
  title: string,
  slug: string,
): Promise<string> {
  const ws = await workspaceOf(repo, root, sessionKey);
  await runTaskActionRaw({ action: "create", title, slug }, ws, packageRootOf(repo.main), repo.exec);
  const name = readActiveTaskRaw(ws)!.name;
  writeFileSync(
    join(root, ".nonllis", "tasks", name, "prd.md"),
    "# t\n\n## Requirements\n\n- r\n\n## Acceptance Criteria\n\n- [x] a\n",
    "utf8",
  );
  await runTaskActionRaw({ action: "start", name }, ws, packageRootOf(repo.main), repo.exec);
  return name;
}

/** 与 makeRoot() 同款的最小 package 根（prd 模板）；每次新建，避免跨用例被 afterEach 清掉。 */
function packageRootOf(_root: string): string {
  const packageRoot = mkdtempSync(join(tmpdir(), `nonllis-test-wt-pkg-${process.pid}-`));
  mkdirSync(join(packageRoot, "templates"), { recursive: true });
  writeFileSync(join(packageRoot, "workflow.md"), progressBlock);
  writeFileSync(
    join(packageRoot, "templates", "prd.md"),
    "# <title>\n\n## Goal\n\n<一句话>\n\n## Requirements\n\n- \n\n## Acceptance Criteria\n\n- [ ] \n",
    "utf8",
  );
  cleanedDirs.push(packageRoot);
  return packageRoot;
}

/** 整棵目录的内容指纹（递归；守卫「零写盘」断言用，覆盖 RUNTIME 指针与所有产物）。 */
function treeHash(dir: string): string {
  const hash = createHash("sha256");
  const walk = (current: string, rel: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(current, entry.name);
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path, childRel);
      } else {
        hash.update(childRel).update("\0").update(readFileSync(path));
      }
    }
  };
  if (existsSync(dir)) {
    walk(dir, "");
  }
  return hash.digest("hex");
}

describe("worktree：start 收养（R3）", () => {
  it("主仓 start 过 → worktree 里 start 返回 Adopted 并落会话指针（消除死锁）", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const name = await createStartedTask(repo, repo.main, "s-main", "加了登录页", "login");

    // 模拟任务工件随分支进入 worktree
    copyTask(repo.main, wt, name);

    const wtWs = await workspaceOf(repo, wt, "s-wt");
    const adopted = await runTaskActionRaw({ action: "start", name }, wtWs, packageRootOf(repo.main), repo.exec);
    expect(adopted.ok).toBe(true);
    if (adopted.ok) {
      expect(adopted.text).toContain(`Adopted ${name}`);
      expect(adopted.text).toContain("Branch note: task.json records main, this checkout is on feat/wt.");
      expect(adopted.text).toContain(`Read ${join(wt, ".nonllis", "tasks", name, "prd.md")} per nonllis-check prepare. Verify after edits.`);
    }
    // 指针落在 repoRoot（主 checkout）的 sessions/ 下，指向 worktree
    const pointerFile = join(repo.main, ".nonllis", "RUNTIME", "sessions", "s-wt.json");
    expect(existsSync(pointerFile)).toBe(true);
    const pointer = JSON.parse(readFileSync(pointerFile, "utf8"));
    expect(pointer.task).toBe(name);
    expect(pointer.checkout).toBe(relativeCheckout(repo.main, wt));
    expect(pointer.branch).toBe("feat/wt");
    // task.json.branch 不被收养覆写
    expect(readTaskJson(join(wt, ".nonllis", "tasks", name, "task.json")).ok).toBe(true);
    const inWt = readTaskJson(join(wt, ".nonllis", "tasks", name, "task.json"));
    expect(inWt.ok && inWt.task.branch).toBe("main");
  });

  it("主仓会话收养 worktree 任务（无指针）→ Adopted 文本带 Code root 与绝对路径纪律说明", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const name = await createStartedTask(repo, repo.main, "s-main", "t", "adopt-in-main");
    // 模拟 up：任务目录搬进 worktree（main 侧删除）
    copyTask(repo.main, wt, name);
    rmSync(join(repo.main, ".nonllis", "tasks", name), { recursive: true, force: true });

    // 新会话（无本会话指针）在主仓收养：located.checkout 指向 worktree ≠ 本会话 checkout
    const mainWs = await workspaceOf(repo, repo.main, "s-main2");
    const adopted = await runTaskActionRaw({ action: "start", name }, mainWs, packageRootOf(repo.main), repo.exec);
    expect(adopted.ok).toBe(true);
    if (adopted.ok) {
      expect(adopted.text).toContain(`Adopted ${name}`);
      expect(adopted.text).toContain(`Code root: ${wt}`);
      expect(adopted.text).toContain("use absolute paths under Code root");
      expect(adopted.text).not.toContain("start a session");
      expect(adopted.text).toContain(`Read ${join(wt, ".nonllis", "tasks", name, "prd.md")} per nonllis-check prepare. Verify after edits.`);
    }
  });

  it("up 之后主仓会话 start → 幂等 Started 文本也带 Code root（指针已指向 worktree）", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const name = await createStartedTask(repo, repo.main, "s-main", "t", "idem-in-main");
    copyTask(repo.main, wt, name);
    rmSync(join(repo.main, ".nonllis", "tasks", name), { recursive: true, force: true });
    // 模拟 up 后的本会话指针：指向 worktree 里的任务根
    const pointerDir = join(repo.main, ".nonllis", "RUNTIME", "sessions");
    mkdirSync(pointerDir, { recursive: true });
    writeFileSync(
      join(pointerDir, "s-main.json"),
      JSON.stringify({
        task: name,
        checkout: relativeCheckout(repo.main, wt),
        branch: "feat/wt",
        updated_at: "2026-12-10T00:00:00.000Z",
      }) + "\n",
      "utf8",
    );
    const mainWs = await workspaceOf(repo, repo.main, "s-main");
    const result = await runTaskActionRaw({ action: "start", name }, mainWs, packageRootOf(repo.main), repo.exec);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain("already active in this session");
      expect(result.text).toContain(`Code root: ${wt}`);
    }
  });

  it("收养写盘也保留 task.json 未知字段（extra 透传）", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const name = await createStartedTask(repo, repo.main, "s-main", "t", "extra-adopt");
    copyTask(repo.main, wt, name);
    rmSync(join(repo.main, ".nonllis", "tasks", name), { recursive: true, force: true });
    const file = join(wt, ".nonllis", "tasks", name, "task.json");
    const raw = JSON.parse(readFileSync(file, "utf8"));
    raw.worktree_path = "lines/hy/wt/x";
    raw.meta = { twt: { line: "hy" } };
    writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`, "utf8");

    // 新会话主仓收养 + 显式升档（触发 task.json 写盘）
    const mainWs = await workspaceOf(repo, repo.main, "s-main2");
    const adopted = await runTaskActionRaw({ action: "start", name, tier: "large" }, mainWs, packageRootOf(repo.main), repo.exec);
    expect(adopted.ok).toBe(true);
    const after = JSON.parse(readFileSync(file, "utf8"));
    expect(after.worktree_path).toBe("lines/hy/wt/x");
    expect(after.meta.twt.line).toBe("hy");
    expect(after.tier).toBe("large");
  });

  it("同一任务已被别的会话持有 → 收养成功 + Note 指出对方会话", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const name = await createStartedTask(repo, repo.main, "s-main", "t", "t1");
    copyTask(repo.main, wt, name);
    await runTaskActionRaw({ action: "start", name }, await workspaceOf(repo, wt, "s-wt"), packageRootOf(repo.main), repo.exec);

    const second = await runTaskActionRaw(
      { action: "start", name },
      await workspaceOf(repo, wt, "s-wt2"),
      packageRootOf(repo.main),
      repo.exec,
    );
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.text).toContain("also active in session s-main");
  });

  it("已完成任务收养仍报错（不改变语义）", async () => {
    const repo = makeWorktreeRepo();
    const name = await createStartedTask(repo, repo.main, "s-main", "t", "t2");
    const ws = await workspaceOf(repo, repo.main, "s-main");
    // 手工把状态改成 completed（模拟历史任务）
    const file = join(repo.main, ".nonllis", "tasks", name, "task.json");
    const json = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...json, status: "completed" }), "utf8");
    const result = await runTaskActionRaw({ action: "start", name }, ws, packageRootOf(repo.main), repo.exec);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("already completed");
  });
});

describe("worktree：收口守卫（R4）", () => {
  it("worktree 内 archive → ok:false，文案给主 checkout，盘上零变化", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const name = await createStartedTask(repo, repo.main, "s-main", "t", "guarded");
    copyTask(repo.main, wt, name);

    const wtWs = await workspaceOf(repo, wt, "s-wt");
    // 守卫若在判断前碰了指针，写的是 repoRoot 的 RUNTIME；两棵树都要哈希
    const beforeWt = treeHash(join(wt, ".nonllis"));
    const beforeMain = treeHash(join(repo.main, ".nonllis"));
    const result = await runTaskActionRaw({ action: "archive", name }, wtWs, packageRootOf(repo.main), repo.exec);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("repo-level action");
      expect(result.error).toContain(repo.main);
      expect(result.error).toContain("into main");
    }
    expect(existsSync(join(wt, ".nonllis", "tasks", name))).toBe(true);
    expect(treeHash(join(wt, ".nonllis"))).toBe(beforeWt);
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(beforeMain);
  });

  it("主仓 archive 但目录只在 worktree → 提示先合流，不搬副本", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    // 任务只在 worktree 里（main 侧没有目录）
    const wtWs = await workspaceOf(repo, wt, "s-wt");
    await runTaskActionRaw({ action: "create", title: "wt only", slug: "wt-only" }, wtWs, packageRootOf(repo.main), repo.exec);
    const name = readActiveTaskRaw(wtWs)!.name;

    const mainWs = await workspaceOf(repo, repo.main, "s-main");
    const result = await runTaskActionRaw({ action: "archive", name }, mainWs, packageRootOf(repo.main), repo.exec);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Found it in worktree");
      expect(result.error).toContain("git merge --no-ff feat/wt");
    }
    expect(existsSync(join(repo.main, ".nonllis", "tasks", name))).toBe(false);
  });
});

describe("worktree：status doctor（R7）", () => {
  it("双副本且均未跟踪 → 报 duplicate / untracked / 无历史；修复后 anomalies 为空", async () => {
    const name = "12-10-sales";
    const repo = makeWorktreeRepo({
      worktrees: 1,
      tracked: [],
      history: [],
      dirty: {},
    });
    const [wt] = repo.wts;
    for (const root of [repo.main, wt]) {
      const dir = join(root, ".nonllis", "tasks", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "task.json"),
        JSON.stringify({
          name, title: "sales", status: "in_progress",
          created_at: "2026-12-10", completed_at: null,
          branch: root === repo.main ? "main" : "feat/wt", parent: null, notes: "",
        }) + "\n",
        "utf8",
      );
    }

    const mainWs = await workspaceOf(repo, repo.main, "s-main");
    const broken = await runTaskActionRaw({ action: "status" }, mainWs, packageRootOf(repo.main), repo.exec);
    expect(broken.ok).toBe(true);
    if (broken.ok) {
      expect(broken.text).toContain("checkouts:");
      expect(broken.text).toContain("duplicate task dir: 12-10-sales");
      expect(broken.text).toContain("task.json differs: branch");
      expect(broken.text).toContain("untracked task dir:");
      expect(broken.text).toContain("in_progress without any pointer: 12-10-sales");
      expect(broken.text).toContain("task dir not in any branch history:");
    }

    // 修复：删掉 worktree 副本、把主仓副本标记为已跟踪且有历史、建立指针
    rmSync(join(wt, ".nonllis", "tasks", name), { recursive: true, force: true });
    const fixed = makeWorktreeRepo({ worktrees: 0, main: repo.main, tracked: [`.nonllis/tasks/${name}`], history: [`.nonllis/tasks/${name}`] });
    // 复用同一份目录内容：把 main 指向 fixed 的假 git
    const fixedWs = await workspaceOf(fixed, repo.main, "s-main");
    await runTaskActionRaw({ action: "start", name }, fixedWs, packageRootOf(repo.main), fixed.exec);
    const healthy = await runTaskActionRaw({ action: "status" }, fixedWs, packageRootOf(repo.main), fixed.exec);
    expect(healthy.ok).toBe(true);
    if (healthy.ok) {
      expect(healthy.text).toContain("anomalies:\n  none");
    }
  });
});

describe("worktree：list / current（R6）", () => {
  it("list 标本会话 *、标别的会话、给出 Worktrees 段", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const a = await createStartedTask(repo, repo.main, "s1", "任务 A", "ta");
    const b = await createStartedTask(repo, repo.main, "s2", "任务 B", "tb");
    // 让 wt 里也有一个任务目录（模拟并行开发）
    copyTask(repo.main, wt, b);

    const list = await runTaskActionRaw({ action: "list" }, await workspaceOf(repo, repo.main, "s1"), packageRootOf(repo.main), repo.exec);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const lines = list.text.split("\n");
    const aLine = lines.find((line) => line.startsWith("* ") && line.includes(a)) ?? "";
    const bLine = lines.find((line) => line.startsWith("  ") && line.includes(`  ${b}  `)) ?? "";
    expect(aLine).not.toBe("");
    expect(bLine).toContain("(session s2)");
    expect(list.text).toContain("Worktrees:");
    expect(list.text).toContain(relativeCheckout(repo.main, wt));
  });

  it("finish 只清本会话指针，别的会话指针不动", async () => {
    const repo = makeWorktreeRepo();
    const a = await createStartedTask(repo, repo.main, "s1", "A", "fa");
    const b = await createStartedTask(repo, repo.main, "s2", "B", "fb");
    // 两个会话各自指自己的任务
    const s1 = await workspaceOf(repo, repo.main, "s1");
    const s2 = await workspaceOf(repo, repo.main, "s2");
    await runTaskActionRaw({ action: "start", name: a }, s1, packageRootOf(repo.main), repo.exec);
    await runTaskActionRaw({ action: "start", name: b }, s2, packageRootOf(repo.main), repo.exec);

    const finished = await runTaskActionRaw({ action: "finish" }, s1, packageRootOf(repo.main), repo.exec);
    expect(finished.ok).toBe(true);
    expect(readActiveTaskRaw(s1)).toBeNull();
    expect(readActiveTaskRaw(s2)?.name).toBe(b);
    expect(readAllPointers(repo.main).map((p) => p.key)).toEqual(["s2"]);
  });
});


describe("worktree：AC2 收养后的状态与幂等（R3）", () => {
  it("同一会话重复 start → Started 且不改指针", async () => {
    const repo = makeWorktreeRepo();
    const name = await createStartedTask(repo, repo.main, "s1", "t", "idem");
    const pointerFile = join(repo.main, ".nonllis", "RUNTIME", "sessions", "s1.json");
    const before = readFileSync(pointerFile, "utf8");
    const again = await runTaskActionRaw(
      { action: "start", name },
      await workspaceOf(repo, repo.main, "s1"),
      packageRootOf(repo.main),
      repo.exec,
    );
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.text).toContain("pointer unchanged");
      expect(again.text).toContain(`Read ${join(repo.main, ".nonllis", "tasks", name, "prd.md")} per nonllis-check prepare. Verify after edits.`);
    }
    expect(readFileSync(pointerFile, "utf8")).toBe(before);
  });

  it("收养者再次读取仍为 in_progress（注入的输入正确）", async () => {
    const repo = makeWorktreeRepo({ worktrees: 1 });
    const [wt] = repo.wts;
    const name = await createStartedTask(repo, repo.main, "s-main", "t", "adopted");
    copyTask(repo.main, wt, name);
    await runTaskActionRaw({ action: "start", name }, await workspaceOf(repo, wt, "s-wt"), packageRootOf(repo.main), repo.exec);

    const reread = await workspaceOf(repo, wt, "s-wt");
    expect(readActiveTaskRaw(reread)?.name).toBe(name);
    expect(readActiveTaskRaw(reread)?.stale).toBe(false);
  });
});

describe("worktree：AC4 list 双会话同一任务", () => {
  it("本会话标 *，同一行的对方标 (session …)", async () => {
    const repo = makeWorktreeRepo();
    const name = await createStartedTask(repo, repo.main, "s1", "共享", "shared");
    await runTaskActionRaw(
      { action: "start", name },
      await workspaceOf(repo, repo.main, "s2"),
      packageRootOf(repo.main),
      repo.exec,
    );
    const list = await runTaskActionRaw(
      { action: "list" },
      await workspaceOf(repo, repo.main, "s1"),
      packageRootOf(repo.main),
      repo.exec,
    );
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const line = list.text.split("\n").find((row) => row.startsWith("* ") && row.includes(name)) ?? "";
    expect(line).toContain("(session s2)");
  });
});

describe("worktree：status 指针异常（R7）", () => {
  it("指针指向不存在的任务目录 → pointer target missing", async () => {
    const repo = makeWorktreeRepo();
    const dir = join(repo.main, ".nonllis", "RUNTIME", "sessions");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "s1.json"),
      JSON.stringify({ task: "12-99-ghost", checkout: ".", branch: null, updated_at: "2026-12-10T00:00:00.000Z" }) + "\n",
      "utf8",
    );
    const status = await runTaskActionRaw(
      { action: "status" },
      await workspaceOf(repo, repo.main, "s1"),
      packageRootOf(repo.main),
      repo.exec,
    );
    expect(status.ok).toBe(true);
    if (status.ok) expect(status.text).toContain("pointer target missing: session s1 → 12-99-ghost");
  });
});

// ---------------------------------------------------------------------------
// polyrepo：任务根（任务 12-11-polyrepo-support，design.md §4 / §10）
// ---------------------------------------------------------------------------

describe.skipIf(spawnSync("git", ["--version"]).status !== 0)("polyrepo：任务根", () => {
  type Fx = ReturnType<typeof makePolyrepo>;

  /** 从夹具的 manifest 算 RepoView[]，与 context.test.ts 的 polyWs 同款写法。 */
  function views(fx: Fx, line: string | null) {
    const loaded = loadReposConfig(fx.platform);
    if (!loaded.ok) throw new Error(`fixture manifest invalid: ${loaded.error}`);
    return repoViewsFor(fx.platform, loaded.config, line);
  }

  /** 手搓 polyrepo 工作区字面量（line / repos / cwd 都填）。 */
  function polyWs(fx: Fx, overrides: Partial<Workspace> = {}): Workspace {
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

  /** 填好 prd.md 让 start 门禁通过（线目录里的任务）。 */
  function fillPolyPrd(dir: string): void {
    writeFileSync(
      join(dir, "prd.md"),
      "# t\n\n## Requirements\n\n- r\n\n## Acceptance Criteria\n\n- [x] a\n",
      "utf8",
    );
  }

  /** 从 create 返回文本第一行解析任务名（兼容线目录与平铺前缀）。 */
  function createdName(result: { ok: true; text: string }): string {
    return result.text.split("\n")[0].split("/").pop()!;
  }

  /** 独立临时目录 + 夹具，登记 cleanup。 */
  function fixture(): { fx: Fx; pkg: string } {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polytsk-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    return { fx, pkg: packageRootOf(fx.platform) };
  }

  it("有线 create → 目录在 tasks/lines/hy/，task.json 含 line，返回文本含该路径，指针含 line/cwd", async () => {
    const { fx, pkg } = fixture();
    const ws = polyWs(fx);
    const created = await runTaskActionRaw({ action: "create", title: "线任务", slug: "line-task" }, ws, pkg, fx.exec);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const name = createdName(created);
    expect(created.text).toContain(`Created .nonllis/tasks/lines/hy/${name}`);
    // 目录确实建在线目录
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "hy", name);
    expect(existsSync(join(dir, "task.json"))).toBe(true);
    expect(existsSync(join(fx.platform, ".nonllis", "tasks", name))).toBe(false);
    // task.json 含 line 键（在 notes 之后）
    const raw = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
    expect(raw.line).toBe("hy");
    expect(Object.keys(raw)).toEqual([
      "name", "title", "status", "created_at", "completed_at", "branch", "parent", "notes", "line",
    ]);
    // 指针含 line:"hy" 与 cwd（相对纪律根的 posix 路径）
    const pointer = JSON.parse(readFileSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s1.json"), "utf8"));
    expect(pointer.line).toBe("hy");
    expect(pointer.cwd).toBe("lines/hy/backend");
  });

  it("无线（line:null，有 manifest）create → 目录在 tasks/，task.json 无 line 键，指针含 line:null", async () => {
    const { fx, pkg } = fixture();
    const ws = polyWs(fx, { line: null, lineSource: "none" });
    const created = await runTaskActionRaw({ action: "create", title: "平铺任务", slug: "flat-task" }, ws, pkg, fx.exec);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const name = createdName(created);
    expect(created.text).toContain(`Created .nonllis/tasks/${name}`);
    expect(existsSync(join(fx.platform, ".nonllis", "tasks", name, "task.json"))).toBe(true);
    const raw = JSON.parse(readFileSync(taskJsonFile(fx.platform, name), "utf8"));
    expect(raw).not.toHaveProperty("line");
    const pointer = JSON.parse(readFileSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s1.json"), "utf8"));
    expect(pointer.line).toBe(null);
  });

  it("回归锚点：单仓 ws（无 line/repos/cwd）create → task.json 与指针文件字节与既有行为一致", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    // 无 repos.json 的临时目录：走最纯粹的既有单仓路径
    const ws = wsFor(s.root); // 只有 4 个字段，没有 line / repos / cwd
    const created = await runTaskActionRaw({ action: "create", title: "单仓回归", slug: "single" }, ws, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const name = createdName(created);
    // task.json 精确字节：8 字段，无 line，2 空格缩进 + 尾随换行
    const taskRaw = readFileSync(taskJsonFile(s.root, name), "utf8");
    const expectedTask = JSON.stringify({
      name,
      title: "单仓回归",
      status: "planning",
      created_at: localDate(),
      completed_at: null,
      branch: null,
      parent: null,
      notes: "",
    }, null, 2) + "\n";
    expect(taskRaw).toBe(expectedTask);
    // 指针文件精确字节：4 字段，无 line / cwd（去掉时间戳字段后逐字比对）
    const pointerRaw = readFileSync(join(s.root, ".nonllis", "RUNTIME", "sessions", "test.json"), "utf8");
    const pointerObj = JSON.parse(pointerRaw);
    expect(Object.keys(pointerObj)).toEqual(["task", "checkout", "branch", "updated_at"]);
    expect(pointerObj.task).toBe(name);
    expect(pointerObj.checkout).toBe(".");
    expect(pointerObj.branch).toBe(null);
    expect(pointerRaw).toBe(JSON.stringify(pointerObj, null, 2) + "\n");
  });

  it("同名冲突：两处都有合法 task.json → start/archive 拒绝且零写盘；list 报 anomaly 且 * 标记正确", async () => {
    const { fx, pkg } = fixture();
    const ws = polyWs(fx);
    const name = "12-11-dup";
    const mk = (dir: string): void => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "task.json"),
        JSON.stringify({
          name, title: "dup", status: "in_progress", created_at: "2026-12-11",
          completed_at: null, branch: null, parent: null, notes: "",
        }) + "\n",
        "utf8",
      );
    };
    const lineDir = join(fx.platform, ".nonllis", "tasks", "lines", "hy", name);
    const flatDir = join(fx.platform, ".nonllis", "tasks", name);
    mk(lineDir);
    mk(flatDir);
    const expectedError = `task ${name} exists in both tasks/lines/hy/${name} and tasks/${name}; remove or rename one`;

    // 建本会话指针指向它：list 才会打 * 标记（也给 start / archive 一个显式以外的入口）
    mkdirSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions"), { recursive: true });
    writeFileSync(
      join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s1.json"),
      JSON.stringify({ task: name, checkout: ".", branch: null, updated_at: "2026-12-11T00:00:00.000Z", line: "hy" }) + "\n",
      "utf8",
    );
    const before = treeHash(join(fx.platform, ".nonllis"));
    const started = await runTaskActionRaw({ action: "start", name }, ws, pkg, fx.exec);
    expect(started.ok).toBe(false);
    if (!started.ok) expect(started.error).toBe(expectedError);
    expect(treeHash(join(fx.platform, ".nonllis"))).toBe(before);

    const archived = await runTaskActionRaw({ action: "archive", name }, ws, pkg, fx.exec);
    expect(archived.ok).toBe(false);
    if (!archived.ok) expect(archived.error).toBe(expectedError);
    expect(treeHash(join(fx.platform, ".nonllis"))).toBe(before);

    const list = await runTaskActionRaw({ action: "list" }, ws, pkg, fx.exec);
    expect(list.ok).toBe(true);
    if (list.ok) {
      expect(list.text).toContain(`duplicate task dir: ${name} in tasks/lines/hy and tasks`);
      // 同名取第一个候选（线目录），* 标记打在带 [hy] 的行上
      const starLine = list.text.split("\n").find((l) => l.startsWith("* ") && l.includes(name)) ?? "";
      expect(starLine).toContain("[hy]");
      // anomaly 紧跟 (active: …) 之后（本用例有指针所以 (active:) 必在）；不拿 Worktrees: 比
      const anomalyIdx = list.text.indexOf("duplicate task dir:");
      const activeIdx = list.text.indexOf("(active: ");
      expect(activeIdx).toBeGreaterThanOrEqual(0);
      expect(anomalyIdx).toBeGreaterThan(activeIdx);
    }
  });

  it("双份 + 无指针 → finish 显式 name 拒绝且树哈希不变", async () => {
    const { fx, pkg } = fixture();
    const ws = polyWs(fx);
    const name = "12-11-dupfin";
    const mk = (dir: string): void => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "task.json"),
        JSON.stringify({
          name, title: "dupfin", status: "planning", created_at: "2026-12-11",
          completed_at: null, branch: null, parent: null, notes: "",
        }) + "\n",
        "utf8",
      );
    };
    mk(join(fx.platform, ".nonllis", "tasks", "lines", "hy", name));
    mk(join(fx.platform, ".nonllis", "tasks", name));
    const expectedError = `task ${name} exists in both tasks/lines/hy/${name} and tasks/${name}; remove or rename one`;
    const before = treeHash(join(fx.platform, ".nonllis"));
    const finished = await runTaskActionRaw({ action: "finish", name }, ws, pkg, fx.exec);
    expect(finished.ok).toBe(false);
    if (!finished.ok) expect(finished.error).toBe(expectedError);
    expect(treeHash(join(fx.platform, ".nonllis"))).toBe(before);
  });

  it("线目录损坏 + 平铺正常 → start 拒绝且树哈希不变；平铺损坏 + 线正常 → archive 拒绝且树哈希不变", async () => {
    const { fx, pkg } = fixture();
    const ws = polyWs(fx);
    const name = "12-11-corrupt";
    // 一处目录在但 task.json 损坏、另一处正常：存在判据是目录，两处都在 → 冲突，
    // 不能因为一份损坏就静默取另一份（否则与 list 按目录名判重的口径矛盾）
    const mkBroken = (dir: string): void => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "task.json"), "{not json", "utf8");
    };
    const mkGood = (dir: string): void => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "task.json"),
        JSON.stringify({
          name, title: "corrupt", status: "planning", created_at: "2026-12-11",
          completed_at: null, branch: null, parent: null, notes: "",
        }) + "\n",
        "utf8",
      );
    };
    const lineDir = join(fx.platform, ".nonllis", "tasks", "lines", "hy", name);
    const flatDir = join(fx.platform, ".nonllis", "tasks", name);
    const expectedError = `task ${name} exists in both tasks/lines/hy/${name} and tasks/${name}; remove or rename one`;

    // (a) 线目录损坏 + 平铺正常 → start 拒绝，零写盘
    mkBroken(lineDir);
    mkGood(flatDir);
    const beforeA = treeHash(join(fx.platform, ".nonllis"));
    const started = await runTaskActionRaw({ action: "start", name }, ws, pkg, fx.exec);
    expect(started.ok).toBe(false);
    if (!started.ok) expect(started.error).toBe(expectedError);
    expect(treeHash(join(fx.platform, ".nonllis"))).toBe(beforeA);

    // (b) 平铺目录损坏 + 线正常 → archive 拒绝，零写盘
    rmSync(lineDir, { recursive: true });
    rmSync(flatDir, { recursive: true });
    mkGood(lineDir);
    mkBroken(flatDir);
    const beforeB = treeHash(join(fx.platform, ".nonllis"));
    const archived = await runTaskActionRaw({ action: "archive", name }, ws, pkg, fx.exec);
    expect(archived.ok).toBe(false);
    if (!archived.ok) expect(archived.error).toBe(expectedError);
    expect(treeHash(join(fx.platform, ".nonllis"))).toBe(beforeB);
  });

  it("locateTaskDir 命中序：只有平铺 → 命中平铺；两处都有 → conflict 含两条路径、dir 是线目录那份", async () => {
    const { fx } = fixture();
    const ws = polyWs(fx);
    const name = "12-11-locate";
    const mk = (dir: string): void => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "task.json"),
        JSON.stringify({
          name, title: "locate", status: "planning", created_at: "2026-12-11",
          completed_at: null, branch: null, parent: null, notes: "",
        }) + "\n",
        "utf8",
      );
    };
    // 只有平铺
    mk(join(fx.platform, ".nonllis", "tasks", name));
    const flat = await locateTaskDirRaw(ws, fx.exec, name);
    expect(flat?.dir).toBe(join(fx.platform, ".nonllis", "tasks", name));
    expect(flat?.conflict).toBeUndefined();
    // 再加线目录那份 → conflict，dir 取线目录
    mk(join(fx.platform, ".nonllis", "tasks", "lines", "hy", name));
    const both = await locateTaskDirRaw(ws, fx.exec, name);
    expect(both?.dir).toBe(join(fx.platform, ".nonllis", "tasks", "lines", "hy", name));
    expect(both?.conflict).toEqual([`tasks/lines/hy/${name}`, `tasks/${name}`]);
  });

  it("start 分支：polyrepo 下 task.json.branch = backend 分支，返回文本含每仓 Repo 行；fallback 仓行尾带 (main checkout fallback)", async () => {
    const { fx, pkg } = fixture();
    const ws = polyWs(fx);
    const created = await runTaskActionRaw({ action: "create", title: "分支任务", slug: "branch-task" }, ws, pkg, fx.exec);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const name = createdName(created);
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "hy", name);
    fillPolyPrd(dir);
    const started = await runTaskActionRaw({ action: "start", name }, ws, pkg, fx.exec);
    expect(started.ok).toBe(true);
    const task = readTaskJson(join(dir, "task.json"));
    expect(task.ok && task.task.branch).toBe("DMS/HY/main");
    if (started.ok) {
      expect(started.text).toContain("Repo backend: DMS/HY/main");
      expect(started.text).toContain("Repo frontend: dev/stand-alone-obio");
    }

    // 线检出缺失回退主检出的仓（fallback:true）→ 行尾标注与注入 Repo: 行同口径
    const repos = views(fx, "hy");
    const fallbackWs = polyWs(fx, { repos: [{ ...repos[0], fallback: true }, repos[1]] });
    const created2 = await runTaskActionRaw({ action: "create", title: "回退任务", slug: "fallback-task" }, fallbackWs, pkg, fx.exec);
    expect(created2.ok).toBe(true);
    if (!created2.ok) return;
    const name2 = createdName(created2);
    fillPolyPrd(join(fx.platform, ".nonllis", "tasks", "lines", "hy", name2));
    const started2 = await runTaskActionRaw({ action: "start", name: name2 }, fallbackWs, pkg, fx.exec);
    expect(started2.ok).toBe(true);
    if (started2.ok) {
      const lines2 = started2.text.split("\n");
      // fallback 仓行尾带标注；非 fallback 仓整行不带标注（末行无换行，按整行比对）
      expect(lines2).toContain("Repo backend: DMS/HY/main (main checkout fallback)");
      expect(lines2).toContain("Repo frontend: dev/stand-alone-obio");
      expect(lines2.some((l) => l.includes("dev/stand-alone-obio (main checkout fallback)"))).toBe(false);
    }
  });

  it("readActiveTask：指针 line:yt 当前 ws.line:hy → 命中 tasks/lines/yt 且 line==='yt'；指针 line:hy 任务只在平铺 → 命中平铺且 line===null", async () => {
    const { fx } = fixture();
    const ws = polyWs(fx); // line: "hy"
    const name = "12-11-crossline";
    const mk = (dir: string): void => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "task.json"),
        JSON.stringify({
          name, title: "cross", status: "in_progress", created_at: "2026-12-11",
          completed_at: null, branch: null, parent: null, notes: "",
        }) + "\n",
        "utf8",
      );
    };
    const writePointer = (line: string): void => {
      mkdirSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions"), { recursive: true });
      writeFileSync(
        join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s1.json"),
        JSON.stringify({ task: name, checkout: ".", branch: null, updated_at: "2026-12-11T00:00:00.000Z", line }) + "\n",
        "utf8",
      );
    };
    // 1) 任务只在 yt 线目录，指针说 yt（与当前 hy 不同）→ 候选序第 2 条命中
    mk(join(fx.platform, ".nonllis", "tasks", "lines", "yt", name));
    writePointer("yt");
    const cross = readActiveTaskRaw(ws);
    expect(cross?.name).toBe(name);
    expect(cross?.stale).toBe(false);
    expect(cross?.line).toBe("yt");

    // 2) 任务只在平铺，指针说 hy（与当前 ws.line 相同）→ 候选序第 1 条的平铺命中
    rmSync(join(fx.platform, ".nonllis", "tasks", "lines", "yt", name), { recursive: true });
    mk(join(fx.platform, ".nonllis", "tasks", name));
    writePointer("hy");
    const flat = readActiveTaskRaw(ws);
    expect(flat?.name).toBe(name);
    expect(flat?.dir).toBe(join(fx.platform, ".nonllis", "tasks", name));
    expect(flat?.line).toBeNull();
  });

  it("buildDirName（经 create 间接验证）：ws.line 有值时 tasks/lines 容器不被当成同名任务", async () => {
    const { fx, pkg } = fixture();
    const ws = polyWs(fx);
    // 手工建 tasks/lines 容器（线目录已存在时它必然在盘上），create 不应因它而撞名
    mkdirSync(join(fx.platform, ".nonllis", "tasks", "lines"), { recursive: true });
    expect(existsSync(join(fx.platform, ".nonllis", "tasks", "lines"))).toBe(true);
    const created = await runTaskActionRaw({ action: "create", title: "容器测试", slug: "container" }, ws, pkg, fx.exec);
    expect(created.ok).toBe(true);
    if (created.ok) {
      const name = createdName(created);
      // 目录确实建在线目录下，且名字不是 -2（说明 lines 容器未被当成撞名）
      expect(name).toBe(`${localDate().slice(5)}-container`);
      expect(existsSync(join(fx.platform, ".nonllis", "tasks", "lines", "hy", name))).toBe(true);
    }
    // taskRootsFor 纯函数本身：有线 → 两候选；未定线 → 平铺 + 盘上存在的线目录（排序）。
    // 此时 tasks/lines/hy 已由上面的有线 create 建出（任务目录在线下），未定线自然看得见它。
    expect(taskRootsFor(ws).map((r) => r.rel)).toEqual(["tasks/lines/hy", "tasks"]);
    expect(taskRootsFor(polyWs(fx, { line: null })).map((r) => r.rel)).toEqual(
      ["tasks", "tasks/lines/hy"],
    );
    // 再补一条线目录 → 按名排序追加在平铺之后
    mkdirSync(join(fx.platform, ".nonllis", "tasks", "lines", "yt"), { recursive: true });
    expect(taskRootsFor(polyWs(fx, { line: null })).map((r) => r.rel)).toEqual(
      ["tasks", "tasks/lines/hy", "tasks/lines/yt"],
    );
  });
});

// ---------------------------------------------------------------------------
// polyrepo：未定线会话（line:null，任务 12-11-polyrepo-unbound-line-tasks）
// 未定线 = 从纪律根开会话：任务根候选序是平铺 + 全部线目录（taskRootsFor），
// 指针 line 写 task.json.line，state 段注入跟随行（后者在 context.test.ts 断言）。
// ---------------------------------------------------------------------------

describe.skipIf(spawnSync("git", ["--version"]).status !== 0)("polyrepo：未定线会话", () => {
  type Fx = ReturnType<typeof makePolyrepo>;

  /** 未定线 ws：line null、成员仓视图指向主检出（repoViewsFor(null) 的口径）。 */
  function unboundWs(fx: Fx, overrides: Partial<Workspace> = {}): Workspace {
    const loaded = loadReposConfig(fx.platform);
    if (!loaded.ok) throw new Error(`fixture manifest invalid: ${loaded.error}`);
    const repos = repoViewsFor(fx.platform, loaded.config, null);
    return {
      checkoutRoot: canonicalPath(fx.platform),
      repoRoot: canonicalPath(fx.platform),
      isWorktree: false,
      sessionKey: "s1",
      cwd: canonicalPath(fx.platform),
      line: null,
      lineSource: "none",
      repos: [repos[0], repos[1]],
      ...overrides,
    };
  }

  /** 造一个线任务目录（task.json 带 line 字段，与有线 create 的产出同构）。 */
  function makeLineTask(fx: Fx, line: string, name: string, status: string): string {
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", line, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: `${line} 线任务 ${name}`, status,
        created_at: localDate(), completed_at: null, branch: null, parent: null, notes: "",
        line,
      }) + "\n",
      "utf8",
    );
    return dir;
  }

  /** 填好 prd.md 让 start 门禁通过。 */
  function fillPrd(dir: string): void {
    writeFileSync(
      join(dir, "prd.md"),
      "# t\n\n## Requirements\n\n- r\n\n## Acceptance Criteria\n\n- [x] a\n",
      "utf8",
    );
  }

  /** 独立临时目录 + 夹具，登记 cleanup。 */
  function fixture(): { fx: Fx; pkg: string } {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-unbound-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    return { fx, pkg: packageRootOf(fx.platform) };
  }

  it("A1 list：平铺无任务时线任务全可见（[line] 标签），两次构造字节一致，lines 容器不产 broken 条目", async () => {
    const { fx, pkg } = fixture();
    makeLineTask(fx, "yt", "12-11-unbound-yt", "planning");
    makeLineTask(fx, "hy", "12-11-unbound-hy", "in_progress");
    const ws = unboundWs(fx);
    const list1 = await runTaskActionRaw({ action: "list" }, ws, pkg, fx.exec);
    const list2 = await runTaskActionRaw({ action: "list" }, ws, pkg, fx.exec);
    expect(list1.ok).toBe(true);
    expect(list2.ok).toBe(true);
    if (!list1.ok || !list2.ok) return;
    // 稳定性：同盘两次构造字节一致（线目录排序生效）
    expect(list1.text).toBe(list2.text);
    expect(list1.text).toContain("12-11-unbound-yt  planning [yt]");
    expect(list1.text).toContain("12-11-unbound-hy  in_progress [hy]");
    expect(list1.text).not.toContain("(no tasks in this checkout)");
    // lines 容器被跳过，不出现 broken 条目
    expect(list1.text).not.toContain("lines  broken");
  });

  it("A2 start：定位线任务 → Started，指针 line 写 task.json.line（yt）；平铺任务对照 → 指针 line null", async () => {
    const { fx, pkg } = fixture();
    const dir = makeLineTask(fx, "yt", "12-11-unbound-start", "planning");
    fillPrd(dir);
    const ws = unboundWs(fx);
    const started = await runTaskActionRaw({ action: "start", name: "12-11-unbound-start" }, ws, pkg, fx.exec);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.text).toContain("Started 12-11-unbound-start");
    const task = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
    expect(task.status).toBe("in_progress");
    // 指针 line 写任务自己的线；cwd 在纪律根 → null（relCwd 对根目录返回 null）
    const pointer = JSON.parse(readFileSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s1.json"), "utf8"));
    expect(pointer.line).toBe("yt");
    expect(pointer.cwd).toBe(null);

    // 平铺任务对照：task.json 无 line 键 → 指针 line 仍为 null
    const flatName = "12-11-unbound-flat";
    const flatDir = join(fx.platform, ".nonllis", "tasks", flatName);
    mkdirSync(flatDir, { recursive: true });
    writeFileSync(
      join(flatDir, "task.json"),
      JSON.stringify({
        name: flatName, title: "平铺任务", status: "planning",
        created_at: localDate(), completed_at: null, branch: null, parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    fillPrd(flatDir);
    const ws2 = unboundWs(fx, { sessionKey: "s2" });
    const started2 = await runTaskActionRaw({ action: "start", name: flatName }, ws2, pkg, fx.exec);
    expect(started2.ok).toBe(true);
    if (started2.ok) {
      const pointer2 = JSON.parse(readFileSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s2.json"), "utf8"));
      expect(pointer2.line).toBe(null);
    }
  });

  it("A3 finish / archive：未定线会话能收口线任务（清指针 / 移全局 archive）", async () => {
    const { fx, pkg } = fixture();
    const name = "12-11-unbound-close";
    const dir = makeLineTask(fx, "yt", name, "in_progress");
    fillPrd(dir);
    const ws = unboundWs(fx);
    // start 走收养路径（任务已 in_progress），指针建立
    const adopted = await runTaskActionRaw({ action: "start", name }, ws, pkg, fx.exec);
    expect(adopted.ok).toBe(true);
    if (!adopted.ok) return;
    expect(adopted.text).toContain("Adopted");
    // finish：清本会话指针（墓碑 task:null）
    const finished = await runTaskActionRaw({ action: "finish", name }, ws, pkg, fx.exec);
    expect(finished.ok).toBe(true);
    if (finished.ok) {
      expect(finished.text).toContain(`Finished ${name}`);
      const pointer = JSON.parse(readFileSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions", "s1.json"), "utf8"));
      expect(pointer.task).toBe(null);
    }
    // archive：移到全局 tasks/archive/YYYY-MM/，status completed，原目录消失
    const archived = await runTaskActionRaw({ action: "archive", name }, ws, pkg, fx.exec);
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    const month = localDate().slice(0, 7);
    const destDir = join(fx.platform, ".nonllis", "tasks", "archive", month, name);
    expect(existsSync(destDir)).toBe(true);
    expect(existsSync(dir)).toBe(false);
    const task = JSON.parse(readFileSync(join(destDir, "task.json"), "utf8"));
    expect(task.status).toBe("completed");
    expect(task.completed_at).toBe(localDate());
  });

  it("A4 跨线同名：start 拒绝且零写盘，list/status anomaly 列出两条实际线路径（新形态）", async () => {
    const { fx, pkg } = fixture();
    const name = "12-11-unbound-dup";
    makeLineTask(fx, "yt", name, "planning");
    makeLineTask(fx, "hy", name, "planning");
    const ws = unboundWs(fx);
    const before = treeHash(join(fx.platform, ".nonllis"));
    const started = await runTaskActionRaw({ action: "start", name }, ws, pkg, fx.exec);
    expect(started.ok).toBe(false);
    if (!started.ok) {
      expect(started.error).toBe(
        `task ${name} exists in both tasks/lines/hy/${name} and tasks/lines/yt/${name}; remove or rename one`,
      );
    }
    expect(treeHash(join(fx.platform, ".nonllis"))).toBe(before);
    const expectedAnomaly = `duplicate task dir: ${name} in tasks/lines/hy and tasks/lines/yt`;
    const list = await runTaskActionRaw({ action: "list" }, ws, pkg, fx.exec);
    expect(list.ok).toBe(true);
    if (list.ok) expect(list.text).toContain(expectedAnomaly);
    const status = await runTaskActionRaw({ action: "status" }, ws, pkg, fx.exec);
    expect(status.ok).toBe(true);
    if (status.ok) expect(status.text).toContain(expectedAnomaly);
  });

  // 成员仓的归属扫描按全部 ref。
  // 现场：用户在纪律根开会话收尾 yt 线任务，主检出 detached 在旧提交，实现提交在线分支上，
  // 从主检出 HEAD 不可达 → 漏列成员仓的工作提交，线分支上的 wip: 也看不见。
  /** 在线检出（成员仓的 linked worktree）里提交一个新文件，正文带给定归属行。 */
  async function commitOnLineRepo(fx: Fx, line: "yt" | "hy", file: string, subject: string, body: string): Promise<void> {
    const cwd = fx.lineRepo(line, "backend");
    writeFileSync(join(cwd, file), `${file}\n`, "utf8");
    // 先 add 再 commit：`commit -a` 只收已跟踪文件，新文件会被漏掉（nothing to commit → exit 1）
    await fx.git(["add", "--", file], cwd);
    await fx.git(["commit", "-q", "-m", `${subject}\n\n${body}\n`], cwd);
  }

  /** 造一个 yt 线 in_progress 任务 + 一个持有它的未定线会话。 */
  async function startedLineTask(
    fx: Fx,
    pkg: string,
    slug: string,
  ): Promise<{ name: string; ws: Workspace }> {
    const name = `12-14-scan-${slug}`;
    const dir = makeLineTask(fx, "yt", name, "planning");
    fillPrd(dir);
    const ws = unboundWs(fx);
    const started = await runTaskActionRaw({ action: "start", name }, ws, pkg, fx.exec);
    expect(started.ok).toBe(true);
    return { name, ws };
  }

  it("B1 归档报告实际工作提交：实现提交只在线分支上（主检出 HEAD 不可达）→ 未定线会话也能列出", async () => {
    const { fx, pkg } = fixture();
    const { name, ws } = await startedLineTask(fx, pkg, "b1");
    // 主检出 backend 停在 init 提交（夹具默认），线分支 DMS/YT/main 从 main 分出后各走各的：
    // 这笔提交从主检出 HEAD 不可达，正是现场形态
    await commitOnLineRepo(fx, "yt", "impl.txt", "fix(dms): 线上实现", `Task: ${name}`);
    const mainHeadLog = await fx.exec(
      "git",
      ["log", "--fixed-strings", `--grep=Task: ${name}`, "--format=%H"],
      { cwd: fx.backend },
    );
    expect(mainHeadLog.stdout.trim()).toBe(""); // 前置：按 HEAD 确实看不见

    const archived = await runTaskActionRaw({ action: "archive", name }, ws, pkg, fx.exec);
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.text).toContain("Work commits: 1");
      expect(archived.text).toMatch(/  [0-9a-f]+ fix\(dms\): 线上实现/);
      expect(archived.text).not.toContain("(partial; some git queries failed)");
    }
  });

  it("B2 wip 守卫：线分支上未 squash 的 wip: → 未定线会话照样拦下且零写盘", async () => {
    const { fx, pkg } = fixture();
    const { name, ws } = await startedLineTask(fx, pkg, "b2");
    await commitOnLineRepo(fx, "yt", "impl.txt", "fix(dms): 线上实现", `Task: ${name}`);
    await commitOnLineRepo(fx, "yt", "half.txt", "wip: 检查点", `Task: ${name}`);
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "yt", name);
    const before = treeHash(join(fx.platform, ".nonllis"));

    const archived = await runTaskActionRaw({ action: "archive", name }, ws, pkg, fx.exec);
    expect(archived.ok).toBe(false);
    if (!archived.ok) {
      expect(archived.error).toContain("1 un-squashed checkpoint commit(s)");
      expect(archived.error).toContain("wip: 检查点");
    }
    // 零写盘：目录没动、状态没变、archive 目录没建
    expect(treeHash(join(fx.platform, ".nonllis"))).toBe(before);
    expect(existsSync(dir)).toBe(true);
    expect(existsSync(join(fx.platform, ".nonllis", "tasks", "archive"))).toBe(false);
  });

  it("B3 部分查询失败：列出已查到的提交，标注 partial 与检查点不完整", async () => {
    const { fx, pkg } = fixture();
    const { name, ws } = await startedLineTask(fx, pkg, "b3");
    await commitOnLineRepo(fx, "yt", "impl.txt", "fix(dms): 线上实现", `Task: ${name}`);
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "yt", name);
    // frontend 与本任务无关：让它查询失败，backend 按 --all 仍能查到线分支上的实现提交。
    const failedRepo = fx.frontend;
    const queriedRepos: string[] = [];
    const partialExec: ExecFn = async (command, args, options) => {
      if (command === "git" && args[0] === "log") {
        queriedRepos.push(options?.cwd ?? "");
      }
      if (
        command === "git" &&
        args[0] === "log" &&
        options?.cwd !== undefined &&
        (await realpath(options.cwd)) === (await realpath(failedRepo))
      ) {
        return { stdout: "", stderr: "not a repo", code: 128, killed: false };
      }
      return fx.exec(command, args, options);
    };

    const archived = await runTaskActionRaw({ action: "archive", name }, ws, pkg, partialExec);
    expect(queriedRepos).toEqual([canonicalPath(fx.platform), canonicalPath(fx.backend), canonicalPath(fx.frontend)]);
    // 未定线会话的主检出看不到线分支，但成员仓按 --all 扫全部 ref 仍能查到这笔提交。
    const oid = (await fx.exec("git", ["rev-parse", "DMS/YT/main"], { cwd: fx.backend })).stdout.trim();
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.text).toContain(`Work commits: 1 (partial; some git queries failed).`);
      expect(archived.text).toContain(`  ${oid} fix(dms): 线上实现`);
      expect(archived.text).toContain("Checkpoint check: incomplete (some git queries failed).");
      expect(archived.text).not.toContain("Checkpoint check: skipped");
      expect(archived.text).not.toContain("Work commits: unknown");
    }
    expect(existsSync(dir)).toBe(false);
  });

  it("create 查重范围扩大：显式 slug 撞上线目录里的同名 → conflict 报错，平铺不落同名目录", async () => {
    const { fx, pkg } = fixture();
    const ws = unboundWs(fx);
    // 线目录里先有一个同名目录（无线 task.json 也算——判据是目录存在）
    mkdirSync(join(fx.platform, ".nonllis", "tasks", "lines", "hy", `${localDate().slice(5)}-clash`), { recursive: true });
    const created = await runTaskActionRaw({ action: "create", title: "撞名", slug: "clash" }, ws, pkg, fx.exec);
    expect(created.ok).toBe(false);
    if (!created.ok) {
      expect(created.error).toContain("Task directory already exists");
    }
    expect(existsSync(join(fx.platform, ".nonllis", "tasks", `${localDate().slice(5)}-clash`))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// polyrepo：doctor（任务 12-11-polyrepo-support Step 0.8，spec/polyrepo.md §doctor）
// ---------------------------------------------------------------------------

describe.skipIf(spawnSync("git", ["--version"]).status !== 0)("polyrepo：doctor", () => {
  type Fx = ReturnType<typeof makePolyrepo>;

  /** 从夹具的 manifest 算 RepoView[]，与上方「polyrepo：任务根」的 views 同款。 */
  function views(fx: Fx, line: string | null) {
    const loaded = loadReposConfig(fx.platform);
    if (!loaded.ok) throw new Error(`fixture manifest invalid: ${loaded.error}`);
    return repoViewsFor(fx.platform, loaded.config, line);
  }

  /** 手搓 polyrepo 工作区字面量（line / repos / cwd 都填）。 */
  function polyWs(fx: Fx, overrides: Partial<Workspace> = {}): Workspace {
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

  /** 在纪律根（根仓）的 .nonllis/tasks/ 下造一个任务目录（doctor 的 tasks: 段输入）。 */
  function makeRootTask(fx: Fx, name: string, status = "planning"): void {
    const dir = join(fx.platform, ".nonllis", "tasks", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: name, status, created_at: "2026-12-11",
        completed_at: null, branch: null, parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
  }

  /** 独立临时目录 + 夹具，登记 cleanup。 */
  function fixture(): { fx: Fx; pkg: string } {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polydoctor-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    return { fx, pkg: packageRootOf(fx.platform) };
  }

  it("repos: 段完整快照：cwd 在 lines/hy/backend → backend 行带 *，worktree 数 = 该仓线数 + 1 - 1", async () => {
    const { fx, pkg } = fixture();
    // 默认夹具两条线（hy/yt）→ backend 有 1 个主检出 + 2 个线检出 = 3 条 worktree 记录，
    // linked 数 = 3 - 1 = 2；数不硬编码，从 manifest 线数推导
    const loaded = loadReposConfig(fx.platform);
    if (!loaded.ok) throw new Error("fixture manifest invalid");
    const expectedLinked = loaded.config.lines?.repos.length ?? 0;
    makeRootTask(fx, "12-11-doctor");

    const status = await runTaskActionRaw({ action: "status" }, polyWs(fx), pkg, fx.exec);
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    const lines = status.text.split("\n");
    const reposIdx = lines.indexOf("repos:");
    const tasksIdx = lines.indexOf("tasks:");
    // repos: 段在 checkouts: 之后、tasks: 之前
    expect(reposIdx).toBeGreaterThan(lines.indexOf("checkouts:"));
    expect(reposIdx).toBeLessThan(tasksIdx);
    const backendRow = lines[reposIdx + 1];
    const frontendRow = lines[reposIdx + 2];
    // doctor 行查 RepoView.root 的分支：有线时 root 指向线检出 lines/hy/backend，
    // 它在 backend 仓的 DMS/HY/main 分支上（与夹具搭建口径一致）
    expect(backendRow).toBe(`  backend  DMS/HY/main  ${expectedLinked} worktrees  *lines/hy/backend`);
    // frontend 的 hy 线分支是历史名 dev/stand-alone-obio；cwd 在 backend 之下 → 不带 *；
    // id 列按最长 id（backend）对齐：frontend 后一个空格（spec 样本即此形态）
    expect(frontendRow).toBe(`  frontend dev/stand-alone-obio  ${expectedLinked} worktrees`);
    // 主 checkout 检出（纪律根）落在 backend 行之后不应出现 * 标记误命中
    expect(status.text).not.toContain("*main");
    // status 段整体仍是 ok:true（成员仓查询成功，无 warnings 行）
    expect(status.text).not.toContain("warning:");
  });

  it("cwd 在纪律根 → 无 * 标记", async () => {
    const { fx, pkg } = fixture();
    const status = await runTaskActionRaw(
      { action: "status" },
      polyWs(fx, { cwd: canonicalPath(fx.platform) }),
      pkg,
      fx.exec,
    );
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    // 两行都没有 * 前缀
    expect(status.text.split("\n").filter((l) => l.trim().startsWith("*"))).toEqual([]);
  });

  it("线检出目录缺失（fallback）→ 行含 (fallback)，anomaly 含 showing main checkout", async () => {
    const { fx, pkg } = fixture();
    // 模拟线检出被删：直接删掉 lines/hy/backend 目录（真实场景：别人还没为这条线建检出）
    rmSync(fx.lineRepo("hy", "backend"), { recursive: true, force: true });
    // repoViewsFor 重新解析：目录没了 → fallback:true，root 回到主检出
    const repos = views(fx, "hy");
    expect(repos[0].fallback).toBe(true);
    const status = await runTaskActionRaw(
      { action: "status" },
      polyWs(fx, { repos }),
      pkg,
      fx.exec,
    );
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    const line = status.text.split("\n").find((l) => l.trim().startsWith("backend")) ?? "";
    expect(line).toContain("(fallback)");
    expect(status.text).toContain(
      `repo dir missing: backend (lines/hy/backend of line hy; showing main checkout)`,
    );
    // fallback 行的分支来自主检出 main
    expect(line).toContain("main");
    expect(line).not.toContain("DMS/HY");
  });

  it("成员仓主检出整个缺失 → 行含 (missing)，anomaly 含 repo dir missing: backend (backend)", async () => {
    const { fx, pkg } = fixture();
    const repos = views(fx, "hy");
    // 在独立 tmp 里做：把 backend 主检出与线检出一起改名藏起来（只藏主检出时
    // repoViewsFor 仍会指向存在的线检出，命中不了 missing 分支），用完改回来。
    renameSync(fx.backend, `${fx.backend}-hidden`);
    renameSync(fx.lineRepo("hy", "backend"), `${fx.lineRepo("hy", "backend")}-hidden`);
    try {
      // 重新解析：主检出与线检出都不在 → repoViewsFor 标 fallback，root 指向不存在的主检出；
      // doctor 对 root 不存在的仓走 (missing) 分支（与 fallback 互斥：目录不在就无从 fallback）
      const reposAfter = views(fx, "hy");
      expect(reposAfter[0].fallback).toBe(true);
      const status = await runTaskActionRaw(
        { action: "status" },
        polyWs(fx, { repos: reposAfter }),
        pkg,
        fx.exec,
      );
      expect(status.ok).toBe(true);
      if (!status.ok) return;
      const line = status.text.split("\n").find((l) => l.trim().startsWith("backend")) ?? "";
      expect(line).toContain("(missing)");
      // anomaly 的 rel 是主检出相对纪律根的 posix 路径
      expect(status.text).toContain("repo dir missing: backend (backend)");
    } finally {
      // 改回来，保证 cleanup 递归删除不遗漏（也验证用例自清理）
      renameSync(`${fx.backend}-hidden`, fx.backend);
      renameSync(`${fx.lineRepo("hy", "backend")}-hidden`, fx.lineRepo("hy", "backend"));
    }
  });

  it("线目录里的任务进 tasks: 段（根 label 行）；lines/ 容器不被当成 broken 任务", async () => {
    const { fx, pkg } = fixture();
    const name = "12-11-line-doc";
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "hy", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "线任务", status: "in_progress", created_at: "2026-12-11",
        completed_at: null, branch: "DMS/HY/main", parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    // 平铺也放一个合法任务
    makeRootTask(fx, "12-11-flat-doc");

    const status = await runTaskActionRaw({ action: "status" }, polyWs(fx), pkg, fx.exec);
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    const lines = status.text.split("\n");
    // 线任务出现在 tasks: 段，根 label 是线候选根
    const lineRow = lines.find((l) => l.includes(`  ${name}  in_progress`)) ?? "";
    expect(lineRow).toBe(`  tasks/lines/hy  ${name}  in_progress  untracked (!)  DMS/HY/main`);
    // 平铺任务同样可见
    expect(lines.some((l) => l.includes("  12-11-flat-doc  planning"))).toBe(true);
    // tasks/lines 容器绝不能被当成 broken 任务（review 指出的 doctor 噪音）
    expect(status.text).not.toContain("broken");
    // 未跟踪的任务报 untracked（正常报告）+ 不在历史（正常报告），不出现重复目录异常
    expect(status.text).toContain(`untracked task dir: .nonllis/tasks/lines/hy/${name}`);
    expect(status.text).not.toContain("duplicate task dir");
    // 线任务 in_progress 但没有指针 → 报 in_progress without any pointer（正常诊断）
    expect(status.text).toContain(`in_progress without any pointer: ${name}`);
  });

  /** 在纪律根写一个本会话指针（doctor 的 pointers: 段输入）。 */
  function makeSessionPointer(fx: Fx, sessionKey: string, task: string, line: string | null): void {
    mkdirSync(join(fx.platform, ".nonllis", "RUNTIME", "sessions"), { recursive: true });
    writeFileSync(
      join(fx.platform, ".nonllis", "RUNTIME", "sessions", `${sessionKey}.json`),
      JSON.stringify({ task, checkout: ".", branch: null, updated_at: "2026-12-11T00:00:00.000Z", line }) + "\n",
      "utf8",
    );
  }

  it("有线指针（line:hy）且任务在线目录 → 不误报 pointer target missing（review F1）", async () => {
    const { fx, pkg } = fixture();
    // 任务只在 tasks/lines/hy/ 下（有线 create 的真实产物形态）
    const name = "12-11-line-ptr";
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "hy", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "线任务指针", status: "in_progress", created_at: "2026-12-11",
        completed_at: null, branch: "DMS/HY/main", parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    makeSessionPointer(fx, "s1", name, "hy");

    const status = await runTaskActionRaw({ action: "status" }, polyWs(fx), pkg, fx.exec);
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    // pointers: 段列出该指针（tasks/lines/hy 的行形态）
    expect(status.text).toContain(`  tasks/lines/hy  ${name}  in_progress`);
    // 修复前：旧拼法只在 tasks/<name> 找 → 误报；修复后候选 ① 命中 → 不报
    expect(status.text).not.toContain("pointer target missing");
  });

  it("指针 line:hy 但任务只在 tasks/lines/yt/ → 报 pointer target missing（review F1 反向）", async () => {
    const { fx, pkg } = fixture();
    // 任务在 yt 线目录，指针却声明 hy：候选 ①②（hy / 当前线 / 平铺）与 ③ 全部落空
    const name = "12-11-cross-line";
    const dir = join(fx.platform, ".nonllis", "tasks", "lines", "yt", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: "跨线任务", status: "in_progress", created_at: "2026-12-11",
        completed_at: null, branch: "DMS/YT/main", parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    makeSessionPointer(fx, "s1", name, "hy");

    const status = await runTaskActionRaw({ action: "status" }, polyWs(fx), pkg, fx.exec);
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    expect(status.text).toContain(`pointer target missing: session s1 → ${name} @ .`);
  });

  it("回归锚点：单仓 ws（无 repos）status 输出精确字节与既有形态一致", async () => {
    // 用夹具但删掉 repos.json？不行——单仓锚点要用无 manifest 的目录。
    // 直接手工搭最小单仓环境：纪律根 = 普通临时目录（非 git），status 应出 warning 行
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const ws = wsFor(s.root); // 只有 4 个字段，没有 line / repos / cwd
    const status = await runTaskActionRaw({ action: "status" }, ws, s.packageRoot, notGitExec);
    expect(status.ok).toBe(true);
    if (!status.ok) return;
    // 精确形态：无 repos: 段、tasks: (none)、anomalies: none、warning 行
    expect(status.text).toBe(
      [
        "checkouts:",
        "  main  n/a  n/a",
        "tasks:",
        "  (none)",
        "pointers:",
        "  (none)",
        "anomalies:",
        "  none",
        "warning: not a git repository (worktree / tracked / history checks skipped)",
      ].join("\n"),
    );
    expect(status.text).not.toContain("repos:");
  });
});

describe("任务档位（tier，任务 12-14-tier-task-flow）", () => {
  /** 建好一个 planning 任务并填好 prd，返回目录名。 */
  async function makeTask(s: { root: string; packageRoot: string }, title = "demo"): Promise<string> {
    const created = await runTaskAction({ action: "create", title }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    fillPrd(s.root, name);
    return name;
  }

  it("create 传非法 tier → 报错且不建目录", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const bad = await runTaskAction(
      { action: "create", title: "demo", tier: "huge" as never },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error).toContain("Unknown tier");
      expect(bad.error).toContain("trivial, normal, large");
    }
    expect(readdirSync(join(s.root, ".nonllis", "tasks"))).toEqual([]);
  });

  it("create 传 tier → 只写 tier，不写 tier_base（基线留给 start）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction(
      { action: "create", title: "demo", tier: "trivial" },
      s.root,
      s.packageRoot,
      notGitExec,
    );
    expect(created.ok).toBe(true);
    if (created.ok) expect(created.text).toContain("Tier: trivial");
    const name = readActiveTask(s.root)!.name;
    const raw = JSON.parse(readFileSync(taskJsonFile(s.root, name), "utf8"));
    expect(raw.tier).toBe("trivial");
    expect("tier_base" in raw).toBe(false);
  });

  it("start 无 design 无声明 → normal（不推 trivial）", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    expect(started.ok).toBe(true);
    if (started.ok) expect(started.text).toContain("Tier: normal");
    const task = readTask(s.root, name);
    expect(task.tier).toBe("normal");
    expect(task.tier_base).toBe("normal");
  });

  it("start 有 design.md → large", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    writeFileSync(join(s.root, ".nonllis", "tasks", name, "design.md"), "# design\n", "utf8");
    const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    expect(started.ok).toBe(true);
    expect(readTask(s.root, name).tier).toBe("large");
  });

  it("prd 里 `Tier: trivial` 声明优先于 design.md 推断", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    writeFileSync(
      join(s.root, ".nonllis", "tasks", name, "prd.md"),
      "# demo\n\n## Goal\n\nDo it\n\n## Requirements\n\n- must work\n\n## Acceptance Criteria\n\n- [ ] tests pass\n\n> Tier: trivial\n",
      "utf8",
    );
    writeFileSync(join(s.root, ".nonllis", "tasks", name, "design.md"), "# design\n", "utf8");
    const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    expect(started.ok).toBe(true);
    expect(readTask(s.root, name).tier).toBe("trivial");
  });

  it("start 显式 tier 覆盖推断", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    const started = await runTaskAction({ action: "start", name, tier: "large" }, s.root, s.packageRoot, notGitExec);
    expect(started.ok).toBe(true);
    const task = readTask(s.root, name);
    expect(task.tier).toBe("large");
    expect(task.tier_base).toBe("large");
  });

  it("收养旧 in_progress 任务（无 tier 字段）不迁移、不追加字段", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    // 模拟旧版本留下的 task.json：8 字段、无 tier/tier_base，状态已 in_progress
    writeFileSync(
      taskJsonFile(s.root, name),
      `${JSON.stringify({
        name,
        title: "demo",
        status: "in_progress",
        created_at: localDate(),
        completed_at: null,
        branch: null,
        parent: null,
        notes: "",
      }, null, 2)}\n`,
      "utf8",
    );
    const before = readFileSync(taskJsonFile(s.root, name), "utf8");

    const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    expect(started.ok).toBe(true);
    // 字节完全不变：R6「旧任务不迁移」
    expect(readFileSync(taskJsonFile(s.root, name), "utf8")).toBe(before);
    if (started.ok) {
      expect(started.text).not.toContain("Tier:");
      expect(started.text).toContain("Next: Default normal.");
      expect(started.text).toMatch(/defer commit or archive.*do not commit, archive or call nonllis_journal/);
    }
  });

  it("start 可升档：normal → large 写盘并标注 (updated)", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
    const up = await runTaskAction({ action: "start", name, tier: "large" }, s.root, s.packageRoot, notGitExec);
    expect(up.ok).toBe(true);
    if (up.ok) expect(up.text).toContain("Tier: large (updated)");
    const task = readTask(s.root, name);
    expect(task.tier).toBe("large");
    expect(task.tier_base).toBe("normal"); // 基线不变
  });

  it("start 降档被拒，且 task.json 一个字节没改", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    await runTaskAction({ action: "start", name, tier: "large" }, s.root, s.packageRoot, notGitExec);
    const before = readFileSync(taskJsonFile(s.root, name), "utf8");

    const down = await runTaskAction({ action: "start", name, tier: "trivial" }, s.root, s.packageRoot, notGitExec);
    expect(down.ok).toBe(false);
    if (!down.ok) expect(down.error).toContain("Cannot lower the tier");
    expect(readFileSync(taskJsonFile(s.root, name), "utf8")).toBe(before);
  });

  it("archive 拦降级：tier < tier_base 时零写盘", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    await runTaskAction({ action: "start", name, tier: "large" }, s.root, s.packageRoot, notGitExec);
    // 手改 task.json 模拟绕过写入路径（旧版本遗留 / 人为编辑）
    const task = readTask(s.root, name);
    const tampered = { ...task, tier: "trivial" as const };
    writeFileSync(taskJsonFile(s.root, name), `${JSON.stringify(tampered, null, 2)}\n`, "utf8");

    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(archived.ok).toBe(false);
    if (!archived.ok) {
      expect(archived.error).toContain("tier was lowered");
      expect(archived.error).toContain("large -> trivial");
    }
    expect(existsSync(join(s.root, ".nonllis", "tasks", name))).toBe(true);
  });

  it("旧任务（无 tier 字段）归档照常放行", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await makeTask(s);
    writeFileSync(
      taskJsonFile(s.root, name),
      `${JSON.stringify({
        name,
        title: "demo",
        status: "in_progress",
        created_at: localDate(),
        completed_at: null,
        branch: null,
        parent: null,
        notes: "",
      }, null, 2)}\n`,
      "utf8",
    );
    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(archived.ok).toBe(true);
  });
});

async function startedTask(s: { root: string; packageRoot: string }): Promise<string> {
  const created = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
  expect(created.ok).toBe(true);
  const name = readActiveTask(s.root)!.name;
  fillPrd(s.root, name);
  const started = await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);
  expect(started.ok).toBe(true);
  return name;
}

describe("归档工作提交报告", () => {
  /** 拼 `git log --format=%H\x1f%s\x1f%B\x1e` 的真实输出。 */
  function logRecords(records: Array<{ oid: string; subject: string; task: string }>): string {
    return records
      .map((r) => `${r.oid}\u001f${r.subject}\u001f${r.subject}\n\nTask: ${r.task}\n\u001e`)
      .join("");
  }

  /** git exec：rev-parse 给分支，log 回指定记录。 */
  function reportExec(
    records: Array<{ oid: string; subject: string; task: string }>,
  ): ExecFn {
    return async (_cmd, args) => {
      if (args[0] === "rev-parse") {
        return { stdout: "refs/heads/main\n", stderr: "", code: 0, killed: false };
      }
      if (args[0] === "log") {
        return { stdout: logRecords(records), stderr: "", code: 0, killed: false };
      }
      return { stdout: "", stderr: "", code: 128, killed: false };
    };
  }

  it("新任务：start 不写提交计划，归档列出实际工作提交及完整 oid", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);
    expect(Object.keys(readTask(s.root, name))).not.toContain("commit_plan");
    expect(JSON.parse(readFileSync(taskJsonFile(s.root, name), "utf8"))).not.toHaveProperty("commit_plan");

    const archived = await runTaskAction(
      { action: "archive", name },
      s.root,
      s.packageRoot,
      reportExec([
        { oid: "abcdef1234567890", subject: "feat(task): 实现", task: name },
        { oid: "1234567890abcdef", subject: "fix(task): 补修", task: name },
      ]),
    );
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.text).toContain("Work commits: 2");
      expect(archived.text).toContain("  abcdef1234567890 feat(task): 实现");
      expect(archived.text).toContain("  1234567890abcdef fix(task): 补修");
      expect(archived.text).not.toContain("Commit plan");
      expect(archived.text).not.toContain("Checkpoint check:");
    }
  });

  it("工作提交可以超过旧上限，完整列出每笔记录", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);
    const records = Array.from({ length: 11 }, (_, i) => ({
      oid: i.toString(16).padStart(40, "0"),
      subject: `fix: change ${i}`,
      task: name,
    }));
    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, reportExec(records));
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.text).toContain("Work commits: 11");
      for (const { oid, subject } of records) expect(archived.text).toContain(`  ${oid} ${subject}`);
    }
  });

  it("旧任务计划比实际多 → 正常归档，旧字段原样保留", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);
    const file = taskJsonFile(s.root, name);
    const legacy = JSON.parse(readFileSync(file, "utf8"));
    legacy.commit_plan = { commits: 3, shape: ["work", "extra", "extra"] };
    legacy.worktree_path = "wt/legacy";
    writeFileSync(file, `${JSON.stringify(legacy, null, 2)}\n`, "utf8");

    const archived = await runTaskAction(
      { action: "archive", name },
      s.root,
      s.packageRoot,
      reportExec([{ oid: "aaaa1111", subject: "feat(task): 实际一笔", task: name }]),
    );
    expect(archived.ok).toBe(true);
    if (archived.ok) expect(archived.text).toContain("Work commits: 1");
    const month = `${new Date().getFullYear()}-${name.slice(0, 2)}`;
    const saved = JSON.parse(readFileSync(join(s.root, ".nonllis", "tasks", "archive", month, name, "task.json"), "utf8"));
    expect(saved.commit_plan).toEqual({ commits: 3, shape: ["work", "extra", "extra"] });
    expect(saved.worktree_path).toBe("wt/legacy");
  });

  it("旧任务计划比实际少 → 正常归档，旧字段原样保留", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);
    const file = taskJsonFile(s.root, name);
    const legacy = JSON.parse(readFileSync(file, "utf8"));
    legacy.commit_plan = { commits: 1, shape: ["work"] };
    writeFileSync(file, `${JSON.stringify(legacy, null, 2)}\n`, "utf8");

    const archived = await runTaskAction(
      { action: "archive", name },
      s.root,
      s.packageRoot,
      reportExec([
        { oid: "bbbb2222", subject: "feat(task): 第一笔", task: name },
        { oid: "cccc3333", subject: "fix(task): 第二笔", task: name },
      ]),
    );
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.text).toContain("Work commits: 2");
      expect(archived.text).not.toContain("Commit plan");
    }
    const month = `${new Date().getFullYear()}-${name.slice(0, 2)}`;
    const saved = JSON.parse(readFileSync(join(s.root, ".nonllis", "tasks", "archive", month, name, "task.json"), "utf8"));
    expect(saved.commit_plan).toEqual({ commits: 1, shape: ["work"] });
  });

  it("归档：零匹配（旧任务无 Task: 行）→ 明确报告 0，不阻断", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);
    const archived = await runTaskAction(
      { action: "archive", name },
      s.root,
      s.packageRoot,
      reportExec([]), // 一条也不匹配
    );
    expect(archived.ok).toBe(true);
    if (archived.ok) expect(archived.text).toContain(`Work commits: 0 (no \`Task: ${name}\` trailer found).`);
  });

  it("归档：全部查询失败（非 git）→ unknown，保留检查点跳过说明", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);
    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.text).toContain("Checkpoint check: skipped (git query failed).");
      expect(archived.text).toContain("Work commits: unknown (git query failed).");
    }
  });
});

describe("WIP 检查点守卫", () => {
  /** log 返回 work 条工作提交 + wip 条 `wip:` 检查点（都带同一任务的归属行）。 */
  function subjectExec(work: number, wip: number): ExecFn {
    return async (_cmd, args) => {
      if (args[0] === "rev-parse") {
        return { stdout: "refs/heads/main\n", stderr: "", code: 0, killed: false };
      }
      if (args[0] === "log") {
        const grep = args.find((arg) => arg.startsWith("--grep=Task: "));
        const task = grep === undefined ? "" : grep.slice("--grep=Task: ".length);
        const records = [
          ...Array.from({ length: work }, (_v, i) => ({
            oid: `w${i}0000`,
            subject: `feat(task): 工作提交 ${i}`,
            task,
          })),
          ...Array.from({ length: wip }, (_v, i) => ({
            oid: `p${i}1111`,
            subject: `wip: 检查点 ${i}`,
            task,
          })),
        ];
        const out = records
          .map((r) => `${r.oid}\u001f${r.subject}\u001f${r.subject}\n\nTask: ${r.task}\n\u001e`)
          .join("");
        return { stdout: out, stderr: "", code: 0, killed: false };
      }
      return { stdout: "", stderr: "", code: 128, killed: false };
    };
  }

  it("未 squash 的 wip 提交 → 拒绝归档且零写盘", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);

    const archived = await runTaskAction(
      { action: "archive", name },
      s.root,
      s.packageRoot,
      subjectExec(1, 2),
    );
    expect(archived.ok).toBe(false);
    if (!archived.ok) {
      expect(archived.error).toContain("2 un-squashed checkpoint commit(s)");
      expect(archived.error).toContain("Squash them into the work commit(s) first");
      expect(archived.error).toContain("Preserve unrelated changes and the Task: line");
      expect(archived.error).toContain("Never use --amend");
      expect(archived.error).toContain("Nothing was archived");
      expect(archived.error).not.toContain("git reset");
      // AC#3：错误文案必须能定位到具体提交，不只是给个数量
      expect(archived.error).toMatch(/p01111 wip: 检查点 0/);
      expect(archived.error).toMatch(/p11111 wip: 检查点 1/);
    }
    expect(existsSync(join(s.root, ".nonllis", "tasks", name))).toBe(true);
  });

  it("wip 不进入归档报告：1 工作 + 0 wip → Work commits: 1", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);

    const archived = await runTaskAction(
      { action: "archive", name },
      s.root,
      s.packageRoot,
      subjectExec(1, 0),
    );
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.text).toContain("Work commits: 1");
      expect(archived.text).toContain("  w00000 feat(task): 工作提交 0");
    }
  });

  it("squash 后（只剩工作提交）放行", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);

    const blocked = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, subjectExec(1, 3));
    expect(blocked.ok).toBe(false);

    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, subjectExec(1, 0));
    expect(archived.ok).toBe(true);
  });

  it("历史计划不影响检查点守卫", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);
    const file = taskJsonFile(s.root, name);
    const legacy = JSON.parse(readFileSync(file, "utf8"));
    legacy.commit_plan = { commits: 1, shape: ["work"] };
    writeFileSync(file, JSON.stringify(legacy), "utf8");

    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, subjectExec(1, 1));
    expect(archived.ok).toBe(false);
    if (!archived.ok) expect(archived.error).toContain("un-squashed checkpoint");
  });

  it("守卫失败时真的零写盘：状态未改、指针仍在、archive 目录未创建", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const name = await startedTask(s);

    const archived = await runTaskAction(
      { action: "archive", name },
      s.root,
      s.packageRoot,
      subjectExec(1, 1),
    );
    expect(archived.ok).toBe(false);
    expect(readTask(s.root, name).status).toBe("in_progress");
    expect(readActiveTask(s.root)?.name).toBe(name);
    // 守卫必须在归档目录 mkdir 之前返回
    expect(existsSync(join(s.root, ".nonllis", "tasks", "archive"))).toBe(false);
  });

  it("旧任务（无归属行，零匹配）不被 wip 守卫误伤", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo" }, s.root, s.packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(s.root)!.name;
    fillPrd(s.root, name);
    await runTaskAction({ action: "start", name }, s.root, s.packageRoot, notGitExec);

    const archived = await runTaskAction({ action: "archive", name }, s.root, s.packageRoot, notGitExec);
    expect(archived.ok).toBe(true);
  });
});

describe("start 的下一步提示服从项目工作流", () => {
  async function task() {
    const { root, packageRoot } = makeRoot();
    cleanedDirs.push(root, packageRoot);
    const created = await runTaskAction({ action: "create", title: "demo" }, root, packageRoot, notGitExec);
    expect(created.ok).toBe(true);
    const name = readActiveTask(root)!.name;
    fillPrd(root, name);
    return { root, packageRoot, name };
  }

  it.each(["trivial", "normal", "large"] as const)("同轮启动 %s 只展示命中档位，并区分正式提交和暂缓", async tier => {
    const { root, packageRoot, name } = await task();
    const prd = join(root, ".nonllis/tasks", name, "prd.md");
    writeFileSync(prd, "Tier: " + tier + "\n" + readFileSync(prd, "utf8"));
    for (const file of ["workflow.md", "workflow-solo.md"]) {
      writeFileSync(join(packageRoot, file), readFileSync(resolve(file)));
    }
    for (const host of ["pi", "codex", "omp"] as const) {
      for (const delegation of ["review", "on", "off", { warning: "invalid" }] as const) {
        const result = await runTaskActionRaw({ action: "start", name }, wsFor(root), packageRoot, notGitExec, { host, delegation });
        if (!result.ok) throw Error(result.error);
        const { text } = result;
        expect(text).toContain("defer commit or archive");
        if (typeof delegation === "object") {
          expect(text).toContain("Keep required reviews pending");
          expect(text).not.toMatch(/DONE PASS|self|self-check|按风险选反例/i);
          continue;
        }
        expect(text).toContain("nonllis-check prepare");
        expect(text).not.toContain("按风险选反例");
        if (host === "omp") expect(text).toContain("选择性提交");
        expect(text.includes("真实线程或报告标识")).toBe(host !== "omp" && delegation !== "off" && tier !== "trivial");
        if (delegation === "off" || tier === "trivial") {
          expect(text).toContain("every diff line");
          expect(text).not.toMatch(/DONE PASS|Always require independent|no added test coverage/);
        } else {
          expect(text.includes("no added test coverage")).toBe(tier === "normal");
          expect(text.includes("Always require independent")).toBe(tier === "large");
          expect(text.includes("只运行已有测试")).toBe(tier === "normal");
          expect(text.includes("仅未触发时")).toBe(tier === "normal");
          expect(text).toContain("即使暂缓提交");
          expect(text).toContain("等待独立评审");
          expect(text).toContain(host === "pi" ? "`reviewer`" : host === "codex" ? "`acp_reviewer`" : "`nonllis_reviewer`");
          if (host !== "omp") {
            expect(text).toContain("DONE PASS");
            expect(text).toContain("DONE FAIL");
            expect(text).toContain("BLOCKED");
          }
        }
        if (delegation === "off") expect(text).not.toMatch(/reviewer|独立评审/);
        else if (host === "omp") expect(text).toContain("只读 nonllis_reviewer");
      }
    }
  });

  it.each(["override", "local", "both", "missing", "empty"])("%s 下启动、重复与收养均保留审批和暂缓收尾要求", async (kind) => {
    const { root, packageRoot, name } = await task();
    const project = join(root, ".nonllis/workflow.md");
    const local = join(root, ".nonllis/workflow.local.md");
    const builtin = join(packageRoot, "workflow.md");
    if (kind === "override" || kind === "both") writeFileSync(project, progressBlock);
    if (kind === "local" || kind === "both") writeFileSync(local, "Extra approval gate.");
    if (kind === "missing") writeFileSync(builtin, "# Missing block");
    if (kind === "empty") writeFileSync(project, progressBlock.replace("Wait for approval.", "  "));
    for (const key of ["test", "test", "other"]) {
      const result = await runTaskActionRaw({ action: "start", name }, fallbackWorkspace(root, key), packageRoot, notGitExec);
      if (!result.ok) throw Error(result.error);
      const { text } = result;
      if (key === "other") expect(text).toContain("Adopted " + name);
      expect(text).toContain(`Read ${join(root, ".nonllis", "tasks", name, "prd.md")}`);
      expect(text).toContain(existsSync(project) ? project : builtin);
      if (existsSync(local)) expect(text).toContain(local);
      if (kind === "missing" || kind === "empty") expect(text).toContain("[nonllis-warning] Resolve the missing in_progress");
      expect(text).toContain("Do not bypass its approval gates");
      expect(text).toContain("defer commit or archive");
      expect(text).not.toMatch(/nonllis-check|DONE PASS|no added test coverage|按风险选反例/);
    }
  });

  it("按关闭派发对应的文件判断缺块，读取失败也保留已写入的指针", async () => {
    const { root, packageRoot, name } = await task();
    const start = () => runTaskActionRaw({ action: "start", name }, wsFor(root), packageRoot, notGitExec, { delegation: "off" });
    const solo = await start();
    if (!solo.ok) throw Error(solo.error);
    expect(solo.text).toContain(join(packageRoot, "workflow-solo.md"));
    expect(solo.text).toContain("[nonllis-warning]");
    mkdirSync(join(root, ".nonllis/workflow.md"));
    const unreadable = await start();
    if (!unreadable.ok) throw Error(unreadable.error);
    expect(unreadable.text).toContain("[nonllis-warning] Cannot read workflow");
    expect(unreadable.text).not.toContain("nonllis-check prepare");
    expect(readActiveTask(root)?.name).toBe(name);
  });
});
