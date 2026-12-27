import { afterEach, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePolyrepo, type PolyrepoFixture } from "../fixtures/polyrepo.ts";
import { runWorktreeAction } from "../../extensions/nonllis/worktree.ts";
import { worktreeStateFile } from "../../extensions/nonllis/provision.ts";
import { executeTool } from "../../extensions/nonllis/tools.ts";
import { resolvePolyWorkspace } from "../../extensions/nonllis/workspace.ts";
import { renderStartup, renderState } from "../../extensions/nonllis/runtime.ts";

const fixtures: PolyrepoFixture[] = [];
afterEach(() => { for (const fx of fixtures.splice(0)) fx.cleanup(); });

function project() {
  const fx = makePolyrepo(mkdtempSync(join(tmpdir(), "session-line-")), { lines: ["sf", "hy"] });
  fixtures.push(fx);
  return fx;
}

async function session(fx: PolyrepoFixture, key = "one", cwd = fx.platform) {
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, cwd, key, {});
  const ctx = { ws, exec: fx.exec, cwd, packageRoot: process.cwd() };
  const call = async (tool: string, params: Record<string, unknown>, ok = true) => {
    const result = await executeTool(tool, params, ctx);
    const output = result.ok ? result.text : result.error;
    expect(result.ok, output).toBe(ok);
    return output;
  };
  return {
    line: (action: string, line?: string, ok = true) => call("nonllis_line", { action, line }, ok),
    create: (line?: string, ok = true, slug = "review") => call("nonllis_task", { action: "create", title: "Review", slug, line }, ok),
    task: (action: string, name?: string) => call("nonllis_task", { action, name }),
    startup: () => renderStartup(ws, fx.exec, process.cwd()),
  };
}

it("根目录显式创建不留默认，未选线接续、清除和跨项目隔离", async () => {
  const fx = project();
  const one = await session(fx);
  const created = await one.create("sf");
  const name = created.match(/tasks\/lines\/sf\/(\S+)/)![1];
  expect(await one.task("finish")).toContain("Line: (none");
  expect(await one.task("list")).toContain(name);
  writeFileSync(join(fx.platform, ".nonllis/tasks/lines/sf", name, "prd.md"),
    "## Requirements\n- example\n\n## Acceptance Criteria\n- [ ] done\n");
  expect(await one.task("start", name)).toContain("DMS/SF/main");
  expect(await one.line("current")).toContain("from active task");
  await one.task("finish");
  await one.line("use", "hy");
  expect(await one.line("list")).toContain("*hy, sf");
  expect(await (await session(project())).line("current")).toContain("Line: (none");
  expect(await (await session(fx)).startup()).toContain("DMS/HY/main");
  expect(await one.line("clear")).toContain("Line: (none");
  expect(await one.create(undefined, false)).toContain("already exists");
  expect(await one.create(undefined, true, "flat")).toContain("Created .nonllis/tasks/");
  expect(readdirSync(join(fx.platform, ".nonllis/tasks"))).toContain(name.replace(/review$/, "flat"));
});

it("非法、失效或损坏的选择不允许回退写入，可只读列出选项并恢复", async () => {
  const fx = project();
  const one = await session(fx);
  const dot = join(fx.platform, ".nonllis");
  const pref = join(dot, "RUNTIME/lines/one.json");
  symlinkSync(fx.tmp, fx.lineDir("escape"), "dir");
  for (const bad of ["", ".git", "../sf", "unknown", "escape"]) {
    expect(await one.line("use", bad, false)).toContain("hy, sf");
    expect(await one.create(bad, false)).toContain("hy, sf");
  }
  expect(existsSync(pref)).toBe(false);
  await one.line("use", "sf");
  renameSync(fx.lineDir("sf"), join(fx.tmp, "gone"));
  expect(await one.create(undefined, false)).toContain("Available lines: hy");
  expect(await one.startup()).toContain("[nonllis-warning]");
  expect(JSON.parse(readFileSync(pref, "utf8")).line).toBe("sf");
  writeFileSync(pref, "{");
  expect(await one.line("list")).toContain("Available lines: hy");
  expect(await one.create(undefined, false)).toContain("Invalid saved");
  expect(readFileSync(pref, "utf8")).toBe("{");
  await one.line("use", "hy");
  await one.line("clear");
  expect(existsSync(pref)).toBe(false);
  expect(readdirSync(join(dot, "tasks"))).toEqual([]);
  mkdirSync(join(dot, "tasks/lines"));
  symlinkSync(fx.tmp, join(dot, "tasks/lines/hy"), "dir");
  expect(await one.create("hy", false)).toContain("Invalid task directory");
});

it("恢复 cwd 并拒绝无可靠身份的偏好、无清单与未配置客户线的显式选线", async () => {
  const fx = project();
  const one = await session(fx, "one", fx.lineDir("hy"));
  await one.line("use", "sf");
  expect(await one.line("clear")).toContain("hy (from cwd)");
  expect(await (await session(fx, "default")).line("use", "sf", false)).toContain("stable session");
  fx.writeReposJson({ repos: [{ id: "backend", path: "backend" }] });
  for (const key of ["poly", "single"]) {
    const s = await session(fx, key);
    expect(await s.line("use", "sf", false)).toContain("lines configuration");
    expect(await s.create("sf", false)).toContain("lines configuration");
    fx.removeReposJson();
  }
});

it("已选线后撤掉 lines 或整个清单，恢复会话必须先清除失效选择", async () => {
  for (const removeManifest of [false, true]) {
    const fx = project();
    const dot = join(fx.platform, ".nonllis");
    const pref = join(dot, "RUNTIME/lines/one.json");
    const before = await session(fx);
    await before.line("use", "sf");
    const saved = readFileSync(pref);
    if (removeManifest) fx.removeReposJson();
    else fx.writeReposJson({ repos: [{ id: "backend", path: "backend" }] });
    const resumed = await session(fx);
    expect(await resumed.create(undefined, false)).toContain("nonllis_line clear");
    expect(readFileSync(pref)).toEqual(saved);
    expect(readdirSync(join(dot, "tasks"))).toEqual([]);
    expect(existsSync(join(dot, "RUNTIME/sessions/one.json"))).toBe(false);
    await resumed.line("clear");
    expect(existsSync(pref)).toBe(false);
    expect(await resumed.create()).toMatch(/Created .nonllis\/tasks\/\d\d-\d\d-review/);
  }
});

it("移除客户线配置后仍保护活动线任务，清除偏好不能绕过归属", async () => {
  for (const removeManifest of [false, true]) {
    for (const saved of [false, true]) {
      const fx = project();
      const dot = join(fx.platform, ".nonllis");
      const pointer = join(dot, "RUNTIME/sessions/one.json");
      const before = await session(fx);
      if (saved) await before.line("use", "sf");
      await before.create(saved ? undefined : "sf");
      const original = readFileSync(pointer, "utf8");
      const name = JSON.parse(original).task;
      const task = join(dot, "tasks/lines/sf", name, "task.json");
      const json = readFileSync(task);
      if (removeManifest) fx.removeReposJson();
      else fx.writeReposJson({ repos: [{ id: "backend", path: "backend" }] });
      const resumed = await session(fx);
      if (saved) await resumed.line("clear");
      expect(await resumed.startup()).toContain("Restore repos.json lines");
      expect(await resumed.create(undefined, false, "different")).toContain("belongs to sf");
      expect(readFileSync(pointer, "utf8")).toBe(original);
      expect(readFileSync(task)).toEqual(json);
      expect(readdirSync(join(dot, "tasks"))).toEqual(["lines"]);
    }
  }
});

it.each(["pi", "codex"] as const)("%s Core 从旧指针的任务目录识别已撤除的客户线，配置恢复后重新定位", async host => {
  const fx = project();
  await (await session(fx, "old")).create("sf");
  const pointer = join(fx.platform, ".nonllis/RUNTIME/sessions/old.json");
  const legacy = JSON.parse(readFileSync(pointer, "utf8"));
  delete legacy.line;
  delete legacy.cwd;
  writeFileSync(pointer, JSON.stringify(legacy));
  const file = join(fx.platform, ".nonllis/tasks/lines/sf", legacy.task, "task.json");
  const original = readFileSync(file, "utf8");
  const config = JSON.parse(readFileSync(fx.reposJson, "utf8"));
  const capabilities = { host, workflow: "off", delegation: "review" } as const;
  const reports = async () => {
    const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "old", {});
    const ctx = { ws, exec: fx.exec, cwd: fx.platform, packageRoot: process.cwd(), capabilities };
    const named = await executeTool("nonllis_task", { action: "status", name: legacy.task }, ctx);
    return [await renderStartup(ws, fx.exec, ctx.packageRoot, capabilities),
      await renderState(ws, fx.exec, ctx.packageRoot, { capabilities }), named.ok ? named.text : named.error];
  };
  fx.writeReposJson({ ...config, lines: undefined });
  for (const text of await reports()) {
    expect(text).toContain("Restore repos.json lines");
    expect(text).not.toContain(fx.backend);
  }
  fx.removeReposJson();
  for (const text of await reports()) expect(text).toContain("Restore repos.json lines");
  fx.writeReposJson(config);
  for (const text of await reports()) expect(text).toContain(fx.lineRepo("sf", "backend"));
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(readFileSync(pointer, "utf8")).toBe(JSON.stringify(legacy));
});

it.each(["pi", "codex"] as const)("%s Core 接受与客户线并列的主检出", async host => {
  const fx = project();
  const main = join(fx.platform, "repos/主检出/backend");
  const hy = join(fx.platform, "repos/hy/backend");
  for (const dir of [main, hy]) mkdirSync(dir, { recursive: true });
  const repos = [{ id: "api", path: "backend" }];
  fx.writeReposJson({ root: "repos/主检出", repos, lines: { dir: "repos", env: "NONLLIS_LINE", repos } });
  const capabilities = { host, workflow: "off", delegation: "review" } as const;
  for (const line of [undefined, "hy"]) {
    const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "reader", { NONLLIS_LINE: line });
    const ctx = { ws, exec: fx.exec, cwd: fx.platform, packageRoot: process.cwd(), capabilities };
    expect(await renderStartup(ws, fx.exec, ctx.packageRoot, capabilities)).toContain(line ? hy : main);
    const current = await executeTool("nonllis_line", { action: "current" }, ctx);
    expect(current.ok && current.text).toContain(line ? hy : main);
    expect((await executeTool("nonllis_task", { action: "status" }, ctx)).ok).toBe(true);
  }
});

it.each(["pi", "codex"] as const)("%s Core 自定义任务树必须与本任务的记录及分支一致", async host => {
  const fx = project();
  writeFileSync(join(fx.platform, ".nonllis/worktree.json"), JSON.stringify({
    root: "trees/{line}/{slug}", branch: "wt/{line}/{slug}", members: ["backend"],
  }));
  for (const line of ["hy", "sf"]) {
    const owner = await session(fx, line, fx.lineDir(line));
    const created = await owner.create(undefined, true, line);
    const name = created.match(/tasks\/lines\/\w+\/(\S+)/)![1];
    const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.lineDir(line), line, {});
    const up = await runWorktreeAction({ action: "up", task: name }, ws, fx.exec);
    expect(up.ok, JSON.stringify(up)).toBe(true);
    writeFileSync(join(fx.platform, ".nonllis/tasks/lines", line, name, "prd.md"),
      "# Demo\n\n## Goal\n\nRead\n\n## Requirements\n\n- Locate code\n\n## Acceptance Criteria\n\n- [ ] Verified\n");
    await owner.task("start", name);
  }
  const dir = join(fx.platform, ".nonllis/tasks/lines/hy");
  const name = readdirSync(dir)[0];
  const file = join(dir, name, "task.json");
  const task = JSON.parse(readFileSync(file, "utf8"));
  expect(task.status).toBe("in_progress");
  expect(task.branch).toBe(task.worktree_bases.backend);
  const pointer = join(fx.platform, ".nonllis/RUNTIME/sessions/hy.json");
  const original = readFileSync(pointer, "utf8");
  const capabilities = { host, workflow: "off", delegation: "review" } as const;
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.lineDir("hy"), "hy", {});
  const reader = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "reader", {});
  const reports = async () => {
    const named = await executeTool("nonllis_task", { action: "status", name }, {
      ws: reader, exec: fx.exec, cwd: fx.platform, packageRoot: process.cwd(), capabilities,
    });
    const current = await executeTool("nonllis_line", { action: "current" }, {
      ws, exec: fx.exec, cwd: fx.lineDir("hy"), packageRoot: process.cwd(), capabilities,
    });
    return [named.ok ? named.text : named.error, current.ok ? current.text : current.error,
      await renderStartup(ws, fx.exec, process.cwd(), capabilities),
      await renderState(ws, fx.exec, process.cwd(), { capabilities })];
  };
  for (const text of await reports()) expect(text).toContain(join(fx.platform, "trees/hy/hy/backend"));
  const swap = () => {
    const hy = join(fx.platform, "trees/hy/hy/backend"), sf = join(fx.platform, "trees/sf/sf/backend");
    renameSync(hy, hy + "-moving");
    renameSync(sf, hy);
    renameSync(hy + "-moving", sf);
  };
  swap();
  for (const text of await reports()) expect(text).toContain("task worktree ownership");
  swap();
  for (const text of await reports()) expect(text).toContain(join(fx.platform, "trees/hy/hy/backend"));
  writeFileSync(file, JSON.stringify({ ...task, worktree_path: "trees/sf/sf" }));
  for (const text of await reports()) expect(text).toContain("task worktree ownership");
  renameSync(worktreeStateFile(fx.platform, name), file + ".state");
  for (const text of await reports()) expect(text).toContain("task worktree ownership");
  writeFileSync(file, JSON.stringify(task));
  for (const text of await reports()) expect(text).toContain(join(fx.platform, "trees/hy/hy/backend"));
  expect(readFileSync(pointer, "utf8")).toBe(original);
  expect(existsSync(join(fx.platform, ".nonllis/RUNTIME/sessions/reader.json"))).toBe(false);
});

it.each(["pi", "codex"] as const)("%s Core 无任务无线配置时按成员 ID 列出实际代码根", async host => {
  const fx = project();
  fx.writeReposJson({ repos: [{ id: "api", path: "backend" }, { id: "web", path: "frontend" }] });
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "reader", {});
  const capabilities = { host, workflow: "off", delegation: "review" } as const;
  const ctx = { ws, exec: fx.exec, cwd: fx.platform, packageRoot: process.cwd(), capabilities };
  const dot = join(fx.platform, ".nonllis");
  const before = readdirSync(dot, { recursive: true }).sort();
  const status = await executeTool("nonllis_task", { action: "status" }, ctx);
  expect(status.ok).toBe(true);
  for (const report of [await renderStartup(ws, fx.exec, ctx.packageRoot, capabilities), status.ok ? status.text : ""]) {
    expect(report).toContain("api=" + fx.backend);
    expect(report).toContain("web=" + fx.frontend);
    expect(report).not.toMatch(/nonllis_line|nonllis_task create/);
  }
  expect(readdirSync(dot, { recursive: true }).sort()).toEqual(before);
});

it.each(["pi", "codex"] as const)("%s 在未定线时只返回仍然有效的任务检出", async host => {
  const fx = project();
  await (await session(fx, "writer")).create("hy");
  const name = readdirSync(join(fx.platform, ".nonllis/tasks/lines/hy"))[0];
  const pointer = join(fx.platform, ".nonllis/RUNTIME/sessions/reader.json");
  const inspect = async () => executeTool("nonllis_task", { action: "status", name }, {
    ws: await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "reader", {}),
    exec: fx.exec, cwd: fx.platform, packageRoot: process.cwd(),
    capabilities: { host, workflow: "off", delegation: "review" },
  });
  const valid = await inspect();
  expect(valid.ok && valid.text).toContain(fx.lineRepo("hy", "backend"));
  expect(existsSync(pointer)).toBe(false);
  const writer = join(fx.platform, ".nonllis/RUNTIME/sessions/writer.json");
  const original = readFileSync(writer, "utf8");
  await fx.git(["worktree", "remove", fx.lineRepo("hy", "frontend")], fx.frontend);
  const fallback = await inspect();
  expect(fallback.ok && fallback.text).toContain("PRD: " + join(fx.platform, ".nonllis/tasks/lines/hy", name, "prd.md"));
  expect(fallback.ok && fallback.text).toContain(fx.lineRepo("hy", "backend"));
  expect(fallback.ok && fallback.text).toContain("frontend=" + fx.frontend + " (main checkout fallback");
  expect(readFileSync(writer, "utf8")).toBe(original);
  expect(existsSync(pointer)).toBe(false);
  const backend = fx.lineRepo("hy", "backend");
  renameSync(backend, backend + "-saved");
  symlinkSync(fx.lineRepo("sf", "backend"), backend, "dir");
  expect((await inspect()).ok).toBe(false);
  renameSync(fx.lineDir("hy"), fx.lineDir("saved"));
  symlinkSync(fx.lineDir("sf"), fx.lineDir("hy"), "dir");
  const redirected = await inspect();
  expect(redirected.ok).toBe(false);
  expect(JSON.stringify(redirected)).not.toContain(fx.lineRepo("sf", "backend"));
  const file = join(fx.platform, ".nonllis/repos.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  delete config.lines;
  writeFileSync(file, JSON.stringify(config));
  const removed = await inspect();
  expect(removed.ok).toBe(false);
  expect(JSON.stringify(removed)).toMatch(/line/i);
  expect(existsSync(pointer)).toBe(false);
});

it.each(["pi", "codex"] as const)("%s Core 不能通过占位线名跨线定位", async host => {
  const fx = makePolyrepo(mkdtempSync(join(tmpdir(), "session-line-")), { lines: ["hy", "x"] });
  fixtures.push(fx);
  await (await session(fx, "writer")).create("hy");
  const name = readdirSync(join(fx.platform, ".nonllis/tasks/lines/hy"))[0];
  const pointer = join(fx.platform, ".nonllis/RUNTIME/sessions/writer.json");
  const original = readFileSync(pointer, "utf8");
  const config = JSON.parse(readFileSync(fx.reposJson, "utf8"));
  config.lines.repos[0].path = "../x/backend";
  fx.writeReposJson(config);
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "reader", {});
  const result = await executeTool("nonllis_task", { action: "status", name }, {
    ws, exec: fx.exec, cwd: fx.platform, packageRoot: process.cwd(),
    capabilities: { host, workflow: "off", delegation: "review" },
  });
  expect(!result.ok && result.error).toContain("must resolve inside the line directory");
  expect(JSON.stringify(result)).not.toContain(fx.lineRepo("x", "backend"));
  expect(readFileSync(pointer, "utf8")).toBe(original);
  expect(existsSync(join(fx.platform, ".nonllis/RUNTIME/sessions/reader.json"))).toBe(false);
});

it.each(["pi", "codex"] as const)("%s 关联检出从主根解析多仓任务树和客户线", async host => {
  const fx = project();
  const checkout = join(fx.platform, "linked");
  await fx.git(["worktree", "add", "-q", "--detach", checkout, "HEAD"], fx.platform);
  mkdirSync(join(checkout, "lines/hy/backend"), { recursive: true });
  const name = "12-24-bound";
  const dir = join(checkout, ".nonllis/tasks/lines/hy", name);
  mkdirSync(dir, { recursive: true });
  const inspect = async (path: string) => {
    writeFileSync(join(dir, "task.json"), JSON.stringify({
      name, title: name, status: "planning", line: "hy", worktree_path: path,
      worktree_bases: { backend: "DMS/HY/main" },
    }));
    const ws = await resolvePolyWorkspace(fx.exec, checkout, checkout, "reader", {});
    expect(ws.repoRoot).toBe(fx.platform);
    expect(ws.checkoutRoot).toBe(checkout);
    return executeTool("nonllis_task", { action: "status", name }, {
      ws, exec: fx.exec, cwd: checkout, packageRoot: process.cwd(),
      capabilities: { host, workflow: "off", delegation: "review" },
    });
  };
  const wrong = await inspect("lines/sf");
  expect(!wrong.ok && wrong.error).toContain("Invalid customer line for task worktree");
  expect(JSON.stringify(wrong)).not.toContain(fx.lineRepo("sf", "backend"));
  const nested = join(checkout, "lines/sf/backend");
  await fx.git(["worktree", "add", "-q", "--detach", nested, "HEAD"], fx.backend);
  const other = await inspect("linked/lines/sf");
  expect(!other.ok && other.error).toContain("Invalid customer line for task worktree");
  expect(JSON.stringify(other)).not.toContain(nested);
  const good = join(fx.platform, "lines/hy/wt/safe/backend");
  await fx.git(["worktree", "add", "-q", "--detach", good, "HEAD"], fx.backend);
  const correct = await inspect("lines/hy/wt/safe");
  expect(correct.ok && correct.text).toContain(good);
  await fx.git(["worktree", "remove", good], fx.backend);
  mkdirSync(good);
  await fx.git(["init", "-q"], good);
  const replaced = await inspect("lines/hy/wt/safe");
  expect(!replaced.ok && replaced.error).toContain("task worktree ownership");
  expect(JSON.stringify(replaced)).not.toContain(good);
  for (const root of [fx.platform, checkout]) expect(existsSync(join(root, ".nonllis/RUNTIME/sessions/reader.json"))).toBe(false);
});

it.each(["pi", "codex"] as const)("%s Core 启动、切线查询与任务树共用只读边界", async host => {
  const fx = project();
  const capabilities = { host, workflow: "off", delegation: "review" } as const;
  const inspect = async (key: string, line?: string) => {
    const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, key, { NONLLIS_LINE: line });
    const ctx = { ws, cwd: fx.platform, exec: fx.exec, packageRoot: process.cwd(), capabilities };
    const reports = [await renderStartup(ws, fx.exec, ctx.packageRoot, capabilities)];
    if (key === "writer") reports.push(await renderState(ws, fx.exec, ctx.packageRoot, { capabilities }));
    for (const action of ["list", "current"]) {
      const result = await executeTool("nonllis_line", { action }, ctx);
      reports.push(result.ok ? result.text : result.error);
    }
    for (const report of reports) {
      expect(report).not.toMatch(/nonllis_line use|starting one adopts|nonllis_task create|or clear/);
      expect(report).not.toContain(fx.lineRepo("sf", "backend"));
    }
    return reports;
  };
  for (const report of await inspect("reader")) expect(report).toContain("nonllis_line list");
  await (await session(fx, "writer")).create("hy");
  const tasks = join(fx.platform, ".nonllis/tasks/lines/hy");
  const name = readdirSync(tasks)[0];
  const file = join(tasks, name, "task.json");
  const task = JSON.parse(readFileSync(file, "utf8"));
  mkdirSync(join(fx.platform, "trees/wt"), { recursive: true });
  symlinkSync(fx.lineRepo("sf", "backend"), join(fx.platform, "trees/wt/backend"), "dir");
  writeFileSync(file, JSON.stringify({ ...task, worktree_path: "trees/wt", worktree_bases: { backend: "DMS/HY/main" } }));
  for (const report of await inspect("writer")) expect(report).toMatch(/linked task worktree/);
  const locate = async () => executeTool("nonllis_task", { action: "status", name }, {
    ws: await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "reader", {}),
    exec: fx.exec, cwd: fx.platform, packageRoot: process.cwd(), capabilities,
  });
  const linked = await locate();
  expect(!linked.ok && linked.error).toContain("linked task worktree");
  const bind = (path: string) => writeFileSync(file, JSON.stringify({
    ...task, worktree_path: path, worktree_bases: { backend: "DMS/HY/main" },
  }));
  bind("lines/sf");
  for (const report of await inspect("writer")) expect(report).toMatch(/Invalid customer line for task worktree/);
  const wrong = await locate();
  expect(!wrong.ok && wrong.error).toContain("Invalid customer line for task worktree");
  const good = join(fx.platform, "lines/hy/wt/good/backend");
  await fx.git(["worktree", "add", "-q", "--detach", good, "HEAD"], fx.backend);
  bind("lines/hy/wt/good");
  for (const report of await inspect("writer")) expect(report).toContain(good);
  const valid = await locate();
  expect(valid.ok && valid.text).toContain(good);
  await fx.git(["worktree", "remove", good], fx.backend);
  mkdirSync(good);
  await fx.git(["init", "-q"], good);
  for (const report of await inspect("writer")) {
    expect(report).toContain("task worktree ownership");
    expect(report).not.toContain(good);
  }
  expect((await locate()).ok).toBe(false);
  writeFileSync(file, JSON.stringify(task));
  const config = JSON.parse(readFileSync(fx.reposJson, "utf8"));
  config.lines.repos = config.lines.repos.filter((member: { id: string }) => member.id === "backend");
  fx.writeReposJson(config);
  const shared = await locate();
  expect(shared.ok && shared.text).toContain(fx.frontend);
  renameSync(fx.frontend, fx.frontend + "-old");
  symlinkSync(fx.lineRepo("sf", "frontend"), fx.frontend, "dir");
  for (const report of await inspect("writer")) expect(report).toContain("Invalid main repository path");
  const invalid = await locate();
  expect(!invalid.ok && invalid.error).toContain("Invalid main repository path");
  renameSync(fx.frontend, fx.frontend + "-link");
  renameSync(fx.frontend + "-old", fx.frontend);
  const backend = fx.lineRepo("hy", "backend");
  renameSync(backend, backend + "-old");
  symlinkSync(fx.lineRepo("sf", "backend"), backend, "dir");
  for (const report of await inspect("reader", "hy")) expect(report).toMatch(/Invalid host line/);
  expect(existsSync(join(fx.platform, ".nonllis/RUNTIME/sessions/reader.json"))).toBe(false);
});

it.each(["sf", null])("平铺任务启动检查分支时改选 %s，保留成功状态且不返回过时的规范或仓库路径", async line => {
  const fx = project();
  const meta = join(fx.platform, ".nonllis");
  const key = "start-switch";
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, key, {});
  const sessionTools = await session(fx, key);
  const created = await sessionTools.create();
  const name = created.match(/tasks\/(\S+)/)![1];
  const dir = join(meta, "tasks", name);
  writeFileSync(join(dir, "prd.md"), "## Requirements\n- change\n## Acceptance Criteria\n- [ ] checked\n## Planned Paths\n- `backend/src/x`\n");
  for (const layer of ["shared", "lines/hy", "lines/sf"]) {
    const base = join(meta, "spec", layer);
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, "change.md"), "---\napplies-to:\n  - backend/src\nread-when: start\n---\n");
  }
  await sessionTools.line("use", "hy");
  const preference = join(meta, "RUNTIME/lines", key + ".json");
  let switched = false;
  const started = await executeTool("nonllis_task", { action: "start" }, {
    ws, packageRoot: process.cwd(), cwd: fx.platform,
    exec: async (cmd, args, opts) => {
      if (!switched && opts?.cwd === fx.lineRepo("hy", "backend")) {
        switched = true;
        if (line) writeFileSync(preference, JSON.stringify({ line }));
        else rmSync(preference);
      }
      return fx.exec(cmd, args, opts);
    },
  });
  expect(switched).toBe(true);
  expect(JSON.parse(readFileSync(join(dir, "task.json"), "utf8")).status).toBe("in_progress");
  expect(started.ok).toBe(true);
  if (started.ok) {
    expect(started.text).toContain("[nonllis-warning]");
    expect(started.text).not.toMatch(/lines\/hy|DMS\/HY|Specs to read:/);
  }
  const fresh = await sessionTools.task("start", name);
  expect(fresh).toContain("shared/change.md");
  expect(fresh.includes("lines/sf/change.md")).toBe(line === "sf");
  expect(fresh).not.toContain("lines/hy/change.md");
});
