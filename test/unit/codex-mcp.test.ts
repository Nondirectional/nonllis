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
  return { root, host: { cwd, env: {}, packageRoot: process.cwd(), dataDir: join(root, "private") } as Host };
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

it("客户线不一致时拒写，同一目录正确透传成员仓分支、spec 与日志提交", async () => {
  const { root, host } = fixture();
  const fx = makePolyrepo(join(root, "poly"));
  host.cwd = fx.platform;
  const call = await connect(host);
  await prompt({ ...host, env: { NONLLIS_LINE: "hy" } });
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
