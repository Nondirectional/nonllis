/**
 * 自动收尾测试夹具：全部 git 写入只发生在 mkdtempSync 创建的临时仓里，
 * 通过 executeTool 走真实入口，exec 用 spawn 实现 ExecFn 语义（不抛、返回 code）。
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeExec } from "../../codex/session.ts";
import type { ExecFn } from "../../extensions/nonllis/git.ts";
import { resolveWorkspace } from "../../extensions/nonllis/workspace.ts";
import { executeTool, type ToolContext } from "../../extensions/nonllis/tools.ts";

export const closeExec = makeExec(process.cwd());

export interface ReviewInput {
  kind: "independent" | "self";
  outcome?: "passed" | "failed" | "pending";
  source?: string;
  conclusion: string;
  commits: string[];
}

export interface CloseParams {
  action: "close";
  name: string;
  summary: string;
  tests: string[];
  review: ReviewInput;
  decisions?: string[];
  next?: string[];
}

export interface CloseTool {
  root: string;
  cwd: string;
  exec: ExecFn;
  git(args: string[], cwd?: string): string;
  tryGit(args: string[], cwd?: string): { code: number; stdout: string; stderr: string };
  call(params: Record<string, unknown>, opts?: { cwd?: string; delegation?: ToolContext["startView"]; session?: string }): Promise<{ ok: boolean; text: string }>;
  close(params: CloseParams, opts?: { cwd?: string; delegation?: ToolContext["startView"]; session?: string }): Promise<{ ok: boolean; text: string }>;
  commit(message: string, files?: string[], cwd?: string, stageExisting?: string[], only?: boolean): string;
  read(rel: string): string;
  write(rel: string, content: string, cwd?: string): void;
  cleanup(): void;
}

const TEST_GIT_EMAIL = "test@example.com";
const TEST_GIT_NAME = "test";

function gitSync(args: string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error !== undefined) throw new Error(`close fixture: git ${args.join(" ")}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`close fixture: git ${args.join(" ")} in ${cwd}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

/** 建一个已初始化 .nonllis 骨架、有一次基线提交的单仓临时项目。 */
export function makeCloseRepo(prefix = "nonllis-close-"): CloseTool {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const packageRoot = process.cwd();
  gitSync(["init", "-q", "-b", "main"], root);
  gitSync(["config", "user.email", TEST_GIT_EMAIL], root);
  gitSync(["config", "user.name", TEST_GIT_NAME], root);
  const skeleton = join(packageRoot, "templates");
  mkdirSync(join(root, ".nonllis", "workspace", "non"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "RUNTIME", "sessions"), { recursive: true });
  mkdirSync(join(root, ".nonllis", "tasks"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), ".nonllis/RUNTIME/\n", "utf8");
  writeFileSync(join(root, ".nonllis/workspace/non/journal-1.md"), readFileSync(join(skeleton, "workspace-journal.md"), "utf8"));
  writeFileSync(join(root, ".nonllis/workspace/non/index.md"), readFileSync(join(skeleton, "workspace-index.md"), "utf8"));
  writeFileSync(join(root, "README.md"), "# close fixture\n", "utf8");
  gitSync(["add", "--", ".gitignore", ".nonllis/workspace", ".nonllis/tasks", "README.md"], root);
  gitSync(["commit", "-q", "-m", "init fixture"], root);

  const git = (args: string[], cwd = root): string => gitSync(args, cwd);
  const tryGit = (args: string[], cwd = root) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: result.status ?? 1, stdout: (result.stdout ?? "").trim(), stderr: (result.stderr ?? "").trim() };
  };

  const commit = (message: string, files: string[] = ["src/feature.ts"], cwd = root, stageExisting: string[] = [], only = false): string => {
    for (const file of files) {
      const abs = join(cwd, file);
      mkdirSync(join(abs, ".."), { recursive: true });
      if (!existsSync(abs)) writeFileSync(abs, `${file}\n`, "utf8");
      else writeFileSync(abs, `${readFileSync(abs, "utf8")}${file}\n`, "utf8");
    }
    if (only) {
      git(["add", "--", ...files, ...stageExisting], cwd);
      git(["commit", "--only", "-q", "-m", message, "--", ...files, ...stageExisting], cwd);
    } else {
      git(["add", "--", ...files, ...stageExisting], cwd);
      git(["commit", "-q", "-m", message], cwd);
    }
    return git(["rev-parse", "HEAD"], cwd);
  };

  const call = async (
    params: Record<string, unknown>,
    opts?: { cwd?: string; delegation?: ToolContext["startView"]; session?: string },
  ): Promise<{ ok: boolean; text: string }> => {
    const cwd = opts?.cwd ?? root;
    const ws = await resolveWorkspace(makeExec(cwd), cwd, opts?.session ?? "close-test");
    const result = await executeTool("nonllis_task", params as unknown as Record<string, unknown>, {
      ws,
      cwd,
      exec: makeExec(cwd),
      packageRoot,
      startView: opts?.delegation ?? { delegation: "on" },
    });
    return { ok: result.ok, text: result.ok ? result.text : result.error };
  };

  const close = (params: CloseParams, opts?: { cwd?: string; delegation?: ToolContext["startView"]; session?: string }) =>
    call(params as unknown as Record<string, unknown>, opts);

  return {
    root,
    cwd: root,
    exec: makeExec(root),
    git,
    tryGit,
    call,
    close,
    commit,
    read: (rel) => readFileSync(join(root, rel), "utf8"),
    write: (rel, content, cwd = root) => {
      const abs = join(cwd, rel);
      mkdirSync(join(abs, ".."), { recursive: true });
      writeFileSync(abs, content, "utf8");
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** 通过真实 create/start 建任务，返回任务目录名（带 MM-DD- 前缀）。 */
export async function createStartedTask(
  fx: CloseTool,
  slug: string,
  opts?: { tier?: "trivial" | "normal" | "large"; line?: string },
): Promise<string> {
  const created = await fx.call({ action: "create", title: "Close fixture", slug, ...(opts?.tier ? { tier: opts.tier } : {}), ...(opts?.line ? { line: opts.line } : {}) });
  if (!created.ok) throw new Error(`create failed: ${created.text}`);
  const match = /\.nonllis\/tasks\/(?:lines\/[^/]+\/)?(\S+)/.exec(created.text);
  const name = match?.[1];
  if (!name) throw new Error(`cannot parse created task name from: ${created.text}`);
  const dir = opts?.line ? `.nonllis/tasks/lines/${opts.line}/${name}` : `.nonllis/tasks/${name}`;
  fx.write(`${dir}/prd.md`, "# demo\n\n## Goal\n\nClose fixture\n\n## Requirements\n\n- work\n\n## Acceptance Criteria\n\n- [ ] pass\n");
  const started = await fx.call({ action: "start", name });
  if (!started.ok) throw new Error(`start failed: ${started.text}`);
  return name;
}
