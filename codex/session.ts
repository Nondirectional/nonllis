/** Codex 的 Hook 和 stdio 服务分属不同进程。用宿主提供的线程与轮次核验工作区，避免沿用旧窗口的上下文。 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { delegateMode, workflowMode, type DelegateMode, type WorkflowMode } from "../delegate/toggle.ts";
import { writeFileAtomic } from "../extensions/nonllis/atomic.ts";
import type { ExecFn } from "../extensions/nonllis/git.ts";
import { buildManifestInput, type ReposManifestInput } from "../extensions/nonllis/init.ts";
import { loadReposConfig, validateReposConfig } from "../extensions/nonllis/repos-config.ts";
import { pointerTarget } from "../extensions/nonllis/session-line.ts";
import { readOwnPointer } from "../extensions/nonllis/pointers.ts";
import { findRoot } from "../extensions/nonllis/runtime.ts";
import { resolveLine, resolvePolyWorkspace, resolveWorkspace, type Workspace } from "../extensions/nonllis/workspace.ts";

export type Host = { cwd: string; packageRoot: string; dataDir: string; env: NodeJS.ProcessEnv };
export type Turn = { key: string; turn: string };
export type Binding = { delegation: DelegateMode; workflow: WorkflowMode; cwd: string; ws: Workspace | null; exec: ExecFn; lineFingerprint: string };

// 构建脚本将同一份变量名列表编入两个入口。新建项目还没有 manifest，必须提前核对线环境。
declare const NONLLIS_LINE_KEYS: string[];
const lineKeys = typeof NONLLIS_LINE_KEYS === "undefined" ? ["NONLLIS_LINE"] : NONLLIS_LINE_KEYS;

function requireLineKey(name?: string, allowed = lineKeys) {
  if (name && !allowed.includes(name)) {
    throw new Error("Custom lines.env is not configured. Rebuild the plugin with that variable name and reinstall.");
  }
}

/** 首次 init 会改变线判定依据。写文件前用核心的补缺和校验逻辑验证新配置。 */
export async function checkInit({ cwd, exec }: Binding, key: string, args: Record<string, unknown>, env: NodeJS.ProcessEnv): Promise<void> {
  if (!args.repos || existsSync(join(cwd, ".nonllis/repos.json"))) return;
  const config = validateReposConfig(buildManifestInput(args as unknown as ReposManifestInput), cwd);
  if (!config.ok) throw new Error(config.error);
  requireLineKey(config.config.lines?.env);
  const { line, warning } = resolveLine(cwd, cwd, config.config.lines, env);
  if (warning) throw new Error(warning);
  checkPointer({ ...await resolveWorkspace(exec, cwd, key), line });
}

/** init 前在拟建的工作区核验，正常调用也走相同的指针规则。旧镜像只有任务名。 */
function checkPointer(ws: Workspace): void {
  const pointer = readOwnPointer(ws);
  if (!pointer?.task) return;
  const target = pointerTarget(ws, pointer.task, pointer);
  if (!target.ok) throw new Error(`Ambiguous task: ${target.error}`);
}

/** 配置中的自定义 CODEX_HOME 必须同时传给 MCP。不能用 cwd 推导安装路径。 */
export function host(packageRoot: string): Host {
  const home = process.env.CODEX_HOME || join(homedir(), ".codex");
  const dataDir = join(home, "plugins", "data", "nonllis-nonllis-local", "turns");
  return { cwd: process.cwd(), packageRoot, dataDir, env: process.env };
}

/** 指针名不能截断原始标识或落入公用 default。 */
export function sessionKey(id: unknown): string {
  if (typeof id !== "string" || !id.trim()) throw new Error("Missing Codex session_id");
  return `cx-${createHash("sha256").update(id).digest("hex")}`;
}

export function turnId(id: unknown): string {
  if (typeof id !== "string" || !id.trim()) throw new Error("Missing Codex turn_id");
  return id;
}

/** 只接受根线程本轮的调用。模型生成的 arguments 不参与身份解析。 */
export function mcpTurn(meta?: Record<string, unknown>): Turn {
  const id = meta?.threadId;
  const key = sessionKey(id);
  const info = meta?.["x-codex-turn-metadata"] as Record<string, unknown> | undefined;
  if (meta?.sessionId !== id || info?.session_id !== id || info?.thread_id !== id ||
      (info?.thread_source !== undefined && info.thread_source !== "user")) {
    throw new Error("Inconsistent Codex identity. Run nonllis tools from the main thread.");
  }
  return { key, turn: turnId(info?.turn_id) };
}

/** 多仓 Git 与项目装配脚本都必须在调用者指定的目录内执行，且 argv 不经过 shell。 */
export function makeExec(cwd: string, env: NodeJS.ProcessEnv = process.env): ExecFn {
  return (command, args, options) => new Promise((done) => {
    execFile(command, args, {
      ...options, env, cwd: options?.cwd ?? cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout, stderr) => done({
      code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
      stdout, stderr: stderr || error?.message || "", killed: error?.killed || options?.signal?.aborted,
    }));
  });
}

/** 每次重算，确保 init 后可直接调用任务工具。校验前只走无项目写入的解析路径。 */
export async function bind(
  cwd: unknown, key: string, env: NodeJS.ProcessEnv, preview?: { exec: ExecFn; lineKeys: string[] },
): Promise<Binding> {
  if (typeof cwd !== "string" || !isAbsolute(cwd)) throw new Error("Missing absolute Codex cwd");
  const dir = realpathSync(cwd);
  const exec = preview?.exec ?? makeExec(dir);
  const root = findRoot(dir);
  const allowed = preview?.lineKeys ?? lineKeys;
  const lineEnv = Object.fromEntries(allowed.map((name) => [name, env[name]]));
  const lineFingerprint = createHash("sha256").update(JSON.stringify(lineEnv)).digest("hex");
  const ws = root ? await resolvePolyWorkspace(exec, root, dir, key, lineEnv) : null;
  if (ws && preview) ws.sessionOnly = true;
  if (ws?.configError) throw new Error(`Invalid repos.json: ${ws.configError}`);
  if (ws?.lineWarning) throw new Error(preview ? "Invalid customer line. Check the configured environment variable." : ws.lineWarning);
  if (ws?.repos) {
    const config = loadReposConfig(ws.checkoutRoot);
    if (!config.ok) throw new Error(config.error);
    requireLineKey(config.config.lines?.env, allowed);
    checkPointer(ws);
  }
  return { cwd: dir, exec, ws, lineFingerprint, delegation: delegateMode("codex", env), workflow: workflowMode("codex", env) };
}

// 只保存核对所需的值。MCP 永远不能根据这份记录切换目录或设置环境变量。
function snapshot({ turn }: Turn, { cwd, ws, lineFingerprint, workflow, delegation }: Binding): string {
  return JSON.stringify({ turn, cwd, root: ws?.checkoutRoot, repo: ws?.repoRoot, line: ws?.line, lineFingerprint,
    readOnly: workflow !== "on", delegate: typeof delegation === "string" ? delegation : "blocked" });
}

export function recordTurn(dir: string, turn: Turn, binding: Binding): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileAtomic(join(dir, `${turn.key}.json`), snapshot(turn, binding));
}

/** 缺失、过期、客户线/项目不一致一律在读活动任务之前中止，读任务本身也可能写墓碑。 */
export function verifyTurn(dir: string, turn: Turn, binding: Binding): void {
  let saved: string;
  try {
    saved = readFileSync(join(dir, `${turn.key}.json`), "utf8");
  } catch {
    throw new Error("No verified turn. Review nonllis in /hooks and send a new prompt.");
  }
  if (saved !== snapshot(turn, binding)) {
    throw new Error("Codex turn, directory or line mismatch. Check Workflow, Delegate and the line environment and send a new prompt.");
  }
}
