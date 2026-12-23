/**
 * init.ts 的单测（design.md §3.6 / §10）：临时目录里验证骨架创建清单、幂等（二次执行全部 skipped）、
 * AGENTS.md 托管块的四种形态（无文件 / 有块 / 无块 / 块外有内容）。
 */

import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInit, managedBlockContent, type ReposManifestInput } from "../../extensions/nonllis/init.ts";
import { loadReposConfig, validateReposConfig } from "../../extensions/nonllis/repos-config.ts";
import { resolvePolyWorkspace } from "../../extensions/nonllis/workspace.ts";
import { DEFAULT_REPOS_JSON, makePolyrepo } from "../fixtures/polyrepo.ts";

/** 每个用例独立的临时项目根 + 假 package 根（带三份模板）。 */
function makeRoots(): { root: string; packageRoot: string } {
  const root = join(tmpdir(), `nonllis-test-init-${process.pid}-${Math.random().toString(36).slice(2)}`);
  const packageRoot = join(tmpdir(), `nonllis-test-init-pkg-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(packageRoot, "templates"), { recursive: true });
  writeFileSync(
    join(packageRoot, "templates", "spec-index.md"),
    "# Spec Index\n\n## Pre-Development Checklist\n",
    "utf8",
  );
  writeFileSync(
    join(packageRoot, "templates", "workspace-index.md"),
    [
      "# Workspace Index - non",
      "",
      "<!-- @@@auto:current-status -->",
      "- **Active File**: `journal-1.md`",
      "- **Total Sessions**: 0",
      "- **Last Active**: -",
      "<!-- @@@/auto:current-status -->",
      "",
      "<!-- @@@auto:active-documents -->",
      "| File | Lines | Status |",
      "|------|-------|--------|",
      "| `journal-1.md` | ~7 | Active |",
      "<!-- @@@/auto:active-documents -->",
      "",
      "<!-- @@@auto:session-history -->",
      "| # | Date | Title | Commits | Branch |",
      "|---|------|-------|---------|--------|",
      "<!-- @@@/auto:session-history -->",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(packageRoot, "templates", "workspace-journal.md"),
    "# Journal - non (Part 1)\n\n> AI development session journal\n> Started: {{DATE}}\n\n---\n",
    "utf8",
  );
  return { root, packageRoot };
}

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 递归列出目录下所有文件（相对路径，按字典序）。 */
function listFiles(dir: string, base = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base === "" ? entry.name : `${base}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...listFiles(join(dir, entry.name), rel));
    } else {
      out.push(rel);
    }
  }
  return out.sort();
}

describe("runInit", () => {
  it("空目录全量创建清单（骨架文件 + .gitignore + AGENTS.md）", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // created 清单：四个文件 + .gitignore（目录不算）
    expect(result.created.sort()).toEqual([
      ".nonllis/.gitignore",
      ".nonllis/spec/index.md",
      ".nonllis/workspace/non/index.md",
      ".nonllis/workspace/non/journal-1.md",
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.agentsMd).toBe("created");

    // 磁盘上实际文件：目录骨架齐全
    expect(existsSync(join(root, ".nonllis", "tasks"))).toBe(true);
    expect(existsSync(join(root, ".nonllis", "RUNTIME"))).toBe(true);
    expect(listFiles(join(root, ".nonllis")).sort()).toEqual([
      ".gitignore",
      "spec/index.md",
      "workspace/non/index.md",
      "workspace/non/journal-1.md",
    ]);

    // .gitignore 内容固定为 RUNTIME/
    expect(readFileSync(join(root, ".nonllis", ".gitignore"), "utf8")).toBe("RUNTIME/\n");

    // journal-1.md 头部与 Trellis 一致，{{DATE}} 已填充为本地日期
    const journal = readFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    expect(journal).toBe(
      `# Journal - non (Part 1)\n\n> AI development session journal\n> Started: ${new Date().toLocaleDateString("sv-SE")}\n\n---\n`,
    );

    // AGENTS.md 只含标记块
    const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
    expect(agents).toContain("<!-- NONLLIS:START -->");
    expect(agents).toContain("<!-- NONLLIS:END -->");
    expect(agents).toContain("create via nonllis_task before modifying files");
    expect(agents).toContain("when no small-edit exception applies; formal close via nonllis_task close");
    expect(agents.trim().startsWith("<!-- NONLLIS:START -->")).toBe(true);
  });

  it("二次执行：全部 skipped，已有 task 目录与 journal 不被覆盖", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const first = await runInit(root, packageRoot);
    expect(first.ok).toBe(true);

    // 用户在骨架里放了自己的内容：task 目录 + 改过的 journal
    mkdirSync(join(root, ".nonllis", "tasks", "12-10-mine"), { recursive: true });
    writeFileSync(join(root, ".nonllis", "tasks", "12-10-mine", "task.json"), "{}", "utf8");
    writeFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "MY JOURNAL", "utf8");

    const second = await runInit(root, packageRoot);
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    expect(second.created).toEqual([]);
    expect(second.skipped.sort()).toEqual([
      ".nonllis/.gitignore",
      ".nonllis/spec/index.md",
      ".nonllis/workspace/non/index.md",
      ".nonllis/workspace/non/journal-1.md",
    ]);
    // 自己的内容原样保留
    expect(readFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "utf8")).toBe("MY JOURNAL");
    expect(existsSync(join(root, ".nonllis", "tasks", "12-10-mine", "task.json"))).toBe(true);
  });

  it("模板缺失 → ok:false，不写半套骨架", async () => {
    const { root } = makeRoots();
    cleanedDirs.push(root);
    // packageRoot 指向不存在的目录
    const result = await runInit(root, join(tmpdir(), "nonllis-nonexistent-pkg"));
    expect(result.ok).toBe(false);
    // spec/index.md 是第一个待建文件，失败后不应留下半套
    expect(existsSync(join(root, ".nonllis", "spec", "index.md"))).toBe(false);
  });

  it("模板缺失 → ok:false，不写半套骨架（review M6）", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root);
    // 只留前两个模板，第三个缺失：备料阶段就该失败，一个目录/文件都不建
    rmSync(join(packageRoot, "templates", "workspace-journal.md"));
    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("workspace-journal.md");
    // 磁盘上完全没有 .nonllis/（M6：任一模板缺失 → 不创建任何目录/文件）
    expect(existsSync(join(root, ".nonllis"))).toBe(false);
  });

  it(".nonllis 是普通文件 → ok:false 不抛（review：mkdir 不在 try 内会直接抛）", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);
    mkdirSync(root, { recursive: true });
    // .nonllis 被一个普通文件占位，mkdirSync 必然失败
    writeFileSync(join(root, ".nonllis"), "not a dir", "utf8");
    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
  });

  it("AGENTS.md 只有 START 没 END（残缺块）→ 整块替换，只剩一个 START（review M7）", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);
    const intro = "# My Project\n\nintro text.\n\n";
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "AGENTS.md"), `${intro}<!-- NONLLIS:START -->\nold block content\n`, "utf8");

    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(true);
    const after = readFileSync(join(root, "AGENTS.md"), "utf8");
    // intro 保留在前
    expect(after.startsWith(intro)).toBe(true);
    // old block 被替换成标准块
    expect(after).toContain("create via nonllis_task before modifying files");
    expect(after).not.toContain("old block content");
    // 只有一个 START（残缺的旧 START 被整体换掉，没有留下第二个）
    expect(after.split("<!-- NONLLIS:START -->").length - 1).toBe(1);
    expect(after).toContain("<!-- NONLLIS:END -->");
  });

  it("END 在 START 之前（乱序残缺）→ 同样只剩一个合法块（review M7）", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);
    mkdirSync(root, { recursive: true });
    // END 出现在 START 之前：upsertManagedBlock 视为无完整块，从 START 切到文件末尾整体替换
    writeFileSync(
      join(root, "AGENTS.md"),
      "head\n<!-- NONLLIS:END -->\nmiddle\n<!-- NONLLIS:START -->\nbroken block\n",
      "utf8",
    );

    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(true);
    const after = readFileSync(join(root, "AGENTS.md"), "utf8");
    // 只有一个 START（规格：文件中不得出现第二个 START）；孤儿 END 在 START 之前的块外区域，
    // 按「块外内容一字不动」原则保留，不强行清洗
    expect(after.split("<!-- NONLLIS:START -->").length - 1).toBe(1);
    // 头部内容保留，START 之前的原样在
    expect(after.startsWith("head\n")).toBe(true);
    expect(after).not.toContain("broken block");
    // 修复后的块是完整标准块
    expect(after).toContain("<!-- NONLLIS:START -->\n## nonllis");
    // 幂等：再跑一次结果不变
    const again = await runInit(root, packageRoot);
    expect(again.ok).toBe(true);
    expect(readFileSync(join(root, "AGENTS.md"), "utf8")).toBe(after);
  });

  it("AGENTS.md 无 → 创建只含块；已有且含块 → 只换块内", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    // 无文件 → 创建
    const first = await runInit(root, packageRoot);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.agentsMd).toBe("created");
    const afterCreate = readFileSync(join(root, "AGENTS.md"), "utf8");
    expect(afterCreate.trim().startsWith("<!-- NONLLIS:START -->")).toBe(true);

    // 含块 → 替换块内（把块内容改坏再跑，块应被修正）
    const broken = readFileSync(join(root, "AGENTS.md"), "utf8").replace(
      "- Journal: `.nonllis/workspace/non/journal-*.md`.",
      "- Journal: WRONG",
    );
    writeFileSync(join(root, "AGENTS.md"), broken, "utf8");
    const second = await runInit(root, packageRoot);
    expect(second.ok).toBe(true);
    const fixed = readFileSync(join(root, "AGENTS.md"), "utf8");
    expect(fixed).toContain("Journal: `.nonllis/workspace/non/journal-*.md`.");
    expect(fixed).not.toContain("WRONG");
  });

  it("AGENTS.md 已有无块 → 追加块且原内容不变；块外有内容 → 块外一字不动", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const original = "# My Project\n\nCustom rules here.\n";
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "AGENTS.md"), original, "utf8");

    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agentsMd).toBe("updated");

    const updated = readFileSync(join(root, "AGENTS.md"), "utf8");
    // 原文一字不动地在开头
    expect(updated.startsWith(original)).toBe(true);
    // 块追加在末尾
    expect(updated).toContain("<!-- NONLLIS:START -->");
    expect(updated).toContain("## nonllis");
    expect(updated.indexOf("# My Project")).toBeLessThan(updated.indexOf("<!-- NONLLIS:START -->"));

    // 再跑一次：块原位更新，块外依然一字不动（对比"原文 + 块"形态稳定）
    const again = await runInit(root, packageRoot);
    expect(again.ok).toBe(true);
    const stable = readFileSync(join(root, "AGENTS.md"), "utf8");
    expect(stable).toBe(updated);
  });

  it("旧受管块刷新为小改免任务与 close 说明，保留块外内容与任务数据", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);
    const outsideBefore = "# Project rules\n\nKeep this.\n\n";
    const outsideAfter = "\n\nTail stays.\n";
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "AGENTS.md"),
      `${outsideBefore}<!-- NONLLIS:START -->\n## nonllis\n- Tasks: \`.nonllis/tasks/<name>/\` — create via nonllis_task before modifying files.\n<!-- NONLLIS:END -->${outsideAfter}`,
      "utf8",
    );
    mkdirSync(join(root, ".nonllis", "tasks", "12-10-mine"), { recursive: true });
    writeFileSync(join(root, ".nonllis", "tasks", "12-10-mine", "task.json"), "{\"keep\":true}", "utf8");

    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(true);
    const after = readFileSync(join(root, "AGENTS.md"), "utf8");
    expect(after.startsWith(outsideBefore)).toBe(true);
    expect(after.endsWith(outsideAfter)).toBe(true);
    expect(after).toContain("when no small-edit exception applies; formal close via nonllis_task close");
    expect(after).not.toContain("- Tasks: `.nonllis/tasks/<name>/` — create via nonllis_task before modifying files.\n");
    expect(readFileSync(join(root, ".nonllis", "tasks", "12-10-mine", "task.json"), "utf8")).toBe("{\"keep\":true}");
  });
});

// ---------------------------------------------------------------------------
// polyrepo：repos 参数（任务 12-11-polyrepo-p2-init，design.md §6）
// ---------------------------------------------------------------------------

// 夹具要跑真 git（init / worktree add），无 git 环境整体跳过，与 workspace.test.ts 同款守卫。
const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;

/** 单仓模式下的标准块（runInit(undefined) 创建 AGENTS.md 后读回的内容，零退化护栏的期望值）。 */
function readAgentsBlock(root: string): string {
  return readFileSync(join(root, "AGENTS.md"), "utf8");
}

describe("polyrepo：repos 参数", () => {
  /** 独立临时目录（夹具要求已 realpath），登记到全局 afterEach 清理队列。 */
  function makeTmp(): string {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "nonllis-test-init-poly-")));
    cleanedDirs.push(dir);
    return dir;
  }

  // 与 test/fixtures/polyrepo.ts 的 DEFAULT_REPOS_JSON 同形的 init 参数（manifest 的生成源头）。
  // 显式标 ReposManifestInput：不用 as const，避免 readonly 数组赋给可变数组参数的类型摩擦。
  const REPOS_INPUT: ReposManifestInput = {
    repos: [
      { id: "backend", path: "backend", label: "后端" },
      { id: "frontend", path: "frontend", label: "前端" },
    ],
    lines: { dir: "lines", env: "NONLLIS_LINE" },
  };

  it("完整 repos + lines → 生成规范化 manifest（root '.'、label 保留、lines 三键齐全、lines.repos 两条）", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const result = await runInit(root, packageRoot, { repos: { ...REPOS_INPUT, lines: { ...REPOS_INPUT.lines } } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.created).toContain(".nonllis/repos.json");

    // init 参数里没有 root（manifest 的 root 缺省 "."，规范化后补齐）；盘上内容 =
    // validateReposConfig 的规范化 config（键序即其实现），不是用户原始参数
    const expected = {
      root: ".",
      repos: [
        { id: "backend", path: "backend", label: "后端" },
        { id: "frontend", path: "frontend", label: "前端" },
      ],
      lines: {
        dir: "lines",
        env: "NONLLIS_LINE",
        repos: [
          { id: "backend", path: "backend" },
          { id: "frontend", path: "frontend" },
        ],
      },
    };
    expect(readFileSync(join(root, ".nonllis", "repos.json"), "utf8")).toBe(`${JSON.stringify(expected, null, 2)}\n`);
  });

  it("lines 省略 → manifest 无 lines 键（多仓但无线）", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const result = await runInit(root, packageRoot, { repos: { repos: [{ id: "backend", path: "backend" }] } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const manifest = JSON.parse(readFileSync(join(root, ".nonllis", "repos.json"), "utf8")) as Record<string, unknown>;
    expect(manifest).toEqual({
      root: ".",
      repos: [{ id: "backend", path: "backend", label: "backend" }],
    });
    expect(manifest.lines).toBeUndefined();
  });

  it("lines 只传 {} → dir 补 'lines'、repos 补全部成员仓且 path 回填", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const result = await runInit(root, packageRoot, {
      repos: { repos: REPOS_INPUT.repos.map((r) => ({ ...r })), lines: {} },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // lines.repos 缺省 = 全部成员仓（init 是生成器，缺省全在线内是样本结构的常态）；
    // path 省略回填为同 id 成员仓的 path；lines.dir 缺省 "lines"；env 省略 → 不生成键。
    const manifest = JSON.parse(readFileSync(join(root, ".nonllis", "repos.json"), "utf8")) as Record<string, unknown>;
    expect(manifest).toEqual({
      root: ".",
      repos: [
        { id: "backend", path: "backend", label: "后端" },
        { id: "frontend", path: "frontend", label: "前端" },
      ],
      lines: {
        dir: "lines",
        repos: [
          { id: "backend", path: "backend" },
          { id: "frontend", path: "frontend" },
        ],
      },
    });
  });

  it("非法参数（id 大写 / lines.repos 引用未声明 id）→ ok:false 透传文案且零写盘", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    // id 大写：文案与 repos-config.test.ts 的错误矩阵逐字一致（校验复用，不另写一套）
    const badId = await runInit(root, packageRoot, { repos: { repos: [{ id: "Backend", path: "backend" }] } });
    expect(badId).toEqual({ ok: false, error: "repos.json: repos[0].id must match ^[a-z0-9-]+$" });

    // lines.repos 引用未声明 id：同理透传
    const badRef = await runInit(root, packageRoot, {
      repos: { repos: [{ id: "backend", path: "backend" }], lines: { repos: [{ id: "frontend" }] } },
    });
    expect(badRef).toEqual({
      ok: false,
      error: 'repos.json: lines.repos[0].id "frontend" is not declared in repos',
    });

    // 零写盘（M6 同门）：.nonllis/ 目录和 AGENTS.md 都不存在，一个字节都没动
    expect(existsSync(join(root, ".nonllis"))).toBe(false);
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
  });

  it("幂等：repos.json 已存在 → 列入 skipped 不覆盖，文件字节不变", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const first = await runInit(root, packageRoot, { repos: { ...REPOS_INPUT, lines: { ...REPOS_INPUT.lines } } });
    expect(first.ok).toBe(true);
    const before = readFileSync(join(root, ".nonllis", "repos.json"), "utf8");

    // 第二次跑：repos.json 已存在 → skipped（与 init 既有「不覆盖」原则一致，
    // 用户手改过的 manifest 不被工具静默重置）
    const second = await runInit(root, packageRoot, { repos: { ...REPOS_INPUT, lines: { ...REPOS_INPUT.lines } } });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.created).toEqual([]);
    expect(second.skipped).toContain(".nonllis/repos.json");
    expect(readFileSync(join(root, ".nonllis", "repos.json"), "utf8")).toBe(before);
  });

  it("不传 repos → 不创建 repos.json，AGENTS.md 块与既有单仓用例字节一致", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    const result = await runInit(root, packageRoot);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.created).not.toContain(".nonllis/repos.json");
    expect(existsSync(join(root, ".nonllis", "repos.json"))).toBe(false);

    // 零退化护栏：与既有单仓用例（空目录全量创建）的 AGENTS.md 期望字符串逐字节一致。
    // 这里读回是「块 + 尾换行」，与既有用例断言的 trim 后形态等价，这里用整文件字节断言。
    expect(readAgentsBlock(root)).toBe(`${managedBlockContent()}\n`);
  });

  it(
    "夹具端到端：init 生成 manifest 后 loadReposConfig 读回 ok:true，线检出解析 line hy / 两仓",
    { skip: !GIT_AVAILABLE },
    async () => {
      // 假包根（含三份模板）：夹具只搭 git 结构不搭模板，init 的骨架模板仍要由 makeRoots 提供
      const { packageRoot } = makeRoots();
      const fx = makePolyrepo(makeTmp(), { withReposJson: false });

      const result = await runInit(fx.platform, packageRoot, { repos: { ...REPOS_INPUT, lines: { ...REPOS_INPUT.lines } } });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.created).toContain(".nonllis/repos.json");

      // init 生成物与手写 manifest（经 validateReposConfig）完全等价——两条入口同一张盘上契约
      const fromInit = loadReposConfig(fx.platform);
      expect(fromInit.ok).toBe(true);
      const handwritten = validateReposConfig(DEFAULT_REPOS_JSON, fx.platform);
      expect(handwritten.ok).toBe(true);
      if (fromInit.ok && handwritten.ok) expect(fromInit.config).toEqual(handwritten.config);

      // 线检出下解析：cwd 推断出线 hy，成员仓视图两仓都指向线内检出
      const ws = await resolvePolyWorkspace(fx.exec, fx.platform, fx.lineRepo("hy", "backend"), "s1", {});
      expect(ws.line).toBe("hy");
      expect(ws.repos).toHaveLength(2);
    },
  );

  // F1 回归（12-11-polyrepo-p2-init 缺陷修正）：块与盘上 manifest 同源——无参重跑读盘上
  // repos.json 的形态，不能把已有 polyrepo 块降级回单仓块。
  it("无参重跑：已有 polyrepo 块按盘上 manifest 重写，- Repos: 行保留且 repos.json 不动", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    // 第一次：显式传 2 仓 + lines，写入 manifest 与 polyrepo 块
    const first = await runInit(root, packageRoot, { repos: { ...REPOS_INPUT, lines: { ...REPOS_INPUT.lines } } });
    expect(first.ok).toBe(true);
    const manifestBefore = readFileSync(join(root, ".nonllis", "repos.json"), "utf8");

    // 第二次：模型照 prompt 无参调用（幂等重跑）。修复前的行为是把块换成单仓形态，
    // `- Repos:` 行消失；修复后块按盘上 manifest 重写，行仍在。
    const second = await runInit(root, packageRoot);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(readAgentsBlock(root)).toContain(
      "- Repos: .nonllis/repos.json — 2 repo(s); line from cwd under lines/ or NONLLIS_LINE.",
    );
    // manifest 没传 repos 参数 → 不进 pending，既不在 created 也不在 skipped，字节不变
    expect(second.created).toEqual([]);
    expect(second.skipped).not.toContain(".nonllis/repos.json");
    expect(readFileSync(join(root, ".nonllis", "repos.json"), "utf8")).toBe(manifestBefore);
  });

  it("无参重跑：盘上 manifest 非法 → 块回单仓形态，坏掉的 repos.json 不被覆盖也不被删", async () => {
    const { root, packageRoot } = makeRoots();
    cleanedDirs.push(root, packageRoot);

    // 先 2 仓 init，再手动把 manifest 改坏（模拟用户手改出非法 JSON）
    const first = await runInit(root, packageRoot, { repos: { ...REPOS_INPUT, lines: { ...REPOS_INPUT.lines } } });
    expect(first.ok).toBe(true);
    const broken = "{ this is not json";
    writeFileSync(join(root, ".nonllis", "repos.json"), broken, "utf8");

    // 无参重跑：loadReposConfig 读盘失败（非法）→ 与注入侧同口径降级为单仓块；
    // 同时零写盘原则不因降级而破例：坏文件原样保留，等用户修或删，不静默重置。
    const second = await runInit(root, packageRoot);
    expect(second.ok).toBe(true);
    expect(readAgentsBlock(root)).toContain("## nonllis");
    expect(readAgentsBlock(root)).not.toContain("- Repos:");
    expect(readFileSync(join(root, ".nonllis", "repos.json"), "utf8")).toBe(broken);
  });
});
