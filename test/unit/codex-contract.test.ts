/**
 * 共享层契约测试：tools.ts 的参数 schema / 执行入口，runtime.ts 的注入渲染，
 * 以及 pi 适配层与共享层同源（description、参数、注入文本、初始化结果）。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import nonllisExtension, {
  collectInjectionExtras,
  findRoot,
  makeExecFn,
} from "../../extensions/nonllis/index.ts";
import { findRoot as runtimeFindRoot, renderStartup, renderState } from "../../extensions/nonllis/runtime.ts";
import { executeTool, toolDefinitions, toolParameters } from "../../extensions/nonllis/tools.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";
import { fallbackWorkspace, resolvePolyWorkspace, sanitizeSessionKey } from "../../extensions/nonllis/workspace.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const cleanedDirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 建一个临时目录（真实路径，避免 macOS /tmp 符号链接造成路径比较差异）。 */
function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  cleanedDirs.push(dir);
  return dir;
}

/** 所有 git 查询失败的 exec：非 git 目录下验证降级路径（不抛、返回占位）。 */
const failingExec: ExecFn = async () => ({
  stdout: "",
  stderr: "not a git repository",
  code: 1,
  killed: false,
});

/** 最小 mock pi：收集注册的工具与事件 handler，exec 接到给定执行器。 */
function makeMockPi(exec: ExecFn = failingExec): {
  pi: ExtensionAPI;
  tools: any[];
  handlers: Record<string, any>;
} {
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
    exec: (command: string, args: string[], opts?: { cwd?: string; timeout?: number; signal?: AbortSignal }) =>
      exec(command, args, opts),
  } as unknown as ExtensionAPI;
  return { pi, tools, handlers };
}

/** 写一份最小 journal 骨架（journal-1.md + index.md），供 journal 工具链路使用。 */
function writeJournalSkeleton(root: string): void {
  const dir = join(root, ".nonllis", "workspace", "non");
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

describe("工具定义与 pi 注册（参数枚举与必填项一致性）", () => {
  it("toolDefinitions 是五个纯 JSON Schema 定义", () => {
    expect(toolDefinitions.map((item) => item.name).sort()).toEqual([
      "nonllis_init",
      "nonllis_journal",
      "nonllis_line",
      "nonllis_task",
      "nonllis_worktree",
    ]);
    for (const definition of toolDefinitions) {
      expect(definition.description.length).toBeGreaterThan(0);
      // inputSchema 必须是可 JSON 序列化的纯对象（MCP 协议要求）
      expect(JSON.parse(JSON.stringify(definition.inputSchema))).toEqual(definition.inputSchema);
    }

    const byName = new Map(toolDefinitions.map((item) => [item.name, item.inputSchema as any]));
    const task = byName.get("nonllis_task")!;
    expect(task.properties.line.type).toBe("string");
    expect(byName.get("nonllis_line").properties.action.enum).toEqual(["list", "current", "use", "clear"]);
    expect(task.type).toBe("object");
    expect(task.required).toEqual(["action"]);
    expect(task.properties).not.toHaveProperty("commits");
    expect(task.properties).not.toHaveProperty("confirmCommits");
    expect(task.properties.action).toEqual({
      type: "string",
      enum: ["create", "start", "finish", "archive", "close", "list", "current", "status"],
    });
    expect(task.properties.tier.anyOf).toEqual([
      { const: "trivial", type: "string" },
      { const: "normal", type: "string" },
      { const: "large", type: "string" },
    ]);
    expect(task.properties).toHaveProperty("summary");
    expect(task.properties).toHaveProperty("tests");
    expect(task.properties).toHaveProperty("review");
    expect(task.required).toEqual(["action"]);
    const review = (task.properties.review as any).anyOf
      ? (task.properties.review as any).anyOf.find((item: any) => item.type === "object")
      : task.properties.review;
    expect(review.properties.kind.enum.sort()).toEqual(["independent", "self"]);
    expect(review.properties.outcome.const).toBe("passed");
    expect(review.properties.conclusion.type).toBe("string");
    expect(review.properties.commits.type).toBe("array");
    expect(review.properties.source.type).toBe("string");
    expect(review.required).toEqual(["kind", "outcome", "conclusion", "commits"]);

    const journal = byName.get("nonllis_journal")!;
    expect(journal.properties.commits.type).toBe("string");
    expect(journal.required).toEqual(["title", "summary"]);

    const worktree = byName.get("nonllis_worktree")!;
    expect(worktree.required).toEqual(["action"]);
    expect(worktree.properties.force.description).toMatch(/Confirm first.*clears stale.*dirty.*unregistered dirs.*unmerged/);
    expect(toolDefinitions.find((item) => item.name === "nonllis_worktree")?.description)
      .toMatch(/status anywhere.*Main checkout only.*up moves task except in polyrepo.*merges members into line checkouts/);
    expect(task.properties.slug.description).toMatch(/不含日期.*MM-DD-.*自动加/);
    expect(toolDefinitions.find((item) => item.name === "nonllis_journal")?.description)
      .toContain("after archive or by explicit request only");
    expect(worktree.properties.action).toEqual({
      type: "string",
      enum: ["up", "merge", "down", "status"],
    });

    const init = byName.get("nonllis_init")!;
    expect(init.type).toBe("object");
    expect(init.required).toBeUndefined();
    expect(Object.keys(init.properties).sort()).toEqual(["lines", "repos"]);
  });

  it("pi 注册的工具 description / parameters 与 toolDefinitions 同源", async () => {
    const dir = makeTempDir("nonllis-codex-contract-reg-");
    mkdirSync(join(dir, ".nonllis"), { recursive: true });
    const { pi, tools, handlers } = makeMockPi();
    nonllisExtension(pi);
    await handlers["session_start"](
      {},
      { cwd: dir, sessionManager: { getSessionId: () => "sess-reg" } },
    );
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "nonllis_init",
      "nonllis_journal",
      "nonllis_line",
      "nonllis_task",
      "nonllis_worktree",
    ]);
    for (const definition of toolDefinitions) {
      const tool = tools.find((item) => item.name === definition.name);
      expect(tool, definition.name).toBeDefined();
      expect(tool.description).toBe(definition.description);
      expect(JSON.parse(JSON.stringify(tool.parameters))).toEqual(definition.inputSchema);
    }
    // 参数 schema 导出与 toolDefinitions 指向同一对象
    for (const definition of toolDefinitions) {
      expect((toolParameters as Record<string, unknown>)[definition.name]).toBe(definition.inputSchema);
    }
  });
});

describe("executeTool 分发与拒绝条件", () => {
  it("nonllis_init 在未初始化目录可用，且与 pi 工具结果逐字一致", async () => {
    const directDir = makeTempDir("nonllis-codex-contract-init-");
    const direct = await executeTool("nonllis_init", {}, {
      ws: null,
      cwd: directDir,
      exec: failingExec,
      packageRoot: REPO_ROOT,
    });
    expect(direct.ok).toBe(true);
    if (!direct.ok) return;
    expect(direct.text).toContain("AGENTS.md: created");
    expect(direct.text).toContain("no /reload needed.");
    expect(direct.text).not.toContain("Repos:");
    expect(existsSync(join(directDir, ".nonllis", "spec", "index.md"))).toBe(true);

    const piDir = makeTempDir("nonllis-codex-contract-init-pi-");
    const { pi, tools, handlers } = makeMockPi();
    nonllisExtension(pi);
    await handlers["session_start"]({}, { cwd: piDir });
    const initTool = tools.find((tool) => tool.name === "nonllis_init");
    expect(initTool).toBeDefined();
    const piResult = await initTool.execute(
      "call-1",
      {},
      new AbortController().signal,
      undefined,
      { cwd: piDir },
    );
    expect(piResult.isError).toBeUndefined();
    expect(piResult.content[0].text).toBe(direct.text);
  });

  it("nonllis_init 的 lines 依赖 repos：参数层拒绝且零写盘", async () => {
    const dir = makeTempDir("nonllis-codex-contract-lines-");
    const result = await executeTool("nonllis_init", { lines: { dir: "lines" } }, {
      ws: null,
      cwd: dir,
      exec: failingExec,
      packageRoot: REPO_ROOT,
    });
    expect(result).toEqual({
      ok: false,
      error: "`lines` requires `repos` — declare the member repos first.",
    });
    expect(existsSync(join(dir, ".nonllis"))).toBe(false);
  });

  it("ws 为 null 时四个项目工具都返回未初始化错误", async () => {
    const dir = makeTempDir("nonllis-codex-contract-guard-");
    for (const name of ["nonllis_task", "nonllis_line", "nonllis_journal", "nonllis_worktree"]) {
      const result = await executeTool(name, { action: "list" }, {
        ws: null,
        cwd: dir,
        exec: failingExec,
        packageRoot: REPO_ROOT,
      });
      expect(result, name).toEqual({
        ok: false,
        error: "nonllis is not active in this project (no .nonllis/ directory).",
      });
    }
  });

  it("nonllis_task / nonllis_journal / nonllis_worktree 经共享入口调用既有业务逻辑", async () => {
    const taskDir = makeTempDir("nonllis-codex-contract-task-");
    const taskResult = await executeTool(
      "nonllis_task",
      { action: "create", title: "共享工具", tier: "normal" },
      {
        ws: fallbackWorkspace(taskDir, "sess-a"),
        cwd: taskDir,
        exec: failingExec,
        packageRoot: REPO_ROOT,
      },
    );
    expect(taskResult.ok).toBe(true);
    if (taskResult.ok) {
      const match = /^Created \.nonllis\/tasks\/([^\n]+)$/m.exec(taskResult.text);
      expect(match).not.toBeNull();
      const created = JSON.parse(
        readFileSync(join(taskDir, ".nonllis", "tasks", match![1], "task.json"), "utf8"),
      );
      expect(created.title).toBe("共享工具");
      expect(created.tier).toBe("normal");
    }

    const journalDir = makeTempDir("nonllis-codex-contract-journal-");
    writeJournalSkeleton(journalDir);
    const journalResult = await executeTool(
      "nonllis_journal",
      { title: "记录", summary: "摘要", task: undefined },
      {
        ws: fallbackWorkspace(journalDir, "sess-b"),
        cwd: journalDir,
        exec: failingExec,
        packageRoot: REPO_ROOT,
      },
    );
    expect(journalResult.ok).toBe(true);
    if (journalResult.ok) {
      expect(journalResult.text).toContain("Recorded session 1");
    }

    const worktreeDir = makeTempDir("nonllis-codex-contract-wt-");
    const baseWs = fallbackWorkspace(worktreeDir, "sess-c");
    const worktreeResult = await executeTool(
      "nonllis_worktree",
      { action: "up" },
      {
        ws: { ...baseWs, isWorktree: true },
        cwd: worktreeDir,
        exec: failingExec,
        packageRoot: REPO_ROOT,
      },
    );
    expect(worktreeResult).toEqual({
      ok: false,
      error: `up must run in the main checkout: ${baseWs.repoRoot}`,
    });

    const unknown = await executeTool("nonllis_unknown", {}, {
      ws: null,
      cwd: taskDir,
      exec: failingExec,
      packageRoot: REPO_ROOT,
    });
    expect(unknown.ok).toBe(false);
  });

  it("nonllis_task close 的参数门禁：拒绝缺失 review 证据与额外字段，零写盘", async () => {
    const dir = makeTempDir("nonllis-codex-contract-close-");
    const ctx = { ws: fallbackWorkspace(dir, "sess-close"), cwd: dir, exec: failingExec, packageRoot: REPO_ROOT };
    const missing = await executeTool("nonllis_task", { action: "close", name: "12-23-none", summary: "s", tests: [] }, ctx);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/tests must not be empty/);
    expect(existsSync(join(dir, ".nonllis"))).toBe(false);
  });
});

describe("runtime 共享注入与 pi 适配同源", () => {
  it("findRoot 从 index 再导出且与 runtime 为同一函数", () => {
    expect(findRoot).toBe(runtimeFindRoot);
    expect(typeof collectInjectionExtras).toBe("function");
  });

  it("pi 的 before_agent_start 注入与 renderState / renderStartup 逐字节一致", async () => {
    vi.stubEnv("PI_CODING_AGENT_DIR", makeTempDir("nonllis-pi-home-"));
    const dir = makeTempDir("nonllis-codex-contract-runtime-");
    mkdirSync(join(dir, ".nonllis"), { recursive: true });
    const { pi, handlers } = makeMockPi();
    nonllisExtension(pi);
    await handlers["session_start"](
      {},
      { cwd: dir, sessionManager: { getSessionId: () => "sess-runtime" } },
    );

    const sections: Record<string, unknown> = {};
    await handlers["before_agent_start"](
      { systemPromptOptions: { sections } },
      { cwd: dir },
    );

    const ws = await resolvePolyWorkspace(
      failingExec,
      dir,
      dir,
      sanitizeSessionKey("sess-runtime"),
      process.env,
    );
    expect(sections.nonllis_state).toBe(await renderState(ws, failingExec, REPO_ROOT));
    expect(sections.nonllis_startup).toBe(await renderStartup(ws, failingExec, REPO_ROOT, { host: "pi", workflow: "on", delegation: "on" }));
    expect(String(sections.nonllis_state)).toContain("Status: no_task");
    expect(String(sections.nonllis_startup)).toContain("Checkout: main");
    // 同一状态重复渲染字节一致
    expect(await renderState(ws, failingExec, REPO_ROOT)).toBe(sections.nonllis_state);

    // 第二轮不再注入 startup，但 state 仍然刷新
    const secondSections: Record<string, unknown> = {};
    await handlers["before_agent_start"](
      { systemPromptOptions: { sections: secondSections } },
      { cwd: dir },
    );
    expect(secondSections.nonllis_startup).toBeUndefined();
    expect(secondSections.nonllis_state).toBe(sections.nonllis_state);

    // 恢复后首轮重新显示启动信息，后续轮不依赖它。观察过期指针不能清掉会话或镜像。
    const sessions = join(dir, ".nonllis/RUNTIME/sessions");
    mkdirSync(sessions, { recursive: true });
    const pointer = join(sessions, "sess-runtime.json");
    const mirror = join(sessions, "../active-task");
    const stale = JSON.stringify({ task: "gone", checkout: ".", branch: null });
    writeFileSync(pointer, stale);
    writeFileSync(mirror, "gone");
    const ctx = { cwd: dir, sessionManager: { getSessionId: () => "sess-runtime" } };
    await handlers.session_start({ reason: "resume" }, ctx);
    for (const first of [true, false]) {
      const restored: Record<string, string> = {};
      await handlers.before_agent_start({ systemPromptOptions: { sections: restored } }, ctx);
      expect(Boolean(restored.nonllis_startup)).toBe(first);
      expect(restored.nonllis_state).toContain("Stale pointer ignored: gone");
      expect(restored.nonllis_state).toContain("Spec index: .nonllis/spec/index.md");
      expect(readFileSync(pointer, "utf8")).toBe(stale);
      expect(readFileSync(mirror, "utf8")).toBe("gone");
    }
  });

  it("makeExecFn 仍按调用方 cwd 优先（pi 适配保留原契约）", async () => {
    const calls: Array<{ cwd?: string }> = [];
    const piExec = (async (_command: string, _args: string[], options?: { cwd?: string }) => {
      calls.push({ cwd: options?.cwd });
      return { stdout: "", stderr: "", code: 0, killed: false, truncated: false };
    }) as unknown as ExtensionAPI["exec"];
    const exec = makeExecFn(piExec, "/session/root");
    await exec("git", ["show"], { cwd: "/session/root/member" });
    expect(calls[0].cwd).toBe("/session/root/member");
  });
});

it("Pi 缓存的完整工具在关闭 Workflow 后不能写入或清理指针", async () => {
  const home = makeTempDir("pi-user-");
  vi.stubEnv("PI_CODING_AGENT_DIR", home);
  const cwd = makeTempDir("pi-core-");
  const sessions = join(cwd, ".nonllis/RUNTIME/sessions");
  mkdirSync(sessions, { recursive: true });
  const stale = join(sessions, "stale.json");
  const pointer = JSON.stringify({ task: "01-01-gone", checkout: ".", branch: null });
  writeFileSync(stale, pointer);
  const ctx = { cwd, sessionManager: { getSessionId: () => "stale" } };
  const { pi, handlers, tools } = makeMockPi();
  nonllisExtension(pi);
  await handlers.session_start({}, ctx);
  writeFileSync(join(home, "nonllis-workflow.disabled"), "nonllis workflow off\n");
  expect(tools).toHaveLength(5);
  for (const tool of tools) {
    const result = await tool.execute("id", { action: tool.name === "nonllis_line" ? "clear" : "current" }, undefined, undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Workflow");
  }
  const sections: Record<string, string> = {};
  await handlers.before_agent_start({ systemPromptOptions: { sections } }, ctx);
  expect(sections.nonllis_core).toContain("设置已变化");
  expect(sections.nonllis_state).not.toContain("create first");
  expect(readFileSync(stale, "utf8")).toBe(pointer);
});

it.each(["review", "broken"])("Pi 旧会话不能按已过期的 off 收尾，当前设置 %s", async next => {
  const home = makeTempDir("pi-user-");
  vi.stubEnv("PI_CODING_AGENT_DIR", home);
  const disabled = join(home, "nonllis-delegate.disabled");
  writeFileSync(disabled, "nonllis delegate off\n");
  const { createStartedTask, makeCloseRepo } = await import("../fixtures/close.ts");
  const fx = makeCloseRepo("pi-stale-close-");
  try {
    const name = await createStartedTask(fx, "gate", { tier: "large" });
    const oid = fx.commit("feat: gate\n\nTask: " + name, ["src/feature.ts"], fx.root, [".nonllis/tasks/" + name]);
    const ctx = { cwd: fx.root, sessionManager: { getSessionId: () => "close-test" } };
    const { pi, handlers, tools } = makeMockPi(fx.exec);
    nonllisExtension(pi);
    await handlers.session_start({}, ctx);
    rmSync(disabled);
    writeFileSync(join(home, "nonllis-delegate.review"), next === "review" ? "nonllis delegate review\n" : "bad");
    const journal = fx.read(".nonllis/workspace/non/journal-1.md");
    const task = fx.read(".nonllis/tasks/" + name + "/task.json");
    const result = await tools.find(t => t.name === "nonllis_task").execute("id", {
      action: "close", name, summary: "测试权限变化", tests: ["npm test 通过"],
      review: { kind: "self", outcome: "passed", conclusion: "逐行自检和全量验证通过", commits: [oid] },
    }, undefined, undefined, ctx);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("派发设置");
    expect(fx.git(["rev-parse", "HEAD"])).toBe(oid);
    expect(fx.read(".nonllis/tasks/" + name + "/task.json")).toBe(task);
    expect(fx.read(".nonllis/workspace/non/journal-1.md")).toBe(journal);
  } finally { fx.cleanup(); }
});
