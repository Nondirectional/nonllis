import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { aliases, entries, piSource } from '../delegate/skills.mjs';

export { entries };

export function expand(root, key, args) {
  if (!entries.includes(key)) throw new Error('Unknown nonllis entry');
  const [target, section] = Object.hasOwn(aliases, key) ? aliases[key] : [key];
  const file = join(root, piSource(target));
  let body = readFileSync(file, 'utf8').replaceAll('\r\n', '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  if (section) {
    const parts = body.split('\n## ' + section + '\n');
    if (parts.length !== 2) throw new Error('Missing nonllis section: ' + section);
    body = parts[1].split('\n## ')[0];
  }
  body = body.replace(/^请求参数 \$ARGUMENTS$/gm, '')
    .replace(/本会话下一轮起扩展自动生效.*$/gm, '当前回合即可继续使用工具')
    .replace(/工作提交合入主检出后按 .*?。/g, 'omp 安全收尾未接通，保留现场。')
    .replace(/^- 用 `acp_delegate` .*$/gm, '- omp 未核实独立评审，保持待评审，阻止提交和收尾。')
    .replace(/\]\(((?:\.\.?\/|references\/)[^)]+)\)/g, (_, path) => '](' + resolve(dirname(file), path) + ')');
  if (target === 'finish' && !section) body = body.split('\n## close\n')[0] + '\n正式收尾未接通，停止并保留现场。';
  return 'nonllis-' + target + (section ? ' / ' + section : '') + '\n' + body.trim() + '\n请求参数 ' + args;
}
