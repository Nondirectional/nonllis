/**
 * spec-routing.ts 的单测：front matter 解析、applies-to 匹配（相等 / 目录前缀 / glob）、
 * porcelain 解析、真 git 下改动文件采集（status ∪ 分支 diff）与路由。
 */

import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appliesToMatches,
  collectChangedFiles,
  explainSpecs,
  inSpecLayer,
  formatSpecList,
  loadSpecMetas,
  parseFrontMatter,
  parsePorcelainPaths,
  resolveBase,
  routeSpecs,
  type SpecMeta,
} from "../../extensions/nonllis/spec-routing.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";
import { plannedPaths, specReasons } from "../../extensions/nonllis/spec-advice.ts";

const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

function tmp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-specrt-")));
  cleanedDirs.push(dir);
  return dir;
}

const exec: ExecFn = async (command, args, opts) => {
  try {
    const stdout = execFileSync(command, args, { cwd: opts?.cwd, encoding: "utf8", timeout: opts?.timeout, stdio: ["ignore", "pipe", "pipe"] });
    return { stdout, stderr: "", code: 0, killed: false };
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return { stdout: String(err.stdout ?? ""), stderr: String(err.stderr ?? ""), code: typeof err.status === "number" ? err.status : 1, killed: false };
  }
};

const META: SpecMeta[] = [
  { file: "worktree.md", appliesTo: ["extensions/nonllis/worktree.ts", "extensions/nonllis/pointers.ts"], readWhen: "x" },
  { file: "frontend/index.md", appliesTo: ["frontend/src"], readWhen: "x" },
  { file: "glob.md", appliesTo: ["extensions/nonllis/*.ts", "docs/**/*.md"], readWhen: "x" },
];

describe("parseFrontMatter", () => {
  it("列表 / 标量 / 结束分隔符独占一行", () => {
    expect(parseFrontMatter("---\napplies-to:\n  - a\n  - b\nread-when: r\nmax-lines: 3\n---\n# x\n")).toEqual({
      "applies-to": ["a", "b"],
      "read-when": "r",
      "max-lines": "3",
    });
    expect(parseFrontMatter("---\nmax-lines: 3---\n")).toBeNull();
    expect(parseFrontMatter("no front matter")).toBeNull();
  });
});

describe("loadSpecMetas", () => {
  it("递归读 spec，跳过根 index.md 与缺字段的文件；子目录 index.md 是层路由节点，照常参与", () => {
    const root = tmp();
    mkdirSync(join(root, "backend"), { recursive: true });
    writeFileSync(join(root, "index.md"), "---\napplies-to:\n  - x\nread-when: r\n---\n", "utf8");
    writeFileSync(join(root, "backend", "index.md"), "---\napplies-to:\n  - backend/src\nread-when: r\n---\n", "utf8");
    writeFileSync(join(root, "backend", "db.md"), "---\napplies-to:\n  - backend/db\nread-when: r\n---\n", "utf8");
    writeFileSync(join(root, "broken.md"), "---\nmax-lines: 3\n---\n", "utf8");
    expect(loadSpecMetas(root)).toEqual([
      { file: "backend/db.md", appliesTo: ["backend/db"], readWhen: "r" },
      { file: "backend/index.md", appliesTo: ["backend/src"], readWhen: "r" },
    ]);
  });
});

describe("inSpecLayer（polyrepo 分层）", () => {
  it("单仓全收；有线只收 shared 与本线；未定线只收 shared", () => {
    const files = ["worktree.md", "shared/backend/index.md", "lines/yt/index.md", "lines/yt/dms.md", "lines/hy/x.md", "lines/index.md"];
    expect(files.filter((f) => inSpecLayer(f, undefined))).toEqual(files);
    expect(files.filter((f) => inSpecLayer(f, "yt"))).toEqual(["worktree.md", "shared/backend/index.md", "lines/yt/index.md", "lines/yt/dms.md"]);
    expect(files.filter((f) => inSpecLayer(f, null))).toEqual(["worktree.md", "shared/backend/index.md"]);
  });

  it("loadSpecMetas 按 line 过滤", () => {
    const root = tmp();
    for (const dir of ["shared", "lines/yt", "lines/hy"]) {
      mkdirSync(join(root, dir), { recursive: true });
    }
    writeFileSync(join(root, "shared", "a.md"), "---\napplies-to:\n  - x\nread-when: r\n---\n", "utf8");
    writeFileSync(join(root, "lines", "yt", "b.md"), "---\napplies-to:\n  - x\nread-when: r\n---\n", "utf8");
    writeFileSync(join(root, "lines", "hy", "c.md"), "---\napplies-to:\n  - x\nread-when: r\n---\n", "utf8");
    expect(loadSpecMetas(root).map((m) => m.file)).toEqual(["lines/hy/c.md", "lines/yt/b.md", "shared/a.md"]);
    expect(loadSpecMetas(root, "yt").map((m) => m.file)).toEqual(["lines/yt/b.md", "shared/a.md"]);
    expect(loadSpecMetas(root, null).map((m) => m.file)).toEqual(["shared/a.md"]);
  });
});

describe("appliesToMatches", () => {
  it("相等 / 目录前缀命中，兄弟前缀不命中", () => {
    expect(appliesToMatches("extensions/nonllis/worktree.ts", "extensions/nonllis/worktree.ts")).toBe(true);
    expect(appliesToMatches("frontend/src", "frontend/src/a.tsx")).toBe(true);
    expect(appliesToMatches("frontend/src", "frontend/srcx/a.tsx")).toBe(false);
  });

  it("glob：* 不跨目录，** 跨目录，点号转义", () => {
    expect(appliesToMatches("extensions/nonllis/*.ts", "extensions/nonllis/git.ts")).toBe(true);
    expect(appliesToMatches("extensions/nonllis/*.ts", "extensions/nonllis/x/git.ts")).toBe(false);
    expect(appliesToMatches("docs/**/*.md", "docs/design.md")).toBe(true);
    expect(appliesToMatches("docs/**/*.md", "docs/a/b/c.md")).toBe(true);
    expect(appliesToMatches("docs/**/*.md", "docs/x.ts")).toBe(false);
  });
});

describe("parsePorcelainPaths", () => {
  it("各状态列、rename 取新路径、引号与转义", () => {
    const out = parsePorcelainPaths([
      " M a.ts",
      "?? b/",
      "A  c.ts",
      "R  old -> new",
      'rm "q\\"uote.ts"',
      "MM d.ts",
      "",
    ].join("\n"));
    expect(out).toEqual(["a.ts", "b/", "c.ts", "new", 'q"uote.ts', "d.ts"]);
  });
});

describe("routeSpecs / formatSpecList", () => {
  it("命中去重排序；零命中为空；超出上限折叠", () => {
    expect(routeSpecs(META, ["extensions/nonllis/worktree.ts", "frontend/src/x.ts", "docs/a/b.md"])).toEqual([
      "frontend/index.md",
      "glob.md",
      "worktree.md",
    ]);
    expect(routeSpecs(META, ["README.md"])).toEqual([]);
    expect(formatSpecList([])).toBeNull();
    expect(formatSpecList(["a.md"])).toBe("a.md");
    const many = Array.from({ length: 8 }, (_, i) => `s${i}.md`);
    expect(formatSpecList(many)).toBe("s0.md, s1.md, s2.md, s3.md, s4.md, s5.md, +2 more");
  });
});

describe.skipIf(!GIT_AVAILABLE)("collectChangedFiles（真 git）", () => {
  it("status ∪ 分支相对 base 的 diff；无 base 时只取 status；前缀版本同时产出", async () => {
    const root = tmp();
    const run = (args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    run(["init", "-q", "-b", "main"]);
    run(["config", "user.email", "t@e"]);
    run(["config", "user.name", "t"]);
    writeFileSync(join(root, "base.txt"), "x", "utf8");
    run(["add", "-A"]);
    run(["commit", "-q", "-m", "init"]);
    run(["checkout", "-q", "-b", "feat/x"]);
    writeFileSync(join(root, "committed.ts"), "x", "utf8");
    run(["add", "-A"]);
    run(["commit", "-q", "-m", "feat"]);
    writeFileSync(join(root, "untracked.ts"), "x", "utf8");
    writeFileSync(join(root, "base.txt"), "y", "utf8");

    const result = await collectChangedFiles(exec, [{ root, prefix: "backend", bases: ["main"] }]);
    expect(result.roots[0]).toMatchObject({ base: "main", status: 2, diff: 1 });
    expect(result.paths).toEqual([
      "backend.txt",
      "backend/base.txt",
      "backend/committed.ts",
      "backend/untracked.ts",
      "base.txt",
      "committed.ts",
      "untracked.ts",
    ].filter((p) => p !== "backend.txt"));

    const noBase = await collectChangedFiles(exec, [{ root, bases: ["nope"] }]);
    expect(noBase.roots[0]).toMatchObject({ base: null, diff: 0 });
    expect(noBase.paths).not.toContain("committed.ts");
    expect(await resolveBase(exec, root, ["nope", "master", "main"])).toBe("main");
    run(["branch", "master-extra"]);
    run(["update-ref", "refs/remotes/origin/main", "refs/heads/main"]);
    run(["tag", "main"]);
    expect(await resolveBase(exec, root, ["master", "m*", "origin/main", "main"])).toBe("origin/main");
    const queries: string[] = [];
    const checked = await collectChangedFiles(async (command, args, opts) => {
      queries.push(args[0]);
      return exec(command, args, opts);
    }, [{ root, bases: ["master", "main"] }]);
    expect(checked.paths).toContain("committed.ts");
    expect(queries).toEqual(["rev-parse", "status", "diff"]);
  });

  it("非 git 目录降级为空", async () => {
    const root = tmp();
    const result = await collectChangedFiles(exec, [{ root, bases: ["main"] }]);
    expect(result.paths).toEqual([]);
    expect(result.roots[0]).toMatchObject({ base: null, status: 0, diff: 0 });
  });
});

it("零分隔的改名记录只取目标，箭头、换行和实际 Unicode 路径不再拆分", () => {
  expect(parsePorcelainPaths("R  目标 -> 文件.ts\0原文件.ts\0?? x\ny\0 M 中文.ts\0"))
    .toEqual(["目标 -> 文件.ts", "x\ny", "中文.ts"]);
});

it.skipIf(!GIT_AVAILABLE)("未跟踪、已暂存和分支差异保留相同的非 ASCII 文件名", async () => {
  const root = tmp();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "-qb", "main");
  const commit = () => git("-c", "user.name=fixture", "-c", "user.email=t@example.invalid", "commit", "-qm", "test", "--allow-empty");
  commit();
  git("switch", "-qc", "topic");
  const name = "新 -> 文件.ts";
  writeFileSync(join(root, name), "test");
  const read = () => collectChangedFiles(exec, [{ root, bases: ["main"] }]);
  expect((await read()).paths).toEqual([name]);
  git("add", "--", name);
  expect((await read()).paths).toEqual([name]);
  commit();
  expect((await read()).paths).toEqual([name]);
});

it("只认 PRD 的显式路径小节，跳过代码块、正文和非法项，支持目录与换行格式", () => {
  const prd = [
    "# title", "~~~text", "## Planned Paths", "- `wrong`", "~~~", "## Requirements", "- `other`",
    "## 计划路径", "- `./docs/`", "- `docs`", "- `app/测试.ts`", "- `../bad`", "- `.git/index`", "- `a` plus",
    "````md", "```", "- `ignore`", "````", "### Scope", "- `other`",
  ].join("\r\n");
  expect(plannedPaths(prd)).toEqual({ paths: ["app/测试.ts", "docs"], skipped: 3 });
  expect(plannedPaths("## Plan\n- `src/x`")).toEqual({ paths: [], skipped: 0 });
  expect(appliesToMatches("docs/", "docs/x.txt")).toBe(true);
  expect(appliesToMatches("docs/", "docs2/x.txt")).toBe(false);
});

it("同一规范只显示一次，明细保留所有不同规则，自动摘要只取六项首条依据", () => {
  const metas = Array.from({ length: 8 }, (_, n) => ({
    file: (7 - n) + ".md", appliesTo: ["src", "src", "src/**/*.ts"], readWhen: "x",
  }));
  const paths = [{ path: "src/one.ts", source: "both" as const }];
  const matches = explainSpecs(metas, paths);
  expect(matches.map(m => m.file)).toEqual(metas.map(m => m.file).sort());
  expect(specReasons(matches)).toBe(new Array(6).fill("both/directory").join(", "));
  expect(matches.every(m => m.hits.length === 1)).toBe(true);
  const all = explainSpecs(metas, paths, true);
  expect(all[0].hits.map(h => h.rule)).toEqual(["src", "src/**/*.ts"]);
  expect(specReasons(explainSpecs(metas, [{ ...paths[0], source: "changed" }]))).toBeUndefined();
});
