/**
 * 整套自检与真实 Pi 进程共用一次性沙盒。只传运行所需环境，
 * 防止继承用户模型凭据、代理或真实 Pi 配置目录。
 */
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = process.env.NONLLIS_TEST_PI_CLI || join(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "bundle", "cli.js");
const temp = mkdtempSync(join(tmpdir(), "nonllis-pi-"));
const cwd = join(temp, "workspace");
const agentDir = join(temp, "agent");
const orig = process.cwd();
let soloClose;
let independentClose;
try {
  for (const key of Object.keys(process.env)) {
    if (!["PATH", "SystemRoot", "LANG"].includes(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    HOME: temp, USERPROFILE: temp, TMPDIR: temp, TEMP: temp, TMP: temp,
    PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1", PI_SKIP_VERSION_CHECK: "1",
  });
  mkdirSync(cwd);
  mkdirSync(agentDir);
  process.chdir(cwd);
  // 走宿主自带的 jiti，避免额外的 TS 运行时依赖。
  const { createJiti } = createRequire(cli)("jiti");
  const jiti = createJiti(import.meta.url, { tryNative: false, fsCache: false });
  await jiti.import("./selftest.ts");
  await smoke(jiti);
} finally {
  process.chdir(orig);
  rmSync(temp, { recursive: true, force: true });
}

// 只监听回环地址。第一次工具调用使会话真正写盘，第二次请求阻塞，
// 这样取消续跑能验证历史确实进入了新请求。
function mockProvider(requests) {
  return createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    requests.push(request);
    const { model, messages } = request;
    const last = messages.at(-1);
    if (model === "denied" || model === "retry") {
      const code = model === "retry" ? 503 : 403;
      res.writeHead(code, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: code + " local rejection" } }));
    }
    if (model === "pause" && last.role === "tool") return;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const emit = (delta, finish_reason = null) => {
      const frame = { id: "test", object: "chat.completion.chunk", model, created: 1, choices: [{ index: 0, delta, finish_reason }] };
      res.write("data: " + JSON.stringify(frame) + "\n\n");
    };
    emit({ role: "assistant" });
    const rpc = model === "rpc-abort" || model === "rpc-success";
    const lineCalls = [
      ["nonllis_line", { action: "use", line: "sf" }],
      ["nonllis_line", { action: "current" }],
      ["nonllis_task", { action: "create", title: "SF task", slug: "sf-task" }],
    ];
    const count = messages.filter(m => m.role === "tool").length;
    const actions = model === "lines" ? lineCalls : model === "solo-init" ? [["nonllis_init", {}]] : [];
    if ((model === "solo" || model === "independent") && last.role === "user" && count < 2) {
      const create = model === "solo"
        ? { action: "create", title: "solo", tier: "large" }
        : { action: "create", title: "independent review", slug: "independent-review", tier: "large" };
      if (!count) actions[count] = ["nonllis_task", create];
      else if (JSON.stringify(last.content).includes("确认按 PRD 开始实施")) {
        actions[count] = ["nonllis_task", { action: "start" }];
      }
    }
    if (model === "plan-reader" && count === 0) {
      const base = join(temp, "package/prompts");
      const system = JSON.stringify(messages.filter(m => m.role === "system"));
      const link = /交互规范\]\(([^)]+)\)/.exec(JSON.stringify(last.content))?.[1];
      if (system.includes("nonllis-start 模板目录（相对链接基准） " + base) && link === "../references/interaction.md") {
        actions[0] = ["read", { path: join(base, link) }];
      }
    }
    if (model === "review-cap" && count === 0) {
      actions[0] = ["acp_delegate", { agent: "reviewer", task: "review", selection: {
        model: "local/cli-global", thinkingLevel: "high", reason: "跨模块评审",
      } }];
    }
    if (model === "review-resume" && count === 0) {
      actions[0] = ["acp_delegate", { agent: "reviewer", task: "review", resumeFrom: "old", model: "local/ok" }];
    }
    if (model === "status-reader" && count === 0) actions[0] = ["nonllis_task", { action: "status" }];
    if (model === "solo" && count === 2 && soloClose) actions[count] = ["nonllis_task", soloClose];
    if (model === "independent" && last.role === "user" && count === 2 && independentClose) {
      actions[count] = ["nonllis_task", independentClose];
    }
    if (actions[count]) {
      const [name, params] = actions[count];
      emit({ tool_calls: [{ index: 0, id: "line-" + count, type: "function", function: {
        name, arguments: JSON.stringify(params),
      } }] });
      emit({}, "tool_calls");
    } else if (rpc && last.role === "user" && !messages.some(m => m.role === "tool")) {
      const args = { agent: "worker", task: "RPC child", model: model === "rpc-abort" ? "local/pause" : "local/ok",
        timeoutMinutes: 0.5 };
      emit({ tool_calls: [{ index: 0, id: "rpc-call", type: "function", function: {
        name: "acp_delegate", arguments: JSON.stringify(args),
      } }] });
      emit({}, "tool_calls");
    } else if ((model === "parent" || model === "pause" || model === "review-parent") && last.role === "user") {
      const name = model === "pause" ? "read" : "acp_delegate";
      const args = model === "review-parent"
        ? { agent: "reviewer", task: "independent review", selection: { model: "local/a", thinkingLevel: "low", reason: "只读检查" } }
        : model === "parent"
          ? { agent: "worker", task: "child", model: "local/ok" }
          : { path: "marker.txt" };
      emit({ tool_calls: [{ index: 0, id: "testcall", type: "function", function: { name, arguments: JSON.stringify(args) } }] });
      emit({}, "tool_calls");
    } else if (model === "length") {
      emit({ content: "未完成的部分输出" });
      emit({}, "length");
    } else {
      emit({ content: "本地成功 " + model });
      emit({}, "stop");
    }
    res.end("data: [DONE]\n\n");
  });
}

async function smoke(jiti) {
  const requests = [];
  const server = mockProvider(requests);
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const entry = join(root, "extensions/delegate/index.ts");
  const args = ["-ne", "-e", join(root, "extensions/nonllis/index.ts"), "-e", entry];
  const provider = {
    baseUrl: "http://127.0.0.1:" + server.address().port + "/v1",
    api: "openai-completions", apiKey: "offline",
    models: ["lines", "plan-reader", "status-reader", "solo-init", "solo", "independent", "ok", "a", "a:low", "cli-global", "denied", "retry", "pause", "parent", "review-parent", "review-cap", "review-resume", "rpc-abort", "rpc-success", "length"].map(id => ({ id, reasoning: ["a", "a:low", "cli-global"].includes(id) })),
  };
  writeFileSync(join(cwd, "marker.txt"), "RESUME_MARKER");
  writeFileSync(join(agentDir, "models.json"), JSON.stringify({ providers: { local: provider } }));
  writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ retry: { enabled: true, maxRetries: 4, baseDelayMs: 20 } }));
  const tools = new Map(), hooks = new Map(), commands = new Map(), widgets = [], sent = [], notes = [];
  const ctx = {
    mode: "rpc", hasUI: true, cwd, model: { provider: "local", id: "ok" },
    modelRegistry: { find: () => true },
    ui: { notify: msg => notes.push(msg), setWidget: (_id, lines) => widgets.push(lines), setStatus() {} },
  };
  const register = (map, name, value) => {
    assert(!map.has(name), "重复注册 " + name);
    map.set(name, value);
  };
  try {
    // 一次性模式用真正的主进程和子进程完成一次工具调用。
    const call = promisify(execFile)(process.execPath, [
      cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/parent", "delegate",
    ], { cwd, timeout: 45000, maxBuffer: 8 * 1024 * 1024 });
    call.child.stdin.end();
    const result = await call;
    assert.doesNotMatch(result.stderr, /conflict|failed to load/i);
    const names = r => r.tools?.map(t => t.function.name) ?? [];
    for (const name of ["acp_delegate", "acp_delegate_wait", "acp_delegate_cancel", "subagent_models"]) {
      assert.equal(names(requests[0]).filter(t => t === name).length, 1, result.stderr || name);
    }
    // 直接核对宿主发送的正文，防止只在工具描述中列出角色而遗漏选择指引。
    const waitTool = requests[0].tools.find(t => t.function.name === "acp_delegate_wait");
    assert.match(waitTool.function.description, /read 读取结果文件/);
    const parentPrompt = JSON.stringify(requests[0].messages);
    assert.equal(parentPrompt.split("主会话调度").length, 2);
    assert.match(parentPrompt, /降低总成本.*只有一项.*主动派发/);
    assert.match(parentPrompt, /追踪调用链交给 researcher/);
    assert.match(parentPrompt, /复杂依赖由 planner/);
    assert.match(parentPrompt, /方案取舍咨询 oracle/);
    assert.match(parentPrompt, /独立的 reviewer/);
    assert.match(parentPrompt, /实现与验证交给 worker/);
    assert.match(parentPrompt, /NEEDS_DECISION/);
    const child = requests.find(r => r.model === "ok");
    assert(child, result.stdout.slice(-1500));
    assert(!names(child).some(n => /^(acp_delegate|nonllis_|subagent_models)/.test(n)));
    assert.match(JSON.stringify(child.messages), /直接作为结果/);
    assert.doesNotMatch(JSON.stringify(child.messages), /主会话调度|追踪调用链交给 researcher/);
    assert.match(JSON.stringify(requests.at(-1).messages.at(-1)), /本地成功 ok/);
    assert(!existsSync(join(cwd, ".nonllis")));
    console.log("Pi CLI 双入口、一次性同步、子代理隔离通过");

    await realRpc(args, requests, "rpc-abort");
    await realRpc(args, requests, "rpc-success");

    // 用 RPC 的宿主回调控制等待时序，派发的每个子进程仍然运行真实 Pi。
    process.argv.splice(1, process.argv.length - 1, cli, ...args);
    process.env.PI_ACP_DELEGATE_MAX_CONCURRENT = "1";
    process.env.PI_ACP_DELEGATE_ERROR_STREAK = "2";
    const { default: extension } = await jiti.import(entry);
    extension({
      on: (name, fn) => register(hooks, name, fn),
      registerTool: t => register(tools, t.name, t),
      registerCommand: (name, t) => register(commands, name, t),
      registerShortcut() {}, registerMessageRenderer() {}, sendMessage: m => sent.push(m),
    });
    assert.deepEqual([...commands.keys()].sort(), ["acp-fleet", "submodel"]);
    await hooks.get("session_start")({}, ctx);
    const execute = (name, input) => tools.get(name).execute("test", input, undefined, undefined, ctx);
    const launch = async (model, options = {}) => {
      const r = await execute("acp_delegate", { agent: "worker", task: "local " + model, model: "local/" + model, timeoutMinutes: 0.5, ...options });
      assert(r.details?.async, r.content[0].text);
      return r.details.runId;
    };
    const wait = runId => execute("acp_delegate_wait", { runId, timeout: 35000 });
    const check = async (id, status, pattern) => {
      const result = await wait(id);
      assert.equal(result.details.status, status, result.content[0].text);
      assert.match(result.content[0].text, pattern);
    };
    const running = await launch("pause");
    // TUI 的 Esc 同样只结束等待，后续仍能取消并续跑这个子进程。
    let onKey;
    const tui = { ...ctx, mode: "tui", ui: {
      onTerminalInput: handler => {
        onKey = handler;
        return () => { onKey = undefined; };
      },
    } };
    const waiting = hooks.get("agent_before_settle")({}, tui);
    assert.equal(onKey("x"), undefined);
    assert.deepEqual(onKey("\x1b"), { consume: true });
    assert.equal(await waiting, undefined);
    assert.equal(onKey, undefined);
    const queued = await launch("ok");
    const skipped = await launch("denied");
    assert.match(JSON.stringify(widgets), /worker/);
    await commands.get("acp-fleet").handler("", ctx);
    assert.match(notes.at(-1), /1 运行中 \/ 2 排队/);
    await execute("acp_delegate_cancel", { runId: skipped });
    await check(skipped, "cancelled", /CANCELLED/);
    for (let i = 0; i < 400 && requests.at(-1).model !== "pause"; i++) await delay(25);
    for (let i = 0; i < 400 && requests.at(-1).messages.at(-1).role !== "tool"; i++) await delay(25);
    assert.equal(requests.at(-1).model, "pause");
    assert.match(JSON.stringify(requests.at(-1).messages.at(-1)), /RESUME_MARKER/);
    await execute("acp_delegate_cancel", { runId: running });
    await check(running, "cancelled", /resumeFrom/);
    await check(queued, "completed", /本地成功 ok/);
    await check(queued, "completed", /不重复正文/);
    const refused = await execute("acp_delegate", { agent: "reviewer", resumeFrom: running, task: "review" });
    assert.match(refused.content[0].text, /禁止跨角色续跑/);
    assert(!refused.details?.runId);
    await check(await launch("ok", { resumeFrom: running, task: "resume" }), "completed", /本地成功 ok/);
    assert.match(JSON.stringify(requests.at(-1).messages), /RESUME_MARKER/);
    assert.equal(sent.length, 0);
    console.log("Pi 异步、Fleet、排队、取消续跑与 wait 去重通过");
    for (const setting of ["delegate review", "delegate off", "broken", "workflow off"]) {
      const count = requests.length;
      const first = await launch("pause");
      const second = await launch("ok");
      for (let i = 0; i < 400 && (requests.length === count || requests.at(-1).messages.at(-1).role !== "tool"); i++) await delay(25);
      assert.equal(requests.at(-1).model, "pause");
      const flag = join(agentDir, setting === "workflow off" ? "nonllis-workflow.disabled"
        : setting === "delegate review" ? "nonllis-delegate.review" : "nonllis-delegate.disabled");
      writeFileSync(flag, "nonllis " + setting + "\n");
      const waiting = check(second, "cancelled", /设置/);
      await execute("acp_delegate_cancel", { runId: first });
      await check(first, "cancelled", /CANCELLED/);
      await waiting;
      assert(!requests.slice(count).some(req => req.model === "ok"));
      rmSync(flag);
    }
    console.log("Pi 排队任务启动前重新核对派发和工作流设置，收紧后不启动子进程");

    {
      const flag = join(agentDir, "nonllis-workflow.disabled");
      writeFileSync(flag, "nonllis workflow off\n");
      const coreTools = new Map(), coreHooks = new Map();
      let duringLookup;
      extension({
        on: (name, fn) => coreHooks.set(name, fn),
        registerTool: t => coreTools.set(t.name, t),
        registerCommand() {}, registerShortcut() {}, registerMessageRenderer() {}, sendMessage() {},
        exec: async () => {
          duringLookup?.();
          return { code: 1, stdout: "", stderr: "" };
        },
      });
      const coreCtx = { ...ctx, sessionManager: { getSessionId: () => "queue-test" } };
      await coreHooks.get("session_start")({}, coreCtx);
      const act = (name, input) => coreTools.get(name).execute("test", input, undefined, undefined, coreCtx);
      const worker = (model, dir) => act("acp_delegate", {
        agent: "worker", task: "local " + model, model: "local/" + model, cwd: dir, timeoutMinutes: 0.5,
      });
      const src = join(temp, "restricted/src"), alias = join(temp, "worker-link");
      mkdirSync(join(temp, "restricted/.nonllis/RUNTIME"), { recursive: true });
      writeFileSync(join(temp, "restricted/.nonllis/RUNTIME/close-pending.json"), "{}");
      mkdirSync(src);
      symlinkSync(src, alias, "dir");
      const count = requests.length;
      const denied = await worker("ok", alias);
      assert.match(denied.content[0].text, /禁止委派写入/);
      assert(!denied.details?.runId);
      coreCtx.cwd = join(temp, "initiator");
      mkdirSync(join(coreCtx.cwd, ".nonllis"), { recursive: true });
      duringLookup = () => {
        duringLookup = undefined;
        rmSync(alias);
        symlinkSync(cwd, alias, "dir");
      };
      const changed = await worker("ok", alias);
      assert.equal(duringLookup, undefined);
      assert.match(changed.content[0].text, /禁止委派写入/);
      assert(!changed.details?.runId);
      assert.equal(requests.length, count);
      coreCtx.cwd = cwd;
      const project = join(temp, "new-manifest");
      mkdirSync(join(project, ".nonllis"), { recursive: true });
      for (const target of [alias, project]) {
        const before = requests.length;
        const first = await worker("pause", cwd);
        const second = await worker("ok", target);
        assert(first.details?.runId && second.details?.runId);
        for (let i = 0; i < 400 && (requests.length === before || requests.at(-1).messages.at(-1).role !== "tool"); i++) await delay(25);
        assert.equal(requests.at(-1).model, "pause");
        if (target === alias) {
          rmSync(alias);
          symlinkSync(src, alias, "dir");
        } else {
          writeFileSync(join(target, ".nonllis/repos.json"), "{");
        }
        await act("acp_delegate_cancel", { runId: first.details.runId });
        const end = await act("acp_delegate_wait", { runId: second.details.runId, timeout: 35000 });
        assert.equal(end.details.status, "cancelled");
        assert.match(end.content[0].text, /受限/);
        assert(!requests.slice(count).some(req => req.model === "ok"));
      }
      await coreHooks.get("session_shutdown")?.({}, coreCtx);
      rmSync(flag);
      console.log("Pi 拒绝直接或排队后进入受限项目，拒绝排队后损坏的清单");
    }
    await check(await launch("length"), "failed", /stopReason=length/);
    // RPC widget 清空时 run 已进入终态，通知合并定时器尚未执行。此时模拟真实 tool_result。
    const finishedRun = async () => {
      const original = ctx.ui.setWidget;
      let done;
      const ended = new Promise(resolve => { done = resolve; });
      ctx.ui.setWidget = (id, lines) => {
        original(id, lines);
        if (!lines) done();
      };
      try {
        const id = await launch("ok");
        await ended;
        return { id, path: join(temp, "acp-delegate", id + ".out") };
      } finally {
        ctx.ui.setWidget = original;
      }
    };
    const resultEvent = (toolName, input, text, isError = false) => hooks.get("tool_result")({
      type: "tool_result", toolName, input, isError, content: [{ type: "text", text }],
    }, ctx);
    const unseen = await finishedRun();
    resultEvent("bash", { command: "wc -c " + unseen.path }, "16");
    resultEvent("read", { path: unseen.path }, "本地成功 ok", true);
    resultEvent("read", { path: unseen.path }, "本地");
    await check(unseen.id, "completed", /<acp_delegate_result/);
    const read = await finishedRun();
    resultEvent("read", { path: read.path }, "本地成功 ok");
    await check(read.id, "completed", /你已读取过结果文件/);
    assert.equal(sent.length, 0);
    console.log("Pi 工具结果仅在成功返回全文后抑制重复交付");
    await check(await launch("denied"), "failed", /403/);
    await check(await launch("retry"), "failed", /error streak 2/);
    await check(await launch("pause", { timeoutMinutes: 0.002 }), "failed", /timed out/);
    const notified = await launch("ok");
    const settled = await hooks.get("agent_before_settle")({}, ctx);
    assert.deepEqual(settled.entries[0].details.runs, [notified]);
    await check(notified, "completed", /不重复正文/);
    assert.equal(await hooks.get("agent_before_settle")({}, ctx), undefined);
    await delay(350);
    assert.equal(sent.length, 0);
    console.log("Pi 失败、连续错误看门狗、硬时限与 settle 通知去重通过");

    const nonllis = join(root, "dist/cli.mjs");
    if (existsSync(nonllis)) {
      await promisify(execFile)(process.execPath, [nonllis, "submodel", "pi", "set", "worker", "local/cli-global", "low"], { cwd });
      await check(await launch("ok", { model: undefined }), "completed", /本地成功 cli-global/);
      assert.equal(requests.at(-1).model, "cli-global");
      assert.equal(requests.at(-1).reasoning_effort, "low");
      const messages = JSON.stringify(requests.at(-1).messages);
      assert.match(messages, /NEEDS_DECISION/);
      assert.match(messages, /弱化断言/);
      assert.doesNotMatch(messages, /nonllis:use-builtin/);
      console.log("Pi 全局 CLI 模型设置生效，子进程收到共享守则和内置正文");
    }
    mkdirSync(join(cwd, ".nonllis"));
    writeFileSync(join(cwd, ".nonllis/agents.json"), JSON.stringify({
      worker: { model: "local/denied", pi: { model: "local/ok" } },
    }));
    const submodel = commands.get("submodel").handler;
    await submodel("set thinking auto", ctx);
    assert.match(notes.at(-1), /明确指定 all/);
    const batch = await execute("subagent_models", { action: "set", target: "bc:thinking", thinking: "auto" });
    assert.match(batch.content[0].text, /明确指定 all/);
    await submodel("set bc:worker local/denied:low", ctx);
    assert.match(notes.at(-1), /local\/ok.*agents\.json/);
    const roleSnapshot = () => Object.fromEntries(readdirSync(join(agentDir, "agents")).map(file =>
      [file, readFileSync(join(agentDir, "agents", file), "utf8")]));
    const oldRoles = roleSnapshot();
    let preview;
    await submodel("", { ...ctx, ui: { ...ctx.ui,
      select: async (_, items) => items.find(item => item.startsWith("all ·") || item.includes("清除角色文件")),
      confirm: async (_, body) => { preview = body; return false; },
    } });
    assert.match(preview, /自动策略与上限 → 清除/);
    for (const role of ["oracle", "planner", "researcher", "reviewer", "worker"]) {
      assert(preview.includes(role + ".md"), role);
    }
    assert.deepEqual(roleSnapshot(), oldRoles);
    await submodel("reset bc:worker model", ctx);
    const list = await execute("subagent_models", { action: "list" });
    assert.match(list.content[0].text, /worker.*local\/ok.*thinking=low/);
    await check(await launch("ok", { model: undefined }), "completed", /本地成功 ok/);
    console.log("Pi 命令写入、单字段重置、项目模型覆盖与下一次派发通过");
    {
      // 自动选择路径的宿主核对：工具 schema 与真实返回值都要指向具体值，不接受 auto 字面量。
      const selectionSchema = tools.get("acp_delegate").parameters.properties.selection;
      assert.match(selectionSchema.description, /填写具体 model 与 thinkingLevel/);
      assert.match(selectionSchema.description, /不要传 auto 字面量/);
      assert.doesNotMatch(selectionSchema.description, /仅填自动项/);
      const projectModels = join(cwd, ".nonllis/agents.json");
      const savedModels = readFileSync(projectModels, "utf8");
      const savedGetAvailable = ctx.modelRegistry.getAvailable;
      writeFileSync(projectModels, JSON.stringify({ worker: { pi: { model: "auto", thinking: "auto" } } }));
      ctx.modelRegistry.getAvailable = () => [
        { provider: "local", id: "a", reasoning: false },
        { provider: "local", id: "ok", reasoning: true },
      ];
      try {
        const list = await execute("subagent_models", { action: "list" });
        assert.match(list.content[0].text, /不要传 auto/);
        assert.match(list.content[0].text, /"model":"local\/a"/);
        const auto = await execute("acp_delegate", {
          agent: "worker", task: "auto ux", selection: { model: "auto", reason: "只读检查" },
        });
        assert.match(auto.content[0].text, /selection 不接受 auto/);
        assert(!auto.details?.runId);
        const missing = await execute("acp_delegate", {
          agent: "worker", task: "auto ux", selection: { model: "local/a", reason: "只读检查" },
        });
        assert.match(missing.content[0].text, /selection\.thinkingLevel/);
        assert(!missing.details?.runId);
        const good = await execute("acp_delegate", {
          agent: "worker", task: "auto ux",
          selection: { model: "local/a", thinkingLevel: "off", reason: "只读检查" },
        });
        assert.match(good.content[0].text, /请求 auto\/auto，策略 balanced，选择 local\/a\/off/);
        assert.match(good.content[0].text, /未确认/);
        await check(good.details.runId, "completed", /本地成功 a/);
      } finally {
        writeFileSync(projectModels, savedModels);
        if (savedGetAvailable) ctx.modelRegistry.getAvailable = savedGetAvailable;
        else delete ctx.modelRegistry.getAvailable;
      }
      console.log("Pi 自动选择 schema 与 selection 报错、成功路径通过");
    }
    const { makePolyrepo } = await jiti.import("../fixtures/polyrepo.ts");
    const fx = makePolyrepo(join(temp, "poly"), { lines: ["sf", "hy"] });
    mkdirSync(join(fx.platform, ".nonllis/spec/lines/sf"), { recursive: true });
    await realRpc(args, requests, "lines", fx.platform);

    // 独立评审样例只模拟合规证据，不证明真实评审者或真人身份；本地回环夹具不调用网关。
    const reviewed = join(temp, "reviewed");
    mkdirSync(reviewed);
    const reviewedInit = promisify(execFile)(process.execPath, [
      cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/solo-init", "初始化",
    ], { cwd: reviewed, timeout: 15000 });
    reviewedInit.child.stdin.end();
    await reviewedInit;
    assert(existsSync(join(reviewed, ".nonllis/tasks")));
    await realRpc(args, requests, "independent", reviewed);

    // 从发行物副本加载入口，旧项目仍有历史指引；命令参数必须进入真实用户消息。
    const pkg = join(temp, "package");
    cpSync(join(root, "dist/nonllis"), pkg, { recursive: true });
    const old = join(reviewed, ".nonllis/workflow.local.md");
    const custom = "Legacy: /nonllis-status and nonllis-before-dev";
    writeFileSync(old, custom);
    const snapshot = () => execFileSync("git", ["status", "--porcelain", "-uall"], { cwd: reviewed, encoding: "utf8" });
    const head = () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: reviewed, encoding: "utf8" });
    const original = [head(), snapshot()];
    const invoke = async (message, model = "ok", workspace = reviewed) => {
      const child = promisify(execFile)(process.execPath, [
        cli, "-ne", "-e", join(pkg, "extensions/nonllis/index.ts"), "-e", join(pkg, "extensions/delegate/index.ts"), "--skill", join(pkg, "skills"),
        "--prompt-template", join(pkg, "prompts"), "--mode", "json", "-p", "--no-session", "--model", "local/" + model, message,
      ], { cwd: workspace, timeout: 15000 });
      child.child.stdin.end();
      const result = await child;
      assert.doesNotMatch(result.stderr, /conflict|failed to load/i);
    };
    const emptyProject = join(temp, "not-initialized");
    mkdirSync(emptyProject);
    await invoke("/nonllis-status", "ok", emptyProject);
    assert.match(JSON.stringify(requests.at(-1).messages.at(-1)), /没有 .*只提示 .*nonllis-init.*停止，不调用工具/);
    assert(!names(requests.at(-1)).includes("nonllis_task"));
    assert(!existsSync(join(emptyProject, ".nonllis")));
    await invoke("/nonllis-start plan", "plan-reader");
    const reference = requests.at(-1).messages.at(-1);
    assert.equal(reference.role, "tool");
    assert.match(JSON.stringify(reference), /推荐项恒定排在第一位/);
    for (const [command, marker] of [
      ["nonllis-init", "执行 nonllis 初始化"], ["nonllis-start status", "## status"],
      ["nonllis-status", "只读汇报"], ["nonllis-finish journal", "## journal"],
      ["skill:nonllis-brainstorm", "#plan"], ["skill:nonllis-check prepare", "## prepare"],
      ["skill:nonllis-before-dev", "#prepare"], ["skill:nonllis-update-spec", "#spec"],
    ]) {
      const before = requests.length;
      await invoke("/" + command + " fixture-argument");
      assert.equal(requests.length, before + 1);
      const messages = requests.at(-1).messages;
      assert(JSON.stringify(messages).includes(custom));
      const context = JSON.stringify(messages.filter(m => m.role === "system"));
      assert(!context.includes("fixture-argument") && !context.includes("$ARGUMENTS"));
      const section = command === "nonllis-status" ? "status" : /^#[a-z]+$/.test(marker) ? marker.slice(1) : "";
      if (section) assert(context.includes(" / " + section + "）"), command);
      else assert(!context.includes("本轮仅供对应请求参考"));
      const user = JSON.stringify(messages.at(-1));
      assert(user.includes(marker) && user.includes("fixture-argument"), command + " " + user.slice(0, 200));
      assert(!user.includes("$ARGUMENTS"));
    }
    for (const name of ["nonllis-start status", "nonllis-status"]) {
      await invoke("/" + name, "status-reader");
      assert.match(JSON.stringify(requests.at(-1).messages.at(-1)), /checkouts:.*tasks:.*pointers:/);
    }
    for (const mode of ["on", "off", "review"]) {
      const flag = join(agentDir, mode === "review" ? "nonllis-delegate.review" : "nonllis-delegate.disabled");
      if (mode !== "on") writeFileSync(flag, "nonllis delegate " + mode + "\n");
      for (const entry of ["check spec", "update-spec"]) {
        await invoke("/skill:nonllis-" + entry + " 校验未通过，缺少复核证据");
        const prompt = JSON.stringify(requests.at(-1).messages);
        assert.match(prompt, /写规范前先核对校验与复核证据.*逐行自检.*必须先通过独立只读评审.*停止写入/);
        assert.deepEqual([head(), snapshot()], original);
      }
      const workflow = join(agentDir, "nonllis-workflow.disabled");
      writeFileSync(workflow, "nonllis workflow off\n");
      await invoke("/skill:nonllis-update-spec");
      const core = requests.at(-1);
      const context = JSON.stringify(core.messages);
      assert.equal(names(core).includes("acp_delegate"), mode !== "off");
      if (mode === "review") {
        const description = core.tools.find(t => t.function.name === "acp_delegate").function.description;
        assert(description.includes("reviewer") && !description.includes("worker"));
      }
      assert.equal(context.includes("主会话调度"), mode === "on");
      assert(context.includes("Workflow: off.") && context.includes(custom) && context.includes("Delegate " + mode));
      assert(!context.includes("本轮仅供对应请求参考") && !context.includes("Follow the project workflow"));
      assert.deepEqual(names(core).filter(n => n.startsWith("nonllis_")).sort(), ["nonllis_line", "nonllis_task", "nonllis_worktree"]);
      await invoke("/nonllis-status", "status-reader");
      assert(JSON.stringify(requests.at(-1).messages.at(-1)).includes("checkouts:"));
      await invoke('/nonllis-journal -t "blocked" -s "blocked"');
      assert.deepEqual([head(), snapshot()], original);
      rmSync(workflow);
      if (mode !== "on") rmSync(flag);
    }
    assert.deepEqual([head(), snapshot()], original);
    const before = requests.length;
    await invoke('/nonllis-journal -t "Pi manual" -s "Plan only" -n first -n second');
    assert.equal(requests.length, before);
    assert.equal(head(), original[0]);
    const manual = readFileSync(join(reviewed, ".nonllis/workspace/non/journal-1.md"), "utf8");
    assert.match(manual, /Session 2: Pi manual[\s\S]*Plan only[\s\S]*待办　first\n- 待办　second/);
    assert.match(readFileSync(join(reviewed, ".nonllis/workspace/non/index.md"), "utf8"), /Total Sessions\*\*: 2/);
    assert.equal(snapshot().replace(/^ M \.nonllis\/workspace\/non\/(?:journal-1|index)\.md\n/gm, ""), original[1]);
    console.log("Pi 独立发行物的九个入口、旧项目指引、参数及原生手动日志通过");

    // 使用新进程验证开关，避免同一实例仍保留此前注册的工具。
    const marker = join(agentDir, "nonllis-delegate.disabled");
    const checkMode = async (workspace, expected) => {
      const first = requests.length;
      const child = promisify(execFile)(process.execPath, [
        cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/ok", "检查设置",
      ], { cwd: workspace, timeout: 15000 });
      child.child.stdin.end();
      await child;
      assert.equal(requests.length, first + 1);
      const tools = names(requests[first]);
      assert(!tools.some(name => name.startsWith("acp_delegate")));
      assert(tools.includes("subagent_models") && tools.includes("nonllis_init"));
      assert.equal(tools.includes("nonllis_task"), workspace === cwd);
      const text = JSON.stringify(requests[first].messages);
      assert.doesNotMatch(text, /主会话调度/);
      assert.equal(text.split(expected).length, 2);
      return text;
    };
    writeFileSync(marker, "nonllis delegate off\n");
    const outside = join(temp, "empty");
    mkdirSync(outside);
    await checkMode(outside, "Delegation: off.");
    const init = promisify(execFile)(process.execPath, [
      cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/solo-init", "初始化",
    ], { cwd: outside, timeout: 15000 });
    init.child.stdin.end();
    await init;
    assert(existsSync(join(outside, ".nonllis/tasks")));
    await realRpc(args, requests, "solo", outside);
    const solo = await checkMode(cwd, "Delegation: off.");
    assert.match(solo, /Investigate directly/);
    assert.doesNotMatch(solo, /delegate even one/);
    assert.match(solo, /限单仓单层、至多两文件，不改契约和核心不变量/);
    assert.match(solo, /提交须另获授权/);
    assert.match(solo, /close records the journal/);
    writeFileSync(marker, "tampered\n");
    const warning = await checkMode(cwd, "暂停派发，保留原有独立评审要求");
    assert.doesNotMatch(warning, /Delegation: off\.|delegate even one/);
    console.log("Pi 关闭派发时保留模型管理、工作流和项目外入口，损坏配置不授权自检");

    // review 只允许可信内置只读 reviewer，且实际调度只跑 reviewer。
    rmSync(marker);
    const reviewMarker = join(agentDir, "nonllis-delegate.review");
    writeFileSync(reviewMarker, "nonllis delegate review\n");
    const checkReview = async () => {
      const first = requests.length;
      const child = promisify(execFile)(process.execPath, [
        cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/ok", "检查 review 设置",
      ], { cwd, timeout: 15000 });
      child.child.stdin.end();
      await child;
      assert.equal(requests.length, first + 1);
      const toolNames = names(requests[first]);
      assert(toolNames.includes("acp_delegate"));
      assert(toolNames.includes("subagent_models"));
      assert(toolNames.includes("nonllis_init"));
      const tool = requests[first].tools.find(t => t.function.name === "acp_delegate");
      assert(tool.function.parameters.required.includes("task"));
      assert(!Object.hasOwn(tool.function.parameters.properties, "resumeFrom"));
      assert.match(tool.function.description, /仅用于达到独立评审条件时派发内置只读 reviewer/);
      assert.doesNotMatch(tool.function.description, /worker|researcher|planner|oracle/);
      const text = JSON.stringify(requests[first].messages);
      assert.equal(text.split("Delegation: review.").length, 2);
      assert.doesNotMatch(text, /主会话调度|追踪调用链交给 researcher|实现与验证交给 worker|复杂依赖由 planner|方案取舍咨询 oracle/);
      assert.doesNotMatch(text, /On only: /);
    };
    await checkReview();

    const refusedStart = requests.length;
    const refusedReview = promisify(execFile)(process.execPath, [
      cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/parent", "delegate worker",
    ], { cwd, timeout: 15000 });
    refusedReview.child.stdin.end();
    await refusedReview;
    assert.equal(requests.length, refusedStart + 2);
    assert(!requests.slice(refusedStart).some(r => r.model === "ok"));
    assert.match(JSON.stringify(requests.at(-1).messages), /review 模式仅允许内置只读 reviewer/);

    // 检查真实工具验证链，防止宿主静默丢弃不允许的参数后启动子会话。
    const resumeStart = requests.length;
    const deniedResume = promisify(execFile)(process.execPath, [
      cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/review-resume", "禁止续跑",
    ], { cwd, timeout: 15000 });
    deniedResume.child.stdin.end();
    await deniedResume;
    assert.equal(requests.length, resumeStart + 2);
    assert(!requests.slice(resumeStart).some(r => r.model === "ok"));
    assert.match(JSON.stringify(requests.at(-1).messages), /resumeFrom|禁止续跑/);

    const policyPath = join(cwd, ".nonllis/agents.json");
    const beforeAuto = readFileSync(policyPath, "utf8");
    const auto = JSON.stringify({ reviewer: { pi: { model: "auto", thinking: "auto", auto: { maxThinking: "low" } } } });
    writeFileSync(policyPath, auto);
    const limitStart = requests.length;
    const blocked = promisify(execFile)(process.execPath, [
      cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/review-cap", "review",
    ], { cwd, timeout: 15000 });
    blocked.child.stdin.end();
    await blocked;
    assert.deepEqual(requests.slice(limitStart).map(r => r.model), ["review-cap", "review-cap"]);
    assert.match(JSON.stringify(requests.at(-1).messages), /无法保证思考上限 low/);
    const reviewStart = requests.length;
    const allowedReview = promisify(execFile)(process.execPath, [
      cli, ...args, "--mode", "json", "-p", "--no-session", "--model", "local/review-parent", "delegate reviewer",
    ], { cwd, timeout: 25000 });
    allowedReview.child.stdin.end();
    await allowedReview;
    assert.equal(readFileSync(policyPath, "utf8"), auto);
    writeFileSync(policyPath, beforeAuto);
    assert.match(JSON.stringify(requests.at(-1).messages), /宿主实际值未确认/);
    assert(!requests.slice(reviewStart).some(r => r.model === "a:low"));
    const reviewChild = requests.slice(reviewStart).find(r => r.model === "a");
    assert.equal(reviewChild?.reasoning_effort, "low");
    assert(!names(reviewChild).some(n => /^(acp_delegate|nonllis_|subagent_models)/.test(n)));
    assert.match(JSON.stringify(requests.at(-1).messages), /本地成功|acp_delegate completed|独立 review/);
    assert.match(JSON.stringify(requests.at(-1).messages), /完成通知不代表评审通过/);
    assert.doesNotMatch(JSON.stringify(reviewChild.messages), /完成通知不代表评审通过/);
    console.log("Pi review 模式仅暴露并调度可信只读 reviewer，拒绝其他角色");
  } finally {
    hooks.get("session_shutdown")?.();
    server.closeAllConnections();
    server.close();
  }
}

// 用真实 CLI 的 stdin 和 stdout，覆盖低层 agent 已结束而 RPC 会话还在等子进程的窗口。
async function realRpc(args, requests, model, workspace = cwd) {
  const first = requests.length;
  const child = spawn(process.execPath, [cli, ...args, "--mode", "rpc", "--no-session", "--model", "local/" + model], {
    cwd: workspace, stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = new Promise(resolve => child.once("close", resolve));
  let pending = "", stderr = "", ended = false;
  const events = [];
  child.stderr.setEncoding("utf8").on("data", part => { stderr = (stderr + part).slice(-2000); });
  child.stdout.setEncoding("utf8").on("data", part => {
    const lines = (pending + part).split("\n");
    pending = lines.pop();
    for (const line of lines) if (line) events.push(JSON.parse(line));
  });
  closed.then(() => { ended = true; });
  const until = async (label, condition, ms) => {
    const deadline = Date.now() + ms;
    while (!condition()) {
      if (ended || Date.now() > deadline) {
        throw new Error(label + " 超时或进程退出 " + stderr + " " + events.slice(-8).map(e => e.type).join(","));
      }
      await delay(20);
    }
  };
  const settled = () => events.find(e => e.type === "agent_settled");
  try {
    child.stdin.write(JSON.stringify({ type: "prompt", id: "start", message: "RPC delegate" }) + "\n");
    if (model === "solo" || model === "independent") {
      const independent = model === "independent";
      await until(independent ? "独立评审任务创建" : "单模型创建任务", settled, 15000);
      const tasks = join(workspace, ".nonllis/tasks");
      const name = readdirSync(tasks).find(f => f.endsWith(independent ? "-independent-review" : "-solo"));
      assert(name);
      const template = readFileSync(join(tasks, name, "prd.md"), "utf8");
      assert.equal(template.trim().split("\n").length, 10);
      assert.doesNotMatch(template, /^## (Plan|Decisions)/m);
      assert.equal(JSON.parse(readFileSync(join(tasks, name, "task.json"), "utf8")).status, "planning");
      writeFileSync(join(workspace, ".nonllis/spec/planned.md"), "---\napplies-to:\n  - future/**/*.ts\nread-when: fixture\n---\n");
      writeFileSync(join(tasks, name, "prd.md"), "## Goal\nVerify Pi\n## Requirements\n- Example requirement\n## Planned Paths\n- `future/api.ts`\n## Acceptance Criteria\n- [ ] Example criterion\n");
      const turns = [["planning", "只展示 PRD，尚未批准"], ["planning", "确认按 PRD 开始实施"], ["in_progress", "核对开发状态"]];
      for (const [index, [phase, message]] of turns.entries()) {
        const start = requests.length;
        child.stdin.write(JSON.stringify({ type: "prompt", id: "phase-" + index, message }) + "\n");
        await until(phase, () => events.filter(e => e.type === "agent_settled").length === index + 2, 10000);
        const prompt = JSON.stringify(requests[start].messages);
        assert(prompt.includes("Status: " + phase));
        assert(prompt.includes("Active task: .nonllis/tasks/" + name));
        assert(prompt.includes("Specs to read: .nonllis/spec/planned.md"));
        if (index === 1) assert(requests.slice(start).some(r => r.messages.some(m =>
          m.role === "tool" && JSON.stringify(m.content).includes("Spec reasons: planned/glob"))));
        assert(prompt.includes(phase === "in_progress" ? "nonllis-check prepare" : "nonllis-start plan"));
        if (index === 0) {
          assert.match(prompt, /get approval before nonllis_task start/);
          assert.equal(requests.length - start, 1);
          assert.equal(JSON.parse(readFileSync(join(tasks, name, "task.json"), "utf8")).status, "planning");
        }
        if (phase === "in_progress") {
          assert.match(prompt, /stop before commit, archive and journal/);
          assert.match(prompt, /Squash `wip:` before merge or archive/);
        }
        if (independent) {
          assert.match(prompt, /主会话调度/);
          assert.doesNotMatch(prompt, /Delegation: off/);
        } else {
          assert.match(prompt, /Delegation: off/);
          assert.doesNotMatch(prompt, /Dispatch paths:|delegate even one|主会话调度/);
          if (phase === "in_progress") assert.match(prompt, /review every diff line/);
        }
      }
      const git = (...args) => execFileSync("git", args, { cwd: workspace, encoding: "utf8" }).trim();
      git("init", "-q", "-b", "main");
      git("config", "user.name", "Pi fixture");
      git("config", "user.email", "pi@example.invalid");
      git("add", "--", ".nonllis", "AGENTS.md");
      git("commit", "-qm", "work\n\nTask: " + name);
      const work = git("rev-parse", "HEAD");
      if (independent) {
        independentClose = {
          action: "close", name, summary: "Pi 模拟独立评审收尾", tests: ["Pi 隔离回归通过"],
          review: {
            kind: "independent", outcome: "passed",
            source: "fixture: simulated independent review (not a real reviewer identity)",
            conclusion: "逐行核对临时仓归档、journal 与提交归属，模拟独立评审通过",
            commits: [work],
          },
        };
      } else {
        soloClose = {
          action: "close", name, summary: "Pi 单模型收尾", tests: ["Pi 隔离回归通过"],
          review: { kind: "self", outcome: "passed", conclusion: "已逐行核对本次改动，全量验证通过", commits: [work] },
        };
      }
      const start = requests.length;
      child.stdin.write(JSON.stringify({ type: "prompt", id: "close", message: "close" }) + "\n");
      await until(independent ? "独立评审收尾" : "单模型收尾", () => events.filter(e => e.type === "agent_settled").length === turns.length + 2, 15000);
      assert.equal(requests.length - start, 2);
      const output = JSON.stringify(requests.at(-1).messages.at(-1));
      assert(output.includes("Closed " + name) && output.includes(work), output);
      assert(output.includes("Close-out: " + git("rev-parse", "HEAD")) && output.includes("Session: 1"), output);
      const journal = ".nonllis/workspace/non/journal-1.md";
      const journalText = git("show", "HEAD:" + journal);
      assert(journalText.includes(work));
      assert.match(journalText, /- 复核　(self|independent) review/);
      if (independent) {
        assert(journalText.includes("fixture: simulated independent review (not a real reviewer identity)"));
        assert(journalText.includes("模拟独立评审通过"));
      }
      const changed = git("diff", "--no-renames", "--name-only", work, "HEAD").split("\n");
      assert(changed.includes(journal) && changed.includes(".nonllis/workspace/non/index.md"));
      assert(changed.every(file => file.startsWith(".nonllis/tasks/") || file.startsWith(".nonllis/workspace/non/")));
      assert(!existsSync(join(tasks, name)));
      console.log(independent
        ? "真实 Pi 独立评审样例一次 close 收尾通过（仅模拟合规证据，不证明真人身份）"
        : "真实 Pi 单模型初始化、规划、开发与一次 close 收尾通过");
    } else if (model === "lines") {
      await until("同轮选线和创建任务", settled, 18000);
      const calls = requests.slice(first);
      assert.equal(calls.length, 4);
      assert.match(JSON.stringify(calls.at(-1).messages.at(-1)), /Created .nonllis\/tasks\/lines\/sf\//);
      child.stdin.write(JSON.stringify({ type: "prompt", id: "next", message: "check line" }) + "\n");
      await until("刷新客户线", () => requests.length >= first + 5, 6000);
      const system = JSON.stringify(requests[first + 4].messages[0]);
      assert.match(system, /Line: sf .*active task/);
      assert.match(system, /Repo backend: DMS\/SF\/main/);
      assert.match(system, /spec\/lines\/sf/);
      console.log("真实 Pi 同轮选线、创建任务与跨轮 Git 和规范刷新通过");
    } else if (model === "rpc-abort") {
      await until("等待 RPC 主轮结束和子进程挂起", () => events.some(e => e.type === "agent_end") &&
        requests.slice(first).some(r => r.model === "pause" && r.messages.at(-1).role === "tool"), 15000);
      // 普通命令含嵌套同名字段不应中止。真正的 abort 分块送入，验证跨 chunk 的 JSONL 分帧。
      child.stdin.write('{"type":"get_state","id":"probe","data":{"type":"abort"}}\n');
      await until("RPC 仍能处理普通命令", () => events.some(e => e.id === "probe" && e.success), 2000);
      assert(!settled());
      const started = Date.now();
      child.stdin.write('{"type":"ab');
      await delay(20);
      child.stdin.write('ort","id":"interrupt"}\n');
      await until("RPC 中止等待", () => settled() && events.some(e => e.id === "interrupt" && e.success), 3000);
      assert.equal(settled().aborted, true);
      assert.equal(requests.slice(first).filter(r => r.model === model).length, 2);
      console.log("真实 RPC abort 解除等待，耗时 " + (Date.now() - started) + "ms");
    } else {
      await until("正常 RPC 收尾", settled, 20000);
      assert.equal(settled().aborted, false);
      const turns = requests.slice(first).filter(r => r.model === model);
      assert.equal(turns.length, 3);
      const delivered = turns.at(-1).messages.filter(message => message.role === "user")
        .filter(message => JSON.stringify(message).includes("[acp_delegate completed]"));
      assert.equal(delivered.length, 1);
      console.log("真实 RPC 正常派发和收尾通知通过");
    }
  } finally {
    child.stdin.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await closed;
    clearTimeout(timer);
  }
}
