/** 分发目录按白名单组装。不要复制当前仓库的 .nonllis、用户偏好、开发依赖或模型凭据。 */
import { copyFiles, releaseFiles } from "./release.mjs";
import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dist = join(root, "dist");
const stage = mkdtempSync(join(dist, "nonllis-stage-"));
try {
  copyFiles(root, stage, releaseFiles);
  const dest = join(dist, "nonllis");
  rmSync(dest, { force: true, recursive: true });
  renameSync(stage, dest);
  execFileSync("tar", ["-czf", "nonllis.tar.gz", "nonllis"], { cwd: dist, env: { ...process.env, COPYFILE_DISABLE: "1" } });
  console.log("已生成 dist/nonllis/ 与 dist/nonllis.tar.gz");
} finally {
  rmSync(stage, { recursive: true, force: true });
}
