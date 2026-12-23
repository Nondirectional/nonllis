/**
 * 收尾部分失败的故障注入测试：用 vitest 限定作用域的 mock 模拟写入故障，
 * 核实档案移动但 task.json 写失败、journal 追加但 index 更新失败时的真实落盘状态。
 * 夹具全部在 tmp 内，不依赖 chmod，也不碰真实 git 或 dist。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localDate, runTaskAction, writeTaskJson, type TaskJson } from "../../extensions/nonllis/tasks.ts";
import { runJournal } from "../../extensions/nonllis/journal.ts";
import { fallbackWorkspace } from "../../extensions/nonllis/workspace.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";

const NAME = "12-23-partial-fail";
const WORKSPACE_DIR = ".nonllis/workspace/non";
const notGitExec: ExecFn = async () => ({ stdout: "", stderr: "", code: 1, killed: false, truncated: false });

const tempDirs: string[] = [];
afterEach(() => {
  failure.target = undefined;
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "nonllis-finish-fail-"));
  tempDirs.push(root);
  mkdirSync(join(root, ".nonllis", "tasks"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "RUNTIME", "sessions"), { recursive: true });
  mkdirSync(join(root, WORKSPACE_DIR), { recursive: true });
  return root;
}

function makeTask(root: string): TaskJson {
  const task: TaskJson = {
    name: NAME,
    title: "部分失败",
    status: "in_progress",
    created_at: "2026-12-23",
    completed_at: null,
    branch: null,
    parent: null,
    notes: "",
  };
  mkdirSync(join(root, ".nonllis", "tasks", NAME), { recursive: true });
  writeTaskJson(join(root, ".nonllis", "tasks", NAME, "task.json"), task);
  return task;
}

function writePointer(root: string): string {
  const file = join(root, ".nonllis", "RUNTIME", "sessions", "test.json");
  const initial = JSON.stringify({ task: NAME, checkout: ".", branch: null, updated_at: "2026-12-23T00:00:00.000Z" }) + "\n";
  writeFileSync(file, initial, "utf8");
  writeFileSync(join(root, ".nonllis", "RUNTIME", "active-task"), NAME, "utf8");
  return initial;
}

function makeJournalSkeleton(root: string): string {
  const journal = readFileSync(join(process.cwd(), "templates/workspace-journal.md"), "utf8");
  writeFileSync(join(root, WORKSPACE_DIR, "journal-1.md"), journal, "utf8");
  const index = readFileSync(join(process.cwd(), "templates/workspace-index.md"), "utf8");
  writeFileSync(join(root, WORKSPACE_DIR, "index.md"), index, "utf8");
  return index;
}

// 只拦截目标路径。其余写入仍需真实落盘，才能验证故障发生前的部分结果。
const failure = vi.hoisted(() => ({ target: undefined as string | undefined }));
vi.mock("../../extensions/nonllis/atomic.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../extensions/nonllis/atomic.ts")>();
  return {
    ...actual,
    writeFileAtomic: (file: string, content: string) => {
      const failing = failure.target;
      if (failing !== undefined && file === failing) {
        throw new Error(`simulated write failure for ${failing}`);
      }
      actual.writeFileAtomic(file, content);
    },
  };
});

/** 只对指定目标文件的原子写注入失败，操作结束立即清除目标。 */
async function withWriteFailure<T>(target: string, run: () => Promise<T>): Promise<T> {
  failure.target = target;
  try {
    return await run();
  } finally {
    failure.target = undefined;
  }
}

describe("收尾部分失败", () => {
  it("archive 已移动目录但写 task.json 失败：如实报错，指针未被当作成功清掉", async () => {
    const root = makeRoot();
    const task = makeTask(root);
    const pointerInitial = writePointer(root);
    const dest = join(root, ".nonllis", "tasks", "archive", localDate().slice(0, 7), NAME);

    const result = await withWriteFailure(join(dest, "task.json"), async () =>
      runTaskAction({ action: "archive", name: NAME }, fallbackWorkspace(root, "test"), root, notGitExec));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain(`Directory was moved to ${dest} but task.json was NOT updated`);
      expect(result.error).toContain("simulated write failure for");
      expect(result.error).toContain('set status "completed"');
    }

    expect(existsSync(join(root, ".nonllis", "tasks", NAME))).toBe(false);
    expect(existsSync(join(dest, "task.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dest, "task.json"), "utf8"))).toEqual(task);
    expect(readFileSync(join(root, ".nonllis", "RUNTIME", "sessions", "test.json"), "utf8")).toBe(pointerInitial);
    expect(readFileSync(join(root, ".nonllis", "RUNTIME", "active-task"), "utf8")).toBe(NAME);
  });

  it("journal 已追加但 index 更新失败：确有日志，旧 index 未动", async () => {
    const root = makeRoot();
    const indexBefore = makeJournalSkeleton(root);
    const journalFile = join(root, WORKSPACE_DIR, "journal-1.md");
    const indexFile = join(root, WORKSPACE_DIR, "index.md");

    await expect(withWriteFailure(indexFile, async () =>
      runJournal({ title: "部分失败", summary: "日志已写索引未更新" }, fallbackWorkspace(root, "test"), notGitExec),
    )).rejects.toThrow("simulated write failure for");
    expect(readFileSync(journalFile, "utf8")).toContain("## Session 1: 部分失败");
    expect(readFileSync(journalFile, "utf8")).toContain("日志已写索引未更新");
    expect(readFileSync(indexFile, "utf8")).toBe(indexBefore);
  });
});
