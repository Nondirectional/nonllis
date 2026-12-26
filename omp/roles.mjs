import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { roleNames } from '../delegate/models.mjs';

const protocol = '本宿主受管格式优先。仅在验收通过时首行输出 DONE PASS，换行后写明确通过的结论与核验依据。否则输出 BLOCKED 和原因。';

// Emit native resources and the expected definitions from the same build input.
// Keep raw templates out of the host's agent discovery directory.
export function definitions(root) {
  const read = file => readFileSync(join(root, 'agents', file), 'utf8').trim();
  const conduct = read('_shared/subagent-conduct.md');
  return Object.fromEntries(roleNames.map(key => {
    const name = 'nonllis_' + key;
    const source = read(key + '.md');
    const description = source.match(/^description: .+$/m)[0];
    const tools = key === 'worker' ? ['read', 'write'] : ['read'];
    const body = [conduct, source.replace(/^---\n[\s\S]*?\n---\n/, '').trim(), key === 'reviewer' && protocol]
      .filter(Boolean).join('\n\n');
    const file = ['---', 'name: ' + name, description, 'tools: [' + tools.join(', ') + ']',
      'mcp: none', 'blocking: true', 'memory: false', '---', body, ''].join('\n');
    return [name, { key, body, tools, file }];
  }));
}
