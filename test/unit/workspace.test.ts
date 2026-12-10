/**
 * workspace.ts 的单测（任务 12-10-worktree-p0p1 的 design.md §8）：
 * porcelain 解析、双根解析的降级矩阵、sessionKey 净化、checkout 展示路径。
 * exec 全部用假函数注入，不碰真 git。
 */

import { afterEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  checkoutRelPath,
  fallbackWorkspace,
  parseWorktreeList,
  relativeCheckout,
  repoName,
  repoLevelActionError,
  resolveWorkspace,
  sanitizeSessionKey,
} from "../../extensions/nonllis/workspace.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

function makeDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `nonllis-test-ws-${prefix}-`)));
  cleanedDirs.push(dir);
  return resolve(dir);
}

/** 按 porcelain 文本回应的假 git；其余命令一律失败。 */
function porcelainExec(stdout: string, code = 0): ExecFn {
  return async (_command, args) => {
    if (args[0] === "worktree" && args[1] === "list") {
      return { stdout, stderr: "", code, killed: false };
    }
    return { stdout: "", stderr: "unexpected command", code: 128, killed: false };
  };
}

describe("parseWorktreeList", () => {
  it("单 worktree：main = 首条，branch 去掉 refs/heads/", () => {
    const parsed = parseWorktreeList(
      ["worktree /repo", "HEAD abc123", "branch refs/heads/main", ""].join("\n"),
    );
    expect(parsed.main).toBe("/repo");
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0]).toEqual({ path: "/repo", head: "abc123", branch: "main", detached: false, bare: false });
  });

  it("多 worktree：main 恒为首条，linked worktree 依次在后", () => {
    const parsed = parseWorktreeList(
      [
        "worktree /repo",
        "HEAD aaa",
        "branch refs/heads/main",
        "",
        "worktree /repo-wt/x",
        "HEAD bbb",
        "branch refs/heads/feat/x",
        "",
        "worktree /repo-wt/y",
        "HEAD ccc",
        "detached",
        "",
      ].join("\n"),
    );
    expect(parsed.main).toBe("/repo");
    expect(parsed.entries.map((e) => e.path)).toEqual(["/repo", "/repo-wt/x", "/repo-wt/y"]);
    expect(parsed.entries[1].branch).toBe("feat/x");
    expect(parsed.entries[2]).toMatchObject({ branch: null, detached: true });
  });

  it("locked / prunable 等附加行被忽略（不污染 branch/head）", () => {
    const parsed = parseWorktreeList(
      [
        "worktree /repo",
        "HEAD aaa",
        "branch refs/heads/main",
        "locked",
        "",
      ].join("\n"),
    );
    expect(parsed.entries[0]).toMatchObject({ path: "/repo", branch: "main", detached: false });
  });

  it("bare 标签：解析为 bare 条目", () => {
    const parsed = parseWorktreeList("worktree /repo.git\nbare\n\nworktree /repo-wt\nHEAD aaa\nbranch refs/heads/main\n\n");
    expect(parsed.entries[0].bare).toBe(true);
    expect(parsed.entries[1].bare).toBe(false);
  });

  it("空输出 / 垃圾输出 → main=null、entries=[]", () => {
    expect(parseWorktreeList("")).toEqual({ main: null, entries: [] });
    expect(parseWorktreeList("\n\n").entries).toEqual([]);
    expect(parseWorktreeList("garbage without worktree line").entries).toEqual([]);
  });
});

describe("resolveWorkspace", () => {
  it("主 checkout：repoRoot = checkoutRoot，isWorktree=false", async () => {
    const main = makeDir("main");
    const ws = await resolveWorkspace(
      porcelainExec(`worktree ${main}\nHEAD aaa\nbranch refs/heads/main\n\n`),
      main,
      "s1",
    );
    expect(ws.repoRoot).toBe(main);
    expect(ws.checkoutRoot).toBe(main);
    expect(ws.isWorktree).toBe(false);
    expect(ws.sessionKey).toBe("s1");
  });

  it("linked worktree：repoRoot = 主工作树，isWorktree=true", async () => {
    const main = makeDir("main");
    const wt = makeDir("wt");
    const ws = await resolveWorkspace(
      porcelainExec(
        `worktree ${main}\nHEAD aaa\nbranch refs/heads/main\n\nworktree ${wt}\nHEAD bbb\nbranch refs/heads/feat/x\n\n`,
      ),
      wt,
      "s2",
    );
    expect(ws.repoRoot).toBe(main);
    expect(ws.checkoutRoot).toBe(wt);
    expect(ws.isWorktree).toBe(true);
    expect(checkoutRelPath(ws)).toBe(relativeCheckout(main, wt));
    expect(repoName(ws)).toBe(main.split("/").pop());
  });

  it("非 git（code 128）→ 单根降级，不抛异常", async () => {
    const root = makeDir("nongit");
    const ws = await resolveWorkspace(porcelainExec("", 128), root, "s3");
    expect(ws).toMatchObject({ checkoutRoot: root, repoRoot: root, isWorktree: false });
  });

  it("exec 抛异常 → 单根降级", async () => {
    const root = makeDir("throw");
    const throwing: ExecFn = async () => {
      throw new Error("git missing");
    };
    const ws = await resolveWorkspace(throwing, root, "s4");
    expect(ws).toMatchObject({ repoRoot: root, isWorktree: false });
  });

  it("porcelain 首条指向已 prune 的路径 → 单根降级（不拿残留当 repoRoot）", async () => {
    const root = makeDir("pruned");
    const ws = await resolveWorkspace(
      porcelainExec(`worktree /definitely/not/exists\nHEAD aaa\nbranch refs/heads/main\n\n`),
      root,
      "s5",
    );
    expect(ws).toMatchObject({ repoRoot: root, isWorktree: false });
  });

  it("porcelain 为空 → 单根降级", async () => {
    const root = makeDir("empty");
    const ws = await resolveWorkspace(porcelainExec(""), root, "s6");
    expect(ws).toMatchObject({ repoRoot: root, isWorktree: false });
  });

  it("裸仓（首条 bare）→ 单根降级，不把裸仓当主工作树", async () => {
    const bareDir = makeDir("bare");
    const linked = makeDir("bare-wt");
    const ws = await resolveWorkspace(
      porcelainExec(`worktree ${bareDir}\nbare\n\nworktree ${linked}\nHEAD aaa\nbranch refs/heads/main\n\n`),
      linked,
      "s7",
    );
    expect(ws).toMatchObject({ checkoutRoot: linked, repoRoot: linked, isWorktree: false });
  });
});

describe("sanitizeSessionKey", () => {
  it("uuid 原样保留；非法字符折叠为 _；空/点段落 default", () => {
    expect(sanitizeSessionKey("01a2-3b4c_5D.6")).toBe("01a2-3b4c_5D.6");
    expect(sanitizeSessionKey("a/b:c d")).toBe("a_b_c_d");
    expect(sanitizeSessionKey("")).toBe("default");
    expect(sanitizeSessionKey("   ")).toBe("default");
    expect(sanitizeSessionKey(".")).toBe("default");
    expect(sanitizeSessionKey("..")).toBe("default");
    expect(sanitizeSessionKey(null)).toBe("default");
    expect(sanitizeSessionKey(undefined)).toBe("default");
    expect(sanitizeSessionKey("x".repeat(200)).length).toBe(80);
  });
});

describe("fallbackWorkspace", () => {
  it("单根视图：两根相等、isWorktree=false、sessionKey 已净化", () => {
    const root = makeDir("fb");
    const ws = fallbackWorkspace(root, "a b");
    expect(ws).toMatchObject({ checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "a_b" });
    expect(checkoutRelPath(ws)).toBe(".");
  });
});

describe("repoLevelActionError（R4 文案契约）", () => {
  /** 假 git：porcelain + rev-parse（分支）+ ls-files（任务目录是否已提交）。 */
  function guardExec(
    main: string,
    wt: string,
    options: { branch?: string | null; committed?: boolean } = {},
  ): ExecFn {
    return async (_command, args) => {
      if (args[0] === "worktree") {
        return {
          stdout: `worktree ${main}\nHEAD a\nbranch refs/heads/main\n\nworktree ${wt}\nHEAD b\nbranch refs/heads/feat/x\n\n`,
          stderr: "",
          code: 0,
          killed: false,
        };
      }
      if (args[0] === "rev-parse") {
        return { stdout: `${options.branch ?? "feat/x"}\n`, stderr: "", code: 0, killed: false };
      }
      if (args[0] === "ls-files") {
        return { stdout: "", stderr: "", code: options.committed === true ? 0 : 1, killed: false };
      }
      return { stdout: "", stderr: "", code: 128, killed: false };
    };
  }

  it("archive：含当前分支、主 checkout 绝对路径与「先提交再合流」条件行", async () => {
    const main = makeDir("main");
    const wt = makeDir("wt");
    const exec = guardExec(main, wt, { committed: false });
    const ws = await resolveWorkspace(exec, wt, "s");
    const text = await repoLevelActionError(exec, ws, "archive", "12-10-x");
    expect(text).toContain("repo-level action");
    expect(text).toContain("(feat/x)");
    expect(text).toContain(main);
    expect(text).toContain("not committed on this branch yet");
  });

  it("archive：任务目录已提交时不出现「not committed」", async () => {
    const main = makeDir("main");
    const wt = makeDir("wt");
    const exec = guardExec(main, wt, { committed: true });
    const ws = await resolveWorkspace(exec, wt, "s");
    const text = await repoLevelActionError(exec, ws, "archive", "12-10-x");
    expect(text).toContain("is committed on this branch");
    expect(text).not.toContain("not committed");
  });

  it("detached HEAD：rev-parse 返回 HEAD → 文案写 detached HEAD", async () => {
    const main = makeDir("main");
    const wt = makeDir("wt");
    const exec = guardExec(main, wt, { branch: "HEAD" });
    const ws = await resolveWorkspace(exec, wt, "s");
    const text = await repoLevelActionError(exec, ws, "archive", "12-10-x");
    expect(text).toContain("(detached HEAD)");
  });

  it("journal：含当前分支与主 checkout 路径（/nonllis-journal 入口）", async () => {
    const main = makeDir("main");
    const wt = makeDir("wt");
    const exec = guardExec(main, wt, { branch: "feat/j" });
    const ws = await resolveWorkspace(exec, wt, "s");
    const text = await repoLevelActionError(exec, ws, "journal", "12-10-x");
    expect(text).toContain("(feat/j)");
    expect(text).toContain(main);
    expect(text).toContain("/nonllis-journal");
  });
});

describe("monorepo：.nonllis 在仓库子目录 → 不是 worktree", () => {
  it("checkoutRoot 不在 porcelain 列表里 → 降级单根", async () => {
    const repo = makeDir("mono");
    const sub = join(repo, "packages", "app");
    mkdirSync(sub, { recursive: true });
    const ws = await resolveWorkspace(
      porcelainExec(`worktree ${repo}\nHEAD a\nbranch refs/heads/main\n\nworktree ${join(repo, "-wt")}\nHEAD b\nbranch refs/heads/feat/x\n\n`),
      sub,
      "s",
    );
    expect(ws.isWorktree).toBe(false);
    expect(ws.repoRoot).toBe(ws.checkoutRoot);
  });
});

// ---------------------------------------------------------------------------
// 真 git 仓的端到端（AC1：git init + git worktree add → 双根解析正确）
// ---------------------------------------------------------------------------

/** 把子进程 git 适配成 ExecFn（失败返回 code，不抛）。 */
function realExec(): ExecFn {
  return async (command, args, options) => {
    try {
      const stdout = execFileSync(command, args, {
        cwd: options?.cwd,
        encoding: "utf8",
        timeout: options?.timeout,
      });
      return { stdout, stderr: "", code: 0, killed: false };
    } catch (error) {
      const status = (error as { status?: number }).status ?? 1;
      return { stdout: "", stderr: String(error), code: status, killed: false };
    }
  };
}

const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;

describe.skipIf(!GIT_AVAILABLE)("真 git：双根解析", () => {
  it("git init + git worktree add → worktree 侧 repoRoot 指向主工作树", async () => {
    const main = makeDir("realmain");
    const exec = realExec();
    expect((await exec("git", ["init", "-q"], { cwd: main })).code).toBe(0);
    expect(
      (await exec("git", ["-c", "user.email=a@b.c", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: main })).code,
    ).toBe(0);

    const wt = makeDir("realwt");
    expect((await exec("git", ["worktree", "add", "-q", "-b", "feat/x", wt, "HEAD"], { cwd: main })).code).toBe(0);

    const mainWs = await resolveWorkspace(exec, main, "s-main");
    expect(mainWs.isWorktree).toBe(false);
    expect(resolve(mainWs.repoRoot)).toBe(resolve(main));

    const wtWs = await resolveWorkspace(exec, wt, "s-wt");
    expect(wtWs.isWorktree).toBe(true);
    expect(resolve(wtWs.repoRoot)).toBe(resolve(main));
    expect(resolve(wtWs.checkoutRoot)).toBe(resolve(wt));
  });
});
