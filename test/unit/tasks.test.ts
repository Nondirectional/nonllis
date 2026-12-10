/**
 * tasks.ts 的单测（design.md §3.5 / §10）：临时目录里走 create→start→finish→archive 全链路，
 * 外加 start 门禁失败、指针 stale 清理、list 排序等错误矩阵路径。
 * exec 全部用假函数注入，不碰真 git。
 */

import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isValidTaskName,
  readActiveTask,
  readPointer,
  readTaskJson,
  runTaskAction,
  validatePrd,
  writePointer,
  type TaskJson,
} from "../../extensions/nonllis/tasks.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";

/** 每个用例独立的临时项目根 + 假 package 根（带 prd.md 模板）。 */
function makeRoot(): { root: string; packageRoot: string; cleanup: () => void } {
  const root = join(tmpdir(), `nonllis-test-tasks-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const packageRoot = join(tmpdir(), `nonllis-test-pkg-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(root, ".nonllis", "tasks"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "RUNTIME"), { recursive: true });
  mkdirSync(join(packageRoot, "templates"), { recursive: true });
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

/** 假 exec：非 git 仓库语义（code 128），或按 cwd 决定。 */
const notGitExec: ExecFn = async () => ({ stdout: "", stderr: "not a repo", code: 128, killed: false });

/** 假 exec：假装在分支 feat-x 上、工作区干净。 */
const gitExec: ExecFn = async (_cmd, args) => {
  if (args[0] === "rev-parse") {
    return { stdout: "feat-x\n", stderr: "", code: 0, killed: false };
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
});

describe("nonllis_task pointer handling", () => {
  it("stale 指针被清理并上报", async () => {
    const s = makeRoot();
    cleanedDirs.push(s.root, s.packageRoot);
    // 手工写一个指向不存在任务的指针
    writePointer(s.root, "99-99-ghost");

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
