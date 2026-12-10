/**
 * task-name.ts — 任务目录名校验（tasks.ts / pointers.ts 共用，放在叶模块避免循环 import）。
 */

/**
 * 任务目录名合法性（review M3）：只允许单段纯目录名。
 * 含 `/`、`\`、空字符会逃出 `.nonllis/tasks/`；`.` / `..` 是特殊目录段；空白名等于没给。
 * 工具入口与 active 指针解析都走这一道，非法一律按错误 / stale 处理。
 */
export function isValidTaskName(name: string): boolean {
  return name.trim() !== "" && !/[/\\\0]/.test(name) && name !== "." && name !== "..";
}
