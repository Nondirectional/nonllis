import { expect, it } from "vitest";
import { join } from "node:path";
import { homedir } from "node:os";
import { parseCommand } from "../../cli/args.ts";
import { ompHome } from "../../cli/home.ts";

it("only targets omp explicitly and preserves two-host defaults", () => {
  expect(parseCommand(["install", "omp", "--profile", "work"])).toMatchObject({ kind: "omp", profile: "work" });
  expect(parseCommand(["delegate", "review", "omp"])).toMatchObject({ kind: "omp" });
  expect(parseCommand(["workflow", "off"])).toMatchObject({ host: "all" });
  expect(parseCommand(["delegate", "on", "omp"])).toMatchObject({ kind: "omp", action: "on" });
  for (const command of ["workflow review omp", "submodel omp", "install all --profile x",
    "update omp --profile x --profile y"]) expect(() => parseCommand(command.split(" "))).toThrow();
});

it("rejects unsafe profile overrides before native commands", () => {
  for (const env of [{ XDG_DATA_HOME: "rel" }, { PI_CONFIG_DIR: "../escape" }, { PI_CONFIG_DIR: "/absolute" }, { OMP_PROFILE: ".." },
    { PI_CODING_AGENT_DIR: "local" }, { PI_CODING_AGENT_DIR: join(homedir(), ".pi/agent") },
    { PI_CODING_AGENT_DIR: join(homedir(), ".omp/profiles/work/agent") },
    { CODEX_HOME: join(homedir(), ".omp/agent") }]) {
    expect(() => ompHome(process.cwd(), undefined, env)).toThrow();
  }
});
