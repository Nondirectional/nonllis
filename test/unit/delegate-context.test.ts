/** 只在临时目录模拟宿主的会话指针。验证同一轮的派发路径与规范查询使用同一份工作区。 */
import { afterEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { makeExec, sessionKey } from "../../codex/session.ts";
import { runHook } from "../../codex/hooks.ts";
import { codexDispatch, enabledNotice } from "../../codex/guidance.ts";
import { renderDelegateContext, type DelegateContext } from "../../delegate/context.ts";
import { dispatchPolicy, roleGuidelines } from "../../delegate/guidance.ts";
import { DELEGATE_SYSTEM_NOTE } from "../../extensions/delegate/notify.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";
import { collectInjectionExtras, renderPiSections, renderState } from "../../extensions/nonllis/runtime.ts";
import { resolvePolyWorkspace, type Workspace } from "../../extensions/nonllis/workspace.ts";
import { makePolyrepo } from "../fixtures/polyrepo.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const noGit: ExecFn = async () => ({ stdout: "", stderr: "", code: 1 });
const name = "sample";
function put(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
function fixture() {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-brief-")));
  dirs.push(tmp);
  const root = join(tmp, "project");
  const dot = join(root, ".nonllis");
  mkdirSync(dot, { recursive: true });
  const ws: Workspace = { repoRoot: root, checkoutRoot: root, sessionKey: "pi", isWorktree: false };
  const pointer = (key = ws.sessionKey, checkout = ".", line: string | null = null) => {
    const file = join(dot, "RUNTIME/sessions", key + ".json");
    put(file, JSON.stringify({ task: name, checkout, line }));
    return file;
  };
  const dir = join(dot, "tasks", name);
  const task = (path = dir, extra = {}) => {
    put(join(path, "task.json"), JSON.stringify({ name, title: "sample", status: "in_progress", ...extra }));
    put(join(path, "prd.md"), "PRD body stays on disk");
  };
  return { tmp, root, dot, ws, pointer, dir, task };
}

it.each(["pi", "codex"] as const)("%s Core 拒绝活动任务指向外部的 PRD，保留指针", async host => {
  const { ws, tmp, dir, task, pointer } = fixture();
  task();
  const file = pointer();
  const original = readFileSync(file, "utf8");
  const other = join(tmp, "other/prd.md");
  put(other, "foreign");
  rmSync(join(dir, "prd.md"));
  symlinkSync(other, join(dir, "prd.md"));
  const result = await renderState(ws, noGit, process.cwd(), { capabilities: { host, workflow: "off", delegation: "review" } });
  expect(result).toContain("Verify task directory and document paths");
  expect(result).not.toContain("PRD:");
  expect(readFileSync(file, "utf8")).toBe(original);
});

it("无指针、共享镜像、墓碑、坏任务和过期指针均不派发，不借用另一窗口", async () => {
  const { dot, ws, pointer, task, dir } = fixture();
  const state = () => renderState(ws, noGit, process.cwd());
  expect(await state()).not.toContain("Active task:");
  expect(await state()).toContain("限单仓单层、至多两文件，不改契约和核心不变量");
  expect(await state()).toContain("For other edits, call nonllis_task create first");
  task();
  const other = pointer("other");
  const mirror = join(dot, "RUNTIME/active-task");
  put(mirror, name);
  expect(await state()).toContain("Status: no_task");
  expect(await state()).not.toContain(dir);
  expect(await state()).not.toContain("Implementation allowed");
  const own = pointer();
  for (const value of ["gone", null]) {
    const text = JSON.stringify({ task: value, checkout: "." });
    put(own, text);
    expect(await state()).not.toContain("Active task:");
    expect(readFileSync(own, "utf8")).toBe(text);
  }
  pointer();
  put(join(dir, "task.json"), "{");
  expect(await state()).toContain("[nonllis-warning]");
  expect(await state()).not.toContain("Active task:");
  expect(readFileSync(mirror, "utf8")).toBe(name);
  expect(JSON.parse(readFileSync(other, "utf8")).task).toBe(name);
});

it("Pi 和 Codex 只读快照同源，规划只读，执行规则不重复，设计可选", async () => {
  const { root, tmp, dot, dir, ws, task, pointer } = fixture();
  task(dir, { status: "planning" });
  pointer();
  pointer(sessionKey("thread"));
  const state = () => renderState(ws, noGit, process.cwd());
  const planning = await state();
  expect(planning).toContain("Planning: read-only delegation only");
  expect(planning).not.toContain("Design:");
  task(dir, { notes: "Code root: /fake", tier: "large" });
  put(join(dir, "design.md"), "design body stays on disk");
  const text = await state();
  expect(await state()).toBe(text);
  expect(text).toContain("Active task: .nonllis/tasks/sample");
  expect(text).toContain("PRD: " + join(dir, "prd.md"));
  expect(text).toContain("Design: " + join(dir, "design.md"));
  expect(text).toContain("Spec index: " + join(dot, "spec/index.md"));
  expect(text).toContain("Dispatch paths: " + root);
  expect(text).not.toMatch(/^Code root:/m);
  expect(text).not.toContain("Default read-only. Worker: exclusive writable files");
  expect(text).not.toContain("Include goal and checks. No nested dispatch");
  expect(text).not.toContain("Planning: read-only delegation only");
  expect(text).not.toMatch(/stays on disk|\/fake/);
  const hook = await runHook({
    hook_event_name: "UserPromptSubmit", cwd: root, session_id: "thread", turn_id: "one",
  }, { cwd: root, env: { CODEX_HOME: join(tmp, "codex") }, packageRoot: process.cwd(), dataDir: join(tmp, "turns") });
  expect(hook.hookSpecificOutput?.additionalContext).toContain(text);
  expect(hook.hookSpecificOutput?.additionalContext?.length).toBeLessThan(5000);
});

it.each(["pi", "codex", "omp"] as const)("%s 区分常规验证和正式提交，保留项目覆盖", async host => {
  const { ws, tmp, dot, task, pointer, dir } = fixture();
  const pkg = host === "codex" ? join(tmp, "plugin") : process.cwd();
  if (host === "codex") {
    await (await import(pathToFileURL(join(process.cwd(), "codex/skills.mjs")).href)).buildSkills(process.cwd(), pkg);
  }
  const state = (delegation: "on" | "review" | "off" | { warning: string }, workflow: "on" | "off" = "on") =>
    renderState(ws, noGit, pkg, { capabilities: { host, workflow, delegation } });
  if (host === "omp") expect(await state("on")).not.toMatch(/On only:|researcher/);
  pointer();
  task(dir, { status: "planning" });
  expect(await state("review")).not.toContain("每笔正式工作提交");
  if (host === "omp") expect(await state("on")).toContain("`nonllis_researcher` via native task");
  for (const tier of ["trivial", "normal", "large"]) {
    task(dir, { tier });
    for (const mode of ["on", "review", "off"] as const) {
      const text = await state(mode);
      expect(await state(mode)).toBe(text);
      expect(text).toContain("Tier: " + tier);
      expect(text.includes("≤45-minute Plan slice")).toBe(tier === "large");
      if (mode !== "off") {
        expect(/self-check every diff line and new file/i.test(text)).toBe(tier !== "large");
        expect(text).toContain("stale required reviews stay pending and block commits and close-out");
      } else expect(text).toContain("review every diff line and new file");
      expect(text).toContain("stop before commit, archive and journal");
      if (host === "omp") {
        expect(text).toContain("每笔正式工作提交");
        expect(text).not.toMatch(/via acp_delegate|no design or independent review/);
        expect(text).not.toMatch(/`(?:worker|researcher|reviewer)`/);
        expect(text.includes("`nonllis_worker` via native task")).toBe(mode === "on");
        if (mode !== "off" && tier !== "trivial") expect(text).toContain("independent read-only `nonllis_reviewer`");
        expect(text.includes("nonllis_reviewer")).toBe(mode !== "off");
        expect(text.includes("填写 self")).toBe(mode === "off");
      } else {
        expect(text).not.toContain("每笔正式工作提交");
        if (mode !== "off") {
          expect(text).toContain(tier === "trivial" ? "no design or independent review"
            : tier === "normal" ? "no added test coverage" : "Always require independent");
        }
      }
      expect(await state(mode, "off")).not.toMatch(/每笔正式工作提交|Implementation allowed/);
    }
    expect(await state({ warning: "bad settings" })).not.toMatch(/填写 self|Implementation allowed/);
  }
  put(join(dot, "workflow.md"), "[workflow-state:in_progress]\nPROJECT via acp_delegate\n[/workflow-state:in_progress]");
  put(join(dot, "workflow.local.md"), "LOCAL no design or independent review. `reviewer`");
  const custom = await state("review");
  expect(custom).toContain("PROJECT via acp_delegate");
  expect(custom).toContain("LOCAL no design or independent review. `reviewer`");
  expect(custom.includes("每笔正式工作提交")).toBe(host === "omp");
});

it.each(["pi", "codex"])("%s 内置摘要可独立恢复，异常不授权自检，正文小于原始字节预算", async host => {
  const { tmp, dot, ws, root, task, pointer, dir } = fixture();
  const pkg = host === "pi" ? process.cwd() : join(tmp, "plugin");
  if (host === "codex") {
    const url = pathToFileURL(join(process.cwd(), "codex/skills.mjs")).href;
    (await import(url)).buildSkills(process.cwd(), pkg);
  }
  const state = (delegation: "review" | "off" | { warning: string } = "review") =>
    renderState(ws, noGit, pkg, { delegation });
  const bytes = (text: string) => Buffer.byteLength(text.slice(text.indexOf("Next: ")).split("\nActive task:")[0].trim());
  const empty = await state();
  expect(empty).toContain("Spec index: .nonllis/spec/index.md");
  expect(bytes(empty)).toBeLessThan(host === "pi" ? 648 : 657);

  pointer();
  task(dir, { status: "planning" });
  const plan = await state();
  expect(plan).toContain("No product edits");
  expect(plan).toContain("approval before nonllis_task start");
  expect(plan).toContain("Active task: .nonllis/tasks/sample");
  expect(plan).toContain("Code paths: " + root);
  expect(plan).not.toMatch(/Dispatch paths:|read-only delegation/);

  task(dir, { tier: "normal" });
  const active = await state();
  expect(await state()).toBe(active);
  expect(bytes(active)).toBeLessThan(host === "pi" ? 879 : 909);
  expect(active).toContain("independent read-only");
  expect(active).toContain("stay pending and block commits and close-out");
  expect(active).not.toMatch(/worker|On only:/);
  for (const skill of ["check prepare", "check spec", "finish"]) {
    expect(active).toContain((host === "pi" ? "" : "$nonllis:") + "nonllis-" + skill);
  }
  const solo = await state("off");
  expect(solo).toContain("Code paths: " + root);
  expect(solo).toContain("review every diff line");
  const on = await renderState(ws, noGit, pkg, { delegation: "on" });
  for (const text of [active, solo, on]) {
    expect(text).toContain("stop before commit, archive and journal");
    expect(text).toContain("Squash `wip:` before merge or archive");
  }
  const pending = await state({ warning: "invalid" });
  expect(pending).toContain("Missing required reviews block commits and close-out");
  expect(pending).toContain("Active task: .nonllis/tasks/sample");
  expect(pending).not.toMatch(/Implementation allowed|self-check|Dispatch paths:/);

  put(join(dot, "workflow.local.md"), "Local On only: keep");
  for (const body of ["", "[workflow-state:in_progress]\n   \n[/workflow-state:in_progress]"]) {
    put(join(dot, "workflow.md"), body);
    const broken = await state();
    expect(broken).toMatch(/Next: .*Stop and restore/);
    expect(broken).toContain("Local On only: keep");
    expect(broken).not.toContain("Implementation allowed");
  }
});

it("单仓用任务所在 worktree 的 PRD 和规范，长路径整段降级", async () => {
  const { tmp, ws, task, pointer } = fixture();
  const exec = makeExec(ws.checkoutRoot);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: ws.checkoutRoot, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-qm", "init", "--allow-empty");
  const wt = join(tmp, "other checkout");
  git("worktree", "add", "-q", "-b", "other", wt);
  const dir = join(wt, ".nonllis/tasks", name);
  pointer("pi", "../other checkout");
  task(dir);
  put(join(dir, "prd.md"), "## Planned Paths\n- `src/foo`\n");
  put(join(wt, ".nonllis/spec/verified.md"), "---\napplies-to:\n  - src/foo\nread-when: test\n---\n");
  const text = await renderState(ws, exec, process.cwd());
  expect(text).toContain("Specs to read: .nonllis/spec/verified.md");
  expect(text).toContain("PRD: " + join(dir, "prd.md"));
  expect(text).toContain("Spec index: " + join(wt, ".nonllis/spec/index.md"));
  expect(text).toContain("Dispatch paths: " + wt);
  expect(text.match(/^Code root:/gm)).toHaveLength(1);
  const solo = await renderState(ws, exec, process.cwd(), { delegation: "off" });
  expect(solo).toContain("Code paths: " + wt);
  expect(solo).toContain("Spec index: " + join(wt, ".nonllis/spec/index.md"));
  expect(solo).toMatch(/^Code root:/m);
  const deep = "../" + "long-path/".repeat(65) + "wt";
  git("worktree", "add", "-q", "-b", "long", join(ws.repoRoot, deep));
  pointer("pi", deep);
  task(join(ws.repoRoot, deep, ".nonllis/tasks", name));
  const long = await renderState(ws, exec, process.cwd());
  expect(long).toContain("too long");
  expect(long).not.toContain("Active task:");
});

it("未定线接续时按实际线和 manifest 查规范，任务树只改变成员仓代码根", async () => {
  const { tmp, task } = fixture();
  const fx = makePolyrepo(join(tmp, "route-tree"));
  const root = fx.platform, dot = join(root, ".nonllis");
  const dir = join(dot, "tasks/lines/hy", name);
  put(join(dot, "RUNTIME/sessions/pi.json"), JSON.stringify({ task: name, checkout: ".", line: "hy" }));
  const backend = fx.lineRepo("hy", "backend");
  await fx.git(["worktree", "remove", fx.lineRepo("hy", "frontend")], fx.frontend);
  put(join(backend, "api.ts"), "updated");
  for (const line of ["hy", "other"]) {
    put(join(dot, "spec/lines", line, "api.md"), "---\napplies-to:\n  - backend/api.ts\nread-when: api\n---\n");
  }
  task(dir, { line: "hy" });
  const { exec } = fx;
  const ws = await resolvePolyWorkspace(exec, root, root, "pi", {});
  const state = () => renderState(ws, exec, process.cwd());
  const text = await state();
  expect(text).toContain("Active task: .nonllis/tasks/lines/hy/sample");
  expect(text).toContain("Customer line: hy");
  expect(text).toContain("backend=" + backend);
  expect(text).toContain("main checkout fallback");
  expect(text).toContain("Specs to read: .nonllis/spec/lines/hy/api.md");
  expect(text).not.toContain("lines/other");
  await fx.git(["worktree", "add", "-q", "-b", "work", join(root, "trees/wt/backend")], fx.backend);
  mkdirSync(join(root, "trees/wt/frontend"));
  task(dir, { worktree_path: "trees/wt" });
  const tree = await state();
  expect(tree).toContain("PRD: " + join(dir, "prd.md"));
  expect(tree).toContain("Spec index: " + join(dot, "spec/index.md"));
  expect(tree).toContain("backend=" + join(root, "trees/wt/backend"));
  expect(tree).not.toContain("main checkout fallback");
  expect(tree).not.toContain("trees/wt/frontend");
  const solo = await renderState(ws, exec, process.cwd(), { delegation: "off" });
  expect(solo).toContain("Customer line: hy");
  expect(solo).toContain("Code paths: backend=" + join(root, "trees/wt/backend"));
  expect(solo).not.toContain("Dispatch paths:");
  task(dir, { worktree_path: "../bad" });
  expect(await state()).not.toContain("Active task:");
  task(dir, { line: "other" });
  expect(await state()).not.toContain("Active task:");
});

it("子集任务树只派发和查询参与建树的仓，缺失时不回退到常驻检出", async () => {
  const { tmp, task } = fixture();
  const fx = makePolyrepo(join(tmp, "route-tree"));
  const root = fx.platform, dot = join(root, ".nonllis");
  const dir = join(dot, "tasks/lines/hy", name);
  put(join(dot, "RUNTIME/sessions/pi.json"), JSON.stringify({ task: name, checkout: ".", line: "hy" }));
  put(join(dot, "worktree.json"), JSON.stringify({ root: "trees/wt", branch: "wt/{line}/{slug}", members: ["backend"] }));
  put(join(dot, "spec/shared/api.md"), "---\napplies-to:\n  - backend/api.ts\nread-when: api\n---\n");
  const backend = join(root, "trees/wt/backend");
  task(dir, { worktree_path: "trees/wt", worktree_bases: { backend: "DMS/HY/main" } });
  const ws = await resolvePolyWorkspace(fx.exec, root, root, "pi", {});
  const queried = new Set<string>();
  const identities = new Set<string>();
  const state = () => renderState(ws, async (command, args, options) => {
    if (args[0] === "status" || args[0] === "diff") queried.add(options!.cwd!);
    else identities.add(options!.cwd!);
    return fx.exec(command, args, options);
  }, process.cwd());
  const missing = await state();
  expect(missing).toContain("Missing task worktree checkout for backend");
  expect(missing).not.toMatch(/^(Dispatch paths|Code root):/m);
  expect(queried.size).toBe(0);

  await fx.git(["worktree", "add", "-q", "-b", "wt/hy/sample", backend], fx.backend);
  put(join(backend, "api.ts"), "updated");
  const text = await state();
  expect(text).toContain(`Code root: backend=${backend}\n`);
  expect(text).toContain(`Dispatch paths: backend=${backend}\n`);
  expect(text).not.toContain("frontend=");
  expect(text).toContain("Specs to read: .nonllis/spec/shared/api.md");
  expect(queried).toEqual(new Set([backend, root]));

  // 即使有另一份检出，也必须以绑定成员为准。
  await fx.git(["worktree", "add", "-q", "-b", "unused", join(root, "trees/wt/frontend")], fx.frontend);
  expect(identities).toContain(fx.backend);
  expect(identities).not.toContain(fx.frontend);
  expect(await state()).toBe(text);
  expect(queried).toEqual(new Set([backend, root]));
});

it("采集证据期间指针清空时丢弃旧任务路径和规范", async () => {
  const { dot, pointer, ws, task } = fixture();
  task();
  const file = pointer();
  put(join(dot, "spec/api.md"), "---\napplies-to:\n  - api.ts\nread-when: api\n---\n");
  const text = await renderState(ws, async () => {
    put(file, JSON.stringify({ task: null }));
    return { stdout: " M api.ts\n", stderr: "", code: 0 };
  }, process.cwd());
  expect(text).toContain("Status: no_task");
  expect(text).not.toMatch(/Active task:|Specs to read:/);
});

it("固定交接样例：两端只传一次任务上下文，重复说明缩短", () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-handoff-")));
  dirs.push(tmp);
  const root = join(tmp, "repo");
  const dir = join(root, ".nonllis/tasks/lines/hy/sample");
  mkdirSync(dir, { recursive: true });
  put(join(dir, "prd.md"), "PRD body");
  put(join(dir, "design.md"), "Design body");
  const task: DelegateContext["task"] = {
    name: "sample",
    title: "sample",
    status: "in_progress",
    created_at: "2026-12-23",
    completed_at: null,
    branch: null,
    parent: null,
    notes: "",
  };
  const context = renderDelegateContext({
    task,
    dir,
    root,
    line: "hy",
    repos: [
      {
        id: "backend",
        label: "backend",
        path: "lines/hy/backend",
        root: join(root, "lines/hy/backend"),
        rel: "lines/hy/backend",
        fallback: false,
      },
      {
        id: "frontend",
        label: "frontend",
        path: "lines/hy/frontend",
        root: join(root, "lines/hy/frontend"),
        rel: "lines/hy/frontend",
        fallback: false,
      },
    ],
    worktreePath: null,
  }).replaceAll(root, "<root>");

  const legacyContext = [
    "Active task: .nonllis/tasks/lines/hy/sample",
    "PRD: <root>/.nonllis/tasks/lines/hy/sample/prd.md",
    "Design: <root>/.nonllis/tasks/lines/hy/sample/design.md",
    "Spec index: <root>/.nonllis/spec/index.md",
    "Customer line: hy",
    "Dispatch paths: backend=<root>/lines/hy/backend, frontend=<root>/lines/hy/frontend",
    "Default read-only. Worker: exclusive writable files. Review: boundaries, changed files and check commands/results.",
    "Include goal and checks. No nested dispatch, lifecycle or git writes.",
  ].join("\n");
  const legacyPolicy = `主会话调度（子代理禁止再派发）
遵守授权、权限和审批。简单问答和低开销小改直接完成。计入角色费用、交接和复核开销后能降低总成本且胜任，只有一项也主动派发。合并关联查找，独立项并行，单文件单写者。
附当前任务与需求、设计、规范、客户线、代码根、目标、边界、验收和证据。默认只读，禁止再派发。仅主会话管理任务、工作树、提交和日志。
DONE 核证，PARTIAL 补缺，BLOCKED 排障，NEEDS_DECISION 权衡。超时先查线程及改动，避免重做。结论冲突按版本复验。主会话集成验收。验证后独立评审，仅复用未变证据。修复须复验复审。必需评审未通过不得提交或收尾。`;

  const piTail = DELEGATE_SYSTEM_NOTE.slice(dispatchPolicy.length);
  const codexTail = codexDispatch.slice(codexDispatch.indexOf(dispatchPolicy) + dispatchPolicy.length);
  const currentPi = [DELEGATE_SYSTEM_NOTE, ...roleGuidelines(""), context].join("\n");
  const legacyPi = [`${legacyPolicy}${piTail}`, ...roleGuidelines(""), legacyContext].join("\n");
  const currentCodex = [codexDispatch, context].join("\n");
  const legacyCodex = [`${enabledNotice}\n${legacyPolicy}${codexTail}`, legacyContext].join("\n");
  const bytes = (text: string) => Buffer.byteLength(text, "utf8");

  expect(bytes(context)).toBeLessThan(bytes(legacyContext));
  expect(bytes(legacyContext) - bytes(context)).toBeGreaterThan(150);
  expect(bytes(currentPi)).toBeLessThan(bytes(legacyPi));
  expect(bytes(currentCodex)).toBeLessThan(bytes(legacyCodex));
  expect(dispatchPolicy.match(/禁止再派发/g)).toHaveLength(1);
  expect(context).not.toContain("exclusive writable files");
  expect(context).not.toContain("No nested dispatch");

  for (const handoff of [currentPi, currentCodex]) {
    expect(handoff.match(/主会话调度/g)).toHaveLength(1);
    for (const field of [
      "Active task: .nonllis/tasks/lines/hy/sample",
      "PRD: <root>/.nonllis/tasks/lines/hy/sample/prd.md",
      "Design: <root>/.nonllis/tasks/lines/hy/sample/design.md",
      "Spec index: <root>/.nonllis/spec/index.md",
      "Customer line: hy",
      "Dispatch paths: backend=<root>/lines/hy/backend, frontend=<root>/lines/hy/frontend",
    ]) {
      expect(handoff.split(field)).toHaveLength(2);
    }
  }
});

it("采集 Git 时同一任务的 PRD 已更新，不附带旧计划", async () => {
  const { dot, ws, pointer, dir, task } = fixture();
  pointer();
  task();
  for (const key of ["old", "new"]) {
    put(join(dot, "spec", key + ".md"), "---\napplies-to:\n  - " + key + "\nread-when: test\n---\n");
  }
  const update = (key: string) => put(join(dir, "prd.md"), "## Planned Paths\n- `" + key + "/x`\n");
  update("old");
  const text = await renderState(ws, async () => {
    update("new");
    return { code: 0, stdout: "", stderr: "" };
  }, process.cwd());
  expect(text).toContain("Specs to read: .nonllis/spec/new.md");
  expect(text).not.toContain("spec/old.md");
});

it.each(["yt", null])("采集途中会话选线改为 %s 时丢弃旧检出和规范", async line => {
  const { tmp } = fixture();
  const fx = makePolyrepo(join(tmp, "session-view"));
  const dot = join(fx.platform, ".nonllis");
  const selection = join(dot, "RUNTIME/lines/pi.json");
  put(selection, JSON.stringify({ line: "hy" }));
  put(join(dot, "RUNTIME/sessions/pi.json"), JSON.stringify({ task: name, checkout: "." }));
  put(join(dot, "tasks", name, "task.json"), JSON.stringify({ name, title: "test", status: "in_progress" }));
  put(join(dot, "tasks", name, "prd.md"), "## Planned Paths\n- `backend/src/a.ts`\n");
  put(join(dot, "spec/lines/hy/old.md"), "---\napplies-to:\n  - backend/src\nread-when: test\n---\n");
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "pi", {});
  expect(await renderState(ws, fx.exec, process.cwd())).toContain("lines/hy/old.md");
  const state = await renderState(ws, async (...args) => {
    if (line) put(selection, JSON.stringify({ line }));
    else rmSync(selection, { force: true });
    return fx.exec(...args);
  }, process.cwd());
  expect(state).toContain("[nonllis-warning]");
  expect(state).not.toContain("lines/hy/");
});

it.each([false, true])("工作流开启也不采用未登记的相邻项目，链接=%s", async link => {
  const { tmp, ws, task, pointer } = fixture();
  const other = join(tmp, "unrelated");
  const dir = join(other, ".nonllis/tasks", name);
  const git = (cwd: string) => execFileSync("git", ["init", "-qb", "main"], { cwd });
  task(dir);
  git(ws.checkoutRoot);
  git(other);
  if (link) symlinkSync(other, join(tmp, "alias"), "dir");
  pointer("pi", link ? "../alias" : "../unrelated");
  put(join(dir, "prd.md"), "## Planned Paths\n- `secret/plan`\n");
  put(join(other, ".nonllis/spec/foreign.md"), "---\napplies-to:\n  - secret\nread-when: test\n---\n");
  const exec = makeExec(ws.checkoutRoot);
  const text = await renderState(ws, exec, process.cwd());
  expect(text).toContain("[nonllis-warning]");
  expect(text).not.toMatch(/foreign|Active task:|Dispatch paths:|PRD:|unrelated/);
  expect(await collectInjectionExtras(ws, exec)).toEqual({});
});

it("Pi 渲染启动摘要期间切换客户线，最终消息不含旧线规范", async () => {
  const { tmp } = fixture();
  const fx = makePolyrepo(join(tmp, "late-change"));
  const dot = join(fx.platform, ".nonllis");
  const selection = join(dot, "RUNTIME/lines/pi.json");
  put(selection, JSON.stringify({ line: "hy" }));
  put(join(dot, "RUNTIME/sessions/pi.json"), JSON.stringify({ task: name, checkout: "." }));
  put(join(dot, "tasks", name, "task.json"), JSON.stringify({ name, title: "test", status: "in_progress" }));
  put(join(dot, "tasks", name, "prd.md"), "## Planned Paths\n- `backend/src/a.ts`\n");
  put(join(dot, "spec/lines/hy/old.md"), "---\napplies-to:\n  - backend/src\nread-when: test\n---\n");
  const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.platform, "pi", {});
  let switched = false;
  const sections = await renderPiSections(ws, async (cmd, args, opts) => {
    if (args.join(" ") === "rev-parse --symbolic-full-name HEAD") {
      put(selection, JSON.stringify({ line: "yt" }));
      switched = true;
    }
    return fx.exec(cmd, args, opts);
  }, process.cwd(), { host: "pi", workflow: "on", delegation: "review" }, { firstTurn: true });
  expect(switched).toBe(true);
  expect(Object.values(sections).join("\n")).toContain("[nonllis-warning]");
  expect(Object.values(sections).join("\n")).not.toMatch(/lines\/hy|DMS\/HY/);
});
