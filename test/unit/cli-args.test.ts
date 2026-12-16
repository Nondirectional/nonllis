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
  expect(parseCommand(["--version"]).kind).toBe("version");
  expect(parseCommand(["init", "--help"]).kind).toBe("help");
});

it.each(["install", "uninstall", "doctor bad", "update all pi", "init here", "init --dry-run",
  "install codex --project .", "submodel pi --project=.", "submodel codex -- --project .",
  "submodel codex set all a", "submodel pi reset worker other", "submodel all list",
  "submodel codex --dry-run", "submodel pi thinking bad high", "submodel pi list extra",
])("拒绝 %s", command => {
  expect(() => parseCommand(command.split(" "))).toThrow();
});
