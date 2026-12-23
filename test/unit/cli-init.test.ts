/** 锁定发行目录与项目目录分离时的初始化行为。 */
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it, expect, vi } from "vitest";
import { initialize } from "../../cli/init.ts";

it("先预检模板，重跑保留已有项目数据和块外文字", async ({ onTestFinished }) => {
  const cwd = mkdtempSync(join(tmpdir(), "cli init-"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  onTestFinished(() => { log.mockRestore(); rmSync(cwd, { recursive: true, force: true }); });
  await expect(initialize(cwd, cwd)).rejects.toThrow();
  expect(existsSync(join(cwd, ".nonllis"))).toBe(false);
  const docs = join(cwd, "AGENTS.md");
  const spec = join(cwd, ".nonllis/spec/index.md");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  writeFileSync(docs, "项目说明\n");
  await initialize(cwd, root);
  expect(log).toHaveBeenCalledWith("创建", ".nonllis/spec/index.md");
  const before = readFileSync(docs, "utf8");
  expect(before).toMatch(/^项目说明\n\n<!-- NONLLIS:START -->/);
  expect(before).toContain("small-edit exception");
  expect(before).toContain("nonllis_task close");
  writeFileSync(spec, "已有规范");
  await initialize(cwd, root);
  expect(log).toHaveBeenCalledWith("跳过", ".nonllis/spec/index.md");
  expect(readFileSync(spec, "utf8")).toBe("已有规范");
  expect(readFileSync(docs, "utf8")).toBe(before);
});
