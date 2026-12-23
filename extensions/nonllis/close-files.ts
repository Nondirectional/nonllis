/**
 * 收尾的文件边界与并发控制。先验证真实目录，再按原始内容和计划内容二选一恢复。
 * 锁只保护同一主检出的收尾写入，不能代替检查用户在两次调用之间所做的修改。
 */
import { createHash } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { writeFileAtomic } from "./atomic.ts";
import { RUNTIME_DIR } from "./pointers.ts";
import type { JournalWrite } from "./journal.ts";

/** 本地恢复记录用内容摘要识别同一次调用，不把用户传入的名字拼成运行时文件名。 */
export function digest(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

/** 只允许检出中的普通文件或目录。逐段 lstat 也能识别悬空链接。 */
export function checkedPath(root: string, rel: string, dir = false): string {
  const parts = rel.split("/");
  let file = root;
  for (const [i, part] of parts.entries()) {
    if (!part || part === "." || part === ".." || /[\\\0]/.test(part)) throw Error(`Invalid close path: ${rel}`);
    file = join(file, part);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && !(dir || i !== parts.length - 1 ? stat.isDirectory() : stat.isFile())) {
      throw Error(`Unexpected file type or symbolic link: ${file}`);
    }
  }
  return file;
}

export const PENDING = RUNTIME_DIR + "/close-pending.json";

/** 读取前核对完整性。宿主恢复临时客户线时必须和收尾执行用同一份记录。 */
export function readRecord<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  const { checksum, data } = JSON.parse(readFileSync(file, "utf8"));
  if (!data || typeof data !== "object" || checksum !== digest(JSON.stringify(data))) {
    throw Error(`Invalid recovery file: ${file}. Inspect the archive, journal and Git history before retrying.`);
  }
  return data;
}

/** 同机进程先声明再检查。崩溃进程留下的声明不会阻塞恢复，同进程重入由 wx 拦截。 */
export async function withCloseLock<T>(root: string, action: () => Promise<T>, manual = false): Promise<T> {
  const dir = checkedPath(root, RUNTIME_DIR, true);
  if (!existsSync(dir)) {
    if (manual) return action();
    mkdirSync(dir, { recursive: true });
  }
  const own = `close-${process.pid}.lock`;
  const lock = join(dir, own);
  writeFileSync(lock, "", { flag: "wx" });
  try {
    for (const file of readdirSync(dir)) {
      const pid = /^close-(\d+)\.lock$/.exec(file)?.[1];
      if (!pid || file === own) continue;
      try {
        process.kill(Number(pid), 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ESRCH") continue;
        throw error;
      }
      throw Error("Another close or journal operation is in progress. Retry after it finishes.");
    }
    if (manual && existsSync(checkedPath(root, PENDING))) {
      throw Error("An interrupted close needs recovery. Retry close before writing another journal or archive.");
    }
    return await action();
  } finally {
    unlinkSync(lock);
  }
}

/** 以任务目录为边界记录路径和内容，拒绝链接和未知文件。目录移动后仍可校验同一份清单。 */
export function taskFiles(root: string, rel: string): Record<string, string> {
  const dir = checkedPath(root, rel, true);
  const entries: [string, string][] = [];
  function walk(path: string) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) {
        const name = relative(dir, file).split(sep).join("/");
        entries.push([name, digest(readFileSync(file))]);
      } else throw Error(`Cannot close with a link or special file: ${file}`);
    }
  }
  walk(dir);
  return Object.fromEntries(entries.sort(([a], [b]) => a < b ? -1 : 1));
}

/** 路径仅在首次规划时从任务定位结果产生。恢复时按名称、线和日期重新推导。 */
export interface CloseFiles {
  src: string;
  dest: string;
  original: Record<string, string>;
  metadata: string;
  journal: JournalWrite[];
}

function needsWrite(root: string, write: JournalWrite): boolean {
  const path = checkedPath(root, write.path);
  const content = existsSync(path) ? readFileSync(path, "utf8") : null;
  if (content === write.after) return false;
  if (content === write.before) return true;
  throw Error(`Unexpected changes in ${write.path}. Inspect before retrying close.`);
}

/** 只接受移动前、移动后和已补全元数据三种任务树，日志与索引也必须匹配原值或计划值。 */
export function inspectFiles(root: string, plan: CloseFiles) {
  const src = checkedPath(root, plan.src, true);
  const dest = checkedPath(root, plan.dest, true);
  const moved = existsSync(dest);
  if (existsSync(src) === moved) throw Error("Task and archive paths conflict or are both missing.");
  const actual = taskFiles(root, moved ? plan.dest : plan.src);
  const updated = moved && actual["task.json"] === digest(plan.metadata);
  if (updated) actual["task.json"] = plan.original["task.json"];
  if (JSON.stringify(actual) !== JSON.stringify(plan.original)) throw Error("Task files changed during close.");
  const writes = plan.journal.filter(write => needsWrite(root, write));
  return { src, dest, moved, updated, writes };
}

/** 完成已预检的文件步骤，原子替换前重新比对。发生故障时由调用方保留恢复计划。 */
export function applyFiles(root: string, plan: CloseFiles, step: (message: string) => void) {
  step(`verify ${plan.src} and ${plan.dest}`);
  const state = inspectFiles(root, plan);
  if (!state.moved) {
    step(`move task to ${plan.dest}`);
    mkdirSync(dirname(state.dest), { recursive: true });
    renameSync(state.src, state.dest);
  }
  if (!state.updated) {
    step(`task moved, update ${plan.dest}/task.json`);
    writeFileAtomic(join(state.dest, "task.json"), plan.metadata);
  }
  for (const write of state.writes) {
    step(`task archived, update ${write.path}`);
    if (needsWrite(root, write)) writeFileAtomic(join(root, write.path), write.after);
  }
}
