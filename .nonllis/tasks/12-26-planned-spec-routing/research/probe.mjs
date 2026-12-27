/** 在全新的临时仓中用构建好的 CLI 比较首次修改前后的命中和字节。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const cli = resolve(process.argv[2], 'dist/nonllis/dist/cli.mjs');
const home = mkdtempSync(join(tmpdir(), 'nonllis-routes-'));
const cwd = join(home, 'repo');
const env = { HOME: home, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
const run = (...args) => execFileSync(args[0], args.slice(1), { cwd, env, encoding: 'utf8' });
const git = (...args) => run('git', ...args);
const write = (file, content) => {
  const path = join(cwd, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};
const path = 'src/新 文件.ts';
const task = '12-01-a';
const prd = '.nonllis/tasks/' + task + '/prd.md';
const expected = ['directory', 'exact', 'glob'].map(n => '.nonllis/spec/' + n + '.md');
const observations = [];
function check(stage, planned, changed) {
  const result = JSON.parse(run(process.execPath, cli, 'context', 'pi', '--session', 'probe', '--json'));
  const row = result.sections.nonllis_state.match(/^Specs to read: (.+)$/m);
  const files = row ? row[1].split(', ') : [];
  observations.push({ stage, files, bytes: result.bytes });
  if (process.argv[3] === 'old') return;
  assert.deepEqual(files, planned || changed ? expected : []);
  const why = JSON.parse(run(process.execPath, cli, 'spec', 'match', 'pi', '--session', 'probe', '--json'));
  assert.deepEqual(why.matches.map(m => m.file), files);
  for (const m of why.matches) {
    assert.equal(m.hits.length, 1);
    assert.equal(m.hits[0].path, path);
    assert.equal(m.hits[0].source, planned ? changed ? 'both' : 'planned' : 'changed');
  }
}
try {
  write('.nonllis/RUNTIME/sessions/probe.json', JSON.stringify({ task, checkout: '.' }));
  write('.nonllis/tasks/' + task + '/task.json', JSON.stringify({ name: task, title: 'example', status: 'in_progress', branch: 'main' }));
  write(prd, '# test\n');
  for (const [name, pattern] of Object.entries({ exact: path, directory:'src', glob:'src/**/*.ts', miss:'src2', nested:'src/*/*.ts' })) {
    write('.nonllis/spec/' + name + '.md', '---\napplies-to:\n  - ' + pattern + '\nread-when: check\n---\n');
  }
  git('init', '-q', '-b', 'main');
  function commit() {
    git('add', '.');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  }
  commit();
  check('empty', false, false);
  write(prd, '## Planned Paths\n- `' + path + '`\n');
  commit();
  assert.equal(git('status', '--porcelain'), '');
  check('plan', true, false);
  git('switch', '-qc', 'topic');
  write(path, 'a\n');
  check('untracked', true, true);
  git('add', '--', path);
  check('staged', true, true);
  commit();
  check('committed', true, true);
  write(prd, '# test\n');
  check('onlyChanged', false, true);
  console.log(JSON.stringify(observations, null, 2));
} finally {
  rmSync(home, { recursive: true, force: true });
}
