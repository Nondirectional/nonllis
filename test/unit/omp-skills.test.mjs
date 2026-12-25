import { it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { entries, expand } from '../../omp/entries.mjs';

it('expands fixed package sections only and resolves packaged references', () => {
  for (const key of entries) {
    const body = expand(process.cwd(), key, 'literal $& ../other');
    expect(body).toContain('literal $& ../other');
    expect(body).not.toMatch(/acp_delegate|\$nonllis:|\$ARGUMENTS/);
    for (const [, path] of body.matchAll(/\]\(([^)]+)\)/g)) expect(existsSync(path), path).toBe(true);
  }
  expect(expand(process.cwd(), 'status', '')).not.toContain('## plan');
  expect(() => expand(process.cwd(), '../bad', '')).toThrow();
});
