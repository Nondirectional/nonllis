/** 从同一白名单生成独立的 npm 包。Pi SDK 由宿主提供，离线安装无需解析开发依赖。 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { copyFiles, releaseFiles } from "../delegate/release.mjs";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const stage = mkdtempSync(join(dist, "npm-stage-"));
try {
  copyFiles(join(dist, "nonllis"), stage, releaseFiles);
  const path = join(stage, "package.json");
  const { name, version, description, type, license, keywords, pi, engines } = JSON.parse(readFileSync(path, "utf8"));
  const manifest = { name, version, description, type, license, keywords, pi, engines, bin: { nonllis: "dist/cli.mjs" } };
  writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
  const archive = execFileSync("npm", ["pack", "--ignore-scripts", "--offline", "--silent", "--pack-destination", dist],
    { cwd: stage, encoding: "utf8" }).trim();
  console.log("已生成", join(dist, archive));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
