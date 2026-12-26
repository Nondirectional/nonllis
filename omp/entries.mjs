import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { aliases, entries, piSource } from '../delegate/skills.mjs';

export { entries };

export function expand(root, key, args, mode) {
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
    .replace(/工作提交合入主检出后按 .*?。/g, '按 /nonllis-finish 执行受管评审与选择性提交。')
    .replace(/^- 用 `acp_delegate` .*$/gm, '- 按 /nonllis-finish 对预览补丁运行独立 nonllis_reviewer。未核实时保持待评审，阻止提交和收尾。')
    .replace(/\]\(((?:\.\.?\/|references\/)[^)]+)\)/g, (_, path) => '](' + resolve(dirname(file), path) + ')');
  if (target === 'finish' && !section) body = body.split('\n## close\n')[0] + `
## 正式收尾
仅主会话执行。在任务检出提交工作，合入后用原会话切回主检出收尾，合入后的文件树和未提交依赖须与评审时一致。每一步等待上一步成功。不要直接暂存、提交、归档或伪造证据。
1. 验证后用 eval（language 为 js）发送一行代码 // nonllis:preview {"subject":"工作标题","files":[{"path":"src/a.ts","grep":"仅属于本任务的变更行"}],"tests":["npm test 通过"]} 。替换为真实证据与相对路径。逐文件列入任务工件。整文件属于本任务才能省略 grep。worker 写入的行也要用 grep 明确选择。检查返回的补丁。
2. ${mode === "off" ? "在预览 JSON 附加 self 字段填写逐行自检通过结论。" : "用原生 task 单独派发 nonllis_reviewer，扩展绑定真实任务上下文与补丁。"}评审失败、内容变化或无法核实时停止，修复后重新验证、预览和评审。
3. 仅在通过后用 eval 发送 // nonllis:commit 。核对工作 OID。追加工作提交须重新验证、预览和评审。合入主检出后用 nonllis_task close 传 name、summary、原 tests，宿主附上评审和提交证据。
4. Pending close 时用 eval 发送 // nonllis:archive ，核对路径和差异后发送 // nonllis:seal 。核对归档、日志、索引及独立收尾 OID。中断后恢复原会话用原参数重试 close，禁止重复写日志。
`;
  return 'nonllis-' + target + (section ? ' / ' + section : '') + '\n' + body.trim() + '\n请求参数 ' + args;
}
