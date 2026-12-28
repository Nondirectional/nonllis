/**
 * Pi 受管 review 模式的角色校验与调度提示。
 * 每条用例独占临时 HOME、Pi 目录和项目，不依赖开发机模型偏好或真实安装。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { discoverAgents, packageDir } from "../../extensions/delegate/agents.ts";
import { builtinPreference } from "../../extensions/delegate/model-edit.ts";
import { disabledMarker, markerPath, workflowMarker, workflowMarkerPath, reviewMarker, reviewMarkerPath } from "../../delegate/toggle.ts";
import delegate from "../../extensions/delegate/index.ts";

let home: string;
let cwd: string;
let piDir: string;
let dir: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "pi-review-"));
  cwd = join(home, "workspace");
  piDir = join(home, "agent");
  mkdirSync(cwd);
  mkdirSync(piDir, { recursive: true });
  dir = join(piDir, "agents");
  mkdirSync(dir, { recursive: true });
  vi.stubEnv("HOME", home);
  vi.stubEnv("TMPDIR", home);
  vi.stubEnv("PI_CODING_AGENT_DIR", piDir);
  vi.stubEnv("PI_ACP_DELEGATE_DEPTH", "0");
  writeFileSync(reviewMarkerPath(piDir), reviewMarker);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

interface Registered {
  tools: Map<string, {
    parameters?: { properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
    description?: string;
    promptGuidelines?: string[];
    execute: (...args: unknown[]) => Promise<{ content: { text: string }[]; details?: unknown }>;
  }>;
  hooks: Map<string, (...args: unknown[]) => unknown>;
  commands: string[];
}

function load(): Registered {
  const tools = new Map<string, Registered["tools"] extends Map<string, infer V> ? V : never>();
  const hooks = new Map<string, (...args: unknown[]) => unknown>();
  const commands: string[] = [];
  delegate({
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never),
    registerCommand: (name: string) => commands.push(name),
    registerShortcut: vi.fn(),
    registerMessageRenderer: vi.fn(),
    on: (name: string, fn: (...args: unknown[]) => unknown) => hooks.set(name, fn),
  } as unknown as ExtensionAPI);
  return { tools, hooks, commands };
}

function noticeText(reg: Registered): string {
  const sections: Record<string, string> = {};
  reg.hooks.get("before_agent_start")?.({ systemPromptOptions: { sections } });
  return Object.values(sections).join("\n");
}

function runDelegate(reg: Registered, input: Record<string, unknown>) {
  const execute = reg.tools.get("acp_delegate")!.execute;
  return execute("test", input, undefined, undefined, { cwd, mode: "rpc", hasUI: false, sessionManager: { getSessionId: () => "test" } });
}

it("review 模式仅暴露内置只读 reviewer 并注入 modeNotice，模型管理照常", () => {
  const reg = load();
  expect([...reg.tools.keys()].sort()).toEqual(["acp_delegate", "acp_delegate_cancel", "acp_delegate_wait", "subagent_models"]);
  expect([...reg.commands].sort()).toEqual(["acp-fleet", "submodel"]);
  expect(reg.tools.get("acp_delegate")!.description).toContain("- reviewer (builtin)");
  expect(reg.tools.get("acp_delegate")!.description).not.toContain("worker");
  expect(reg.tools.get("acp_delegate")!.promptGuidelines!.join("\n")).not.toMatch(/追踪调用链交给|实现与验证交给|planner|oracle/);
  const note = noticeText(reg);
  expect(note).toContain("Delegation: review.");
  expect(note).not.toMatch(/降低总成本.*只有一项.*主动派发/);
  expect(note).not.toContain("追踪调用链交给 researcher");
  expect(note).toContain("缺失或证据失效阻止提交与收尾");
  expect(note).toContain("Pi 派发与通知（仅主会话适用）");
});

it("仅 review 收窄为必填任务的全新评审，on 保留同角色续跑", () => {
  const review = load().tools.get("acp_delegate")!.parameters!;
  expect(review.required).toContain("task");
  expect(review.properties).not.toHaveProperty("resumeFrom");
  expect(review.additionalProperties).toBe(false);
  rmSync(reviewMarkerPath(piDir));
  const on = load().tools.get("acp_delegate")!.parameters!;
  expect(on.required).not.toContain("task");
  expect(on.properties).toHaveProperty("resumeFrom");
});

it("builtinPreference 的用户模型偏好保留可信来源，其他角色与自定义同名均被拒绝", async () => {
  const template = readFileSync(join(packageDir(), "agents/reviewer.md"), "utf8");
  writeFileSync(join(dir, "reviewer.md"), builtinPreference(template)
    .replace("---\nname:", "---\nmodel: user/review-model\nname:")
    .replace("thinking: max", "thinking: low"));
  writeFileSync(join(dir, "worker.md"), `---\nname: worker\ndescription: 自定义\ntools: read, write\n---\n手写正文\n`);
  const agents = discoverAgents(cwd);
  expect(agents.find((a) => a.name === "reviewer")).toMatchObject({
    source: "user", trustedBuiltin: true, model: "user/review-model", thinking: "low",
    tools: ["read", "bash", "grep", "find", "ls"],
  });
  const reg = load();
  const refused = await runDelegate(reg, { agent: "worker", task: "实现" });
  expect(refused.content[0].text).toContain("review 模式仅允许内置只读 reviewer");
  expect(refused.content[0].text).not.toMatch(/worker|researcher|planner|oracle/);
  expect(refused.details).toBeUndefined();
  const alias = await runDelegate(reg, { agent: "bc:reviewer", task: "评审" });
  expect(alias.content[0].text).toContain("review 模式仅允许内置只读 reviewer");
  expect(alias.details).toBeUndefined();
});

it("放宽工具集或改写正文的同名 reviewer 不可信，拒绝提示不列出任何角色", async () => {
  const template = readFileSync(join(packageDir(), "agents/reviewer.md"), "utf8");
  writeFileSync(join(dir, "reviewer.md"), template.replace("tools: read, bash, grep, find, ls", "tools: read, edit, bash"));
  expect(discoverAgents(cwd).find((a) => a.name === "reviewer")?.trustedBuiltin).toBeUndefined();
  const reg = load();
  expect(reg.tools.get("acp_delegate")!.description).toContain("（没有找到任何角色文件）");
  const refused = await runDelegate(reg, { agent: "reviewer", task: "评审" });
  expect(refused.content[0].text).toContain("review 模式仅允许内置只读 reviewer");
  expect(refused.content[0].text).not.toContain("- reviewer");
  expect(refused.details).toBeUndefined();
});

it("无偏好内置 reviewer 可用；收紧工具仍安全，额外 include 注入自定义正文则拒绝", async () => {
  expect(discoverAgents(cwd).find((a) => a.name === "reviewer")).toMatchObject({
    source: "builtin", trustedBuiltin: true, tools: ["read", "bash", "grep", "find", "ls"],
  });
  const template = readFileSync(join(packageDir(), "agents/reviewer.md"), "utf8");
  writeFileSync(join(dir, "reviewer.md"), builtinPreference(template)
    .replace("tools: read, bash, grep, find, ls", "tools: read, grep"));
  expect(discoverAgents(cwd).find((a) => a.name === "reviewer")).toMatchObject({
    source: "user", trustedBuiltin: true, tools: ["read", "grep"],
  });
  const narrowed = await runDelegate(load(), { agent: "reviewer", resumeFrom: "del_x", task: "评审" });
  expect(narrowed.content[0].text).toContain("review 模式禁止续跑");

  mkdirSync(join(dir, "_shared"), { recursive: true });
  writeFileSync(join(dir, "_shared/local.md"), "自定义注入正文");
  writeFileSync(join(dir, "reviewer.md"), builtinPreference(template)
    .replace("include: [subagent-conduct]", "include: [subagent-conduct, local]"));
  expect(discoverAgents(cwd).find((a) => a.name === "reviewer")?.trustedBuiltin).toBeUndefined();
  const injected = await runDelegate(load(), { agent: "reviewer", task: "评审" });
  expect(injected.content[0].text).toContain("review 模式仅允许内置只读 reviewer");
  expect(injected.details).toBeUndefined();
});

it("review 模式下续跑、批量模型工具和其他绕过均不能派发非 reviewer", async () => {
  const reg = load();
  for (const input of [{ agent: ["reviewer", "worker"] }, { tasks: [{ agent: "worker" }] },
    { agent: "reviewer", task: "review", agents: ["worker"] }, { agent: "reviewer", batch: [] }]) {
    expect((await runDelegate(reg, input)).content[0].text).toContain("review 模式仅允许内置只读 reviewer");
  }
  const resume = await runDelegate(reg, { agent: "reviewer", resumeFrom: "del_unknown", task: "续跑" });
  expect(resume.content[0].text).toContain("review 模式禁止续跑");
  expect(resume.details).toBeUndefined();
  const models = await reg.tools.get("subagent_models")!.execute("test", { action: "list" }, undefined, undefined, { cwd, hasUI: false });
  expect(models.content[0].text).toContain("reviewer");
});

it("Core 加 Delegate 不允许 worker 代写待恢复的任务", async () => {
  rmSync(reviewMarkerPath(piDir));
  writeFileSync(workflowMarkerPath(piDir), workflowMarker);
  mkdirSync(join(cwd, ".nonllis/RUNTIME"), { recursive: true });
  writeFileSync(join(cwd, ".nonllis/RUNTIME/close-pending.json"), "{}");
  const reg = load();
  const result = await runDelegate(reg, { agent: "worker", task: "continue" });
  expect(result.content[0].text).toContain("禁止委派写入");
  expect(result.content[0].text).toContain("Pending close");
});

it.each(["off", "review", "broken"])("旧 Pi 派发工具在切到 %s 时拒绝启动 worker", async next => {
  rmSync(reviewMarkerPath(piDir));
  const reg = load();
  if (next === "review") writeFileSync(reviewMarkerPath(piDir), reviewMarker);
  else writeFileSync(markerPath(piDir), next === "off" ? disabledMarker : "bad");
  const result = await runDelegate(reg, { agent: "worker", task: "test", async: true });
  expect(result.content[0].text).toContain("派发设置");
  expect(result.details).toBeUndefined();
  expect(noticeText(reg)).not.toContain("主会话调度");
});
