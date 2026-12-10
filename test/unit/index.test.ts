/**
 * index.ts 的单测（review M5）：只测导出的纯函数 findRoot（临时目录）。
 * 入口默认导出依赖 pi 运行时（registerTool / 事件绑定），不在单测范围。
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRoot } from "../../extensions/nonllis/index.ts";

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 建一个临时工作目录，返回它与其父目录路径。 */
function makeWorkDir(): { dir: string; parent: string } {
  const parent = join(tmpdir(), `nonllis-test-findroot-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const dir = join(parent, "project", "sub", "pkg");
  mkdirSync(dir, { recursive: true });
  cleanedDirs.push(parent);
  return { dir, parent };
}

describe("findRoot（review M5）", () => {
  it("任何一级都没有 .nonllis/ → null", () => {
    const { dir } = makeWorkDir();
    expect(findRoot(dir)).toBeNull();
  });

  it("当前目录有 .nonllis/ → 当前目录", () => {
    const { dir } = makeWorkDir();
    mkdirSync(join(dir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(dir);
  });

  it("父目录有 .nonllis/ → 父目录（向上查找）", () => {
    const { dir, parent } = makeWorkDir();
    // .nonllis 放在 project/（dir 的祖父级）
    const projectDir = join(parent, "project");
    mkdirSync(join(projectDir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(projectDir);
  });

  it(".nonllis 是普通文件 → 不算数，继续向上；一路都没有 → null（M5）", () => {
    const { dir } = makeWorkDir();
    // 当前目录的 .nonllis 是文件（误创建的残留）
    writeFileSync(join(dir, ".nonllis"), "oops", "utf8");
    // 文件不算 root，继续向上也没有 → null
    expect(findRoot(dir)).toBeNull();

    // 父目录补上真正的 .nonllis/ 目录 → 跳过文件找到它
    const projectDir = join(dir, "..", "..");
    mkdirSync(join(projectDir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(projectDir);
  });
});
