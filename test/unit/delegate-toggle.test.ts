/** 用户级开关只读写受管标记，不创建目录或改写宿主偏好与项目文件。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { delegateMode, disabledMarker, isDisabled, markerPath, modeNotice } from "../../delegate/toggle.ts";
import { setDelegation } from "../../cli/delegate.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  vi.unstubAllEnvs();
});

function setup() {
  const home = mkdtempSync(join(tmpdir(), "nonllis delegate-"));
  const root = join(home, "pkg");
  const codex = join(home, ".codex");
  const pi = join(home, ".pi/agent");
  const env = { CODEX_HOME: codex, PI_CODING_AGENT_DIR: pi };
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CODEX_HOME", codex);
  vi.stubEnv("PI_CODING_AGENT_DIR", pi);
  cleanup.push(() => rmSync(home, { recursive: true, force: true }));
  return { home, root, codex, pi, env };
}

function withContent(path: string, content: string, run: () => void) {
  writeFileSync(path, content);
  try { run(); } finally { rmSync(path, { recursive: true, force: true }); }
}

describe("派发开关", () => {
  it("默认开启，只读查询不创建目录", () => {
    const { root, codex, pi, env } = setup();
    expect(setDelegation("status", "all", root, env)).toBe("codex on\npi on");
    expect(delegateMode("codex", env)).toBe("on");
    expect(delegateMode("pi", env)).toBe("on");
    expect(modeNotice("on")).toBe("");
    expect(existsSync(codex)).toBe(false);
    expect(existsSync(pi)).toBe(false);
  });

  it("单端切换互不影响，重复操作幂等，重新开启仅移除标记", () => {
    const { root, pi, env } = setup();
    expect(setDelegation("off", "codex", root, env)).toBe("codex off\n请重新启动宿主并新开会话。");
    expect(setDelegation("off", "codex", root, env)).toBe("codex off\n请重新启动宿主并新开会话。");
    expect(setDelegation("status", "all", root, env)).toBe("codex off\npi on");
    expect(delegateMode("codex", env)).toBe("off");
    expect(delegateMode("pi", env)).toBe("on");
    expect(readFileSync(markerPath(env.CODEX_HOME), "utf8")).toBe(disabledMarker);
    expect(existsSync(pi)).toBe(false);
    expect(modeNotice("off")).toContain("Delegation: off");

    expect(setDelegation("off", "pi", root, env)).toContain("pi off");
    expect(setDelegation("on", "codex", root, env)).toBe("codex on\n请重新启动宿主并新开会话。");
    expect(setDelegation("on", "codex", root, env)).toBe("codex on\n请重新启动宿主并新开会话。");
    expect(setDelegation("status", "all", root, env)).toBe("codex on\npi off");
    expect(existsSync(markerPath(env.CODEX_HOME))).toBe(false);
    expect(existsSync(markerPath(env.PI_CODING_AGENT_DIR))).toBe(true);
  });

  it("双端切换与只读查询，运行时与 CLI 读写同一用户目录", () => {
    const { root, env } = setup();
    expect(setDelegation("off", "all", root, env)).toBe("codex off\npi off\n请重新启动宿主并新开会话。");
    expect(delegateMode("codex", env)).toBe("off");
    expect(delegateMode("pi", env)).toBe("off");
    expect(setDelegation("status", "codex", root, env)).toBe("codex off");
    expect(setDelegation("status", "pi", root, env)).toBe("pi off");
    expect(setDelegation("on", "all", root, env)).toBe("codex on\npi on\n请重新启动宿主并新开会话。");
    expect(delegateMode("codex", env)).toBe("on");
    expect(delegateMode("pi", env)).toBe("on");
  });

  it("保留模型偏好与项目文件，重复切换不改写其他内容", () => {
    const { home, root, codex, pi, env } = setup();
    mkdirSync(codex, { recursive: true });
    mkdirSync(pi, { recursive: true });
    mkdirSync(join(home, "project"));
    const preferences: [string, string][] = [
      [join(codex, "acp-delegate.json"), '{"reviewer":{"model":"codex/local"}}'],
      [join(codex, "config.toml"), "model = 'keep'\n"],
      [join(pi, "agents.json"), '{"reviewer":{"model":"pi/local"}}'],
      [join(home, "project/AGENTS.md"), "project file\n"],
    ];
    for (const [path, body] of preferences) writeFileSync(path, body);
    setDelegation("off", "all", root, env);
    setDelegation("on", "pi", root, env);
    setDelegation("off", "pi", root, env);
    for (const [path, body] of preferences) expect(readFileSync(path, "utf8")).toBe(body);
    expect(existsSync(markerPath(pi))).toBe(true);
  });

  it("拒绝链接、硬链接和未知内容，异常不视为授权自检", () => {
    const { root, home, codex, env } = setup();
    mkdirSync(codex, { recursive: true });
    const marker = markerPath(codex);
    const external = join(home, "outside.txt");
    writeFileSync(external, disabledMarker);
    symlinkSync(external, marker);
    expect(() => setDelegation("off", "all", root, env)).toThrow(/无法识别派发设置/);
    expect(setDelegation("status", "pi", root, env)).toBe("pi on");
    expect(readFileSync(external, "utf8")).toBe(disabledMarker);
    expect(lstatSync(marker).isSymbolicLink()).toBe(true);

    rmSync(marker);
    writeFileSync(marker, disabledMarker);
    linkSync(marker, join(codex, "hardlinked"));
    const warning = delegateMode("codex", env);
    expect(warning).toEqual({ warning: expect.stringContaining("无法识别派发设置") });
    expect(modeNotice(warning)).toContain("[nonllis-warning]");
    expect(modeNotice(warning)).toContain("保留原有独立评审要求");
    rmSync(join(codex, "hardlinked"));
    withContent(marker, "unknown\n", () => {
      expect(() => setDelegation("on", "codex", root, env)).toThrow(/无法识别派发设置/);
      expect(readFileSync(marker, "utf8")).toBe("unknown\n");
    });
    mkdirSync(markerPath(env.PI_CODING_AGENT_DIR), { recursive: true });
    expect(() => isDisabled(markerPath(env.PI_CODING_AGENT_DIR))).toThrow(/无法识别派发设置/);
  });

  it("双端预检，避免只切换一端", () => {
    const { root, codex, pi, env } = setup();
    mkdirSync(codex, { recursive: true });
    mkdirSync(pi, { recursive: true });
    withContent(markerPath(pi), "unknown content", () => {
      expect(() => setDelegation("off", "all", root, env)).toThrow(/无法识别派发设置/);
      expect(existsSync(markerPath(codex))).toBe(false);
    });
    withContent(markerPath(codex), disabledMarker, () => {
      withContent(markerPath(pi), "unknown again", () => {
        expect(() => setDelegation("on", "all", root, env)).toThrow(/无法识别派发设置/);
        expect(readFileSync(markerPath(codex), "utf8")).toBe(disabledMarker);
      });
    });
  });

  it("单端操作不受另一端无效目录影响", () => {
    const { root, env } = setup();
    env.PI_CODING_AGENT_DIR = "relative";
    expect(setDelegation("off", "codex", root, env)).toContain("codex off");
    expect(setDelegation("status", "codex", root, env)).toBe("codex off");
    expect(() => setDelegation("on", "all", root, env)).toThrow(/绝对路径/);
    expect(delegateMode("codex", env)).toBe("off");
  });

  it.each(["相同目录", "目录别名"])("从用户目录内外切换都拒绝跨端写入（%s）", kind => {
    const { home, root, codex, env } = setup();
    env.PI_CODING_AGENT_DIR = codex;
    if (kind === "目录别名") {
      const alias = join(home, "alias");
      symlinkSync(home, alias, "junction");
      env.PI_CODING_AGENT_DIR = join(alias, ".codex");
    }
    const current = vi.spyOn(process, "cwd");
    try {
      for (const cwd of [home, tmpdir()]) {
        current.mockReturnValue(cwd);
        for (const host of ["codex", "pi"] as const) {
          expect(() => setDelegation("off", host, root, env)).toThrow(/用户目录相同/);
          expect(existsSync(markerPath(codex))).toBe(false);
          mkdirSync(codex, { recursive: true });
          withContent(markerPath(codex), disabledMarker, () => {
            expect(() => setDelegation("on", host, root, env)).toThrow(/用户目录相同/);
            expect(readFileSync(markerPath(codex), "utf8")).toBe(disabledMarker);
          });
        }
      }
    } finally { current.mockRestore(); }
  });

  it.skipIf(!existsSync("/proc/self/root"))("目录权限随 cwd 改变时，仍识别用户目录外的别名", () => {
    const { home, root, codex, env } = setup();
    env.PI_CODING_AGENT_DIR = join("/proc/self/root", codex);
    const current = vi.spyOn(process, "cwd").mockReturnValue(home);
    try {
      expect(() => setDelegation("off", "codex", root, env)).toThrow(/用户目录相同/);
      expect(existsSync(codex)).toBe(false);
    } finally { current.mockRestore(); }
  });

  it("第二端无法创建标记时回滚第一端", () => {
    const { root, codex, env } = setup();
    // 预检时两端均不存在，第一端落盘后，第二端的父路径成为普通文件。
    env.PI_CODING_AGENT_DIR = join(markerPath(codex), "agent");
    expect(() => setDelegation("off", "all", root, env)).toThrow(/codex on/);
    expect(existsSync(markerPath(codex))).toBe(false);
  });
});
