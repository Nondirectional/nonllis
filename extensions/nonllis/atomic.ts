/**
 * atomic.ts — 原子写文本（全 package 唯一实现）。
 *
 * 从 tasks.ts 抽出的原因：pointers.ts 需要原子写，而 tasks.ts 依赖 pointers.ts，
 * 若继续放在 tasks.ts 会形成循环 import。tasks.ts 仍 re-export，既有调用方（journal.ts）不变。
 */

import { writeFileSync, renameSync } from "node:fs";

/**
 * 原子写文本：先写同目录 tmp 文件，再 rename 覆盖目标。
 * rename 在同一文件系统内是原子的，读者要么看到旧内容要么看到新内容。
 */
export function writeFileAtomic(file: string, content: string): void {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, file);
}
