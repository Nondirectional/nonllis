import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseCommand } from '../../cli/args.ts';
import { draftSpec, printDraft } from '../../cli/draft.mjs';
import { parseFrontMatter } from '../../extensions/nonllis/spec-routing.ts';
import { makePolyrepo } from '../fixtures/polyrepo.ts';

function fresh(ctx) {
  const tmp = mkdtempSync(join(tmpdir(), 'draft-'));
  ctx.onTestFinished(() => rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

it('独立参数不允许写入或混用宿主选项', () => {
  expect(parseCommand(['spec', 'draft'])).toEqual({ kind: 'draft', json: false });
  expect(parseCommand(['spec', 'draft', '--json']).json).toBe(true);
  for (const opt of ['--write', 'pi', '--session', '--dry-run', '--json']) {
    expect(() => parseCommand(['spec', 'draft', '--json', opt])).toThrow();
  }
});

it('无需初始化，只列可核对的候选和行号，保留已有规则', ctx => {
  const root = fresh(ctx);
  expect(printDraft(draftSpec(root), false)).toContain('未找到');
  expect(existsSync(join(root, '.nonllis'))).toBe(false);
  execFileSync('git', ['init', '-q'], { cwd: root });
  const file = join(root, '.nonllis/spec/index.md');
  mkdirSync(join(root, '.nonllis/spec'), { recursive: true });
  writeFileSync(file, 'PRIVATE');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/server.mjs'), 'PRIVATE');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ main: './src/server.mjs',
    scripts: { test: 'touch PRIVATE', lint: '', publish: 'PRIVATE', 'test;PRIVATE': 'x' } }));
  writeFileSync(join(root, 'README.md'), '# PRIVATE\n## Testing\n npm test\n');
  const stamp = lstatSync(file).mtimeMs;
  const result = draftSpec(root);
  expect(result).toEqual(draftSpec(root));
  expect(result.facts).toEqual([
    { kind: 'directory', path: 'src' },
    { kind: 'entry', path: 'src/server.mjs', source: 'package.json#main' },
    { kind: 'guide', path: 'README.md', line: 2 },
    { kind: 'check', cwd: '.', path: 'package.json', command: 'npm run test', key: 'scripts.test', reference: 'README.md:3' },
  ]);
  expect(parseFrontMatter(printDraft(result, false))['applies-to']).toEqual(['src', 'src/server.mjs', 'README.md', 'package.json']);
  expect(printDraft(result, true)).not.toContain('PRIVATE');
  expect(readFileSync(file, 'utf8')).toBe('PRIVATE');
  expect(lstatSync(file).mtimeMs).toBe(stamp);
  expect(existsSync(join(root, 'PRIVATE'))).toBe(false);
});

it('跳过链接、管道、超限和损坏的来源', ctx => {
  const root = fresh(ctx);
  const external = fresh(ctx);
  writeFileSync(join(external, 'index.js'), 'x');
  symlinkSync(external, join(root, 'src'));
  linkSync(join(external, 'index.js'), join(root, 'index.js'));
  symlinkSync(join(external, 'index.js'), join(root, 'index.ts'));
  writeFileSync(join(root, 'README.md'), '## Usage\n' + 'x'.repeat(131072));
  writeFileSync(join(root, 'package.json'), 'PRIVATE');
  const result = draftSpec(root);
  if (process.platform !== 'win32' && existsSync('dist/cli.mjs')) {
    execFileSync('mkfifo', [join(root, 'main.py')]);
    const output = execFileSync(process.execPath, [join(process.cwd(), 'dist/cli.mjs'), 'spec', 'draft', '--json'],
      { cwd: root, encoding: 'utf8', timeout: 5000 });
    expect(JSON.parse(output).warnings.join()).toContain('main.py');
  }
  expect(result.facts).toEqual([]);
  expect(result.warnings.join()).toMatch(/README.md/);
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
});

it('只读主检出成员，拒绝越界和链接清单', ctx => {
  const f = makePolyrepo(fresh(ctx), { lines: ['hy'] });
  writeFileSync(join(f.backend, 'package.json'), '{"scripts":{"build":"PRIVATE"}}');
  mkdirSync(join(f.frontend, 'src'));
  mkdirSync(join(f.lineRepo('hy', 'backend'), 'docs'));
  expect(draftSpec(f.platform).facts).toEqual([
    { kind: 'check', path: 'backend/package.json', command: 'npm run build', key: 'scripts.build', cwd: 'backend' },
    { kind: 'directory', path: 'frontend/src' },
  ]);
  f.writeReposJson({ repos: [{ id: 'bad', path: '../backend' }] });
  expect(draftSpec(f.platform).warnings).toHaveLength(1);
  f.removeReposJson();
  symlinkSync(join(f.backend, 'package.json'), f.reposJson);
  expect(draftSpec(f.platform).facts).toEqual([]);
});
