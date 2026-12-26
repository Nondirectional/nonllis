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

it.each([undefined, 'review', 'on', 'off'])('separates validation and managed commits for %s', mode => {
  for (const key of ['start', 'check', 'brainstorm', 'before-dev']) {
    const args = 'keep `worker` and `researcher`';
    const body = expand(process.cwd(), key, args, mode);
    expect(body.endsWith(args)).toBe(true);
    const text = body.slice(0, -args.length);
    expect(text).not.toMatch(/`(researcher|planner|oracle|worker|reviewer)`/);
    expect(text.includes('`nonllis_researcher`')).toBe(mode === 'on');
  }
  for (const key of ['check', 'update-spec', 'start', 'finish']) {
    const text = expand(process.cwd(), key, 'last', mode);
    expect(text, key).toContain('每笔正式工作提交');
    expect(text, key).toContain('/nonllis-finish');
    expect(text).toContain('保留更严格的项目要求');
    if (mode === 'off') {
      expect(text).toContain('self');
      expect(text).not.toContain('nonllis_reviewer');
    } else {
      expect(text).toContain('nonllis_reviewer');
      expect(text).toContain('包括 trivial 和未命中阈值的 normal');
      expect(text).not.toContain('填写 self');
    }
  }
  const check = expand(process.cwd(), 'check', '', mode);
  expect(check).toContain('常规验证');
  expect(check).toContain('超档');
  const finish = expand(process.cwd(), 'finish', '', mode);
  expect(finish).toContain('暂缓');
  expect(finish).toContain('nonllis:preview');
  expect(finish).toContain('nonllis:seal');
  const preview = JSON.parse(finish.match(/nonllis:preview (\{[^\n]+\}) /)[1]);
  expect(Object.hasOwn(preview, 'self')).toBe(mode === 'off');
  expect(expand(process.cwd(), 'journal', '', mode)).not.toContain('nonllis:preview');
  expect(expand(process.cwd(), 'before-dev', '', mode)).not.toContain('nonllis:commit');
});

it('does not offer self review or submission when settings cannot be verified', () => {
  for (const key of ['check', 'update-spec', 'finish']) {
    const body = expand(process.cwd(), key, '', { warning: 'corrupt' });
    expect(body).toContain('暂停');
    expect(body).not.toMatch(/填写 self|nonllis:commit/);
  }
});
