/**
 * init.ts 的单测（design.md §3.6 / §10）：临时目录里验证骨架创建清单、幂等（二次执行全部 skipped）、
 * AGENTS.md 托管块的四种形态（无文件 / 有块 / 无块 / 块外有内容）。
 */

import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInit } from "../../extensions/nonllis/init.ts";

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
});
