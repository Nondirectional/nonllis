/**
 * repos-config.ts 的单测（任务 12-11-polyrepo-support，design.md §10）：
 * 表格驱动的校验矩阵 + 读盘入口。错误文案是契约，按子串断言；
 * 临时目录用完即清理，不碰真实项目也不碰 git。
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DEFAULT_REPOS_JSON } from "../fixtures/polyrepo.ts";
import {
  loadReposConfig,
  REPOS_CONFIG_FILE,
  validateReposConfig,
} from "../../extensions/nonllis/repos-config.ts";

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-repocfg-")));
  cleanedDirs.push(dir);
  return dir;
}

/** 校验成功的便捷断言：失败时把错误打出来，避免只看到 "expected false"。 */
function expectOk(raw: unknown, root: string) {
  const result = validateReposConfig(raw, root);
  if (!result.ok) {
    throw new Error(`expected valid config, got: ${result.error}`);
  }
  return result.config;
}

function expectError(raw: unknown, root: string, needle: string): string {
  const result = validateReposConfig(raw, root);
  expect(result.ok).toBe(false);
  const error = (result as { ok: false; error: string }).error;
  expect(error).toContain(needle);
  return error;
}

describe("loadReposConfig", () => {
  it("缺文件 → missing=true + single-repo mode 文案", () => {
    const root = makeRoot();
    const result = loadReposConfig(root);
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ missing: true });
    expect((result as { ok: false; error: string }).error).toContain("single-repo mode");
  });

  it("坏 JSON → missing=false + not valid JSON 文案", () => {
    const root = makeRoot();
    mkdirSync(join(root, ".nonllis"), { recursive: true });
    writeFileSync(join(root, REPOS_CONFIG_FILE), "{ not json", "utf8");
    const result = loadReposConfig(root);
    expect(result).toMatchObject({ ok: false, missing: false });
    expect((result as { ok: false; error: string }).error).toContain("not valid JSON");
  });

  it("合法文件 → ok:true，file 是绝对路径且配置规范化", () => {
    const root = makeRoot();
    mkdirSync(join(root, ".nonllis"), { recursive: true });
    writeFileSync(join(root, REPOS_CONFIG_FILE), JSON.stringify({ repos: [{ id: "backend", path: "backend" }] }), "utf8");
    const result = loadReposConfig(root);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(isAbsolute(result.file)).toBe(true);
      expect(result.file).toBe(join(root, REPOS_CONFIG_FILE));
      expect(result.config.root).toBe(".");
      expect(result.config.repos[0].label).toBe("backend");
    }
  });
});

describe("validateReposConfig 合法用例", () => {
  it("最小配置只有 repos → root 缺省 '.'、label 回填为 id", () => {
    const config = expectOk({ repos: [{ id: "backend", path: "backend" }] }, makeRoot());
    expect(config.root).toBe(".");
    expect(config.repos).toEqual([{ id: "backend", path: "backend", label: "backend" }]);
    expect(config.lines).toBeUndefined();
  });

  it("完整配置（DEFAULT_REPOS_JSON 形状）→ 通过且 lines.env 保留", () => {
    const config = expectOk(DEFAULT_REPOS_JSON, makeRoot());
    expect(config.lines?.env).toBe("NONLLIS_LINE");
    expect(config.repos).toHaveLength(2);
    expect(config.repos[0].label).toBe("后端");
    expect(config.lines?.repos).toEqual(DEFAULT_REPOS_JSON.lines.repos.map((r) => ({ ...r })));
  });

  it("root='vendor' + path='backend' → 通过", () => {
    const config = expectOk(
      { root: "vendor", repos: [{ id: "backend", path: "backend" }] },
      makeRoot(),
    );
    expect(config.root).toBe("vendor");
    expect(config.repos[0].path).toBe("backend");
  });

  it("lines.dir 校验期规范化：'./lines/' → 'lines'，'cust/./x/../lines' → 'cust/lines'", () => {
    const raw = (dir: string) => ({
      repos: [{ id: "backend", path: "backend" }],
      lines: { dir, repos: [{ id: "backend", path: "backend" }] },
    });
    expect(expectOk(raw("./lines/"), makeRoot()).lines?.dir).toBe("lines");
    expect(expectOk(raw("cust/./x/../lines"), makeRoot()).lines?.dir).toBe("cust/lines");
  });

  it("未知字段忽略（顶层 / repos[0] / lines）→ 通过且返回对象不含未知键", () => {
    const config = expectOk(
      {
        surprise: "top",
        repos: [{ id: "backend", path: "backend", mystery: 1 }],
        lines: { dir: "lines", env: "NONLLIS_LINE", repos: [{ id: "backend", path: "backend", extra: true }], whatever: 42 },
      },
      makeRoot(),
    );
    expect(config).not.toHaveProperty("surprise");
    expect(config.repos[0]).not.toHaveProperty("mystery");
    expect(config.lines).not.toHaveProperty("whatever");
    expect(config.lines?.repos[0]).not.toHaveProperty("extra");
    expect(config).toEqual({
      root: ".",
      repos: [{ id: "backend", path: "backend", label: "backend" }],
      lines: { dir: "lines", env: "NONLLIS_LINE", repos: [{ id: "backend", path: "backend" }] },
    });
  });
});

describe("validateReposConfig 错误矩阵", () => {
  const root = makeRoot();
  const minimal = { repos: [{ id: "backend", path: "backend" }] };

  // 每行：[说明, 输入, 期望文案子串]
  const cases: [string, unknown, string][] = [
    ["顶层 []", [], "repos.json must be a JSON object"],
    ["顶层 null", null, "repos.json must be a JSON object"],
    ['顶层 "x"', "x", "repos.json must be a JSON object"],
    ["repos 缺失", {}, '"repos" must be a non-empty array'],
    ["repos 空数组", { repos: [] }, '"repos" must be a non-empty array'],
    ["repos 非数组", { repos: "x" }, '"repos" must be a non-empty array'],
    ["id 大写", { repos: [{ id: "Backend", path: "backend" }] }, "repos[0].id must match ^[a-z0-9-]+$"],
    ["id 含 /", { repos: [{ id: "back/end", path: "backend" }] }, "repos[0].id must match ^[a-z0-9-]+$"],
    ["id 空", { repos: [{ id: "", path: "backend" }] }, "repos[0].id must match ^[a-z0-9-]+$"],
    ["id 非字符串", { repos: [{ id: 1, path: "backend" }] }, "repos[0].id must match ^[a-z0-9-]+$"],
    ["id 重复", { repos: [{ id: "backend", path: "backend" }, { id: "backend", path: "other" }] }, 'duplicate repo id "backend"'],
    ["path 缺失", { repos: [{ id: "backend" }] }, "repos[0].path must resolve inside the discipline root"],
    ["path 绝对路径", { repos: [{ id: "backend", path: "/tmp/x" }] }, "repos[0].path must resolve inside the discipline root"],
    ["path 逃逸", { repos: [{ id: "backend", path: "../x" }] }, "repos[0].path must resolve inside the discipline root"],
    ["path 含反斜杠", { repos: [{ id: "backend", path: "back\\end" }] }, "repos[0].path must resolve inside the discipline root"],
    ["root 逃逸", { root: "..", repos: [{ id: "backend", path: "backend" }] }, '"root" must resolve inside the discipline root'],
    ["root 绝对路径", { root: "/tmp", repos: [{ id: "backend", path: "backend" }] }, '"root" must be a non-empty relative path'],
    ["root 含反斜杠", { root: "back\\end", repos: [{ id: "backend", path: "backend" }] }, '"root" must be a non-empty relative path'],
    ["root null", { root: null, repos: [{ id: "backend", path: "backend" }] }, '"root" must be a non-empty relative path'],
    ["lines 非对象", { ...minimal, lines: [] }, '"lines" must be an object'],
    ["lines.dir 缺失", { ...minimal, lines: { repos: [{ id: "backend", path: "backend" }] } }, '"lines.dir" must be a non-empty relative path'],
    ["lines.dir 绝对", { ...minimal, lines: { dir: "/tmp", repos: [{ id: "backend", path: "backend" }] } }, '"lines.dir" must be a non-empty relative path'],
    ["lines.dir 含反斜杠", { ...minimal, lines: { dir: "a\\b", repos: [{ id: "backend", path: "backend" }] } }, '"lines.dir" must be a non-empty relative path'],
    ["lines.dir 逃逸", { ...minimal, lines: { dir: "../lines", repos: [{ id: "backend", path: "backend" }] } }, '"lines.dir" must resolve inside the discipline root'],
    ["lines.repos 缺失", { ...minimal, lines: { dir: "lines" } }, '"lines.repos" must be a non-empty array'],
    ["lines.repos 空数组", { ...minimal, lines: { dir: "lines", repos: [] } }, '"lines.repos" must be a non-empty array'],
    ["lines.repos id 未声明", { ...minimal, lines: { dir: "lines", repos: [{ id: "ghost", path: "backend" }] } }, 'lines.repos[0].id "ghost" is not declared in repos'],
    ["lines.repos path 缺失", { ...minimal, lines: { dir: "lines", repos: [{ id: "backend" }] } }, "lines.repos[0].path must be a non-empty relative path"],
    ["lines.repos path 绝对", { ...minimal, lines: { dir: "lines", repos: [{ id: "backend", path: "/tmp/x" }] } }, "lines.repos[0].path must be a non-empty relative path"],
    ["lines.repos path 含反斜杠", { ...minimal, lines: { dir: "lines", repos: [{ id: "backend", path: "backend\\x" }] } }, "lines.repos[0].path must be a non-empty relative path"],
    ["lines.repos path 逃出线目录", { ...minimal, lines: { dir: "lines", repos: [{ id: "backend", path: "../backend" }] } }, "lines.repos[0].path must resolve inside the line directory"],
  ];

  for (const [name, input, needle] of cases) {
    it(`${name} → 文案含 "${needle}"`, () => {
      expectError(input, root, needle);
    });
  }
});

describe("validateReposConfig 边界", () => {
  it('path: "."（成员仓就是纪律根本身）→ 通过', () => {
    const config = expectOk({ repos: [{ id: "root-repo", path: "." }] }, makeRoot());
    expect(config.repos[0].path).toBe(".");
  });

  it("disciplineRoot 不存在 → 不抛，规则照常生效", () => {
    const ghost = join(makeRoot(), "does-not-exist");
    const config = expectOk({ repos: [{ id: "backend", path: "backend" }] }, ghost);
    expect(config.repos[0].id).toBe("backend");
    expectError({ repos: [{ id: "backend", path: "../x" }] }, ghost, "repos[0].path must resolve inside");
  });
});

it("通过符号链接进入项目时，成员路径和客户线以同一规范根校验", () => {
  const root = makeRoot();
  const link = join(root, "alias");
  symlinkSync(root, link, "junction");
  const fromLink = validateReposConfig(DEFAULT_REPOS_JSON, link);
  expect(fromLink.ok).toBe(true);
  expect(fromLink).toEqual(validateReposConfig(DEFAULT_REPOS_JSON, root));
  expect(validateReposConfig({ ...DEFAULT_REPOS_JSON, root: ".." }, link).ok).toBe(false);
});
