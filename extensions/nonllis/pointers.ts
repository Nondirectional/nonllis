/**
 * pointers.ts — active 任务指针：仓库级（跨 worktree 共享）+ 会话级（多窗口互不覆盖）。
 *
 * 设计（`docs/design.md §3.2`）：
 * - 会话文件：`<repoRoot>/.nonllis/RUNTIME/sessions/<sessionKey>.json`（4 字段，checkout 存相对路径）
 * - 镜像文件：`<repoRoot>/.nonllis/RUNTIME/active-task`（旧格式「任务目录名」，无尾随换行）——
 *   单窗口语义与 `prompts/nonllis-start.md` 的既有读法不能退化。
 * - 读取链：本会话文件 → repoRoot 镜像 →（worktree 时）checkoutRoot 镜像。
 * - 所有写盘走原子写；解析失败一律跳过（不抛），由 doctor 报 anomaly。
 */

import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import { isValidTaskName } from "./task-name.ts";
import { checkoutRelPath, type Workspace } from "./workspace.ts";

/** 仓库级运行时目录（与 init.ts 写入的 .gitignore 项一致）。 */
export const RUNTIME_DIR = ".nonllis/RUNTIME";
/** 会话指针子目录。 */
export const SESSIONS_SUBDIR = "sessions";
/** 旧格式镜像文件名。 */
export const ACTIVE_FILE = "active-task";

/**
 * Codex CLI 会话键的形态：`cx-` + 完整线程 ID 的 SHA-256 十六进制摘要（共 67 字符）。
 * Hook 与 MCP 用同一算法生成；pi 的会话键不带这个前缀，所以可直接按形态区分宿主。
 */
export const CODEX_SESSION_KEY_RE = /^cx-[0-9a-f]{64}$/;

/** 判断会话键是否属于 Codex CLI 线程。 */
export function isCodexSessionKey(key: string): boolean {
  return CODEX_SESSION_KEY_RE.test(key);
}

/** 会话指针文件的内容（字段顺序即写盘顺序）。task=null 是「本会话显式清空」的墓碑。 */
export interface SessionPointer {
  task: string | null;
  /** 相对 repoRoot 的 checkout 路径；主 checkout 为 "."。 */
  checkout: string;
  branch: string | null;
  updated_at: string;
  /**
   * 客户线名（polyrepo 有线时写；旧文件读出为 null）。
   * 写盘顺序在既有 4 字段之后，且只在 extra 传入时才写，单仓指针字节不变。
   */
  line?: string | null;
  /** cwd 相对纪律根的 posix 路径（旧文件读出为 null；绝对路径 / 反斜杠不信任）。 */
  cwd?: string | null;
}

/** 读到指针的来源；doctor 与注入需要区分。 */
export type PointerSource = "session" | "legacy" | "legacy-checkout";

/** readOwnPointer 的结果；task=null 表示本会话已显式清空（墓碑，不再回退镜像）。 */
export interface OwnPointer {
  task: string | null;
  source: PointerSource;
  /** 指针记录的 checkout 相对路径（legacy 来源时为 null）。 */
  checkout: string | null;
  /** 指针记录的线名（旧文件 / legacy 镜像为 null）。 */
  line: string | null;
}

/** 各来源的指针文件绝对路径。 */
export function sessionFile(repoRoot: string, sessionKey: string): string {
  return join(repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR, `${sessionKey}.json`);
}

/** 镜像指针文件（root 可以是 repoRoot 或某个 checkout 根）。 */
export function legacyFile(root: string): string {
  return join(root, RUNTIME_DIR, ACTIVE_FILE);
}

// ---------------------------------------------------------------------------
// legacy（旧格式）读写
// ---------------------------------------------------------------------------

/** 读旧格式指针：文件缺失 / 空内容 → null。不校验任务名（调用方自己判）。 */
export function readLegacyPointer(root: string): string | null {
  try {
    const raw = readFileSync(legacyFile(root), "utf8").trim();
    return raw === "" ? null : raw;
  } catch {
    return null;
  }
}

/** 写 / 清旧格式指针（内容无尾随换行，与改造前逐字节一致）。 */
export function writeLegacyPointer(root: string, task: string | null): void {
  const file = legacyFile(root);
  if (task === null) {
    rmSync(file, { force: true });
    return;
  }
  mkdirSync(join(root, RUNTIME_DIR), { recursive: true });
  writeFileAtomic(file, task);
}

// ---------------------------------------------------------------------------
// 会话指针读写
// ---------------------------------------------------------------------------

/**
 * 会话文件里的 checkout 只接受「相对 repoRoot 的路径」。
 * `..` 必须放行：worktree 常放在仓库旁边（`../non-erp-wt/x`），这正是 checkoutRelPath 的产物。
 * 绝对路径 / 含反斜杠 → 归 `.`（不信任盘上文件给出仓库外的绝对路径）。
 */
function safeCheckout(value: unknown): string {
  if (typeof value !== "string" || value === "" || value === ".") {
    return ".";
  }
  if (isAbsolute(value) || value.includes("\\")) {
    return ".";
  }
  return value;
}

/** 读单个会话文件；缺失 / JSON 损坏 / 任务名非法 → null。 */
export function readSessionPointer(repoRoot: string, sessionKey: string): SessionPointer | null {
  let raw: string;
  try {
    raw = readFileSync(sessionFile(repoRoot, sessionKey), "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  // 墓碑：task 显式为 null（clearOwnPointer 写的），不再回退镜像
  const tombstone = obj.task === null;
  if (!tombstone && (typeof obj.task !== "string" || !isValidTaskName(obj.task))) {
    return null;
  }
  // 新字段只挑已知键；旧文件没有这两项 → null。line 必须是字符串（null 也算合法「无线」）。
  const line = typeof obj.line === "string" || obj.line === null ? obj.line : null;
  // cwd 复用 safeCheckout 的口径：绝对路径 / 反斜杠不信任，统一归 null；
  // 空串也没有意义，归 null。
  const cwd = typeof obj.cwd === "string" && obj.cwd !== "" && !isAbsolute(obj.cwd) && !obj.cwd.includes("\\")
    ? obj.cwd
    : null;
  return {
    task: tombstone ? null : (obj.task as string),
    checkout: safeCheckout(obj.checkout),
    branch: typeof obj.branch === "string" ? obj.branch : null,
    updated_at: typeof obj.updated_at === "string" ? obj.updated_at : "",
    line,
    cwd,
  };
}

/**
 * 仓库级镜像（active-task）的任务能否被本会话当作自己的任务继承。
 *
 * 镜像文件只有任务名、没有持有者字段，归属只能靠同仓的会话指针反推：
 * - 没有任何会话持有该任务 → 旧版本遗留镜像，保留原有兼容读取（不改文件格式）；
 * - 持有者与本会话都是纯 pi → 维持既有共享镜像行为，纯 pi 多窗口不受影响；
 * - 读者或任一持有者是 Codex → 不能把其他会话的任务当成自己的：无自有指针的
 *   Codex 新窗口会误认领，与 Codex 并行的 pi 新窗口也会被镜像带去开发别人的任务。
 *   此时按「无自有任务」处理，由调用方提示/显式接管，且不做任何写盘。
 */
function mirrorInheritable(ws: Workspace, task: string): boolean {
  const holders = readAllPointers(ws.repoRoot).filter(
    (entry) => entry.key !== ws.sessionKey && entry.pointer.task === task,
  );
  if (holders.length === 0) {
    return true;
  }
  return !isCodexSessionKey(ws.sessionKey) && !holders.some((entry) => isCodexSessionKey(entry.key));
}

/**
 * 读本会话的 active 指针。三级回退（design.md §3.2）：
 * 会话文件 → repoRoot 镜像 →（worktree 且 repoRoot 无镜像时）checkoutRoot 镜像。
 * 镜像属于其他会话且涉及 Codex 时直接视为无自有任务（不回退、不清理、不写墓碑）。
 */
export function readOwnPointer(ws: Workspace): OwnPointer | null {
  const session = readSessionPointer(ws.repoRoot, ws.sessionKey);
  if (session !== null) {
    return { task: session.task, source: "session", checkout: session.checkout, line: session.line ?? null };
  }
  const mirror = readLegacyPointer(ws.repoRoot);
  if (mirror !== null) {
    // 镜像被其他会话持有且读者/持有者含 Codex：不继承，也不落任何清理副作用
    if (!mirrorInheritable(ws, mirror)) {
      return null;
    }
    // 不在这里校验名字：非法名字要交给 readActiveTask 走 stale 上报 + 清理路径
    return { task: mirror, source: "legacy", checkout: null, line: null };
  }
  if (ws.isWorktree) {
    const local = readLegacyPointer(ws.checkoutRoot);
    if (local !== null) {
      if (!mirrorInheritable(ws, local)) {
        return null;
      }
      return { task: local, source: "legacy-checkout", checkout: ".", line: null };
    }
  }
  return null;
}

/**
 * 写本会话指针，并镜像到 active-task。
 *
 * @param checkoutOverride 任务目录实际所在的 checkout（相对 repoRoot）。收养（adopt）场景下
 *   任务目录可能只在 worktree 里，指针要指向那里，否则下一轮会被判成 stale。
 */
export function writeOwnPointer(
  ws: Workspace,
  task: string,
  branch: string | null,
  checkoutOverride?: string,
  extra?: { line?: string | null; cwd?: string | null },
): void {
  const dir = join(ws.repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR);
  mkdirSync(dir, { recursive: true });
  const pointer: SessionPointer = {
    task,
    checkout: checkoutOverride ?? checkoutRelPath(ws),
    branch,
    updated_at: new Date().toISOString(),
    // 只有传入 extra 才写两个新键——单仓既有调用点不传，指针字节完全不变。
    ...(extra !== undefined ? { line: extra.line ?? null, cwd: extra.cwd ?? null } : {}),
  };
  writeFileAtomic(sessionFile(ws.repoRoot, ws.sessionKey), `${JSON.stringify(pointer, null, 2)}\n`);
  // 镜像：新开会话 / 非 pi 入口仍能看到「仓库当前任务」
  writeLegacyPointer(ws.repoRoot, task);
}

/** 幂等 start 只给唯一定位的旧指针补线，不改分支、时间、扩展字段或其他窗口刚写的镜像。 */
export function fillPointerLine(ws: Workspace, task: string, line: string): boolean {
  const file = sessionFile(ws.repoRoot, ws.sessionKey);
  let pointer: Record<string, unknown>;
  try {
    pointer = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return false;
  }
  if (pointer?.task !== task || pointer.line != null) return false;
  writeFileAtomic(file, `${JSON.stringify({ ...pointer, line }, null, 2)}\n`);
  return true;
}

/**
 * 清本会话指针。
 * - 会话文件总是删除；
 * - 镜像只在它正指向 expectTask 时清（避免清掉别的会话刚写的镜像）；
 *   expectTask 为 null 表示「只要镜像属于本会话来源就清」——finish 显式 name 的场景由调用方传名字。
 */
export function clearOwnPointer(ws: Workspace, expectTask: string | null): void {
  // 写墓碑而不是删文件：否则本会话会回退到镜像，继承别的会话刚写的任务
  const tombstone: SessionPointer = {
    task: null,
    checkout: checkoutRelPath(ws),
    branch: null,
    updated_at: new Date().toISOString(),
    // 墓碑带线（polyrepo）：即使 task 清空，会话仍记得自己属于哪条线。
    ...(ws.line !== undefined ? { line: ws.line ?? null } : {}),
  };
  mkdirSync(join(ws.repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR), { recursive: true });
  writeFileAtomic(sessionFile(ws.repoRoot, ws.sessionKey), `${JSON.stringify(tombstone, null, 2)}\n`);
  const roots = ws.isWorktree ? [ws.repoRoot, ws.checkoutRoot] : [ws.repoRoot];
  for (const root of roots) {
    const current = readLegacyPointer(root);
    if (current === null) {
      continue;
    }
    if (expectTask === null || current === expectTask) {
      writeLegacyPointer(root, null);
    }
  }
}

/** 有活任务的会话指针（task 非 null）；墓碑与损坏文件不计入。 */
export interface LiveSessionPointer extends SessionPointer {
  task: string;
}

/** 读仓库里全部活会话指针（按 key 升序）；墓碑与损坏文件跳过。 */
export function readAllPointers(repoRoot: string): { key: string; pointer: LiveSessionPointer }[] {
  const dir = join(repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const out: { key: string; pointer: LiveSessionPointer }[] = [];
  for (const name of names.sort()) {
    const key = name.slice(0, -".json".length);
    const pointer = readSessionPointer(repoRoot, key);
    if (pointer !== null && pointer.task !== null) {
      out.push({ key, pointer: pointer as LiveSessionPointer });
    }
  }
  return out;
}

/** 清掉所有指向 task 的会话指针 + 镜像；返回被清掉的会话 key（archive 用）。 */
export function clearPointersForTask(repoRoot: string, task: string, taskLine?: string | null): string[] {
  const dir = join(repoRoot, RUNTIME_DIR, SESSIONS_SUBDIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    names = [];
  }
  const cleared: string[] = [];
  for (const name of names) {
    const key = name.slice(0, -".json".length);
    const pointer = readSessionPointer(repoRoot, key);
    if (pointer !== null && pointer.task === task) {
      if (pointer.line && taskLine && pointer.line !== taskLine) continue;
      rmSync(join(dir, name), { force: true });
      cleared.push(key);
    }
  }
  if (readLegacyPointer(repoRoot) === task) {
    writeLegacyPointer(repoRoot, null);
  }
  return cleared;
}
