/**
 * close 的恢复、幂等与冲突保护测试：用真实临时 git 仓和故障注入模拟
 * 归档移动后、日志追加后、索引写入后及提交前后中断，核实只有一个归档、一条日志和一笔收尾提交。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { localDate } from "../../extensions/nonllis/tasks.ts";
import { executeTool } from "../../extensions/nonllis/tools.ts";
import { resolveWorkspace } from "../../extensions/nonllis/workspace.ts";
import { PENDING } from "../../extensions/nonllis/close-files.ts";
import { createStartedTask, makeCloseRepo, type CloseParams, type CloseTool } from "../fixtures/close.ts";

const cleanup: CloseTool[] = [];
afterEach(() => {
  for (const fx of cleanup.splice(0)) fx.cleanup();
  vi.restoreAllMocks();
});

function repo(): CloseTool {
  const fx = makeCloseRepo("nonllis-close-rec-");
  cleanup.push(fx);
  return fx;
}

async function ready(fx: CloseTool, slug = "recover"): Promise<{ name: string; oid: string; params: CloseParams }> {
  const name = await createStartedTask(fx, slug);
  const oid = fx.commit(`feat: ${slug}\n\nTask: ${name}`, ["src/feature.ts"], fx.root, [`.nonllis/tasks/${name}`]);
  return {
    name,
    oid,
    params: {
      action: "close",
      name,
      summary: "恢复自动收尾",
      tests: ["npm test -- close 通过", "npm run typecheck 通过"],
      review: {
        kind: "independent",
        outcome: "passed",
        source: "acp_reviewer: recovery-thread",
        conclusion: "独立评审逐行复核归档、日志与索引路径，检查结果通过，无遗留问题",
        commits: [oid],
      },
    },
  };
}

function journalText(fx: CloseTool): string {
  const files = readdirSync(join(fx.root, ".nonllis/workspace/non")).filter((f) => /^journal-\d+\.md$/.test(f)).sort();
  return files.map((f) => readFileSync(join(fx.root, ".nonllis/workspace/non", f), "utf8")).join("\n");
}

function singleCloseState(fx: CloseTool, name: string): { head: string; sessions: number; archived: string[]; closeCommits: number } {
  const head = fx.git(["rev-parse", "HEAD"]);
  const sessions = (journalText(fx).match(/^## Session \d+:/gm) ?? []).length;
  const archived = readdirSync(join(fx.root, ".nonllis/tasks/archive", localDate().slice(0, 7)));
  const closeCommits = fx.git(["log", "--format=%s"]).split("\n").filter((s) => s === `chore(task): ${name} 归档与 journal`).length;
  return { head, sessions, archived, closeCommits };
}

const failure = vi.hoisted(() => ({ target: undefined as string | undefined, after: false }));
vi.mock("../../extensions/nonllis/atomic.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../extensions/nonllis/atomic.ts")>();
  return {
    ...actual,
    writeFileAtomic: (file: string, content: string) => {
      if (failure.target === file) {
        if (failure.after) actual.writeFileAtomic(file, content);
        throw new Error(`simulated write failure for ${file}`);
      }
      actual.writeFileAtomic(file, content);
    },
  };
});

/** 只拦截指定路径的原子写；恢复调用不注入故障。 */
async function withWriteFailure(target: string, run: () => Promise<void>, after = false): Promise<void> {
  failure.target = target;
  failure.after = after;
  try {
    await run();
  } finally {
    failure.target = undefined;
  }
}

describe("close 分步故障与恢复", () => {
  const month = localDate().slice(0, 7);

  it.each(["main", "heads/main"])("分支 %s 的同名标签不改变新恢复记录，真实切换仍拒绝", async branch => {
    const fx = repo();
    if (branch !== "main") fx.git(["checkout", "-qb", branch]);
    const { name, params } = await ready(fx);
    await withWriteFailure(join(fx.root, ".nonllis/workspace/non/index.md"), async () => {
      expect((await fx.close(params)).ok).toBe(false);
    });
    fx.git(["tag", branch]);
    fx.git(["checkout", "-qb", "other"]);
    const blocked = await fx.close(params);
    expect(blocked.ok).toBe(false);
    expect(blocked.text).toContain("original branch");
    fx.git(["checkout", "-q", branch]);
    const result = await fx.close(params);
    expect(result.ok, result.text).toBe(true);
    expect(singleCloseState(fx, name)).toMatchObject({ sessions: 1, archived: [name], closeCommits: 1 });
  });

  it("升级后仍可按旧版记录的分支缩写核实未完成的收尾", async () => {
    const fx = repo();
    const { name, params } = await ready(fx);
    fx.git(["tag", "main"]);
    await withWriteFailure(join(fx.root, ".nonllis/workspace/non/index.md"), async () => {
      expect((await fx.close(params)).ok).toBe(false);
    });
    const record = join(fx.root, PENDING);
    const { data } = JSON.parse(readFileSync(record, "utf8"));
    delete data.exactBranch;
    data.branch = fx.git(["symbolic-ref", "--short", "HEAD"]);
    expect(data.branch).toBe("heads/main");
    writeFileSync(record, JSON.stringify({ checksum: createHash("sha256").update(JSON.stringify(data)).digest("hex"), data }));
    const result = await fx.close(params);
    expect(result.ok, result.text).toBe(true);
    expect(singleCloseState(fx, name)).toMatchObject({ sessions: 1, archived: [name], closeCommits: 1 });
  });

  it("off 自检收尾中断后切到 review，恢复前重新核对缺少测试覆盖的普通任务", async () => {
    const fx = repo();
    const { name, params, oid } = await ready(fx);
    params.review = { kind: "self", outcome: "passed", commits: [oid], conclusion: "逐行自检并运行完整校验通过" };
    const solo = { delegation: { delegation: "off" } } as const;
    await withWriteFailure(join(fx.root, ".nonllis/workspace/non/index.md"), async () => {
      const interrupted = await fx.close(params, solo);
      expect(interrupted.ok, interrupted.text).toBe(false);
      expect(interrupted.text).toContain("simulated write failure");
    });
    const before = singleCloseState(fx, name);
    const blocked = await fx.close(params, { delegation: { delegation: "review" } });
    expect(blocked.ok).toBe(false);
    expect(blocked.text).toContain("independent review is required");
    expect(singleCloseState(fx, name)).toEqual(before);
    expect(existsSync(join(fx.root, PENDING))).toBe(true);
  });

  it("review 的收尾中断后保留独立评审约束，原参恢复只有一次写入", async () => {
    const fx = repo();
    const { name, params } = await ready(fx);
    const opts = { delegation: { delegation: "review" } } as const;
    await withWriteFailure(join(fx.root, ".nonllis/workspace/non/index.md"), async () => {
      expect((await fx.close(params, opts)).ok).toBe(false);
    });
    expect(existsSync(join(fx.root, PENDING))).toBe(true);
    const blocked = await fx.close(params, { delegation: { delegation: { warning: "conflict" } } });
    expect(blocked.ok).toBe(false);
    const resumed = await fx.close(params, opts);
    expect(resumed.ok, resumed.text).toBe(true);
    expect(await fx.close(params, opts)).toEqual(resumed);
    expect(singleCloseState(fx, name)).toMatchObject({ sessions: 1, archived: [name], closeCommits: 1 });
  });

  it.each([
    ["目录移动后", (fx: CloseTool, name: string) => `${fx.root}/.nonllis/tasks/archive/${month}/${name}/task.json`],
    ["日志追加后", (fx: CloseTool) => `${fx.root}/.nonllis/workspace/non/journal-1.md`],
    ["索引写入后", (fx: CloseTool) => `${fx.root}/.nonllis/workspace/non/index.md`],
  ])("%s中断，重试后只有一个归档、一条日志和一笔收尾提交", async (label, target) => {
    const fx = repo();
    const { name, params } = await ready(fx);
    const headBefore = fx.git(["rev-parse", "HEAD"]);
    await withWriteFailure(target(fx, name), async () => {
      const failed = await fx.close(params);
      expect(failed.ok, failed.text).toBe(false);
    }, label !== "目录移动后");
    expect(fx.git(["rev-parse", "HEAD"])).toBe(headBefore);
    expect(existsSync(join(fx.root, PENDING))).toBe(true);

    const recovered = await fx.close(params);
    expect(recovered.ok, recovered.text).toBe(true);
    expect(recovered.text).toContain(`Closed ${name}`);
    expect(existsSync(join(fx.root, PENDING))).toBe(false);
    const state = singleCloseState(fx, name);
    expect(state.sessions).toBe(1);
    expect(state.archived).toEqual([name]);
    expect(state.closeCommits).toBe(1);
    expect(fx.git(["status", "--porcelain"])).toBe("");
  });

  it.each([false, true])("升级后按旧计划原文恢复，日志已写入=%s", async written => {
    const fx = repo();
    const { name, oid, params } = await ready(fx);
    // 旧版接受的零修改结论必须原样恢复，改写原参会失去请求绑定。
    params.review.conclusion = "Reviewed patch passed. Changes requested" + (written ? ": 0." : " = 0");
    const path = ".nonllis/workspace/non/journal-1.md";
    await withWriteFailure(join(fx.root, path), async () => {
      expect((await fx.close(params)).text).toContain("simulated write failure");
    });

    // 模拟升级前已保存的计划。日志和索引必须配套，恢复时不能再次调用当前模板。
    const { data } = JSON.parse(fx.read(PENDING));
    const [journal, index] = data.journal;
    const title = JSON.parse(data.metadata).title;
    const legacy = [
      "", "", `## Session ${data.session}: ${title}`, `<!-- nonllis:session ${data.session} -->`, "",
      `**Date**: ${data.date}`, `**Task**: ${name}`, "**Branch**: `main`", "",
      "### Summary", "", params.summary, "", "### Decisions", "",
      `- independent review (${params.review.source}): ${params.review.conclusion}`, "",
      "### Git Commits", "", "| Hash | Message |", "|------|---------|", `| \`${oid}\` | feat: recover |`, "",
      "### Testing", "", ...params.tests.map(t => "- [OK] " + t), "", "### Status", "", "[OK] **Completed**", "",
    ].join("\n");
    journal.after = journal.before + legacy;
    index.after = index.after.replace(/~\d+ \| Active/, `~${journal.after.split("\n").length - 1} | Active`);
    fx.write(PENDING, JSON.stringify({ data, checksum: createHash("sha256").update(JSON.stringify(data)).digest("hex") }));
    if (written) fx.write(path, journal.after);

    const before = fx.read(PENDING);
    const other = { ...params, review: { ...params.review, conclusion: "Reviewed patch passed. No changes requested." } };
    expect((await fx.close(other)).ok).toBe(false);
    expect(fx.read(PENDING)).toBe(before);
    const recovered = await fx.close(params);
    expect(recovered.ok, recovered.text).toBe(true);
    expect(await fx.close(params)).toEqual(recovered);
    expect(fx.read(path)).toBe(journal.after);
    expect(fx.read(index.path)).toBe(index.after);
    expect(singleCloseState(fx, name)).toMatchObject({ sessions: 1, archived: [name], closeCommits: 1 });
  });

  it("恢复记录被改写时保留现场，拒绝异常内容", async () => {
    const fx = repo();
    const { params } = await ready(fx);
    const file = ".nonllis/workspace/non/journal-1.md";
    const before = fx.read(file);
    await withWriteFailure(join(fx.root, file), async () => {
      expect((await fx.close(params)).ok).toBe(false);
    });
    const pending = JSON.parse(fx.read(PENDING));
    pending.data.journal[0].after = "unexpected";
    fx.write(PENDING, JSON.stringify(pending));
    expect((await fx.close(params)).text).toContain("Invalid recovery file");
    expect(fx.read(file)).toBe(before);
  });

  it("提交完成但回执写入失败（pending 仍在）：仅凭磁盘与 Git 历史识别已完成，不重复提交", async () => {
    const fx = repo();
    const { name, params } = await ready(fx);
    const receipt = join(fx.root, ".nonllis/RUNTIME", `closed-${createHash("sha256").update(name).digest("hex")}.json`);
    await withWriteFailure(receipt, async () => {
      const first = await fx.close(params);
      expect(first.ok, first.text).toBe(false);
      expect(first.text).toContain("completion receipt");
    });
    expect(existsSync(join(fx.root, PENDING))).toBe(true);
    expect(existsSync(receipt)).toBe(false);
    expect(fx.git(["log", "-1", "--format=%s"])).toBe(`chore(task): ${name} 归档与 journal`);
    const state = singleCloseState(fx, name);
    expect(state.closeCommits).toBe(1);

    const replay = await fx.close(params);
    expect(replay.ok, replay.text).toBe(true);
    expect(replay.text).toContain(state.head);
    expect(existsSync(join(fx.root, PENDING))).toBe(false);
    expect(existsSync(receipt)).toBe(true);
    expect(singleCloseState(fx, name)).toEqual(state);
  });

  it("日志轮转时一次写入 journal-2.md 与 index.md，重放不产生第二条日志", async () => {
    const fx = repo();
    const { name, params } = await ready(fx);
    const journal1 = join(fx.root, ".nonllis/workspace/non/journal-1.md");
    writeFileSync(journal1, `${readFileSync(journal1, "utf8")}${"filler\n".repeat(2000)}`);
    fx.git(["add", "--", ".nonllis/workspace/non/journal-1.md"]);
    fx.git(["commit", "--only", "-q", "-m", "rotate journal", "--", ".nonllis/workspace/non/journal-1.md"]);
    expect(fx.git(["status", "--porcelain"])).toBe("");

    const first = await fx.close(params);
    expect(first.ok, first.text).toBe(true);
    expect(first.text).toContain("Journal: .nonllis/workspace/non/journal-2.md");
    expect(existsSync(join(fx.root, ".nonllis/workspace/non/journal-2.md"))).toBe(true);
    expect((journalText(fx).match(/^## Session \d+:/gm) ?? []).length).toBe(1);
    const state = singleCloseState(fx, name);

    const replay = await fx.close(params);
    expect(replay.ok, replay.text).toBe(true);
    expect(singleCloseState(fx, name)).toEqual(state);
  });

  it("pre-commit 钩子拒绝时零收尾提交且保留恢复记录，移除钩子后重试成功", async () => {
    const fx = repo();
    const { name, params } = await ready(fx);
    const hook = join(fx.root, ".git/hooks/pre-commit");
    writeFileSync(hook, "#!/bin/sh\necho 'hook rejects close' >&2\nexit 1\n", { mode: 0o755 });
    const headBefore = fx.git(["rev-parse", "HEAD"]);

    const rejected = await fx.close(params);
    expect(rejected.ok, rejected.text).toBe(false);
    expect(rejected.text).toContain("hook rejects close");
    expect(fx.git(["rev-parse", "HEAD"])).toBe(headBefore);
    expect(existsSync(join(fx.root, PENDING))).toBe(true);

    const ctx = {
      cwd: fx.cwd, ws: await resolveWorkspace(fx.exec, fx.cwd, "close-test"), exec: fx.exec, packageRoot: process.cwd(),
      capabilities: { host: "pi", workflow: "off", delegation: "review" } as const,
    };
    const pending = fx.read(PENDING);
    const view = await executeTool("nonllis_task", { action: "status" }, ctx);
    expect(view.ok && view.text).toContain("Pending close:");
    expect((await executeTool("nonllis_task", { ...params }, ctx)).ok).toBe(false);
    expect(fx.read(PENDING)).toBe(pending);
    expect(fx.git(["rev-parse", "HEAD"])).toBe(headBefore);
    writeFileSync(hook, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const recovered = await fx.close(params);
    expect(recovered.ok, recovered.text).toBe(true);
    expect(singleCloseState(fx, name).closeCommits).toBe(1);
    expect(existsSync(join(fx.root, PENDING))).toBe(false);
  });

  it("中断后索引被外部改写时拒绝恢复覆盖，报出需人工核对的路径", async () => {
    const fx = repo();
    const { name, params } = await ready(fx);
    await withWriteFailure(join(fx.root, ".nonllis/workspace/non/index.md"), async () => {
      expect((await fx.close(params)).ok).toBe(false);
    });
    expect(existsSync(join(fx.root, PENDING))).toBe(true);
    const index = join(fx.root, ".nonllis/workspace/non/index.md");
    const original = readFileSync(index, "utf8");
    writeFileSync(index, `${original}\nexternal edit\n`);
    const result = await fx.close(params);
    expect(result.ok, result.text).toBe(false);
    expect(result.text).toMatch(/Unexpected changes|Inspect before retrying/i);
    expect(readFileSync(index, "utf8")).toBe(`${original}\nexternal edit\n`);
  });

  it("同一仓两个并发 close 只有一个成功，另一个被锁拒绝且不覆盖内容", async () => {
    const fx = repo();
    const { name, params } = await ready(fx);
    const [first, second] = await Promise.all([fx.close(params), fx.close(params)]);
    const results = [first, second];
    expect(results.filter((r) => r.ok).length, JSON.stringify(results)).toBe(1);
    expect(results.some((r) => !r.ok && /Another close|in progress|EEXIST|lock/i.test(r.text)), JSON.stringify(results)).toBe(true);
    expect(singleCloseState(fx, name).closeCommits).toBe(1);
    expect(singleCloseState(fx, name).sessions).toBe(1);
  });
});
