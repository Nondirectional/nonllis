/** 生成可独立复制的本地 marketplace，运行时只需 Node 和 Git。 */
import { copyFiles, templates } from "../delegate/release.mjs";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { buildSkills } from "./skills.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const { version, description } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const market = join(root, "dist/codex");
const plugin = join(market, "plugins/nonllis");
const json = (file, value) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
};
const envVars = ["CODEX_HOME", "NONLLIS_LINE", ...process.argv.slice(2)];
if (envVars.some((name) => !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name))) {
  throw new Error("Pass only custom line environment variable names, e.g. npm run build:codex -- CUSTOMER_LINE");
}
rmSync(plugin, { recursive: true, force: true });
await build({
  define: { NONLLIS_LINE_KEYS: JSON.stringify(envVars.slice(1)), NONLLIS_VERSION: JSON.stringify(version) },
  absWorkingDir: root, entryPoints: { hook: "codex/hook-entry.ts", mcp: "codex/mcp-entry.ts" },
  outdir: plugin, outExtension: { ".js": ".cjs" }, platform: "node", target: "node20", format: "cjs", bundle: true,
});
copyFiles(root, plugin, templates);
buildSkills(root, plugin);
json(join(market, ".agents/plugins/marketplace.json"), {
  name: "nonllis-local", plugins: [{ name: "nonllis", source: { source: "local", path: "./plugins/nonllis" },
    policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: "Productivity" }],
});
json(join(plugin, ".codex-plugin/plugin.json"), {
  name: "nonllis", version, description, skills: "./skills/", mcpServers: "./.mcp.json",
});
const hooks = Object.fromEntries(["SessionStart", "UserPromptSubmit"].map((event) => [event, [{ hooks: [{
  type: "command", command: 'node "${PLUGIN_ROOT}/hook.cjs"', timeout: 15, additionalContextLimit: 5000,
}] }]]));
json(join(plugin, "hooks/hooks.json"), { hooks });
// Codex 0.172 的兼容清单保留会话 cwd 和 env_vars，但不展开 MCP args 里的 PLUGIN_ROOT。
// 使用安装缓存的版本目录，不能从项目 cwd 查找可执行脚本。
const bootstrap = `require(require('node:path').join(process.env.CODEX_HOME || require('node:path').join(require('node:os').homedir(), '.codex'), 'plugins/cache/nonllis-local/nonllis/${version}/mcp.cjs'))`;
json(join(plugin, ".mcp.json"), {
  mcpServers: { nonllis: { command: "node", args: ["--input-type=commonjs", "-e", bootstrap], env_vars: [...new Set(envVars)] } },
});
console.log(`Built nonllis@nonllis-local in ${market}`);
