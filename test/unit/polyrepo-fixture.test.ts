/**
 * polyrepo 夹具的自测（任务 12-11-polyrepo-support design.md §10 Step 0.4）：
 * 只验证夹具本身搭得对——线检出确实是成员仓的 linked worktree、makeDirty 能制造脏、
 * withReposJson:false 时 manifest 缺失。不含对被测代码（workspace / context）的断言。
 * 真 git 不可用时整组跳过（与 worktree.test.ts / workspace.test.ts 同款守卫）。
 */

import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { makePolyrepo } from "../fixtures/polyrepo.ts";
import { dirtyCount } from "../../extensions/nonllis/git.ts";

const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 每条用例一个独立 tmp（mkdtempSync + realpath，同 worktree.test.ts 的模式），afterEach 兜底清理。 */
function makeTmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `nonllis-test-poly-${prefix}-`)));
  cleanedDirs.push(dir);
  return dir;
}

describe.skipIf(!GIT_AVAILABLE)("polyrepo 夹具自测", () => {
  it("线检出是成员仓的 linked worktree：porcelain 含 lines/hy/backend，分支 refs/heads/DMS/HY/main", async () => {
    const fx = makePolyrepo(makeTmp("wt"));
    try {
      // porcelain 按 worktree 顺序输出（主检出在前、linked 在后），逐行找路径与分支
      const { stdout } = await fx.exec("git", ["worktree", "list", "--porcelain"], { cwd: fx.backend });
      const blocks = stdout.split("\n\n").filter((b) => b.trim() !== "");
      expect(blocks.some((b) => b.startsWith(`worktree ${fx.lineRepo("hy", "backend")}`))).toBe(true);
      expect(
        blocks.some(
          (b) => b.startsWith(`worktree ${fx.lineRepo("hy", "backend")}`) && b.includes("branch refs/heads/DMS/HY/main"),
        ),
      ).toBe(true);
      // 反向确认：linked worktree 不在根仓名下（根仓 porcelain 只有自己）
      const rootOut = await fx.exec("git", ["worktree", "list", "--porcelain"], { cwd: fx.platform });
      expect(rootOut.stdout).not.toContain("lines/hy");
    } finally {
      fx.cleanup();
    }
  });

  it("makeDirty 后 dirtyCount(exec, backend) ≥ 1（未跟踪文件计入 status --porcelain）", async () => {
    const fx = makePolyrepo(makeTmp("dirty"));
    try {
      const before = await dirtyCount(fx.exec, fx.backend);
      expect(before).toBe(0); // 夹具刚搭好时必须是干净的，否则后续注入快照不稳定
      fx.makeDirty(fx.backend);
      const after = await dirtyCount(fx.exec, fx.backend);
      expect(after).toBeGreaterThanOrEqual(1);
    } finally {
      fx.cleanup();
    }
  });

  it("withReposJson:false → manifest 文件不存在（单仓模式的总回滚点）", () => {
    const fx = makePolyrepo(makeTmp("nomanifest"), { withReposJson: false });
    try {
      expect(existsSync(fx.reposJson)).toBe(false);
      // 结构其余部分照常：成员仓与线检出仍在，只是没有 polyrepo 开关
      expect(existsSync(resolve(fx.platform, "backend"))).toBe(true);
      expect(existsSync(fx.lineDir("hy"))).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});
