/**
 * worktree-config.ts 的单测（任务 12-10-worktree-p2 design.md §1）：
 * 校验矩阵（错误文案即契约）、模板渲染、slug 推导。全部纯函数，不碰盘也不碰 git。
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_TIMEOUT_SECONDS,
  loadWorktreeConfig,
  renderTemplate,
  slugForTask,
  unknownPlaceholders,
  validateWorktreeConfig,
} from "../../extensions/nonllis/worktree-config.ts";

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-wtcfg-")));
  cleanedDirs.push(dir);
  return dir;
}

/** 校验成功的便捷断言：失败时把错误打出来，避免只看到 "expected false"。 */
function expectOk(raw: unknown, repoRoot: string) {
  const result = validateWorktreeConfig(raw, repoRoot);
  if (!result.ok) {
    throw new Error(`expected valid config, got: ${result.error}`);
  }
  return result.config;
}

function expectError(raw: unknown, repoRoot: string, needle: string): string {
  const result = validateWorktreeConfig(raw, repoRoot);
  expect(result.ok).toBe(false);
  const error = (result as { ok: false; error: string }).error;
  expect(error).toContain(needle);
  return error;
}

describe("renderTemplate", () => {
  it("替换全部已知占位符", () => {
    expect(
      renderTemplate("../{repo}-wt/{slug}", { repo: "erp", slug: "x" }),
    ).toBe("../erp-wt/x");
  });

  it("同一占位符出现多次都替换", () => {
    expect(renderTemplate("{slug}/{slug}", { slug: "x" })).toBe("x/x");
  });

  it("值里再出现占位符不会被二次渲染（不做递归）", () => {
    expect(renderTemplate("{branch}", { branch: "{slug}" })).toBe("{slug}");
  });

  it("未提供的已知占位符原样保留", () => {
    expect(renderTemplate("{repo}/{slug}", { repo: "erp" })).toBe("erp/{slug}");
  });
});

describe("unknownPlaceholders", () => {
  it("只报未知的，去重且保序", () => {
    expect(unknownPlaceholders("{repo}/{foo}/{foo}/{slug}/{bar}")).toEqual(["foo", "bar"]);
  });

  it("没有占位符时为空数组", () => {
    expect(unknownPlaceholders("../x-wt/y")).toEqual([]);
  });
});

describe("validateWorktreeConfig", () => {
  it("最小配置：root 必填，其余给默认值", () => {
    const root = makeRoot();
    const config = expectOk({ root: "../{repo}-wt/{slug}" }, root);
    expect(config.create).toBe("nonllis");
    expect(config.branch).toBe("feat/{slug}");
    expect(config.hooks).toEqual({});
  });

  it("hook 配置补齐默认 timeout", () => {
    const root = makeRoot();
    const config = expectOk(
      { root: "../wt/{slug}", create: "hook", hooks: { up: { command: ["bash", "-c", "true"] } } },
      root,
    );
    expect(config.hooks.up).toEqual({ command: ["bash", "-c", "true"], timeout_seconds: DEFAULT_TIMEOUT_SECONDS });
  });

  it("create 非法 → 报 create", () => {
    expectError({ root: "../wt/{slug}", create: "git" }, makeRoot(), '"create" must be');
  });

  it("root 缺失 / 空格子 → 报 non-empty relative path", () => {
    expectError({}, makeRoot(), '"root" must be a non-empty relative path');
    expectError({ root: "   " }, makeRoot(), '"root" must be a non-empty relative path');
  });

  it("root 是绝对路径 → 拒绝", () => {
    expectError({ root: "/tmp/elsewhere/{slug}" }, makeRoot(), '"root" must be a non-empty relative path');
  });

  it("root 渲染后落在 repoRoot 之内 → 拒绝（防止工作树建进自己的工作树）", () => {
    expectError({ root: ".worktrees/{slug}" }, makeRoot(), '"root" must resolve outside the main checkout');
    expectError({ root: "../{repo}/{slug}" }, makeRoot(), '"root" must resolve outside the main checkout');
  });

  it("root 未知占位符 → 拒绝并点名", () => {
    expectError({ root: "../wt/{slugx}" }, makeRoot(), 'uses unknown placeholder {slugx}');
  });

  it("branch 非法 / 未知占位符 → 拒绝", () => {
    expectError({ root: "../wt/{slug}", branch: "" }, makeRoot(), '"branch" must be a non-empty string');
    expectError({ root: "../wt/{slug}", branch: "feat/{taks}" }, makeRoot(), "unknown placeholder {taks}");
  });

  it("hooks 不是对象 / 未知 hook 名 → 拒绝", () => {
    expectError({ root: "../wt/{slug}", hooks: [] }, makeRoot(), '"hooks" must be an object');
    expectError({ root: "../wt/{slug}", hooks: { build: { command: ["make"] } } }, makeRoot(), 'unknown hook "build"');
  });

  it("command 必须是字符串数组且非空", () => {
    expectError({ root: "../wt/{slug}", hooks: { up: { command: [] } } }, makeRoot(), "non-empty array of strings");
    expectError({ root: "../wt/{slug}", hooks: { up: { command: "make" } } }, makeRoot(), "non-empty array of strings");
    expectError({ root: "../wt/{slug}", hooks: { up: { command: ["make", 3] } } }, makeRoot(), "non-empty array of strings");
    expectError({ root: "../wt/{slug}", hooks: { up: { command: ["  "] } } }, makeRoot(), "non-empty array of strings");
  });

  it("command 里未知占位符 → 拒绝（否则会变成一个字面量参数）", () => {
    expectError(
      { root: "../wt/{slug}", hooks: { up: { command: ["python3", "up.py", "{slgu}"] } } },
      makeRoot(),
      "hooks.up.command uses unknown placeholder {slgu}",
    );
  });

  it("timeout_seconds 越界 → 拒绝并给出范围", () => {
    expectError(
      { root: "../wt/{slug}", hooks: { down: { command: ["true"], timeout_seconds: 0 } } },
      makeRoot(),
      "hooks.down.timeout_seconds must be an integer 1..3600",
    );
    expectError(
      { root: "../wt/{slug}", hooks: { down: { command: ["true"], timeout_seconds: 3601 } } },
      makeRoot(),
      "hooks.down.timeout_seconds must be an integer 1..3600",
    );
  });

  it('create="hook" 但没有 hooks.up → 拒绝', () => {
    expectError({ root: "../wt/{slug}", create: "hook" }, makeRoot(), 'create "hook" requires hooks.up');
  });
});

describe("loadWorktreeConfig", () => {
  it("缺文件 → missing=true + 可操作错误", () => {
    const root = makeRoot();
    const result = loadWorktreeConfig(root);
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ missing: true });
    expect((result as { ok: false; error: string }).error).toContain("no .nonllis/worktree.json");
  });

  it("坏 JSON → missing=false + 指出 JSON", () => {
    const root = makeRoot();
    mkdirSync(join(root, ".nonllis"), { recursive: true });
    writeFileSync(join(root, ".nonllis/worktree.json"), "{ not json", "utf8");
    const result = loadWorktreeConfig(root);
    expect(result).toMatchObject({ ok: false, missing: false });
    expect((result as { ok: false; error: string }).error).toContain("not valid JSON");
  });

  it("合法文件 → 返回 file 绝对路径与解析后的配置", () => {
    const root = makeRoot();
    mkdirSync(join(root, ".nonllis"), { recursive: true });
    writeFileSync(join(root, ".nonllis/worktree.json"), JSON.stringify({ root: "../wt/{slug}" }), "utf8");
    const result = loadWorktreeConfig(root);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.file).toBe(join(root, ".nonllis/worktree.json"));
      expect(result.config.root).toBe("../wt/{slug}");
    }
  });
});

describe("slugForTask", () => {
  it("去掉 MM-DD- 前缀", () => {
    expect(slugForTask("12-10-sales-delivery")).toEqual({ ok: true, slug: "sales-delivery" });
  });

  it("显式 slug 优先", () => {
    expect(slugForTask("12-10-demo", "custom-slug")).toEqual({ ok: true, slug: "custom-slug" });
  });

  it("无前缀且含非法字符 → 要求显式 slug", () => {
    const result = slugForTask("Feature_X");
    expect(result.ok).toBe(false);
    expect((result as { ok: false; error: string }).error).toContain("cannot derive a slug");
  });

  it("显式 slug 非法 → 同样拒绝", () => {
    expect(slugForTask("12-10-demo", "Feat/X").ok).toBe(false);
  });
});
