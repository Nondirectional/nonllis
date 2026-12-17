/** Pi 全局配置应保留用户角色正文和未修改字段。 */
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { it, expect, vi, onTestFinished } from "vitest";
import { piModels } from "../../cli/pi.ts";
import { applyChanges } from "../../codex/delegate/installer.mjs";

function setup() {
  const home = mkdtempSync(join(tmpdir(), "pi global-"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  onTestFinished(() => { log.mockRestore(); rmSync(home, { recursive: true, force: true }); });
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const agents = join(home, "agents");
  const file = join(agents, "custom.md");
  const run = (args, dry = false) => piModels(root, home, applyChanges).change(args, dry);
  return { home, root, agents, file, run };
}

it("首次定制不改模板，批量调级预检后写入", () => {
  const { agents, run, root } = setup();
  const template = join(root, "agents/reviewer.md");
  const original = readFileSync(template, "utf8");
  const args = ["thinking", "all", "low"];
  run(args, true);
  expect(() => run(["thinking", "all", "unknown"])).toThrow();
  expect(() => run(["set", "worker", "invalid"])).toThrow();
  expect(existsSync(agents)).toBe(false);
  run(args);
  for (const name of ["oracle", "planner", "researcher", "reviewer", "worker"]) {
    const saved = readFileSync(join(agents, name + ".md"), "utf8");
    expect(saved).toContain("thinking: low");
    expect(saved.split("\n---\n")[1].trim()).toBe("<!-- nonllis:use-builtin -->");
  }
  expect(readFileSync(template, "utf8")).toBe(original);
});

it("按角色名编辑自定义路径，保留旧式后缀、正文和换行，检测并发", () => {
  const { agents, file, run, root, home } = setup();
  mkdirSync(agents);
  const old = "---\r\nname: reviewer\r\ndescription: custom\r\nmodel: local/old:low\r\n---\r\n正文\r\n";
  writeFileSync(file, old);
  const menu = piModels(root, home, applyChanges);
  run(["set", "reviewer", "local/new"]);
  expect(readFileSync(file, "utf8")).toBe(old.replace("local/old:low", "local/new\r\nthinking: low"));
  expect(() => menu.change(["thinking", "all", "high"], false)).toThrow(/已改变/);
  expect(existsSync(join(agents, "oracle.md"))).toBe(false);
  run(["reset", "reviewer", "model"]);
  expect(readFileSync(file, "utf8")).toBe(old.replace("model: local/old:low", "thinking: low"));
  run(["reset", "reviewer"]);
  expect(readFileSync(file, "utf8")).toBe(old.replace("model: local/old:low\r\n", ""));
});

it("拒绝重名、非法格式、文件与目录链接", () => {
  const { agents, file, run, root } = setup();
  const args = ["thinking", "all", "high"];
  const src = readFileSync(join(root, "agents/reviewer.md"));
  mkdirSync(agents);
  writeFileSync(file, src);
  const other = join(agents, "reviewer.md");
  writeFileSync(other, src);
  expect(() => run(args)).toThrow(/重名/);
  writeFileSync(other, "bad");
  expect(() => run(args)).toThrow();
  rmSync(other);
  symlinkSync(file, other);
  expect(() => run(args)).toThrow(/链接/);
  expect(readFileSync(file)).toEqual(src);
  rmSync(agents, { recursive: true });
  symlinkSync(join(root, "agents"), agents);
  expect(() => run(args)).toThrow(/链接/);
});

it.each(["model: >-\n  local/old", "model: local/old:low\nthinking: invalid"])(
  "无法安全保持其他字段时拒写 %s", header => {
    const { agents, file, run } = setup();
    mkdirSync(agents);
    const src = "---\nname: reviewer\ndescription: custom\n" + header + "\n---\n正文";
    writeFileSync(file, src);
    expect(() => run(["reset", "reviewer", "model"])).toThrow();
    expect(() => run(["set", "reviewer", "local/new"])).toThrow();
    expect(readFileSync(file, "utf8")).toBe(src);
  });
