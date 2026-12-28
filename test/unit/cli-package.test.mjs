/** 用空 npm 缓存验证真实 tgz，避免开发机的依赖或源码路径掩盖分发问题。 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { releaseFiles } from "../../delegate/release.mjs";
import { aliasContext, aliases, core, entries, piSource } from "../../delegate/skills.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = file => readFileSync(file, "utf8");
const { version } = JSON.parse(read(join(root, "package.json")));
const archive = join(root, "dist/nonllis-" + version + ".tgz");

it("README 离线安装示例使用当前发行包", () => {
  expect(read(join(root, "README.md"))).toContain(`npm install -g --offline ./nonllis-${version}.tgz`);
});

it("技能按需加载的参考资料在两个宿主的发布清单内", () => {
  const dir = "skills/nonllis-check/";
  const refs = [...read(join(root, dir, "SKILL.md")).matchAll(/\]\((references\/[\w.-]+\.md)\)/g)];
  expect(refs).toHaveLength(3);
  for (const [, path] of refs) {
    expect(releaseFiles).toContain(dir + path);
    expect(releaseFiles).toContain("dist/codex/plugins/nonllis/" + dir + path);
  }
});

it("两端各有四个核心流程与五个兼容入口，Pi 原生命令不重复注册", () => {
  expect(Object.keys(core)).toEqual(["init", "start", "check", "finish"]);
  expect(entries).toHaveLength(9);
  expect(new Set(releaseFiles).size).toBe(releaseFiles.length);
  expect(piSource("journal")).toBeNull();
  expect(releaseFiles).not.toContain("prompts/nonllis-journal.md");
  for (const key of entries) {
    expect(releaseFiles).toContain("dist/codex/plugins/nonllis/skills/nonllis-" + key + "/SKILL.md");
    const path = piSource(key);
    if (!path) continue;
    expect(releaseFiles).toContain(path);
    const body = read(join(root, path));
    if (path.startsWith("prompts/")) expect(body).toContain("$ARGUMENTS");
    if (!aliases[key]) continue;
    const [target, section] = aliases[key];
    expect(body).not.toMatch(/^## /m);
    if (key === "status") {
      expect(body).toMatch(/nonllis-start.*status.*只读/);
      continue;
    }
    expect(body).toContain(relative(dirname(path), piSource(target)) + "#" + section);
    expect(read(join(root, piSource(target)))).toContain("## " + section);
  }
});

it("发布清单包含 CLI、派发开关和独立初始化资源", () => {
  expect(releaseFiles).toEqual(expect.arrayContaining(["dist/cli.mjs", "templates/spec-index.md",
    "dist/codex/.agents/plugins/marketplace.json", "dist/codex/plugins/nonllis/.mcp.json",
    "workflow-solo.md", "delegate/toggle.ts", "cli/home.ts"]));
});

it.skipIf(!existsSync(archive))("离线全局安装，从项目目录调用，升级后仍能读取全局值", ({ onTestFinished }) => {
  const home = mkdtempSync(join(tmpdir(), "npm cli-"));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  const prefix = join(home, "global");
  const cwd = join(home, "project");
  mkdirSync(cwd);
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, npm_config_cache: join(home, "cache") };
  function run(bin, args, status = 0, input = "") {
    const r = spawnSync(bin, args, { cwd, env, timeout: 15000, encoding: "utf8", input });
    expect(r.status, String(r.error ?? "") + r.stdout + r.stderr).toBe(status);
    return r.stdout;
  }
  const install = () => run("npm", ["install", "--offline", "-g", "--prefix", prefix, archive]);
  install();
  const bin = join(prefix, "bin/nonllis");
  const pkg = join(prefix, "lib/node_modules/nonllis");
  expect(run(bin, ["--version"]).trim()).toBe(version);
  expect(run(bin, ["--help"])).toContain("submodel");
  const lock = JSON.parse(read(join(root, "package-lock.json")));
  expect([lock.version, lock.packages[""].version]).toEqual([version, version]);
  expect(JSON.parse(read(join(pkg, "dist/omp/nonllis/package.json"))).version).toBe(version);

  // Codex 从带版本号的缓存目录启动 MCP。只核对插件清单会漏掉旧版入口或服务端版本。
  const plugin = join(home, ".codex/plugins/cache/nonllis-local/nonllis", version);
  cpSync(join(pkg, "dist/codex/plugins/nonllis"), plugin, { recursive: true });
  expect(JSON.parse(read(join(plugin, ".codex-plugin/plugin.json"))).version).toBe(version);
  const server = JSON.parse(read(join(plugin, ".mcp.json"))).mcpServers.nonllis;
  const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: {
    protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fixture", version: "1" },
  } };
  const reply = JSON.parse(run(server.command, server.args, 0, JSON.stringify(initialize) + "\n"));
  expect(reply.result.serverInfo).toMatchObject({ name: "nonllis", version });

  for (const path of releaseFiles) expect(existsSync(join(pkg, path)), path).toBe(true);
  for (const file of releaseFiles.filter(p => /^(prompts|skills)\/.*\.md$/.test(p))) {
    for (const [, link] of read(join(pkg, file)).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      const target = resolve(pkg, dirname(file), link);
      expect(releaseFiles, file + " -> " + link).toContain(relative(pkg, target));
      expect(existsSync(target)).toBe(true);
    }
  }
  for (const path of [".nonllis", "node_modules", "test", ".openidea"]) expect(existsSync(join(pkg, path))).toBe(false);
  expect(JSON.parse(run(bin, ["spec", "draft", "--json"])).facts).toEqual([]);
  run(bin, ["init", "--project", "."], 1);
  expect(existsSync(join(cwd, ".nonllis"))).toBe(false);
  expect(run(bin, ["init"])).toContain("创建");
  expect(run(bin, ["init"])).toContain("跳过");
  for (const host of ["pi", "codex", "omp"]) {
    const report = JSON.parse(run(bin, ["spec", "doctor", host, "--path", "new.ts", "--json"]));
    expect(report.issues).toContainEqual({ kind: "uncovered", path: "new.ts" });
    const result = JSON.parse(run(bin, ["context", host, "--entry", "status", "--json"]));
    expect(result.entry.body).toContain("只读");
    const guided = JSON.parse(run(bin, ["context", host, "--guide", "review", "--json"]));
    const source = guided.sources.find(s => s.kind === "guide");
    expect(source.file).toBe(join(pkg, "delegate/guides.mjs"));
    expect(existsSync(source.file)).toBe(true);
    expect(Object.values(guided.sections).join("")).toContain("本轮建议（review）");
    expect(result.sources.every(s => s.file.startsWith(pkg + "/") && existsSync(s.file))).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(Object.values(result.sections).join("")).toContain("Status: no_task");
  }
  writeFileSync(join(cwd, ".nonllis/spec/entry.md"), "---\napplies-to:\n  - src/**/*.ts\nread-when: check\n---\n");
  for (const host of ["pi", "codex", "omp"]) {
    const result = JSON.parse(run(bin, ["spec", "match", host, "--path", "src/api.ts", "--json"]));
    expect(result.matches).toEqual([{ file: ".nonllis/spec/entry.md", hits: [
      { path: "src/api.ts", source: "planned", kind: "glob", rule: "src/**/*.ts" },
    ] }]);
    expect(run(bin, ["spec", "match", host, "--path", "src/api.ts"])).toContain("计划");
  }
  expect(JSON.parse(run(bin, ["spec", "match", "pi", "--path", "../x", "--json"], 1)).error).toContain("相对路径");
  expect(run(bin, ["context", "pi", "--phase", "start"])).toContain("nonllis_startup");
  const rejected = JSON.parse(run(bin, ["context", "pi", "--session", "a/b", "--json"], 1));
  expect(rejected.error).toMatch(/Invalid Pi session/);
  run(process.execPath, [join(pkg, "codex/delegate/cli.mjs"), "install"]);
  const files = [".nonllis/agents.json", ".pi/agents/reviewer.md", ".codex/acp-delegate.json",
    ".agents/skills/submodel/scripts/submodel.mjs"];
  for (const file of files) {
    mkdirSync(join(cwd, file, ".."), { recursive: true });
    writeFileSync(join(cwd, file), "invalid project data");
  }
  for (const host of ["pi", "codex"]) {
    const cmd = ["submodel", host];
    const set = [...cmd, "set", "reviewer", host + "/local", "high"];
    run(bin, [...set, "--project", "."], 1);
    const key = host === "pi" ? "PI_CODING_AGENT_DIR" : "CODEX_HOME";
    for (const dir of [pkg, join(cwd, "." + host), join(cwd, "tools"), join(cwd, "nested/tools")]) {
      env[key] = dir;
      run(bin, set, 1);
      run(bin, ["delegate", "off", host], 1);
    }
    delete env[key];
    run(bin, [...set, "--dry-run"]);
    expect(run(bin, cmd)).not.toContain(host + "/local");
    run(bin, set);
    expect(run(bin, cmd)).toContain(host + "/local");
    expect(run(bin, cmd)).not.toContain((host === "pi" ? "codex" : "pi") + "/local");
    run(bin, [...cmd, "reset", "reviewer", "thinking"]);
  }
  expect(run(bin, ["--help"])).toContain("nonllis delegate <on|off|review|status> [codex|pi|all]");
  expect(run(bin, ["workflow", "status"])).toContain("codex on (默认)");
  run(bin, ["workflow", "off"]);
  install();
  expect(run(bin, ["workflow", "status", "pi"])).toContain("nonllis-workflow.disabled");
  run(bin, ["workflow", "on"]);
  const delegation = (...args) => run(bin, ["delegate", ...args]).trim();
  expect(delegation("status")).toBe("codex on\npi on");
  expect(delegation("review", "codex")).toBe("codex review\n请重新启动宿主并新开会话。");
  expect(delegation("review", "codex")).toBe("codex review\n请重新启动宿主并新开会话。");
  expect(delegation("status")).toBe("codex review\npi on");
  expect(existsSync(join(home, ".codex/nonllis-delegate.disabled"))).toBe(false);
  expect(read(join(home, ".codex/nonllis-delegate.review"))).toBe("nonllis delegate review\n");
  expect(delegation("review", "all")).toBe("codex review\npi review\n请重新启动宿主并新开会话。");
  expect(delegation("status")).toBe("codex review\npi review");
  delegation("off", "codex");
  expect(delegation("status")).toBe("codex off\npi review");
  delegation("off");
  install();
  expect(delegation("status")).toBe("codex off\npi off");
  expect(existsSync(join(home, ".codex/nonllis-delegate.review"))).toBe(false);
  expect(existsSync(join(home, ".pi/agent/nonllis-delegate.review"))).toBe(false);
  expect(delegation("on", "pi")).toBe("pi on\n请重新启动宿主并新开会话。");
  expect(delegation("status")).toBe("codex off\npi on");
  const disabled = join(home, ".codex/nonllis-delegate.disabled");
  const review = join(home, ".codex/nonllis-delegate.review");
  writeFileSync(review, "nonllis delegate review\n");
  run(bin, ["delegate", "status"], 1);
  run(bin, ["delegate", "on"], 1);
  expect(read(disabled)).toBe("nonllis delegate off\n");
  expect(read(review)).toBe("nonllis delegate review\n");
  rmSync(review);
  delegation("on", "all");
  expect(delegation("status")).toBe("codex on\npi on");
  for (const host of ["pi", "codex"]) expect(run(bin, ["submodel", host, "list"])).toContain(host + "/local");
  for (const file of files) expect(read(join(cwd, file))).toBe("invalid project data");
}, 45000);

it("兼容说明只取包内一节，不把参数和伪路径提升为宿主指令", () => {
  const lookup = prompt => aliasContext("pi", root, prompt);
  for (const [key, [target, section]] of Object.entries(aliases)) {
    if (key === "journal") continue;
    const trigger = key === "status" ? "<!-- nonllis:status -->" : `<skill name="nonllis-${key}" location="not-trusted">`;
    const result = lookup(trigger + "\nextra-argument");
    expect(result).toContain(`nonllis-${target} / ${section}`);
    expect(result).not.toMatch(/not-trusted|extra-argument|\$ARGUMENTS|^## /m);
    expect(lookup("讨论 " + trigger)).toBe("");
    expect(aliasContext("pi", join(root, "missing"), trigger)).toBe("");
  }
  expect(lookup('<skill name="nonllis-check" location="foo">')).toBe("");
  expect(lookup('<skill name="nonllis-journal" location="foo">')).toBe("");
});
