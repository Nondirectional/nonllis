/** 与宿主原生角色共用文件，测试只在临时 HOME 中运行。 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it, expect, vi } from "vitest";
import { codexModels } from "../../codex/delegate/installer.mjs";
import { loadBundle } from "../../codex/delegate/source.mjs";
import { modelHome } from "../../cli/home.ts";

it("禁止使用相对目录及当前项目的配置路径作为全局目录", () => {
  for (const path of [".codex", join(process.cwd(), ".codex")]) {
    expect(() => modelHome("codex", process.cwd(), { CODEX_HOME: path })).toThrow();
  }
  expect(() => modelHome("pi", process.cwd(), { PI_CODING_AGENT_DIR: join(process.cwd(), ".pi") })).toThrow();
});

it("预览、单字段重置与并发冲突", ({ onTestFinished }) => {
  const home = mkdtempSync(join(tmpdir(), "cli codex-"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  onTestFinished(() => { log.mockRestore(); rmSync(home, { recursive: true, force: true }); });
  const dir = join(home, ".codex");
  const path = join(dir, "acp-delegate.json");
  const role = join(dir, "agents/acp_reviewer.toml");
  mkdirSync(dir);
  execFileSync(process.execPath, [fileURLToPath(new URL("../../codex/delegate/cli.mjs", import.meta.url)), "install"],
    { cwd: home, env: { HOME: home, USERPROFILE: home, CODEX_HOME: dir } });
  const models = () => codexModels(loadBundle(), dir);
  const menu = models();
  const args = ["set", "reviewer", "test-model", "high"];
  menu.list();
  menu.change(args, true);
  expect(existsSync(path)).toBe(false);
  menu.change(args, false);
  expect(readFileSync(role, "utf8")).toContain('model = "test-model"');
  models().change(["reset", "reviewer", "model"], false);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ reviewer: { model_reasoning_effort: "high" } });
  expect(() => menu.change(args, false)).toThrow(/已改变/);
  writeFileSync(role, "edited");
  expect(() => models().change(args, false)).toThrow(/手改/);
  expect(readFileSync(role, "utf8")).toBe("edited");
});
