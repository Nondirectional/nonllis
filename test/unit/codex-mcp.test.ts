/** 通过 SDK 的双端 transport 检验 schema、错误协议与工作区隔离。只在临时仓运行 Git 操作。 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHook } from "../../codex/hooks.ts";
import { createServer } from "../../codex/mcp.ts";
import { sessionKey, type Host } from "../../codex/session.ts";
import { makePolyrepo } from "../fixtures/polyrepo.ts";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const clean of cleanup.splice(0).reverse()) await clean(); });
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-mcp-")));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "project");
  mkdirSync(cwd);
  return { root, host: { cwd, env: { CODEX_HOME: join(root, "codex") }, packageRoot: process.cwd(), dataDir: join(root, "private") } as Host };
}
function meta(thread = "abc", turn = "t") {
  return { threadId: thread, sessionId: thread, "x-codex-turn-metadata": { thread_id: thread, session_id: thread, turn_id: turn } };
}
async function connect(host: Host) {
  const [left, right] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "fixture", version: "1" });
  const server = createServer(host);
  await server.connect(left);
  await client.connect(right);
  cleanup.push(async () => { await client.close(); await server.close(); });
  return async (name: string, args: Record<string, unknown> = {}, identity: Record<string, unknown> = meta(), fails = false) => {
    const result = await client.callTool({ name: `nonllis_${name}`, arguments: args, _meta: identity });
    const text = (result.content as { text: string }[])[0].text;
    expect(!!result.isError, text).toBe(fails);
    return text;
  };
}
async function prompt(host: Host, session = "abc", turn = "t", event = "UserPromptSubmit") {
  const result = await runHook({ hook_event_name: event, session_id: session, turn_id: turn, cwd: host.cwd }, host);
  expect(result.systemMessage).toBeUndefined();
  return result.hookSpecificOutput?.additionalContext;
}
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
}

it("拒绝旧轮次、伪造参数与不完整元数据，不在项目写文件", async () => {
  const { host } = fixture();
  const call = await connect(host);
  await call("init", {}, meta(), true);
  await prompt(host);
  for (const bad of [{}, meta("abc", "previous"), meta("other"), { ...meta(), sessionId: "wrong" }]) {
    await call("init", {}, bad, true);
  }
  for (const bad of [{ cwd: host.cwd }, { sessionId: "new" }, { repos: [{ id: "test", path: "a", cwd: "/" }] }]) {
    expect(await call("init", bad, meta(), true)).toMatch(/invalid arguments/);
  }
  await call("task", { action: "current" }, meta(), true);
  expect(readdirSync(host.cwd)).toEqual([]);
  expect(await call("init")).toContain("主会话调度");
  expect(await call("init")).not.toContain("主会话调度");
  expect(await call("task", { action: "unknown" }, meta(), true)).toContain("invalid arguments");
  const created = await call("task", { action: "create", title: "one", slug: "one" });
  expect(created).toContain("-one");
  await prompt(host, "other");
  expect(await call("task", { action: "current" }, meta("other"))).not.toContain("Status: planning");
  expect(await call("task", { action: "current" })).toContain("-one");
  expect(await call("task", { action: "start" }, meta(), true)).toContain("prd.md");
  const journal = join(host.cwd, ".nonllis/workspace/non/journal-1.md");
  const before = readFileSync(journal);
  await call("journal", { title: "bad", summary: "reject", commits: "deadbeef" }, meta(), true);
  expect(readFileSync(journal)).toEqual(before);
});

it("close 在 MCP 层校验必填证据与额外字段，拒绝时不写盘", async () => {
  const { host } = fixture();
  const call = await connect(host);
  await prompt(host);
  await call("init");
  git(host.cwd, "init", "-q", "-b", "main");
  git(host.cwd, "config", "user.email", "test@example.com");
  git(host.cwd, "config", "user.name", "test");
  git(host.cwd, "commit", "-qm", "initial", "--allow-empty");
  const evidence = {
    name: "12-23-none",
    summary: "s",
    tests: ["npm test 通过"],
    review: { kind: "self", outcome: "passed", conclusion: "逐行自检", commits: ["a".repeat(40)] },
  };
  const review = { ...evidence, review: undefined };
  expect(await call("task", { action: "close", ...review }, meta(), true)).toMatch(/review must be an object/);
  expect(await call("task", { action: "close", ...evidence, cwd: "/tmp" }, meta(), true)).toMatch(/invalid arguments.*No top-level commits/);
  const combined = await call("task", {
    action: "close", tests: ["npm test passed", "npm test failed"],
    review: { kind: "independent", outcome: "passed", conclusion: "DONE", commits: ["private"] },
  }, meta(), true);
  for (const key of ["name must", "summary must", "tests indices 1", "review.conclusion", "review.source", "review.commits"]) {
    expect(combined).toContain(key);
  }
  expect(combined).toContain("git show -s --format=%H <OID>");
  expect(combined).not.toContain("private");
  const emptyTests = { ...evidence, tests: [], review: { ...evidence.review, kind: "independent", source: "thread-1" } };
  expect(await call("task", { action: "close", ...emptyTests }, meta(), true)).toMatch(/tests must not be empty/);
  const absentSource = { ...evidence, review: { ...evidence.review, kind: "independent", conclusion: "逐项核对 diff 与回归" } };
  expect(await call("task", { action: "close", ...absentSource }, meta(), true)).toMatch(/independent review requires review\.source/);
  const created = await call("task", { action: "create", title: "fixture", slug: "close-fixture" });
  const name = created.match(/Created \.nonllis\/tasks\/([^\n]+)/)![1];
  const taskDir = join(host.cwd, ".nonllis/tasks", name);
  writeFileSync(join(taskDir, "prd.md"), "## Requirements\n\n- Example\n\n## Acceptance Criteria\n\n- [ ] Done\n");
  await call("task", { action: "start", name });
  git(host.cwd, "add", "--", ".nonllis");
  git(host.cwd, "commit", "-qm", `work\n\nTask: ${name}`);
  const oid = git(host.cwd, "rev-parse", "HEAD");
  const ready = { ...evidence, name, review: { ...evidence.review, kind: "independent" as const, source: "thread-1", conclusion: "逐行核对 diff、Task 归属与回归结果，全部通过", commits: [oid] } };
  const rejected = await call("task", { action: "close", ...ready, review: { ...ready.review, conclusion: "DONE" } }, meta(), true);
  expect(rejected).toMatch(/substantive description/);
  expect(existsSync(join(taskDir, "task.json"))).toBe(true);
  expect(readFileSync(join(host.cwd, ".nonllis/workspace/non/journal-1.md"), "utf8")).not.toContain("## Session 1");
  const closed = await call("task", { action: "close", ...ready }, meta());
  expect(closed).toContain(`Closed ${name}`);
  expect(closed).toContain("Work commits: 1");
  expect(closed).toContain(oid);
  expect(closed).toMatch(/Close-out: [0-9a-f]{40}/);
  expect(closed).toMatch(/Archive: \.nonllis\/tasks\/archive\/\d{4}-\d{2}\//);
  expect(closed).toContain("Session: 1");
  expect(readFileSync(join(host.cwd, ".nonllis/workspace/non/journal-1.md"), "utf8")).toContain(oid);
  const closeOid = /Close-out: ([0-9a-f]{40})/.exec(closed)![1];
  const month = git(host.cwd, "log", "-1", "--format=%cd", "--date=short").slice(0, 7);
  expect(git(host.cwd, "show", "--pretty=format:", "--name-only", closeOid).split("\n").filter(Boolean).sort())
    .toEqual([
      `.nonllis/tasks/archive/${month}/${name}/prd.md`,
      `.nonllis/tasks/archive/${month}/${name}/task.json`,
      `.nonllis/workspace/non/index.md`,
      `.nonllis/workspace/non/journal-1.md`,
    ].sort());
});

it("客户线不一致时拒写，同一目录正确透传成员仓分支、spec 与日志提交", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"));
  host.cwd = fx.platform;
  const call = await connect(host);
  await prompt({ ...host, env: { ...host.env, NONLLIS_LINE: "hy" } });
  const create = { action: "create", title: "line", slug: "test-line" };
  expect(await call("task", create, meta(), true)).toContain("mismatch");
  expect(existsSync(join(fx.platform, ".nonllis/RUNTIME"))).toBe(false);
  host.env.NONLLIS_LINE = "hy";
  await call("init");
  const startup = await prompt(host, "abc", "t", "SessionStart");
  expect(startup).toContain("Repo backend: DMS/HY/main");
  const backend = fx.lineRepo("hy", "backend");
  await call("task", create);
  expect(readdirSync(join(fx.platform, ".nonllis/tasks/lines/hy"))[0]).toMatch(/-test-line$/);
  const shared = join(fx.platform, ".nonllis/spec/shared");
  mkdirSync(shared);
  writeFileSync(join(shared, "backend.md"), "---\napplies-to:\n  - backend/changed.ts\nread-when: editing\nmax-lines: 100\n---\n");
  fx.makeDirty(backend, "changed.ts");
  expect(await prompt(host)).toContain("shared/backend.md");
  const oid = git(backend, "rev-parse", "HEAD");
  await call("journal", { title: "hy", summary: "member", commits: oid });
  expect(readFileSync(join(fx.platform, ".nonllis/workspace/non/journal-1.md"), "utf8")).toContain("@backend");
});

it("真实 worktree 内拒绝收尾，合流后恢复主仓指针", async () => {
  const { host, root } = fixture();
  const main = host.cwd;
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.email", "test@example.com");
  git(main, "config", "user.name", "test");
  const call = await connect(host);
  await prompt(host);
  await call("init");
  writeFileSync(join(main, ".nonllis/worktree.json"), JSON.stringify({ root: "../wt/{slug}", branch: "feat/{slug}" }));
  git(main, "add", "--", ".nonllis", "AGENTS.md");
  git(main, "commit", "-qm", "init");
  await call("task", { action: "create", title: "worktree", slug: "demo" });
  const name = readdirSync(join(main, ".nonllis/tasks")).find((x) => x.endsWith("-demo"))!;
  const taskDir = `.nonllis/tasks/${name}`;
  writeFileSync(join(main, taskDir, "prd.md"), "## Requirements\n\n- Write tests\n\n## Acceptance Criteria\n\n- [ ] Tests pass\n");
  await call("worktree", { action: "up" });
  const wt = join(root, "wt/demo");
  expect(await prompt(host)).toContain(`Code root: ${wt}`);
  await call("task", { action: "start", name });
  const linked = { ...host, cwd: wt };
  const other = await connect(linked);
  await prompt(linked, "linked");
  await other("task", { action: "archive", name }, meta("linked"), true);
  await other("journal", { title: "linked", summary: "reject" }, meta("linked"), true);
  expect(git(wt, "status", "--porcelain")).toMatch(/^\?\? .nonllis\/tasks\//);
  git(wt, "add", "--", taskDir);
  git(wt, "commit", "-qm", "work");
  await call("worktree", { action: "merge" });
  const pointer = join(main, `.nonllis/RUNTIME/sessions/${sessionKey("abc")}.json`);
  expect(JSON.parse(readFileSync(pointer, "utf8"))).toMatchObject({ checkout: ".", task: name });
  expect(await prompt(host)).not.toMatch(/^Code root:/m);
  await call("task", { action: "archive" });
  await call("worktree", { action: "down", task: name });
  expect(existsSync(wt)).toBe(false);
});

it("首次 init 不接受只有 Hook 可见的线变量或无效线目录，失败不留下半套项目", async () => {
  const { host } = fixture();
  const call = await connect(host);
  const args = { repos: [{ id: "backend", path: "backend" }], lines: { env: "CUSTOMER_LINE" } };
  mkdirSync(join(host.cwd, "lines/hy"), { recursive: true });
  await prompt({ ...host, env: { CUSTOMER_LINE: "hy" } });
  await call("init", args, meta(), true);
  expect(readdirSync(host.cwd)).toEqual(["lines"]);
  host.env.NONLLIS_LINE = "missing";
  await prompt(host);
  await call("init", { ...args, lines: { env: "NONLLIS_LINE" } }, meta(), true);
  expect(readdirSync(host.cwd)).toEqual(["lines"]);
  host.env.NONLLIS_LINE = "hy";
  await prompt(host);
  await call("init", { ...args, lines: { env: "NONLLIS_LINE" } });
  await call("task", { action: "create", title: "hy", slug: "init-line" });
  expect(readdirSync(join(host.cwd, ".nonllis/tasks/lines/hy"))[0]).toMatch(/-init-line$/);
});

it("两条线有同名任务，恢复未定线时不会取错任务，pi 归档只清自己的线", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"));
  host.cwd = fx.platform;
  const call = await connect(host);
  host.env.NONLLIS_LINE = "yt";
  await prompt(host);
  await call("task", { action: "create", title: "YT", slug: "same" });
  const tasks = join(host.cwd, ".nonllis/tasks/lines");
  const name = readdirSync(join(tasks, "yt"))[0];
  const { runTaskAction } = await import("../../extensions/nonllis/tasks.ts");
  const { resolvePolyWorkspace } = await import("../../extensions/nonllis/workspace.ts");
  const pi = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "pi", { NONLLIS_LINE: "hy" });
  const piTask = (args: Parameters<typeof runTaskAction>[0]) => runTaskAction(args, pi, host.packageRoot, fx.exec);
  expect((await piTask({ action: "create", title: "HY", slug: "same" })).ok).toBe(true);
  writeFileSync(join(tasks, "hy", name, "prd.md"), "## Requirements\n\n- Test\n\n## Acceptance Criteria\n\n- [ ] Done\n");
  expect((await piTask({ action: "start", name })).ok).toBe(true);
  delete host.env.NONLLIS_LINE;
  const response = await runHook({ hook_event_name: "UserPromptSubmit", session_id: "abc", turn_id: "t2", cwd: host.cwd }, host);
  expect(response.systemMessage).toMatch(/ambiguous/i);
  expect(response.hookSpecificOutput?.additionalContext).toContain("[nonllis-warning]");
  await call("task", { action: "finish" }, meta("abc", "t2"), true);
  expect((await piTask({ action: "archive", name })).ok).toBe(true);
  expect(await prompt(host)).toContain(`Task: ${name} (YT)`);
});

it("补建 manifest 前核验原有指针，不写入 AGENTS 或项目骨架", async () => {
  const { host } = fixture();
  const call = await connect(host);
  const sessions = join(host.cwd, ".nonllis/RUNTIME/sessions");
  mkdirSync(sessions, { recursive: true });
  mkdirSync(join(host.cwd, "lines/hy"), { recursive: true });
  const saved = JSON.stringify({ task: "12-16-old", checkout: ".", line: "yt" });
  const pointer = join(sessions, `${sessionKey("abc")}.json`);
  writeFileSync(pointer, saved);
  host.env.NONLLIS_LINE = "hy";
  await prompt(host);
  await call("init", { repos: [{ id: "backend", path: "backend" }], lines: { env: "NONLLIS_LINE" } }, meta(), true);
  expect(readdirSync(host.cwd).sort()).toEqual([".nonllis", "lines"]);
  expect(readdirSync(join(host.cwd, ".nonllis"))).toEqual(["RUNTIME"]);
  expect(readFileSync(pointer, "utf8")).toBe(saved);
});

it("旧任务接续按实际目录补全指针，显式操作同名任务拒写，保留原失效指针", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"));
  host.cwd = fx.platform;
  const call = await connect(host);
  await prompt(host);
  await call("init");
  const dot = join(host.cwd, ".nonllis");
  const name = "12-16-legacy";
  const paths = (line: string) => join(dot, "tasks/lines", line, name);
  function oldTask(line: string) {
    mkdirSync(paths(line), { recursive: true });
    writeFileSync(join(paths(line), "task.json"), JSON.stringify({ name, title: line, status: "in_progress", branch: line }));
  }
  oldTask("yt");
  await call("task", { action: "start", name });
  const pointer = (id: string) => join(dot, `RUNTIME/sessions/${sessionKey(id)}.json`);
  expect(JSON.parse(readFileSync(pointer("abc"), "utf8")).line).toBe("yt");
  oldTask("hy");
  writeFileSync(join(dot, "worktree.json"), JSON.stringify({ root: "lines/{line}/wt/{slug}", branch: "wt/{line}/{slug}", members: ["backend"] }));
  const log = join(dot, "workspace/non/journal-1.md");
  const before = readFileSync(log);
  await prompt(host, "new");
  await call("journal", { task: name, title: "no", summary: "no" }, meta("new"), true);
  await call("worktree", { task: name, action: "up" }, meta("new"), true);
  expect(readFileSync(log)).toEqual(before);
  expect(existsSync(join(host.cwd, "lines/hy/wt"))).toBe(false);
  const stale = JSON.stringify({ task: "12-16-gone", checkout: "." });
  writeFileSync(pointer("new"), stale);
  const mirror = join(dot, "RUNTIME/active-task");
  writeFileSync(mirror, "12-16-gone");
  for (const action of ["start", "finish", "archive"]) {
    await call("task", { action, name }, meta("new"), true);
    expect(readFileSync(pointer("new"), "utf8")).toBe(stale);
    expect(readFileSync(mirror, "utf8")).toBe("12-16-gone");
  }
  host.env.NONLLIS_LINE = "hy";
  await prompt(host, "hy");
  await call("task", { action: "archive", name }, meta("hy"));
  expect(JSON.parse(readFileSync(pointer("abc"), "utf8")).line).toBe("yt");
});

it("pi 换线恢复不能认领 Codex 的同名任务，老会话仅在归属唯一时补全指针", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"));
  host.cwd = fx.platform;
  host.env.NONLLIS_LINE = "hy";
  const call = await connect(host);
  const { runTaskAction, readActiveTask } = await import("../../extensions/nonllis/tasks.ts");
  const { resolvePolyWorkspace } = await import("../../extensions/nonllis/workspace.ts");
  const { renderState } = await import("../../extensions/nonllis/runtime.ts");
  const unbound = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "pi", {});
  const switched = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "pi", host.env);
  const dot = join(fx.platform, ".nonllis");
  const name = "12-16-shared";
  const task = (line: string) => {
    const dir = join(dot, "tasks/lines", line, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "task.json"), JSON.stringify({ name, title: line, line, status: "in_progress" }));
  };
  task("yt");
  const pointer = join(dot, "RUNTIME/sessions/pi.json");
  mkdirSync(join(dot, "RUNTIME/sessions"), { recursive: true });
  const old = JSON.stringify({ task: name, checkout: ".", line: null, branch: "old" });
  writeFileSync(pointer, old);
  expect((await runTaskAction({ action: "start", name }, unbound, host.packageRoot, fx.exec)).ok).toBe(true);
  const repaired = readFileSync(pointer, "utf8");
  expect(JSON.parse(repaired)).toMatchObject({ line: "yt", branch: "old" });
  task("hy");
  await prompt(host);
  await call("task", { action: "start", name });
  expect(readActiveTask(switched)?.dir).toBeFalsy();
  expect(await renderState(switched, fx.exec, host.packageRoot)).toContain("[nonllis-warning]");
  expect((await runTaskAction({ action: "archive" }, switched, host.packageRoot, fx.exec)).ok).toBe(false);
  expect(readFileSync(pointer, "utf8")).toBe(repaired);
  writeFileSync(pointer, old);
  await call("task", { action: "archive", name }, meta(), true);
  expect(readFileSync(pointer, "utf8")).toBe(old);
  writeFileSync(pointer, repaired);
  await call("task", { action: "archive", name });
  expect(readFileSync(pointer, "utf8")).toBe(repaired);
  expect(readActiveTask(unbound)?.line).toBe("yt");
});

it("未定线线程的失效指针不能让隐式 journal 或 down 使用另一条线的同名归档", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"));
  host.cwd = fx.platform;
  const call = await connect(host);
  await prompt(host);
  await call("init");
  const dot = join(host.cwd, ".nonllis");
  const name = "12-16-archive";
  writeFileSync(join(dot, "worktree.json"), JSON.stringify({ root: "lines/{line}/wt/{slug}", branch: "wt/{line}/{slug}", members: ["backend"] }));
  const dir = join(dot, "tasks/archive/2026-12", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "task.json"), JSON.stringify({ name, status: "completed", line: "hy", branch: "hy" }));
  const ptr = join(dot, `RUNTIME/sessions/${sessionKey("abc")}.json`);
  mkdirSync(join(dot, "RUNTIME/sessions"), { recursive: true });
  const prior = JSON.stringify({ task: name, line: "yt", checkout: "." });
  writeFileSync(ptr, prior);
  const log = join(dot, "workspace/non/journal-1.md");
  const before = readFileSync(log);
  await call("journal", { title: "wrong", summary: "wrong" }, meta(), true);
  await call("worktree", { action: "down", force: true }, meta(), true);
  expect(readFileSync(ptr, "utf8")).toBe(prior);
  expect(readFileSync(log)).toEqual(before);
});

it("同轮按线建任务，临时归属覆盖会话默认直到工作树和任务收尾", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"), { lines: ["hy", "sf"] });
  host.cwd = fx.platform;
  const call = await connect(host);
  await prompt(host);
  await call("init");
  const dot = join(host.cwd, ".nonllis");
  const line = (action: string, line?: string, fails = false) => call("line", { action, line }, meta(), fails);
  const task = (action: string, params = {}, fails = false) => call("task", { action, ...params }, meta(), fails);
  const sessions = join(dot, "RUNTIME/sessions");
  const pointer = join(sessions, sessionKey("abc") + ".json");
  const pref = join(dot, "RUNTIME/lines", sessionKey("abc") + ".json");
  expect(await line("list")).toContain("Available lines: hy, sf");
  expect(await line("current")).toContain("Line: (none");
  expect(existsSync(pref)).toBe(false);
  expect(existsSync(pointer)).toBe(false);
  await line("use", "hy");
  await line("use", "hy");
  await task("create", { title: "HY", slug: "other" });
  const other = JSON.parse(readFileSync(pointer, "utf8")).task;
  await task("finish");
  await task("create", { title: "conflict", slug: "other", line: "sf" }, true);
  const params = { line: "sf", title: "SF", slug: "example", tier: "normal" };
  const created = await task("create", params);
  const saved = readFileSync(pointer, "utf8");
  const { task: name, line: actual } = JSON.parse(saved);
  const path = join(dot, "tasks/lines/sf", name);
  expect(created).toContain("Created .nonllis/tasks/lines/sf/" + name);
  expect(actual).toBe("sf");
  expect(existsSync(join(dot, "tasks", name))).toBe(false);
  expect(JSON.parse(readFileSync(join(path, "task.json"), "utf8"))).toMatchObject({ line: "sf", tier: "normal" });
  expect(await line("current")).toContain(fx.lineRepo("sf", "backend"));
  expect(await line("use", "hy", true)).toContain(name);
  expect(await task("start", { name: other }, true)).toContain("belongs to sf");
  await task("create", { title: "blocked", line: "hy" }, true);
  await task("current", { line: "hy" }, true);
  expect(readFileSync(pointer, "utf8")).toBe(saved);
  expect(JSON.parse(readFileSync(pref, "utf8"))).toEqual({ line: "hy" });
  expect(readdirSync(join(dot, "tasks/lines/hy"))).toEqual([other]);
  writeFileSync(join(path, "prd.md"), "## Requirements\n\n- Write tests\n\n## Acceptance Criteria\n\n- [ ] Tests pass\n");
  writeFileSync(join(dot, "worktree.json"), JSON.stringify({ root: "lines/{line}/wt/{slug}", branch: "wt/{line}/{slug}", members: ["backend"] }));
  await task("start", { name });
  expect(await call("worktree", { action: "up" })).toContain("wt/sf/example");
  await call("worktree", { action: "status" });
  const tree = join(fx.lineDir("sf"), "wt/example/backend");
  expect(await line("current")).toContain(tree);
  const next = await prompt(host);
  expect(next).toContain("Repo backend: wt/sf/example");
  expect(next).toContain("Dispatch paths: backend=" + tree);
  git(tree, "commit", "--allow-empty", "-qm", "test\n\nTask: " + name);
  const oid = git(tree, "rev-parse", "HEAD");
  await call("worktree", { action: "merge" });
  await task("archive", { name });
  expect(await line("current")).toContain("Line: hy (from session)");
  await call("journal", { title: "SF", summary: "done", task: name, commits: oid });
  expect(readFileSync(join(dot, "workspace/non/journal-1.md"), "utf8")).toContain("@backend");
  await call("worktree", { action: "down", task: name });
  expect(existsSync(tree)).toBe(false);
  expect(await line("clear")).toContain("Line: (none");
});

it("宿主固定 hy 时允许一次 sf 任务，活动期间不能清除回 hy，轮次与窗口隔离", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"), { lines: ["sf", "hy"] });
  host.cwd = fx.platform;
  host.env.NONLLIS_LINE = "hy";
  const call = await connect(host);
  await prompt(host);
  await call("line", { action: "use", line: "sf" });
  expect(await call("task", { action: "create", title: "sf" })).toContain("tasks/lines/sf/");
  const snapshot = await prompt(host, "abc", "next");
  expect(snapshot).toContain("Line: sf (from active task)");
  expect(snapshot).toContain("DMS/SF/main");
  expect(await call("line", { action: "clear" }, meta("abc", "next"), true)).toContain("belongs to sf");
  expect(await call("line", { action: "clear" }, meta(), true)).toContain("mismatch");
  await prompt(host, "fork");
  expect(await call("line", { action: "current" }, meta("fork"))).toContain("Line: hy (from NONLLIS_LINE)");
  await call("line", { action: "use", line: "hy" }, meta("fork"));
  const owner = meta("abc", "next");
  expect(await call("task", { action: "finish" }, owner)).toContain("Line: sf (from session)");
  expect(await call("line", { action: "clear" }, owner)).toContain("Line: hy (from NONLLIS_LINE)");
  await call("task", { action: "create", title: "temporary", line: "sf" }, owner);
  expect(await call("task", { action: "finish" }, owner)).toContain("Line: hy (from NONLLIS_LINE)");
});

it("平铺任务不覆盖活动线，启动与收养均不在指针中固化临时偏好", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"), { lines: ["sf", "hy"] });
  host.cwd = fx.platform;
  const call = await connect(host);
  await prompt(host);
  await call("task", { action: "create", title: "platform", slug: "platform" });
  const dot = join(host.cwd, ".nonllis");
  const pointer = join(dot, "RUNTIME/sessions", sessionKey("abc") + ".json");
  const pref = join(dot, "RUNTIME/lines", sessionKey("abc") + ".json");
  const name = JSON.parse(readFileSync(pointer, "utf8")).task;
  const flat = join(dot, "tasks", name);
  writeFileSync(join(flat, "prd.md"), "## Requirements\n- example\n\n## Acceptance Criteria\n- [ ] done\n");
  await call("task", { action: "finish" });
  host.env.NONLLIS_LINE = "hy";
  await prompt(host);
  await call("line", { action: "use", line: "sf" });
  await call("task", { action: "create", title: "customer" });
  const owned = JSON.parse(readFileSync(pointer, "utf8")).task;
  const snapshot = () => [pointer, pref, join(flat, "task.json"), join(dot, "tasks/lines/sf", owned, "task.json")]
    .map(file => readFileSync(file, "utf8"));
  const before = snapshot();
  expect(await call("task", { action: "start", name }, meta(), true)).toContain("belongs to sf");
  expect(snapshot()).toEqual(before);
  await call("task", { action: "finish" });
  for (const phase of ["start", "adopt"]) {
    await call("line", { action: "use", line: "sf" });
    const started = await call("task", { action: "start", name });
    expect(started).toContain(phase === "start" ? "Started" : "Adopted");
    expect(JSON.parse(readFileSync(pointer, "utf8")).line).toBeNull();
    expect(await prompt(host)).toContain("Line: sf (from session)");
    expect(await call("line", { action: "clear" })).toContain("Line: hy (from NONLLIS_LINE)");
    expect(await prompt(host)).toContain("Task: " + name);
    await call("task", { action: "finish" });
  }
});

it("关闭时从项目外首次初始化到任务开发均只注入单模型工作流，重开恢复原策略", async () => {
  const { host } = fixture();
  const home = host.env.CODEX_HOME!;
  mkdirSync(home);
  const file = join(home, "nonllis-delegate.disabled");
  writeFileSync(file, "nonllis delegate off\n");
  expect(await prompt(host)).toContain("Delegation: off");
  const call = await connect(host);
  const init = await call("init");
  expect(init).toContain("Delegation: off");
  expect(init).not.toContain("主会话调度");
  expect(await prompt(host)).toContain("Status: no_task");
  await call("task", { action: "create", title: "solo", tier: "large" });
  const planning = await prompt(host);
  expect(planning).toContain("Status: planning");
  expect(planning).toContain("get approval");
  expect(planning).not.toMatch(/acp_|Dispatch paths:/);
  const tasks = join(host.cwd, ".nonllis/tasks");
  const name = readdirSync(tasks).find(n => n.endsWith("-solo"))!;
  writeFileSync(join(tasks, name, "prd.md"), "## Requirements\n- Example requirement\n## Acceptance Criteria\n- [ ] Example criterion\n");
  await call("task", { action: "start", name });
  for (const source of ["startup", "resume", "compact"]) {
    const result = await runHook({ hook_event_name: "SessionStart", source, session_id: "abc", cwd: host.cwd }, host);
    const text = result.hookSpecificOutput?.additionalContext;
    expect(text).toContain("Delegation: off");
    expect(text).not.toMatch(/主会话调度|acp_|Dispatch paths:/);
    if (source === "compact") expect(text).toContain("Tier: large");
  }
  const state = await prompt(host);
  expect(state).toContain("Tier: large");
  expect(state).toContain("review every diff line");
  expect(state).not.toMatch(/acp_|Dispatch paths:|independent review/);
  rmSync(file);
  expect(await prompt(host)).toContain("Dispatch paths:");
  expect(await prompt(host, "abc", "t", "SessionStart")).toContain("主会话调度");
});

it("review 模式项目外首次初始化到收尾保留独立评审且不鼓励其他角色", async () => {
  const { host } = fixture();
  const home = host.env.CODEX_HOME!;
  mkdirSync(home);
  writeFileSync(join(home, "nonllis-delegate.review"), "nonllis delegate review\n");
  const outside = await prompt(host);
  expect(outside).toContain("Delegation: review.");
  expect(outside).toContain("acp_reviewer");
  expect(outside).not.toContain("主会话调度");
  expect(outside).not.toContain("Use Codex agents for host-specific delegation");
  const call = await connect(host);
  const init = await call("init");
  expect(init).toContain("Delegation: review.");
  expect(init).toContain("acp_reviewer");
  expect(init).not.toContain("主会话调度");
  expect(init).not.toContain("Use Codex agents for host-specific delegation");
  const state = await prompt(host);
  expect(state).toContain("Status: no_task");
  expect(state).toContain("Delegation: review.");
  expect(state).toContain("acp_reviewer");
  expect(state).not.toMatch(/acp_(researcher|planner|oracle|worker)\b|主会话调度/);
  for (const source of ["startup", "resume", "compact"]) {
    const result = await runHook({ hook_event_name: "SessionStart", source, session_id: "abc", turn_id: "t", cwd: host.cwd }, host);
    const startup = result.hookSpecificOutput?.additionalContext;
    expect(startup).toContain("Delegation: review.");
    expect(startup).toContain("acp_reviewer");
    expect(startup).not.toMatch(/acp_(researcher|planner|oracle|worker)\b|主会话调度/);
  }
  git(host.cwd, "init", "-q", "-b", "main");
  git(host.cwd, "config", "user.email", "test@example.com");
  git(host.cwd, "config", "user.name", "test");
  git(host.cwd, "commit", "-qm", "initial", "--allow-empty");
  const created = await call("task", { action: "create", title: "review-only", slug: "review-only", tier: "large" });
  const name = created.match(/Created \.nonllis\/tasks\/([^\n]+)/)![1];
  const taskDir = join(host.cwd, ".nonllis/tasks", name);
  writeFileSync(join(taskDir, "prd.md"), "## Requirements\n\n- Example\n\n## Acceptance Criteria\n\n- [ ] Done\n");
  await call("task", { action: "start", name });
  git(host.cwd, "add", "--", ".nonllis");
  git(host.cwd, "commit", "-qm", `work\n\nTask: ${name}`);
  const oid = git(host.cwd, "rev-parse", "HEAD");
  const selfReview = {
    name,
    summary: "review fixture",
    tests: ["npm test passed"],
    review: { kind: "self", outcome: "passed", conclusion: "逐行核对 diff 与回归结果，全部通过", commits: [oid] },
  };
  expect(await call("task", { action: "close", ...selfReview }, meta(), true))
    .toMatch(/independent review is required \(tier=large\)/);
  const independent = {
    ...selfReview,
    review: {
      kind: "independent", outcome: "passed",
      source: "thread: fixture reviewer (simulated, not a real identity)",
      conclusion: "逐项核对 diff、Task 归属与回归结果，模拟独立评审通过",
      commits: [oid],
    },
  };
  const closed = await call("task", { action: "close", ...independent });
  expect(closed).toContain(`Closed ${name}`);
  expect(closed).toContain("Work commits: 1");
});

it("start 同轮 Next 提示按宿主映射技能名，项目覆盖与自定义文本逐字保留", async () => {
  const { host } = fixture();
  await prompt(host);
  const call = await connect(host);
  await call("init");
  const created = await call("task", { action: "create", title: "next", slug: "next" });
  expect(created).toContain("$nonllis:nonllis-start plan");
  const name = created.match(/Created \.nonllis\/tasks\/(.+)/)![1];
  const taskDir = join(host.cwd, ".nonllis", "tasks", name);
  writeFileSync(join(taskDir, "prd.md"), "## Requirements\n\n- Write tests\n\n## Acceptance Criteria\n\n- [ ] Tests pass\n");

  const first = await call("task", { action: "start", name });
  expect(first).toContain(`Read ${join(taskDir, "prd.md")} per $nonllis:nonllis-check prepare. Verify after edits.`);
  expect(first).toContain("If asked to defer commit or archive, do not commit, archive or call nonllis_journal.");
  expect(first).not.toContain("per nonllis-check prepare");
  expect(first).toContain("independent read-only `acp_reviewer`");
  expect(first).toContain("no added test coverage");
  expect(first).toContain("即使暂缓提交");

  const again = await call("task", { action: "start", name });
  expect(again).toContain(`Read ${join(taskDir, "prd.md")} per $nonllis:nonllis-check prepare. Verify after edits.`);

  await prompt(host, "adopt");
  const adopted = await call("task", { action: "start", name }, meta("adopt"));
  expect(existsSync(join(host.cwd, ".nonllis/RUNTIME/sessions", sessionKey("adopt") + ".json"))).toBe(true);
  expect(adopted).toContain("Adopted " + name);
  expect(adopted).toContain(`Read ${join(taskDir, "prd.md")} per $nonllis:nonllis-check prepare. Verify after edits.`);

  writeFileSync(join(host.cwd, ".nonllis/workflow.md"), "[workflow-state:in_progress]\nWait for special approval before implementation.\n[/workflow-state:in_progress]\n");
  const custom = await call("task", { action: "start", name });
  expect(custom).toContain(`Read ${join(taskDir, "prd.md")} and follow the project workflow in ${join(host.cwd, ".nonllis/workflow.md")}`);
  expect(custom).toContain("Do not bypass its approval gates");
  expect(custom).not.toContain("$nonllis:");
  expect(custom).toContain("If asked to defer commit or archive, do not commit, archive or call nonllis_journal.");
});

it("设置损坏时三个阶段都暂停派发，保留独立评审门禁", async () => {
  const { host } = fixture();
  const home = host.env.CODEX_HOME!;
  mkdirSync(home);
  writeFileSync(join(home, "nonllis-delegate.disabled"), "tampered");
  const state = async (stage: string) => {
    const text = await prompt(host);
    expect(text).toContain("Status: " + stage);
    expect(text).toContain("暂停派发");
    expect(text).not.toMatch(/Delegation: off|delegate even one|acp_|Dispatch paths:|review every diff line/);
    return text;
  };
  await prompt(host);
  const call = await connect(host);
  await call("init");
  await state("no_task");
  await call("task", { action: "create", title: "invalid", tier: "large" });
  await state("planning");
  const tasks = join(host.cwd, ".nonllis/tasks");
  const name = readdirSync(tasks).find(n => n.endsWith("-invalid"))!;
  writeFileSync(join(tasks, name, "prd.md"), "## Requirements\n- Example requirement\n## Acceptance Criteria\n- [ ] Example criterion\n");
  const started = await call("task", { action: "start", name });
  expect(started).toContain("Keep required reviews pending");
  expect(started).not.toContain("nonllis-check prepare");
  expect(await state("in_progress")).toContain("Missing required reviews block commits");
});

it("旧工具表跨越 Workflow 切换仍拒写，损坏设置可查状态，恢复需新会话", async () => {
  const { host } = fixture();
  const call = await connect(host);
  await prompt(host);
  const home = host.env.CODEX_HOME!;
  mkdirSync(home);
  const flag = join(home, "nonllis-workflow.disabled");
  writeFileSync(flag, "nonllis workflow off\n");
  expect(await call("init", {}, meta(), true)).toContain("mismatch");
  await prompt(host);
  expect(await call("init", {}, meta(), true)).toContain("Workflow");
  expect(readdirSync(host.cwd)).toEqual([]);
  const dot = join(host.cwd, ".nonllis");
  mkdirSync(join(dot, "spec"), { recursive: true });
  writeFileSync(join(dot, "spec/index.md"), "# Specs");
  writeFileSync(join(host.cwd, "AGENTS.md"), "- Tasks: test — create via nonllis_task before modifying files");
  writeFileSync(flag, "bad");
  const blocked = await prompt(host);
  expect(blocked).toContain("AGENTS.md");
  expect(blocked).toContain("[nonllis-warning]");
  const read = await connect(host);
  expect(await read("task", { action: "status" })).toContain("Workflow blocked");
  expect(await read("worktree", { action: "status" })).toBeTruthy();
  for (const [name, args] of [
    ["init", {}], ["journal", { title: "manual", summary: "forbidden" }],
    ...["up", "down", "merge"].map(action => ["worktree", { action }] as const),
    ...["use", "clear"].map(action => ["line", { action }] as const),
    ...["current", "list", "create", "start", "archive", "close", "finish"].map(action => ["task", { action }] as const),
  ] as const) expect(await read(name, args, meta(), true)).toContain("Workflow: off");
  rmSync(flag);
  await prompt(host);
  expect(await read("init", {}, meta(), true)).toContain("Workflow");
  expect(readdirSync(dot)).toEqual(["spec"]);
  expect(readFileSync(join(dot, "spec/index.md"), "utf8")).toBe("# Specs");
});

it("Core 只读定位客户线，显式错线不返回其他客户的代码根", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"));
  host.cwd = fx.platform;
  host.env.NONLLIS_LINE = "hy";
  const create = await connect(host);
  await prompt(host);
  await create("task", { action: "create", title: "HY", slug: "query" });
  const name = readdirSync(join(host.cwd, ".nonllis/tasks/lines/hy"))[0];
  mkdirSync(host.env.CODEX_HOME!);
  writeFileSync(join(host.env.CODEX_HOME!, "nonllis-workflow.disabled"), "nonllis workflow off\n");
  const call = await connect(host);
  await prompt(host, "other");
  expect(await call("task", { action: "status", name }, meta("other"))).toContain(fx.lineRepo("hy", "backend"));
  expect(await call("line", { action: "current" }, meta("other"))).toContain("hy");
  expect(await call("line", { action: "list" }, meta("other"))).toContain("yt");
  expect(await call("line", { action: "use", line: "yt" }, meta("other"), true)).toContain("Workflow");
  host.env.NONLLIS_LINE = "yt";
  await prompt(host, "other");
  expect(await call("task", { action: "status", name }, meta("other"), true)).toMatch(/line/i);
  expect(existsSync(join(host.cwd, ".nonllis/RUNTIME/lines"))).toBe(false);
});

it("Delegate 改变后 Codex 旧轮次和缓存的 MCP 均不得沿用旧权限", async () => {
  const { host } = fixture();
  const home = host.env.CODEX_HOME!;
  mkdirSync(home);
  writeFileSync(join(home, "nonllis-delegate.disabled"), "nonllis delegate off\n");
  const call = await connect(host);
  await prompt(host);
  rmSync(join(home, "nonllis-delegate.disabled"));
  writeFileSync(join(home, "nonllis-delegate.review"), "nonllis delegate review\n");
  expect(await call("init", {}, meta(), true)).toContain("mismatch");
  await prompt(host);
  expect(await call("init", {}, meta(), true)).toContain("派发设置");
  expect(readdirSync(host.cwd)).toEqual([]);
  expect(await (await connect(host))("init")).toContain("Delegation: review");
});
