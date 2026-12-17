/**
 * Pi 的派发边界、角色优先级和命令写入契约。
 * 每条用例独占临时 HOME、Pi 用户目录和项目，不依赖开发机模型或工作流配置。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import delegate from "../../extensions/delegate/index.ts";
import { discoverAgents, findAgent, packageDir, preferencePath } from "../../extensions/delegate/agents.ts";
import { currentDepth, resolvePolicy, resolveRunModel } from "../../extensions/delegate/config.ts";
import { applyEventLine, EventLines, newEventState } from "../../extensions/delegate/events.ts";
import { Gate, buildPiArgs, buildChildEnv, extensionArgsForChild, packageExtensionEntries, taskWithProtocol } from "../../extensions/delegate/runner.ts";
import { applyChange, buildTable, buildTargets, findTarget, resetTarget } from "../../extensions/delegate/submodel.ts";

let home: string;
let cwd: string;
let piDir: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "delegate-runner-"));
  cwd = join(home, "workspace");
  piDir = join(home, "agent");
  mkdirSync(cwd);
  vi.stubEnv("HOME", home);
  vi.stubEnv("TMPDIR", home);
  vi.stubEnv("PI_CODING_AGENT_DIR", piDir);
  vi.stubEnv("PI_ACP_DELEGATE_DEPTH", "0");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function context() {
  return { cwd, hasUI: false, modelRegistry: { find: () => true, getAvailable: () => [], getAll: () => [] } };
}

function mockPi() {
  const tools: string[] = [];
  const commands: string[] = [];
  const api = {
    registerCommand: (name: string) => commands.push(name),
    registerTool: (tool: { name: string }) => tools.push(tool.name),
    registerMessageRenderer: vi.fn(), registerShortcut: vi.fn(), on: vi.fn(),
  };
  delegate(api as unknown as ExtensionAPI);
  return { tools, commands, on: api.on };
}

it("从真实 manifest 取两个入口，开发模式禁用另一份安装副本", () => {
  const root = packageDir();
  expect(root).toEqual(resolve("."));
  const files = ["nonllis", "delegate"].map(name => join(root, "extensions", name, "index.ts"));
  expect(packageExtensionEntries(root)).toEqual(files);
  const pairs = files.flatMap(f => ["-e", f]);
  expect(extensionArgsForChild(root, ["pi"])).toEqual(pairs);
  expect(extensionArgsForChild(root, ["pi", "-e", files[1]])).toEqual(["-ne", ...pairs]);
});

it("主会话仅注册一次，旧深度设置无法让子进程注册任何工具、命令或事件", () => {
  const main = mockPi();
  expect(main.tools.sort()).toEqual(["acp_delegate", "acp_delegate_cancel", "acp_delegate_wait", "subagent_models"]);
  expect(main.commands.sort()).toEqual(["acp-fleet", "submodel"]);
  vi.stubEnv("PI_SESSION_ID", "parent");
  vi.stubEnv("PI_ACP_DELEGATE_MAX_DEPTH", "8");
  const child = buildChildEnv({
    agentName: "worker", cwd, systemPrompt: "", depth: 1, maxDepth: resolvePolicy().maxDepth, childSync: true, sync: true,
  });
  expect(child.PI_SESSION_ID).toBeUndefined();
  expect(child.PI_ACP_DELEGATE_MAX_DEPTH).toBe("1");
  expect(currentDepth(child)).toBe(1);
  vi.stubEnv("PI_ACP_DELEGATE_DEPTH", child.PI_ACP_DELEGATE_DEPTH);
  const nested = mockPi();
  expect(nested.tools).toEqual([]);
  expect(nested.commands).toEqual([]);
  expect(nested.on).not.toHaveBeenCalled();
});

it("空目录按包内角色派发，仅显式修改时写用户偏好，保留角色源与工作区", () => {
  const roles = discoverAgents(cwd);
  const worker = findAgent(roles, "worker")!;
  const original = readFileSync(worker.filePath, "utf8");
  expect(worker.filePath).toBe(join(packageDir(), "agents/worker.md"));
  expect(worker.systemPrompt).toContain("禁止再派发");
  expect(taskWithProtocol("任务", false)).toContain("落盘");
  expect(existsSync(piDir)).toBe(false);
  const result = applyChange(roles, findTarget(buildTargets(roles), "worker"), { model: "demo/model" }, context());
  expect(result.ok).toBe(true);
  expect(readFileSync(preferencePath(worker), "utf8")).toContain("model: demo/model");
  expect(readFileSync(worker.filePath, "utf8")).toBe(original);
  expect(existsSync(join(cwd, ".nonllis"))).toBe(false);
  // 旧独立包的守则可能仍在用户目录，单独选模型不能让它替换掉包内权限约束。
  mkdirSync(join(piDir, "agents/_shared"));
  writeFileSync(join(piDir, "agents/_shared/subagent-conduct.md"), "旧守则");
  const saved = readFileSync(preferencePath(worker), "utf8");
  expect(saved.trim().endsWith("<!-- nonllis:use-builtin -->")).toBe(true);
  expect(findAgent(discoverAgents(cwd), "worker")).toMatchObject({
    model: "demo/model", source: "user", systemPrompt: worker.systemPrompt,
  });
});

it("引用正文跟随内置版本，工具只能收紧，附加片段保留，标记旁有自定义文字时不接管", () => {
  const dir = join(piDir, "agents");
  const base = findAgent(discoverAgents(cwd), "reviewer")!;
  mkdirSync(join(dir, "_shared"), { recursive: true });
  writeFileSync(join(dir, "_shared/local.md"), "附加要求");
  const file = join(dir, "reviewer.md");
  const src = `---
name: reviewer
description: 旧描述
tools: [read, edit]
include: [local]
thinking: high
---
<!-- nonllis:use-builtin -->
`;
  writeFileSync(file, src);
  expect(findAgent(discoverAgents(cwd), "reviewer")).toMatchObject({
    description: base.description, tools: ["read"], thinking: "high",
    systemPrompt: base.systemPrompt + "\n\n附加要求",
  });
  writeFileSync(file, src + "手写正文");
  const custom = findAgent(discoverAgents(cwd), "reviewer")!;
  expect(custom.description).toBe("旧描述");
  expect(custom.systemPrompt).toContain("手写正文");
  expect(custom.systemPrompt).not.toContain(base.systemPrompt);
});

it("从会话根读取项目配置，逐字段叠加 Pi、共享、旧项目与用户偏好，显式参数最高", () => {
  const project = join(cwd, ".pi/agents");
  const user = join(piDir, "agents");
  for (const dir of [user, project, join(cwd, ".nonllis")]) mkdirSync(dir, { recursive: true });
  const role = (fields: string, body: string) => `---\nname: worker\ndescription: test\n${fields}\n---\n${body}`;
  writeFileSync(join(user, "worker.md"), role("model: device/model:low", "设备"));
  writeFileSync(join(project, "worker.md"), role("thinking: high", "项目定制"));
  const file = join(cwd, ".nonllis/agents.json");
  const nested = join(cwd, "sub");
  mkdirSync(nested);
  expect(findAgent(discoverAgents(nested), "worker")).toMatchObject({ model: "device/model", thinking: "high", systemPrompt: "项目定制" });
  const json = JSON.stringify({ worker: { model: "shared/model", thinking: "medium", pi: { model: "pi/model" } } });
  writeFileSync(file, json);
  const roles = discoverAgents(nested);
  const worker = findAgent(roles, "worker")!;
  expect(worker).toMatchObject({ model: "pi/model", thinking: "medium" });
  expect(resolveRunModel({ model: "call/model:off" }, worker)).toEqual({ model: "call/model", thinking: "off" });
  expect(buildTable(roles, context())).toContain(file);
  const result = applyChange(roles, findTarget(buildTargets(roles), "worker"), { model: "project/model" }, context());
  expect(result).toMatchObject({ ok: true, summary: expect.stringContaining("pi/model") });
  expect(result.ok && result.summary).toContain(file);
  expect(readFileSync(join(project, "worker.md"), "utf8")).toContain("model: project/model");
  expect(readFileSync(file, "utf8")).toBe(json);
  expect(readFileSync(join(user, "worker.md"), "utf8")).toContain("device/model:low");
});

it("旧 model 后缀可独立重置，批量变更前重新校验配置，出错时无写入", () => {
  const dir = join(piDir, "agents");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "worker.md");
  writeFileSync(file, "---\nname: worker\ndescription: test\nmodel: device/model:high\n---\n定制");
  const roles = discoverAgents(cwd);
  const targets = buildTargets(roles);
  expect(resetTarget(roles, findTarget(targets, "worker"), context(), "model").ok).toBe(true);
  const after = readFileSync(file, "utf8");
  expect(after).toContain("thinking: high");
  expect(after).not.toContain("model:");
  mkdirSync(join(cwd, ".nonllis"));
  writeFileSync(join(cwd, ".nonllis/agents.json"), '{"worker":{"thinking":"bad"}}');
  expect(() => discoverAgents(cwd)).toThrow(/thinking/);
  expect(applyChange(roles, findTarget(targets, "thinking"), { thinking: "medium" }, context()).ok).toBe(false);
  expect(readFileSync(file, "utf8")).toBe(after);
  expect(existsSync(join(dir, "oracle.md"))).toBe(false);
});

it("单并发连续释放时只启动队首，剩余排队项不会被取消", () => {
  const gate = new Gate(() => 1);
  const order: string[] = [];
  for (const id of ["a", "b", "c", "d"]) gate.launchOrQueue(id, () => order.push(id));
  expect(gate.release()).toEqual([]);
  expect(gate.queued).toBe(2);
  expect(gate.dequeue("c")).toBe(true);
  gate.release();
  expect(order).toEqual(["a", "b", "d"]);
});

it.each(["reviewer", "researcher", "planner", "oracle"])("%s 旧角色保留定制但不能放宽工具或覆盖守则", name => {
  const dir = join(cwd, ".pi/agents");
  mkdirSync(join(dir, "_shared"), { recursive: true });
  writeFileSync(join(dir, "_shared/subagent-conduct.md"), "旧守则");
  writeFileSync(join(dir, "_shared/local.md"), "额外要求");
  const readRole = (fields: string) => {
    writeFileSync(join(dir, name + ".md"),
      `---\nname: ${name}\ndescription: test\nmodel: dev/model:low\n${fields}\n---\n角色定制`);
    return findAgent(discoverAgents(cwd), name)!;
  };
  const inherited = readRole("");
  expect(inherited.tools).toEqual(["read", "bash", "grep", "find", "ls"]);
  expect(inherited.systemPrompt).toContain("禁止再派发");
  expect(inherited.systemPrompt).toContain("只读角色不得修改文件");
  expect(inherited.systemPrompt).toContain("角色定制");
  expect(inherited).toMatchObject({ model: "dev/model", thinking: "low" });
  const restricted = readRole("tools: read, write, edit, *\ninclude: [local, subagent-conduct]");
  expect(restricted.tools).toEqual(["read"]);
  expect(restricted.systemPrompt).toContain("额外要求");
  expect(restricted.systemPrompt).not.toContain("旧守则");
  expect(restricted.systemPrompt).toContain("禁止再派发");
  const empty = readRole("tools: [write, edit]");
  expect(empty.tools).toEqual([]);
  expect(buildPiArgs({
    agentName: name, tools: empty.tools, systemPrompt: empty.systemPrompt, cwd, depth: 1,
    maxDepth: 1, childSync: false, sync: false,
  })).toContain("--no-tools");
});

it.each([
  ["stop", "", false],
  ["length", "截断", false],
  ["error", "断流", false],
  ["aborted", "中止", false],
  ["toolUse", "过程", false],
  ["stop", "中止", true],
] as const)("最后一条 assistant 为 %s / %s / aborted=%s 时不能借用旧结论", (stopReason, text, aborted) => {
  const state = newEventState();
  let out = "";
  const emit = (event: object) => applyEventLine(JSON.stringify(event), state, {
    out: { write: s => { out += s; } }, activity: null,
  });
  const old = { role: "assistant", stopReason: "stop", content: "上轮结论" };
  emit({ type: "agent_end", messages: [old] });
  expect(state.finalText).toBe("上轮结论");
  emit({ type: "agent_start" });
  emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "过程说明" } });
  expect(out).toBe("过程说明");
  expect(state.finalText).toBe("");
  emit({ type: "agent_end", aborted, messages: [
    old, { role: "assistant", stopReason: "toolUse", content: "调用工具" },
    { role: "toolResult", content: "工具输出" },
    { role: "assistant", stopReason, content: text || [{ type: "thinking", thinking: "无正文" }] },
  ] });
  expect(state.finalText).toBe("");
  expect(state.lastStopReason).toBe(stopReason);
  expect(state.aborted).toBe(aborted || stopReason === "aborted");
});

it.each(["\r\n", ""])("大于 1 MiB 的 agent_end 在分块、同块多行和末行 %j 时保留最终交付", ending => {
  const messages = Array.from({ length: 22 }, () => ({ role: "toolResult", content: "x".repeat(49_000) }));
  const last = { role: "assistant", content: "最终结论", stopReason: "stop" };
  const end = JSON.stringify({ type: "agent_end", messages: [...messages, last] });
  expect(end.length).toBeGreaterThan(1024 * 1024);
  const raw = '{"type":"agent_start"}\n' + end + ending;
  const reader = new EventLines();
  const state = newEventState();
  const lines = [];
  for (let offset = 0; offset < raw.length; offset += 16384) {
    lines.push(...reader.push(raw.slice(offset, offset + 16384)));
  }
  const tail = reader.flush();
  if (tail) lines.push(tail);
  expect(lines).toHaveLength(2);
  for (const line of lines) applyEventLine(line, state, { out: { write: vi.fn() }, activity: null });
  expect(state.ended).toBe(true);
  expect(state.finalText).toBe("最终结论");
  expect(reader.flush()).toBe("");
});
