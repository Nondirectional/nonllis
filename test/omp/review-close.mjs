import '../../omp/build.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync, watch, unlinkSync, chmodSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpack } from './package.mjs';
import { adopt } from './handoff.mjs';
import { action, tools, withFixture } from './fixture.mjs';

const plugin = fileURLToPath(new URL('../../dist/omp/nonllis', import.meta.url));
const role = 'nonllis_reviewer';
const judge = action('task', { context: 'exclude-parent-data', tasks: [{ agent: role, task: 'Verify', solutionSpace: 'review' }] });
const cell = code => action('eval', { language: 'js', code: '// nonllis:' + code, title: 'Nonllis test' });
const pass = 'DONE PASS\nScoped candidate and tests passed';
const isChild = r => r.messages.some(m => m.role === 'system' && JSON.stringify(m).includes('Read only the listed files'));
const tests = ['npm test passed'];
const open = (fx, ...args) => fx.open({ discover: true, extra: args });
const last = packet => packet.messages.filter(m => m.role === 'tool').at(-1)?.content;
async function setup(fx, variant) {
  const path = join(plugin, 'agents', role + '.md');
  mkdirSync(join(fx.agent, 'agents'), { recursive: true });
  if (variant === 'handoff') {
    unpack(fx)('install omp');
  } else fx.command(['plugin', 'link', plugin]);
  if (variant === 'shadow') {
    mkdirSync(join(fx.work, '.omp/agents'), { recursive: true });
    copyFileSync(path, join(fx.work, '.omp/agents', role + '.md'));
  }
  if (variant === 'off') writeFileSync(join(fx.agent, 'nonllis-omp-delegate.disabled'), 'nonllis delegate off\n');
  if (variant === 'normal-on') writeFileSync(join(fx.agent, 'nonllis-omp-delegate.enabled'), 'nonllis delegate on\n');
  let rpc = await open(fx);
  const run = async (step, child = () => pass) => {
    let n = 0;
    const packets = await fx.turn(rpc, 'PARENT_PRIVATE', r => isChild(r) ? child(r) : ++n === 1 ? step : undefined);
    const result = last(packets.at(-1));
    if (process.env.DEBUG_OMP) console.log(step.name, step.args.action, JSON.stringify(result)?.slice(0, 420));
    return { result, packets };
  };
  await run(action('nonllis_init'));
  let root = fx.work;
  const write = (path, text) => writeFileSync(join(root, path), text);
  const line = variant === 'line';
  if (line) {
    const repos = [{ id: 'member', path: 'member' }];
    write('.nonllis/repos.json', JSON.stringify({ root: '.', repos, lines: { dir: 'lines', env: 'NONLLIS_LINE', repos } }));
    write('.gitignore', '/member/\n/lines/\n');
    fx.git(['init', '-q', '-b', 'main', 'member']);
    fx.git(['-C', 'member', 'commit', '--allow-empty', '-qm', 'base']);
    fx.git(['-C', 'member', 'worktree', 'add', '-qb', 'hy', '../lines/hy/member']);
  }
  const base = 'operator=old\n' + 'unchanged\n'.repeat(16) + 'owned=old\n';
  if (variant === 'tree') write('.nonllis/worktree.json', JSON.stringify({ root: '../repo-wt/{slug}', branch: 'feat/{slug}' }));
  if (variant === 'review') {
    mkdirSync(join(root, 'removed'));
    write('removed/last.txt', 'delete me\n');
    fx.git(['add', 'removed/last.txt']);
  }
  write('mixed.txt', base);
  write('user.txt', 'original\n');
  fx.git(['add', '.nonllis', 'AGENTS.md', 'mixed.txt', 'user.txt']);
  fx.git(['commit', '-qm', 'fixture']);
  const head = fx.git(['rev-parse', 'HEAD']);
  if (variant === 'refresh') fx.git(['update-index', '--assume-unchanged', '.nonllis/spec/index.md']);
  if (variant !== 'tree') write('user.txt', 'staged\n');
  fx.git(['add', 'user.txt']);
  const staged = fx.git(['diff', '--cached']);
  const tier = variant === 'normal-on' ? 'normal' : variant === 'trivial-review' ? 'trivial' : 'large';
  await run(action('nonllis_task', { action: 'create', title: 'Example', slug: 'example', tier, ...(line ? { line: 'hy' } : {}) }));
  const tasks = line ? '.nonllis/tasks/lines/hy' : '.nonllis/tasks';
  const name = readdirSync(join(fx.work, tasks)).find(n => n.endsWith('-example'));
  const dir = tasks + '/' + name;
  write(dir + '/prd.md', '# Example\n## Goal\nTest\n## Requirements\n- Scope\n## Acceptance Criteria\n- [ ] evidence\n');
  const started = await run(action('nonllis_task', { action: 'start', name }));
  assert.match(started.result, /Started/);
  assert.match(started.result, new RegExp('Tier: ' + tier));
  assert.match(started.result, /每笔正式工作提交/);
  assert.match(started.result, variant === 'off' ? /填写 self/ : /只读 nonllis_reviewer/);
  if (variant === 'handoff') {
    for (const host of ['pi', 'codex']) {
      await rpc.close();
      await adopt(fx, name, host);
      rpc = await open(fx);
      const again = await run(action('nonllis_task', { action: 'start', name }));
      assert.match(again.result, /Adopted/);
      assert(!JSON.stringify(again.packets[0].messages).includes('Active task: .nonllis/tasks/' + name));
      console.log('Passed omp → ' + host + ' → omp');
    }
  }
  if (variant === 'tree') {
    assert.match((await run(action('nonllis_worktree', { action: 'up', task: name }))).result, /task.json updated/);
    root = join(fx.root, 'repo-wt/example');
    await fx.turn(rpc, '/move ' + root);
  }
  write('mixed.txt', variant === 'tree' ? base.replace('owned=old', 'owned=new') : base.replace('operator=old', 'operator=new').replace('owned=old', 'owned=new'));
  const spec = { subject: 'feat: scoped work', tests, files: [
    { path: 'mixed.txt', grep: 'owned=' }, { path: dir + '/prd.md' }, { path: dir + '/task.json' },
  ] };
  if (variant === 'refresh') {
    mkdirSync(join(root, dir, 'research'));
    const journal = '.nonllis/workspace/non/journal-1.md';
    write(journal, (existsSync(join(root, journal)) ? readFileSync(join(root, journal), 'utf8') : '') + 'Reviewed note\n');
    spec.files.push({ path: journal });
    for (const path of [dir + '/research/notes.md', 'scoped.txt', 'revised.txt']) {
      write(path, 'first review\n');
      spec.files.push({ path });
    }
  }
  if (variant === 'review') {
    rmSync(join(root, 'removed'), { recursive: true });
    spec.files.push({ path: 'removed/last.txt' });
  }
  if (variant === 'off') spec.self = '逐行核对候选补丁及全量验证通过，未进行独立评审。';
  if (variant === 'normal-on') {
    // Same layer, added coverage and no API or invariant changes.
    write('mixed.test.js', "require('node:assert').match(require('node:fs').readFileSync('mixed.txt','utf8'), /^owned=new$/m);\n");
    execFileSync(process.execPath, ['--test', 'mixed.test.js'], { cwd: root });
    spec.files.push({ path: 'mixed.test.js' });
    spec.tests = ['node --test mixed.test.js passed'];
  }
  if (tier !== 'large') {
    // A routine verify can be self-checked. The host must still reject self
    // evidence for a formal commit, even on a trivial task.
    const [check] = await fx.turn(rpc, '/nonllis-check verify');
    const message = JSON.stringify(check.messages.at(-1));
    assert(message.includes('每笔正式工作提交') && message.includes('nonllis_reviewer'));
    assert(!message.includes('填写 self'));
    assert.match((await run(cell('preview ' + JSON.stringify({ ...spec, self: '逐行自检通过' })))).result, /Invalid self review/);
    assert.match((await run(action('bash', { command: 'git commit -m bypass -- mixed.txt' }))).result, /verified nonllis selective commit flow/);
    assert.equal(fx.git(['rev-parse', 'HEAD']), head);
    assert.equal(fx.git(['diff', '--cached']), staged);
  }
  const preview = cell('preview ' + JSON.stringify(spec));
  const close = action('nonllis_task', { action: 'close', name, tests: spec.tests, summary: 'Verified scoped example' });
  const patch = await run(preview);
  assert.match(patch.result, /owned=new/);
  assert(!patch.result.includes('operator=new'));
  if (tier !== 'large') {
    if (tier === 'normal') assert.match(patch.result, /mixed\.test\.js/);
    assert.match((await run(cell('commit'))).result, /Review or preview pending/);
    assert.equal(fx.git(['rev-parse', 'HEAD']), head);
    assert.equal(fx.git(['diff', '--cached']), staged);
    assert.match((await run(preview)).result, /owned=new/);
  }
  return { run, close, preview, rpc, name, head, staged, base, write,
    async resume() {
      const { sessionFile } = await rpc.command('get_state');
      await rpc.close();
      rpc = await open(fx, '--resume', sessionFile);
    },
    stop: () => rpc.close() };
}

async function lifecycle(fx, variant) {
  const { run, close, name, head, staged, base, resume, stop } = await setup(fx, variant);
  if (variant === 'review') {
    for (const command of ['git stage -- mixed.txt', ...['add -- mixed.txt', 'stage -- mixed.txt',
      'commit -m bypass -- mixed.txt'].map(cmd => 'git -c color.ui=false ' + cmd)]) {
      const blocked = await run(action('bash', { command }));
      assert.match(blocked.result, /verified nonllis selective commit flow/);
    }
    assert.equal(fx.git(['rev-parse', 'HEAD']), head);
    assert.equal(fx.git(['diff', '--cached']), staged);
  }
  if (variant !== 'off') {
    let reads = 0;
    const review = await run(judge, request => {
      assert.deepEqual(tools(request), ['read']);
      return reads++ === 0 ? action('read', { path: join(fx.work, '.nonllis/tasks', name, 'prd.md') }) : pass;
    });
    assert.equal(reads, 2);
    const request = review.packets.find(isChild);
    assert(request);
    assert.deepEqual(tools(request), ['read']);
    const content = JSON.stringify(request.messages);
    for (const term of [fx.work, name, 'prd.md', 'owned=new', 'npm test passed']) assert(content.includes(term), term);
    assert(!content.includes('PARENT_PRIVATE') && !content.includes('exclude-parent-data'));
    assert.match(review.result, /nonllis:commit/);
  }
  const work = await run(cell('commit'));
  assert.match(work.result, /Verified work/);
  if (variant === 'review') assert.equal(fx.git(['ls-tree', 'HEAD', 'removed']), '');
  let oid = fx.git(['rev-parse', 'HEAD']);
  assert.equal(fx.git(['rev-parse', 'HEAD^']), head);
  assert.equal(fx.git(['show', 'HEAD:mixed.txt']), base.replace('owned=old', 'owned=new').trim());
  if (variant === 'review') {
    writeFileSync(join(fx.work, 'followup.txt'), 'verified follow-up\n');
    await run(cell('preview ' + JSON.stringify({ subject: 'fix: follow-up', tests, files: [{ path: 'followup.txt' }] })));
    assert.match((await run(judge)).result, /nonllis:commit/);
    assert.match((await run(cell('commit'))).result, /Verified work/);
    assert.equal(fx.git(['rev-parse', 'HEAD^']), oid);
    oid = fx.git(['rev-parse', 'HEAD']);
  }
  const changedTests = await run(action('nonllis_task', { ...close.args, tests: ['Unreviewed checks passed'] }));
  assert.match(changedTests.result, /changed tests/);
  if (variant === 'review') {
    const dependency = join(fx.work, 'dependency.txt');
    const watcher = watch(join(fx.work, '.nonllis/RUNTIME'), (_, file) => {
      if (file === 'close-pending.json') writeFileSync(dependency, 'changed during close');
    });
    try {
      assert.match((await run(close)).result, /Dependencies changed during close/);
      assert(!String((await run(cell('archive'))).result).includes('nonllis:seal'));
      assert.equal(fx.git(['rev-parse', 'HEAD']), oid);
    } finally {
      watcher.close();
    }
    unlinkSync(dependency);
  }
  const prepared = await run(close);
  assert.match(prepared.result, /Pending close/);
  if (variant !== 'off') {
    const archive = join(fx.work, '.nonllis/tasks/archive');
    const prd = join(archive, readdirSync(archive)[0], name, 'prd.md');
    chmodSync(prd, 0o755);
    await resume();
    assert.match((await run(close)).result, /Close file mode changed/);
    assert.equal(fx.git(['rev-parse', 'HEAD']), oid);
    chmodSync(prd, 0o644);
    assert.match((await run(close)).result, /Pending close/);
  }
  assert.match((await run(cell('archive'))).result, /nonllis:seal/);
  const done = await run(cell('seal'));
  assert.match(done.result, /Close-out:/);
  assert.equal(fx.git(['rev-parse', 'HEAD^']), oid);
  const closed = fx.git(['rev-parse', 'HEAD']);
  assert.equal((await run(close)).result, done.result);
  assert.equal(fx.git(['rev-parse', 'HEAD']), closed);
  assert.equal(fx.git(['diff', '--cached']), staged);
  assert.equal(readFileSync(join(fx.work, 'mixed.txt'), 'utf8'), base.replace('operator=old', 'operator=new').replace('owned=old', 'owned=new'));
  assert.equal(readFileSync(join(fx.work, '.nonllis/workspace/non/journal-1.md'), 'utf8').split('Verified scoped example').length, 2);
  assert(!existsSync(join(fx.work, '.nonllis/RUNTIME/close-pending.json')));
  await stop();
  console.log('Passed selective work, archive and journal', variant);
}

async function refreshEvidence(fx) {
  const { run, preview, head, staged, stop, write, close, name } = await setup(fx, 'refresh');
  const path = '.nonllis/spec/index.md';
  const original = readFileSync(join(fx.work, path), 'utf8');
  const unchanged = () => {
    assert.equal(fx.git(['rev-parse', 'HEAD']), head);
    assert.equal(fx.git(['diff', '--cached']), staged);
  };
  const pending = async () => {
    assert.doesNotMatch((await run(cell('commit'))).result, /Verified work/);
    unchanged();
    execFileSync(process.execPath, ['-e', "require('node:assert').match(require('node:fs').readFileSync('mixed.txt','utf8'), /^owned=new$/m)"], { cwd: fx.work });
    assert.match((await run(preview)).result, /owned=new/);
  };
  let received = 0;
  const reply = await run(judge, () => {
    received++;
    write(path, original + 'new scope');
    return pass;
  });
  assert.equal(received, 1);
  assert.equal(fx.git(['diff', '--', path]), '');
  assert.doesNotMatch(reply.result, /Run eval \/\/ nonllis:commit/);
  write(path, original);
  await pending();

  const contradiction = await run(judge, () => 'DONE PASS\nTests passed, review expired');
  assert(contradiction.packets.some(isChild));
  assert.doesNotMatch(contradiction.result, /Run eval \/\/ nonllis:commit/);
  await pending();

  // 同一个文件改暂存内容，再把工作区字节还原。只核对工作区会接受不同的候选。
  const accepted = await run(judge);
  assert.match(accepted.result, /Run eval \/\/ nonllis:commit/);
  write('user.txt', 'moved index\n');
  fx.git(['add', 'user.txt']);
  write('user.txt', 'staged\n');
  assert.doesNotMatch((await run(cell('commit'))).result, /Verified work/);
  assert.equal(fx.git(['show', ':user.txt']), 'moved index');
  fx.git(['add', 'user.txt']);
  await pending();

  // 上一次过期后重跑局部检查，只有新的独立回执才可提交。
  const again = await run(judge);
  assert.match(again.result, /Run eval \/\/ nonllis:commit/);
  assert.notEqual(JSON.parse(again.result.split('\n')[0]).source, JSON.parse(accepted.result.split('\n')[0]).source);
  assert.match((await run(cell('commit'))).result, /Verified work/);
  assert.equal(fx.git(['rev-parse', 'HEAD^']), head);
  assert.equal(fx.git(['diff', '--cached']), staged);
  // 评审过的附件和代码即使只出现在第一笔提交，也不能被第二笔的回执遗漏。
  const dir = '.nonllis/tasks/' + name;
  const hidden = [path, dir + '/prd.md', dir + '/research/notes.md', 'scoped.txt', 'revised.txt'];
  const journal = join(fx.work, '.nonllis/workspace/non/journal-1.md');
  const readJournal = () => readFileSync(journal, 'utf8');
  const before = readJournal();
  const index = join(fx.work, '.nonllis/workspace/non/index.md');
  const readIndex = () => existsSync(index) ? readFileSync(index, 'utf8') : null;
  const indexBefore = readIndex();
  for (const followup of [false, true]) {
    if (followup) {
      write('revised.txt', 'second review\n');
      const spec = { subject: 'fix: revise one file', tests, files: [{ path: 'revised.txt' }] };
      assert.match((await run(cell('preview ' + JSON.stringify(spec)))).result, /second review/);
      assert.match((await run(judge)).result, /nonllis:commit/);
      assert.match((await run(cell('commit'))).result, /Verified work/);
    }
    const work = fx.git(['rev-parse', 'HEAD']);
    fx.git(['update-index', '--assume-unchanged', ...hidden]);
    const refused = async file => {
      assert.equal(fx.git(['diff', '--', file]), '');
      assert.match((await run(close)).result, /Reviewed task or specification changed/, file);
      assert(!existsSync(join(fx.work, '.nonllis/RUNTIME/close-pending.json')));
      assert(existsSync(join(fx.work, dir, 'task.json')));
      assert.equal(readJournal(), before);
      assert.equal(readIndex(), indexBefore);
      assert.equal(fx.git(['rev-parse', 'HEAD']), work);
      assert.equal(fx.git(['diff', '--cached']), staged);
    };
    for (const file of hidden) {
      const saved = readFileSync(join(fx.work, file), 'utf8');
      write(file, saved + 'changed after commit');
      await refused(file);
      write(file, saved);
    }
    for (const file of hidden) {
      chmodSync(join(fx.work, file), 0o755);
      await refused(file);
      chmodSync(join(fx.work, file), 0o644);
    }
    fx.git(['update-index', '--no-assume-unchanged', ...hidden]);
  }
  assert.match((await run(close)).result, /Pending close/);
  assert.match((await run(cell('archive'))).result, /nonllis:seal/);
  assert.match((await run(cell('seal'))).result, /Close-out:/);
  assert.equal(fx.git(['diff', '--cached']), staged);
  assert(readJournal().startsWith(before));
  assert.equal(readJournal().split('Verified scoped example').length, 2);
  await stop();
  console.log('Passed stale scope, contradiction, partial staging and fresh independent review');
}

async function denied(fx, variant) {
  const { run, rpc, close, head, stop, write } = await setup(fx, variant);
  if (variant === 'cancel') {
    let parent = 0;
    let aborted;
    fx.reply(r => {
      if (isChild(r)) {
        aborted = rpc.command('abort');
        return 'BLOCKED';
      }
      if (++parent === 1) return judge;
    });
    const result = await rpc.finishPrompt(rpc.submit('prompt', { message: 'cancel review' }));
    await aborted;
    assert.equal(result.status, 'aborted');
  } else {
    if (variant === 'disabled') writeFileSync(join(fx.agent, 'nonllis-omp-delegate.disabled'), 'nonllis delegate off\n');
    let child = 0;
    const review = await run(judge, request => {
      assert.deepEqual(tools(request), ['read']);
      if (['denied', 'trivial-review', 'normal-on'].includes(variant)) return 'BLOCKED Incorrect scope';
      if (variant === 'write' && !child++) return action('nonllis_task', { action: 'create', title: 'unexpected' });
      if (variant === 'issue' && !child++) return action('report_issue', { issue: 'disallowed' });
      return pass;
    });
    if (variant === 'shadow' || variant === 'disabled') assert(!review.packets.some(isChild));
    if (variant === 'trivial-review' || variant === 'normal-on') assert(review.packets.some(isChild));
    if (variant === 'write' || variant === 'issue') assert(child);
    if (variant === 'changed') {
      assert.match(review.result, /nonllis:commit/);
      write('dependency.txt', 'changed');
    } else assert(!review.result.includes('Run eval // nonllis:commit'), review.result);
  }
  await run(cell('commit'));
  await run(close);
  assert.equal(fx.git(['rev-parse', 'HEAD']), head);
  assert(!readdirSync(join(fx.work, '.nonllis/tasks')).some(n => n.includes('unexpected')));
  assert(!existsSync(join(fx.work, '.nonllis/RUNTIME/close-pending.json')));
  await stop();
  console.log('Blocked', variant);
}

async function temporaryLine(fx) {
  const { run, resume, close, stop } = await setup(fx, 'line');
  assert.match((await run(judge)).result, /nonllis:commit/);
  assert.match((await run(cell('commit'))).result, /Verified work/);
  assert.match((await run(close)).result, /Pending close/);
  await resume();
  assert.match((await run(close)).result, /Pending close/);
  assert.match((await run(cell('archive'))).result, /nonllis:seal/);
  assert.match((await run(cell('seal'))).result, /Close-out:/);
  assert.match((await run(close)).result, /Close-out:/);
  assert.equal(readFileSync(join(fx.work, '.nonllis/workspace/non/journal-1.md'), 'utf8').split('Verified scoped example').length, 2);
  await stop();
  console.log('Passed temporary line close and replay');
}

async function transfer(fx) {
  const { run, rpc, close, stop } = await setup(fx, 'tree');
  assert.match((await run(judge)).result, /nonllis:commit/);
  assert.match((await run(cell('commit'))).result, /Verified work/);
  fx.git(['merge', '--no-ff', '-m', 'merge task', 'feat/example']);
  await fx.turn(rpc, '/move ' + fx.work);
  assert.match((await run(close)).result, /Pending close/);
  assert.match((await run(cell('archive'))).result, /nonllis:seal/);
  assert.match((await run(cell('seal'))).result, /Close-out:/);
  await stop();
  console.log('Passed merged worktree close');
}

if (process.argv[2] === 'handoff') await withFixture(fx => lifecycle(fx, 'handoff'));
else if (process.argv[2] === 'close') {
  await withFixture(temporaryLine);
  await withFixture(transfer);
  for (const mode of ['review', 'off']) await withFixture(fx => lifecycle(fx, mode));
} else if (process.argv[2] === 'refresh') await withFixture(refreshEvidence);
else if (process.argv[2] === 'review') {
  await withFixture(refreshEvidence);
  for (const mode of ['shadow', 'denied', 'changed', 'disabled', 'write', 'issue', 'cancel', 'trivial-review', 'normal-on']) {
    await withFixture(fx => denied(fx, mode));
  }
} else throw Error('Specify review or close');
