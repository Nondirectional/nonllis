/**
 * worktree.ts 的单测（任务 12-10-worktree-p2 design.md §6）：
 * 真 git 端到端（up 两种 create 模式 / merge / down / status）+ 拒绝矩阵 + 零写盘断言。
 * hook 用 `bash -c` 写标记文件模拟项目脚本，不依赖 python 与项目本体。
 */

import { afterEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runWorktreeAction, type WorktreeParams } from "../../extensions/nonllis/worktree.ts";
import { readActiveTask, readTaskJson, runTaskAction, writeTaskJson, type ActionResult, type TaskJson } from "../../extensions/nonllis/tasks.ts";
import { readOwnPointer } from "../../extensions/nonllis/pointers.ts";
import { fallbackWorkspace, resolveWorkspace, type Workspace } from "../../extensions/nonllis/workspace.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";

const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 真 git 的 ExecFn：与运行时 pi.exec 一样只解析 stdout/stderr/code。 */
function realExec(): ExecFn {
  return async (command, args, opts) => {
    try {
      const stdout = execFileSync(command, args, {
        cwd: opts?.cwd,
        encoding: "utf8",
        timeout: opts?.timeout,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { stdout, stderr: "", code: 0, killed: false };
    } catch (error) {
      const err = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
      return {
        stdout: String(err.stdout ?? ""),
        stderr: String(err.stderr ?? ""),
        code: typeof err.status === "number" ? err.status : 1,
        killed: false,
      };
    }
  };
}

interface Repo {
  /** 主 checkout 的绝对路径。 */
  main: string;
  /** main 的父目录（清理单位；worktree 建在它下面）。
   * 注意名字不能叫 parent：makeRepo 返回后调用方要能同时拿到 main 与它。 */
  base: string;
  exec: ExecFn;
}

/** 临时 git 仓：`git init -b main` + 一次空提交（`git worktree add <base>` 需要一个 commit）。 */
function makeRepo(): Repo {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-wtree-")));
  const main = join(base, "repo");
  mkdirSync(join(main, ".nonllis", "tasks"), { recursive: true });
  cleanedDirs.push(base);
  const exec = realExec();
  const run = (args: string[]) => {
    const result = execFileSync("git", args, { cwd: main, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return result;
  };
  run(["init", "-q", "-b", "main"]);
  run(["config", "user.email", "test@example.com"]);
  run(["config", "user.name", "test"]);
  run(["commit", "-q", "--allow-empty", "-m", "init"]);
  return { main, base, exec };
}

async function git(repo: Repo, cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const result = await repo.exec("git", args, { cwd });
  return { code: result.code, stdout: result.stdout, stderr: result.stderr };
}

async function gitOk(repo: Repo, cwd: string, args: string[]): Promise<string> {
  const result = await git(repo, cwd, args);
  if (result.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result.stdout;
}

/** 期望的 worktree 路径（配置模板固定为 `../{repo}-wt/{slug}`）。 */
function expectedWorktree(repo: Repo, slug: string): string {
  return resolve(repo.main, `../repo-wt/${slug}`);
}

function writeConfig(main: string, config: unknown): void {
  writeFileSync(join(main, ".nonllis", "worktree.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

/** 造一个任务目录（task.json + 一条能过 start 门禁的 prd.md）。 */
function makeTask(main: string, name: string, options: { status?: TaskJson["status"]; branch?: string | null } = {}): string {
  const dir = join(main, ".nonllis", "tasks", name);
  mkdirSync(dir, { recursive: true });
  writeTaskJson(join(dir, "task.json"), {
    name,
    title: "demo task",
    status: options.status ?? "in_progress",
    created_at: "2026-12-10",
    completed_at: null,
    branch: options.branch ?? null,
    parent: null,
    notes: "",
  });
  writeFileSync(
    join(dir, "prd.md"),
    "# demo\n\n## Goal\n\ndo it\n\n## Requirements\n\n- must work\n\n## Acceptance Criteria\n\n- [ ] tests pass\n",
    "utf8",
  );
  return dir;
}

function wsFor(root: string): Workspace {
  return fallbackWorkspace(root, "s-main");
}

function okText(result: ActionResult): string {
  if (!result.ok) {
    throw new Error(`expected ok, got: ${result.error}`);
  }
  return result.text;
}

function errText(result: ActionResult): string {
  if (result.ok) {
    throw new Error(`expected failure, got: ${result.text}`);
  }
  return result.error;
}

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
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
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

/** 模拟主仓收口：把任务目录移进 tasks/archive/YYYY-MM/（与 nonllis_task archive 同布局）。 */
function archiveInMain(repo: Repo, name: string): string {
  const from = join(repo.main, ".nonllis", "tasks", name);
  const to = join(repo.main, ".nonllis", "tasks", "archive", "2026-12", name);
  mkdirSync(join(repo.main, ".nonllis", "tasks", "archive", "2026-12"), { recursive: true });
  renameSync(from, to);
  const file = join(to, "task.json");
  const read = readTaskJson(file);
  if (read.ok) {
    writeTaskJson(file, { ...read.task, status: "completed" });
  }
  return to;
}

/** 常用配置：worktree 建在主仓旁边，分支 feat/<slug>。 */
const DEFAULT_CONFIG = { root: "../{repo}-wt/{slug}", branch: "feat/{slug}" };

/** up 之后在 worktree 里提交一次（任务目录 + 一个代码文件），让 merge 有东西可合。 */
async function upAndCommit(repo: Repo, name = "12-10-demo"): Promise<string> {
  writeConfig(repo.main, DEFAULT_CONFIG);
  makeTask(repo.main, name);
  okText(await runWorktreeAction({ action: "up", task: name }, wsFor(repo.main), repo.exec));
  const wt = expectedWorktree(repo, name.replace(/^\d{2}-\d{2}-/, ""));
  writeFileSync(join(wt, "feature.txt"), "hello\n", "utf8");
  await gitOk(repo, wt, ["add", "-A"]);
  await gitOk(repo, wt, ["commit", "-q", "-m", "feat: demo"]);
  return wt;
}

describe.skipIf(!GIT_AVAILABLE)("nonllis_worktree up", () => {
  it("默认模式：建 worktree/分支、任务目录搬走、task.json.branch 更新、本会话指针指向 worktree", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");

    const text = okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");

    expect(text).toContain(`Worktree: ${wt}`);
    expect(text).toContain(`Code root: ${wt}`);
    expect(text).toContain("opening a separate session is optional");
    expect(text).toContain("task.json updated");
    expect(existsSync(join(wt, ".nonllis/tasks/12-10-demo/task.json"))).toBe(true);
    expect(existsSync(join(repo.main, ".nonllis/tasks/12-10-demo"))).toBe(false);

    expect((await git(repo, repo.main, ["rev-parse", "--verify", "feat/demo"])).code).toBe(0);
    const list = await gitOk(repo, repo.main, ["worktree", "list", "--porcelain"]);
    expect(list).toContain(wt);

    const read = readTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json"));
    expect(read.ok && read.task.branch).toBe("feat/demo");

    // 任务根随分支进了 worktree：本会话指针改为指向它（checkout 相对 repoRoot），不是清空
    const own = readOwnPointer(wsFor(repo.main));
    expect(own?.task).toBe("12-10-demo");
    expect(own?.checkout).toBe("../repo-wt/demo");
    // readActiveTask 按指针的 checkout 找到 worktree 里的任务目录，不是 stale
    const active = readActiveTask(wsFor(repo.main));
    expect(active?.stale).toBe(false);
    expect(active?.dir).toBe(join(wt, ".nonllis", "tasks", "12-10-demo"));
  });

  it("planning 任务 up 后主仓会话 start（普通路径）→ 不覆盖 task.json.branch、文本带 Code root", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo", { status: "planning" });
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    const afterUp = readTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json"));
    expect(afterUp.ok && afterUp.task.branch).toBe("feat/demo");

    const text = okText(
      await runTaskAction({ action: "start", name: "12-10-demo" }, wsFor(repo.main), join(repo.main, "pkg"), repo.exec),
    );
    expect(text).toContain("Started 12-10-demo");
    expect(text).toContain(`Code root: ${wt}`);
    // task.json.branch 仍是 worktree 分支（不能被主 checkout 的 main 覆盖）
    const after = readTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json"));
    expect(after.ok && after.task.branch).toBe("feat/demo");
    expect(after.ok && after.task.status).toBe("in_progress");
  });

  it("hook 模式：项目脚本建 worktree，nonllis 核验后才搬任务目录", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      create: "hook",
      ...DEFAULT_CONFIG,
      hooks: {
        up: {
          command: [
            "bash",
            "-c",
            'git worktree add -b "feat/$0" "$1" HEAD >/dev/null && echo setup-ok > "$1/.hook-up"',
            "{slug}",
            "../{repo}-wt/{slug}",
          ],
        },
      },
    });
    makeTask(repo.main, "12-10-demo");

    const text = okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    expect(text).toContain("Verified worktree");
    expect(text).toContain("Hook up: exit 0");
    expect(existsSync(join(wt, ".hook-up"))).toBe(true);
    expect(existsSync(join(wt, ".nonllis/tasks/12-10-demo/task.json"))).toBe(true);
  });

  it("hook 失败：不回滚、不搬任务目录，错误里带退出码与输出", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      create: "hook",
      ...DEFAULT_CONFIG,
      hooks: { up: { command: ["bash", "-c", "echo boom >&2; exit 7"] } },
    });
    makeTask(repo.main, "12-10-demo");

    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("hooks.up failed");
    expect(error).toContain("exit 7");
    expect(error).toContain("boom");
    expect(existsSync(join(repo.main, ".nonllis/tasks/12-10-demo/task.json"))).toBe(true);
    expect(existsSync(expectedWorktree(repo, "demo"))).toBe(false);
  });

  it("拒绝：在 worktree 内调用 up", async () => {
    const repo = makeRepo();
    const wt = expectedWorktree(repo, "demo");
    await gitOk(repo, repo.main, ["worktree", "add", "-q", "-b", "feat/demo", wt, "HEAD"]);
    const wtWs = await resolveWorkspace(repo.exec, wt, "s-wt");
    expect(wtWs.isWorktree).toBe(true);

    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wtWs, repo.exec));
    expect(error).toContain("up must run in the main checkout");
  });

  it("拒绝：分支已存在（主 checkout 的 .nonllis 零写盘）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    await gitOk(repo, repo.main, ["branch", "feat/demo"]);
    const before = treeHash(join(repo.main, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("branch already exists: feat/demo");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(before);
  });

  it("拒绝：目标路径已存在（非空）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    const wt = expectedWorktree(repo, "demo");
    mkdirSync(wt, { recursive: true });
    writeFileSync(join(wt, "leftover.txt"), "x\n", "utf8");
    const before = treeHash(join(repo.main, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("path already exists");
    expect(error).toContain("force: true");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(before);
  });

  it("拒绝：任务目录不在本 checkout（零写盘）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    const before = treeHash(join(repo.main, ".nonllis"));
    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-missing" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("is not in this checkout");
    expect(error).toContain("nonllis_task list");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(before);
  });

  it("拒绝：任务目录已经在别的 worktree 里（不制造双副本）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    const other = expectedWorktree(repo, "other");
    await gitOk(repo, repo.main, ["worktree", "add", "-q", "-b", "feat/other", other, "HEAD"]);
    mkdirSync(join(other, ".nonllis", "tasks", "12-10-demo"), { recursive: true });
    const before = treeHash(join(repo.main, ".nonllis"));
    const beforeOther = treeHash(join(other, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("already lives in the worktree");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(before);
    expect(treeHash(join(other, ".nonllis"))).toBe(beforeOther);
  });

  it("配置缺失：up 直接失败并指向 spec", async () => {
    const repo = makeRepo();
    makeTask(repo.main, "12-10-demo");
    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("no .nonllis/worktree.json");
    expect(error).toContain(".nonllis/spec/worktree.md");
  });
});

describe.skipIf(!GIT_AVAILABLE)("与 non-erp 同构的约定（AC10）", () => {
  it("`../{repo}-wt/{slug}` + `feat/{slug}` + `12-10-*` + create=hook 能表达现状", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      create: "hook",
      root: "../{repo}-wt/{slug}",
      branch: "feat/{slug}",
      hooks: {
        up: {
          command: [
            "bash",
            "-c",
            'git worktree add -b "feat/$0" "$1" HEAD >/dev/null && echo "$0" > "$1/.slot"',
            "{slug}",
            "../{repo}-wt/{slug}",
          ],
          timeout_seconds: 900,
        },
      },
    });
    // non-erp 的任务名形状：MM-DD-<slug>，slug 与分支名一一对应
    const name = "12-10-sales-delivery-without-order";
    makeTask(repo.main, name);

    const text = okText(await runWorktreeAction({ action: "up", task: name }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "sales-delivery-without-order");
    expect(text).toContain(`Worktree: ${wt}`);
    expect(text).toContain("feat/sales-delivery-without-order");
    expect(readFileSync(join(wt, ".slot"), "utf8").trim()).toBe("sales-delivery-without-order");
    expect(existsSync(join(wt, ".nonllis/tasks", name, "task.json"))).toBe(true);
  });
});

describe.skipIf(!GIT_AVAILABLE)("nonllis_worktree merge", () => {
  it("默认路径：--no-ff 合流、任务目录回到主 checkout、本会话指针指向任务", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);

    const text = okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Merged 12-10-demo");
    expect(text).toContain("git merge --no-ff");
    expect(text).toContain("present in the main checkout");
    expect(existsSync(join(repo.main, ".nonllis/tasks/12-10-demo/task.json"))).toBe(true);
    expect(existsSync(join(repo.main, "feature.txt"))).toBe(true);

    // 合流后回到主仓收口：指针指向该任务（checkout "."）
    const own = readOwnPointer(wsFor(repo.main));
    expect(own?.task).toBe("12-10-demo");
    expect(own?.checkout).toBe(".");

    // 合流产生了 merge commit（而非 ff）
    const merged = await gitOk(repo, repo.main, ["log", "--oneline", "--merges", "-1"]);
    expect(merged).toContain("feat/demo");
    // worktree 还在（回收是 down 的事）
    expect(existsSync(wt)).toBe(true);
  });

  it("拒绝：worktree 有未提交改动（两侧 .nonllis 零写盘）", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    writeFileSync(join(wt, "dirty.txt"), "x\n", "utf8");
    const beforeMain = treeHash(join(repo.main, ".nonllis"));
    const beforeWt = treeHash(join(wt, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("uncommitted changes");
    expect(error).toContain("allow_dirty: true");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(beforeMain);
    expect(treeHash(join(wt, ".nonllis"))).toBe(beforeWt);
  });

  it("allow_dirty 放行：脏文件不阻挡合流", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    writeFileSync(join(wt, "dirty.txt"), "x\n", "utf8");

    const text = okText(
      await runWorktreeAction({ action: "merge", task: "12-10-demo", allow_dirty: true }, wsFor(repo.main), repo.exec),
    );
    expect(text).toContain("Merged 12-10-demo");
  });

  it("拒绝：任务不是 in_progress", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo", { status: "planning" });
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));

    const error = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("needs an in_progress task (status: planning)");
  });

  it("拒绝：没有对应 worktree", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    const error = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("no worktree for 12-10-demo");
  });

  it("在 worktree 里调用 merge 被拒绝", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    const wtWs = await resolveWorkspace(repo.exec, wt, "s-wt");
    const error = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wtWs, repo.exec));
    expect(error).toContain("merge must run in the main checkout");
  });
});

describe.skipIf(!GIT_AVAILABLE)("nonllis_worktree down", () => {
  it("正常路径：主仓 archive 后拆 worktree；已合流的分支被 branch -d 回收", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    // 主仓收口（archive 只在主 checkout 做），worktree 副本保持 in_progress —— down 必须认「已归档」
    archiveInMain(repo, "12-10-demo");

    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Down 12-10-demo");
    expect(text).toContain("archived in the main checkout");
    expect(text).toContain("Branch: feat/demo deleted (-d, merged into main)");
    expect(existsSync(wt)).toBe(false);
    const list = await gitOk(repo, repo.main, ["worktree", "list", "--porcelain"]);
    expect(list).not.toContain(wt);
    expect((await git(repo, repo.main, ["rev-parse", "--verify", "feat/demo"])).code).not.toBe(0);
  });

  it("幂等：已经拆掉再调用返回 ok", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    okText(await runWorktreeAction({ action: "down", task: "12-10-demo", force: true }, wsFor(repo.main), repo.exec));
    expect(existsSync(wt)).toBe(false);

    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("already down");
  });

  it("拒绝：任务仍是 in_progress（零写盘）", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    const beforeMain = treeHash(join(repo.main, ".nonllis"));
    const beforeWt = treeHash(join(wt, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("is in_progress");
    expect(error).toContain("force: true");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(beforeMain);
    expect(treeHash(join(wt, ".nonllis"))).toBe(beforeWt);
    expect(existsSync(wt)).toBe(true);
  });

  it("拒绝：worktree 里的任务目录未提交（down 会删掉它）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    // 改成 completed 绕过 in_progress 守卫，暴露「未提交任务目录」这条守卫
    writeTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json"), {
      ...(readTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json")) as { ok: true; task: TaskJson }).task,
      status: "completed",
    });
    const beforeWt = treeHash(join(wt, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("not committed");
    expect(treeHash(join(wt, ".nonllis"))).toBe(beforeWt);
    expect(existsSync(wt)).toBe(true);

    // force 放行
    okText(await runWorktreeAction({ action: "down", task: "12-10-demo", force: true }, wsFor(repo.main), repo.exec));
    expect(existsSync(wt)).toBe(false);
  });

  it("拒绝：worktree 有未提交改动", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    writeFileSync(join(wt, "dirty.txt"), "x\n", "utf8");
    writeTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json"), {
      ...(readTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json")) as { ok: true; task: TaskJson }).task,
      status: "completed",
    });

    const beforeWt = treeHash(join(wt, ".nonllis"));
    const error = errText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("uncommitted changes");
    expect(treeHash(join(wt, ".nonllis"))).toBe(beforeWt);
    expect(existsSync(wt)).toBe(true);
  });
  it("down：本会话指针正指向被拆 worktree 时清掉（不留 stale 噪音）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    expect(readOwnPointer(wsFor(repo.main))?.task).toBe("12-10-demo");

    okText(await runWorktreeAction({ action: "down", task: "12-10-demo", force: true }, wsFor(repo.main), repo.exec));
    expect(existsSync(wt)).toBe(false);
    expect(readOwnPointer(wsFor(repo.main))?.task ?? null).toBeNull();
  });
});

describe.skipIf(!GIT_AVAILABLE)("nonllis_worktree status", () => {
  it("配置缺失也不崩：config 段说明、anomalies 为 none", async () => {
    const repo = makeRepo();
    const text = okText(await runWorktreeAction({ action: "status" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("config: no .nonllis/worktree.json");
    expect(text).toContain("worktrees:");
    expect(text).toContain("anomalies:");
    expect(text).toContain("none");
  });

  it("有 worktree 时列出分支、脏文件数、任务与未提交告警", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));

    const text = okText(await runWorktreeAction({ action: "status" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("config: ");
    expect(text).toContain("root: ../{repo}-wt/{slug}");
    expect(text).toContain("feat/demo");
    expect(text).toContain("task 12-10-demo");
    expect(text).toContain("untracked (down would delete it)");
  });

  it("分支不符 / 双副本 / 未注册 各报一条 anomaly", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");

    // 分支不符：task.json 写另一个分支
    const taskFile = join(wt, ".nonllis/tasks/12-10-demo/task.json");
    writeTaskJson(taskFile, { ...(readTaskJson(taskFile) as { ok: true; task: TaskJson }).task, branch: "feat/other" });
    // 双副本：主 checkout 再放一份同名任务目录
    makeTask(repo.main, "12-10-demo");
    // 未注册：再给另一个主仓任务制造一个「目录已在、git 不认识」的 worktree 路径
    makeTask(repo.main, "12-10-ghost");
    mkdirSync(expectedWorktree(repo, "ghost"), { recursive: true });

    const text = okText(await runWorktreeAction({ action: "status" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("branch is feat/demo, 12-10-demo/task.json says feat/other");
    expect(text).toContain("duplicate task dir with different content: 12-10-demo");
    expect(text).toContain("worktree not registered:");
    expect(text).toContain("12-10-ghost");
  });

  it("worktree 里也能只读调用 status", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    const wtWs = await resolveWorkspace(repo.exec, wt, "s-wt");
    const text = okText(await runWorktreeAction({ action: "status" }, wtWs, repo.exec));
    expect(text).toContain("worktrees:");
    expect(text).toContain("feat/demo");
  });
});

describe.skipIf(!GIT_AVAILABLE)("评审修复的守卫（P2 review）", () => {
  it("up：force 只放行空目录残留，文件路径直接拒绝", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    const wt = expectedWorktree(repo, "demo");
    mkdirSync(wt, { recursive: true });

    const text = okText(await runWorktreeAction({ action: "up", task: "12-10-demo", force: true }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Up 12-10-demo");
    expect(existsSync(join(wt, ".nonllis/tasks/12-10-demo/task.json"))).toBe(true);

    // 路径是普通文件时不能崩（readdirSync 会 ENOTDIR）
    const repo2 = makeRepo();
    writeConfig(repo2.main, DEFAULT_CONFIG);
    makeTask(repo2.main, "12-10-demo");
    const wt2 = expectedWorktree(repo2, "demo");
    mkdirSync(resolve(wt2, ".."), { recursive: true });
    writeFileSync(wt2, "i am a file\n", "utf8");
    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo", force: true }, wsFor(repo2.main), repo2.exec));
    expect(error).toContain("is a file");
  });

  it("up：base 上已提交同名任务目录 → 拒绝（否则新 worktree 自带第二份）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    await gitOk(repo, repo.main, ["add", "-A"]);
    await gitOk(repo, repo.main, ["commit", "-q", "-m", "chore(task): add 12-10-demo"]);

    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("already committed on main");
  });

  it("up：branch 模板渲染出非法分支名 → 在 plan 阶段拒绝", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, { root: "../{repo}-wt/{slug}", branch: "feat/{slug}/" });
    makeTask(repo.main, "12-10-demo");
    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("invalid branch name");
  });

  it("merge：任务目录未提交在分支上 → 拒绝（合流后它回不到主仓，archive 会找不到）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    const beforeMain = treeHash(join(repo.main, ".nonllis"));
    const beforeWt = treeHash(join(wt, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("is not committed on feat/demo");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(beforeMain);
    expect(treeHash(join(wt, ".nonllis"))).toBe(beforeWt);
  });

  it("merge：主仓处于合并中间态 → 明确拒绝而不是让 git 抛半截错误", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    const head = (await gitOk(repo, repo.main, ["rev-parse", "HEAD"])).trim();
    writeFileSync(join(repo.main, ".git", "MERGE_HEAD"), `${head}\n`, "utf8");
    try {
      const error = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
      expect(error).toContain("merge is already in progress");
    } finally {
      rmSync(join(repo.main, ".git", "MERGE_HEAD"), { force: true });
    }
    expect(existsSync(wt)).toBe(true);
  });

  it("merge：hook 模式透传 {slug}，并核验合流结果", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      ...DEFAULT_CONFIG,
      hooks: {
        merge: {
          command: ["bash", "-c", 'git merge --no-ff --no-edit "feat/$0" >/dev/null && echo "$0" > .merge-hook', "{slug}"],
        },
      },
    });
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    writeFileSync(join(wt, "feature.txt"), "hello\n", "utf8");
    await gitOk(repo, wt, ["add", "-A"]);
    await gitOk(repo, wt, ["commit", "-q", "-m", "feat: demo"]);

    const text = okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Hook merge: exit 0");
    expect(readFileSync(join(repo.main, ".merge-hook"), "utf8").trim()).toBe("demo");
    expect(existsSync(join(repo.main, ".nonllis/tasks/12-10-demo/task.json"))).toBe(true);
  });

  it("down：主仓已归档 + worktree 副本 in_progress → 放行（真实收口顺序）", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    archiveInMain(repo, "12-10-demo");
    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("archived in the main checkout");
    expect(existsSync(wt)).toBe(false);
  });

  it("down：任务目录里已跟踪文件被改动 → 算脏（不能因为它在任务目录里就忽略）", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    archiveInMain(repo, "12-10-demo");
    // 已跟踪 + 未提交修改（task.json 在分支上提交过）
    const taskFile = join(wt, ".nonllis/tasks/12-10-demo/task.json");
    writeFileSync(taskFile, readFileSync(taskFile, "utf8").replace('"demo task"', '"edited title"'), "utf8");

    const error = errText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("uncommitted changes");
    expect(error).toContain("task.json");
    expect(existsSync(wt)).toBe(true);
  });

  it("down：hook 模式走项目脚本；失败时报告；no_hook 用内建行为", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      ...DEFAULT_CONFIG,
      hooks: { down: { command: ["bash", "-c", 'git worktree remove --force "$1" && echo down > .down-hook', "{slug}", "../{repo}-wt/{slug}"] } },
    });
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    await gitOk(repo, wt, ["add", "-A"]);
    await gitOk(repo, wt, ["commit", "-q", "-m", "feat: demo"]);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    archiveInMain(repo, "12-10-demo");

    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Hook down: exit 0");
    expect(existsSync(join(repo.main, ".down-hook"))).toBe(true);
    expect(existsSync(wt)).toBe(false);

    // 失败 hook + no_hook → 用内建 git 行为兜底
    const repo2 = makeRepo();
    writeConfig(repo2.main, {
      ...DEFAULT_CONFIG,
      hooks: { down: { command: ["bash", "-c", "exit 3"] } },
    });
    makeTask(repo2.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo2.main), repo2.exec));
    const wt2 = expectedWorktree(repo2, "demo");
    await gitOk(repo2, wt2, ["add", "-A"]);
    await gitOk(repo2, wt2, ["commit", "-q", "-m", "feat: demo"]);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo2.main), repo2.exec));
    archiveInMain(repo2, "12-10-demo");

    const failed = errText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo2.main), repo2.exec));
    expect(failed).toContain("hooks.down failed");
    expect(failed).toContain("exit 3");
    expect(existsSync(wt2)).toBe(true);

    const fallback = okText(
      await runWorktreeAction({ action: "down", task: "12-10-demo", no_hook: true }, wsFor(repo2.main), repo2.exec),
    );
    expect(fallback).toContain("Removed worktree");
    expect(existsSync(wt2)).toBe(false);
  });

  it("任务目录「部分已跟踪 + 新增未跟踪文件」也算脏（不能静默删/漏合）", async () => {
    const repo = makeRepo();
    const wt = await upAndCommit(repo);
    // 已跟踪的 task.json 在分支上提交过；再放一个没 git add 的新文件
    writeFileSync(join(wt, ".nonllis/tasks/12-10-demo/design.md"), "# design\n", "utf8");

    const mergeError = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(mergeError).toContain("uncommitted changes");
    expect(mergeError).toContain("design.md");

    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo", allow_dirty: true }, wsFor(repo.main), repo.exec));
    archiveInMain(repo, "12-10-demo");
    const downError = errText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(downError).toContain("uncommitted changes");
    expect(downError).toContain("design.md");
    expect(existsSync(join(wt, ".nonllis/tasks/12-10-demo/design.md"))).toBe(true);
  });

  it("指针里的非法任务名被拦下（legacy 镜像不受 readActiveTask 保护）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    // 旧格式镜像指向一个逃出 tasks/ 的名字
    mkdirSync(join(repo.main, ".nonllis", "RUNTIME"), { recursive: true });
    writeFileSync(join(repo.main, ".nonllis", "RUNTIME", "active-task"), "../../evil\n", "utf8");
    const before = treeHash(join(repo.main, ".nonllis"));

    const error = errText(await runWorktreeAction({ action: "up" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("invalid task name in the session pointer");
    expect(treeHash(join(repo.main, ".nonllis"))).toBe(before);
  });

  it("down：未注册残留 + force 可清（hook 半装配的退路）", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, DEFAULT_CONFIG);
    makeTask(repo.main, "12-10-demo");
    const wt = expectedWorktree(repo, "demo");
    mkdirSync(join(wt, "half-built"), { recursive: true });

    const error = errText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("not registered in git worktree list");

    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo", force: true }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Removed unregistered leftover");
    expect(existsSync(wt)).toBe(false);
  });

  it("status：路径缺失、hook 命令缺失、同内容双副本各有正确表现", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      ...DEFAULT_CONFIG,
      hooks: { up: { command: ["definitely-not-a-real-binary-xyz"] } },
    });
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");

    // 同内容双副本（合流后、拆除前的正常状态）
    makeTask(repo.main, "12-10-demo");
    const mainDir = join(repo.main, ".nonllis/tasks/12-10-demo");
    const wtDir = join(wt, ".nonllis/tasks/12-10-demo");
    for (const file of readdirSync(wtDir)) {
      writeFileSync(join(mainDir, file), readFileSync(join(wtDir, file), "utf8"), "utf8");
    }
    let text = okText(await runWorktreeAction({ action: "status" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("identical content");
    expect(text).toContain("hooks.up command not found: definitely-not-a-real-binary-xyz");

    // 路径缺失（注册了但目录不在盘上）
    rmSync(wt, { recursive: true, force: true });
    text = okText(await runWorktreeAction({ action: "status" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("worktree path missing on disk");
  });
});

describe("非 git 仓库", () => {
  it("status 在非 git 目录里降级为空 worktree 列表", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-wt-nogit-")));
    cleanedDirs.push(dir);
    mkdirSync(join(dir, ".nonllis", "tasks"), { recursive: true });
    writeFileSync(join(dir, ".nonllis", "worktree.json"), JSON.stringify(DEFAULT_CONFIG), "utf8");
    const notGit: ExecFn = async () => ({ stdout: "", stderr: "not a repo", code: 128, killed: false });

    const text = okText(await runWorktreeAction({ action: "status" }, wsFor(dir), notGit));
    expect(text).toContain("worktrees:");
    expect(text).toContain("(none)");
  });
});

export type { WorktreeParams };

// ---------------------------------------------------------------------------
// 声明式装配（slots / env / steps / 状态文件 / 分支保险丝）
// ---------------------------------------------------------------------------

/** 声明式配置：端口组 + env 模板 + 三相位步骤；步骤只写标记文件，不依赖 docker。 */
const DECLARATIVE_CONFIG = {
  root: "../{repo}-wt/{slug}",
  branch: "feat/{slug}",
  slots: { range: [1, 4], ports: { api: 8080 }, project: "{repo}-wt-{slug}" },
  env: [
    {
      template: "deploy/.env.example",
      target: "deploy/.env",
      set: { HTTP_PORT: "{port.api}", COMPOSE_PROJECT_NAME: "{project}" },
      inherit: { from: "deploy/.env", keys: ["GOPROXY"] },
    },
  ],
  steps: {
    up: [{ name: "mark", command: ["bash", "-c", "echo {slot} > {root}/.slot && pwd > {root}/.cwd"], timeout_seconds: 10 }],
    merge: [{ name: "gate", command: ["bash", "-c", "test -f .nonllis/worktree.json"], timeout_seconds: 10 }],
    down: [{ name: "unmark", command: ["bash", "-c", "rm -f {root}/.slot"], timeout_seconds: 10 }],
  },
};

/** 基线里带 env 模板（env 渲染读 worktree 里的模板，模板必须已提交到 base）。 */
function makeRepoWithTemplate(): Repo {
  const repo = makeRepo();
  mkdirSync(join(repo.main, "deploy"));
  writeFileSync(join(repo.main, "deploy", ".env.example"), "HTTP_PORT=8080\n# GOPROXY=\n", "utf8");
  writeFileSync(join(repo.main, "deploy", ".env"), "GOPROXY=https://goproxy.cn\n", "utf8");
  // deploy/.env 是主仓本机文件，不进基线（否则 worktree 自带一份，env target 已存在会被拒）
  writeFileSync(join(repo.main, ".gitignore"), "deploy/.env\n", "utf8");
  execFileSync("git", ["add", "-A"], { cwd: repo.main, stdio: "ignore" });
  execFileSync("git", ["commit", "-q", "-m", "template"], { cwd: repo.main, stdio: "ignore" });
  return repo;
}

describe.skipIf(!GIT_AVAILABLE)("nonllis_worktree 声明式装配", () => {
  it("up：slot 分配 → env 渲染 → steps.up → 状态文件 → 搬任务目录；返回与注入数据齐备", async () => {
    const repo = makeRepoWithTemplate();
    writeConfig(repo.main, DECLARATIVE_CONFIG);
    makeTask(repo.main, "12-10-demo");
    const text = okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");

    expect(text).toContain("Slot: 1 (ports api=8081)");
    // 括号里的顺序 = 生效键值构造顺序（inherit 先、set 后），与写盘追加顺序一致
    expect(text).toContain("Env: deploy/.env (GOPROXY=https://goproxy.cn, HTTP_PORT=8081, COMPOSE_PROJECT_NAME=repo-wt-demo)");
    expect(text).toContain("Step mark: exit 0");
    expect(text).toContain("Task dir moved");

    const env = readFileSync(join(wt, "deploy", ".env"), "utf8");
    // 追加顺序 = 生效键值的构造顺序（inherit 先于 set）；模板里已有的键原位替换
    expect(env).toBe("HTTP_PORT=8081\n# GOPROXY=\nGOPROXY=https://goproxy.cn\nCOMPOSE_PROJECT_NAME=repo-wt-demo\n");
    expect(readFileSync(join(wt, ".slot"), "utf8").trim()).toBe("1");
    expect(readFileSync(join(wt, ".cwd"), "utf8").trim()).toBe(realpathSync(wt));

    const state = JSON.parse(readFileSync(join(repo.main, ".nonllis", "RUNTIME", "worktrees", "12-10-demo.json"), "utf8"));
    expect(state).toEqual({
      task: "12-10-demo",
      slug: "demo",
      path: "../repo-wt/demo",
      branch: "feat/demo",
      slot: 1,
      ports: { api: 8081 },
      project: "repo-wt-demo",
      env: ["deploy/.env"],
    });
    expect(existsSync(join(wt, ".nonllis", "tasks", "12-10-demo", "task.json"))).toBe(true);
  });

  it("第二个 worktree 的 slot 从其他 worktree 的 env 文件反推，不撞号", async () => {
    const repo = makeRepoWithTemplate();
    writeConfig(repo.main, DECLARATIVE_CONFIG);
    makeTask(repo.main, "12-10-one");
    makeTask(repo.main, "12-10-two");
    okText(await runWorktreeAction({ action: "up", task: "12-10-one" }, wsFor(repo.main), repo.exec));
    const text = okText(await runWorktreeAction({ action: "up", task: "12-10-two" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Slot: 2 (ports api=8082)");
    expect(text).toContain("occupied: worktree");
  });

  it("steps.up 失败：不搬任务目录，worktree 保留，无状态文件", async () => {
    const repo = makeRepoWithTemplate();
    writeConfig(repo.main, {
      ...DECLARATIVE_CONFIG,
      steps: { up: [{ name: "boom", command: ["bash", "-c", "echo nope >&2; exit 9"], timeout_seconds: 10 }] },
    });
    makeTask(repo.main, "12-10-demo");
    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain('step "boom" failed');
    expect(error).toContain("exit 9");
    expect(error).toContain("task dir was not moved");
    const wt = expectedWorktree(repo, "demo");
    expect(existsSync(wt)).toBe(true);
    expect(existsSync(join(wt, ".nonllis", "tasks", "12-10-demo"))).toBe(false);
    expect(existsSync(join(repo.main, ".nonllis", "tasks", "12-10-demo"))).toBe(true);
    expect(existsSync(join(repo.main, ".nonllis", "RUNTIME", "worktrees", "12-10-demo.json"))).toBe(false);
  });

  it("env 目标已存在（基线自带）→ 拒绝且不搬任务目录", async () => {
    const repo = makeRepo();
    mkdirSync(join(repo.main, "deploy"));
    writeFileSync(join(repo.main, "deploy", ".env.example"), "A=1\n", "utf8");
    writeFileSync(join(repo.main, "deploy", ".env"), "hand-edited\n", "utf8");
    execFileSync("git", ["add", "-A"], { cwd: repo.main, stdio: "ignore" });
    execFileSync("git", ["commit", "-q", "-m", "with env"], { cwd: repo.main, stdio: "ignore" });
    writeConfig(repo.main, { ...DEFAULT_CONFIG, env: [{ template: "deploy/.env.example", target: "deploy/.env", set: { A: "2" } }] });
    makeTask(repo.main, "12-10-demo");
    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("env target already exists: deploy/.env");
    expect(readFileSync(join(expectedWorktree(repo, "demo"), "deploy", ".env"), "utf8")).toBe("hand-edited\n");
    expect(existsSync(join(repo.main, ".nonllis", "tasks", "12-10-demo"))).toBe(true);
  });

  it("merge：steps.merge 门禁失败 → 零 git 写；成功后合流", async () => {
    const repo = makeRepoWithTemplate();
    writeConfig(repo.main, DECLARATIVE_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    writeFileSync(join(wt, "feature.txt"), "hello\n", "utf8");
    await gitOk(repo, wt, ["add", "-A"]);
    await gitOk(repo, wt, ["commit", "-q", "-m", "feat: demo"]);

    const headBefore = (await git(repo, repo.main, ["rev-parse", "HEAD"])).stdout.trim();
    writeConfig(repo.main, {
      ...DECLARATIVE_CONFIG,
      steps: { merge: [{ name: "gate", command: ["bash", "-c", "exit 3"], timeout_seconds: 10 }] },
    });
    const error = errText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("nothing was merged by nonllis");
    expect(error).toContain('step "gate" failed');
    expect((await git(repo, repo.main, ["rev-parse", "HEAD"])).stdout.trim()).toBe(headBefore);

    writeConfig(repo.main, DECLARATIVE_CONFIG);
    const text = okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Step gate: exit 0");
    expect(text).toContain("Merged feat/demo");
  });

  it("down：steps.down 在拆之前跑（能读到 worktree 文件）；已合流分支被 -d；状态文件删除", async () => {
    const repo = makeRepoWithTemplate();
    writeConfig(repo.main, DECLARATIVE_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    writeFileSync(join(wt, "feature.txt"), "hello\n", "utf8");
    await gitOk(repo, wt, ["add", "-A"]);
    await gitOk(repo, wt, ["commit", "-q", "-m", "feat: demo"]);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    archiveInMain(repo, "12-10-demo");

    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Step unmark: exit 0");
    expect(text).toContain("Branch: feat/demo deleted (-d, merged into main)");
    expect(existsSync(wt)).toBe(false);
    expect(existsSync(join(repo.main, ".nonllis", "RUNTIME", "worktrees", "12-10-demo.json"))).toBe(false);
    expect((await git(repo, repo.main, ["rev-parse", "--verify", "feat/demo"])).code).not.toBe(0);
  });

  it("down：未合流分支保留（-d 被 git 拒）；force 才 -D", async () => {
    const repo = makeRepoWithTemplate();
    writeConfig(repo.main, DECLARATIVE_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    writeFileSync(join(wt, "feature.txt"), "hello\n", "utf8");
    await gitOk(repo, wt, ["add", "-A"]);
    await gitOk(repo, wt, ["commit", "-q", "-m", "feat: demo"]);
    writeTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json"), {
      ...(readTaskJson(join(wt, ".nonllis/tasks/12-10-demo/task.json")) as { ok: true; task: TaskJson }).task,
      status: "completed",
    });
    await gitOk(repo, wt, ["add", "-A"]);
    await gitOk(repo, wt, ["commit", "-q", "-m", "close task"]);

    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Branch: feat/demo not merged into main; left untouched");
    expect((await git(repo, repo.main, ["rev-parse", "--verify", "feat/demo"])).code).toBe(0);
    expect(existsSync(wt)).toBe(false);

    const forced = okText(await runWorktreeAction({ action: "down", task: "12-10-demo", force: true }, wsFor(repo.main), repo.exec));
    expect(forced).toContain("Branch: feat/demo deleted (-D)");
    expect((await git(repo, repo.main, ["rev-parse", "--verify", "feat/demo"])).code).not.toBe(0);
  });

  it("status：列状态文件与 provision 摘要；状态文件指向缺失 worktree 是 anomaly", async () => {
    const repo = makeRepoWithTemplate();
    writeConfig(repo.main, DECLARATIVE_CONFIG);
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const text = okText(await runWorktreeAction({ action: "status" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("provision: slots=1..4 ports=api:8080 env=deploy/.env steps.up=1 steps.merge=1 steps.down=1");
    expect(text).toContain("12-10-demo → ../repo-wt/demo (feat/demo slot=1 env=deploy/.env)");
    expect(text).toContain("ok   12-10-demo state file matches a registered worktree");

    rmSync(expectedWorktree(repo, "demo"), { recursive: true, force: true });
    await git(repo, repo.main, ["worktree", "prune"]);
    const broken = okText(await runWorktreeAction({ action: "status" }, wsFor(repo.main), repo.exec));
    expect(broken).toContain("state file points at a missing worktree: 12-10-demo");
  });

  it("运行期占位符缺值（配了 {slot} 但没配 slots）→ up 报错，不写字面量、不搬任务目录", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      ...DEFAULT_CONFIG,
      // {port.x} 在校验期就被拦（未声明的 port 名 = 未知占位符）；{slot} {project} {line} 是静态名，
      // 校验期放行、运行期才缺值——这道复核是给它们的
      steps: { up: [{ name: "leak", command: ["bash", "-c", "echo {slot} {project} {line} > {root}/leak.txt"], timeout_seconds: 10 }] },
    });
    makeTask(repo.main, "12-10-demo");
    const error = errText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(error).toContain("placeholder {slot} has no value in steps.up[0].command");
    expect(existsSync(join(expectedWorktree(repo, "demo"), "leak.txt"))).toBe(false);
    expect(existsSync(join(repo.main, ".nonllis", "tasks", "12-10-demo"))).toBe(true);
  });

  it("create:\"hook\" 配置维持原行为：分支不会被 nonllis 删除", async () => {
    const repo = makeRepo();
    writeConfig(repo.main, {
      ...DEFAULT_CONFIG,
      create: "hook",
      hooks: { up: { command: ["bash", "-c", "git worktree add -b feat/$1 ../repo-wt/$1 main", "--", "{slug}"] } },
    });
    makeTask(repo.main, "12-10-demo");
    okText(await runWorktreeAction({ action: "up", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    const wt = expectedWorktree(repo, "demo");
    writeFileSync(join(wt, "feature.txt"), "hello\n", "utf8");
    await gitOk(repo, wt, ["add", "-A"]);
    await gitOk(repo, wt, ["commit", "-q", "-m", "feat: demo"]);
    okText(await runWorktreeAction({ action: "merge", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    archiveInMain(repo, "12-10-demo");
    const text = okText(await runWorktreeAction({ action: "down", task: "12-10-demo" }, wsFor(repo.main), repo.exec));
    expect(text).toContain("Branch: feat/demo still exists (not deleted by nonllis)");
    expect((await git(repo, repo.main, ["rev-parse", "--verify", "feat/demo"])).code).toBe(0);
  });
});
