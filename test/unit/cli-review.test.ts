/** review 使用独立标记，与 off 冲突时阻断切换并保留必需评审门禁。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { delegateMode, disabledMarker, markerPath, modeNotice, reviewMarker, reviewMarkerPath } from "../../delegate/toggle.ts";
import { workflowMarkerPath, workflowMode } from "../../delegate/toggle.ts";
import { setWorkflow, setDelegation } from "../../cli/delegate.ts";

const fsState = vi.hoisted(() => ({
  duplicateHome: null as string | null, caseHome: null as string | null, alias: null as [string, string] | null, closeFailure: false, rollback: false,
  partial: false, failFd: -1, unreadable: null as string | null, switchAt: null as string | null,
  writeFailure: null as string | null, unlinkFailure: null as string | null, mutateOld: false, collisionPath: null as string | null,
}));
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    statSync: (path: string) => fs.statSync(fsState.alias?.[0] === path ? fsState.alias[1] : path),
    closeSync: (fd: number) => {
      fs.closeSync(fd);
      if (fsState.closeFailure) throw new Error("模拟关闭失败");
    },
    openSync: (path: string, flags: string, mode: number) => {
      if (path === fsState.collisionPath) fs.writeFileSync(path, "nonllis delegate review\n", { flag: "wx", mode: 0o600 });
      const fd = fs.openSync(path, flags, mode);
      if (path === fsState.writeFailure) fsState.failFd = fd;
      return fd;
    },
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      if (args[0] === fsState.failFd) {
        fsState.failFd = -1;
        if (fsState.partial) fs.writeFileSync(args[0], "partial");
        throw new Error("模拟写入失败");
      }
      return fs.writeFileSync(...args);
    },
    readFileSync: (...args: Parameters<typeof fs.readFileSync>) => {
      if (args[0] === fsState.unreadable) throw new Error("模拟读回失败");
      return fs.readFileSync(...args);
    },
    readdirSync: (path: string) => {
      const result = fs.readdirSync(path);
      // 模拟保留大写目录项、仍可通过标准小写路径读取的文件系统。
      if (path === fsState.duplicateHome) return [...result, ...result.map(name => name.toUpperCase())];
      if (path === fsState.caseHome) return result.map(name => name.toUpperCase());
      if (path === fsState.switchAt) {
        fsState.switchAt = null;
        const off = join(path, "nonllis-delegate.disabled");
        const review = join(path, "nonllis-delegate.review");
        fs.writeFileSync(off, "nonllis delegate off\n");
        fs.unlinkSync(review);
        if (fsState.rollback) {
          fs.writeFileSync(review, "nonllis delegate review\n");
          fs.unlinkSync(off);
        }
      }
      return result;
    },
    unlinkSync: (path: Parameters<typeof fs.unlinkSync>[0]) => {
      if (fsState.unlinkFailure && String(path) === fsState.unlinkFailure) {
        if (fsState.mutateOld) fs.writeFileSync(path, "external change\n");
        throw new Error("模拟删除旧标记失败");
      }
      return fs.unlinkSync(path);
    },
  };
});

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
  fsState.duplicateHome = null;
  fsState.caseHome = null;
  fsState.alias = null;
  fsState.rollback = false;
  fsState.closeFailure = false;
  fsState.partial = false;
  fsState.failFd = -1;
  fsState.unreadable = null;
  fsState.switchAt = null;
  fsState.writeFailure = null;
  fsState.unlinkFailure = null;
  fsState.mutateOld = false;
  fsState.collisionPath = null;
  vi.unstubAllEnvs();
});

function setup() {
  const home = mkdtempSync(join(tmpdir(), "nonllis review-"));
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

describe("review 模式偏好", () => {
  it("三态切换、重复设置和只读查询，review 写入独立文件", () => {
    const { root, codex, pi, env } = setup();
    expect(setDelegation("status", "all", root, env)).toBe("codex on\npi on");
    expect(setDelegation("review", "codex", root, env)).toBe("codex review\n请重新启动宿主并新开会话。");
    expect(setDelegation("review", "codex", root, env)).toBe("codex review\n请重新启动宿主并新开会话。");
    expect(setDelegation("status", "all", root, env)).toBe("codex review\npi on");
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
    expect(existsSync(markerPath(codex))).toBe(false);
    expect(existsSync(pi)).toBe(false);
    expect(delegateMode("codex", env)).toBe("review");
    expect(delegateMode("pi", env)).toBe("on");

    expect(setDelegation("review", "all", root, env)).toBe("codex review\npi review\n请重新启动宿主并新开会话。");
    expect(delegateMode("pi", env)).toBe("review");
    expect(setDelegation("on", "codex", root, env)).toBe("codex on\n请重新启动宿主并新开会话。");
    expect(existsSync(reviewMarkerPath(codex))).toBe(false);
    expect(setDelegation("off", "codex", root, env)).toBe("codex off\n请重新启动宿主并新开会话。");
    expect(readFileSync(markerPath(codex), "utf8")).toBe(disabledMarker);
    expect(setDelegation("on", "all", root, env)).toBe("codex on\npi on\n请重新启动宿主并新开会话。");
    expect(setDelegation("status", "all", root, env)).toBe("codex on\npi on");
    expect(existsSync(reviewMarkerPath(pi))).toBe(false);
    expect(existsSync(markerPath(codex))).toBe(false);
  });

  it("modeNotice 明确独立只读评审门槛，兼容旧签名与警告", () => {
    const notice = modeNotice("review");
    expect(notice.startsWith("Delegation: review.")).toBe(true);
    expect(notice).toContain("主会话独立调研、规划、实现和验证");
    expect(notice).toContain("达到门槛必须独立只读 reviewer 评审");
    expect(notice).toContain("失败、缺失或证据失效阻止提交与收尾");
    expect(notice).toMatch(/复验.*复审.*自检替代/);
    expect(Buffer.byteLength(notice)).toBeLessThan(453);
    expect(notice.match(/独立只读 reviewer/g)).toHaveLength(1);
    expect(notice).not.toContain("鼓励");
    expect(modeNotice("on")).toBe("");
    expect(modeNotice("off")).toContain("Delegation: off");
    expect(modeNotice({ warning: "bad" })).toContain("[nonllis-warning]");
  });

  it("两标记并存、非法内容、符号链接和硬链接均阻断并保留评审门禁", () => {
    const { root, codex, env } = setup();
    mkdirSync(codex, { recursive: true });
    writeFileSync(markerPath(codex), disabledMarker);
    writeFileSync(reviewMarkerPath(codex), reviewMarker);
    expect(delegateMode("codex", env)).toEqual({ warning: expect.stringContaining("无法识别派发设置") });
    expect(modeNotice(delegateMode("codex", env))).toContain("保留原有独立评审要求");
    expect(() => setDelegation("status", "all", root, env)).toThrow(/无法识别派发设置/);
    for (const action of ["on", "off", "review"] as const) {
      expect(() => setDelegation(action, "codex", root, env)).toThrow(/无法识别派发设置/);
      expect(readFileSync(markerPath(codex), "utf8")).toBe(disabledMarker);
      expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
    }
    rmSync(reviewMarkerPath(codex));

    writeFileSync(reviewMarkerPath(codex), "tampered");
    expect(delegateMode("codex", env)).toEqual({ warning: expect.stringContaining("无法识别派发设置") });
    expect(() => setDelegation("on", "codex", root, env)).toThrow(/无法识别派发设置/);
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe("tampered");
    expect(readFileSync(markerPath(codex), "utf8")).toBe(disabledMarker);
    rmSync(reviewMarkerPath(codex));

    symlinkSync(markerPath(codex), reviewMarkerPath(codex));
    expect(() => setDelegation("review", "codex", root, env)).toThrow(/无法识别派发设置/);
    rmSync(reviewMarkerPath(codex));

    rmSync(markerPath(codex));
    writeFileSync(reviewMarkerPath(codex), reviewMarker);
    linkSync(reviewMarkerPath(codex), join(codex, "hardlinked"));
    expect(delegateMode("codex", env)).toEqual({ warning: expect.stringContaining("无法识别派发设置") });
    rmSync(join(codex, "hardlinked"));
    expect(delegateMode("codex", env)).toBe("review");
    expect(lstatSync(reviewMarkerPath(codex)).isFile()).toBe(true);
  });

  it("从 off 直接切到 review 时移除旧标记，写入失败先回滚到 off", () => {
    const { root, codex, pi, env } = setup();
    mkdirSync(codex, { recursive: true });
    mkdirSync(pi, { recursive: true });
    writeFileSync(markerPath(codex), disabledMarker);
    writeFileSync(markerPath(pi), disabledMarker);
    expect(setDelegation("review", "all", root, env)).toBe("codex review\npi review\n请重新启动宿主并新开会话。");
    expect(existsSync(markerPath(codex))).toBe(false);
    expect(existsSync(markerPath(pi))).toBe(false);
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
    expect(readFileSync(reviewMarkerPath(pi), "utf8")).toBe(reviewMarker);

    expect(setDelegation("off", "all", root, env)).toContain("codex off\npi off");
    expect(existsSync(reviewMarkerPath(codex))).toBe(false);
    expect(existsSync(reviewMarkerPath(pi))).toBe(false);

    fsState.writeFailure = reviewMarkerPath(pi);
    expect(() => setDelegation("review", "all", root, env)).toThrow(/codex off/);
    expect(existsSync(reviewMarkerPath(codex))).toBe(false);
    expect(readFileSync(markerPath(codex), "utf8")).toBe(disabledMarker);
  });

  it.each(["off -> review", "review -> off", "on -> review", "off -> on"])("同一端切换写入失败保留原状态且不会误启用 on（%s）", kind => {
    const { root, codex, env } = setup();
    const [before, after] = kind.split(" -> ") as ["on" | "off" | "review", "on" | "off" | "review"];
    mkdirSync(codex, { recursive: true });
    if (before === "off") writeFileSync(markerPath(codex), disabledMarker);
    if (before === "review") writeFileSync(reviewMarkerPath(codex), reviewMarker);
    // 用故障注入覆盖特权用户和 Windows 上 chmod 无法稳定模拟的写入失败。
    if (after === "on") fsState.unlinkFailure = markerPath(codex);
    else fsState.writeFailure = after === "review" ? reviewMarkerPath(codex) : markerPath(codex);
    expect(() => setDelegation(after, "codex", root, env)).toThrow(/模拟/);
    expect(delegateMode("codex", env)).toBe(before);
    expect(existsSync(markerPath(codex))).toBe(before === "off");
    expect(existsSync(reviewMarkerPath(codex))).toBe(before === "review");
  });

  it("先写新标记后删旧失败时，只撤销自己新建的标记并保持原状态", () => {
    const { root, codex, env } = setup();
    mkdirSync(codex, { recursive: true });
    writeFileSync(markerPath(codex), disabledMarker);
    fsState.unlinkFailure = markerPath(codex);
    expect(() => setDelegation("review", "codex", root, env)).toThrow(/模拟删除旧标记失败.*codex off/s);
    expect(delegateMode("codex", env)).toBe("off");
    expect(readFileSync(markerPath(codex), "utf8")).toBe(disabledMarker);
    expect(existsSync(reviewMarkerPath(codex))).toBe(false);
  });

  it("旧标记被外部改动时拒绝撤销新建标记，不落入 on", () => {
    const { root, codex, env } = setup();
    mkdirSync(codex, { recursive: true });
    writeFileSync(markerPath(codex), disabledMarker);
    fsState.unlinkFailure = markerPath(codex);
    fsState.mutateOld = true;
    expect(() => setDelegation("review", "codex", root, env)).toThrow(/外部已修改旧标记/);
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
    expect(delegateMode("codex", env)).toEqual({ warning: expect.stringContaining("无法识别派发设置") });
  });

  it("新标记写入撞上外部创建时，回滚不删除外部文件", () => {
    const { root, codex, env } = setup();
    mkdirSync(codex, { recursive: true });
    fsState.collisionPath = reviewMarkerPath(codex);
    expect(() => setDelegation("review", "codex", root, env)).toThrow(/EEXIST/);
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
    expect(delegateMode("codex", env)).toBe("review");
  });

  it("双端预检与回滚保护另一端的现有状态", () => {
    const { root, codex, pi, env } = setup();
    mkdirSync(codex, { recursive: true });
    mkdirSync(pi, { recursive: true });
    writeFileSync(reviewMarkerPath(pi), "unknown");
    expect(() => setDelegation("off", "all", root, env)).toThrow(/无法识别派发设置/);
    expect(existsSync(markerPath(codex))).toBe(false);
    rmSync(reviewMarkerPath(pi));

    writeFileSync(reviewMarkerPath(codex), reviewMarker);
    fsState.writeFailure = markerPath(pi);
    expect(() => setDelegation("off", "all", root, env)).toThrow(/codex review/);
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
    expect(existsSync(markerPath(codex))).toBe(false);
  });

  it.each(["partial", "readback", "close"])("review 切到 off 遇到 %s 时清理失败写入并保留旧标记", failure => {
    const { root, env, codex } = setup();
    setDelegation("review", "codex", root, env);
    if (failure === "partial") {
      fsState.partial = true;
      fsState.writeFailure = markerPath(codex);
    } else if (failure === "close") fsState.closeFailure = true;
    else fsState.unreadable = markerPath(codex);
    expect(() => setDelegation("off", "codex", root, env)).toThrow(/模拟.*失败/);
    expect(existsSync(markerPath(codex))).toBe(false);
    expect(delegateMode("codex", env)).toBe("review");
  });

  it("读取标记清单后完成 review 到 off 的切换时不返回 on", () => {
    const { root, env, codex } = setup();
    setDelegation("review", "codex", root, env);
    fsState.switchAt = codex;
    expect(delegateMode("codex", env)).toMatchObject({ warning: expect.stringContaining("发生变化") });
    expect(delegateMode("codex", env)).toBe("off");
  });

  it("读取过程中另一端切换失败，当前宿主从 review 切到 off 又回滚不误启用 on", () => {
    const { root, env, codex } = setup();
    setDelegation("review", "all", root, env);
    fsState.switchAt = codex;
    fsState.rollback = true;
    expect(delegateMode("codex", env)).toBe("review");
    expect(fsState.switchAt).toBeNull();
  });

  it("目录清单保留大写时识别两个模式并阻断冲突，不能误用 off 自检", () => {
    const { root, env, codex } = setup();
    fsState.caseHome = codex;
    setDelegation("off", "codex", root, env);
    expect(delegateMode("codex", env)).toBe("off");
    setDelegation("review", "codex", root, env);
    expect(delegateMode("codex", env)).toBe("review");
    writeFileSync(markerPath(codex), disabledMarker);
    expect(delegateMode("codex", env)).toMatchObject({ warning: expect.stringContaining("两个标记冲突") });
    expect(() => setDelegation("on", "codex", root, env)).toThrow(/冲突/);
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
  });

  it.each(["off", "review"] as const)("同类 %s 标记有多种大小写拼写时在切换前拒绝", before => {
    const { root, env, codex } = setup();
    setDelegation(before, "codex", root, env);
    fsState.duplicateHome = codex;
    expect(() => setDelegation(before === "off" ? "review" : "off", "codex", root, env)).toThrow(/标记冲突/);
    expect(() => setDelegation("on", "codex", root, env)).toThrow(/标记冲突/);
    fsState.duplicateHome = null;
    expect(delegateMode("codex", env)).toBe(before);
  });

  it("另一端的目录不可占用不同大小写的派发标记", () => {
    const { root, env, codex } = setup();
    env.PI_CODING_AGENT_DIR = join(codex, "NONLLIS-DELEGATE.REVIEW", "agent");
    expect(() => setDelegation("off", "all", root, env)).toThrow(/重叠/);
    expect(existsSync(codex)).toBe(false);
  });

  it("挂载别名下未创建的宿主目录也不能占用另一端的标记", () => {
    const { root, env, codex, pi } = setup();
    mkdirSync(codex);
    mkdirSync(pi, { recursive: true });
    fsState.alias = [pi, codex];
    env.PI_CODING_AGENT_DIR = join(reviewMarkerPath(pi), "agent");
    expect(() => setDelegation("review", "pi", root, env)).toThrow(/重叠/);
    expect(existsSync(reviewMarkerPath(pi))).toBe(false);
  });

  it.each(["all", "pi"] as const)("切换 %s 时也要保护另一端未使用的标记路径", target => {
    const { root, env, codex } = setup();
    env.PI_CODING_AGENT_DIR = join(markerPath(codex), "agent");
    expect(() => setDelegation("review", target, root, env)).toThrow(/重叠/);
    expect(existsSync(codex)).toBe(false);
  });

  it("旧版 off 标记升级为 review 后保留模型偏好，且只清理自己的标记", () => {
    const { home, root, codex, pi, env } = setup();
    mkdirSync(codex, { recursive: true });
    mkdirSync(pi, { recursive: true });
    const keep: [string, string][] = [
      [join(codex, "acp-delegate.json"), '{"reviewer":{"model":"codex/local"}}'],
      [join(pi, "agents.json"), '{"reviewer":{"model":"pi/local"}}'],
      [join(home, "project/AGENTS.md"), "project file\n"],
    ];
    mkdirSync(join(home, "project"), { recursive: true });
    for (const [path, body] of keep) writeFileSync(path, body);
    writeFileSync(markerPath(codex), disabledMarker);
    expect(setDelegation("review", "codex", root, env)).toContain("codex review");
    expect(existsSync(markerPath(codex))).toBe(false);
    expect(readFileSync(reviewMarkerPath(codex), "utf8")).toBe(reviewMarker);
    expect(setDelegation("status", "all", root, env)).toBe("codex review\npi on");
    for (const [path, body] of keep) expect(readFileSync(path, "utf8")).toBe(body);
  });
});

describe("Workflow 独立开关", () => {
  it("默认只读查询，双端可重复切换，不改派发偏好", () => {
    const { root, codex, pi, env } = setup();
    expect(setWorkflow("status", "all", root, env)).toContain("pi on (默认)");
    expect(existsSync(pi)).toBe(false);
    setDelegation("review", "codex", root, env);
    for (let i = 0; i < 2; i++) expect(setWorkflow("off", "all", root, env)).toContain(workflowMarkerPath(pi));
    setWorkflow("on", "pi", root, env);
    expect(workflowMode("pi", env)).toBe("on");
    expect(workflowMode("codex", env)).toBe("off");
    expect(delegateMode("codex", env)).toBe("review");
    fsState.duplicateHome = codex;
    expect(workflowMode("codex", env)).toHaveProperty("warning");
    expect(() => setWorkflow("on", "all", root, env)).toThrow(/冲突/);
  });

  it("第二端写失败回滚第一端，链接和损坏标记均不得覆盖", () => {
    const { root, codex, pi, env } = setup();
    fsState.writeFailure = workflowMarkerPath(pi);
    expect(() => setWorkflow("off", "all", root, env)).toThrow();
    expect(existsSync(workflowMarkerPath(codex))).toBe(false);
    fsState.writeFailure = null;
    writeFileSync(workflowMarkerPath(pi), "bad");
    symlinkSync(workflowMarkerPath(pi), workflowMarkerPath(codex));
    for (const host of ["pi", "codex"] as const) {
      expect(workflowMode(host, env)).toHaveProperty("warning");
      expect(() => setWorkflow("on", host, root, env)).toThrow(/工作流/);
    }
    expect(readFileSync(workflowMarkerPath(pi), "utf8")).toBe("bad");
  });
});
