import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { definitions } from '../../omp/roles.mjs';
import { roleNames } from '../../delegate/models.mjs';

it('generates only the five namespaced roles from shared instructions', () => {
  const roles = definitions(process.cwd());
  expect(Object.keys(roles)).toEqual(roleNames.map(name => 'nonllis_' + name));
  for (const { key, body, file, tools } of Object.values(roles)) {
    expect(body).toContain(readFileSync('agents/' + key + '.md', 'utf8').split('---\n')[2].trim());
    expect(body).toContain(readFileSync('agents/_shared/subagent-conduct.md', 'utf8').trim());
    expect(file).toContain('mcp: none\nblocking: true\nmemory: false');
    expect(tools).toEqual(key === 'worker' ? ['read', 'write'] : ['read']);
    expect(body).not.toContain('主会话调度');
  }
});
