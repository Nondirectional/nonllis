/**
 * index.ts 的单测：导出的纯函数 findRoot（review M5）、ExecFn 适配器 makeExecFn 与
 * nonllis_init / nonllis_journal 工具的 execute（12-11-fix-exec-cwd-override）。
 * 工具定义在入口闭包内，统一用最小 mock 的 ExtensionAPI 触发 session_start 后从
 * registerTool 里取出工具对象直调 execute；不依赖 pi 运行时。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { isolatedOmpHome } from "../fixtures/omp.ts";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import nonllisExtension, { collectInjectionExtras, findRoot, makeExecFn } from "../../extensions/nonllis/index.ts";
import { writeWorktreeState } from "../../extensions/nonllis/provision.ts";
import { branch, dirtyCount } from "../../extensions/nonllis/git.ts";
import { worktreeListOf } from "../../extensions/nonllis/workspace.ts";
import { makePolyrepo } from "../fixtures/polyrepo.ts";

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 建一个临时工作目录，返回它与其父目录路径。 */
function makeWorkDir(): { dir: string; parent: string } {
  const parent = join(tmpdir(), `nonllis-test-findroot-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const dir = join(parent, "project", "sub", "pkg");
  mkdirSync(dir, { recursive: true });
  cleanedDirs.push(parent);
  return { dir, parent };
}

describe("findRoot（review M5）", () => {
  it("任何一级都没有 .nonllis/ → null", () => {
    const { dir } = makeWorkDir();
    expect(findRoot(dir)).toBeNull();
  });

  it("当前目录有 .nonllis/ → 当前目录", () => {
    const { dir } = makeWorkDir();
    mkdirSync(join(dir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(dir);
  });

  it("父目录有 .nonllis/ → 父目录（向上查找）", () => {
    const { dir, parent } = makeWorkDir();
    // .nonllis 放在 project/（dir 的祖父级）
    const projectDir = join(parent, "project");
    mkdirSync(join(projectDir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(projectDir);
  });

  it(".nonllis 是普通文件 → 不算数，继续向上；一路都没有 → null（M5）", () => {
    const { dir } = makeWorkDir();
    // 当前目录的 .nonllis 是文件（误创建的残留）
    writeFileSync(join(dir, ".nonllis"), "oops", "utf8");
    // 文件不算 root，继续向上也没有 → null
    expect(findRoot(dir)).toBeNull();

    // 父目录补上真正的 .nonllis/ 目录 → 跳过文件找到它
    const projectDir = join(dir, "..", "..");
    mkdirSync(join(projectDir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(projectDir);
  });
});

// ---- nonllis_init 的 repos / lines 参数（12-11-polyrepo-p2-init Step 2.1b）----
//
// 工具定义在入口闭包内、不导出，但 nonllis_init 在 session_start 里被无条件注册，
// 且它的 execute 以 ctx.cwd 为项目根、不依赖闭包里的 workspace 状态——所以用一个
// 最小 mock 的 ExtensionAPI 触发 session_start（临时目录没有 .nonllis → root = null，
// 只注册这一个工具，也不会碰 sessionManager / pi.exec），从 registerTool 里取出
// 工具对象后直接调 execute，空临时目录即可跑通全流程（repos.json 校验不要求
// 成员仓目录真实存在，见 repos-config.ts 的 validateReposConfig 注释）。

/** 最小 mock pi：收集注册的工具与事件 handler，其余注册方法全是空操作。 */
function makeMockPi(): { pi: ExtensionAPI; tools: any[]; handlers: Record<string, any> } {
  const tools: any[] = [];
  const handlers: Record<string, any> = {};
  const pi = {
    on: (event: string, handler: any) => {
      handlers[event] = handler;
    },
    registerTool: (tool: any) => tools.push(tool),
    registerCommand: () => {},
    registerFlag: () => {},
    registerShortcut: () => {},
  } as unknown as ExtensionAPI;
  return { pi, tools, handlers };
}

/** 在临时目录上触发 session_start，取出 nonllis_init 工具对象。 */
async function getInitTool(dir: string): Promise<any> {
  const { pi, tools, handlers } = makeMockPi();
  nonllisExtension(pi);
  await handlers["session_start"]({}, { cwd: dir });
  return tools.find((t) => t.name === "nonllis_init");
}

/** 直调 nonllis_init 的 execute：signal 用一次性 AbortController，ctx 只带 cwd。 */
async function callInit(dir: string, params: unknown): Promise<any> {
  const tool = await getInitTool(dir);
  return tool.execute("test", params, new AbortController().signal, undefined, { cwd: dir });
}

describe("nonllis_init 的 repos / lines 参数（polyrepo Step 2.1b）", () => {
  it("传 repos（两仓）+ lines → 追加 Repos 行，且 .nonllis/repos.json 落盘", async () => {
    const { dir } = makeWorkDir();
    const result = await callInit(dir, {
      repos: [
        { id: "backend", path: "backend" },
        { id: "frontend", path: "frontend" },
      ],
      lines: { dir: "lines", env: "NONLLIS_LINE" },
    });
    expect(result.isError).toBeUndefined();
    // 新行只追加一行：n = 成员仓数，lines 存在时带线目录段（design.md §4）
    expect(result.content[0].text).toContain("Repos: .nonllis/repos.json — 2 repo(s), lines under lines");
    expect(existsSync(join(dir, ".nonllis", "repos.json"))).toBe(true);
  });

  it("不传 repos/lines → 不含 Repos: 行（单仓返回文本回归锚点）", async () => {
    const { dir } = makeWorkDir();
    const result = await callInit(dir, {});
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text as string;
    expect(text).not.toContain("Repos:");
    // 既有返回形态没变：AGENTS.md 行 + 自动激活提示收尾
    expect(text).toContain("AGENTS.md: created");
    expect(text.trimEnd().endsWith("no /reload needed.")).toBe(true);
  });

  it("传 lines 不传 repos → 参数层 isError，不进 runInit（骨架也没建）", async () => {
    const { dir } = makeWorkDir();
    const result = await callInit(dir, { lines: { dir: "lines" } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("`lines` requires `repos`");
    // 拦截发生在 runInit 之前：磁盘一个字节都没动
    expect(existsSync(join(dir, ".nonllis"))).toBe(false);
  });
});

// ---- ExecFn 适配器 makeExecFn（12-11-fix-exec-cwd-override R3①）----
//
// 契约：per-call cwd 优先，没传才回落会话 cwd；timeout / signal 原样透传。
// 这三条就是 bug 的反面——旧实现 `{ ...opts, cwd }` 在第 ① 条上必红。

describe("makeExecFn（ExecFn 适配器）", () => {
  /** 假 piExec：只记录收到的 options，返回空结果。 */
  function recordingPiExec() {
    const calls: { command: string; args: string[]; options: any }[] = [];
    const piExec = (command: string, args: string[], options: any) => {
      calls.push({ command, args, options });
      return Promise.resolve({ stdout: "", stderr: "", code: 0 });
    };
    return { calls, piExec: piExec as unknown as ExtensionAPI["exec"] };
  }

  it("① 调用方传 cwd → 用调用方的，不被会话 cwd 覆盖", async () => {
    const { calls, piExec } = recordingPiExec();
    const exec = makeExecFn(piExec, "/session/root");
    await exec("git", ["show", "-s", "abc"], { cwd: "/session/root/frontend" });
    expect(calls[0].options.cwd).toBe("/session/root/frontend");
  });

  it("② 调用方没传 cwd → 回落会话 cwd", async () => {
    const { calls, piExec } = recordingPiExec();
    const exec = makeExecFn(piExec, "/session/root");
    await exec("git", ["status"]);
    expect(calls[0].options.cwd).toBe("/session/root");
  });

  it("③ timeout / signal 透传，且 undefined 的 cwd 也会被补成会话 cwd", async () => {
    const { calls, piExec } = recordingPiExec();
    const ac = new AbortController();
    const exec = makeExecFn(piExec, "/session/root");
    await exec("git", ["log"], { timeout: 1234, signal: ac.signal });
    expect(calls[0].options).toEqual({ timeout: 1234, signal: ac.signal, cwd: "/session/root" });
  });

  it("真 git：polyrepo 夹具下各成员仓的 branch / dirty / worktree 查询落在各自的仓", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-execfn-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    // 让 frontend 与纪律根明显不同：切分支 + 弄脏
    await fx.git(["checkout", "-q", "-b", "feat-toolbar"], fx.frontend);
    writeFileSync(join(fx.frontend, "wip.txt"), "wip\n", "utf8");

    // 会话开在纪律根；修复前这里的每次查询都被覆盖到 fx.platform。
    // ExecFn 的返回值比 pi 的 ExecResult 少一个必填 truncated：测试里补齐而不是 cast，
    // 让类型系统继续把守适配器的输入输出形状。
    const piExec: ExtensionAPI["exec"] = async (command, args, options) => {
      const r = await fx.exec(command, args, options);
      return { ...r, killed: r.killed ?? false, truncated: false };
    };
    const exec = makeExecFn(piExec, fx.platform);
    expect(await branch(exec, fx.backend)).toBe("main");
    expect(await branch(exec, fx.frontend)).toBe("feat-toolbar");
    expect(await dirtyCount(exec, fx.frontend)).toBe(1);
    expect(await dirtyCount(exec, fx.backend)).toBe(0);
    // frontend 有主检出 + 两条线（hy / yt）= 3 条；修复前查成纪律根自己的 1 条
    expect(await worktreeListOf(exec, fx.frontend)).toHaveLength(3);
  });
});

// ---- nonllis_journal 工具整链路（12-11-fix-exec-cwd-override R3②）----
//
// journal.test.ts 的 polyrepo 用例把 fx.exec 直接喂给 runJournal，绕过了 index.ts 的适配器，
// 所以适配器写反时它们照样全绿。这里走真实链路：session_start → workspace 解析 →
// nonllis_journal.execute → makeExecFn → runJournal，用 mock pi 把 pi.exec 接到夹具的
// 真 exec 上，报错形态与 biohub-platform 实报的逐字一致才算复现。

describe.skipIf(spawnSync("git", ["--version"]).status !== 0)("nonllis_journal 工具：polyrepo 跨仓 oid 经适配器", () => {
  /**
   * mock pi：exec 接到夹具的真 exec，sessionManager 给固定 id。
   * 返回每次 pi.exec 收到的 cwd 列表，便于断言查询确实落到了成员仓。
   */
  function makePi(fx: ReturnType<typeof makePolyrepo>) {
    const tools: any[] = [];
    const handlers: Record<string, any> = {};
    const execCwds: (string | undefined)[] = [];
    const pi = {
      on: (event: string, handler: any) => {
        handlers[event] = handler;
      },
      registerTool: (tool: any) => tools.push(tool),
      registerCommand: () => {},
      registerFlag: () => {},
      registerShortcut: () => {},
      exec: async (command: string, args: string[], options?: { cwd?: string }) => {
        execCwds.push(options?.cwd);
        const r = await fx.exec(command, args, options);
        return { ...r, killed: r.killed ?? false, truncated: false };
      },
    } as unknown as ExtensionAPI;
    return { pi, tools, handlers, execCwds };
  }

  /** journal 骨架（夹具只搭 spec/tasks）。 */
  function writeJournalSkeleton(platform: string): void {
    const dir = join(platform, ".nonllis", "workspace", "non");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "journal-1.md"),
      "# Journal - non (Part 1)\n\n> AI development session journal\n> Started: 2026-12-11\n\n---\n\n",
      "utf8",
    );
    writeFileSync(
      join(dir, "index.md"),
      [
        "# Workspace Index - non", "", "> Journal tracking for AI development sessions.", "", "---", "",
        "## Current Status", "", "<!-- @@@auto:current-status -->",
        "- **Active File**: `journal-1.md`", "- **Total Sessions**: 0", "- **Last Active**: -",
        "<!-- @@@/auto:current-status -->", "", "---", "", "## Active Documents", "",
        "<!-- @@@auto:active-documents -->", "| File | Lines | Status |", "|------|-------|--------|",
        "| `journal-1.md` | ~7 | Active |", "<!-- @@@/auto:active-documents -->", "", "---", "",
        "## Session History", "", "<!-- @@@auto:session-history -->",
        "| # | Date | Title | Commits | Branch |", "|---|------|-------|---------|--------|",
        "<!-- @@@/auto:session-history -->", "", "---", "", "## Notes", "",
        "- Sessions are appended to journal files", "",
      ].join("\n"),
      "utf8",
    );
  }

  /** 在 frontend 造一个真实提交，返回 oid。 */
  async function commitInFrontend(fx: ReturnType<typeof makePolyrepo>): Promise<string> {
    writeFileSync(join(fx.frontend, "toolbar.tsx"), "// toolbar\n", "utf8");
    await fx.git(["add", "-A"], fx.frontend);
    await fx.git(["commit", "-q", "-m", "fix: 工具栏溢出"], fx.frontend);
    return (await fx.exec("git", ["rev-parse", "HEAD"], { cwd: fx.frontend })).stdout.trim();
  }

  /** 走真实链路：session_start（会话 cwd = 纪律根）→ nonllis_journal.execute。 */
  async function journalThroughTool(
    fx: ReturnType<typeof makePolyrepo>,
    sessionCwd: string,
    params: { title: string; summary: string; commits?: string },
  ): Promise<{ result: any; execCwds: (string | undefined)[] }> {
    const { pi, tools, handlers, execCwds } = makePi(fx);
    nonllisExtension(pi);
    await handlers["session_start"]({}, { cwd: sessionCwd, sessionManager: { getSessionId: () => "sess-1" } });
    const tool = tools.find((t) => t.name === "nonllis_journal");
    if (tool === undefined) throw new Error("nonllis_journal not registered (root not found?)");
    const result = await tool.execute("t", params, new AbortController().signal, undefined, { cwd: sessionCwd });
    return { result, execCwds };
  }

  it("omp session_start → journal 查询实际成员仓", async () => {
    isolatedOmpHome();
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-omp-journal-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    writeJournalSkeleton(fx.platform);
    const oid = await commitInFrontend(fx);
    const { pi, tools, handlers, execCwds } = makePi(fx);
    const { install } = await import("../../omp/host.mjs");
    install({ ...pi, getActiveTools: () => [], setActiveTools: () => {} }, tmp, { PI_CODING_AGENT_DIR: tmp });
    const ctx = { cwd: fx.backend, agent: { kind: "main" }, sessionManager: { getSessionId: () => "example" } };
    await handlers.session_start({}, ctx);
    execCwds.length = 0;
    const journal = tools.find(t => t.name === "nonllis_journal");
    const result = await journal.execute("id", { title: "test", summary: "ok", commits: oid }, undefined, undefined, ctx);
    expect(result.content[0].text).toContain("Recorded session 1");
    expect(execCwds).toContain(fx.frontend);
  });

  it("frontend 仓的提交 oid 经工具记录成功，Git Commits 行带 @frontend", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyoid-tool-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    writeJournalSkeleton(fx.platform);
    const oid = await commitInFrontend(fx);

    const { result, execCwds } = await journalThroughTool(fx, fx.platform, { title: "前端修复", summary: "s", commits: oid });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toContain("Recorded session 1");
    // 落盘的证据表：成员仓命中 → 带 @frontend
    const journal = readFileSync(join(fx.platform, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    expect(journal).toContain(`| \`${oid}\` | fix: 工具栏溢出 @frontend |`);
    // 查询确实按 [纪律根, backend, frontend] 的目录落下去（而不是全在纪律根）
    expect(execCwds).toContain(fx.frontend);
    expect(execCwds).toContain(fx.backend);
  });

  it("会话开在成员仓子目录时，backend 的提交同样能解析（cwd 不被会话目录覆盖）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyoid-tool2-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    writeJournalSkeleton(fx.platform);
    writeFileSync(join(fx.backend, "api.go"), "// api\n", "utf8");
    await fx.git(["add", "-A"], fx.backend);
    await fx.git(["commit", "-q", "-m", "feat: 新接口"], fx.backend);
    const oid = (await fx.exec("git", ["rev-parse", "HEAD"], { cwd: fx.backend })).stdout.trim();

    // 会话 cwd 在 frontend 仓内部：修复前所有 git show 都在 frontend 跑，backend 的 oid 查不到
    const { result } = await journalThroughTool(fx, fx.frontend, { title: "后端", summary: "s", commits: oid });
    expect(result.isError).toBeUndefined();
    const journal = readFileSync(join(fx.platform, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    expect(journal).toContain(`| \`${oid}\` | feat: 新接口 @backend |`);
  });

  it("三仓都没有的 oid → 报错列出 ., backend, frontend（文案契约不因修复变化）", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyoid-tool3-"));
    cleanedDirs.push(tmp);
    const fx = makePolyrepo(tmp);
    writeJournalSkeleton(fx.platform);
    const real = await commitInFrontend(fx);
    const fake = `${real.slice(0, 39)}${real.endsWith("0") ? "1" : "0"}`;

    const { result } = await journalThroughTool(fx, fx.platform, { title: "t", summary: "s", commits: fake });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(`Cannot resolve commit ${fake}`);
    expect(result.content[0].text).toContain("in ., backend, frontend");
  });
});

// ---------------------------------------------------------------------------
// 每轮注入的额外输入：worktree 装配状态 + spec 路由
// ---------------------------------------------------------------------------

describe("collectInjectionExtras", () => {
  const realExec = makeExecFn((async (command: string, args: string[], opts?: { cwd?: string }) => {
    try {
      const { execFileSync } = await import("node:child_process");
      const stdout = execFileSync(command, args, { cwd: opts?.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      return { stdout, stderr: "", code: 0, killed: false };
    } catch (error) {
      const err = error as { status?: number; stdout?: string; stderr?: string };
      return { stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? ""), code: typeof err.status === "number" ? err.status : 1, killed: false };
    }
  }) as any, process.cwd());

  /** 临时 git 项目：.nonllis/spec/{worktree,frontend/index}.md + 一个 in_progress 任务 + 会话指针。 */
  function makeProject(): string {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-inject-")));
    cleanedDirs.push(root);
    mkdirSync(join(root, ".nonllis", "spec", "frontend"), { recursive: true });
    mkdirSync(join(root, ".nonllis", "tasks", "12-10-x"), { recursive: true });
    mkdirSync(join(root, ".nonllis", "RUNTIME", "sessions"), { recursive: true });
    writeFileSync(
      join(root, ".nonllis", "spec", "worktree.md"),
      "---\napplies-to:\n  - extensions/nonllis/worktree.ts\nread-when: r\nmax-lines: 10\n---\n# w\n",
      "utf8",
    );
    writeFileSync(
      join(root, ".nonllis", "spec", "frontend", "index.md"),
      "---\napplies-to:\n  - frontend/src\nread-when: r\nmax-lines: 10\n---\n# f\n",
      "utf8",
    );
    writeFileSync(
      join(root, ".nonllis", "tasks", "12-10-x", "task.json"),
      JSON.stringify({ name: "12-10-x", title: "X", status: "in_progress", created_at: "2026-12-10", completed_at: null, branch: "feat/x", parent: null, notes: "" }),
      "utf8",
    );
    writeFileSync(
      join(root, ".nonllis", "RUNTIME", "sessions", "s.json"),
      JSON.stringify({ task: "12-10-x", checkout: ".", branch: "feat/x", updated_at: "2026-12-10T00:00:00.000Z" }),
      "utf8",
    );
    const run = (args: string[]) => spawnSync("git", args, { cwd: root, stdio: "ignore" });
    run(["init", "-q", "-b", "main"]);
    run(["config", "user.email", "t@e"]);
    run(["config", "user.name", "t"]);
    writeFileSync(join(root, "README.md"), "x", "utf8");
    run(["add", "-A"]);
    run(["commit", "-q", "-m", "init"]);
    run(["checkout", "-q", "-b", "feat/x"]);
    // 已提交的改动：命中 worktree.md（经分支 diff 采到）
    mkdirSync(join(root, "extensions", "nonllis"), { recursive: true });
    writeFileSync(join(root, "extensions", "nonllis", "worktree.ts"), "x", "utf8");
    run(["add", "-A"]);
    run(["commit", "-q", "-m", "feat"]);
    // 未提交的改动：命中 frontend/index.md（经 status 采到）
    mkdirSync(join(root, "frontend", "src"), { recursive: true });
    writeFileSync(join(root, "frontend", "src", "a.tsx"), "x\n", "utf8");
    return root;
  }

  it("无活动任务 → 空；有任务无状态文件 → 无 worktreeEnv；spec 路由命中已提交与未提交的改动", async () => {
    const root = makeProject();
    const ws = { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "nobody" };
    expect(await collectInjectionExtras(ws, realExec)).toEqual({});

    const active = { checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "s" };
    const extras = await collectInjectionExtras(active, realExec);
    expect(extras.worktreeEnv).toBeUndefined();
    expect(extras.specsToRead).toEqual([".nonllis/spec/frontend/index.md", ".nonllis/spec/worktree.md"]);

    writeWorktreeState(root, { task: "12-10-x", slug: "x", path: "../x-wt", branch: "feat/x", slot: 2, ports: { api: 8082 }, project: "erp-wt-x", env: ["deploy/.env"] });
    const withState = await collectInjectionExtras(active, realExec);
    expect(withState.worktreeEnv).toEqual({ slot: 2, ports: { api: 8082 }, project: "erp-wt-x", env: ["deploy/.env"] });
    expect(withState.specsToRead).toEqual(extras.specsToRead);
  });

  it("非 git 目录：git 失败降级为空 specs，不抛", async () => {
    const root = makeProject();
    rmSync(join(root, ".git"), { recursive: true, force: true });
    const extras = await collectInjectionExtras({ checkoutRoot: root, repoRoot: root, isWorktree: false, sessionKey: "s" }, realExec);
    expect(extras.specsToRead).toBeUndefined();
  });
});

it("Pi 子进程不会注册任务工具、日志命令或会话注入", () => {
  const previous = process.env.PI_ACP_DELEGATE_DEPTH;
  try {
    process.env.PI_ACP_DELEGATE_DEPTH = "1";
    const api = new Proxy({} as ExtensionAPI, {
      get(_target, key) { throw new Error("子进程使用了主会话接口 " + String(key)); },
    });
    nonllisExtension(api);
  } finally {
    if (previous === undefined) delete process.env.PI_ACP_DELEGATE_DEPTH;
    else process.env.PI_ACP_DELEGATE_DEPTH = previous;
  }
});

it("Pi 同轮清单删除客户线配置后停止使用旧宿主线，清除偏好后按新配置创建", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "nonllis-pi-line-"));
  cleanedDirs.push(tmp);
  const fx = makePolyrepo(tmp, { lines: ["hy", "sf"] });
  const { pi, tools, handlers } = makeMockPi();
  Object.assign(pi, { exec: fx.exec });
  nonllisExtension(pi);
  const ctx = { cwd: fx.lineDir("hy"), sessionManager: { getSessionId: () => "pi-select" } };
  await handlers.session_start({}, ctx);
  const invoke = (name: string, args: object) =>
    tools.find(t => t.name === name).execute("test", args, new AbortController().signal, undefined, ctx);
  const create = { action: "create", title: "platform", slug: "platform" };
  expect((await invoke("nonllis_line", { action: "use", line: "sf" })).isError).toBeUndefined();
  fx.writeReposJson({ repos: [{ id: "backend", path: "backend" }] });
  expect((await invoke("nonllis_task", create)).isError).toBe(true);
  expect((await invoke("nonllis_line", { action: "clear" })).isError).toBeUndefined();
  const result = await invoke("nonllis_task", create);
  expect(result.content[0].text).toMatch(/Created .nonllis\/tasks\/\d\d-\d\d-platform/);
});

it("Pi 工具的 promptGuidelines 覆盖免任务小改与 close 收尾入口", () => {
  const { dir } = makeWorkDir();
  mkdirSync(join(dir, ".nonllis"), { recursive: true });
  const { pi, tools, handlers } = makeMockPi();
  nonllisExtension(pi);
  handlers.session_start({}, { cwd: dir, sessionManager: { getSessionId: () => "pi-guide" } });
  const taskTool = tools.find((tool) => tool.name === "nonllis_task");
  expect(taskTool.promptGuidelines.join("\n")).toMatch(/task-free small edits/);
  expect(taskTool.parameters.properties.action.enum).toContain("close");
  expect(taskTool.description).toContain("close in main");
});

it("Pi 在项目工作流无法读取时仍然先写入 Core 只读提示", async ({ onTestFinished }) => {
  const { dir, parent } = makeWorkDir();
  const agent = join(parent, "test-agent");
  mkdirSync(agent);
  vi.stubEnv("PI_CODING_AGENT_DIR", agent);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  writeFileSync(join(agent, "nonllis-workflow.disabled"), "nonllis workflow off\n");
  mkdirSync(join(dir, ".nonllis/workflow.md"), { recursive: true });
  const { pi, handlers } = makeMockPi();
  nonllisExtension(pi);
  const ctx = { cwd: dir, sessionManager: { getSessionId: () => "pi-off" } };
  await handlers.session_start({}, ctx);
  const sections: Record<string, string> = {};
  await expect(handlers.before_agent_start({ systemPromptOptions: { sections } }, ctx)).rejects.toThrow(/EISDIR/);
  expect(sections.nonllis_core).toContain("Workflow: off");
  expect(sections.nonllis_core).toContain("只读");
});
