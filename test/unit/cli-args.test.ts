/** 锁定新旧入口的语法边界，尤其防止默认双端操作和 --project 穿透。 */
import { expect, it } from "vitest";
import { parseCommand } from "../../cli/args.ts";

it("分离宿主管理、初始化、模型管理和帮助", () => {
  expect(parseCommand(["install", "codex", "--dry-run"])).toEqual({ kind: "manage", params: ["codex", "--dry-run"] });
  for (const action of ["doctor", "uninstall", "update"]) {
    expect(parseCommand([action, "all"])).toEqual({ kind: "manage", params: [action, "all"] });
  }
  expect(parseCommand(["init"])).toEqual({ kind: "init" });
  expect(parseCommand(["submodel", "pi", "thinking", "all", "low"])).toEqual({
    kind: "models", host: "pi", args: ["thinking", "all", "low"], dryRun: false,
  });
  for (const action of ["on", "off", "status"]) {
    expect(parseCommand(["workflow", action])).toEqual({ kind: "workflow", action, host: "all" });
    expect(parseCommand(["workflow", action, "pi"])).toEqual({ kind: "workflow", action, host: "pi" });
  }
  for (const action of ["on", "off", "review", "status"]) {
    expect(parseCommand(["delegate", action])).toEqual({ kind: "delegate", action, host: "all" });
    for (const host of ["codex", "pi", "all"]) {
      expect(parseCommand(["delegate", action, host])).toEqual({ kind: "delegate", action, host });
    }
  }
  expect(parseCommand(["--version"]).kind).toBe("version");
  expect(parseCommand(["init", "--help"]).kind).toBe("help");
  const help = parseCommand(["--help"]);
  if (help.kind !== "help") throw Error("Expected usage");
  expect(help.usage).toContain("nonllis delegate <on|off|review|status> [codex|pi|all]");
});

it.each(["install", "uninstall", "doctor bad", "update all pi", "init here", "init --dry-run",
  "install codex --project .", "submodel pi --project=.", "submodel codex -- --project .",
  "submodel codex set all a", "submodel pi reset worker other", "submodel all list",
  "submodel codex --dry-run", "submodel pi thinking bad high", "submodel pi list extra",
  "workflow", "workflow review", "workflow off --dry-run", "workflow off pi all", "workflow off project",
  "delegate", "delegate toggle", "delegate on codex pi", "delegate on project", "delegate status --project .",
  "delegate on --dry-run", "delegate status all codex", "delegate all", "delegate review --project .",
  "delegate review codex pi", "delegate review extra",
])("拒绝 %s", command => {
  expect(() => parseCommand(command.split(" "))).toThrow();
});

it("context 使用独立参数，不会触发已安装宿主的设置变更", () => {
  for (const host of ["pi", "codex", "omp"]) {
    expect(parseCommand(["context", host, "--json", "--session", "example", "--entry", "before-dev"])).toMatchObject({
      kind: "context", host, phase: "turn", entry: "before-dev", session: "example", json: true,
    });
  }
  expect(parseCommand(["context", "omp", "--profile", "work", "--phase", "compact"])).toMatchObject({
    host: "omp", profile: "work", phase: "compact",
  });
});

it.each(["context", "context all", "context pi --profile work", "context pi --entry ../settings",
  "context pi --entry toString", "context pi --phase start --entry status", "context codex --phase other",
  "context pi --dry-run", "context pi --json --json", "context pi --session=1 --session=2",
  "context pi --profile=", "context omp --session=", "context pi --entry check arg", "init --json",
  "install pi --session foo", "workflow off --entry finish"])("拒绝诊断参数误用 %s", command => {
  expect(() => parseCommand(command.split(" "))).toThrow();
});

it("按需指引严格选择一种类型，仅预览普通用户输入", () => {
  for (const name of ["fix", "feature", "refactor", "performance", "research", "architecture", "review"]) {
    expect(parseCommand(["context", "pi", "--guide", name])).toMatchObject({ kind: "context", guide: name, phase: "turn" });
  }
  for (const args of [["constructor"], ["__proto__"], ["../fix"], ["Fix"], [""], ["fix", "--guide", "review"],
    ["fix", "--entry", "status"], ["fix", "--phase", "start"], ["fix", "--phase", "compact"]]) {
    expect(() => parseCommand(["context", "codex", "--guide", ...args])).toThrow();
  }
});

it("规范查询仅允许路径或明确会话，重复路径由匹配器归并", () => {
  expect(parseCommand(["spec", "match", "pi", "--path", "one", "--path", "two", "--json"])).toEqual({
    kind: "match", host: "pi", profile: undefined, session: undefined, paths: ["one", "two"], json: true,
  });
  expect(parseCommand(["spec", "match", "omp", "--profile", "work", "--session", "s"])).toMatchObject({
    kind: "match", host: "omp", profile: "work", session: "s", paths: [],
  });
  for (const cmd of ["spec match", "spec match pi", "spec match all --path a", "spec match codex --path=",
    "spec match pi --path a --profile work", "spec match omp --path a --entry fix", "spec match pi --session s --phase turn",
    "spec match pi --path x --json --json", "spec match pi --session a --session b", "spec match pi --path a --dry-run",
    "context pi --path a", "init --path a"]) expect(() => parseCommand(cmd.split(" ")), cmd).toThrow();
});

it("规范诊断与安装诊断独立，拒绝写入或无关参数", () => {
  expect(parseCommand(["spec", "doctor", "pi"])).toMatchObject({ kind: "specDoctor", paths: [] });
  expect(parseCommand(["spec", "doctor", "omp", "--profile", "work", "--path", "foo", "--json"]))
    .toMatchObject({ kind: "specDoctor", profile: "work", paths: ["foo"], json: true });
  for (const args of [["--dry-run"], ["--entry", "status"], ["--profile", "other"], ["--json", "--json"]]) {
    expect(() => parseCommand(["spec", "doctor", "codex", ...args])).toThrow();
  }
});

it.each(["check", "explain"])("%s 只接受只读查询参数", command => {
  expect(parseCommand([command, "omp", "--profile", "work", "--path", "a", "--path", "b"])).toMatchObject({
    kind: command, host: "omp", profile: "work", paths: ["a", "b"],
  });
  for (const args of ["all", "pi --entry start", "pi --phase turn", "pi --profile x", "pi --session a --session b"]) {
    expect(() => parseCommand([command, ...args.split(" ")])).toThrow();
  }
});
