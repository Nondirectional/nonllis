#!/usr/bin/env node
/** 先对选定宿主全部预检，再调用各自的包管理器。保留宿主对配置、信任与审批的控制。 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = dirname(fileURLToPath(import.meta.url));
const market = join(root, "dist/codex");
const selector = "nonllis@nonllis-local";
const codexHome = resolve(process.env.CODEX_HOME || join(homedir(), ".codex"));
const piHome = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"));
const usage = `node install.mjs pi|codex|all [--dry-run]
node install.mjs doctor|update|uninstall [pi|codex|all] [--dry-run]
node install.mjs codex|doctor|update|uninstall --project <目录> [--dry-run]
项目模式只管理该项目的 Codex 角色和两个 Skill。宿主插件在用户级安装。`;

function run(bin, args) {
  return execFileSync(bin, args, {
    // 各宿主进入发行目录后仍须沿用调用方解析出的目录，尤其是相对路径。
    env: { ...process.env, CODEX_HOME: codexHome, PI_CODING_AGENT_DIR: piHome },
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000,
  }).trim();
}

function samePath(a, b) {
  return existsSync(a) && existsSync(b) && realpathSync(a) === realpathSync(b);
}

function readPiSettings(dir, user) {
  const path = join(dir, "settings.json");
  if (!existsSync(path)) return [];
  const settings = JSON.parse(readFileSync(path, "utf8"));
  const sources = [];
  for (const key of ["packages", "extensions"]) {
    for (const entry of settings[key] ?? []) {
      const source = typeof entry === "string" ? entry : entry.source;
      if (typeof source !== "string") throw new Error("无法识别 " + path + " 中的 " + key);
      const local = source.startsWith("~/") ? join(homedir(), source.slice(2)) : resolve(dir, source);
      const manifest = join(local, "package.json");
      const name = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).name : undefined;
      if (user && key === "packages" && samePath(local, root)) {
        sources.push({ current: true, path, source });
      } else if (["pi-acp-delegate", "nonllis"].includes(name) ||
        /(?:^|[/:])(?:pi-acp-delegate|nonllis)(?:[./@#]|$)|\/acp-delegate\/index\.ts$/.test(source)) {
        sources.push({ current: false, path, source });
      }
    }
  }
  return sources;
}

function piPlan(action) {
  const entries = [...readPiSettings(piHome, true), ...readPiSettings(join(process.cwd(), ".pi"), false)];
  const installed = entries.some(e => e.current);
  const conflicts = entries.filter(e => !e.current);
  if (entries.filter(e => e.current).length > 1 || (conflicts.length && action !== "uninstall")) {
    throw new Error("Pi 存在重复或旧扩展，请核对 pi list 并先移除重复来源。\n" +
      entries.map(e => e.path + " → " + e.source).join("\n"));
  }
  const version = run("pi", ["--version"]);
  console.log("Pi", version, installed ? "已注册" : "未注册", root);
  if (action === "doctor" && !installed) throw new Error("未安装此目录的 Pi 包");
  const remove = action === "uninstall";
  if (remove ? !installed : installed || action === "update") return [];
  return [["pi", [remove ? "remove" : "install", root]]];
}

function codexPlan(action, project) {
  const cli = join(root, "codex/delegate/cli.mjs");
  const command = action === "doctor" ? "check" : action;
  const args = [cli, command, ...(project ? ["--project", resolve(project)] : [])];
  const commands = [];
  if (!project) {
    const plugin = (...args) => ["codex", ["plugin", ...args]];
    const query = (...args) => JSON.parse(run("codex", ["plugin", ...args, "--json"]));
    const version = run("codex", ["--version"]);
    const registered = existsSync(codexHome) &&
      query("marketplace", "list").marketplaces.find(m => m.name === "nonllis-local");
    if (registered && !samePath(registered.root, market)) {
      throw new Error("nonllis-local 已绑定到 " + registered.root + "，请从原目录管理或先显式移除原来源。");
    }
    const installed = registered && query("list", "--marketplace", "nonllis-local")
      .installed.find(p => p.pluginId === selector);
    console.log(version, installed ? "已注册" : "未注册", market);
    if (action === "doctor") {
      if (!installed?.enabled) throw new Error("未启用 " + selector);
    } else if (action === "uninstall") {
      if (installed) commands.push(plugin("remove", selector));
      if (registered) commands.push(plugin("marketplace", "remove", "nonllis-local"));
    } else {
      if (action === "update" && !installed) return [];
      if (!existsSync(join(market, "plugins/nonllis/mcp.cjs"))) throw new Error("缺少 Codex 构建产物，请先 npm run build:codex");
      if (!registered) commands.push(plugin("marketplace", "add", market));
      if (!installed || action === "update") commands.push(plugin("add", selector));
    }
  }
  // 原始子命令会核对所有受管文件。任何冲突都应在操作 marketplace 或 Pi 包之前暴露。
  const report = run(process.execPath, [...args, "--dry-run"]);
  if (action === "doctor") console.log(report);
  else {
    console.log(report);
    commands.push([process.execPath, args]);
  }
  return commands;
}

function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    "dry-run": { type: "boolean" }, project: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help || !positionals.length) return console.log(usage);
  const hosts = ["pi", "codex", "all"];
  const [first, second] = positionals;
  const action = hosts.includes(first) ? "install" : first;
  const host = action === "install" ? first : second ?? (values.project ? "codex" : "all");
  if (!hosts.includes(host) || !["install", "doctor", "update", "uninstall"].includes(action) ||
      positionals.length > (action === "install" ? 1 : 2) ||
      (values.project !== undefined && (!values.project || host !== "codex"))) throw new Error(usage);
  const plan = [];
  const errors = [];
  for (const name of host === "all" ? ["pi", "codex"] : [host]) {
    try {
      plan.push(...(name === "pi" ? piPlan(action) : codexPlan(action, values.project)));
    } catch (error) {
      errors.push([error.message, error.stdout?.toString().trim()].filter(Boolean).join("\n"));
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  const done = [];
  for (const [bin, args] of plan) {
    console.log("→", bin, ...args);
    if (values["dry-run"]) continue;
    try {
      if (bin === "codex") mkdirSync(codexHome, { recursive: true });
      console.log(run(bin, args));
      done.push([bin, ...args].join(" "));
    } catch (error) {
      const targets = host === "all" ? ["pi", "codex"] : [host];
      const checks = targets.map(target => values.project
        ? "node install.mjs doctor --project " + JSON.stringify(values.project)
        : "nonllis doctor " + target);
      throw new Error([error.message, "已完成步骤", ...(done.length ? done : ["无"]),
        "请检查宿主状态，再重试未完成的操作", ...checks].join("\n"));
    }
  }
  if (values["dry-run"]) console.log("仅预览，未执行安装或卸载。");
  else if (plan.length) console.log("请重新启动宿主。首次使用 Codex 或 Hook 有变化时，请在 /hooks 中审阅。");
}

try { main(); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
