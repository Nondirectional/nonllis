/**
 * polyrepo / 临时客户线的 `nonllis_task close` 端到端测试。
 * 用 test/fixtures/polyrepo.ts 的真实隔离 Git 仓，全部通过 executeTool 调用；
 * 根仓工作提交只含任务文件，成员仓工作提交落在对应线分支，收尾提交只含归档、日志与索引。
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePolyrepo, type PolyrepoFixture } from "../fixtures/polyrepo.ts";
import { executeTool } from "../../extensions/nonllis/tools.ts";
import { resolvePolyWorkspace } from "../../extensions/nonllis/workspace.ts";
import * as atomic from "../../extensions/nonllis/atomic.ts";
import { bind } from "../../codex/session.ts";

const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;
const PACKAGE_ROOT = process.cwd();
const fixtures: PolyrepoFixture[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const fx of fixtures.splice(0)) fx.cleanup();
});

const REVIEW_CONCLUSION = "独立评审逐行核对跨仓工作提交、归档预检与日志索引，全部通过，无遗留问题";
const ARCHIVE_MONTH = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;

interface Scene {
  fx: PolyrepoFixture;
  cwd: string;
  call: (params: Record<string, unknown>, opts?: { cwd?: string; session?: string }) => Promise<{ ok: boolean; text: string }>;
  git: (args: string[], cwd?: string) => string;
  commit: (message: string, files: string[], cwd?: string) => string;
  write: (rel: string, content: string, cwd?: string) => void;
  read: (rel: string, cwd?: string) => string;
}

function gitSync(args: string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} in ${cwd}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function makeScene(cwdLine: string | null): Scene {
  const lines = cwdLine === null ? ["hy", "yt"] : [cwdLine];
  const fx = makePolyrepo(mkdtempSync(join(tmpdir(), "nonllis-close-poly-")), { lines });
  fixtures.push(fx);
  const cwd = cwdLine === null ? fx.platform : fx.lineDir(cwdLine);
  const skeleton = join(PACKAGE_ROOT, "templates");
  const write = (rel: string, content: string, cwdOverride = fx.platform): void => {
    const abs = join(cwdOverride, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content, "utf8");
  };
  const read = (rel: string, cwdOverride = fx.platform): string => readFileSync(join(cwdOverride, rel), "utf8");
  const git = (args: string[], cwdOverride = fx.platform): string => gitSync(args, cwdOverride);
  write(".nonllis/workspace/non/journal-1.md", readFileSync(join(skeleton, "workspace-journal.md"), "utf8"));
  write(".nonllis/workspace/non/index.md", readFileSync(join(skeleton, "workspace-index.md"), "utf8"));
  write(".nonllis/.gitignore", "RUNTIME/\n");
  git(["add", "--", ".nonllis/workspace", ".nonllis/.gitignore"], fx.platform);
  git(["commit", "-q", "-m", "init journal"], fx.platform);
  const call = async (params: Record<string, unknown>, opts?: { cwd?: string; session?: string }) => {
    const activeCwd = opts?.cwd ?? cwd;
    const ws = await resolvePolyWorkspace(fx.exec, fx.platform, activeCwd, opts?.session ?? "close-poly", {});
    if (ws.configError || ws.lineWarning) throw new Error(ws.configError ?? ws.lineWarning);
    const result = await executeTool("nonllis_task", params, {
      ws,
      cwd: activeCwd,
      exec: fx.exec,
      packageRoot: PACKAGE_ROOT,
      startView: { delegation: "on" },
    });
    return { ok: result.ok, text: result.ok ? result.text : result.error };
  };
  return {
    fx,
    cwd,
    write,
    read,
    call,
    git,
    commit: (message, files, cwdOverride = fx.platform) => {
      for (const file of files) {
        const abs = join(cwdOverride, file);
        if (existsSync(abs)) continue;
        write(file, `${file}\n`, cwdOverride);
      }
      git(["add", "--", ...files], cwdOverride);
      git(["commit", "-q", "-m", message], cwdOverride);
      return git(["rev-parse", "HEAD"], cwdOverride);
    },
  };
}

/** 建真实线任务、start 后提交完整任务目录，再在成员仓线分支提交工作文件。 */
async function startLineTask(
  scene: Scene,
  opts?: { slug?: string; line?: string; member?: "backend" | "frontend" },
): Promise<{ name: string; rootOid: string; workOid: string; repo: string; relTaskDir: string }> {
  const line = opts?.line ?? "hy";
  const slug = opts?.slug ?? "poly";
  const created = await scene.call({ action: "create", title: "Poly close", slug, line });
  expect(created.ok, created.text).toBe(true);
  const name = /tasks\/lines\/[^/]+\/(\S+)/.exec(created.text)?.[1] ?? "";
  expect(name).toMatch(/^\d{2}-\d{2}-/);
  const relTaskDir = `.nonllis/tasks/lines/${line}/${name}`;
  scene.write(`${relTaskDir}/prd.md`, "# Poly close\n\n## Goal\n\ncross repo close\n\n## Requirements\n\n- work\n\n## Acceptance Criteria\n\n- [ ] pass\n");
  const started = await scene.call({ action: "start", name });
  expect(started.ok, started.text).toBe(true);
  expect(started.text).toContain(`Started ${name}`);
  const rootOid = scene.commit(`chore: task ${name} files\n\nTask: ${name}`, [`${relTaskDir}/prd.md`, `${relTaskDir}/task.json`], scene.fx.platform);
  expect(scene.git(["status", "--porcelain", "--", relTaskDir])).toBe("");

  const repo = scene.fx.lineRepo(line, opts?.member ?? "backend");
  const workOid = scene.commit(`feat: ${line} implementation\n\nTask: ${name}`, ["feature.txt"], repo);
  return { name, rootOid, workOid, repo, relTaskDir };
}

function closeParams(name: string, commits: string[]): Record<string, unknown> {
  return {
    action: "close",
    name,
    summary: "完成跨仓线任务",
    tests: ["npm test -- close-poly 通过", "npm run typecheck 通过"],
    review: {
      kind: "independent",
      outcome: "passed",
      source: "acp_reviewer: close-poly-thread",
      conclusion: REVIEW_CONCLUSION,
      commits,
    },
  };
}

function assertClose(text: string, name: string, oids: string[]): { closeOut: string; session: number } {
  expect(text).toContain(`Closed ${name}`);
  expect(text).toContain(`Work commits: ${oids.length}`);
  for (const oid of oids) expect(text).toContain(oid);
  const closeOut = /Close-out: ([0-9a-f]{40})/.exec(text)?.[1];
  const session = Number(/Session: (\d+)/.exec(text)?.[1]);
  expect(closeOut).toBeTruthy();
  expect(Number.isFinite(session)).toBe(true);
  expect(text).toMatch(/\.nonllis\/tasks\/archive\/\d{4}-\d{2}\//);
  expect(text).toMatch(/^Journal: \.nonllis\/workspace\/non\/journal-?\d*\.md\r?$/m);
  expect(text).toContain("index.md");
  return { closeOut: closeOut!, session };
}

describe.skipIf(!GIT_AVAILABLE)("close polyrepo / 临时客户线", () => {
  it("线会话一次收尾：根工作提交只含任务文件，日志工作 OID 对应根与成员仓，收尾只含归档日志索引", async () => {
    const scene = makeScene("hy");
    const { name, rootOid, workOid, relTaskDir } = await startLineTask(scene);
    scene.write("staged.txt", "staged\n");
    scene.git(["add", "--", "staged.txt"]);
    scene.write("dirty.txt", "dirty\n");
    scene.write("untracked.txt", "untracked\n");
    const stagedBefore = scene.git(["diff", "--cached", "--name-only"]);
    const statusBefore = scene.git(["status", "--porcelain"]);
    const headBefore = scene.git(["rev-parse", "HEAD"]);

    const result = await scene.call(closeParams(name, [rootOid, workOid]));
    expect(result.ok, result.text).toBe(true);
    const { closeOut, session } = assertClose(result.text, name, [rootOid, workOid]);

    expect(scene.git(["rev-parse", "HEAD"])).toBe(closeOut);
    const changed = scene.git(["diff-tree", "--no-commit-id", "--name-status", "-r", closeOut])
      .split("\n")
      .map((line) => line.split("\t").slice(1).join("\t"));
    expect(changed).toContain(`${relTaskDir}/task.json`);
    expect(changed).toContain(`${relTaskDir}/prd.md`);
    expect(changed.some((path) => path.startsWith(".nonllis/tasks/archive/") && path.endsWith(`/${name}/task.json`))).toBe(true);
    expect(changed.some((path) => /\.nonllis\/workspace\/non\/journal-?\d*\.md$/.test(path))).toBe(true);
    expect(changed).toContain(".nonllis/workspace/non/index.md");
    expect(changed.every((path) => path.startsWith(".nonllis/"))).toBe(true);
    expect(changed).not.toContain("feature.txt");

    const rootCommitPaths = scene.git(["diff-tree", "--no-commit-id", "--name-only", "-r", rootOid]).split("\n").sort();
    expect(rootCommitPaths).toEqual([`${relTaskDir}/prd.md`, `${relTaskDir}/task.json`]);
    expect(scene.git(["show", "-s", "--format=%B", closeOut])).not.toContain(`Task: ${name}`);

    const journal = scene.read(".nonllis/workspace/non/journal-1.md");
    expect(journal).toContain(`## Session ${session}:`);
    expect(journal).toContain(`| \`${rootOid}\` |`);
    expect(journal).toContain(workOid);
    expect(scene.read(".nonllis/workspace/non/index.md")).toContain(`| ${session} |`);
    expect(existsSync(join(scene.fx.platform, relTaskDir))).toBe(false);
    const archiveDir = join(scene.fx.platform, ".nonllis", "tasks", "archive", ARCHIVE_MONTH);
    const archived = JSON.parse(readFileSync(join(archiveDir, name, "task.json"), "utf8"));
    expect(archived.status).toBe("completed");
    expect(archived.line).toBe("hy");
    expect(scene.git(["diff", "--cached", "--name-only"])).toBe(stagedBefore);
    expect(scene.git(["status", "--porcelain"])).toBe(statusBefore);
    expect(scene.git(["rev-parse", headBefore])).toBe(headBefore);
  });

  it("清指针后同请求重放只保留一个归档和一条日志", async () => {
    const scene = makeScene("hy");
    const { name, rootOid, workOid } = await startLineTask(scene);
    const first = await scene.call(closeParams(name, [rootOid, workOid]));
    expect(first.ok, first.text).toBe(true);
    assertClose(first.text, name, [rootOid, workOid]);
    const head = scene.git(["rev-parse", "HEAD"]);
    const journal = scene.read(".nonllis/workspace/non/journal-1.md");
    const sessions = (journal.match(/^## Session \d+:/gm) ?? []).length;
    const archiveDir = join(scene.fx.platform, ".nonllis", "tasks", "archive", ARCHIVE_MONTH);
    const archived = readdirSync(archiveDir);

    const replay = await scene.call(closeParams(name, [rootOid, workOid]));
    expect(replay.ok, replay.text).toBe(true);
    expect(replay.text).toContain(`Closed ${name}`);
    expect(scene.git(["rev-parse", "HEAD"])).toBe(head);
    expect(scene.read(".nonllis/workspace/non/journal-1.md")).toBe(journal);
    expect((scene.read(".nonllis/workspace/non/journal-1.md").match(/^## Session \d+:/gm) ?? []).length).toBe(sessions);
    expect(readdirSync(archiveDir)).toEqual(archived);
  });

  it("临时选线（根目录未定线）按 name 解析线并完成收尾，指针逐线清理", async () => {
    const scene = makeScene(null);
    const { name, rootOid, workOid } = await startLineTask(scene, { line: "yt", member: "frontend" });
    scene.write(
      ".nonllis/RUNTIME/sessions/close-poly.json",
      JSON.stringify({ task: name, checkout: ".", branch: "DMS/YT/main", line: "yt", updated_at: "2026-12-23T00:00:00.000Z" }) + "\n",
    );

    const result = await scene.call(closeParams(name, [rootOid, workOid]));
    expect(result.ok, result.text).toBe(true);
    assertClose(result.text, name, [rootOid, workOid]);
    expect(existsSync(join(scene.fx.platform, ".nonllis/tasks/lines/yt", name))).toBe(false);
    expect(scene.read(".nonllis/workspace/non/journal-1.md")).toContain(workOid);
    expect(existsSync(join(scene.fx.platform, ".nonllis/RUNTIME/sessions/close-poly.json"))).toBe(false);
  });

  it("默认 yt 临时处理 hy，归档移动后中断仍能在原宿主同参重试", async () => {
    const scene = makeScene(null);
    const { name, rootOid, workOid } = await startLineTask(scene, { line: "hy" });
    const params = closeParams(name, [rootOid, workOid]);
    const cwd = scene.fx.lineDir("yt");
    const original = atomic.writeFileAtomic;
    const spy = vi.spyOn(atomic, "writeFileAtomic").mockImplementation((file, content) => {
      if (file.endsWith(`/archive/${ARCHIVE_MONTH}/${name}/task.json`)) throw Error("metadata interrupted");
      original(file, content);
    });
    const interrupted = await scene.call(params, { cwd });
    expect(interrupted.text).toContain("metadata interrupted");
    spy.mockRestore();
    // Codex 在工具调用前做独立的宿主绑定。不能为了绕过残留指针而修改会话默认线。
    const bound = await bind(cwd, "close-poly", {});
    expect(bound.ws?.line).toBe("yt");
    const result = await scene.call(params, { cwd });
    expect(result.ok, result.text).toBe(true);
    const { closeOut } = assertClose(result.text, name, [rootOid, workOid]);
    expect((await scene.call(params, { cwd })).text).toContain(closeOut);
    expect(scene.read(".nonllis/workspace/non/journal-1.md").match(/^## Session /gm)).toHaveLength(1);
  });

  it("线不明或成员提交未合入目标时写前拒绝，不产生归档、日志或提交", async () => {
    const scene = makeScene(null);
    const { name, rootOid, workOid, repo } = await startLineTask(scene, { line: "hy" });
    const head = scene.git(["rev-parse", "HEAD"]);
    const journal = scene.read(".nonllis/workspace/non/journal-1.md");

    const duplicate = join(scene.fx.platform, ".nonllis/tasks/lines/yt", name);
    scene.write(`.nonllis/tasks/lines/yt/${name}/task.json`, JSON.stringify({
      name, title: "Duplicate", status: "in_progress", created_at: "2026-12-23",
      completed_at: null, branch: null, parent: null, notes: "", line: "yt",
    }, null, 2) + "\n");
    const ambiguous = await scene.call(closeParams(name, [rootOid, workOid]));
    expect(ambiguous.ok, ambiguous.text).toBe(false);
    expect(ambiguous.text).toMatch(/both|ambiguous|conflict|unique/i);
    expect(scene.git(["rev-parse", "HEAD"])).toBe(head);
    expect(scene.read(".nonllis/workspace/non/journal-1.md")).toBe(journal);
    expect(existsSync(join(scene.fx.platform, `.nonllis/tasks/lines/hy/${name}`))).toBe(true);
    expect(existsSync(join(scene.fx.platform, ".nonllis/tasks/archive", ARCHIVE_MONTH, name))).toBe(false);
    rmSync(duplicate, { recursive: true });

    const target = scene.git(["branch", "--show-current"], repo);
    scene.git(["checkout", "-q", "-b", "wt/hy/unmerged", workOid], repo);
    const pending = scene.commit(`feat: not merged\n\nTask: ${name}`, ["pending.txt"], repo);
    scene.git(["checkout", "-q", target], repo);
    const before = scene.git(["rev-parse", "HEAD"]);
    const unmerged = await scene.call(closeParams(name, [rootOid, workOid, pending]));
    expect(unmerged.ok, unmerged.text).toBe(false);
    expect(unmerged.text).toContain("merge-base");
    expect(scene.git(["rev-parse", "HEAD"])).toBe(before);
    expect(scene.read(".nonllis/workspace/non/journal-1.md")).toBe(journal);
    expect(existsSync(join(scene.fx.platform, `.nonllis/tasks/lines/hy/${name}`))).toBe(true);
    expect(existsSync(join(scene.fx.platform, ".nonllis/tasks/archive", ARCHIVE_MONTH, name))).toBe(false);
  });
});
