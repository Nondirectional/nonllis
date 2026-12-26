import { expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, linkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { handoff, verifyTargets } from '../../omp/delegate.mjs';
import { setOmpSetting } from '../../cli/delegate.ts';
import { ompSetting } from '../../delegate/toggle.ts';

function fixture(clean) {
  const dir = mkdtempSync(join(tmpdir(), 'omp-delegate-'));
  clean(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

it('requires explicit on, preserves malformed and conflicting markers', ({ onTestFinished }) => {
  const home = fixture(onTestFinished);
  const mode = () => ompSetting(home, 'delegate').mode;
  expect(mode()).toBe('review');
  for (const target of ['on', 'off', 'on', 'review', 'on']) {
    setOmpSetting(home, 'delegate', target);
    expect(mode()).toBe(target);
  }
  writeFileSync(join(home, 'nonllis-omp-delegate.disabled'), 'nonllis delegate off\n');
  expect(mode).toThrow();
  expect(() => setOmpSetting(home, 'delegate', 'review')).toThrow();
});

it('binds workers to the approved task and the selected member checkout', ({ onTestFinished }) => {
  const root = fixture(onTestFinished);
  const member = join(root, 'lines/a');
  mkdirSync(member, { recursive: true });
  mkdirSync(join(root, '.nonllis'));
  mkdirSync(join(root, 'lines/b'));
  mkdirSync(join(root, 'main'));
  writeFileSync(join(root, '.nonllis/repos.json'), JSON.stringify({
    repos: [{ id: 'common', path: '.' }, { id: 'code', path: 'main' }],
    lines: { dir: 'lines', repos: [{ id: 'code', path: '.' }] },
  }));
  const target = join(member, 'target');
  writeFileSync(target, 'original');
  symlinkSync(target, join(member, 'symlink'));
  linkSync(target, join(member, 'alias'));
  const info = { root, dir: join(root, '.nonllis/tasks/lines/a/current'), repos: [{ id: 'code', root: member }],
    line: 'a', task: { status: 'in_progress', name: 'current' } };
  const run = (file, task = 'current', agent = 'nonllis_worker') => handoff(info, {
    task: 'goal', agent, solutionSpace: JSON.stringify({ approvedTask: task, acceptance: 'test', read: [], write: [file] }),
  });
  const file = join(member, 'safe');
  expect(run(file).brief).toContain('Customer line: a\nDispatch paths: code=' + member);
  expect(() => run(file, 'old')).toThrow();
  expect(() => run(file, 'current', 'nonllis_oracle')).toThrow();
  for (const path of ['.git', '.nonllis', 'target', 'symlink', 'alias', '../other', 'safe:1', 'safe#L3', 'write\u00a0me', 'write\u3000me']) {
    expect(() => run(member + '/' + path)).toThrow();
  }
  info.repos.push({ id: 'common', root });
  expect(run(file).write).toEqual([file]);
  expect(() => run(join(root, 'lines/b/other'))).toThrow();
  expect(() => run(join(root, 'main/other'))).toThrow();
  expect(() => run(join(member, 'draft file.ts'))).toThrow(/draft selector/);
  const nested = join(root, 'trees/b/code');
  mkdirSync(nested, { recursive: true });
  const other = join(nested, 'target');
  const approved = run(other);
  writeFileSync(join(nested, '.git'), 'gitdir: other');
  expect(approved.checkScope).toThrow(/nested checkout/);
  expect(() => run(other)).toThrow(/nested checkout/);
  rmSync(join(nested, '.git'));
  mkdirSync(join(nested, '.git'));
  expect(() => run(other)).toThrow(/nested checkout/);
  rmSync(join(nested, '.git'), { recursive: true });
  mkdirSync(join(member, '.git'));
  expect(run(file).write).toEqual([file]);
  mkdirSync(join(nested, '.nonllis'));
  expect(() => run(other)).toThrow(/nested checkout/);
  info.repos[0] = { id: 'code', root: join(root, 'main'), fallback: true };
  expect(() => run(join(root, 'main/other'))).toThrow();
  expect(() => run(file)).toThrow();
  info.task.status = 'planning';
  expect(() => run(file)).toThrow();
});

it('restricts worker writes to files visible to selective Git review', async ({ onTestFinished }) => {
  const root = fixture(onTestFinished);
  const member = join(root, 'member');
  const exec = async (cmd, args, options) => {
    expect(options.cwd).toBe(root);
    try { return { ...await promisify(execFile)(cmd, args, options), code: 0 }; }
    catch (error) { return error; }
  };
  const git = args => promisify(execFile)('git', args, { cwd: root });
  await git(['init', '-q']);
  await git(['init', '-q', 'member']);
  const check = path => verifyTargets({ exec, ws: { checkoutRoot: root } }, [path]);
  const file = join(root, 'file');
  await expect(check(file)).resolves.toBeUndefined();
  await expect(check(join(member, 'target'))).rejects.toThrow(/checkout/);
  writeFileSync(file, 'hello');
  await git(['add', 'file']);
  await expect(check(file)).resolves.toBeUndefined();
  await git(['update-index', '--assume-unchanged', 'file']);
  await expect(check(file)).rejects.toThrow(/index/);
});
