/** 使用临时目录驱动命令 Hook，覆盖历史残留、项目工作流覆盖和异常路径。 */
import { afterEach, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatchPolicy, roleGuidelines } from "../../delegate/guidance.ts";
import { runHook } from "../../codex/hooks.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-hooks-")));
  dirs.push(root);
  const cwd = join(root, "project");
  const dot = join(cwd, ".nonllis");
  mkdirSync(cwd);
  const host = { cwd, env: { CODEX_HOME: join(root, "codex") }, packageRoot: process.cwd(), dataDir: join(root, "turns") };
  const hook = (event = "UserPromptSubmit", extra = {}) => runHook({
    hook_event_name: event, cwd, session_id: "thread", turn_id: "t", ...extra,
  }, host);
  return { dot, cwd, host, hook };
}

it("未初始化时静默，初始化之后每轮取项目覆盖，压缩时恢复任务状态", async () => {
  const { dot, cwd, hook } = fixture();
  expect(await hook("SessionStart")).toEqual({});
  expect(await hook()).toEqual({});
  expect(readdirSync(cwd)).toEqual([]);
  mkdirSync(dot);
  const state = async () => (await hook()).hookSpecificOutput?.additionalContext;
  expect(await state()).toContain("Status: no_task");
  expect(await state()).toContain("限单仓单层、至多两文件，不改契约和核心不变量");
  expect(await state()).toContain("提交须另获授权");
  expect(await state()).toContain("Map /nonllis-* references to $nonllis:nonllis-* skills");
  writeFileSync(join(dot, "workflow.md"), "[workflow-state:no_task]\nOverride one\n[/workflow-state:no_task]");
  writeFileSync(join(dot, "workflow.local.md"), "Local rule");
  const first = await state();
  expect(first).toContain("Override one");
  expect(first).toContain("Local rule");
  expect(await state()).toEqual(first);
  writeFileSync(join(dot, "workflow.md"), "[workflow-state:no_task]\nOverride two\n[/workflow-state:no_task]");
  const compact = (await hook("SessionStart", { source: "compact" })).hookSpecificOutput?.additionalContext;
  expect(compact).toContain("Checkout: main");
  expect(compact).toContain("Override two");
  expect(compact).not.toContain("Override one");
  writeFileSync(join(dot, "workflow.local.md"), "q".repeat(12000));
  expect((await state())!.length).toBeLessThanOrEqual(10000);
  expect(await state()).toContain("[nonllis-warning]");
});

it("坏配置、线程缺失和无效 cwd 都不能授权本轮，项目中不产生运行文件", async () => {
  const { dot, host, hook } = fixture();
  mkdirSync(dot);
  writeFileSync(join(dot, "repos.json"), "{");
  expect((await hook()).systemMessage).toMatch(/repos.json/);
  expect((await hook(undefined, { session_id: "" })).systemMessage).toMatch(/session_id/);
  expect((await hook(undefined, { cwd: "." })).systemMessage).toMatch(/cwd/);
  expect(existsSync(host.dataDir)).toBe(false);
  expect(readdirSync(dot)).toEqual(["repos.json"]);
});

it("Hook 读取失效指针时不写墓碑、不删镜像，清理留给核验后的工具", async () => {
  const { dot, hook } = fixture();
  const { sessionKey } = await import("../../codex/session.ts");
  const { readFileSync } = await import("node:fs");
  const dir = join(dot, "RUNTIME/sessions");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${sessionKey("thread")}.json`);
  const mirror = join(dot, "RUNTIME/active-task");
  const pointer = JSON.stringify({ task: "12-16-gone", checkout: ".", branch: null });
  writeFileSync(file, pointer);
  writeFileSync(mirror, "12-16-gone");
  const result = await hook();
  expect(readFileSync(file, "utf8")).toBe(pointer);
  expect(readFileSync(mirror, "utf8")).toBe("12-16-gone");
  expect(result.hookSpecificOutput?.additionalContext).toContain("Stale pointer ignored");
});

it("主会话启动和压缩恢复提供完整调度策略，普通轮次不重复，超长项目覆盖仍保留状态", async () => {
  const { dot, hook } = fixture();
  mkdirSync(dot);
  writeFileSync(join(dot, "workflow.local.md"), "q".repeat(12000));
  for (const source of ["startup", "resume", "compact"]) {
    const context = (await hook("SessionStart", { source })).hookSpecificOutput!.additionalContext;
    expect(context).toContain(dispatchPolicy);
    for (const line of roleGuidelines("acp_")) expect(context).toContain(line);
    expect(context).not.toContain("acp_delegate");
    expect(context.length).toBeLessThanOrEqual(10000);
    if (source === "compact") expect(context).toContain("Status: no_task");
  }
  expect((await hook()).hookSpecificOutput!.additionalContext).not.toContain(dispatchPolicy);
});

it("同一会话中子线程不接收主会话指引，也不替换原有轮次", async () => {
  const { dot, hook, host } = fixture();
  mkdirSync(dot);
  await hook();
  for (const identity of [{ agent_id: "child" }, { agent_type: "acp_reviewer" }]) {
    expect(await hook("UserPromptSubmit", { ...identity, turn_id: "child-turn" })).toEqual({});
    expect(await hook("SessionStart", { ...identity, source: "compact" })).toEqual({});
  }
  const { readFileSync } = await import("node:fs");
  const files = readdirSync(host.dataDir);
  expect(files).toHaveLength(1);
  expect(JSON.parse(readFileSync(join(host.dataDir, files[0]), "utf8")).turn).toBe("t");
});
