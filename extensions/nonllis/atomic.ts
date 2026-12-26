/**
 * atomic.ts — 项目元数据的普通文件读取与原子写入。
 *
 * 从 tasks.ts 抽出的原因：pointers.ts 需要原子写，而 tasks.ts 依赖 pointers.ts，
 * 若继续放在 tasks.ts 会形成循环 import。tasks.ts 仍 re-export，既有调用方（journal.ts）不变。
 */

import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

/** 没有写端的命名管道会让同步读取无限等待。先检查目标，再用非阻塞打开的同一描述符复核和读取。 */
export function readMetadataText(file: string): string {
  if (!statSync(file).isFile()) throw Error("Expected regular metadata file: " + file);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw Error("Expected regular metadata file: " + file);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * 原子写文本：先写同目录 tmp 文件，再 rename 覆盖目标。
 * rename 在同一文件系统内是原子的，读者要么看到旧内容要么看到新内容。
 */
export function writeFileAtomic(file: string, content: string): void {
  // 进程号会复用，固定临时路径可能已经是用户的文件或链接。只替换自己独占创建的文件。
  const tmp = `${file}.tmp-${randomUUID()}`;
  writeFileSync(tmp, content, { flag: "wx", encoding: "utf8" });
  try {
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}
