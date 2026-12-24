/**
 * journal.ts 的单测（design.md §4 / §10）：首条写入与 index 三区块、session 号递增与最新在上、
 * commit 证据失败不写盘、可选节、2000 行轮转、index 损坏回退、与 readJournalInfo 的跨模块一致性。
 * exec 全部用假函数注入，不碰真 git。
 */

import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runJournal as runJournalRaw, parseJournalArgs, prepareJournal } from "../../extensions/nonllis/journal.ts";
import { readJournalInfo } from "../../extensions/nonllis/context.ts";
import { canonicalPath, fallbackWorkspace, repoViewsFor, type Workspace } from "../../extensions/nonllis/workspace.ts";
import { loadReposConfig } from "../../extensions/nonllis/repos-config.ts";
import { makePolyrepo } from "../fixtures/polyrepo.ts";
import { spawnSync } from "node:child_process";
import type { ExecFn } from "../../extensions/nonllis/git.ts";

/** 单仓测试的工作区视图（sessionKey 固定，非 worktree）。 */
function wsFor(root: string) {
  return fallbackWorkspace(root, "test");
}

/** 既有用例以「单根」调用；worktree 场景在专门的用例里直接传 Workspace。 */
async function runJournal(
  params: Parameters<typeof runJournalRaw>[0],
  root: string,
  exec: ExecFn,
) {
  return runJournalRaw(params, wsFor(root), exec);
}

/** 每个用例独立的临时项目根（预置 init 骨架：workspace + journal-1.md + index.md）。 */
function makeRoot(): { root: string } {
  const root = join(tmpdir(), `nonllis-test-journal-${process.pid}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(join(root, ".nonllis", "workspace", "non"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "tasks"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "RUNTIME"), { recursive: true });
  writeFileSync(
    join(root, ".nonllis", "workspace", "non", "journal-1.md"),
    // 与 Trellis init 落盘形态一致：尾随 `---\n` + 一个空行（共 7 行）
    "# Journal - non (Part 1)\n\n> AI development session journal\n> Started: 2026-12-10\n\n---\n\n",
    "utf8",
  );
  writeFileSync(
    join(root, ".nonllis", "workspace", "non", "index.md"),
    [
      "# Workspace Index - non",
      "",
      "> Journal tracking for AI development sessions.",
      "",
      "---",
      "",
      "## Current Status",
      "",
      "<!-- @@@auto:current-status -->",
      "- **Active File**: `journal-1.md`",
      "- **Total Sessions**: 0",
      "- **Last Active**: -",
      "<!-- @@@/auto:current-status -->",
      "",
      "---",
      "",
      "## Active Documents",
      "",
      "<!-- @@@auto:active-documents -->",
      "| File | Lines | Status |",
      "|------|-------|--------|",
      "| `journal-1.md` | ~7 | Active |",
      "<!-- @@@/auto:active-documents -->",
      "",
      "---",
      "",
      "## Session History",
      "",
      "<!-- @@@auto:session-history -->",
      "| # | Date | Title | Commits | Branch |",
      "|---|------|-------|---------|--------|",
      "<!-- @@@/auto:session-history -->",
      "",
      "---",
      "",
      "## Notes",
      "",
      "- Sessions are appended to journal files",
      "",
    ].join("\n"),
    "utf8",
  );
  return { root };
}

const cleanedDirs: string[] = [];

/** 造一个任务目录（含 task.json），status/branch 可指定；archived 传月份字符串则放进 tasks/archive/<月份>/。 */
function makeTask(
  root: string,
  name: string,
  opts: { status?: string; branch?: string | null; archived?: string } = {},
): void {
  const dir =
    opts.archived !== undefined
      ? join(root, ".nonllis", "tasks", "archive", opts.archived, name)
      : join(root, ".nonllis", "tasks", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "task.json"),
    JSON.stringify({
      name,
      title: "演示",
      status: opts.status ?? "in_progress",
      created_at: "2026-01-01",
      completed_at: null,
      branch: opts.branch === undefined ? null : opts.branch,
      parent: null,
      notes: "",
    }) + "\n",
    "utf8",
  );
}
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

/** 假 exec：非 git 仓库语义（git 命令一律 code 128）。 */
const notGitExec: ExecFn = async () => ({ stdout: "", stderr: "not a repo", code: 128, killed: false });

/** 假 exec：只回答 git show（oid → subject 映射表，缺的 oid 一律 code 128 解析失败）；
 *  其他 git 命令（含 rev-parse）都失败 —— 模拟非 git 仓库，Branch 行应省略。 */
function gitExecWithSubjects(subjects: Record<string, string>): ExecFn {
  return async (_cmd, args) => {
    if (args[0] === "show") {
      const oid = args[3] ?? "";
      const subject = subjects[oid];
      if (subject === undefined) {
        return { stdout: "", stderr: "unknown revision", code: 128, killed: false };
      }
      return { stdout: `${subject}\n`, stderr: "", code: 0, killed: false };
    }
    return { stdout: "", stderr: "not a repo", code: 128, killed: false };
  };
}

function ws(root: string, ...parts: string[]): string {
  return join(root, ".nonllis", "workspace", "non", ...parts);
}

/** 从 index.md 里抠出某个 @@@auto 区块的行。 */
function indexBlock(indexText: string, name: string): string[] {
  const m = new RegExp(`<!-- @@@auto:${name} -->([\\s\\S]*?)<!-- @@@/auto:${name} -->`).exec(indexText);
  if (m === null) throw new Error(`block ${name} not found`);
  return m[1].split("\n").filter((l) => l.trim() !== "");
}

describe("runJournal 基本写入", () => {
  it("固定 normal 样例保留全长提交、验证、自检和派发统计", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const task = "12-24-search-empty";
    const oid = "a".repeat(40);
    makeTask(root, task, { branch: "main" });
    const result = await prepareJournal({
      title: "统一搜索空结果提示", task, commits: oid,
      summary: "两处搜索空状态已统一，查询逻辑不变。",
      tests: ["npm test 通过"], decisions: ["dispatch: worker=0 reviewer=0"],
    }, wsFor(root), gitExecWithSubjects({ [oid]: "fix: 统一搜索空结果提示" }), "2026-12-24",
    { kind: "self", conclusion: "逐行核对提示和回归测试，自检通过。" });
    if (!result.ok) throw Error(result.error);
    const { before, after } = result.writes[0];
    const entry = after.slice(before!.length).trim();
    expect(entry.split("\n")).toEqual([
      "## Session 1: 统一搜索空结果提示",
      "<!-- nonllis:session 1 -->",
      "",
      "- **Date**: 2026-12-24 · **Task**: 12-24-search-empty · **Branch**: `main`",
      "- 摘要　两处搜索空状态已统一，查询逻辑不变。",
      `- 提交　\`${oid}\` fix: 统一搜索空结果提示`,
      "- 验证　npm test 通过",
      "- 复核　self review: 逐行核对提示和回归测试，自检通过。",
      "- 记录　dispatch: worker=0 reviewer=0",
    ]);
  });

  it("手动多行内容不会新增会话或凭空生成成功证据", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const extra = "\n## Session 999: 备注";
    const result = await runJournal({
      title: "规划" + extra, summary: "继续" + extra, tests: ["验证未运行" + extra],
      decisions: ["self review: 这是备注", "  "], next: ["继续" + extra],
    }, root, notGitExec);
    expect(result.ok).toBe(true);
    const text = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(text).toContain("规划记录（无提交）");
    expect(text).toContain("验证未运行\n    ## Session 999: 备注");
    expect(text).not.toMatch(/Completed|\[OK\]|- 复核|^- 记录　 +$/m);
    expect(readJournalInfo(root)?.sessions).toBe(1);
    const next = await runJournal({ title: "下次", summary: "继续" }, root, notGitExec);
    expect(next).toMatchObject({ ok: true, session: 2 });
  });

  it.each([2000, 2001])("旧日志追加短条目达到 %i 行时按实际长度轮转", async total => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const path = ws(root, "journal-1.md");
    const params = { title: "短日志", summary: "计划" };
    const old = "## Session 5: 旧条目\n<!-- nonllis:session 5 -->\n\n### Summary\n\n保留原文\n";
    writeFileSync(path, old);
    const plan = await prepareJournal(params, wsFor(root), notGitExec);
    if (!plan.ok) throw Error(plan.error);
    const padded = old + "填充\n".repeat(total - plan.writes[0].after.trimEnd().split("\n").length);
    writeFileSync(path, padded);
    const rotated = total > 2000;
    const file = rotated ? "journal-2.md" : "journal-1.md";
    const result = await runJournal(params, root, notGitExec);
    expect(result).toMatchObject({ ok: true, session: 6, file: ".nonllis/workspace/non/" + file });
    const first = readFileSync(path, "utf8");
    expect(first.slice(0, padded.length)).toBe(padded);
    if (rotated) expect(first).toBe(padded);
    else expect(readJournalInfo(root)?.lines).toBe(2000);
    expect(readJournalInfo(root)?.sessions).toBe(rotated ? 1 : 2);
    const index = readFileSync(ws(root, "index.md"), "utf8");
    expect(indexBlock(index, "current-status")[0]).toContain(file);
    expect(indexBlock(index, "active-documents")[2]).toContain(file);
    expect(indexBlock(index, "session-history")[2]).toContain("| 6 |");
  });

  it("首条：Session 1、条目正文、index 三区块全部更新", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    const result = await runJournal(
      { title: "冒烟任务", summary: "第一笔", commits: "abc1234", tests: ["vitest 全绿"], next: ["部署"] },
      root,
      gitExecWithSubjects({ abc1234: "feat: add login" }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.session).toBe(1);
    expect(result.file).toBe(".nonllis/workspace/non/journal-1.md");

    const journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    // 头部与条目间距：`---` 后三个空行（模板尾 `---\n\n` + 条目前 `\n\n`），与 Trellis 落盘形态一致
    expect(journal).toContain("---\n\n\n\n## Session 1: 冒烟任务\n");
    expect(journal).toContain("<!-- nonllis:session 1 -->");
    expect(journal).toContain("**Date**: ");
    expect(journal).toContain("**Task**: 冒烟任务"); // 无 active 指针 → 用 title
    expect(journal).not.toContain("**Branch**:"); // 非 git → 省略 Branch 行（design §9）
    expect(journal).toContain("- 摘要　第一笔");
    expect(journal).toContain("- 提交　`abc1234` feat: add login");
    expect(journal).toContain("- 验证　vitest 全绿");
    expect(journal).toContain("- 待办　部署");
    expect(journal).not.toMatch(/Completed|\[OK\]|复核/);
    // 未提供 decisions → 该节省略
    expect(journal).not.toContain("- 记录　");

    // index 三区块
    const today = new Date().toLocaleDateString("sv-SE");
    const index = readFileSync(ws(root, "index.md"), "utf8");
    const status = indexBlock(index, "current-status");
    expect(status).toEqual([
      "- **Active File**: `journal-1.md`",
      "- **Total Sessions**: 1",
      `- **Last Active**: ${today}`,
    ]);
    const docs = indexBlock(index, "active-documents");
    expect(docs).toEqual([
      "| File | Lines | Status |",
      "|------|-------|--------|",
      expect.stringMatching(/^\| `journal-1\.md` \| ~\d+ \| Active \|$/),
    ]);
    // 行数以追加后的内容为准（与 Trellis 一致）：头部 7 行 + 首条条目，必然大于 7
    const linesRow = docs[2] as string;
    expect(Number(linesRow.split("|")[2].trim().replace("~", ""))).toBeGreaterThan(7);
    const history = indexBlock(index, "session-history");
    expect(history).toEqual([
      "| # | Date | Title | Commits | Branch |",
      "|---|------|-------|---------|--------|",
      expect.stringMatching(/^\| 1 \| \d{4}-\d{2}-\d{2} \| 冒烟任务 \| `abc1234` \| - \|$/),
    ]);
    // 区块外的内容不动
    expect(index).toContain("## Notes");
  });

  it("第二条：Session 2 且新行插在表头之后（最新在上）", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    await runJournal({ title: "s1", summary: "一" }, root, notGitExec);
    const second = await runJournal({ title: "s2", summary: "二" }, root, notGitExec);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.session).toBe(2);

    const history = indexBlock(readFileSync(ws(root, "index.md"), "utf8"), "session-history");
    expect(history[2]).toContain("| 2 |");
    expect(history[3]).toContain("| 1 |");
  });

  it("active 指针优先作为 Task 行；task.json 的 branch 用于 Branch 行", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    // 造一个 active 任务（in_progress、branch=main-branch）
    const taskDir = join(root, ".nonllis", "tasks", "01-01-demo");
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(
      join(taskDir, "task.json"),
      JSON.stringify({
        name: "01-01-demo", title: "演示", status: "in_progress",
        created_at: "2026-01-01", completed_at: null, branch: "main-branch", parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
    writeFileSync(join(root, ".nonllis", "RUNTIME", "active-task"), "01-01-demo", "utf8");

    const result = await runJournal({ title: "记一笔", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(journal).toContain("**Task**: 01-01-demo");
    expect(journal).toContain("**Branch**: `main-branch`");
    // index 的 Branch 列也是 task.json 的 branch
    const history = indexBlock(readFileSync(ws(root, "index.md"), "utf8"), "session-history");
    expect(history[2]).toContain("`main-branch`");
  });
});

describe("runJournal commit 证据", () => {
  it("oid 解析失败 → ok:false 且两个文件都没变", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    const before = readFileSync(ws(root, "journal-1.md"), "utf8");
    const indexBefore = readFileSync(ws(root, "index.md"), "utf8");

    const result = await runJournal(
      { title: "t", summary: "s", commits: "deadbeef" },
      root,
      gitExecWithSubjects({}), // 空映射：任何 oid 都解析失败
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("deadbeef");
    expect(readFileSync(ws(root, "journal-1.md"), "utf8")).toBe(before);
    expect(readFileSync(ws(root, "index.md"), "utf8")).toBe(indexBefore);
  });

  it("无 commits → planning session 占位；多个 oid 按逗号解析", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    const planning = await runJournal({ title: "plan", summary: "s" }, root, notGitExec);
    expect(planning.ok).toBe(true);
    let journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(journal).toContain("规划记录（无提交）");

    const second = await runJournal(
      { title: "impl", summary: "s", commits: "a11111, b22222" },
      root,
      gitExecWithSubjects({ a11111: "fix: one", b22222: "fix: two" }),
    );
    expect(second.ok).toBe(true);
    journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(journal).toContain("| `a11111` | fix: one |");
    expect(journal).toContain("| `b22222` | fix: two |");
    // index 的 Commits 列
    const history = indexBlock(readFileSync(ws(root, "index.md"), "utf8"), "session-history");
    expect(history[2]).toContain("`a11111`, `b22222`");
  });

  it("subject 含 | 时被转义，不破坏表格", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    await runJournal(
      { title: "t", summary: "s", commits: "pipe1,pipe2" },
      root,
      gitExecWithSubjects({ pipe1: "feat: a | b", pipe2: "second" }),
    );
    const journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(journal).toContain("| `pipe1` | feat: a \\| b |");
  });
});

describe("runJournal 可选节", () => {
  it("decisions/tests/next 提供时出现，缺省时整个节省略", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    await runJournal(
      { title: "full", summary: "s", decisions: ["用 A 不用 B", "理由：快"], tests: ["t1"], next: ["n1"] },
      root,
      notGitExec,
    );
    const journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(journal).toContain("- 记录　用 A 不用 B\n- 记录　理由：快");
    expect(journal).toContain("- 验证　t1");
    expect(journal).toContain("- 待办　n1");

    const bare = makeRoot();
    cleanedDirs.push(bare.root);
    await runJournal({ title: "bare", summary: "s" }, bare.root, notGitExec);
    const bareJournal = readFileSync(ws(bare.root, "journal-1.md"), "utf8");
    expect(bareJournal).not.toContain("- 记录　");
    expect(bareJournal).not.toContain("- 验证　");
    expect(bareJournal).not.toContain("- 待办　");
  });
});

describe("runJournal 轮转", () => {
  it("journal-1 达 2000 行 → 条目写入 journal-2.md，index 指向新文件", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    // 预置一个 1999 行的 journal-1.md（保留头部，把条目区填满）
    const header = "# Journal - non (Part 1)\n\n> AI development session journal\n> Started: 2026-12-10\n\n---\n\n";
    writeFileSync(ws(root, "journal-1.md"), header + Array.from({ length: 1999 - 7 }, (_, i) => `filler ${i}`).join("\n") + "\n", "utf8");

    const result = await runJournal({ title: "after rotation", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.file).toBe(".nonllis/workspace/non/journal-2.md");

    // 新文件：Continuation 头部 + 新条目
    const j2 = readFileSync(ws(root, "journal-2.md"), "utf8");
    expect(j2).toContain("# Journal - non (Part 2)\n");
    expect(j2).toContain("> Continuation from `journal-1.md` (archived at ~2000 lines)");
    // 新 Part 头部与首条之间也隔三个空行（与 Trellis 轮转落盘形态一致）
    expect(j2).toContain("---\n\n\n\n## Session 1: after rotation");
    // 旧文件没被动过
    expect(readFileSync(ws(root, "journal-1.md"), "utf8")).toContain("filler 0");

    // index：active-documents 两行（journal-2 Active、journal-1 Archived），current-status 指向 journal-2
    const index = readFileSync(ws(root, "index.md"), "utf8");
    const docs = indexBlock(index, "active-documents");
    expect(docs).toEqual([
      "| File | Lines | Status |",
      "|------|-------|--------|",
      expect.stringMatching(/^\| `journal-2\.md` \| ~\d+ \| Active \|$/),
      expect.stringMatching(/^\| `journal-1\.md` \| ~1999 \| Archived \|$/),
    ]);
    const status = indexBlock(index, "current-status");
    expect(status[0]).toBe("- **Active File**: `journal-2.md`");
    // index 只记录表格行，不含条目正文
    expect(index).not.toContain("### Summary");
  });
});

describe("runJournal index 损坏回退", () => {
  it("index 无历史表数据 → session 号回退到 journal 标题最大值 + 1", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    // journal 里已有一个 Session 5 条目（index 历史表丢失）
    const journalPath = ws(root, "journal-1.md");
    writeFileSync(
      journalPath,
      readFileSync(journalPath, "utf8") + "\n\n## Session 5: old\n\n**Date**: 2026-12-01\n",
      "utf8",
    );

    const result = await runJournal({ title: "recover", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.session).toBe(6); // 5 + 1
    expect(result.text).toContain("fell back");
    const journal = readFileSync(journalPath, "utf8");
    expect(journal).toContain("## Session 6: recover");
  });

  it("index 历史表被回滚到 5 但 journal 已有 Session 9 → 取最大值写 Session 10（review D6）", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    // index 说最新是 5
    const indexPath = ws(root, "index.md");
    const index = readFileSync(indexPath, "utf8").replace(
      /(<!-- @@@auto:session-history -->\n\| # \| Date \| Title \| Commits \| Branch \|\n\|---\|------\|-------\|---------\|--------\|\n)/,
      "$1| 5 | 2026-12-01 | old | - | - |\n",
    );
    writeFileSync(indexPath, index, "utf8");
    // journal 里却已经写到 Session 9
    const journalPath = ws(root, "journal-1.md");
    writeFileSync(
      journalPath,
      readFileSync(journalPath, "utf8") + "\n\n## Session 9: newer\n\n**Date**: 2026-12-02\n",
      "utf8",
    );

    const result = await runJournal({ title: "after rollback", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.session).toBe(10); // max(5, 9) + 1
    expect(result.text).not.toContain("fell back"); // index 可读，不算降级
    expect(readFileSync(journalPath, "utf8")).toContain("## Session 10: after rollback");
    // index 历史表新行在最上，旧的 5 仍在
    const after = readFileSync(indexPath, "utf8");
    expect(after.indexOf("| 10 |")).toBeLessThan(after.indexOf("| 5 |"));
  });

  it("index 的 @@@auto 标记缺失 → ok:false 不写任何文件", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    // 抠掉 session-history 结束标记，模拟损坏
    const broken = readFileSync(ws(root, "index.md"), "utf8").replace("<!-- @@@/auto:session-history -->\n", "");
    writeFileSync(ws(root, "index.md"), broken, "utf8");

    const before = readFileSync(ws(root, "journal-1.md"), "utf8");
    const result = await runJournal({ title: "t", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("@@@auto");
    expect(readFileSync(ws(root, "journal-1.md"), "utf8")).toBe(before);
  });
});

describe("runJournal 与 readJournalInfo 跨模块一致", () => {
  it("写入后 readJournalInfo 读到新文件与新统计", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    // 写入前：journal-1.md（7 行，0 sessions）
    expect(readJournalInfo(root)).toEqual({ file: ".nonllis/workspace/non/journal-1.md", lines: 7, sessions: 0 });

    const result = await runJournal({ title: "info-check", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const info = readJournalInfo(root);
    expect(info).not.toBeNull();
    expect(info!.file).toBe(".nonllis/workspace/non/journal-1.md");
    expect(info!.sessions).toBe(1);
    // 行数 > 7（头部 + 条目）
    expect(info!.lines).toBeGreaterThan(7);

    // 轮转后：info 指向 journal-2
    const { root: root2 } = makeRoot();
    cleanedDirs.push(root2);
    const header = "# Journal - non (Part 1)\n\n> AI development session journal\n> Started: 2026-12-10\n\n---\n\n";
    writeFileSync(ws(root2, "journal-1.md"), header + Array.from({ length: 1999 - 7 }, (_, i) => `x ${i}`).join("\n") + "\n", "utf8");
    await runJournal({ title: "rot", summary: "s" }, root2, notGitExec);
    const info2 = readJournalInfo(root2);
    expect(info2!.file).toBe(".nonllis/workspace/non/journal-2.md");
    expect(info2!.sessions).toBe(1);
  });
});

describe("runJournal 与归档任务（review B2）", () => {
  it("先归档再 journal（省略 task）→ stale 指针也能从 archive 找回任务名与分支", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    // 模拟「手动归档」：目录已被移进 tasks/archive/，但 active 指针未清（nonllis_task archive
    // 才会清指针；外部 mv / git 操作不会）。此时省略 task，taskLineFallback 应能从 stale 指针
    // 拿到名字、再去 archive/ 下找回 task.json
    makeTask(root, "12-01-done", { status: "in_progress", branch: "feat-done" });
    writeFileSync(join(root, ".nonllis", "RUNTIME", "active-task"), "12-01-done", "utf8");
    mkdirSync(join(root, ".nonllis", "tasks", "archive", "2026-12"), { recursive: true });
    renameSync(join(root, ".nonllis", "tasks", "12-01-done"), join(root, ".nonllis", "tasks", "archive", "2026-12", "12-01-done"));

    const result = await runJournal({ title: "归档后补记", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    // Task 行来自归档后的 task.json.name
    expect(journal).toContain("**Task**: 12-01-done");
    // Branch 行来自归档后的 task.json.branch（这里非 git，若没取到该行会被省略）
    expect(journal).toContain("**Branch**: `feat-done`");
  });

  it("显式 task 指向归档目录 → 同样解析出 name 与 branch", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    makeTask(root, "11-20-older", { status: "completed", branch: "fix-older", archived: "2026-11" });

    const result = await runJournal(
      { title: "补记旧任务", summary: "s", task: "11-20-older" },
      root,
      notGitExec,
    );
    expect(result.ok).toBe(true);
    const journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(journal).toContain("**Task**: 11-20-older");
    expect(journal).toContain("**Branch**: `fix-older`");
  });

  it("task 指向不存在的任务（活目录与归档都没有）→ ok:false 不写文件", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    const before = readFileSync(ws(root, "journal-1.md"), "utf8");
    const result = await runJournal({ title: "t", summary: "s", task: "99-99-ghost" }, root, notGitExec);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("99-99-ghost");
    expect(readFileSync(ws(root, "journal-1.md"), "utf8")).toBe(before);
  });

  it("task 传非法名（路径穿越）→ ok:false 'invalid task name'（M3 联动）", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const result = await runJournal({ title: "t", summary: "s", task: "../x" }, root, notGitExec);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("invalid task name");
  });

  it("多个归档月份目录都能被扫到（先建早月份，任务在后月份）", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);

    // 先放一个别的月份目录（无同名任务），验证扫描不受干扰
    mkdirSync(join(root, ".nonllis", "tasks", "archive", "2026-10"), { recursive: true });
    makeTask(root, "12-05-later", { status: "completed", branch: "feat-later", archived: "2026-12" });

    const result = await runJournal({ title: "t", summary: "s", task: "12-05-later" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const journal = readFileSync(ws(root, "journal-1.md"), "utf8");
    expect(journal).toContain("**Task**: 12-05-later");
    expect(journal).toContain("**Branch**: `feat-later`");
  });
});

describe("runJournal session-history 插入的健壮性（review B3）", () => {
  it("分隔行为对齐语法 |:---|:----:|---:| → 新行仍插在表头后", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const index = ws(root, "index.md");
    writeFileSync(index, readFileSync(index, "utf8").replace("|---|------|-------|---------|--------|", "|:---|:----:|---:|"), "utf8");

    const result = await runJournal({ title: "aligned", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const history = indexBlock(readFileSync(index, "utf8"), "session-history");
    expect(history[0]).toBe("| # | Date | Title | Commits | Branch |");
    expect(history[1]).toBe("|:---|:----:|---:|");
    expect(history[2]).toContain("| 1 |");
    expect(history[2]).toContain("aligned");
  });

  it("分隔行被删 → 新行插在表头后、原数据行之前", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const index = ws(root, "index.md");
    // 预置一条旧数据行 + 删掉分隔行，模拟手工编辑后的表
    writeFileSync(
      index,
      readFileSync(index, "utf8")
        .replace("|---|------|-------|---------|--------|\n", "")
        .replace(
          "<!-- @@@/auto:session-history -->",
          "| 7 | 2026-12-01 | old entry | - | `main` |\n<!-- @@@/auto:session-history -->",
        ),
      "utf8",
    );

    const result = await runJournal({ title: "no-sep", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const history = indexBlock(readFileSync(index, "utf8"), "session-history");
    expect(history[0]).toBe("| # | Date | Title | Commits | Branch |");
    // 新行紧跟表头（最新在上），旧数据行顺位下移（旧行写的是 # 7，新行取 max(1,7)+1 = 8）
    expect(history[1]).toContain("no-sep");
    expect(history[1]).toContain("| 8 |");
    expect(history[2]).toContain("old entry");
    expect(history[2]).toContain("| 7 |");
  });

  it("区块只有表头（无分隔行也无数据行）→ 新行紧接表头", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const index = ws(root, "index.md");
    writeFileSync(index, readFileSync(index, "utf8").replace("|---|------|-------|---------|--------|\n", ""), "utf8");

    const result = await runJournal({ title: "header-only", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const history = indexBlock(readFileSync(index, "utf8"), "session-history");
    expect(history).toEqual(["| # | Date | Title | Commits | Branch |", expect.stringContaining("header-only")]);
    // 且仍在区块结束标记之前（没跑到区块外）
    const indexText = readFileSync(index, "utf8");
    expect(indexText.indexOf("header-only")).toBeLessThan(indexText.indexOf("<!-- @@@/auto:session-history -->"));
  });

  it("表头也被删（区块里只剩注释标记）→ 新行仍出现在区块内", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const index = ws(root, "index.md");
    writeFileSync(
      index,
      readFileSync(index, "utf8").replace("| # | Date | Title | Commits | Branch |\n|---|------|-------|---------|--------|\n", ""),
      "utf8",
    );

    const result = await runJournal({ title: "bare", summary: "s" }, root, notGitExec);
    expect(result.ok).toBe(true);
    const indexText = readFileSync(index, "utf8");
    expect(indexText).toContain("bare");
    expect(indexText.indexOf("bare")).toBeGreaterThan(indexText.indexOf("<!-- @@@auto:session-history -->"));
    expect(indexText.indexOf("bare")).toBeLessThan(indexText.indexOf("<!-- @@@/auto:session-history -->"));
  });
});

describe("parseJournalArgs（命令行解析）", () => {
  it("完整参数：-t -c -s -d 可重复 -T -n --task，支持引号", () => {
    const parsed = parseJournalArgs(
      `-t '我的 标题' -c "aa,bb" -s 摘要 -d 决策一 -d 决策二 -T 测试一 -n 下一步 --task 01-01-x`,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.params).toEqual({
      title: "我的 标题",
      commits: "aa,bb",
      summary: "摘要",
      decisions: ["决策一", "决策二"],
      tests: ["测试一"],
      next: ["下一步"],
      task: "01-01-x",
    });
  });

  it("缺 -t / -s → 报错；未知 flag → 报错；flag 缺值 → 报错", () => {
    expect(parseJournalArgs("-s only").ok).toBe(false);
    expect(parseJournalArgs("-t title").ok).toBe(false);
    const unknown = parseJournalArgs("-t a -s b -x c");
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error).toContain("-x");
    expect(parseJournalArgs("-t").ok).toBe(false);
  });
});

describe("worktree 收口守卫（任务 12-10-worktree-p0p1 R4）", () => {
  it("worktree 内 journal → ok:false，文案给主 checkout，盘上零写盘", async () => {
    const { root } = makeRoot();
    cleanedDirs.push(root);
    const journalFile = join(root, ".nonllis", "workspace", "non", "journal-1.md");
    const indexFile = join(root, ".nonllis", "workspace", "non", "index.md");
    const beforeTree = treeHash(join(root, ".nonllis"));

    // 真实的 repoRoot 临时目录：worktree 会话写 repoRoot 的 RUNTIME 也必须被零写盘断言覆盖
    const repoRoot = mkdtempSync(join(tmpdir(), `nonllis-test-journal-main-${process.pid}-`));
    cleanedDirs.push(repoRoot);
    mkdirSync(join(repoRoot, ".nonllis", "RUNTIME"), { recursive: true });
    const beforeRoot = treeHash(join(repoRoot, ".nonllis"));
    const ws = { checkoutRoot: root, repoRoot, isWorktree: true, sessionKey: "s" };
    const result = await runJournalRaw({ title: "t", summary: "s" }, ws, notGitExec);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("repo-level action");
      expect(result.error).toContain(repoRoot);
      expect(result.error).toContain("/nonllis-journal");
    }
    expect(treeHash(join(root, ".nonllis"))).toBe(beforeTree);
    expect(treeHash(join(repoRoot, ".nonllis"))).toBe(beforeRoot);
    expect(readFileSync(journalFile, "utf8")).toContain("# Journal - non (Part 1)");
    expect(existsSync(join(root, ".nonllis", "workspace", "non", "journal-2.md"))).toBe(false);
  });
});


/** 整棵目录的内容指纹（守卫「零写盘」断言用）。 */
function treeHash(dir: string): string {
  const hash = createHash("sha256");
  const walk = (current: string, rel: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(current, entry.name);
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path, childRel);
      } else {
        hash.update(childRel).update("\0").update(readFileSync(path));
      }
    }
  };
  if (existsSync(dir)) {
    walk(dir, "");
  }
  return hash.digest("hex");
}

// ---------------------------------------------------------------------------
// polyrepo：journal 按线找任务目录（任务 12-11-polyrepo-support，design.md §4 / §7）
// ---------------------------------------------------------------------------

describe.skipIf(spawnSync("git", ["--version"]).status !== 0)("polyrepo：journal 任务目录", () => {
  /** 真 git 夹具搭 polyrepo，再补上 journal 骨架（fixture 只建 tasks/ 空壳）。 */
  function polyRoot(): { root: string; ws: Workspace; cleanup: () => void } {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyjr-"));
    const fx = makePolyrepo(tmp);
    const journalDir = join(fx.platform, ".nonllis", "workspace", "non");
    mkdirSync(journalDir, { recursive: true });
    writeFileSync(
      join(journalDir, "journal-1.md"),
      "# Journal - non (Part 1)\n\n> AI development session journal\n> Started: 2026-12-11\n\n---\n\n",
      "utf8",
    );
    writeFileSync(
      join(journalDir, "index.md"),
      [
        "# Workspace Index - non", "", "> Journal tracking for AI development sessions.", "", "---", "",
        "## Current Status", "", "<!-- @@@auto:current-status -->",
        "- **Active File**: `journal-1.md`", "- **Total Sessions**: 0", "- **Last Active**: -",
        "<!-- @@@/auto:current-status -->", "", "---", "", "## Active Documents", "",
        "<!-- @@@auto:active-documents -->", "| File | Lines | Status |", "|------|-------|--------|",
        "| `journal-1.md` | ~7 | Active |", "<!-- @@@/auto:active-documents -->", "", "---", "",
        "## Session History", "", "<!-- @@@auto:session-history -->",
        "| # | Date | Title | Commits | Branch |", "|---|------|-------|---------|--------|",
        "<!-- @@@/auto:session-history -->", "", "---", "", "## Notes", "",
        "- Sessions are appended to journal files", "",
      ].join("\n"),
      "utf8",
    );
    const loaded = loadReposConfig(fx.platform);
    if (!loaded.ok) throw new Error(`fixture manifest invalid: ${loaded.error}`);
    const repos = repoViewsFor(fx.platform, loaded.config, "hy");
    const ws: Workspace = {
      checkoutRoot: canonicalPath(fx.platform),
      repoRoot: canonicalPath(fx.platform),
      isWorktree: false,
      sessionKey: "s1",
      cwd: canonicalPath(fx.lineRepo("hy", "backend")),
      line: "hy",
      lineSource: "cwd",
      repos: [repos[0], repos[1]],
    };
    cleanedDirs.push(tmp);
    return { root: fx.platform, ws, cleanup: fx.cleanup };
  }

  /** 在线目录下造任务（status / 归档月份可指定）。 */
  function makeLineTask(root: string, name: string, opts: { status?: string; archived?: string } = {}): void {
    const dir = opts.archived !== undefined
      ? join(root, ".nonllis", "tasks", "archive", opts.archived, name)
      : join(root, ".nonllis", "tasks", "lines", "hy", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: `线任务 ${name}`, status: opts.status ?? "in_progress",
        created_at: "2026-12-11", completed_at: null, branch: "DMS/HY/main", parent: null, notes: "",
      }) + "\n",
      "utf8",
    );
  }

  it("显式 task 指向 tasks/lines/hy/<name> → 条目 Task 行取到任务名", async () => {
    const { root, ws } = polyRoot();
    const name = "12-11-line-task";
    makeLineTask(root, name);

    const result = await runJournalRaw(
      { title: "线任务记录", summary: "s", task: name },
      ws,
      notGitExec,
    );
    expect(result.ok).toBe(true);
    const journal = readFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    expect(journal).toContain(`**Task**: ${name}`);
    expect(journal).toContain("**Branch**: `DMS/HY/main`");
  });

  it("归档后的线任务（archive/YYYY-MM 全局唯一）也能从 task 参数取到名字", async () => {
    const { root, ws } = polyRoot();
    const name = "12-11-archived-line";
    makeLineTask(root, name, { status: "completed", archived: "2026-12" });

    const result = await runJournalRaw(
      { title: "归档线任务补记", summary: "s", task: name },
      ws,
      notGitExec,
    );
    expect(result.ok).toBe(true);
    const journal = readFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    expect(journal).toContain(`**Task**: ${name}`);
    expect(journal).toContain("**Branch**: `DMS/HY/main`");
  });

  it("A9 未定线会话（line:null）显式 task 指向 tasks/lines/yt/<name> → resolveTaskDir 命中，条目 Task 行正确", async () => {
    const { root, ws } = polyRoot();
    const unbound: Workspace = { ...ws, line: null, lineSource: "none" };
    const name = "12-11-yt-unbound";
    const dir = join(root, ".nonllis", "tasks", "lines", "yt", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({
        name, title: `尧唐线任务 ${name}`, status: "in_progress",
        created_at: "2026-12-11", completed_at: null, branch: "main", parent: null, notes: "", line: "yt",
      }) + "\n",
      "utf8",
    );

    const result = await runJournalRaw(
      { title: "未定线会话补记", summary: "s", task: name },
      unbound,
      notGitExec,
    );
    expect(result.ok).toBe(true);
    const journal = readFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    expect(journal).toContain(`**Task**: ${name}`);
    expect(journal).toContain("**Branch**: `main`");
  });
});

// ---------------------------------------------------------------------------
// polyrepo：journal 跨仓 oid（任务 12-11-polyrepo-support Step 0.8，spec §journal 跨仓 oid）
// ---------------------------------------------------------------------------

describe.skipIf(spawnSync("git", ["--version"]).status !== 0)("polyrepo：journal 跨仓 oid", () => {
  /** 真 git 夹具搭 polyrepo，再补上 journal 骨架（polyRoot 同款）。 */
  function polyRoot(): { root: string; ws: Workspace; fx: ReturnType<typeof makePolyrepo>; cleanup: () => void } {
    const tmp = mkdtempSync(join(tmpdir(), "nonllis-test-polyoid-"));
    const fx = makePolyrepo(tmp);
    const journalDir = join(fx.platform, ".nonllis", "workspace", "non");
    mkdirSync(journalDir, { recursive: true });
    writeFileSync(
      join(journalDir, "journal-1.md"),
      "# Journal - non (Part 1)\n\n> AI development session journal\n> Started: 2026-12-11\n\n---\n\n",
      "utf8",
    );
    writeFileSync(
      join(journalDir, "index.md"),
      [
        "# Workspace Index - non", "", "> Journal tracking for AI development sessions.", "", "---", "",
        "## Current Status", "", "<!-- @@@auto:current-status -->",
        "- **Active File**: `journal-1.md`", "- **Total Sessions**: 0", "- **Last Active**: -",
        "<!-- @@@/auto:current-status -->", "", "---", "", "## Active Documents", "",
        "<!-- @@@auto:active-documents -->", "| File | Lines | Status |", "|------|-------|--------|",
        "| `journal-1.md` | ~7 | Active |", "<!-- @@@/auto:active-documents -->", "", "---", "",
        "## Session History", "", "<!-- @@@auto:session-history -->",
        "| # | Date | Title | Commits | Branch |", "|---|------|-------|---------|--------|",
        "<!-- @@@/auto:session-history -->", "", "---", "", "## Notes", "",
        "- Sessions are appended to journal files", "",
      ].join("\n"),
      "utf8",
    );
    const loaded = loadReposConfig(fx.platform);
    if (!loaded.ok) throw new Error(`fixture manifest invalid: ${loaded.error}`);
    const repos = repoViewsFor(fx.platform, loaded.config, "hy");
    const ws: Workspace = {
      checkoutRoot: canonicalPath(fx.platform),
      repoRoot: canonicalPath(fx.platform),
      isWorktree: false,
      sessionKey: "s1",
      cwd: canonicalPath(fx.lineRepo("hy", "backend")),
      line: "hy",
      lineSource: "cwd",
      repos: [repos[0], repos[1]],
    };
    cleanedDirs.push(tmp);
    return { root: fx.platform, ws, fx, cleanup: fx.cleanup };
  }

  it("成员仓（backend）的提交 oid 可解析，Git Commits 表带 @backend 标注", async () => {
    const { root, ws, fx } = polyRoot();
    // 在 backend 主检出里提交一个新文件，拿真实 oid
    writeFileSync(join(fx.backend, "feature.ts"), "// poly\n", "utf8");
    await fx.git(["add", "-A"], fx.backend);
    await fx.git(["commit", "-q", "-m", "feat: poly feature"], fx.backend);
    const oid = spawnSync("git", ["rev-parse", "HEAD"], { cwd: fx.backend, encoding: "utf8" }).stdout.trim();
    expect(oid).toMatch(/^[0-9a-f]{40}$/);

    const journalFile = join(root, ".nonllis", "workspace", "non", "journal-1.md");
    const indexFile = join(root, ".nonllis", "workspace", "non", "index.md");
    const result = await runJournalRaw({ title: "跨仓提交", summary: "s", commits: oid }, ws, fx.exec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const journal = readFileSync(journalFile, "utf8");
    // Git Commits 表：subject 列后追加 @backend（spec §journal 跨仓 oid）
    expect(journal).toContain(`| \`${oid}\` | feat: poly feature @backend |`);
    // index 的 session-history Commits 列不变化口径：只记 oid 本身
    expect(readFileSync(indexFile, "utf8")).toContain(`\`${oid}\``);
  });

  it("纪律根（platform）的提交 oid 可解析且不带 @ 标注", async () => {
    const { root, ws, fx } = polyRoot();
    writeFileSync(join(root, "root-file.md"), "# root\n", "utf8");
    await fx.git(["add", "-A"], root);
    await fx.git(["commit", "-q", "-m", "docs: root update"], root);
    const oid = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).stdout.trim();

    const result = await runJournalRaw({ title: "根仓提交", summary: "s", commits: oid }, ws, fx.exec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const journal = readFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    // 纪律根命中 → repo 为 null → 不带 @ 后缀（与单仓形态一致）
    expect(journal).toContain(`| \`${oid}\` | docs: root update |`);
    expect(journal).not.toContain("@backend");
  });

  it("三仓都没有的 oid → ok:false，错误文案列出 ., backend, frontend，journal 零写盘", async () => {
    const { root, ws, fx } = polyRoot();
    // 取一个真实 oid 形态但把末位字符改掉（40 位假 sha，三仓都查不到）
    const real = spawnSync("git", ["rev-parse", "HEAD"], { cwd: fx.backend, encoding: "utf8" }).stdout.trim();
    const fake = `${real.slice(0, 39)}${real.endsWith("0") ? "1" : "0"}`;
    expect(fake).not.toBe(real);

    const journalFile = join(root, ".nonllis", "workspace", "non", "journal-1.md");
    const indexFile = join(root, ".nonllis", "workspace", "non", "index.md");
    const before = readFileSync(journalFile, "utf8");
    const indexBefore = readFileSync(indexFile, "utf8");

    const result = await runJournalRaw({ title: "t", summary: "s", commits: fake }, ws, fx.exec);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // spec §journal 跨仓 oid：错误文案列出尝试过的仓（纪律根记 .）
      expect(result.error).toContain(`Cannot resolve commit ${fake}`);
      expect(result.error).toContain("in ., backend, frontend");
      expect(result.error).toContain("Nothing was written.");
    }
    expect(readFileSync(journalFile, "utf8")).toBe(before);
    expect(readFileSync(indexFile, "utf8")).toBe(indexBefore);
  });

  it("单仓 ws 的解析失败文案保持既有形态（不含 in .）", async () => {
    const { root, ws, fx } = polyRoot();
    fx.removeReposJson(); // 单仓开关：删 manifest
    const singleWs: Workspace = {
      checkoutRoot: canonicalPath(root),
      repoRoot: canonicalPath(root),
      isWorktree: false,
      sessionKey: "s1",
    };
    const result = await runJournalRaw({ title: "t", summary: "s", commits: "deadbeef" }, singleWs, fx.exec);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe("Cannot resolve commit deadbeef: git show failed or commit not found. Nothing was written.");
      expect(result.error).not.toContain("in .");
    }
  });
});
