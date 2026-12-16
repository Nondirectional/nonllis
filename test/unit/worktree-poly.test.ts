/**
 * polyrepo 任务树（`worktree.json` 的 `members` 非空）的端到端：
 * up 逐成员仓建 worktree + task.json 绑定、任务目录不动；merge 逐仓 --no-ff 合入线分支；
 * down 逐仓拆除、分支保险丝、解绑。用 test/fixtures/polyrepo.ts 搭场景（只碰临时目录）。
 */

import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { makePolyrepo, type PolyrepoFixture } from "../fixtures/polyrepo.ts";
import { runWorktreeAction } from "../../extensions/nonllis/worktree.ts";
import { readTaskJson, runTaskAction, writeTaskJson, type ActionResult } from "../../extensions/nonllis/tasks.ts";
import { resolvePolyWorkspace, type Workspace } from "../../extensions/nonllis/workspace.ts";

const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTmp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-polywt-")));
  cleanedDirs.push(dir);
  return dir;
}

const POLY_CONFIG = {
  root: "lines/{line}/wt/{slug}",
  branch: "wt/{line}/{slug}",
  members: ["backend", "frontend"],
};

/** 递归哈希一棵树（路径 + 内容），用于「守卫失败零写盘」断言。 */
function treeHash(root: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string, prefix: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), rel);
      } else {
        hash.update(`${rel}\n${readFileSync(join(dir, entry.name), "utf8")}\n`);
      }
    }
  };
  walk(root, "");
  return hash.digest("hex");
}

interface Scene {
  fx: PolyrepoFixture;
  ws: Workspace;
  /** hy 线会话（cwd 在 lines/hy 下 → 线身份从 cwd 推出）。 */
  taskDir: (name: string) => string;
  camp: (slug: string) => string;
}

async function setup(): Promise<Scene> {
  const fx = makePolyrepo(makeTmp(), { lines: ["hy"] });
  writeFileSync(join(fx.platform, ".nonllis", "worktree.json"), `${JSON.stringify(POLY_CONFIG, null, 2)}\n`, "utf8");
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.lineDir("hy"), "s-poly", {});
  return {
    fx,
    ws,
    taskDir: (name) => join(fx.platform, ".nonllis", "tasks", "lines", "hy", name),
    camp: (slug) => join(fx.lineDir("hy"), "wt", slug),
  };
}

async function ok(result: ActionResult): Promise<string> {
  if (!result.ok) {
    throw new Error(`expected ok, got: ${result.error}`);
  }
  return result.text;
}

async function err(result: ActionResult): Promise<string> {
  if (result.ok) {
    throw new Error(`expected failure, got: ${result.text}`);
  }
  return result.error;
}

/** 建一个 hy 线任务（slug=demo）并 start；返回真实目录名（`MM-DD-demo`，日期由当天决定）。 */
async function createTask(scene: Scene, slug = "demo", title = "demo"): Promise<string> {
  const created = await ok(await runTaskAction({ action: "create", title, slug }, scene.ws, PACKAGE_ROOT, scene.fx.exec));
  const name = /Created \.nonllis\/tasks\/lines\/hy\/([^\s]+)/.exec(created)?.[1] ?? "";
  expect(name).toMatch(new RegExp(`^\\d{2}-\\d{2}-${slug}$`));
  writeFileSync(
    join(scene.taskDir(name), "prd.md"),
    "# demo\n\n## Goal\n\ndo it\n\n## Requirements\n\n- must work\n\n## Acceptance Criteria\n\n- [ ] tests pass\n",
    "utf8",
  );
  await ok(await runTaskAction({ action: "start", name }, scene.ws, PACKAGE_ROOT, scene.fx.exec));
  return name;
}

/** 在任务树两仓各提交一个文件（正文带 Task: 行，模拟工作提交）。 */
async function commitInTree(scene: Scene, name: string, slug = "demo"): Promise<void> {
  for (const repo of ["backend", "frontend"]) {
    const dir = join(scene.camp(slug), repo);
    writeFileSync(join(dir, "feature.txt"), `${repo}\n`, "utf8");
    await scene.fx.git(["add", "-A"], dir);
    await scene.fx.git(["commit", "-q", "-m", `feat: ${repo}\n\nTask: ${name}`], dir);
  }
}

describe.skipIf(!GIT_AVAILABLE)("polyrepo 任务树", () => {
  it("up：两成员仓各建 worktree（基底 = 线检出当前分支），task.json 绑定，任务目录不动", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    const text = await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));

    const camp = scene.camp("demo");
    expect(existsSync(join(camp, "backend", "README.md"))).toBe(true);
    expect(existsSync(join(camp, "frontend", "README.md"))).toBe(true);
    expect(text).toContain(`Up ${name} (line hy)`);
    expect(text).toContain("Branch: wt/hy/demo (backend←DMS/HY/main, frontend←dev/stand-alone-obio)");
    expect(text).toContain(`Code root: backend=${join(camp, "backend")}, frontend=${join(camp, "frontend")}`);

    const list = (await scene.fx.exec("git", ["worktree", "list", "--porcelain"], { cwd: scene.fx.backend })).stdout;
    expect(list).toContain(`worktree ${camp}/backend`);
    expect(list).toContain("branch refs/heads/wt/hy/demo");

    const task = readTaskJson(join(scene.taskDir(name), "task.json"));
    expect(task.ok).toBe(true);
    if (task.ok) {
      expect(task.task.branch).toBe("wt/hy/demo");
      expect(task.task.extra?.worktree_path).toBe("lines/hy/wt/demo");
      expect(task.task.extra?.base_branch).toBe("DMS/HY/main");
      expect(task.task.extra?.worktree_bases).toEqual({ backend: "DMS/HY/main", frontend: "dev/stand-alone-obio" });
    }
    expect(existsSync(scene.taskDir(name))).toBe(true);
    const state = JSON.parse(readFileSync(join(scene.fx.platform, ".nonllis", "RUNTIME", "worktrees", `${name}.json`), "utf8"));
    expect(state).toMatchObject({ task: name, path: "lines/hy/wt/demo", branch: "wt/hy/demo" });
    expect(state.slot).toBeUndefined();
  });

  it("up 守卫：已绑定 / 无线任务 / 成员仓未声明 → 拒绝，且 .nonllis 零写盘", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    const before = treeHash(join(scene.fx.platform, ".nonllis"));
    expect(await err(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec))).toContain("already has a worktree bound");
    expect(treeHash(join(scene.fx.platform, ".nonllis"))).toBe(before);

    // 无线任务：在未定线会话（cwd 在纪律根）里 create，落点是平铺的 tasks/
    const { fallbackWorkspace } = await import("../../extensions/nonllis/workspace.ts");
    const flatWs = fallbackWorkspace(scene.fx.platform, "s-flat");
    const flatCreated = await ok(await runTaskAction({ action: "create", title: "flat", slug: "flat-task" }, flatWs, PACKAGE_ROOT, scene.fx.exec));
    const flat = /Created \.nonllis\/tasks\/([^\s]+)/.exec(flatCreated)?.[1] ?? "";
    expect(existsSync(join(scene.fx.platform, ".nonllis", "tasks", flat))).toBe(true);
    const beforeFlat = treeHash(join(scene.fx.platform, ".nonllis"));
    expect(await err(await runWorktreeAction({ action: "up", task: flat }, scene.ws, scene.fx.exec))).toContain("has no line");
    expect(treeHash(join(scene.fx.platform, ".nonllis"))).toBe(beforeFlat);

    writeFileSync(
      join(scene.fx.platform, ".nonllis", "worktree.json"),
      `${JSON.stringify({ ...POLY_CONFIG, members: ["backend", "mobile"] }, null, 2)}\n`,
      "utf8",
    );
    const beforeMobile = treeHash(join(scene.fx.platform, ".nonllis"));
    expect(await err(await runWorktreeAction({ action: "down", task: name }, scene.ws, scene.fx.exec))).toContain('members include "mobile"');
    expect(treeHash(join(scene.fx.platform, ".nonllis"))).toBe(beforeMobile);
  });

  it("merge：逐成员仓 --no-ff 合入线分支；重跑幂等", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    await commitInTree(scene, name);
    const headBefore = (await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: scene.fx.lineRepo("hy", "backend") })).stdout;

    const text = await ok(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    expect(text).toContain("Merged wt/hy/demo into DMS/HY/main (backend)");
    expect(text).toContain("Merged wt/hy/demo into dev/stand-alone-obio (frontend)");
    for (const repo of ["backend", "frontend"] as const) {
      expect(existsSync(join(scene.fx.lineRepo("hy", repo), "feature.txt"))).toBe(true);
    }
    const log = (await scene.fx.exec("git", ["log", "--oneline", "-3"], { cwd: scene.fx.lineRepo("hy", "backend") })).stdout;
    expect(log).toContain("Merge branch 'wt/hy/demo'");
    expect((await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: scene.fx.lineRepo("hy", "backend") })).stdout).not.toBe(headBefore);
    const again = await ok(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    expect(again).toContain("Already merged wt/hy/demo into DMS/HY/main (backend, idempotent)");
  });

  it("merge 守卫：成员仓 worktree 有未提交改动 → 拒；allow_dirty 放行", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    writeFileSync(join(scene.camp("demo"), "frontend", "dirty.txt"), "x\n", "utf8");
    const headBefore = (await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: scene.fx.lineRepo("hy", "backend") })).stdout;
    expect(await err(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec))).toContain("frontend (1)");
    expect((await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: scene.fx.lineRepo("hy", "backend") })).stdout).toBe(headBefore);
    // 这条用例没在任务树里提交过：任务分支 == 基底，git 跳过合并（HEAD 不前进）→ 报 Already merged
    const text = await ok(await runWorktreeAction({ action: "merge", task: name, allow_dirty: true }, scene.ws, scene.fx.exec));
    expect(text).toContain("Already merged wt/hy/demo into DMS/HY/main (backend, idempotent)");
  });

  it("down：逐成员仓拆、已合流分支 -d、task.json 解绑（branch / base_branch 保留）、状态文件删除", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    await commitInTree(scene, name);
    await ok(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    // 归档后 status 为 completed（archive 在纪律根做；这里直接改 task.json 模拟）
    const file = join(scene.taskDir(name), "task.json");
    const read = readTaskJson(file);
    if (read.ok) {
      writeTaskJson(file, { ...read.task, status: "completed" });
    }

    const text = await ok(await runWorktreeAction({ action: "down", task: name }, scene.ws, scene.fx.exec));
    expect(text).toContain("Removed backend worktree");
    expect(text).toContain("Removed frontend worktree");
    expect(text).toContain("Branch: wt/hy/demo deleted (-d, merged into DMS/HY/main)");
    expect(text).toContain("Branch: wt/hy/demo deleted (-d, merged into dev/stand-alone-obio)");
    expect(existsSync(scene.camp("demo"))).toBe(false);
    expect(existsSync(join(scene.fx.platform, ".nonllis", "RUNTIME", "worktrees", `${name}.json`))).toBe(false);
    expect((await scene.fx.exec("git", ["rev-parse", "--verify", "wt/hy/demo"], { cwd: scene.fx.backend })).code).not.toBe(0);

    const after = readTaskJson(file);
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.task.extra?.worktree_path).toBeUndefined();
      expect(after.task.extra?.worktree_bases).toBeUndefined();
      expect(after.task.branch).toBe("wt/hy/demo");
      expect(after.task.extra?.base_branch).toBe("DMS/HY/main");
    }
  });

  it("down 守卫：in_progress 拒；force 放行（无提交的任务分支与基底相同 → -D 成功）", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    expect(await err(await runWorktreeAction({ action: "down", task: name }, scene.ws, scene.fx.exec))).toContain("is in_progress");
    const text = await ok(await runWorktreeAction({ action: "down", task: name, force: true }, scene.ws, scene.fx.exec));
    expect(text).toContain("Branch: wt/hy/demo deleted (-D)");
    expect(existsSync(scene.camp("demo"))).toBe(false);
  });

  it("归档后的任务：down 仍能找到线并拆除（archive 目录回落），up 拒绝", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    await commitInTree(scene, name);
    await ok(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));

    // 真归档：任务目录 rename 到 tasks/archive/<month>/<name>，task.json 标 completed
    const archiveDir = join(scene.fx.platform, ".nonllis", "tasks", "archive", "2026-12");
    mkdirSync(archiveDir, { recursive: true });
    renameSync(scene.taskDir(name), join(archiveDir, name));
    const archivedFile = join(archiveDir, name, "task.json");
    const archived = readTaskJson(archivedFile);
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      writeTaskJson(archivedFile, { ...archived.task, status: "completed" });
    }

    expect(await err(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec))).toContain("is archived");

    const text = await ok(await runWorktreeAction({ action: "down", task: name }, scene.ws, scene.fx.exec));
    expect(text).toContain("Removed backend worktree");
    expect(text).toContain("Branch: wt/hy/demo deleted (-d, merged into DMS/HY/main)");
    expect(text).toContain("Branch: wt/hy/demo deleted (-d, merged into dev/stand-alone-obio)");
    expect(existsSync(scene.camp("demo"))).toBe(false);

    const after = readTaskJson(archivedFile);
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.task.extra?.worktree_path).toBeUndefined();
      expect(after.task.extra?.worktree_bases).toBeUndefined();
    }
  });

  it("merge 守卫：线检出分支漂移 → 拒（align … first）、两仓 HEAD 不动", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    await commitInTree(scene, name);
    const lineBackend = scene.fx.lineRepo("hy", "backend");
    const lineFrontend = scene.fx.lineRepo("hy", "frontend");
    await scene.fx.git(["checkout", "-q", "-b", "drifted"], lineBackend);
    const backendHead = (await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: lineBackend })).stdout;
    const frontendHead = (await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: lineFrontend })).stdout;

    const message = await err(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    expect(message).toContain("line checkout branch drifted since nonllis_worktree up — nothing merged");
    expect(message).toContain("backend line checkout");
    expect(message).toContain(`align ${lineBackend} back to DMS/HY/main first`);
    // 两仓 HEAD 都没动——漂移是整次 merge 的前置守卫，不是逐成员部分合并
    expect((await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: lineBackend })).stdout).toBe(backendHead);
    expect((await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: lineFrontend })).stdout).toBe(frontendHead);
  });

  it("down：线检出漂移后分支保险丝仍按 up 时记录的基底判定", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    await commitInTree(scene, name);
    await ok(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    const file = join(scene.taskDir(name), "task.json");
    const read = readTaskJson(file);
    if (read.ok) {
      writeTaskJson(file, { ...read.task, status: "completed" });
    }
    // 线检出漂到别的分支：基底不能取当前分支，否则会报「not merged into drifted」
    await scene.fx.git(["checkout", "-q", "-b", "drifted"], scene.fx.lineRepo("hy", "backend"));

    const text = await ok(await runWorktreeAction({ action: "down", task: name }, scene.ws, scene.fx.exec));
    expect(text).toContain("Branch: wt/hy/demo deleted (-d, merged into DMS/HY/main)");
    expect(text).toContain("Branch: wt/hy/demo deleted (-d, merged into dev/stand-alone-obio)");
  });

  it("merge 守卫：线检出 tracked 改动 → 拒（allow_dirty 不绕过）；只有 untracked 文件放行", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    await commitInTree(scene, name);
    const lineBackend = scene.fx.lineRepo("hy", "backend");
    const headBefore = (await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: lineBackend })).stdout;

    writeFileSync(join(lineBackend, "README.md"), "改了一个已跟踪文件\n", "utf8");
    const blocked = await err(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    expect(blocked).toContain("line checkouts have tracked uncommitted changes: backend (1)");
    expect(blocked).toContain("nothing merged");
    expect((await scene.fx.exec("git", ["rev-parse", "HEAD"], { cwd: lineBackend })).stdout).toBe(headBefore);
    // allow_dirty 只管任务树，不绕过线检出脏
    expect(await err(await runWorktreeAction({ action: "merge", task: name, allow_dirty: true }, scene.ws, scene.fx.exec))).toContain(
      "line checkouts have tracked uncommitted changes: backend (1)",
    );

    // 恢复 tracked 文件、只留一个 untracked，merge 放行
    await scene.fx.git(["checkout", "--", "README.md"], lineBackend);
    writeFileSync(join(lineBackend, "notes-untracked.txt"), "x\n", "utf8");
    const text = await ok(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    expect(text).toContain("Merged wt/hy/demo into DMS/HY/main (backend)");
    // untracked 文件不得被卷进合并提交
    expect((await scene.fx.exec("git", ["ls-files", "--error-unmatch", "--", "notes-untracked.txt"], { cwd: lineBackend })).code).not.toBe(0);
  });

  it("merge：旧任务无 worktree_bases（只有 worktree_path）不误拒", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    await commitInTree(scene, name);
    // 模拟旧任务 / 手改：去掉 worktree_bases，只留 worktree_path
    const file = join(scene.taskDir(name), "task.json");
    const read = readTaskJson(file);
    expect(read.ok).toBe(true);
    if (read.ok) {
      const extra = { ...read.task.extra };
      delete extra.worktree_bases;
      writeTaskJson(file, { ...read.task, extra });
    }
    const text = await ok(await runWorktreeAction({ action: "merge", task: name }, scene.ws, scene.fx.exec));
    expect(text).toContain("Merged wt/hy/demo into DMS/HY/main (backend)");
  });

  it("up：残留 worktree_bases 但未绑定（缺 worktree_path）时不采信，按线检出当前分支建树", async () => {
    const scene = await setup();
    const name = await createTask(scene);
    const file = join(scene.taskDir(name), "task.json");
    const read = readTaskJson(file);
    expect(read.ok).toBe(true);
    if (read.ok) {
      writeTaskJson(file, {
        ...read.task,
        extra: { worktree_bases: { backend: "stale-branch", frontend: "stale-branch" } },
      });
    }
    const text = await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
    expect(text).toContain("Branch: wt/hy/demo (backend←DMS/HY/main, frontend←dev/stand-alone-obio)");
  });

  it("up：不存在的任务 → 先在 planPoly 的线推导处拒（has no line）", async () => {
    const scene = await setup();
    // 任务全无 → 先在 planPoly 的线推导处报 has no line（loadPolyTask 的 not found 只在极窄竞态下才走到）
    const message = await err(await runWorktreeAction({ action: "up", task: "12-16-no-such-task" }, scene.ws, scene.fx.exec));
    expect(message).toContain("has no line");
  });

  it("status：provision 摘要含 members", async () => {
    const scene = await setup();
    const text = await ok(await runWorktreeAction({ action: "status" }, scene.ws, scene.fx.exec));
    expect(text).toContain("provision: members=backend,frontend");
  });

  it("配置 members 但没有 repos.json → 报错指明", async () => {
    const fx = makePolyrepo(makeTmp(), { lines: ["hy"] });
    writeFileSync(join(fx.platform, ".nonllis", "worktree.json"), `${JSON.stringify(POLY_CONFIG, null, 2)}\n`, "utf8");
    fx.removeReposJson();
    const { fallbackWorkspace } = await import("../../extensions/nonllis/workspace.ts");
    const ws = fallbackWorkspace(fx.platform, "s");
    expect(await err(await runWorktreeAction({ action: "up", task: "12-16-x" }, ws, fx.exec))).toContain("repos.json is missing");
  });
});

describe.skipIf(!GIT_AVAILABLE)("客户线共享任务名", () => {
  it("另一条线归档不能放行本线进行中的 down，跨线归档也不能作为拆树目标", async () => {
    const scene = await setup();
    const { ws, fx } = scene;
    const name = await createTask(scene);
    await ok(await runWorktreeAction({ action: "up", task: name }, ws, fx.exec));
    const dot = join(fx.platform, ".nonllis");
    const archived = join(dot, "tasks/archive/2026-12", name);
    mkdirSync(archived, { recursive: true });
    writeFileSync(join(archived, "task.json"), JSON.stringify({ name, title: "yt", line: "yt", status: "completed" }));
    const before = treeHash(dot);
    expect(await err(await runWorktreeAction({ action: "down", task: name }, ws, fx.exec))).toContain("in_progress");
    expect(treeHash(dot)).toEqual(before);
    expect(existsSync(scene.camp("demo"))).toBe(true);
    rmSync(archived, { recursive: true });
    renameSync(scene.taskDir(name), archived);
    const other = { ...ws, line: "yt" };
    const after = treeHash(dot);
    await err(await runWorktreeAction({ action: "down", task: name, force: true }, other, fx.exec));
    expect(treeHash(dot)).toEqual(after);
    expect(existsSync(scene.camp("demo"))).toBe(true);
  });

  it("同名的其他任务树状态不能注入、覆盖或删除", async () => {
    const scene = await setup();
    const { fx, ws } = scene;
    const name = await createTask(scene);
    const { writeWorktreeState } = await import("../../extensions/nonllis/provision.ts");
    const { collectInjectionExtras } = await import("../../extensions/nonllis/runtime.ts");
    writeWorktreeState(ws.repoRoot, { task: name, slug: "demo", path: "lines/yt/wt/demo", branch: "wt/yt/demo", project: "other" });
    const dot = join(fx.platform, ".nonllis");
    const before = treeHash(dot);
    expect((await collectInjectionExtras(ws, fx.exec)).worktreeEnv).toBeUndefined();
    for (const action of ["up", "down"] as const) {
      await err(await runWorktreeAction({ action, task: name, force: true }, ws, fx.exec));
      expect(treeHash(dot)).toEqual(before);
    }
  });
});

it.skipIf(!GIT_AVAILABLE)("解绑保留 steps.down 写入的扩展字段", async () => {
  const scene = await setup();
  const name = await createTask(scene);
  const file = join(scene.taskDir(name), "task.json");
  const script = join(scene.fx.platform, "cleanup.cjs");
  writeFileSync(script, `const fs = require('node:fs'); const file = process.argv[2];
    const data = JSON.parse(fs.readFileSync(file)); data.meta = { cleaned: true }; fs.writeFileSync(file, JSON.stringify(data));`);
  const step = { name: "cleanup", command: [process.execPath, script, file], timeout_seconds: 10 };
  writeFileSync(join(scene.fx.platform, ".nonllis/worktree.json"), JSON.stringify({ ...POLY_CONFIG, steps: { down: [step] } }));
  await ok(await runWorktreeAction({ action: "up", task: name }, scene.ws, scene.fx.exec));
  await ok(await runWorktreeAction({ action: "down", task: name, force: true }, scene.ws, scene.fx.exec));
  const task = JSON.parse(readFileSync(file, "utf8"));
  expect(task.meta).toEqual({ cleaned: true });
  expect(task.worktree_path).toBeUndefined();
});
