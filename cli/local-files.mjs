/** 只在核实过的根内探测，限量读取，拒绝链接、特殊文件和读取期间的替换。 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { checkedPath } from '../extensions/nonllis/close-files.ts';

export function localStat(root, path, directory = false) {
  const stat = lstatSync(checkedPath(root, path, directory), { throwIfNoEntry: false });
  if (stat && !directory && stat.nlink !== 1) throw Error('文件存在多个链接');
  return stat;
}

export function localText(root, path, limit = 128 * 1024, preserveBOM = false) {
  const before = localStat(root, path);
  if (!before) return;
  if (before.size > limit) throw Error('文件过大');
  const fd = openSync(checkedPath(root, path), constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== before.dev || stat.ino !== before.ino ||
        stat.size !== before.size) throw Error('文件已变化');
    const buffer = Buffer.alloc(stat.size + 1);
    let n = 0;
    while (n < buffer.length) {
      const count = readSync(fd, buffer, n, buffer.length - n, null);
      if (!count) break;
      n += count;
    }
    if (n !== stat.size) throw Error('文件大小变化');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBOM }).decode(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
}
