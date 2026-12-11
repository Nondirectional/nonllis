/**
 * index.ts 的单测：导出的纯函数 findRoot（review M5）+ nonllis_init 工具的
 * repos / lines 参数行为（polyrepo Step 2.1b，见文件末尾的 describe）。
 * 入口默认导出的其他部分（task/journal/worktree 工具、事件注入）依赖 pi 运行时，不在单测范围。
 */

import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import nonllisExtension, { findRoot } from "../../extensions/nonllis/index.ts";

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 建一个临时工作目录，返回它与其父目录路径。 */
function makeWorkDir(): { dir: string; parent: string } {
  const parent = join(tmpdir(), `nonllis-test-findroot-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const dir = join(parent, "project", "sub", "pkg");
  mkdirSync(dir, { recursive: true });
  cleanedDirs.push(parent);
  return { dir, parent };
}

describe("findRoot（review M5）", () => {
  it("任何一级都没有 .nonllis/ → null", () => {
    const { dir } = makeWorkDir();
    expect(findRoot(dir)).toBeNull();
  });

  it("当前目录有 .nonllis/ → 当前目录", () => {
    const { dir } = makeWorkDir();
    mkdirSync(join(dir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(dir);
  });

  it("父目录有 .nonllis/ → 父目录（向上查找）", () => {
    const { dir, parent } = makeWorkDir();
    // .nonllis 放在 project/（dir 的祖父级）
    const projectDir = join(parent, "project");
    mkdirSync(join(projectDir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(projectDir);
  });

  it(".nonllis 是普通文件 → 不算数，继续向上；一路都没有 → null（M5）", () => {
    const { dir } = makeWorkDir();
    // 当前目录的 .nonllis 是文件（误创建的残留）
    writeFileSync(join(dir, ".nonllis"), "oops", "utf8");
    // 文件不算 root，继续向上也没有 → null
    expect(findRoot(dir)).toBeNull();

    // 父目录补上真正的 .nonllis/ 目录 → 跳过文件找到它
    const projectDir = join(dir, "..", "..");
    mkdirSync(join(projectDir, ".nonllis"), { recursive: true });
    expect(findRoot(dir)).toBe(projectDir);
  });
});

// ---- nonllis_init 的 repos / lines 参数（12-11-polyrepo-p2-init Step 2.1b）----
//
// 工具定义在入口闭包内、不导出，但 nonllis_init 在 session_start 里被无条件注册，
// 且它的 execute 以 ctx.cwd 为项目根、不依赖闭包里的 workspace 状态——所以用一个
// 最小 mock 的 ExtensionAPI 触发 session_start（临时目录没有 .nonllis → root = null，
// 只注册这一个工具，也不会碰 sessionManager / pi.exec），从 registerTool 里取出
// 工具对象后直接调 execute，空临时目录即可跑通全流程（repos.json 校验不要求
// 成员仓目录真实存在，见 repos-config.ts 的 validateReposConfig 注释）。

/** 最小 mock pi：收集注册的工具与事件 handler，其余注册方法全是空操作。 */
function makeMockPi(): { pi: ExtensionAPI; tools: any[]; handlers: Record<string, any> } {
  const tools: any[] = [];
  const handlers: Record<string, any> = {};
  const pi = {
    on: (event: string, handler: any) => {
      handlers[event] = handler;
    },
    registerTool: (tool: any) => tools.push(tool),
    registerCommand: () => {},
    registerFlag: () => {},
    registerShortcut: () => {},
  } as unknown as ExtensionAPI;
  return { pi, tools, handlers };
}

/** 在临时目录上触发 session_start，取出 nonllis_init 工具对象。 */
async function getInitTool(dir: string): Promise<any> {
  const { pi, tools, handlers } = makeMockPi();
  nonllisExtension(pi);
  await handlers["session_start"]({}, { cwd: dir });
  return tools.find((t) => t.name === "nonllis_init");
}

/** 直调 nonllis_init 的 execute：signal 用一次性 AbortController，ctx 只带 cwd。 */
async function callInit(dir: string, params: unknown): Promise<any> {
  const tool = await getInitTool(dir);
  return tool.execute("test", params, new AbortController().signal, undefined, { cwd: dir });
}

describe("nonllis_init 的 repos / lines 参数（polyrepo Step 2.1b）", () => {
  it("传 repos（两仓）+ lines → 追加 Repos 行，且 .nonllis/repos.json 落盘", async () => {
    const { dir } = makeWorkDir();
    const result = await callInit(dir, {
      repos: [
        { id: "backend", path: "backend" },
        { id: "frontend", path: "frontend" },
      ],
      lines: { dir: "lines", env: "NONLLIS_LINE" },
    });
    expect(result.isError).toBeUndefined();
    // 新行只追加一行：n = 成员仓数，lines 存在时带线目录段（design.md §4）
    expect(result.content[0].text).toContain("Repos: .nonllis/repos.json — 2 repo(s), lines under lines");
    expect(existsSync(join(dir, ".nonllis", "repos.json"))).toBe(true);
  });

  it("不传 repos/lines → 不含 Repos: 行（单仓返回文本回归锚点）", async () => {
    const { dir } = makeWorkDir();
    const result = await callInit(dir, {});
    expect(result.isError).toBeUndefined();
    const text = result.content[0].text as string;
    expect(text).not.toContain("Repos:");
    // 既有返回形态没变：AGENTS.md 行 + 自动激活提示收尾
    expect(text).toContain("AGENTS.md: created");
    expect(text.trimEnd().endsWith("no /reload needed.")).toBe(true);
  });

  it("传 lines 不传 repos → 参数层 isError，不进 runInit（骨架也没建）", async () => {
    const { dir } = makeWorkDir();
    const result = await callInit(dir, { lines: { dir: "lines" } });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("`lines` requires `repos`");
    // 拦截发生在 runInit 之前：磁盘一个字节都没动
    expect(existsSync(join(dir, ".nonllis"))).toBe(false);
  });
});
