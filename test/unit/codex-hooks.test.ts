/** 使用临时目录驱动命令 Hook，覆盖历史残留、项目工作流覆盖和异常路径。 */
import { afterEach, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatchPolicy, roleGuidelines } from "../../delegate/guidance.ts";
import { workflowMarkerPath, workflowMarker, disabledMarker, markerPath, modeNotice, reviewMarker, reviewMarkerPath } from "../../delegate/toggle.ts";
import { runHook } from "../../codex/hooks.ts";
import { codexDispatch, codexReview, enabledNotice, skillMapping } from "../../codex/guidance.ts";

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

function setReview(host: { env: Record<string, string | undefined> }) {
  mkdirSync(host.env.CODEX_HOME!, { recursive: true });
  writeFileSync(reviewMarkerPath(host.env.CODEX_HOME!), reviewMarker);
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

it("review 时启动、恢复、压缩和每轮只鼓励独立 reviewer，不插入日常派发规则", async () => {
  const { dot, hook, host } = fixture();
  mkdirSync(dot);
  setReview(host);
  const daily = [dispatchPolicy, enabledNotice, ...roleGuidelines("acp_")];
  for (const source of ["startup", "resume", "compact", "fork"]) {
    const context = (await hook("SessionStart", { source })).hookSpecificOutput!.additionalContext;
    expect(context).not.toMatch(/\breviewer\b/);
    expect(context).toContain(modeNotice("review", "acp_reviewer"));
    expect(context).toContain(codexReview);
    expect(context.match(/acp_reviewer/g)?.length).toBe(1);
    expect(context.match(/Delegation: review\./g)?.length).toBe(1);
    if (source === "compact") {
      expect(context).toContain("Current nonllis snapshot");
      expect(context).toContain("Status: no_task");
    }
    for (const line of daily) expect(context).not.toContain(line);
    expect(context).not.toMatch(/acp_(researcher|planner|oracle|worker)\b/);
  }
  const prompt = (await hook()).hookSpecificOutput!.additionalContext;
  expect(prompt).not.toMatch(/\breviewer\b/);
  expect(prompt).toContain(modeNotice("review", "acp_reviewer"));
  expect(prompt).toContain(codexReview);
  expect(prompt).toContain(skillMapping);
  expect(prompt.match(/Delegation: review\./g)?.length).toBe(1);
  expect(prompt.match(/acp_reviewer/g)?.length).toBe(1);
  expect(prompt).toContain("Current nonllis snapshot");
  expect(prompt).toContain("Status: no_task");
  expect(prompt).not.toContain("Use Codex agents for host-specific delegation");
  for (const line of daily) expect(prompt).not.toContain(line);
  expect(prompt).not.toMatch(/acp_(researcher|planner|oracle|worker)\b/);
  expect(codexReview).not.toContain(codexDispatch);
});

it.each(["workflow.md", "workflow.local.md"])("review 保留 %s 的原文并要求报告冲突", async file => {
  const { dot, host, hook } = fixture();
  mkdirSync(dot);
  setReview(host);
  const rule = "所有实现均须派给 worker";
  writeFileSync(join(dot, file), file === "workflow.md"
    ? `[workflow-state:no_task]\n${rule}\n[/workflow-state:no_task]` : rule);
  const context = (await hook()).hookSpecificOutput!.additionalContext;
  expect(context).toContain(rule);
  expect(context).toContain("项目规则与当前模式冲突时明确报告，保留必需评审门槛");
});

it("项目外 review 在启动、恢复和每轮与 acp_reviewer 角色名对齐", async () => {
  const { hook, host } = fixture();
  setReview(host);
  const expected = codexReview;
  expect(expected).toContain("独立只读 acp_reviewer");
  expect(expected).toContain("新开原生线程");
  expect(expected).toContain("fork_context=false");
  expect(expected).not.toMatch(/\breviewer\b/);
  for (const extra of [{}, { source: "startup" }, { source: "resume" }, { source: "compact" }]) {
    const context = (await hook("SessionStart", extra)).hookSpecificOutput!.additionalContext;
    expect(context).toBe(expected);
    expect(context).toContain("Delegation: review.");
    expect(context.match(/acp_reviewer/g)?.length).toBe(1);
    expect(context).not.toMatch(/acp_(researcher|planner|oracle|worker)\b|主会话调度/);
  }
  const prompt = (await hook()).hookSpecificOutput!.additionalContext;
  expect(prompt).toBe(expected);
  expect(prompt).toContain("Delegation: review.");
  expect(prompt).not.toMatch(/acp_(researcher|planner|oracle|worker)\b|主会话调度/);
});

it("off 时使用不含派发鼓励的 skillMapping", async () => {
  const { dot, hook, host } = fixture();
  mkdirSync(dot);
  mkdirSync(host.env.CODEX_HOME!, { recursive: true });
  writeFileSync(markerPath(host.env.CODEX_HOME!), disabledMarker);
  const context = (await hook()).hookSpecificOutput!.additionalContext;
  expect(context).toContain("Delegation: off.");
  expect(context).toContain(skillMapping);
  expect(context).not.toContain("Use Codex agents for host-specific delegation");
  expect(context).not.toMatch(/acp_(researcher|planner|oracle|worker|reviewer)\b|主会话调度/);
});

it("显式兼容入口只附当轮核心章节，项目规则与任务快照优先", async () => {
  const { dot, host, hook } = fixture();
  mkdirSync(dot);
  const dir = join(host.dataDir, "package");
  mkdirSync(join(dir, "skills/nonllis-start"), { recursive: true });
  host.packageRoot = dir;
  writeFileSync(join(dir, "skills/nonllis-start/SKILL.md"), "# start\n## status\nREAD ONLY\n## plan\nOTHER MODE\n");
  for (const name of ["workflow.md", "workflow-solo.md"]) {
    writeFileSync(join(dir, name), readFileSync(join(process.cwd(), name)));
  }
  const collect = async (prompt: string) => (await hook("UserPromptSubmit", { prompt })).hookSpecificOutput!.additionalContext;
  const command = "$nonllis:nonllis-status";
  const selected = await collect(command + " private-argument");
  expect(selected).toContain("READ ONLY");
  expect(selected).not.toMatch(/OTHER MODE|private-argument/);
  for (const input of ["", "解释 " + command, command + "-suffix", "$nonllis:nonllis-start"]) {
    expect(await collect(input)).not.toContain("READ ONLY");
  }
  writeFileSync(join(dot, "workflow.local.md"), "project-override ".repeat(650));
  expect(await collect(command)).toEqual(await collect(""));
});

it("关闭 Workflow 后恢复项目外派发，压缩保留自定义规则、状态和冲突边界", async () => {
  const { hook, host, dot } = fixture();
  mkdirSync(host.env.CODEX_HOME!);
  writeFileSync(workflowMarkerPath(host.env.CODEX_HOME!), workflowMarker);
  const resume = (await hook("SessionStart", { source: "resume" })).hookSpecificOutput!.additionalContext;
  expect(resume).toContain(enabledNotice);
  expect(resume).toContain("Workflow: off.");
  mkdirSync(dot);
  writeFileSync(join(dot, "workflow.md"), "[workflow-state:no_task]Create a formal task.[/workflow-state:no_task]");
  writeFileSync(join(dot, "workflow.local.md"), "Extra project rule");
  const compact = (await hook("SessionStart", { source: "compact" })).hookSpecificOutput!.additionalContext;
  expect(compact).toContain("Next: Read specs");
  expect(compact).toContain("Create a formal task.");
  expect(compact).toContain("Extra project rule");
  expect(compact).toContain("Stop on conflict.");
  expect(compact).not.toMatch(/Next: Create|Map \/nonllis/);
  writeFileSync(join(dot, "repos.json"), "{");
  expect((await hook()).hookSpecificOutput!.additionalContext).toContain("Workflow: off.");
});
