import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { aliases, entries, ompCommitRule, ompRoleNames, piSource } from '../delegate/skills.mjs';

export { entries };

export function expand(root, key, args, mode = 'review') {
  if (!entries.includes(key)) throw new Error('Unknown nonllis entry');
  const [target, section] = Object.hasOwn(aliases, key) ? aliases[key] : [key];
  const file = join(root, piSource(target));
  let body = readFileSync(file, 'utf8').replaceAll('\r\n', '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  if (section) {
    const parts = body.split('\n## ' + section + '\n');
    if (parts.length !== 2) throw new Error('Missing nonllis section: ' + section);
    body = parts[1].split('\n## ')[0];
  }
  if (!['on', 'review', 'off'].includes(mode) && key !== 'status') return ompCommitRule(mode);
  const commit = ['start', 'check', 'update-spec', 'finish'].includes(key);
  const rule = commit ? '\n\n' + ompCommitRule(mode) : '';
  if (mode !== 'on' && (target === 'start' || target === 'check')) {
    body = body.replace(/仅 on 且节约总成本时，.*$/gm, '主会话负责核实，禁止子代理再派发或管理任务与 Git。');
  }
  body = ompRoleNames(body).replace(/^请求参数 \$ARGUMENTS$/gm, '')
    .replace(/本会话下一轮起扩展自动生效.*$/gm, '当前回合即可继续使用工具')
    .replace(/工作提交合入主检出后按 .*?。/g, '提交前先核对下方 omp 要求，合入主检出后按 /nonllis-finish 收尾。')
    .replace('on 和 review 按档位执行。', 'on 和 review 的常规验证按档位执行，正式提交另按下方 omp 要求。')
    .replace(/^- 用 `acp_delegate` .*$/gm, '- 需要独立评审时，按 /nonllis-finish 对预览补丁发起受管评审。未核实时保持待评审，阻止提交和收尾。')
    .replace(/\]\(((?:\.\.?\/|references\/)[^)]+)\)/g, (_, path) => '](' + resolve(dirname(file), path) + ')');
  if (mode === 'off' && target === 'check') {
    // Avoid a second dispatch path in the disabled profile. Tier escalation
    // and Plan slices still apply, even though every tier is self-checked.
    body = body.replace(/on 和 review 的常规验证[\s\S]*?(?=\n## spec\n)/,
      '当前明确关闭派发，常规验证逐行自检。跨可执行层且含 extensions/、碰不变量、新接口或超过 300 行时升 large。超档先用 `nonllis_task start` 升档，不降档。large 每片最多 45 分钟，逐片复验。\n')
      .replace(/`Delegation: review` 与 on 下，.*?其他情况须先通过自检。/, '');
  }
  if (target === 'finish' && !section) body = body.split('\n## close\n')[0] + `
## 正式收尾
仅主会话执行。用户暂缓时停止提交、归档和日志。禁止 push 和 amend。在任务检出提交工作，合入后用原会话切回主检出收尾，合入后的文件树和未提交依赖须与评审时一致。每一步等待上一步成功。不要直接暂存、提交、归档或伪造证据。${rule}
1. 验证后用 eval（language 为 js）发送一行代码 // nonllis:preview {"subject":"工作标题","files":[{"path":"src/a.ts","grep":"仅属于本任务的变更行"}],"tests":["npm test 通过"]${mode === 'off' ? ',"self":"逐行自检与验证通过"' : ''}} 。替换为真实证据与相对路径。逐文件列入任务工件。整文件属于本任务才能省略 grep。受管实现者写入的行也要用 grep 明确选择。检查返回的补丁。
2. 核实本次预览和上述复核证据。复核失败、内容变化或无法核实时停止，修复后重新验证、预览和复核。
3. 仅在通过后用 eval 发送 // nonllis:commit 。核对工作 OID。追加工作提交须重新验证、预览和复核。合入主检出后用 nonllis_task close 传 name、summary、原 tests，宿主附上复核和提交证据。
4. Pending close 时用 eval 发送 // nonllis:archive ，核对路径和差异后发送 // nonllis:seal 。核对归档、日志、索引及独立收尾 OID。中断后恢复原会话用原参数重试 close，禁止重复写日志。
`;
  return 'nonllis-' + target + (section ? ' / ' + section : '') + '\n' + body.trim() +
    (target === 'finish' ? '' : rule) + '\n请求参数 ' + args;
}
