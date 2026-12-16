/** CLI 可在未装 Pi 的设备运行。保留依赖自身文件位置的 Codex 模块原样。 */
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

await build({
  absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
  entryPoints: ["cli/main.mjs"], outfile: "dist/cli.mjs",
  target: "node20", platform: "node", format: "esm", bundle: true,
  external: ["../codex/delegate/*.mjs"],
  // yaml 的 CommonJS 入口依赖 Node 内置模块，ESM 包内显式提供 require。
  banner: { js: `#!/usr/bin/env node
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);` },
  footer: { js: "/*\n" + readFileSync(new URL("../node_modules/yaml/LICENSE", import.meta.url), "utf8") + "\n*/" },
});
