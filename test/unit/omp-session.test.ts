import { expect, it } from "vitest";
import { executor, identity, settings } from "../../omp/session.ts";
import { readOwnPointer } from "../../extensions/nonllis/pointers.ts";
import { fallbackWorkspace } from "../../extensions/nonllis/workspace.ts";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedOmpHome } from "../fixtures/omp.ts";

it("uses the entire main session ID and never borrows the legacy mirror", () => {
  isolatedOmpHome();
  const cwd = mkdtempSync(join(tmpdir(), "omp-session-"));
  try {
    const key = (id: string, kind = "main") => identity({ cwd, agent: { kind }, sessionManager: { getSessionId: () => id } }).key;
    expect(key("a/b")).not.toBe(key("a_b"));
    expect(key("x".repeat(100))).not.toBe(key("x".repeat(101)));
    expect(() => key(" ")).toThrow();
    expect(() => key("a", "sub")).toThrow();
    mkdirSync(join(cwd, ".nonllis/RUNTIME"), { recursive: true });
    writeFileSync(join(cwd, ".nonllis/RUNTIME/active-task"), "old");
    const ws = fallbackWorkspace(cwd, key("a"));
    expect(readOwnPointer(ws)?.task).toBe("old");
    expect(readOwnPointer({ ...ws, sessionOnly: true })).toBeNull();
    expect(settings(cwd, { PI_CODING_AGENT_DIR: cwd }).workflow).not.toBe("on");
    const agent = mkdtempSync(join(tmpdir(), "omp-agent-"));
    try {
      expect(settings(agent, { PI_CODING_AGENT_DIR: agent }).delegation).toBe("review");
      writeFileSync(join(agent, "nonllis-omp-workflow.disabled"), "bad");
      expect(settings(agent, { PI_CODING_AGENT_DIR: agent }).workflow).not.toBe("on");
    } finally { rmSync(agent, { recursive: true }); }
  } finally { rmSync(cwd, { recursive: true }); }
});

it("an existing receipt for a different profile still blocks self-review", () => {
  const home = isolatedOmpHome();
  const agent = join(home, ".omp", "agent");
  const plugins = join(home, ".omp", "plugins");
  mkdirSync(agent, { recursive: true });
  mkdirSync(plugins);
  writeFileSync(join(agent, "nonllis-omp-delegate.disabled"), "nonllis delegate off\n");
  const env = { PI_CODING_AGENT_DIR: agent };
  expect(settings(agent, env).delegation).toBe("off");
  writeFileSync(join(plugins, "nonllis-managed.json"), JSON.stringify({
    profile: "other", agent, dest: join(plugins, "nonllis-managed"),
  }));
  expect(settings(agent, env).delegation).toMatchObject({ warning: expect.stringContaining("Unexpected omp profile") });
});

it("passes per-call cwd, deadline, cancellation and exit status", async () => {
  const signal = new AbortController().signal;
  const exec = executor({ async exec(_cmd, _args, opts) {
    expect(opts).toEqual({ cwd: "/member", timeout: 123, signal });
    return { code: 23, stdout: "", stderr: "err", killed: true };
  } }, "/root", signal);
  expect(await exec("git", [], { cwd: "/member", timeout: 123 })).toMatchObject({ code: 23, killed: true });
});

it("failed Git queries never redirect a linked checkout's session pointer", async () => {
  const { execFileSync } = await import("node:child_process");
  const { bind } = await import("../../omp/session.ts");
  const { existsSync } = await import("node:fs");
  const root = mkdtempSync(join(tmpdir(), "omp-worktrees-"));
  const cwd = join(root, "linked");
  isolatedOmpHome();
  const main = join(root, "main");
  try {
    mkdirSync(join(main, ".nonllis"), { recursive: true });
    writeFileSync(join(main, ".nonllis/.gitignore"), "RUNTIME/\n");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: main });
    git("init", "-q", "-b", "main");
    git("add", ".nonllis");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "init");
    git("worktree", "add", "-q", "-b", "new", cwd);
    const ctx = { cwd, agent: { kind: "main" }, sessionManager: { getSessionId: () => "test" } };
    await expect(bind(ctx, async () => ({ code: 1, stdout: "", stderr: "" }), settings(root, { PI_CODING_AGENT_DIR: root }))).rejects.toThrow("Git checkout");
    for (const path of [main, cwd]) expect(existsSync(join(path, ".nonllis/RUNTIME"))).toBe(false);
  } finally { rmSync(root, { recursive: true }); }
});
