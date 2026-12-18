import { afterEach, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePolyrepo, type PolyrepoFixture } from "../fixtures/polyrepo.ts";
import { executeTool } from "../../extensions/nonllis/tools.ts";
import { resolvePolyWorkspace } from "../../extensions/nonllis/workspace.ts";
import { renderStartup } from "../../extensions/nonllis/runtime.ts";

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
