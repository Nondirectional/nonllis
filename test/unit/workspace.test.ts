/**
 * workspace.ts 的单测（任务 12-10-worktree-p0p1 的 design.md §8）：
 * porcelain 解析、双根解析的降级矩阵、sessionKey 净化、checkout 展示路径。
 * exec 全部用假函数注入，不碰真 git。
 */

import { afterEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  checkoutRelPath,
  fallbackWorkspace,
  parseWorktreeList,
  relativeCheckout,
  repoName,
  repoLevelActionError,
  repoViewsFor,
  resolveLine,
  resolvePolyWorkspace,
  resolveWorkspace,
  sanitizeSessionKey,
  worktreeListOf,
} from "../../extensions/nonllis/workspace.ts";
import { executeTool } from "../../extensions/nonllis/tools.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";
import type { RepoView } from "../../extensions/nonllis/workspace.ts";
import type { ReposConfig } from "../../extensions/nonllis/repos-config.ts";
import { makePolyrepo } from "../fixtures/polyrepo.ts";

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
        const branch = options.branch ?? "feat/x";
        return { stdout: branch === "HEAD" ? "HEAD\n" : `refs/heads/${branch}\n`, stderr: "", code: 0, killed: false };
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

    const makeTask = (root: string, name: string) => {
      const dir = join(root, ".nonllis/tasks", name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "task.json"), JSON.stringify({ name, title: name, status: "planning" }));
      writeFileSync(join(dir, "prd.md"), "# Test");
    };
    const sub = join(main, "packages/app");
    mkdirSync(join(sub, ".nonllis"), { recursive: true });
    makeTask(main, "12-24-outer");
    makeTask(wt, "12-24-linked");
    const inspect = async (cwd: string, name?: string) => executeTool("nonllis_task", { action: "status", name }, {
      ws: await resolveWorkspace(exec, cwd, "reader"), exec, cwd, packageRoot: process.cwd(),
      capabilities: { host: "codex", workflow: "off", delegation: "review" },
    });
    expect((await inspect(sub, "12-24-outer")).ok).toBe(false);
    const summary = await inspect(sub);
    expect(summary.ok).toBe(true);
    expect(JSON.stringify(summary)).not.toMatch(/12-24-outer|12-24-linked/);
    makeTask(sub, "12-24-outer");
    const local = await inspect(sub, "12-24-outer");
    expect(local.ok && local.text).toContain("Code paths: " + sub);
    const prd = ".nonllis/tasks/12-24-outer/prd.md";
    rmSync(join(sub, prd));
    symlinkSync(join(main, prd), join(sub, prd));
    expect((await inspect(sub, "12-24-outer")).ok).toBe(false);
    const linked = await inspect(main, "12-24-linked");
    expect(linked.ok && linked.text).toContain("Code paths: " + wt);
    // Git 仍登记该目录，但磁盘上的检出已经换成另一仓库。
    rmSync(wt, { recursive: true });
    makeTask(wt, "12-24-foreign");
    expect((await exec("git", ["init", "-q"], { cwd: wt })).code).toBe(0);
    expect((await inspect(main, "12-24-foreign")).ok).toBe(false);
    expect(JSON.stringify(await inspect(main))).not.toContain("12-24-foreign");
  });
});

// ---------------------------------------------------------------------------
// polyrepo：Workspace 新字段（任务 12-11-polyrepo-support）
// ---------------------------------------------------------------------------

describe("polyrepo：Workspace", () => {
  /** 纯函数用的假纪律根：只建目录，不碰 git。 */
  function fakeRoot(): string {
    return makeDir("poly");
  }

  /** 造一个只含 dir / env / repos 的 LinesConfig（字段形状照 repos-config.ts 的契约）。 */
  function linesCfg(dir: string, env?: string, ids: string[] = ["backend", "frontend"]) {
    return {
      dir,
      ...(env !== undefined ? { env } : {}),
      repos: ids.map((id) => ({ id, path: id })),
    };
  }

  describe("resolveLine（纯函数）", () => {
    it("lines 未配置 → 无线 none，不看 env 也不看 cwd", () => {
      const root = fakeRoot();
      expect(resolveLine(root, root, undefined, { NONLLIS_LINE: "hy" })).toEqual({
        line: null,
        source: "none",
      });
    });

    it("env 命中存在的线目录 → source env", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy"), { recursive: true });
      expect(resolveLine(root, root, linesCfg("lines", "NONLLIS_LINE"), { NONLLIS_LINE: "hy" })).toEqual({
        line: "hy",
        source: "env",
      });
    });

    it("env 含 '../x' / 'a/b' / '.'：目录存在也必须被白名单拦下 → line null + warning", () => {
      const root = fakeRoot();
      // 制造「目录确实存在」的假象：没有白名单时这些值都会混进 line 并拼进 tasks/lines/<line>/。
      mkdirSync(join(root, "x"), { recursive: true });
      mkdirSync(join(root, "lines", "a", "b"), { recursive: true });
      mkdirSync(join(root, "lines"), { recursive: true });
      const lines = linesCfg("lines", "MY_LINE");
      for (const value of ["../x", "a/b", "."]) {
        const result = resolveLine(root, root, lines, { MY_LINE: value });
        expect(result.line).toBeNull();
        expect(result.source).toBe("none");
        expect(result.warning).toContain(`MY_LINE=${value}`);
      }
    });

    it("env 值带尾随空格 'hy ' → trim 后拿到 hy（合法且目录存在）", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy"), { recursive: true });
      expect(resolveLine(root, root, linesCfg("lines", "NONLLIS_LINE"), { NONLLIS_LINE: "hy " })).toEqual({
        line: "hy",
        source: "env",
      });
    });

    it("env 指错目录 → line null + warning，且即使 cwd 在别的线里也不回退", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy"), { recursive: true });
      const cwd = join(root, "lines", "hy", "backend");
      mkdirSync(cwd, { recursive: true });
      const result = resolveLine(root, cwd, linesCfg("lines", "MY_LINE"), { MY_LINE: "nope" });
      expect(result.line).toBeNull();
      expect(result.source).toBe("none");
      // warning 里的变量名用 lines.env 的实际值，不是硬编码 NONLLIS_LINE
      expect(result.warning).toContain("MY_LINE=nope");
      expect(result.warning).toContain("is not a line directory under lines/");
    });

    it("cwd 在 lines/hy/backend → hy；cwd 恰为 lines/hy → hy", () => {
      const root = fakeRoot();
      const hy = join(root, "lines", "hy");
      const backend = join(hy, "backend");
      mkdirSync(backend, { recursive: true });
      const lines = linesCfg("lines");
      expect(resolveLine(root, backend, lines, {})).toEqual({ line: "hy", source: "cwd" });
      expect(resolveLine(root, hy, lines, {})).toEqual({ line: "hy", source: "cwd" });
    });

    it("cwd 在纪律根本身 / 纪律根之外 → 无线", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy"), { recursive: true });
      const outside = makeDir("outside");
      const lines = linesCfg("lines");
      expect(resolveLine(root, root, lines, {})).toEqual({ line: null, source: "none" });
      expect(resolveLine(root, outside, lines, {})).toEqual({ line: null, source: "none" });
    });

    it("穿越路径 lines/../x 与非法线名 lines/.git → 无线", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy"), { recursive: true });
      mkdirSync(join(root, "x"), { recursive: true });
      mkdirSync(join(root, "lines", ".git"), { recursive: true });
      const lines = linesCfg("lines");
      expect(resolveLine(root, resolve(root, "lines", "..", "x"), lines, {})).toEqual({
        line: null,
        source: "none",
      });
      expect(resolveLine(root, join(root, "lines", ".git"), lines, {})).toEqual({
        line: null,
        source: "none",
      });
    });

    it("lines.env 未配置时，env 里的 NONLLIS_LINE 不生效", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy"), { recursive: true });
      expect(resolveLine(root, root, linesCfg("lines"), { NONLLIS_LINE: "hy" })).toEqual({
        line: null,
        source: "none",
      });
    });
  });

  describe("repoViewsFor（纯函数）", () => {
    it("无线：每仓根 = root/path，rel 正确，label 回填", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "backend"), { recursive: true });
      mkdirSync(join(root, "frontend"), { recursive: true });
      const config: ReposConfig = {
        root: ".",
        repos: [
          { id: "backend", path: "backend", label: "后端" },
          { id: "frontend", path: "frontend", label: "前端" },
        ],
      };
      const views: RepoView[] = repoViewsFor(root, config, null);
      expect(views).toEqual([
        { id: "backend", label: "后端", path: "backend", root: resolve(root, "backend"), rel: "backend", fallback: false },
        { id: "frontend", label: "前端", path: "frontend", root: resolve(root, "frontend"), rel: "frontend", fallback: false },
      ]);
    });

    it("config.root 非 '.'：path 是相对纪律根的路径（含 root 前缀）", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "packages", "backend"), { recursive: true });
      const config: ReposConfig = {
        root: "packages",
        repos: [{ id: "backend", path: "backend", label: "后端" }],
      };
      const views = repoViewsFor(root, config, null);
      expect(views[0].path).toBe("packages/backend");
      expect(views[0].root).toBe(resolve(root, "packages", "backend"));
    });

    it("有线且线目录存在：根在线目录下，fallback 全 false", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy", "backend"), { recursive: true });
      mkdirSync(join(root, "lines", "hy", "frontend"), { recursive: true });
      const config: ReposConfig = {
        root: ".",
        repos: [
          { id: "backend", path: "backend", label: "后端" },
          { id: "frontend", path: "frontend", label: "前端" },
        ],
        lines: linesCfg("lines"),
      };
      const views = repoViewsFor(root, config, "hy");
      expect(views.map((v) => v.root)).toEqual([
        resolve(root, "lines", "hy", "backend"),
        resolve(root, "lines", "hy", "frontend"),
      ]);
      expect(views.map((v) => v.fallback)).toEqual([false, false]);
      expect(views[0].rel).toBe("lines/hy/backend");
    });

    it("有线但线目录缺失：回退主检出 + fallback:true", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "backend"), { recursive: true });
      const config: ReposConfig = {
        root: ".",
        repos: [{ id: "backend", path: "backend", label: "后端" }],
        lines: linesCfg("lines", undefined, ["backend"]),
      };
      expect(repoViewsFor(root, config, "yt")).toEqual([
        { id: "backend", label: "后端", path: "backend", root: resolve(root, "backend"), rel: "backend", fallback: true },
      ]);
    });

    it("lines.repos 不含某仓：该仓用主检出且 fallback:false", () => {
      const root = fakeRoot();
      mkdirSync(join(root, "lines", "hy", "backend"), { recursive: true });
      mkdirSync(join(root, "frontend"), { recursive: true });
      const config: ReposConfig = {
        root: ".",
        repos: [
          { id: "backend", path: "backend", label: "后端" },
          { id: "frontend", path: "frontend", label: "前端" },
        ],
        lines: linesCfg("lines", undefined, ["backend"]),
      };
      const views = repoViewsFor(root, config, "hy");
      expect(views[1]).toEqual({
        id: "frontend",
        label: "前端",
        path: "frontend",
        root: resolve(root, "frontend"),
        rel: "frontend",
        fallback: false,
      });
    });
  });

  describe.skipIf(!GIT_AVAILABLE)("resolvePolyWorkspace（真 git）", () => {
    /** 每条用例独立建夹具并注册清理（afterEach 统一递归删，失败也清理）。 */
    function withFixture(
      opts: { withReposJson?: boolean } | undefined,
      fn: (fx: ReturnType<typeof makePolyrepo>) => Promise<void>,
    ): Promise<void> {
      const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-poly-"));
      cleanedDirs.push(tmp);
      const fx = makePolyrepo(tmp, opts);
      return fn(fx);
    }

    it("回归锚点：无 manifest 时只比 resolveWorkspace 多 cwd 键", async () => {
      await withFixture({ withReposJson: false }, async (fx) => {
        const exec = fx.exec;
        const base = await resolveWorkspace(exec, fx.platform, "s");
        const poly = await resolvePolyWorkspace(exec, fx.platform, fx.platform, "s", {});
        // Object.keys 差集恰好是 ["cwd"]：既有 4 字段一个不多不少。
        const extra = Object.keys(poly).filter((k) => !(k in base));
        const missing = Object.keys(base).filter((k) => !(k in poly));
        expect(extra).toEqual(["cwd"]);
        expect(missing).toEqual([]);
        expect(poly.cwd).toBe(realpathSync(fx.platform));
        // 必须显式 delete 掉 cwd：toEqual 忽略 undefined 属性，原来的 {...poly, cwd: undefined}
        // 即使 poly 多出一堆字段也恒等，等于没断言。
        const stripped = { ...poly };
        delete stripped.cwd;
        expect(stripped).toEqual(base);
      });
    });

    it("cwd 在 lines/hy/backend → line hy / cwd，repos 两仓都非 fallback", async () => {
      await withFixture(undefined, async (fx) => {
        const cwd = fx.lineRepo("hy", "backend");
        const ws = await resolvePolyWorkspace(fx.exec, fx.platform, cwd, "s", {});
        expect(ws.line).toBe("hy");
        expect(ws.lineSource).toBe("cwd");
        expect(ws.repos).toHaveLength(2);
        expect(ws.repos![0].root).toBe(realpathSync(fx.lineRepo("hy", "backend")));
        expect(ws.repos!.every((r) => !r.fallback)).toBe(true);
      });
    });

    it("cwd 在纪律根 → 无线，repos 指向主检出", async () => {
      await withFixture(undefined, async (fx) => {
        const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "s", {});
        expect(ws.line).toBeNull();
        expect(ws.lineSource).toBe("none");
        expect(ws.repos).toHaveLength(2);
        expect(ws.repos![0].root).toBe(realpathSync(fx.backend));
        expect(ws.repos![1].root).toBe(realpathSync(fx.frontend));
      });
    });

    it("NONLLIS_LINE=yt + cwd 在 hy 线 → line yt / env，repos 指向 yt", async () => {
      await withFixture(undefined, async (fx) => {
        const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.lineRepo("hy", "backend"), "s", {
          NONLLIS_LINE: "yt",
        });
        expect(ws.line).toBe("yt");
        expect(ws.lineSource).toBe("env");
        expect(ws.repos![0].root).toBe(realpathSync(fx.lineRepo("yt", "backend")));
      });
    });

    it("NONLLIS_LINE=nope → line null + lineWarning 含 is not a line directory，configError 未设", async () => {
      await withFixture(undefined, async (fx) => {
        const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "s", { NONLLIS_LINE: "nope" });
        expect(ws.line).toBeNull();
        expect(ws.lineSource).toBe("none");
        expect(ws.lineWarning).toContain("is not a line directory");
        expect(ws.configError).toBeUndefined();
      });
    });

    it("非法 manifest（repos: []）→ repos undefined + configError 含 non-empty array，lineWarning 未设", async () => {
      await withFixture(undefined, async (fx) => {
        fx.writeReposJson({ repos: [] });
        const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "s", {});
        expect(ws.repos).toBeUndefined();
        expect(ws.configError).toContain("non-empty array");
        expect(ws.lineWarning).toBeUndefined();
      });
    });

    it("稳定性：同一 fixture 连续两次解析结果 toEqual", async () => {
      await withFixture(undefined, async (fx) => {
        const cwd = fx.lineRepo("hy", "backend");
        const a = await resolvePolyWorkspace(fx.exec, fx.platform, cwd, "s", {});
        const b = await resolvePolyWorkspace(fx.exec, fx.platform, cwd, "s", {});
        expect(a).toEqual(b);
      });
    });

    it("worktreeListOf：按成员仓根查询 / 非 git 目录返回空数组", async () => {
      await withFixture(undefined, async (fx) => {
        // backend 主检出有 hy / yt 两条 linked worktree → 共 3 条记录
        const entries = await worktreeListOf(fx.exec, fx.backend);
        expect(entries).toHaveLength(3);
        expect(entries[0].path).toBe(realpathSync(fx.backend));
        // 纪律根仓只挂自己（成员仓被 .gitignore 忽略），但仍能正常列出
        const rootEntries = await worktreeListOf(fx.exec, fx.platform);
        expect(rootEntries.length).toBeGreaterThanOrEqual(1);
        // 临时目录里的空子目录（非 git）→ 降级空数组，不抛
        const nonGit = join(fx.tmp, "not-a-repo");
        mkdirSync(nonGit);
        expect(await worktreeListOf(fx.exec, nonGit)).toEqual([]);
      });
    });
  });
});
