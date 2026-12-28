/**
 * nonllis_task close 的主路径与写前拒绝测试。
 * 全部在真实临时 git 仓里通过 executeTool 调用，验证归档、日志、索引和收尾提交的实际落盘。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readlinkSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { localDate } from "../../extensions/nonllis/tasks.ts";
import { runClose } from "../../extensions/nonllis/close.ts";
import { fallbackWorkspace } from "../../extensions/nonllis/workspace.ts";
import { createStartedTask, makeCloseRepo, type CloseParams, type CloseTool } from "../fixtures/close.ts";

const cleanup: CloseTool[] = [];
afterEach(() => {
  for (const fx of cleanup.splice(0)) fx.cleanup();
  vi.restoreAllMocks();
});

function repo(): CloseTool {
  const fx = makeCloseRepo();
  cleanup.push(fx);
  return fx;
}

function params(name: string, oid: string, extra?: Partial<CloseParams>): CloseParams {
  return {
    action: "close",
    name,
    summary: "完成自动收尾验证",
    tests: ["npm test -- close 通过", "npm run typecheck 通过"],
    review: {
      kind: "independent",
      outcome: "passed",
      source: "acp_reviewer: close-verify-thread",
      conclusion: "独立评审逐行核对归档预检、日志索引与收尾提交路径，全部通过，无遗留问题",
      commits: [oid],
    },
    ...extra,
  };
}

/** 通过 create/start 建任务，将活动任务与工作文件一起提交。 */
async function ready(
  fx: CloseTool,
  slug = "auto-close",
  opts?: { tier?: "trivial" | "normal" | "large"; message?: string; files?: string[] },
): Promise<{ name: string; oid: string }> {
  const name = await createStartedTask(fx, slug, { tier: opts?.tier });
  const oid = fx.commit(
    opts?.message ?? `feat: implement ${slug}\n\nTask: ${name}`,
    opts?.files ?? ["src/feature.ts"],
    fx.root,
    [`.nonllis/tasks/${name}`],
  );
  return { name, oid };
}

function assertCloseSuccess(text: string, name: string, oid: string): { session: number; closeOut: string } {
  expect(text).toContain(`Closed ${name}`);
  expect(text).toMatch(/Work commits: 1\b/);
  expect(text).toContain(oid);
  const closeOut = /Close-out: ([0-9a-f]{40})/.exec(text)?.[1];
  expect(closeOut, text).toBeTruthy();
  const session = Number(/Session: (\d+)/.exec(text)?.[1]);
  expect(Number.isFinite(session), text).toBe(true);
  expect(text).toMatch(/\.nonllis\/tasks\/archive\/\d{4}-\d{2}\//);
  expect(text).toMatch(/\.nonllis\/workspace\/non\/journal/);
  expect(text).toContain("index.md");
  return { session, closeOut: closeOut! };
}

describe("nonllis_task close 成功路径", () => {
  it.each([
    ["trivial", ["src/copy.ts"], false],
    ["normal", ["src/fix.ts", "src/fix.test.ts"], false],
    ["normal", ["src/fix.ts"], true],
    ["normal", ["src/fix.ts", "tests/fix.test.ts"], true],
    ["large", ["src/fix.ts", "src/fix.test.ts"], true],
  ] as const)("review 模式按原门槛核对 %s %j", async (tier, files, required) => {
    const fx = repo();
    const { name, oid } = await ready(fx, "review-mode", { tier, files: [...files] });
    const opts = { delegation: { delegation: "review" } } as const;
    const independent = params(name, oid);
    const self = params(name, oid, { review: {
      kind: "self", outcome: "passed", commits: [oid],
      conclusion: "逐行复核本次变更和回归测试，完整验证通过",
    } });
    if (required) {
      const rejected = await fx.close(self, opts);
      expect(rejected.ok, rejected.text).toBe(false);
      expect(rejected.text).toContain("independent review");
      for (const bad of [
        { source: undefined }, { outcome: "failed" as const },
        { conclusion: "评审已启动" }, { commits: [fx.git(["rev-parse", "HEAD^"])] },
      ]) {
        const result = await fx.close({ ...independent, review: { ...independent.review, ...bad } }, opts);
        expect(result.ok, result.text).toBe(false);
      }
      expect(fx.git(["status", "--porcelain"])).toBe("");
      expect(fx.git(["rev-parse", "HEAD"])).toBe(oid);
    }
    const accepted = required ? independent : self;
    accepted.decisions = ["dispatch: worker=0 reviewer=" + (required ? 1 : 0)];
    accepted.next = ["复查使用反馈"];
    const result = await fx.close(accepted, opts);
    expect(result.ok, result.text).toBe(true);
    const { closeOut } = assertCloseSuccess(result.text, name, oid);
    const journal = fx.read(".nonllis/workspace/non/journal-1.md");
    for (const value of [oid, name, accepted.summary, ...accepted.tests, ...accepted.decisions, ...accepted.next,
      accepted.review.conclusion, accepted.review.kind + " review"]) {
      expect(journal).toContain(value);
    }
    if (required) expect(journal).toContain(independent.review.source!);
    expect(journal).not.toContain("[OK]");
    expect(await fx.close(accepted, opts)).toEqual(result);
    expect(fx.git(["rev-parse", "HEAD"])).toBe(closeOut);
  });

  it("原子写不覆盖同名临时文件或跟随已有链接", async () => {
    const fx = repo();
    const { name, oid } = await ready(fx);
    const path = ".nonllis/workspace/non/";
    const file = path + "index.md.tmp-" + process.pid;
    const link = join(fx.root, path + "journal-1.md.tmp-" + process.pid);
    fx.write(file, "keep");
    symlinkSync("index.md.tmp-" + process.pid, link);
    const result = await fx.close(params(name, oid));
    expect(result.ok, result.text).toBe(true);
    expect(fx.read(file)).toBe("keep");
    expect(readlinkSync(link)).toBe("index.md.tmp-" + process.pid);
  });

  it("一次调用完成归档、日志、索引与收尾提交，保留无关暂存、未暂存及 untracked", async () => {
    const fx = repo();
    const { name, oid } = await ready(fx);
    fx.write("staged.txt", "staged\n");
    fx.git(["add", "--", "staged.txt"]);
    fx.write("tracked.txt", "dirty\n");
    fx.git(["add", "--", "tracked.txt"]);
    fx.commit("unrelated tracked", ["tracked.txt"], fx.root, [], true);
    fx.write("staged2.txt", "staged2\n");
    fx.git(["add", "--", "staged2.txt"]);
    fx.write("tracked.txt", "unstaged change\n");
    fx.write("untracked.txt", "untracked\n");
    const stagedBefore = fx.git(["diff", "--cached", "--name-only"]);
    expect(stagedBefore).toContain("staged2.txt");
    const statusBefore = fx.git(["status", "--porcelain"]);
    const headBefore = fx.git(["rev-parse", "HEAD"]);

    const result = await fx.close(params(name, oid));
    expect(result.ok, result.text).toBe(true);
    const { session, closeOut } = assertCloseSuccess(result.text, name, oid);

    expect(fx.git(["rev-parse", "HEAD"])).toBe(closeOut);
    const closeFiles = fx.git(["diff-tree", "--no-commit-id", "--name-status", "-r", closeOut]).split("\n");
    const paths = closeFiles.map((line) => line.split("\t").slice(1).join("\t"));
    expect(paths).toContain(`.nonllis/tasks/${name}/task.json`);
    expect(paths).toContain(`.nonllis/tasks/${name}/prd.md`);
    const month = localDate().slice(0, 7);
    expect(paths).toContain(`.nonllis/tasks/archive/${month}/${name}/task.json`);
    expect(paths.some((path) => path.includes("journal"))).toBe(true);
    expect(paths).toContain(".nonllis/workspace/non/index.md");
    expect(paths.every((path) => path.startsWith(".nonllis/"))).toBe(true);
    expect(fx.git(["show", "-s", "--format=%B", closeOut])).not.toContain(`Task: ${name}`);

    expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(false);
    const archived = JSON.parse(fx.read(`.nonllis/tasks/archive/${month}/${name}/task.json`));
    expect(archived.status).toBe("completed");
    expect(fx.read(".nonllis/workspace/non/journal-1.md")).toContain(`## Session ${session}:`);
    expect(fx.read(".nonllis/workspace/non/journal-1.md")).toContain(oid);
    expect(fx.read(".nonllis/workspace/non/index.md")).toContain(`| ${session} |`);
    expect(existsSync(join(fx.root, ".nonllis/RUNTIME/active-task"))).toBe(false);
    expect(fx.git(["diff", "--cached", "--name-only"])).toBe(stagedBefore);
    expect(fx.git(["status", "--porcelain"])).toBe(statusBefore);
    expect(fx.git(["rev-parse", `${headBefore}`])).toBe(headBefore);
  });

  it("重复调用同一请求识别已完成状态，不产生第二个归档、日志或提交", async () => {
    const fx = repo();
    const { name, oid } = await ready(fx);
    const first = await fx.close(params(name, oid));
    expect(first.ok, first.text).toBe(true);
    const head = fx.git(["rev-parse", "HEAD"]);
    const journal = fx.read(".nonllis/workspace/non/journal-1.md");
    const sessions = (journal.match(/^## Session \d+:/gm) ?? []).length;
    const month = localDate().slice(0, 7);
    const archived = readdirSync(join(fx.root, ".nonllis/tasks/archive", month));

    const replay = await fx.close(params(name, oid));
    expect(replay.ok, replay.text).toBe(true);
    expect(replay.text).toContain(`Closed ${name}`);
    expect(fx.git(["rev-parse", "HEAD"])).toBe(head);
    expect(fx.read(".nonllis/workspace/non/journal-1.md")).toBe(journal);
    expect((fx.read(".nonllis/workspace/non/journal-1.md").match(/^## Session \d+:/gm) ?? []).length).toBe(sessions);
    expect(readdirSync(join(fx.root, ".nonllis/tasks/archive", month))).toEqual(archived);
  });

  it("结论声明暂缓或状态未通过时拒绝收尾，不提前提交、归档或记日志", async () => {
    const fx = repo();
    const { name, oid } = await ready(fx);
    const head = fx.git(["rev-parse", "HEAD"]);
    const journal = fx.read(".nonllis/workspace/non/journal-1.md");
    const deferred = await fx.close({
      ...params(name, oid),
      review: {
        ...params(name, oid).review,
        outcome: "failed",
        conclusion: "待评审：用户暂缓收尾，等待补充验证后再归档",
      },
    });
    expect(deferred.ok, deferred.text).toBe(false);
    expect(fx.git(["rev-parse", "HEAD"])).toBe(head);
    expect(fx.read(".nonllis/workspace/non/journal-1.md")).toBe(journal);
    expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
  });
});

describe("nonllis_task close 写前拒绝", () => {
  it("逐项核实校验和复核，待评审或失败时不归档、不记日志、不提交", async () => {
    const fx = repo();
    const { name, oid } = await ready(fx, "results", { tier: "large" });
    const input = params(name, oid);
    const journal = ".nonllis/workspace/non/journal-1.md";
    const before = fx.read(journal);
    for (const tests of [["通过。"], ["PASS."], ["npm test：通过 2 项，未通过 1 项"], ["npm test：通过 0 项 失败 1 项"], ["npm test：通过 2 项 失败 1 项"],
      ["npm test"], ["npm test 2 passed, 1 not passed"], ["npm test 失败，退出码 1"], ["npm test：1 项失败，2 项通过"],
      ["npm test 通过", "typecheck 失败"], ["npm test 通过，10 项失败"],
      ["npm test：通过 2 项，失败用例 1 项"], ["npm test: 2 passed, 1 failed"]]) {
      const rejected = await fx.close({ ...input, tests });
      expect(rejected.ok, rejected.text).toBe(false);
      expect(rejected.text).toContain("Each test");
    }
    for (const conclusion of ["独立评审核心不变量未通过 1 项", "独立评审已通过", "独立评审启动成功", "独立评审未能通过，需修复", "独立评审已启动，尚未返回", "独立评审进行中", "验收失败，需修复", "测试通过，评审进行中"]) {
      const rejected = await fx.close({ ...input, review: { ...input.review, conclusion } });
      expect(rejected.ok, rejected.text).toBe(false);
      expect(rejected.text).toContain("review.conclusion");
    }
    expect(fx.git(["rev-parse", "HEAD"])).toBe(oid);
    expect(fx.read(journal)).toBe(before);
    expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
    expect(existsSync(join(fx.root, ".nonllis/tasks/archive"))).toBe(false);
    const ok = await fx.close({
      ...input,
      tests: ["npm test 通过，0 项失败", "npm test：通过 2 项，失败 0 项", "npm test -- finish-failures passed",
        "npm test：通过 2 项 失败 0 项", "npm test: 2 passed 0 failed", "npm test：通过 2 项，未通过 0 项"],
      review: { ...input.review, conclusion: "独立评审检查核心不变量通过" },
    });
    expect(ok.ok, ok.text).toBe(true);
  });

  it.each([
    ["缺少独立评审来源", (p: CloseParams) => { delete p.review.source; }],
    ["评审结论只有 DONE", (p: CloseParams) => { p.review.conclusion = "DONE"; }],
    ["评审失败", (p: CloseParams) => {
      p.review.conclusion = "独立评审发现缺陷，未通过，阻塞收尾";
      p.review.outcome = "failed";
    }],
    ["工作 OID 不全", (p: CloseParams) => { p.review.commits = [p.review.commits[0].slice(0, 8)]; }],
    ["空提交清单", (p: CloseParams) => { p.review.commits = []; }],
  ])("%s 时零写盘", async (_label, mutate) => {
    const fx = repo();
    const { name, oid } = await ready(fx);
    const p = params(name, oid);
    mutate(p);
    const head = fx.git(["rev-parse", "HEAD"]);
    const journal = fx.read(".nonllis/workspace/non/journal-1.md");
    const result = await fx.close(p);
    expect(result.ok, result.text).toBe(false);
    expect(fx.git(["rev-parse", "HEAD"])).toBe(head);
    expect(fx.read(".nonllis/workspace/non/journal-1.md")).toBe(journal);
    expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
  });

  it.each(["缺归属", "多列", "漏列", "查询中断"])("工作清单%s时提示对应的复核方法，不代填 OID", async kind => {
    const fx = repo();
    const { name, oid } = await ready(fx, "match", kind === "缺归属" ? { message: "feat: unrelated" } : {});
    const input = params(name, oid);
    if (kind === "多列") input.review.commits.push("a".repeat(40));
    if (kind === "漏列") fx.commit(`fix: more work\n\nTask: ${name}`, ["src/next.ts"]);
    const head = fx.git(["rev-parse", "HEAD"]);
    const original = [...input.review.commits];
    const result = await runClose({ ...input }, fallbackWorkspace(fx.root, "close-test"), async (cmd, args, opts) => {
      const out = await fx.exec(cmd, args, opts);
      return kind === "查询中断" && args[0] === "log" ? { ...out, killed: true } : out;
    });
    expect(result.ok).toBe(false);
    const message = result.ok ? result.text : result.error;
    if (kind === "缺归属") expect(message).toContain("Task: " + name);
    if (kind === "查询中断") expect(message).toContain("Git history");
    if (kind === "漏列") expect(message).toContain("revalidate and review");
    if (kind === "多列") expect(message).toContain("extra OID");
    expect(input.review.commits).toEqual(original);
    expect(fx.git(["rev-parse", "HEAD"])).toBe(head);
    expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
    expect(existsSync(join(fx.root, ".nonllis/RUNTIME/close-pending.json"))).toBe(false);
  });

  it("Git 清单中断、评审后追加工作、目标为符号链接时均拒绝写入", async () => {
    const fx = repo();
    const { name, oid } = await ready(fx);
    const input = params(name, oid);
    const result = await runClose({ ...input }, fallbackWorkspace(fx.root, "close-test"), async (cmd, args, opts) => {
      const out = await fx.exec(cmd, args, opts);
      return args[0] === "log" ? { ...out, killed: true } : out;
    });
    expect(result.ok ? result.text : result.error).toContain("Incomplete work commit list");
    const next = fx.commit(`fix: subsequent work\n\nTask: ${name}`, ["src/next.ts"]);
    expect((await fx.close(input)).text).toContain("review.commits");
    input.review.commits.push(next);
    symlinkSync(fx.root, join(fx.root, ".nonllis/tasks/archive"), "dir");
    expect((await fx.close(input)).text).toContain("symbolic link");
    expect(fx.git(["rev-parse", "HEAD"])).toBe(next);
    expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
    expect(existsSync(join(fx.root, ".nonllis/RUNTIME/close-pending.json"))).toBe(false);
  });

  it("工作提交含 wip: 或尚未合入 HEAD 时拒绝", async () => {
    for (const kind of ["wip", "unmerged"] as const) {
      const fx = repo();
      const name = await createStartedTask(fx, kind);
      const oid = fx.commit(`${kind === "wip" ? "wip" : "feat"}: work\n\nTask: ${name}`, ["src/work.ts"], fx.root, [`.nonllis/tasks/${name}`]);
      const input = params(name, oid);
      if (kind === "unmerged") {
        fx.git(["checkout", "-q", "-b", "feature"]);
        input.review.commits.push(fx.commit(`feat: complete\n\nTask: ${name}`, ["src/done.ts"]));
        fx.git(["checkout", "-q", "main"]);
      }
      const before = fx.git(["rev-parse", "HEAD"]);
      const result = await fx.close(input);
      expect(result.text).toContain(kind === "wip" ? "checkpoint" : "merge-base");
      expect(result.ok, result.text).toBe(false);
      expect(fx.git(["rev-parse", "HEAD"])).toBe(before);
      expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
    }
  });

  it("非主检出、派发配置异常或目标路径有未纳入改动时拒绝", async () => {
    const fx = repo();
    const { name, oid } = await ready(fx);
    const head = fx.git(["rev-parse", "HEAD"]);

    fx.git(["worktree", "add", "-q", "-b", "branch-close", join(fx.root, "..", `${fx.root.split("/").pop()}-wt`)]);
    const wt = join(fx.root, "..", `${fx.root.split("/").pop()}-wt`);
    const inWt = await fx.close(params(name, oid), { cwd: wt });
    expect(inWt.ok, inWt.text).toBe(false);
    expect(fx.git(["rev-parse", "HEAD"])).toBe(head);
    fx.git(["worktree", "remove", "--force", wt]);

    const broken = await fx.close(params(name, oid), { delegation: { delegation: { warning: "marker corrupted" } } });
    expect(broken.ok, broken.text).toBe(false);

    fx.write(".nonllis/workspace/non/index.md", "external edit\n");
    const dirtyTarget = await fx.close(params(name, oid));
    expect(dirtyTarget.ok, dirtyTarget.text).toBe(false);
    expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
  });

  it("评审档位与派发开关：trivial 自检、normal 阈值、self 与独立评审", async () => {
    const trivial = repo();
    const t = await ready(trivial, "trivial-self", { tier: "trivial" });
    const selfParams = params(t.name, t.oid, {
      review: {
        kind: "self",
        outcome: "passed",
        conclusion: "逐行自检 src/feature.ts 并执行全量校验，逐项核对通过，无遗留问题",
        commits: [t.oid],
      },
    });
    expect((await trivial.close(selfParams)).ok, "trivial self-check").toBe(true);

    const off = repo();
    const o = await ready(off, "off-self", { tier: "large" });
    const offIndependent = await off.close(params(o.name, o.oid), { delegation: { delegation: "off" } });
    expect(offIndependent.ok, offIndependent.text).toBe(false);
    const offSelf = await off.close(params(o.name, o.oid, {
      review: {
        kind: "self",
        outcome: "passed",
        conclusion: "逐行自检所有改动并执行全量校验，独立评审已明确关闭，核对通过",
        commits: [o.oid],
      },
    }), { delegation: { delegation: "off" } });
    expect(offSelf.ok, offSelf.text).toBe(true);

    const large = repo();
    const l = await ready(large, "large-self", { tier: "large" });
    const wrong = await large.close(params(l.name, l.oid, {
      review: { kind: "self", outcome: "passed", conclusion: "逐行自检全部改动并执行全量校验，核对通过", commits: [l.oid] },
    }));
    expect(wrong.ok, wrong.text).toBe(false);
    const right = await large.close(params(l.name, l.oid));
    expect(right.ok, right.text).toBe(true);
  });
});

it("选择性收尾拒绝在宿主核验后换到未评审的 HEAD", async () => {
  const fx = repo();
  const { name, oid } = await ready(fx);
  fx.commit("chore: concurrent dependency", ["dependency.txt"]);
  const result = await runClose({ ...params(name, oid) }, fallbackWorkspace(fx.root, "close-test"),
    fx.exec, "review", undefined, { head: oid, branch: "main", preview: () => "unexpected" });
  expect(result.ok ? result.text : result.error).toContain("Verified close base changed");
  expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
  expect(existsSync(join(fx.root, ".nonllis/RUNTIME/close-pending.json"))).toBe(false);
});

it("选择性草稿的路径限制在保存恢复计划之前检查", async () => {
  const fx = repo();
  const { name } = await ready(fx);
  const oid = fx.commit("chore: add notes", [`.nonllis/tasks/${name}/review notes.md`]);
  const work = fx.git(["rev-parse", "HEAD^"]);
  const result = await runClose({ ...params(name, work) }, fallbackWorkspace(fx.root, "close-test"),
    fx.exec, "review", undefined, { head: oid, branch: "main", preview({ paths }) {
      if (paths.some(path => path.includes(" "))) throw Error("Unsafe draft selector");
      return "";
    } });
  expect(result.ok ? result.text : result.error).toContain("Unsafe draft selector");
  expect(existsSync(join(fx.root, ".nonllis/tasks", name))).toBe(true);
  expect(existsSync(join(fx.root, ".nonllis/RUNTIME/close-pending.json"))).toBe(false);
});
