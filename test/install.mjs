/** 将发布包解压到隔离 HOME。测试只允许使用这棵目录下的宿主配置。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, symlinkSync, renameSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const archive = fileURLToPath(new URL("../dist/nonllis.tar.gz", import.meta.url));
assert(existsSync(archive), "请先 npm run build");
const temp = realpathSync(mkdtempSync(join(tmpdir(), "nonllis install-")));
const read = file => readFileSync(file, "utf8");

function machine(name) {
  const home = join(temp, name);
  const cwd = join(home, "project");
  const cfg = join(home, ".codex");
  const pi = join(home, ".pi/agent");
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, CODEX_HOME: cfg, PI_CODING_AGENT_DIR: pi };
  mkdirSync(cwd, { recursive: true });
  function run(bin, args, input = "", success = true) {
    const result = spawnSync(bin, args, { cwd, env, encoding: "utf8", input, timeout: 30000 });
    if (result.error) throw result.error;
    assert.equal(result.status === 0, success, result.stdout + result.stderr);
    return result;
  }
  run("tar", ["-C", home, "-xzf", archive]);
  const root = join(home, "nonllis");
  assert(!existsSync(join(root, ".nonllis")));
  assert(!existsSync(join(root, "node_modules")));
  const install = (args, ok = true) => run(process.execPath, [join(root, "install.mjs"), ...args], "", ok);
  return { home, root, cwd, cfg, pi, run, install, env };
}

try {
  // 全局安装包需能在实际宿主中注册。重装同一前缀后，两个宿主的路径应保持有效。
  const global = machine("npm global");
  const prefix = join(global.home, "prefix");
  const version = JSON.parse(read(join(global.root, "package.json"))).version;
  const tgz = fileURLToPath(new URL("../dist/nonllis-" + version + ".tgz", import.meta.url));
  const setup = () => global.run("npm", ["install", "-g", "--offline", "--prefix", prefix, tgz]);
  const cli = (...args) => global.run(join(prefix, "bin/nonllis"), args);
  setup();
  cli("install", "all", "--dry-run");
  assert(!existsSync(global.pi) && !existsSync(global.cfg));
  cli("install", "codex");
  cli("install", "pi");
  cli("install", "all");
  cli("doctor", "all");
  cli("submodel", "codex", "set", "worker", "global-test");
  cli("submodel", "pi", "set", "worker", "local/global-test");
  setup();
  cli("update", "all");
  for (const host of ["pi", "codex"]) {
    cli("doctor", host);
    assert.match(cli("submodel", host, "list").stdout, /global-test/);
  }
  const probe = global.run("pi", ["--mode", "rpc", "--no-session"], '{"type":"get_commands","id":"probe"}\n');
  assert.doesNotMatch(probe.stderr, /Extension package|Failed to load|conflicts with/i);
  assert.match(probe.stdout, /submodel/);
  cli("uninstall", "all");
  assert.match(read(join(global.cfg, "acp-delegate.json")), /global-test/);
  assert.match(read(join(global.pi, "agents/worker.md")), /local\/global-test/);
  console.log("✓ 离线全局安装、双端注册、升级与移除");
  // 故障发生在两端预检通过、Pi 已经执行之后，不能把本次操作笼统地报告为未写入。
  const partial = machine("partial");
  const tools = join(partial.home, "bin");
  mkdirSync(tools);
  writeFileSync(join(tools, "pi"), '#!/bin/sh\necho pi-ok\n', { mode: 0o755 });
  writeFileSync(join(tools, "codex"), '#!/bin/sh\n[ "$1" = "--version" ] || exit 42\necho codex-ok\n', { mode: 0o755 });
  partial.env.PATH = tools + ":" + partial.env.PATH;
  const failure = partial.install(["all"], false);
  assert.match(failure.stderr, /已完成步骤[\s\S]*pi install[\s\S]*nonllis doctor pi[\s\S]*nonllis doctor codex/);
  console.log("✓ 部分安装失败报告成功步骤与两端恢复命令");

  const a = machine("machine a");
  const b = machine("machine b");
  // 用同一个打包程序在隔离副本中重建，验证不会夹带额外文件或读取符号链接。
  const c = machine("build");
  for (const name of ["build.mjs", "release.mjs", "skills.mjs"]) {
    copyFileSync(fileURLToPath(new URL("../delegate/" + name, import.meta.url)), join(c.root, "delegate", name));
  }
  const build = join(c.root, "delegate/build.mjs");
  const privateFile = join(c.home, "private");
  writeFileSync(privateFile, "local-only");
  writeFileSync(join(c.root, "agents/preferences.json"), "local-only");
  symlinkSync(privateFile, join(c.root, "extensions/delegate/backup.ts"));
  c.run(process.execPath, [build]);
  const contents = c.run("tar", ["-tzf", join(c.root, "dist/nonllis.tar.gz")]).stdout;
  assert.doesNotMatch(contents, /preferences.json|backup.ts/);
  const roles = join(c.root, "agents");
  renameSync(roles, roles + "-real");
  symlinkSync(roles + "-real", roles, "dir");
  assert.match(c.run(process.execPath, [build], "", false).stderr, /符号链接/);
  console.log("✓ 发布清单排除本机文件，拒绝链接目录");

  a.env.CODEX_HOME = ".codex";
  assert.match(a.install(["codex", "--project", "."], false).stderr, /重叠/);
  assert(!existsSync(join(a.cwd, ".codex")));
  a.env.CODEX_HOME = a.cfg;
  a.env.PI_CODING_AGENT_DIR = "local-pi";
  a.install(["pi"]);
  assert(existsSync(join(a.cwd, "local-pi/settings.json")));
  a.install(["uninstall", "pi"]);
  a.env.PI_CODING_AGENT_DIR = a.pi;
  a.install(["all", "--dry-run"]);
  assert(!existsSync(a.pi) && !existsSync(a.cfg));
  a.install(["all"]);
  a.install(["all"]);
  a.install(["doctor"]);
  const settings = join(a.pi, "settings.json");
  assert.equal(JSON.parse(read(settings)).packages.length, 1);
  const rpc = a.run("pi", ["--mode", "rpc", "--no-session"], '{"type":"get_commands","id":"probe"}\n');
  assert.doesNotMatch(rpc.stderr, /Extension package|Failed to load|conflicts with/i);
  const commands = rpc.stdout.trim().split("\n").map(line => JSON.parse(line)).find(e => e.id === "probe").data.commands;
  for (const name of [
    "submodel", "acp-fleet", "nonllis-journal", "nonllis-init", "nonllis-start", "nonllis-finish", "nonllis-status",
    "skill:nonllis-brainstorm", "skill:nonllis-before-dev", "skill:nonllis-check", "skill:nonllis-update-spec",
  ]) {
    assert.equal(commands.filter(c => c.name === name).length, 1);
  }
  assert(!existsSync(join(a.cwd, ".nonllis")));
  const script = join(a.home, ".agents/skills/submodel/scripts/submodel.mjs");
  a.run(process.execPath, [script, "set", "worker", "machine-a", "high"]);
  const pluginRoot = join(a.root, "dist/codex/plugins/nonllis");
  const manifestFile = join(pluginRoot, ".codex-plugin/plugin.json");
  const manifest = JSON.parse(read(manifestFile));
  const next = "99.1.1";
  writeFileSync(manifestFile, JSON.stringify({ ...manifest, version: next }));
  const mcpFile = join(pluginRoot, ".mcp.json");
  writeFileSync(mcpFile, read(mcpFile).replace(manifest.version, next));
  a.install(["update"]);
  assert(existsSync(join(a.cfg, "plugins/cache/nonllis-local/nonllis", next, "mcp.cjs")), "升级后未刷新插件缓存");
  a.install(["doctor"]);
  assert.match(read(join(a.cfg, "agents/acp_worker.toml")), /machine-a/);
  console.log("✓ 独立发布包、预览、两端重复安装、Pi 实际命令、偏好与更新");

  mkdirSync(b.pi, { recursive: true });
  const old = join(b.pi, "settings.json");
  writeFileSync(old, '{"packages":["git:github.com/Nondirectional/pi-acp-delegate"]}');
  assert.match(b.install(["all"], false).stderr, /pi-acp-delegate/);
  assert(!existsSync(b.cfg));
  assert.match(read(old), /pi-acp-delegate/);
  b.install(["codex"]);
  assert.doesNotMatch(read(join(b.cfg, "agents/acp_worker.toml")), /machine-a/);
  const project = join(b.cwd, ".nonllis");
  mkdirSync(project);
  const models = join(project, "agents.json");
  writeFileSync(models, JSON.stringify({ worker: { thinking: "medium", codex: { model: "project-model" } } }));
  const legacyPath = join(b.cwd, ".codex/agents/acp_worker.toml");
  mkdirSync(join(b.cwd, ".codex/agents"), { recursive: true });
  const digest = createHash("sha256").update("legacy").digest("hex");
  const legacy = "legacy\n\n# codex-acp-delegate sha256=" + digest + "\n";
  writeFileSync(legacyPath, legacy);
  assert.match(b.install(["update", "--project", b.cwd], false).stderr, /迁移|旧版/);
  assert.equal(read(legacyPath), legacy);
  b.install(["codex", "--project", b.cwd]);
  b.install(["doctor", "--project", b.cwd]);
  assert.match(read(join(b.cwd, ".codex/agents/acp_worker.toml")), /project-model/);
  b.install(["uninstall", "--project", b.cwd]);
  assert.match(read(models), /project-model/);
  b.install(["uninstall", "codex"]);
  assert.match(read(old), /pi-acp-delegate/);
  console.log("✓ 旧 Pi 包冲突预检、跨设备隔离、项目配置与项目卸载");

  const other = join(a.cfg, "agents/custom.toml");
  writeFileSync(other, "untouched");
  const skill = join(a.home, ".agents/skills/submodel/SKILL.md");
  const original = read(skill);
  writeFileSync(skill, original + "user changes");
  a.install(["uninstall"], false);
  assert.equal(JSON.parse(read(settings)).packages.length, 1);
  assert.equal(read(skill), original + "user changes");
  writeFileSync(skill, original);
  a.install(["uninstall"]);
  a.install(["uninstall"]);
  assert.equal(read(other), "untouched");
  assert.match(read(join(a.cfg, "acp-delegate.json")), /machine-a/);
  assert(!existsSync(skill) && !existsSync(script));
  assert.equal(JSON.parse(read(settings)).packages?.length ?? 0, 0);
  console.log("✓ 手改冲突阻止跨端写入、重复卸载、保留偏好与非托管文件");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
