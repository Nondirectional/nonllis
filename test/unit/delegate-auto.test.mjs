import { expect, it, vi, onTestFinished } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { parseCommand } from "../../cli/args.ts";
import { piModels } from "../../cli/pi.ts";
import { applyChanges, codexModels } from "../../codex/delegate/installer.mjs";
import { loadBundle } from "../../codex/delegate/source.mjs";
import { readProjectModels, roleNames } from "../../delegate/models.mjs";
import { candidates, chooseRun } from "../../extensions/delegate/auto.ts";

function fixture(done) {
  const home = mkdtempSync(join(tmpdir(), "auto-models-"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  done(() => { log.mockRestore(); rmSync(home, { recursive: true, force: true }); });
  return home;
}

it.each(["codex", "pi"])("%s 五个角色九种组合、预览与重置", host => {
  const home = fixture(onTestFinished);
  const dir = join(home, ".codex");
  const codex = host === "codex";
  if (codex) execFileSync(process.execPath, ["codex/delegate/cli.mjs", "install"],
    { env: { HOME: home, CODEX_HOME: dir, USERPROFILE: home } });
  const run = (...args) => {
    const cmd = parseCommand(["submodel", host, ...args]);
    (codex ? codexModels(loadBundle(), dir) : piModels(process.cwd(), home, applyChanges)).change(cmd.args, cmd.dryRun);
  };
  const path = join(dir, "acp-delegate.json");
  const read = name => {
    if (!codex) return parse(readFileSync(join(home, "agents", name + ".md"), "utf8").split("---")[1]);
    const saved = JSON.parse(readFileSync(path, "utf8"))[name] ?? {};
    const toml = readFileSync(join(dir, "agents/acp_" + name + ".toml"), "utf8");
    expect(toml).not.toMatch(/^(model|model_reasoning_effort) = "auto"/m);
    return { ...saved, thinking: saved.model_reasoning_effort };
  };
  const args = ["set", "all", "auto", "auto", "--strategy", "quality", "--max-thinking", "high"];
  run(...args, "--dry-run");
  expect(existsSync(codex ? path : join(home, "agents"))).toBe(false);
  run(...args);
  for (const role of roleNames) expect(read(role).auto).toEqual({ strategy: "quality", maxThinking: "high" });
  expect(() => run("set", "worker", "auto", "max")).toThrow(/上限/);
  expect(() => run("set", "worker", "auto", "--strategy", "unknown")).toThrow();
  run("set", "worker", "auto", "--max-thinking", "inherit");
  expect(read("worker").auto).toEqual({ strategy: "quality" });
  for (const role of roleNames) {
    for (const model of ["auto", "a/b", undefined]) {
      for (const level of ["auto", "low", undefined]) {
        run("reset", role);
        if (model) run("set", role, model);
        if (level) run("thinking", role, level);
        const data = read(role);
        expect([data.model, data.thinking, data.auto]).toEqual([model, level, undefined]);
      }
    }
  }
});

it("逐字段合并策略，忽略历史 OMP 覆盖", ({ onTestFinished }) => {
  const home = fixture(onTestFinished);
  mkdirSync(join(home, ".nonllis"));
  const save = auto => writeFileSync(join(home, ".nonllis/agents.json"), JSON.stringify({
    worker: { model: "auto", thinking: "auto", auto, pi: { auto: { strategy: "quality" } }, omp: { model: "local" } },
  }));
  save({ strategy: "balanced", maxThinking: "medium" });
  expect(readProjectModels(home, "pi").worker.auto).toEqual({ strategy: "quality", maxThinking: "medium" });
  expect(readProjectModels(home, "codex").worker).toEqual({ model: "auto", thinking: "auto", auto: { strategy: "balanced", maxThinking: "medium" } });
  expect(() => readProjectModels(home, "omp")).toThrow("未知宿主");
  for (const invalid of [{ extra: true }, { maxThinking: "auto" }, { strategy: "fast" }]) {
    save(invalid);
    expect(() => readProjectModels(home, "pi")).toThrow();
  }
});

it.each(["balanced", "economy", "quality"])("自动项与显式值隔离，%s", strategy => {
  const role = { model: "auto", thinking: "auto", auto: { strategy, maxThinking: "high" } };
  const available = candidates(() => [{ provider: "p", id: "a", reasoning: false }, { provider: "p", id: "b", reasoning: true }]);
  const simple = { model: "p/a", thinkingLevel: "off", reason: "定位" };
  const complex = { model: "p/b", thinkingLevel: "high", reason: "跨模块评审" };
  const run = (selection, override = {}, prefs = role) => chooseRun(prefs, { selection, ...override }, "p/b", available);
  for (const choice of [simple, complex]) {
    const { spec, report } = run(choice);
    expect(spec).toEqual({ model: choice.model, thinking: choice.thinkingLevel });
    expect(report).toContain(strategy);
    expect(report).toContain("未确认");
  }
  expect(() => run({ ...simple, thinkingLevel: "high" })).toThrow();
  expect(() => run(complex, { model: "p/a" })).toThrow();
  expect(() => run(undefined, { model: "p/b:max" })).toThrow(/上限/);
  expect(() => run(complex, {}, { ...role, model: "p/b" })).toThrow(/固定/);
  expect(run({ reason: "选择", model: "p/b" }, {}, { ...role, thinking: "low" }).spec.thinking).toBe("low");
  expect(run(undefined, { model: "p/b:low" }).spec.thinking).toBe("low");
  expect(() => chooseRun(role, { selection: simple }, "p/b", [])).toThrow();
  expect(chooseRun({ ...role, auto: {} }, {}, "p/b", []).report).toContain("回退");
  expect(() => chooseRun({}, { model: "auto" }, "p/b", [])).toThrow();
});

it("selection 拒绝 auto 字面量，并指出漏填的自动字段", () => {
  const role = { model: "auto", thinking: "auto", auto: { strategy: "balanced" } };
  const available = candidates(() => [{ provider: "p", id: "a", reasoning: false }]);
  expect(() => chooseRun(role, { selection: { model: "auto", reason: "检索" } }, "p/a", available))
    .toThrow(/selection 不接受 auto/);
  expect(() => chooseRun({}, { model: "auto" }, "p/a", [])).toThrow(/selection 不接受 auto/);
  expect(() => chooseRun(role, {}, "p/a", available)).toThrow(/selection\.model 与 selection\.thinkingLevel/);
  expect(() => chooseRun(role, { selection: { model: "p/a", reason: "检索" } }, "p/a", available))
    .toThrow(/selection\.thinkingLevel/);
  expect(() => chooseRun(role, { selection: { thinkingLevel: "off", reason: "检索" } }, "p/a", available))
    .toThrow(/selection\.model/);
  expect(chooseRun(role, { selection: { model: "p/a", thinkingLevel: "off", reason: "检索" } }, "p/a", available).spec)
    .toEqual({ model: "p/a", thinking: "off" });
});

it("只自动选模型时核对继承等级，保留 ID 中的 :auto", () => {
  const role = { model: "auto" };
  const input = { selection: { model: "p/id:auto", reason: "检索" } };
  const available = candidates(() => [{ provider: "p", id: "id:auto", reasoning: false }]);
  expect(() => chooseRun(role, input, undefined, available)).toThrow(/继承/);
  expect(() => chooseRun(role, input, undefined, available, () => "high")).toThrow(/组合/);
  expect(chooseRun(role, input, undefined, available, () => "off").spec).toEqual({ model: "p/id:auto" });
  expect(chooseRun({}, { model: "p/id:auto" }, undefined, []).spec.model).toBe("p/id:auto");
});

it("Pi set 和单项调级保留旧模型后缀", ({ onTestFinished }) => {
  const home = fixture(onTestFinished);
  const models = () => piModels(process.cwd(), home, applyChanges);
  models().change(["set", "worker", "p/id:auto", "low"], false);
  models().change(["thinking", "worker", "auto", "--strategy", "quality"], false);
  expect(models().current.worker).toBe("p/id:auto");
});
