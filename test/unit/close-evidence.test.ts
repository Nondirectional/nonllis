/**
 * close-evidence 单测：入参校验、工作提交清单与祖先核实、评审门禁判定。
 * 全部 git 写入只发生在临时仓；exec 走注入的 closeExec，不绕过 ExecFn。
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { validateCloseInput, verifyEvidence, type CloseInput } from "../../extensions/nonllis/close-evidence.ts";
import { fallbackWorkspace } from "../../extensions/nonllis/workspace.ts";
import type { ExecFn, TaskCommit } from "../../extensions/nonllis/git.ts";
import type { TaskJson } from "../../extensions/nonllis/tasks.ts";
import { closeExec } from "../fixtures/close.ts";

const NAME = "12-23-evidence-demo";
const OID_A = "a".repeat(40);
const OID_B = "b".repeat(40);
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function gitSync(args: string[], cwd: string): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(abs.slice(0, abs.lastIndexOf("/")), { recursive: true });
    writeFileSync(abs, content, "utf8");
  }
}

function initRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "nonllis-evidence-"));
  tempDirs.push(root);
  gitSync(["init", "-q", "-b", "main"], root);
  gitSync(["config", "user.email", "t@e.com"], root);
  gitSync(["config", "user.name", "t"], root);
  writeFiles(root, { "README.md": "# fixture\n" });
  gitSync(["add", "--", "README.md"], root);
  gitSync(["commit", "-q", "-m", "init"], root);
  return root;
}

function commitFiles(root: string, files: Record<string, string>, message = `feat: 实现\n\nTask: ${NAME}\n`): string {
  writeFiles(root, files);
  gitSync(["add", "--", ...Object.keys(files)], root);
  gitSync(["commit", "-q", "-m", message], root);
  return gitSync(["rev-parse", "HEAD"], root);
}

function makeRepo(files: Record<string, string> = { "src/feature.ts": "x\n", "src/feature.test.ts": "y\n" }): {
  root: string; oid: string; subject: string; exec: ExecFn;
} {
  const root = initRepo();
  return { root, oid: commitFiles(root, files), subject: "feat: 实现", exec: closeExec };
}

function taskJson(overrides: Partial<TaskJson> = {}): TaskJson {
  return {
    name: NAME, title: "证据核实", status: "in_progress", created_at: "2026-12-23",
    completed_at: null, branch: "main", parent: null, notes: "",
    tier: "normal", tier_base: "normal", ...overrides,
  };
}

function validParams(): Record<string, unknown> {
  return {
    action: "close", name: NAME, summary: "实现证据核实", tests: ["npm test -- close-evidence 通过"],
    review: {
      kind: "independent", outcome: "passed", source: "acp_reviewer thread #review-1",
      conclusion: "独立评审复查了排序改动和回归用例，未发现遗留问题", commits: [OID_A],
    },
  };
}

function validInput(overrides: Partial<CloseInput["review"]> = {}): CloseInput {
  return validateCloseInput({ ...validParams(), review: { ...(validParams().review as object), ...overrides } });
}

function work(oid: string, root: string, subject = "feat: 实现"): TaskCommit & { root: string } {
  return { oid, root, subject };
}

function selfInput(oid: string, conclusion = "逐行自检所有改动并执行全量校验，逐项核对通过，无遗留问题"): CloseInput {
  return validInput({ kind: "self", source: undefined, commits: [oid], conclusion });
}

function independentInput(oid: string): CloseInput {
  return validInput({ commits: [oid] });
}

describe("validateCloseInput", () => {
  it("接受 action: close 并规范化，保留可选字段", () => {
    expect(validateCloseInput({ ...validParams(), decisions: ["采用独立评审"], next: ["观察日志"] })).toEqual({
      name: NAME, summary: "实现证据核实", tests: ["npm test -- close-evidence 通过"],
      decisions: ["采用独立评审"], next: ["观察日志"], review: validParams().review,
    });
  });

  it("测试名中的 failures 和 wip 不是失败结果", () => {
    const tests = ["npm test -- finish-failures 通过", "npm test -- wip 通过"];
    expect(validateCloseInput({ ...validParams(), tests }).tests).toEqual(tests);
  });

  it.each([
    ["缺 name", { ...validParams(), name: "" }],
    ["失败命令", { ...validParams(), tests: ["npm test 失败"] }],
    ["校验失败", { ...validParams(), tests: ["失败"] }],
    ["校验未通过", { ...validParams(), tests: ["npm test failed"] }],
    ["tests 为空", { ...validParams(), tests: [] }],
    ["outcome 非 passed", { ...validParams(), review: { ...(validParams().review as object), outcome: "failed" } }],
    ["缺独立来源", { ...validParams(), review: { ...(validParams().review as object), source: undefined } }],
    ["短 OID", { ...validParams(), review: { ...(validParams().review as object), commits: [OID_A.slice(0, 8)] } }],
    ["重复 OID", { ...validParams(), review: { ...(validParams().review as object), commits: [OID_A, OID_A] } }],
    ["错误 action", { ...validParams(), action: "archive" }],
  ])("拒绝：%s", (_label, params) => {
    expect(() => validateCloseInput(params)).toThrow();
  });
});

describe("verifyEvidence：提交证据", () => {
  it("完整 OID、已入 HEAD 且集合严格相等时通过（trivial 单层自检）", async () => {
    const repo = makeRepo();
    await expect(verifyEvidence(
      selfInput(repo.oid), taskJson({ tier: "trivial", tier_base: "trivial" }),
      fallbackWorkspace(repo.root, "t"), repo.exec, "off", [work(repo.oid, repo.root)],
    )).resolves.toBeUndefined();
  });

  it("未合入 main 的工作提交拒绝，且 main 不被移动", async () => {
    const repo = makeRepo({ "src/feature.ts": "x\n" });
    const mainOid = repo.oid;
    gitSync(["checkout", "-q", "-b", "feature"], repo.root);
    const branchOid = commitFiles(repo.root, { "src/feature.ts": "branch\n" });
    gitSync(["checkout", "-q", "main"], repo.root);
    await expect(verifyEvidence(
      selfInput(branchOid), taskJson({ tier: "trivial", tier_base: "trivial" }),
      fallbackWorkspace(repo.root, "t"), repo.exec, "off", [work(branchOid, repo.root)],
    )).rejects.toThrow(/merge-base/);
    expect(gitSync(["rev-parse", "HEAD"], repo.root)).toBe(mainOid);
  });

  it("缺 Task 归属行或存在冲突 Task 行时拒绝", async () => {
    const root = initRepo();
    const noTrailer = commitFiles(root, { "src/a.ts": "a\n" }, "feat: no trailer");
    await expect(verifyEvidence(
      selfInput(noTrailer), taskJson({ tier: "trivial", tier_base: "trivial" }),
      fallbackWorkspace(root, "t"), closeExec, "off", [work(noTrailer, root, "feat: no trailer")],
    )).rejects.toThrow(/missing the exact/);
    const titleOnly = commitFiles(root, { "src/a.ts": "title" }, `Task: ${NAME}`);
    await expect(verifyEvidence(
      selfInput(titleOnly), taskJson(), fallbackWorkspace(root), closeExec, "off", [work(titleOnly, root, `Task: ${NAME}`)],
    )).rejects.toThrow(/missing the exact/);
    const conflict = commitFiles(root, { "src/a.ts": "b\n" }, `feat: conflict\n\nTask: ${NAME}\nTask: 12-23-other\n`);
    await expect(verifyEvidence(
      selfInput(conflict), taskJson({ tier: "trivial", tier_base: "trivial" }),
      fallbackWorkspace(root, "t"), closeExec, "off", [work(conflict, root, "feat: conflict")],
    )).rejects.toThrow(/conflicting Task/);
  });

  it("短 OID、相对 root、重复提交与清单不一致均拒绝", async () => {
    const repo = makeRepo();
    const ws = fallbackWorkspace(repo.root, "t");
    const base = taskJson({ tier: "trivial", tier_base: "trivial" });
    await expect(verifyEvidence(selfInput(repo.oid), base, ws, repo.exec, "off", [work(repo.oid.slice(0, 8), repo.root)])).rejects.toThrow(/incomplete/);
    await expect(verifyEvidence(selfInput(repo.oid), base, ws, repo.exec, "off", [work(repo.oid, "relative/path")])).rejects.toThrow(/absolute root/);
    await expect(verifyEvidence(selfInput(repo.oid), base, ws, repo.exec, "off", [work(repo.oid, repo.root), work(repo.oid, repo.root)])).rejects.toThrow(/listed more than once/);
    const extra = validInput({ kind: "self", source: undefined, commits: [repo.oid, OID_B] });
    await expect(verifyEvidence(extra, base, ws, repo.exec, "off", [work(repo.oid, repo.root)])).rejects.toThrow(/exactly/);
  });

  it("全部 git 查询走注入 exec，且 cwd 指向所属仓", async () => {
    const repo = makeRepo();
    const calls: Array<{ args: string[]; cwd?: string }> = [];
    const recording: ExecFn = async (command, args, options) => {
      calls.push({ args, cwd: options?.cwd });
      return closeExec(command, args, options);
    };
    await expect(verifyEvidence(
      selfInput(repo.oid), taskJson({ tier: "trivial", tier_base: "trivial" }),
      fallbackWorkspace(repo.root, "t"), recording, "off", [work(repo.oid, repo.root)],
    )).resolves.toBeUndefined();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.cwd === repo.root)).toBe(true);
  });
});

describe("verifyEvidence：评审门禁", () => {
  it("配置异常、worktree、降档均拒绝", async () => {
    const repo = makeRepo();
    const list = [work(repo.oid, repo.root)];
    const ws = fallbackWorkspace(repo.root, "t");
    await expect(verifyEvidence(selfInput(repo.oid), taskJson({ tier: "trivial", tier_base: "trivial" }), ws, repo.exec, { warning: "bad marker" }, list)).rejects.toThrow(/delegation configuration/);
    await expect(verifyEvidence(selfInput(repo.oid), taskJson({ tier: "trivial", tier_base: "trivial" }), { ...ws, isWorktree: true }, repo.exec, "off", list)).rejects.toThrow(/main checkout/);
    await expect(verifyEvidence(selfInput(repo.oid), taskJson({ tier: "trivial", tier_base: "large" }), ws, repo.exec, "off", list)).rejects.toThrow(/tier was lowered/);
  });

  it("拒绝 DONE / passed / 未通过 / 暂缓，但不误伤无阻塞、0 failures、失败路径验证通过", async () => {
    const repo = makeRepo();
    const list = [work(repo.oid, repo.root)];
    const ws = fallbackWorkspace(repo.root, "t");
    const base = taskJson({ tier: "trivial", tier_base: "trivial" });
    for (const conclusion of [
      "PASS", "独立评审已启动，等待结果", "无法验证，仍有阻断问题",
      "DONE", "passed", "评审已启动", "review started", "DONE passed 通过", "独立评审通过", "独立评审发现缺陷，未通过，阻塞收尾",
      "用户暂缓收尾，等待补充验证后再归档", "review failed: found defects", "待评审",
    ]) {
      expect(() => selfInput(repo.oid, conclusion)).toThrow(/conclusion/);
      const unchecked = selfInput(repo.oid);
      unchecked.review.conclusion = conclusion;
      await expect(verifyEvidence(unchecked, base, ws, repo.exec, "off", list)).rejects.toThrow(/conclusion/);
    }
    const ok = selfInput(repo.oid, "逐行复核 diff，未发现问题，没有发现缺陷，无任何问题，无阻塞，0 failures，no unresolved issues，checked error handling，失败路径验证通过");
    await expect(verifyEvidence(ok, base, ws, repo.exec, "off", list)).resolves.toBeUndefined();
  });

  it("关闭派发允许全档自检，独立证据在关闭时不放行；开启时 large 强制独立评审", async () => {
    const repo = makeRepo();
    const list = [work(repo.oid, repo.root)];
    const ws = fallbackWorkspace(repo.root, "t");
    await expect(verifyEvidence(selfInput(repo.oid), taskJson({ tier: "large", tier_base: "large" }), ws, repo.exec, "off", list)).resolves.toBeUndefined();
    await expect(verifyEvidence(independentInput(repo.oid), taskJson({ tier: "large", tier_base: "large" }), ws, repo.exec, "off", list)).rejects.toThrow(/self-check/);
    await expect(verifyEvidence(selfInput(repo.oid), taskJson({ tier: "large", tier_base: "large" }), ws, repo.exec, "on", list)).rejects.toThrow(/independent review/);
    await expect(verifyEvidence(independentInput(repo.oid), taskJson({ tier: "large", tier_base: "large" }), ws, repo.exec, "on", list)).resolves.toBeUndefined();
  });

  it("normal 单层带测试可自检；跨层、无新增测试（含纯文档）、>300 行、不变量强制独立评审", async () => {
    const wsFor = (repo: { root: string }) => fallbackWorkspace(repo.root, "t");
    const single = makeRepo({ "src/feature.ts": "x\n", "src/feature.test.ts": "y\n" });
    await expect(verifyEvidence(selfInput(single.oid), taskJson(), wsFor(single), single.exec, "on", [work(single.oid, single.root)])).resolves.toBeUndefined();

    const cross = makeRepo({ "src/feature.ts": "x\n", "test/feature.test.ts": "y\n" });
    await expect(verifyEvidence(selfInput(cross.oid), taskJson(), wsFor(cross), cross.exec, "on", [work(cross.oid, cross.root)])).rejects.toThrow(/跨层/);

    const docs = makeRepo({ "docs/guide.md": "guide\n" });
    await expect(verifyEvidence(selfInput(docs.oid), taskJson(), wsFor(docs), docs.exec, "on", [work(docs.oid, docs.root)])).rejects.toThrow(/无新增测试覆盖/);

    const spec = makeRepo({ ".nonllis/spec/close.md": "spec\n" });
    await expect(verifyEvidence(selfInput(spec.oid), taskJson(), wsFor(spec), spec.exec, "on", [work(spec.oid, spec.root)])).rejects.toThrow(/无新增测试覆盖/);

    const meta = makeRepo({ [`.nonllis/tasks/${NAME}/prd.md`]: "prd\n" });
    await expect(verifyEvidence(selfInput(meta.oid), taskJson(), wsFor(meta), meta.exec, "on", [work(meta.oid, meta.root)])).rejects.toThrow(/无新增测试覆盖/);

    const deletedTest = makeRepo({ "src/feature.ts": "x\n", "src/feature.test.ts": "old\n" });
    commitFiles(deletedTest.root, { "src/feature.test.ts": "" });
    const deletedOid = gitSync(["rev-parse", "HEAD"], deletedTest.root);
    await expect(verifyEvidence(selfInput(deletedOid), taskJson(), wsFor(deletedTest), deletedTest.exec, "on", [work(deletedOid, deletedTest.root)])).rejects.toThrow(/无新增测试覆盖/);

    const bigRoot = initRepo();
    commitFiles(bigRoot, { "src/a.ts": "x\n", "src/a.test.ts": "y\n" });
    const c1 = commitFiles(bigRoot, { "src/a.ts": `${"x\n".repeat(160)}` });
    const c2 = commitFiles(bigRoot, { "src/a.ts": `${"x\n".repeat(320)}` });
    const bigInput = validInput({ kind: "self", source: undefined, commits: [c1, c2] });
    await expect(verifyEvidence(bigInput, taskJson(), fallbackWorkspace(bigRoot, "t"), closeExec, "on", [work(c1, bigRoot), work(c2, bigRoot)])).rejects.toThrow(/超过 300 行/);

    const inv = makeRepo({ "extensions/nonllis/pointers.ts": "x\n", "extensions/nonllis/pointers.test.ts": "y\n" });
    await expect(verifyEvidence(selfInput(inv.oid), taskJson(), wsFor(inv), inv.exec, "on", [work(inv.oid, inv.root)])).rejects.toThrow(/碰不变量/);
  });

  it("trivial 越界（>2 文件、跨层、>300 行、碰不变量）拒绝降档绕过", async () => {
    const wsFor = (repo: { root: string }) => fallbackWorkspace(repo.root, "t");
    const three = makeRepo({ "src/a.ts": "a\n", "src/b.ts": "b\n", "src/c.ts": "c\n" });
    await expect(verifyEvidence(selfInput(three.oid), taskJson({ tier: "trivial", tier_base: "trivial" }), wsFor(three), three.exec, "on", [work(three.oid, three.root)])).rejects.toThrow(/trivial 判据/);

    const cross = makeRepo({ "src/a.ts": "a\n", "test/a.test.ts": "t\n" });
    await expect(verifyEvidence(selfInput(cross.oid), taskJson({ tier: "trivial", tier_base: "trivial" }), wsFor(cross), cross.exec, "on", [work(cross.oid, cross.root)])).rejects.toThrow(/trivial 判据/);

    const inv = makeRepo({ "extensions/nonllis/pointers.ts": "x\n" });
    await expect(verifyEvidence(selfInput(inv.oid), taskJson({ tier: "trivial", tier_base: "trivial" }), wsFor(inv), inv.exec, "on", [work(inv.oid, inv.root)])).rejects.toThrow(/trivial 判据/);

    const root = initRepo();
    const bigOid = commitFiles(root, { "src/a.ts": "x\n".repeat(320) });
    await expect(verifyEvidence(selfInput(bigOid), taskJson({ tier: "trivial", tier_base: "trivial" }), fallbackWorkspace(root, "t"), closeExec, "on", [work(bigOid, root)])).rejects.toThrow(/trivial 判据/);
  });
});
