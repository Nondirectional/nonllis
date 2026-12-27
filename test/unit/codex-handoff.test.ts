/**
 * codex-handoff.test.ts — pi 与 Codex CLI 跨宿主指针归属与显式接管测试。
 *
 * 覆盖设计中的四类盘上状态：自有指针/墓碑优先、镜像被其他会话持有时
 * 视为无自有任务且零写盘、无持有者旧镜像保持兼容读取；以及显式 start
 * 双向接管（规划 → 进行中）、字段保留、finish 只清自己、archive 清同任务指针。
 */

import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  isCodexSessionKey,
  readAllPointers,
  readOwnPointer,
  writeLegacyPointer,
  writeOwnPointer,
  legacyFile,
  sessionFile,
  type OwnPointer,
} from "../../extensions/nonllis/pointers.ts";
import {
  buildStateSection,
} from "../../extensions/nonllis/context.ts";
import { executeTool } from "../../extensions/nonllis/tools.ts";
import { runJournal } from "../../extensions/nonllis/journal.ts";
import { localDate, readActiveTask, readTaskJson, runTaskAction, type ActionResult, type TaskActionParams } from "../../extensions/nonllis/tasks.ts";
import { runWorktreeAction } from "../../extensions/nonllis/worktree.ts";
import { resolveWorkflow } from "../../extensions/nonllis/workflow.ts";
import { fallbackWorkspace, type Workspace } from "../../extensions/nonllis/workspace.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";
import type { TaskJson } from "../../extensions/nonllis/tasks.ts";

const GIT_AVAILABLE = spawnSync("git", ["--version"]).status === 0;

const cleanedDirs: string[] = [];
afterEach(() => {
  while (cleanedDirs.length > 0) {
    rmSync(cleanedDirs.pop()!, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanedDirs.push(dir);
  return dir;
}

/** Codex 会话键：cx- + sha256(threadId) 的 64 位小写十六进制。 */
function codexKey(threadId: string): string {
  return `cx-${createHash("sha256").update(threadId).digest("hex")}`;
}

const PI_A = "pi-window-a";
const PI_B = "pi-window-b";
const PI_ADMIN = "pi-admin-window";
const CODEX_A = codexKey("thread-a");
const CODEX_B = codexKey("thread-b");
const CODEX_C = codexKey("thread-c");

const VALID_PRD = [
  "# 演示任务",
  "",
  "## Goal",
  "",
  "共享工作流状态。",
  "",
  "## Requirements",
  "",
  "- 指针归属正确",
  "",
  "## Acceptance Criteria",
  "",
  "- [ ] 测试通过",
  "",
].join("\n");

const TEMPLATE_PRD = "# <title>\n\n## Goal\n\n<一句话>\n\n## Requirements\n\n- \n\n## Acceptance Criteria\n\n- [ ] \n";

const WORKFLOW = [
  "# workflow",
  "",
  "[workflow-state:no_task]",
  "No active task. Call nonllis_task create first.",
  "[/workflow-state:no_task]",
  "",
  "[workflow-state:planning]",
  "Write prd.md and get approval.",
  "[/workflow-state:planning]",
  "",
  "[workflow-state:in_progress]",
  "Implementation allowed.",
  "[/workflow-state:in_progress]",
].join("\n");

const STATUSES = ["no_task", "planning", "in_progress"] as const;

const notGitExec: ExecFn = async () => ({
  stdout: "",
  stderr: "not a repo",
  code: 128,
  killed: false,
});

/** 假 git：分支 feat-x，其余查询成功但无输出（planning start / adopt / journal 够用）。 */
const gitExec: ExecFn = async (_cmd, args) => {
  if (args.join(" ") === "rev-parse --symbolic-full-name HEAD") {
    return { stdout: "refs/heads/feat-x\n", stderr: "", code: 0, killed: false };
  }
  return { stdout: "", stderr: "", code: 0, killed: false };
};

function makeProject(): { root: string; pkg: string } {
  const root = tempDir("nonllis-test-codex-handoff-");
  const pkg = tempDir("nonllis-test-codex-pkg-");
  mkdirSync(join(root, ".nonllis", "tasks"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "RUNTIME"), { recursive: true });
  mkdirSync(join(pkg, "templates"), { recursive: true });
  writeFileSync(join(pkg, "templates", "prd.md"), TEMPLATE_PRD, "utf8");
  writeFileSync(join(pkg, "workflow.md"), WORKFLOW, "utf8");
  return { root, pkg };
}

function wsFor(root: string, key: string): Workspace {
  return fallbackWorkspace(root, key);
}

interface MakeTaskOpts {
  status?: TaskJson["status"];
  branch?: string | null;
  title?: string;
  prd?: string;
  extras?: Record<string, unknown>;
}

function makeTask(root: string, name: string, opts: MakeTaskOpts = {}): string {
  const dir = join(root, ".nonllis", "tasks", name);
  mkdirSync(dir, { recursive: true });
  const raw: Record<string, unknown> = {
    name,
    title: opts.title ?? "演示任务",
    status: opts.status ?? "in_progress",
    created_at: "2026-12-10",
    completed_at: null,
    branch: opts.branch ?? null,
    parent: null,
    notes: "",
    ...(opts.extras ?? {}),
  };
  writeFileSync(join(dir, "task.json"), `${JSON.stringify(raw, null, 2)}\n`, "utf8");
  writeFileSync(join(dir, "prd.md"), opts.prd ?? VALID_PRD, "utf8");
  return dir;
}

/** 递归哈希整棵项目树，用于断言拒绝路径零写盘。 */
function treeHash(root: string): string {
  const hash = createHash("sha256");
  const walk = (dir: string, prefix: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), rel);
      } else {
        hash.update(`${rel}\n${readFileSync(join(dir, entry.name), "utf8")}\n`);
      }
    }
  };
  walk(root, "");
  return hash.digest("hex");
}

function stateText(root: string, pkg: string, key: string): string {
  const ws = wsFor(root, key);
  return buildStateSection({ ws, workflow: resolveWorkflow(root, pkg, STATUSES) });
}

function okText(result: ActionResult): string {
  if (!result.ok) {
    throw new Error(`expected ok, got: ${result.error}`);
  }
  return result.text;
}

function errText(result: ActionResult): string {
  if (result.ok) {
    throw new Error(`expected failure, got: ${result.text}`);
  }
  return result.error;
}

function runTask(params: TaskActionParams, root: string, pkg: string, key: string, exec: ExecFn = gitExec) {
  return runTaskAction(params, wsFor(root, key), pkg, exec);
}

/** 简化 journal index 构造成本：直接用与 journal.test 相同的完整标记区块。 */
function makeJournalProject(): { root: string; pkg: string } {
  const { root, pkg } = makeProject();
  mkdirSync(join(root, ".nonllis", "workspace", "non"), { recursive: true });
  writeFileSync(
    join(root, ".nonllis", "workspace", "non", "journal-1.md"),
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
  return { root, pkg };
}

describe("Codex 会话键识别", () => {
  it("只认 cx- 加 64 位小写十六进制摘要", () => {
    expect(isCodexSessionKey(CODEX_A)).toBe(true);
    expect(CODEX_A).toMatch(/^cx-[0-9a-f]{64}$/);
    expect(CODEX_A.length).toBe(67);
    expect(isCodexSessionKey(PI_A)).toBe(false);
    expect(isCodexSessionKey("default")).toBe(false);
    expect(isCodexSessionKey(`cx-${"a".repeat(63)}`)).toBe(false);
    expect(isCodexSessionKey(`cx-${"a".repeat(65)}`)).toBe(false);
    expect(isCodexSessionKey(`cx-${"A".repeat(64)}`)).toBe(false);
    expect(isCodexSessionKey(`CX-${"a".repeat(64)}`)).toBe(false);
    // 合法键经 sanitize 后保持不变（指针文件按原键命名）
    expect(wsFor("/tmp", CODEX_A).sessionKey).toBe(CODEX_A);
  });
});

describe("跨宿主镜像归属", () => {
  it("镜像被其他会话持有：所有宿主均不继承且零写盘", () => {
    const { root, pkg } = makeProject();
    const name = "12-16-shared";
    makeTask(root, name, { status: "in_progress", branch: "feat-x" });

    writeOwnPointer(wsFor(root, PI_A), name, "feat-x");
    const mirrorBefore = readFileSync(legacyFile(root), "utf8");
    expect(mirrorBefore).toBe(name);

    // Codex 新窗口（无自有指针）：镜像由 pi 会话持有 → 不继承
    const codexWs = wsFor(root, CODEX_A);
    expect(readOwnPointer(codexWs)).toBeNull();
    expect(readActiveTask(codexWs)).toBeNull();
    expect(existsSync(sessionFile(root, CODEX_A))).toBe(false);
    expect(readFileSync(legacyFile(root), "utf8")).toBe(name);

    const piB = wsFor(root, PI_B);
    expect(readOwnPointer(piB)).toBeNull();

    // 即使多个窗口持有同一任务，归属判据也不变。
    writeOwnPointer(wsFor(root, CODEX_B), name, "feat-x");
    expect(readOwnPointer(piB)).toBeNull();
    expect(readOwnPointer(codexWs)).toBeNull();
    // 两个 Codex（读者与持有者都 Codex）同样不继承
    expect(readOwnPointer(wsFor(root, CODEX_C))).toBeNull();
    // 镜像与写入者自己的指针保持原样
    expect(readFileSync(legacyFile(root), "utf8")).toBe(name);
    expect(readAllPointers(root).map((entry) => entry.key).sort()).toEqual(
      [CODEX_B, PI_A].sort(),
    );
  });

  it("无持有者的旧镜像保留兼容读取（含 Codex 读者）", () => {
    const { root } = makeProject();
    const name = "12-16-legacy";
    makeTask(root, name, { status: "in_progress", branch: "feat-x" });
    writeLegacyPointer(root, name);

    for (const key of [PI_A, CODEX_A]) {
      const ws = wsFor(root, key);
      expect(readOwnPointer(ws)).toEqual<OwnPointer>({
        task: name,
        source: "legacy",
        checkout: null,
        line: null,
      });
      const active = readActiveTask(ws);
      expect(active?.name).toBe(name);
      expect(active?.stale).toBe(false);
    }
    // 旧镜像文件格式未被改动
    expect(readFileSync(legacyFile(root), "utf8")).toBe(name);
  });

  it("自有指针或墓碑优先于镜像（即使镜像被其他会话持有）", () => {
    const { root } = makeProject();
    const other = "12-16-other";
    const mine = "12-16-mine";
    makeTask(root, other);
    makeTask(root, mine);
    // 镜像指向 other，由 pi 会话持有
    writeOwnPointer(wsFor(root, PI_A), other, "feat-x");

    // Codex 会话已有自己的任务指针：会话文件优先，不被镜像带走
    writeOwnPointer(wsFor(root, CODEX_A), mine, "feat-x");
    // writeOwnPointer 会同步镜像；手动把镜像拨回 other，模拟镜像由别的会话持有
    writeLegacyPointer(root, other);
    const own = readOwnPointer(wsFor(root, CODEX_A));
    expect(own?.source).toBe("session");
    expect(own?.task).toBe(mine);
    expect(readActiveTask(wsFor(root, CODEX_A))?.name).toBe(mine);

    // 墓碑（task:null）：忽略镜像，保持无任务，也不改镜像
    writeFileSync(
      sessionFile(root, CODEX_B),
      `${JSON.stringify({ task: null, checkout: ".", branch: null, updated_at: "2026-12-16T00:00:00.000Z" }, null, 2)}\n`,
      "utf8",
    );
    const tomb = readOwnPointer(wsFor(root, CODEX_B));
    expect(tomb?.source).toBe("session");
    expect(tomb?.task).toBeNull();
    expect(readActiveTask(wsFor(root, CODEX_B))).toBeNull();
    expect(readFileSync(legacyFile(root), "utf8")).toBe(other);
  });

  it("worktree checkout 本地镜像也按同一归属规则判定", () => {
    const main = tempDir("nonllis-test-codex-main-");
    const wt = tempDir("nonllis-test-codex-wt-");
    const name = "12-16-wt-local";
    writeLegacyPointer(wt, name);
    const baseWs = fallbackWorkspace(main, CODEX_A);
    const wtWs: Workspace = { ...baseWs, repoRoot: main, checkoutRoot: wt, isWorktree: true };
    // 无持有者 → 兼容读取
    expect(readOwnPointer(wtWs)).toEqual<OwnPointer>({
      task: name,
      source: "legacy-checkout",
      checkout: ".",
      line: null,
    });
    // 有 pi 会话持有同一任务 → Codex 读者不再继承 checkout 本地镜像
    mkdirSync(join(main, ".nonllis", "RUNTIME", "sessions"), { recursive: true });
    writeFileSync(
      sessionFile(main, PI_A),
      `${JSON.stringify({ task: name, checkout: ".", branch: null, updated_at: "2026-12-16T00:00:00.000Z" }, null, 2)}\n`,
      "utf8",
    );
    expect(readOwnPointer(wtWs)).toBeNull();
  });

  it.each([CODEX_A, PI_B])("%s 新窗口：current/list/注入不误认，隐式 action 全部拒绝且项目零写盘", async (key) => {
    const { root, pkg } = makeProject();
    const name = "12-16-shared";
    makeTask(root, name, { title: "演示任务", status: "in_progress", branch: "feat-x" });
    writeOwnPointer(wsFor(root, PI_A), name, "feat-x");
    // 让 worktree 动作先通过配置加载，真正走到指针解析
    writeFileSync(
      join(root, ".nonllis", "worktree.json"),
      `${JSON.stringify({ root: "../{repo}-wt/{slug}", branch: "feat/{slug}" }, null, 2)}\n`,
      "utf8",
    );

    const reader = wsFor(root, key);
    const snapshot = treeHash(root);

    // 注入：Status no_task，不出现 Task: <镜像任务>，可接续任务由 Others 列出
    const state = stateText(root, pkg, key);
    expect(state).toContain("Status: no_task\n");
    expect(state).not.toContain(`Task: ${name}`);
    expect(state).toContain(`Others: ${name} (in_progress, main)`);

    // current 不报自有任务
    const current = await runTaskAction({ action: "current" }, reader, pkg, gitExec);
    expect(okText(current)).toBe("No active task.");

    // list 不把该任务标成 active，仍标出其他会话持有
    const list = okText(await runTaskAction({ action: "list" }, reader, pkg, notGitExec));
    expect(list).not.toContain(`* ${name}`);
    expect(list).toContain(`session ${PI_A.slice(0, 8)}`);
    expect(list).not.toContain("(active:");

    // 隐式 start / finish / archive 拒绝
    expect(errText(await runTaskAction({ action: "start" }, reader, pkg, gitExec))).toContain("No active task");
    expect(errText(await runTaskAction({ action: "finish" }, reader, pkg, gitExec))).toContain("No active task to finish");
    expect(errText(await runTaskAction({ action: "archive" }, reader, pkg, gitExec))).toContain("No active task to archive");

    // 隐式 worktree up / merge / down 拒绝（错在解析任务名，未进入 git 写路径）
    for (const action of ["up", "merge", "down"] as const) {
      const err = errText(await runWorktreeAction({ action }, reader, notGitExec));
      expect(err).toContain("no active task in this session; pass task: <name>");
    }

    // 真正读指针也不触发 stale 清理：整棵项目树逐字节不变，且未为本会话落墓碑
    expect(readFileSync(legacyFile(root), "utf8")).toBe(name);
    expect(existsSync(sessionFile(root, key))).toBe(false);
    expect(treeHash(root)).toBe(snapshot);
  });
});

describe("显式接管与双向往返", () => {
  it.each([[PI_A, CODEX_A, "codex"], [CODEX_A, PI_B, "pi"]] as const)("%s → %s 只读定位，恢复开关后正常接续", async (from, to, host) => {
    const { root, pkg } = makeProject();
    const name = "12-16-view";
    makeTask(root, name, { status: "planning" });
    writeFileSync(join(root, ".nonllis/tasks", name, "prd.md"), VALID_PRD);
    writeOwnPointer(wsFor(root, from), name, "feat-x");
    const before = treeHash(root);
    const ctx = { ws: wsFor(root, to), exec: gitExec, cwd: root, packageRoot: pkg };
    const capabilities = { host, workflow: "off", delegation: "review" } as const;
    const view = await executeTool("nonllis_task", { action: "status", name }, { ...ctx, capabilities });
    expect(view.ok && view.text).toContain("PRD: " + join(root, ".nonllis/tasks", name, "prd.md"));
    expect(view.ok && view.text).toContain("Code paths: " + root);
    expect(view.ok && view.text).not.toContain("Active task:");
    const start = { action: "start", name };
    expect((await executeTool("nonllis_task", start, { ...ctx, capabilities })).ok).toBe(false);
    expect(treeHash(root)).toBe(before);
    const adopted = await executeTool("nonllis_task", start, { ...ctx, capabilities: { ...capabilities, workflow: "on" } });
    expect(adopted.ok && adopted.text).toContain("Started " + name);
  });

  it("pi 规划 → Codex 空 PRD 拒绝 → 获批后按名称启动 → pi 新窗口显式收养进行中任务", async () => {
    const { root, pkg } = makeProject();
    const piWs = wsFor(root, PI_A);

    const created = await runTaskAction(
      { action: "create", title: "共享任务", slug: "shared" },
      piWs,
      pkg,
      gitExec,
    );
    const createdText = okText(created);
    const match = /^Created \.nonllis\/tasks\/(\S+)$/m.exec(createdText);
    expect(match).not.toBeNull();
    const name = match![1];
    const taskFile = join(root, ".nonllis", "tasks", name, "task.json");

    // 项目脚本写入的未知字段：接管 / 启动后必须原样保留
    const raw = JSON.parse(readFileSync(taskFile, "utf8")) as Record<string, unknown>;
    raw.custom_flag = "keep-me";
    raw.nested_meta = { owner: "project-script", count: 3 };
    writeFileSync(taskFile, `${JSON.stringify(raw, null, 2)}\n`, "utf8");

    // planning 任务尚未填 PRD：Codex 显式 start 被门禁拒绝，零写盘
    const codexWs = wsFor(root, CODEX_A);
    const beforeReject = treeHash(root);
    const prdError = errText(await runTaskAction({ action: "start", name }, codexWs, pkg, gitExec));
    expect(prdError).toContain(`prd.md start gate failed for ${name}`);
    expect(treeHash(root)).toBe(beforeReject);
    expect(existsSync(sessionFile(root, CODEX_A))).toBe(false);

    // 填好 PRD（用户批准后）：Codex 按名称显式 start，进入进行中
    writeFileSync(join(root, ".nonllis", "tasks", name, "prd.md"), VALID_PRD, "utf8");
    const startedText = okText(
      await runTaskAction({ action: "start", name }, codexWs, pkg, gitExec),
    );
    expect(startedText).toContain(`Started ${name}`);
    expect(startedText).toContain("Status: in_progress");
    expect(startedText).toContain("Branch: feat-x");
    const afterStart = readTaskJson(taskFile);
    expect(afterStart.ok).toBe(true);
    if (!afterStart.ok) return;
    expect(afterStart.task.status).toBe("in_progress");
    expect(afterStart.task.branch).toBe("feat-x");
    expect(JSON.parse(readFileSync(taskFile, "utf8"))).not.toHaveProperty("commit_plan");
    expect(afterStart.task.extra).toEqual({ custom_flag: "keep-me", nested_meta: { owner: "project-script", count: 3 } });
    expect(readOwnPointer(codexWs)?.source).toBe("session");
    expect(readOwnPointer(codexWs)?.task).toBe(name);

    // 原 pi 会话仍持有自己的指针
    expect(readActiveTask(piWs)?.name).toBe(name);

    // 新的 pi 窗口：镜像持有者含 Codex → 不继承；显式 start 按名称收养进行中任务
    const piP2 = wsFor(root, PI_B);
    expect(readOwnPointer(piP2)).toBeNull();
    const beforeAdopt = readFileSync(taskFile, "utf8");
    const adoptedText = okText(await runTaskAction({ action: "start", name }, piP2, pkg, gitExec));
    expect(adoptedText).toContain(`Adopted ${name}`);
    expect(adoptedText).toContain("Status: in_progress");
    expect(adoptedText).toContain("Note: also active in session ");
    // 收养不改 task.json（档位 / 未知字段 / 分支全部字节不变）
    expect(readFileSync(taskFile, "utf8")).toBe(beforeAdopt);
    expect(readOwnPointer(piP2)?.source).toBe("session");
    expect(readOwnPointer(piP2)?.task).toBe(name);

    // 无重复任务目录
    const dirs = readdirSync(join(root, ".nonllis", "tasks")).filter((entry) => entry !== "archive");
    expect(dirs).toEqual([name]);

    // finish 只清自己：pi P2 清掉本会话指针，Codex / 原 pi 会话指针仍在
    const finishText = okText(await runTaskAction({ action: "finish", name }, piP2, pkg, gitExec));
    expect(finishText).toContain(`Finished ${name}`);
    expect(readOwnPointer(piP2)?.task).toBeNull(); // 墓碑
    expect(readSessionPointerTask(root, CODEX_A)).toBe(name);
    expect(readSessionPointerTask(root, PI_A)).toBe(name);
  });

  it("反向：Codex 规划 → pi 按名称启动 → 新 Codex 窗口显式收养，字段与指针保持", async () => {
    const { root, pkg } = makeProject();
    const codexCreator = wsFor(root, CODEX_A);

    const created = await runTaskAction(
      { action: "create", title: "反向任务", slug: "reverse" },
      codexCreator,
      pkg,
      gitExec,
    );
    const createdText = okText(created);
    const match = /^Created \.nonllis\/tasks\/(\S+)$/m.exec(createdText);
    expect(match).not.toBeNull();
    const name = match![1];
    const taskFile = join(root, ".nonllis", "tasks", name, "task.json");
    writeFileSync(join(root, ".nonllis", "tasks", name, "prd.md"), VALID_PRD, "utf8");
    const raw = JSON.parse(readFileSync(taskFile, "utf8")) as Record<string, unknown>;
    raw.script_marker = { keep: ["a", "b"] };
    writeFileSync(taskFile, `${JSON.stringify(raw, null, 2)}\n`, "utf8");

    // 新的 pi 窗口面对 Codex 持有的镜像：不继承，注入 no_task 并列出可接续任务
    const piWs = wsFor(root, PI_A);
    expect(readOwnPointer(piWs)).toBeNull();
    const state = stateText(root, pkg, PI_A);
    expect(state).toContain("Status: no_task\n");
    expect(state).toContain(`Others: ${name} (planning, main)`);

    // pi 按名称启动 planning 任务：过 PRD 门禁、写进行中与自己的指针
    const startedText = okText(await runTaskAction({ action: "start", name }, piWs, pkg, gitExec));
    expect(startedText).toContain(`Started ${name}`);
    expect(startedText).toContain("Status: in_progress");
    expect(readActiveTask(piWs)?.name).toBe(name);
    const afterPi = readTaskJson(taskFile);
    expect(afterPi.ok).toBe(true);
    if (!afterPi.ok) return;
    expect(afterPi.task.status).toBe("in_progress");
    expect(afterPi.task.branch).toBe("feat-x");
    expect(afterPi.task.extra).toEqual({ script_marker: { keep: ["a", "b"] } });

    // Codex 原创建会话仍通过自有指针看到进行中的任务
    expect(readActiveTask(codexCreator)?.name).toBe(name);

    // 新的 Codex 窗口（镜像持有者含 pi）不继承；显式 start 收养进行中任务时字节不变
    const codexAdopter = wsFor(root, CODEX_B);
    expect(readOwnPointer(codexAdopter)).toBeNull();
    const beforeAdopt = readFileSync(taskFile, "utf8");
    const adoptedText = okText(await runTaskAction({ action: "start", name }, codexAdopter, pkg, gitExec));
    expect(adoptedText).toContain(`Adopted ${name}`);
    expect(adoptedText).toContain("Note: also active in session ");
    expect(readFileSync(taskFile, "utf8")).toBe(beforeAdopt);
    expect(readOwnPointer(codexAdopter)?.task).toBe(name);
    const dirs = readdirSync(join(root, ".nonllis", "tasks")).filter((entry) => entry !== "archive");
    expect(dirs).toEqual([name]);
  });
});

/** 直接读某会话文件里的 task 字段（不经归属判定，用于检查其他会话指针是否被误动）。 */
function readSessionPointerTask(root: string, key: string): string | null {
  const raw = readFileSync(sessionFile(root, key), "utf8");
  const parsed = JSON.parse(raw) as { task?: unknown };
  return typeof parsed.task === "string" ? parsed.task : null;
}

describe("archive 与 journal", () => {
  it("archive 显式按名称执行，清掉同任务的全部会话指针（含 Codex）与镜像，不动其他任务", async () => {
    const { root, pkg } = makeProject();
    const target = "12-16-target";
    const other = "12-16-other";
    makeTask(root, target, { status: "in_progress", branch: "feat-a" });
    makeTask(root, other, { status: "in_progress", branch: "feat-b" });

    // B 先写镜像，随后 A 的 pi / Codex 指针把镜像指到 A
    writeOwnPointer(wsFor(root, PI_B), other, "feat-b");
    writeOwnPointer(wsFor(root, PI_A), target, "feat-a");
    writeOwnPointer(wsFor(root, CODEX_A), target, "feat-a");
    expect(readFileSync(legacyFile(root), "utf8")).toBe(target);

    const adminWs = wsFor(root, PI_ADMIN);
    const text = okText(
      await runTaskAction({ action: "archive", name: target }, adminWs, pkg, notGitExec),
    );
    expect(text).toContain(`Archived ${target} → .nonllis/tasks/archive/${localDate().slice(0, 7)}/${target}`);
    expect(text).toContain("Pointers cleared: 2 session(s)");

    // 同任务的两个会话指针被清，mirror 被清；其他任务的 pi 指针仍在
    expect(existsSync(sessionFile(root, PI_A))).toBe(false);
    expect(existsSync(sessionFile(root, CODEX_A))).toBe(false);
    expect(existsSync(legacyFile(root))).toBe(false);
    expect(readAllPointers(root).map((entry) => entry.pointer.task)).toEqual([other]);
    expect(readOwnPointer(wsFor(root, PI_B))?.task).toBe(other);
    // 其他任务的 task.json 与目录未动
    const otherRead = readTaskJson(join(root, ".nonllis", "tasks", other, "task.json"));
    expect(otherRead.ok && otherRead.task.status).toBe("in_progress");
    // 归档后的目标状态 completed
    const archived = join(root, ".nonllis", "tasks", "archive", localDate().slice(0, 7), target, "task.json");
    const archivedRead = readTaskJson(archived);
    expect(archivedRead.ok && archivedRead.task.status).toBe("completed");
  });

  it("Pi 和 Codex 会话轮流记录，复用同一日志并保留上轮原文", async () => {
    const { root } = makeJournalProject();
    const file = join(root, ".nonllis/workspace/non/journal-1.md");
    let previous = readFileSync(file, "utf8");
    for (const [i, key] of [PI_A, CODEX_A, PI_B].entries()) {
      const result = await runJournal({ title: key, summary: "接续检查" }, wsFor(root, key), notGitExec);
      expect(result).toMatchObject({ ok: true, session: i + 1 });
      const current = readFileSync(file, "utf8");
      expect(current.startsWith(previous)).toBe(true);
      expect(current.slice(previous.length)).toContain(`## Session ${i + 1}: ${key}`);
      previous = current;
    }
  });

  it("journal 隐式省略 task 时不把其他会话的镜像任务写进 Task 行", async () => {
    const { root } = makeJournalProject();
    const name = "12-16-shared";
    makeTask(root, name, { status: "in_progress", branch: "feat-x" });
    writeOwnPointer(wsFor(root, PI_A), name, "feat-x");

    const codexWs = wsFor(root, CODEX_A);
    const result = await runJournal(
      { title: "检查日志", summary: "确认不误用他人任务" },
      codexWs,
      notGitExec,
    );
    const text = okText(result as ActionResult);
    expect(text).toContain("Task: 检查日志");
    expect(text).not.toContain(`Task: ${name}`);
    const journal = readFileSync(join(root, ".nonllis", "workspace", "non", "journal-1.md"), "utf8");
    expect(journal).toContain("**Task**: 检查日志");
    expect(journal).not.toContain(`**Task**: ${name}`);
  });
});

/** 真 git 的 ExecFn（worktree 显式接管用）。 */
function realExec(): ExecFn {
  return async (command, args, opts) => {
    try {
      const stdout = execFileSync(command, args, {
        cwd: opts?.cwd,
        encoding: "utf8",
        timeout: opts?.timeout,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { stdout, stderr: "", code: 0, killed: false };
    } catch (error) {
      const err = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
      return {
        stdout: String(err.stdout ?? ""),
        stderr: String(err.stderr ?? ""),
        code: typeof err.status === "number" ? err.status : 1,
        killed: false,
      };
    }
  };
}

describe.skipIf(!GIT_AVAILABLE)("worktree 与跨宿主指针", () => {
  it("Codex 显式 up 后写自己的 worktree 指针；新 pi 窗口隐式 merge 被拒且零写盘", async () => {
    const base = realpathSync(tempDir("nonllis-test-codex-wtree-"));
    const main = join(base, "repo");
    mkdirSync(join(main, ".nonllis", "tasks"), { recursive: true });
    const exec = realExec();
    const git = (cwd: string, args: string[]) =>
      exec("git", args, { cwd }).then((res) => res);
    const gitRun = async (cwd: string, args: string[]) => {
      const res = await git(cwd, args);
      if (res.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
      return res.stdout;
    };
    await gitRun(main, ["init", "-q", "-b", "main"]);
    await gitRun(main, ["config", "user.email", "test@example.com"]);
    await gitRun(main, ["config", "user.name", "test"]);
    await gitRun(main, ["commit", "-q", "--allow-empty", "-m", "init"]);

    const name = "12-16-demo";
    makeTask(main, name, { status: "in_progress", branch: "feat/demo" });
    writeFileSync(
      join(main, ".nonllis", "worktree.json"),
      `${JSON.stringify({ root: "../{repo}-wt/{slug}", branch: "feat/{slug}" }, null, 2)}\n`,
      "utf8",
    );
    // pi 先持有镜像；Codex 显式按名称 up
    writeOwnPointer(wsFor(main, PI_A), name, "feat/demo");
    const codexWs = wsFor(main, CODEX_A);
    const upText = okText(await runWorktreeAction({ action: "up", task: name }, codexWs, exec));
    expect(upText).toContain(`Up ${name}`);
    expect(upText).toContain("Task dir moved to");
    const wt = resolve(main, "../repo-wt/demo");
    expect(existsSync(join(wt, ".nonllis", "tasks", name, "task.json"))).toBe(true);
    const codexOwn = readOwnPointer(codexWs);
    expect(codexOwn?.task).toBe(name);
    expect(codexOwn?.source).toBe("session");
    expect(codexOwn?.checkout).toBe("../repo-wt/demo");

    // 新的 pi 窗口（镜像持有者含 Codex）不继承；隐式 merge 被拒且不落指针
    const piFresh = wsFor(main, PI_B);
    expect(readOwnPointer(piFresh)).toBeNull();
    const before = treeHash(join(main, ".nonllis"));
    const err = errText(await runWorktreeAction({ action: "merge" }, piFresh, exec));
    expect(err).toContain("no active task in this session; pass task: <name>");
    expect(treeHash(join(main, ".nonllis"))).toBe(before);
    expect(existsSync(sessionFile(main, PI_B))).toBe(false);
  });
});
