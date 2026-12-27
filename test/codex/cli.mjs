/** 真实 CLI + 回环 Responses 夹具。任何配置、审批、项目文件和提交都只存在于本次测试的临时目录。 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const mode = process.argv[2] ?? "all";
assert(["probe", "install", "all", "handoff"].includes(mode));
const dist = fileURLToPath(new URL("../../dist/codex", import.meta.url));
assert(existsSync(join(dist, "plugins/nonllis/mcp.cjs")), "Run npm run build:codex first");
const root = realpathSync(mkdtempSync(join(tmpdir(), "nonllis cli-")));
const handoff = mode === "handoff";
const cwd = handoff ? process.cwd() : join(root, "work");
const market = join(root, "local");
const env = { PATH: process.env.PATH, HOME: root, CODEX_HOME: join(root, "cfg"), LANG: "en_US.UTF-8", NONLLIS_LINE: "qa" };
const run = (bin, ...args) => execFileSync(bin, args, { cwd, env, timeout: 20000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const git = (...args) => run("git", ...args);
const plugin = (...args) => run("codex", "plugin", ...args);
const selector = "nonllis@nonllis-local";
const text = (file) => readFileSync(file, "utf8");
let requests = [], actions = [], compact = false;

// 每个 HTTP 响应只返回预先指定的一次工具调用或一条结束消息，不向外部模型发送任何内容。
const loopback = createServer(async (req, res) => {
  const body = [];
  for await (const chunk of req) body.push(chunk);
  requests.push(JSON.parse(Buffer.concat(body).toString()));
  const next = actions.shift();
  const item = next ? { type: "function_call", namespace: "mcp__nonllis", name: next[0],
    id: `fc_${randomUUID()}`, call_id: `call_${randomUUID()}`, arguments: JSON.stringify(next[1]), status: "completed" }
    : { type: "message", role: "assistant", status: "completed", id: `msg_${randomUUID()}`,
      content: [{ type: "output_text", text: "done", annotations: [] }] };
  const inputTokens = compact && next ? 5500 : 10;
  const response = { id: `resp_${randomUUID()}`, object: "response" };
  const events = [
    ["response.created", { response: { ...response, status: "in_progress", output: [] } }],
    ["response.output_item.added", { output_index: 0, item }], ["response.output_item.done", { output_index: 0, item }],
    ["response.completed", { response: { ...response, status: "completed", output: [item], usage: { input_tokens: inputTokens, output_tokens: 1, total_tokens: inputTokens + 1 } } }],
  ];
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(events.map(([type, data], i) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: i, ...data })}\n\n`).join(""));
});

async function turn(calls, { resume, fork, trusted = true, message = "nonllis fixture", forceCompact = false } = {}) {
  compact = forceCompact;
  requests = [];
  actions = [...calls];
  const args = ["exec", ...(resume ? ["resume"] : fork ? ["fork"] : []), "--json", "--skip-git-repo-check", "-m", "gpt-5.4"];
  // 隔离 HOME 中唯一来源为本次构建产物，永不把此参数用于用户的 Codex 配置。
  if (trusted) args.push("--dangerously-bypass-hook-trust");
  if (!resume && !fork) args.push("--sandbox", "read-only");
  for (const setting of [
    'model_provider="fixture"', 'model_providers.fixture.name="Fixture"', 'model_providers.fixture.wire_api="responses"',
    `model_providers.fixture.base_url="http://127.0.0.1:${loopback.address().port}/v1"`,
    "model_providers.fixture.request_max_retries=0", "model_providers.fixture.stream_max_retries=0",
    "analytics.enabled=false", "check_for_update_on_startup=false", `projects.${JSON.stringify(cwd)}.trust_level="trusted"`,
  ]) args.push("-c", setting);
  if (resume || fork) args.push(resume ?? fork);
  // 用一次高于阈值的 usage 让真实 CLI 运行自动压缩，验证紧接着的请求里恢复了最新状态。
  if (compact) args.push("-c", "model_auto_compact_token_limit=5000", "-c", "model_context_window=100000");
  args.push(message);
  const child = promisify(execFile)("codex", args, { cwd, env, timeout: 25000 });
  child.child.stdin.end();
  const { stdout, stderr } = await child;
  const events = stdout.trim().split("\n").map((line) => JSON.parse(line));
  const completed = events.filter((e) => e.type === "item.completed" && e.item.type === "mcp_tool_call");
  assert.equal(completed.length, calls.length, stdout + stderr);
  for (const [i, { item }] of completed.entries()) {
    assert.equal(item.status, "completed", JSON.stringify(item));
    assert.equal(item.tool, calls[i][0]);
  }
  const first = requests[0];
  const messages = first.input.filter((m) => m.role === "developer").flatMap((m) => m.content.map((c) => c.text));
  return { id: events[0].thread_id, first, state: messages.filter((s) => s.includes("Current nonllis snapshot")).at(-1), messages };
}

async function check() {
  if (handoff) {
    assert(cwd.startsWith(join(realpathSync(tmpdir()), "nonllis-omp-")) && cwd.endsWith("/repo"));
    delete env.NONLLIS_LINE;
  } else mkdirSync(cwd);
  if (mode === "install") delete env.CODEX_HOME;
  else mkdirSync(env.CODEX_HOME);
  cpSync(dist, market, { recursive: true });
  if (!handoff) {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("commit", "--allow-empty", "-qm", "initial");
  }
  console.log(run("codex", "--version"));
  const config = join(market, "plugins/nonllis/.mcp.json");
  const transport = JSON.parse(text(config));
  assert.equal(transport.mcpServers.nonllis.default_tools_approval_mode, undefined);
  // 仅临时副本允许模拟服务调用这些工具。发行配置必须保留默认审批。
  if (mode !== "install") {
    transport.mcpServers.nonllis.default_tools_approval_mode = "approve";
    writeFileSync(config, JSON.stringify(transport));
  }
  plugin("marketplace", "add", market);
  plugin("add", selector);
  if (handoff) {
    const name = process.argv[3];
    assert.match(name, /^\d\d-\d\d-example$/);
    const started = await turn([["nonllis_task", { action: "start", name }]]);
    assert.match(started.state, /Status: no_task/);
    assert(JSON.stringify(requests.at(-1).input).includes("Adopted " + name));
    const resumed = await turn([], { resume: started.id });
    assert(resumed.state.includes("Active task: .nonllis/tasks/" + name));
    return;
  }
  const empty = await turn([], { message: "$nonllis:nonllis-status" });
  assert(JSON.stringify(empty.first.input).includes("<name>nonllis:nonllis-status</name>"), "Codex did not expand the status skill");
  assert(!empty.state);
  assert(!empty.messages.some(m => m.includes("主会话调度")));
  const tools = empty.first.tools.find((t) => t.name === "mcp__nonllis")?.tools;
  assert.deepEqual(tools?.map((tool) => tool.name).sort(), ["nonllis_init", "nonllis_journal", "nonllis_line", "nonllis_task", "nonllis_worktree"]);
  for (const skill of readdirSync(join(market, "plugins/nonllis/skills"))) assert(JSON.stringify(empty.first).includes(skill), skill);
  console.log("✓ detached plugin, skills, five MCP tools, silent empty project");
  if (mode !== "install") {
    const marker = join(env.CODEX_HOME, "nonllis-delegate.disabled");
    const reviewMarker = join(env.CODEX_HOME, "nonllis-delegate.review");
    writeFileSync(marker, "nonllis delegate off\n");
    run(process.execPath, fileURLToPath(new URL("../../codex/delegate/cli.mjs", import.meta.url)), "install");
    const disabled = await turn([], { message: "$acp-delegate" });
    assert(JSON.stringify(disabled.first.input).includes("停止派发"));
    assert.equal(requests.length, 1);
    assert(disabled.messages.some(m => m.includes("Delegation: off")));
    rmSync(marker);
    const enabled = await turn([], { resume: disabled.id, message: "$acp-delegate" });
    assert(enabled.messages.filter(m => m.includes("Delegation: ")).at(-1)?.includes("Delegation: on"));
    const base = join(cwd, ".nonllis");
    const task = (action, params = {}) => ["nonllis_task", { action, ...params }];
    const a = await turn([["nonllis_init", {}], task("create", { title: "CLI fixture", slug: "cli-fixture", tier: "normal" })]);
    const name = readdirSync(join(base, "tasks")).find((file) => file.endsWith("-cli-fixture"));
    assert(name);
    const template = text(join(base, "tasks", name, "prd.md"));
    assert.equal(template.trim().split("\n").length, 10);
    assert.doesNotMatch(template, /^## (Plan|Decisions)/m);
    assert.equal(JSON.parse(text(join(base, "tasks", name, "task.json"))).status, "planning");
    const other = await turn([]);
    assert.match(other.state, /Status: no_task/);
    assert.equal(other.messages.filter(m => m.includes("主会话调度")).length, 1);
    assert.match(other.state, /接续先核对任务、PRD 和授权。nonllis_task start 的 name 填完整任务目录名/);
    assert.match(other.state, /限单仓单层、至多两文件，不改契约和核心不变量/);
    assert.match(other.state, /提交须另获授权/);
    assert.doesNotMatch(other.state, /^Active task:/m);
    assert.notEqual(other.id, a.id);
    assert.equal((await turn([], { trusted: false })).state, undefined);
    writeFileSync(join(base, "spec/planned.md"), "---\napplies-to:\n  - future/**/*.ts\nread-when: fixture\n---\n");
    writeFileSync(join(base, "tasks", name, "prd.md"), "## Goal\n\nVerify CLI\n\n## Requirements\n\n- Run the fixture\n\n## Planned Paths\n- `future/api.ts`\n## Acceptance Criteria\n\n- [ ] Successful plugin invocation\n");
    const pending = await turn([], { resume: a.id, message: "只展示 PRD，尚未批准" });
    assert.match(pending.state, /Status: planning/);
    assert(pending.state.includes("Specs to read: .nonllis/spec/planned.md"));
    assert.match(pending.state, /get approval before nonllis_task start/);
    assert.equal(JSON.parse(text(join(base, "tasks", name, "task.json"))).status, "planning");
    const resumed = await turn([task("start", { name })], { resume: a.id, message: "确认按 PRD 开始实施", forceCompact: true });
    assert.equal(resumed.id, a.id);
    assert(requests.some(r => r.input.some(m => m.type === "function_call_output" &&
      JSON.stringify(m.output).includes("Spec reasons: planned/glob"))));
    assert.match(resumed.state, /Status: planning/);
    assert(resumed.messages.some(m => m.includes("主会话调度")));
    assert(resumed.messages.some((m) => m.includes("Checkout: main")));
    assert(requests.length >= 3, "CLI skipped compaction");
    const restored = requests.at(-1).input.filter((m) => m.role === "developer").flatMap((m) => m.content.map((c) => c.text));
    assert(restored.some((m) => m.includes("主会话调度") && m.includes("Checkout: main") && m.includes("Status: in_progress")), "compact did not refresh the task state");
    assert(restored.some(m => m.includes("Status: in_progress") && m.includes("Squash `wip:` before merge or archive")));
    assert(restored.some(m => m.includes("Status: in_progress") && m.includes("Spec reasons: planned/glob")));
    const fork = await turn([], { fork: a.id });
    assert.notEqual(fork.id, a.id);
    assert.match(fork.state, /Status: no_task/);
    assert(fork.messages.some((m) => m.includes("Status: in_progress")));
    console.log("✓ initialization, same-turn MCP, untrusted hooks, resume, compact, fork and latest state");
    if (mode === "all") {
      writeFileSync(marker, "nonllis delegate off\n");
      const solo = await turn([task("current")], { resume: a.id, forceCompact: true });
      assert.match(solo.state, /Delegation: off/);
      assert.match(solo.state, /review every diff line/);
      assert.doesNotMatch(solo.state, /Dispatch paths:|acp_reviewer|主会话调度/);
      assert(requests.length >= 3);
      const latest = requests.at(-1).input.filter(m => m.role === "developer")
        .flatMap(m => m.content.map(c => c.text)).filter(s => s.includes("Current nonllis snapshot")).at(-1);
      assert.match(latest, /Delegation: off/);
      assert.match(latest, /Squash `wip:` before merge or archive/);
      assert.doesNotMatch(latest, /Dispatch paths:|acp_reviewer|主会话调度/);
      rmSync(marker);
      console.log("✓ single-model resume and compaction");
      writeFileSync(reviewMarker, "nonllis delegate review\n");
      const reviewTurn = await turn([task("current")], { resume: a.id, forceCompact: true });
      assert.match(reviewTurn.state, /Delegation: review\./);
      assert.match(reviewTurn.state, /acp_reviewer/);
      assert.doesNotMatch(reviewTurn.state, /主会话调度|Use Codex agents for host-specific delegation|On only:|acp_researcher|acp_worker/);
      assert(requests.length >= 3);
      const reviewLatest = requests.at(-1).input.filter(m => m.role === "developer")
        .flatMap(m => m.content.map(c => c.text)).filter(s => s.includes("Current nonllis snapshot")).at(-1);
      assert.match(reviewLatest, /Delegation: review\./);
      assert.match(reviewLatest, /acp_reviewer/);
      assert.match(reviewLatest, /Squash `wip:` before merge or archive/);
      assert.match(reviewLatest, /stay pending and block commits and close-out/);
      assert.match(reviewLatest, /stop before commit, archive and journal/);
      assert.match(reviewLatest, /\$nonllis:nonllis-check/);
      assert(reviewLatest.includes("Active task: .nonllis/tasks/" + name));
      assert.doesNotMatch(reviewLatest, /主会话调度|Use Codex agents for host-specific delegation|On only:|acp_researcher|acp_worker/);
      rmSync(reviewMarker);
      console.log("✓ review-mode resume and compaction");
      git("add", "--", ".nonllis", "AGENTS.md");
      git("commit", "-qm", `work\n\nTask: ${name}`);
      const oid = git("rev-parse", "HEAD");
      git("commit", "--allow-empty", "-qm", `follow-up\n\nTask: ${name}`);
      const fix = git("rev-parse", "HEAD");
      // 独立评审样例仅模拟合规证据，不证明真实评审者或真人身份；本地回环夹具不调用网关。
      const review = { kind: "independent", outcome: "passed",
        source: "fixture: simulated independent review (not a real reviewer identity)",
        conclusion: "逐行核对 CLI 归档、工作提交归属、journal 与索引，模拟独立评审通过", commits: [oid, fix] };
      const last = await turn([task("close", { name, summary: "CLI fixture complete", tests: ["npm run test:codex passed"], review })], { resume: a.id });
      assert.match(last.state, /Status: in_progress/);
      assert(!last.state.includes("acp_delegate"));
      assert(last.state.includes("Active task: .nonllis/tasks/" + name));
      assert.match(last.state, /Dispatch paths:/);
      assert.match(last.state, /acp_reviewer/);
      const output = requests.at(-1).input.filter((item) => item.type === "function_call_output")
        .map((item) => JSON.stringify(item.output)).join("\n");
      assert.match(output, new RegExp(`Closed ${name}`));
      assert.match(output, /Work commits: 2/);
      assert(output.includes(oid) && output.includes(fix));
      const closeOid = /Close-out: ([0-9a-f]{40})/.exec(output)?.[1];
      assert(closeOid, output);
      assert.match(output, /Session: 1/);
      const month = git("log", "-1", "--format=%cd", "--date=short", closeOid).slice(0, 7);
      const closeFiles = git("show", "--pretty=format:", "--name-only", closeOid).split("\n").filter(Boolean).sort();
      assert.deepEqual(closeFiles, [
        `.nonllis/tasks/archive/${month}/${name}/prd.md`,
        `.nonllis/tasks/archive/${month}/${name}/task.json`,
        ".nonllis/workspace/non/index.md",
        ".nonllis/workspace/non/journal-1.md",
      ].sort());
      const closed = await turn([], { resume: a.id });
      assert.match(closed.state, /Status: no_task/);
      assert(!closed.state.includes("acp_delegate"));
      assert.match(closed.state, /delegate even one lookup/);
      assert.match(closed.state, /限单仓单层、至多两文件，不改契约和核心不变量/);
      assert.match(closed.state, /提交须另获授权/);
      const journal = text(join(base, "workspace/non/journal-1.md"));
      assert.match(journal, /CLI fixture complete/);
      assert(journal.includes(oid) && journal.includes(fix));
      assert(journal.includes("simulated independent review"));
      assert(!existsSync(join(base, "tasks", name)));
      assert.match((await turn([], { resume: closed.id })).state, /Status: no_task/);
      const override = join(base, "workflow.local.md");
      writeFileSync(override, "Project-specific fixture instruction");
      assert.match((await turn([], { resume: a.id })).state, /Project-specific fixture instruction/);
      rmSync(override);
      console.log("✓ real temporary Git commits, archive, journal, cleared session and project overrides");
      // 自检样例：普通档位单层改动带新增测试，开启派发时证据齐备即可一次 close 成功。
      const selfCreated = await turn([task("create", { title: "CLI self-check", slug: "cli-self-check", tier: "normal" })]);
      const selfName = readdirSync(join(base, "tasks")).find((file) => file.endsWith("-cli-self-check"));
      assert(selfName);
      writeFileSync(join(base, "tasks", selfName, "prd.md"),
        "## Goal\n\nVerify self-check close\n\n## Requirements\n\n- Run the fixture\n\n## Acceptance Criteria\n\n- [ ] Successful self-check close\n");
      await turn([task("start", { name: selfName })], { resume: selfCreated.id });
      mkdirSync(join(cwd, "src"), { recursive: true });
      writeFileSync(join(cwd, "src/self-check.ts"), "export const selfCheck = true;\n");
      writeFileSync(join(cwd, "src/self-check.test.ts"), "import { selfCheck } from \"./self-check.ts\";\nif (!selfCheck) throw new Error(\"self-check failed\");\n");
      git("add", "--", `.nonllis/tasks/${selfName}`, "src/self-check.ts", "src/self-check.test.ts");
      git("commit", "-qm", `feat: self-check fixture\n\nTask: ${selfName}`);
      const selfOid = git("rev-parse", "HEAD");
      const selfClose = await turn([task("close", {
        name: selfName,
        summary: "CLI self-check fixture complete",
        tests: ["npm run test:codex passed"],
        review: {
          kind: "self",
          outcome: "passed",
          conclusion: "逐行自检 CLI 临时仓改动与测试覆盖，执行全量校验，逐项核对通过，无遗留问题",
          commits: [selfOid],
        },
      })], { resume: selfCreated.id });
      assert.match(selfClose.state, /Status: in_progress/);
      assert(selfClose.state.includes("Active task: .nonllis/tasks/" + selfName));
      assert.match(selfClose.state, /Dispatch paths:/);
      assert.match(selfClose.state, /acp_reviewer/);
      assert.equal(requests.length, 2);
      const selfOutput = requests.at(-1).input.filter((item) => item.type === "function_call_output")
        .map((item) => JSON.stringify(item.output)).join("\n");
      assert.match(selfOutput, new RegExp(`Closed ${selfName}`));
      assert.match(selfOutput, /Work commits: 1/);
      assert(selfOutput.includes(selfOid), selfOutput);
      const selfCloseOid = /Close-out: ([0-9a-f]{40})/.exec(selfOutput)?.[1];
      assert(selfCloseOid, selfOutput);
      const selfSession = Number(/Session: (\d+)/.exec(selfOutput)?.[1]);
      assert.equal(selfSession, 2);
      const selfMonth = git("log", "-1", "--format=%cd", "--date=short", selfCloseOid).slice(0, 7);
      const selfCloseFiles = git("show", "--pretty=format:", "--name-only", selfCloseOid).split("\n").filter(Boolean).sort();
      assert.deepEqual(selfCloseFiles, [
        `.nonllis/tasks/archive/${selfMonth}/${selfName}/prd.md`,
        `.nonllis/tasks/archive/${selfMonth}/${selfName}/task.json`,
        ".nonllis/workspace/non/index.md",
        ".nonllis/workspace/non/journal-1.md",
      ].sort());
      assert(!existsSync(join(base, "tasks", selfName)));
      const selfJournal = text(join(base, "workspace/non/journal-1.md"));
      assert.match(selfJournal, /CLI self-check fixture complete/);
      assert.equal((selfJournal.match(/## Session 2:/g) ?? []).length, 1);
      assert(selfJournal.includes(selfOid));
      assert.match(selfJournal, /逐行自检/);
      assert.match(selfJournal, /- 复核　self review/);
      assert.equal(selfJournal.slice(0, journal.length), journal);
      assert.match((await turn([], { resume: selfCreated.id })).state, /Status: no_task/);
      console.log("✓ Codex 自检样例一次 close 成功，归档、journal、索引与提交归属一致");
      const custom = "Legacy: /nonllis-status and nonllis-before-dev";
      writeFileSync(override, custom);
      const head = git("rev-parse", "HEAD");
      const before = git("status", "--porcelain", "-uall");
      for (const mode of ["on", "off", "review"]) {
        const flag = mode === "review" ? reviewMarker : marker;
        if (mode !== "on") writeFileSync(flag, "nonllis delegate " + mode + "\n");
        for (const entry of ["check spec", "update-spec"]) {
          const guard = await turn([], { message: "$nonllis:nonllis-" + entry + " 校验未通过，缺少复核证据" });
          assert.match(JSON.stringify(guard.first.input), /写规范前先核对校验与复核证据.*逐行自检.*必须先通过独立只读评审.*停止写入/);
          assert.equal(git("status", "--porcelain", "-uall"), before);
        }
        const workflow = join(env.CODEX_HOME, "nonllis-workflow.disabled");
        writeFileSync(workflow, "nonllis workflow off\n");
        const core = await turn([task("status")], { message: "$nonllis:nonllis-update-spec" });
        const queries = core.first.tools.find(t => t.name === "mcp__nonllis").tools;
        assert.deepEqual(queries.map(t => t.name).sort(), ["nonllis_line", "nonllis_task", "nonllis_worktree"]);
        assert(core.state.includes(custom) && core.state.includes("Workflow: off."));
        assert(!core.state.includes("本轮仅供对应请求参考") && !core.state.includes("Map /nonllis-"));
        assert(core.messages.some(m => m.includes("Delegate " + mode)));
        assert.equal(core.messages.some(m => m.includes("主会话调度")), mode === "on");
        if (mode === "review") assert(core.state.includes("acp_reviewer") && !core.state.includes("acp_worker"));
        assert(JSON.stringify(requests.at(-1).input.at(-1)).includes("checkouts:"));
        assert.equal(git("status", "--porcelain", "-uall"), before);
        rmSync(workflow);
        if (mode !== "on") rmSync(flag);
      }
      const markers = {
        init: "执行 nonllis 初始化", start: "## status", check: "## prepare", finish: "## journal",
        status: "#status", brainstorm: "#plan", "before-dev": "#prepare", "update-spec": "#spec", journal: "#journal",
      };
      for (const [key, marker] of Object.entries(markers)) {
        const message = "$nonllis:nonllis-" + key + " fixture-argument";
        const sample = await turn([], { message });
        assert(sample.state.includes(custom));
        assert.equal(requests.length, 1);
        if (marker.startsWith("#") && !marker.startsWith("##")) {
          assert(sample.state.includes(" / " + marker.slice(1) + "）"), key);
          assert(!sample.state.includes("fixture-argument"));
        } else assert(!sample.state.includes("本轮仅供对应请求参考"));
        const input = JSON.stringify(sample.first.input);
        assert(input.includes("<name>nonllis:nonllis-" + key + "</name>") && input.includes(marker), key);
        assert(input.includes("fixture-argument") && !input.includes("$ARGUMENTS"));
      }
      assert.equal(git("rev-parse", "HEAD"), head);
      assert.equal(git("status", "--porcelain", "-uall"), before);
      rmSync(override);
      const planning = await turn([task("create", { title: "Manual planning", slug: "manual" })]);
      const manualName = readdirSync(join(base, "tasks")).find(file => file.endsWith("-manual"));
      const taskPath = join(base, "tasks", manualName, "task.json");
      const taskText = text(taskPath);
      const relevant = () => git("status", "--porcelain=v1", "-uall", "--", ".nonllis/tasks");
      const original = relevant();
      for (const skill of ["status", "start status"]) {
        const query = await turn([task("status")], { resume: planning.id, message: "$nonllis:nonllis-" + skill });
        assert.match(query.state, /Status: planning/);
        const receipt = requests.at(-1).input.findLast(item => item.type === "function_call_output");
        assert(JSON.stringify(receipt.output).includes(manualName));
        assert.equal(text(taskPath), taskText);
        assert.equal(text(join(base, "workspace/non/journal-1.md")), selfJournal);
        assert.equal(git("rev-parse", "HEAD"), head);
      }
      const manual = await turn([["nonllis_journal", {
        task: manualName, title: "Codex manual", summary: "Plan only", next: ["first", "second"],
      }]], { resume: planning.id, message: "$nonllis:nonllis-journal Codex manual Plan only" });
      assert.match(manual.state, /Status: planning/);
      assert.match((await turn([], { resume: planning.id })).state, /Status: planning/);
      assert.equal(text(taskPath), taskText);
      assert.equal(relevant(), original);
      assert.equal(git("rev-parse", "HEAD"), head);
      assert.match(text(join(base, "workspace/non/journal-1.md")), /Session 3: Codex manual[\s\S]*Plan only[\s\S]*待办　first\n- 待办　second/);
      assert.match(text(join(base, "workspace/non/index.md")), /Total Sessions\*\*: 3/);
      console.log("✓ Codex 旧项目九个技能实际展开、参数和规划日志");
      // 默认或显式构建的自定义变量都必须同时传到两个进程，不能仅观察 Hook 的摘要。
      const lineKey = transport.mcpServers.nonllis.env_vars.includes("CUSTOMER_LINE") ? "CUSTOMER_LINE" : "NONLLIS_LINE";
      env[lineKey] = "qa";
      mkdirSync(join(cwd, "lines/qa/backend"), { recursive: true });
      const manifest = { repos: [{ id: "backend", path: "backend" }], lines: { env: lineKey } };
      const line = await turn([["nonllis_init", manifest], task("create", { title: "line", slug: "fixture-line" })]);
      assert(readdirSync(join(base, "tasks/lines/qa")).some((name) => name.endsWith("-fixture-line")));
      const activeLine = await turn([], { resume: line.id });
      assert((await turn([])).state.includes(`Line: qa (from ${lineKey})`));
      assert(activeLine.state.includes("Line: qa (from active task)"));
      assert(activeLine.state.includes("Active task: .nonllis/tasks/lines/qa/"));
      assert(activeLine.state.includes("Dispatch paths: backend=" + join(cwd, "lines/qa/backend")));
      delete env[lineKey];
      const sf = join(cwd, "lines/sf/backend");
      mkdirSync(sf, { recursive: true });
      mkdirSync(join(base, "spec/lines/sf"), { recursive: true });
      git("-C", sf, "init", "-q", "-b", "sf-main");
      git("-C", sf, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "sf", "--allow-empty");
      const selected = await turn([
        ["nonllis_line", { action: "use", line: "sf" }],
        ["nonllis_line", { action: "current" }],
        task("create", { title: "SF task", slug: "sf-task" }),
      ]);
      const sfTask = readdirSync(join(base, "tasks/lines/sf")).find(name => name.endsWith("-sf-task"));
      assert(sfTask);
      const next = await turn([task("finish")], { resume: selected.id });
      assert.match(next.state, /Line: sf \(from active task\)/);
      assert.match(next.state, /Repo backend: sf-main/);
      assert(next.state.includes(".nonllis/spec/lines/sf/") && next.state.includes(sf));
      assert.match((await turn([], { resume: selected.id })).state, /Line: sf \(from session\)/);
      assert.match((await turn([], { fork: selected.id })).state, /Line: \(none/);
      console.log("✓ session line, same-turn create, refreshed Git/specs, resume and fork isolation");
      const manifestFile = join(base, "repos.json");
      const valid = text(manifestFile);
      writeFileSync(manifestFile, "{");
      assert.match((await turn([])).state, /nonllis-warning/);
      writeFileSync(manifestFile, valid);
      console.log(`✓ ${lineKey} across plugin processes, invalid manifest warning`);
    }
  }
  const before = git("status", "--porcelain");
  plugin("remove", selector);
  plugin("marketplace", "remove", "nonllis-local");
  assert.equal(git("status", "--porcelain"), before);
  assert(!(await turn([])).first.tools.some((t) => t.name === "mcp__nonllis"));
  console.log("✓ uninstall");
}

await new Promise((done) => loopback.listen(0, "127.0.0.1", done));
try { await check(); } finally {
  loopback.close();
  rmSync(root, { recursive: true, force: true });
}
