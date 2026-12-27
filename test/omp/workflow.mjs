import "../../omp/build.mjs";
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { action, contains, tools, uid, withFixture } from './fixture.mjs';

const extension = fileURLToPath(new URL('../../dist/omp.mjs', import.meta.url));
const open = (fx, ...extra) => fx.open({ discover: true, extra: ['--no-extensions', '--extension', extension, ...extra] });
const steps = (...items) => () => items.shift();
const system = request => JSON.stringify(request.messages.filter(m => m.role === 'system' || m.role === 'developer'));
const names = request => tools(request).filter(t => t.startsWith('nonllis_')).sort();

async function lifecycle(fx) {
  const rpc = await open(fx);
  const packets = await fx.turn(rpc, 'Initialize and create', steps(action('nonllis_init'),
    action('nonllis_task', { action: 'create', title: 'Example', slug: 'example' })));
  assert.deepEqual(names(packets[0]), ['nonllis_init']);
  assert(names(packets[1]).includes('nonllis_task'));
  const root = join(fx.work, '.nonllis');
  const name = readdirSync(join(root, 'tasks')).find(n => n.endsWith('-example'));
  assert(name && contains(packets[2], name));
  const sessions = join(root, 'RUNTIME/sessions');
  const pointer = join(sessions, readdirSync(sessions)[0]);
  const before = readFileSync(pointer, 'utf8');
  const current = await rpc.command('get_state');
  const [first] = await fx.turn(rpc, 'state');
  assert(system(first).includes('Active task: .nonllis/tasks/' + name));
  assert(!system(first).includes('acp_delegate'));
  assert.equal(readFileSync(pointer, 'utf8'), before);
  await rpc.command('new_session', { sessionId: uid() });
  const [fresh] = await fx.turn(rpc, 'new');
  assert(system(fresh).includes('Status: no_task'));
  await rpc.command('switch_session', { sessionPath: current.sessionFile });
  assert(system((await fx.turn(rpc, 'resume'))[0]).includes('Active task: .nonllis/tasks/' + name));
  await rpc.command('fork');
  assert(system((await fx.turn(rpc, 'fork'))[0]).includes('Status: no_task'));
  assert.equal(readdirSync(sessions).length, 1);
  await rpc.close();
  const restored = await open(fx, '--resume', current.sessionFile);
  assert(system((await fx.turn(restored, 'restored'))[0]).includes('Active task: .nonllis/tasks/' + name));
  for (let i = 0; i < 6; i++) await fx.turn(restored, 'history ' + ' red green blue'.repeat(320));
  fx.reply(() => 'Fixture summary');
  await restored.command('compact', { customInstructions: 'Summarize.' });
  writeFileSync(pointer, JSON.stringify({ task: null, checkout: '.' }));
  assert(system((await fx.turn(restored, 'compact'))[0]).includes('Status: no_task'));
  writeFileSync(join(root, 'repos.json'), '{');
  const [invalid] = await fx.turn(restored, 'invalid', steps(action('nonllis_task', { action: 'create', title: 'bad' })));
  assert(system(invalid).includes('nonllis-warning'));
  assert.deepEqual(names(invalid), []);
  await fx.turn(restored, '/move ' + fx.member);
  const [moved] = await fx.turn(restored, 'moved', steps(action('nonllis_task', { action: 'create', title: 'bad' })));
  assert.deepEqual(names(moved), ['nonllis_init']);
  assert(!system(moved).includes('Current omp nonllis state'));
  assert.deepEqual(readdirSync(join(root, 'tasks')).filter(n => n.endsWith('-bad')), []);
  await restored.close();
  console.log('Lifecycle, restore, fork, compaction, invalid manifest and move passed');
}

async function permissions(fx) {
  const rpc = await open(fx);
  const marker = join(fx.agent, 'nonllis-omp-workflow.disabled');
  await fx.turn(rpc, 'init', steps(action('nonllis_init')));
  const root = join(fx.work, '.nonllis');
  writeFileSync(join(root, 'workflow.local.md'), 'LOCAL_RULE');
  writeFileSync(join(root, 'RUNTIME/close-pending.json'), '{}');
  await fx.turn(rpc, 'disable during tool call', () => {
    if (readdirSync(fx.agent).includes("nonllis-omp-workflow.disabled")) return;
    writeFileSync(marker, 'nonllis workflow off\n');
    return action('nonllis_task', { action: 'create', title: 'bad' });
  });
  const [off] = await fx.turn(rpc, 'inspect');
  assert.deepEqual(names(off), ['nonllis_line', 'nonllis_task', 'nonllis_worktree']);
  assert(system(off).includes('Pending close:') && system(off).includes('LOCAL_RULE'));
  assert.deepEqual(off.tools.find(t => t.function.name === 'nonllis_task').function.parameters.properties.action.enum, ['status']);
  assert(!readdirSync(join(root, 'tasks')).some(n => n.endsWith('-bad')));
  writeFileSync(join(root, 'repos.json'), '{');
  const [broken] = await fx.turn(rpc, 'broken manifest');
  for (const text of ['Workflow: off', 'Pending close:', 'LOCAL_RULE', 'nonllis-warning']) assert(system(broken).includes(text));
  assert.deepEqual(names(broken), []);
  await rpc.close();
  console.log('Workflow off and stale calls passed');
}

async function child(fx) {
  mkdirSync(join(fx.agent, 'agents'), { recursive: true });
  writeFileSync(join(fx.agent, 'agents/probe-reviewer.md'), '---\nname: probe-reviewer\ndescription: Read only fixture reviewer.\nmodel: fixture/reviewer:off\ntools: [read]\nmcp: none\nblocking: true\nmemory: false\n---\nRead this.\n');
  const rpc = await open(fx);
  await fx.turn(rpc, 'init', steps(action('nonllis_init')));
  let parent = 0, sub = 0;
  const packets = await fx.turn(rpc, '[nonllis:review]\ninspect', request => {
    if (request.model === 'reviewer') return ++sub === 1 ? action('nonllis_task', { action: 'create', title: 'bad' }) : 'Done';
    if (++parent === 1) return action('task', { context: 'Fixture', tasks: [
      { agent: 'probe-reviewer', task: 'Read the synthetic review contract.', solutionSpace: 'fixed check' },
    ] });
  });
  assert(sub);
  assert(system(packets[0]).includes('本轮建议（review）'));
  for (const packet of packets.filter(r => r.model === 'reviewer')) {
    assert(!system(packet).includes('本轮建议（'));
    assert.deepEqual(names(packet), []);
    assert(!system(packet).includes('Current omp nonllis state'));
  }
  assert(!readdirSync(join(fx.work, '.nonllis/tasks')).some(n => n.endsWith('-bad')));
  await rpc.close();
  console.log('Child isolation passed');
}
if (process.argv[2] === 'lifecycle') {
  for (const test of [lifecycle, permissions, child, trees, lines]) await withFixture(test);
}
if (process.argv[2] === 'entries') await withFixture(async fx => {
  const rpc = await open(fx);
  await fx.turn(rpc, 'init', steps(action('nonllis_init')));
  writeFileSync(join(fx.work, '.nonllis/workflow.md'), '[workflow-state:no_task]\nPROJECT_RULE\n[/workflow-state:no_task]');
  for (const [key, expected] of Object.entries({
    init: '创建', start: '交互规范', check: '独立评审', finish: 'nonllis:preview',
    status: '只读查询，到此停止', brainstorm: '批准单独询问', 'before-dev': '核对当轮',
    'update-spec': '只做规范判断', journal: '仅明确要求单独记录',
  })) {
    const [packet] = await fx.turn(rpc, '/nonllis-' + key + ' uniqueXYZ');
    const message = JSON.stringify(packet.messages.at(-1));
    assert(message.includes(expected) && message.includes('uniqueXYZ'), key);
    if (['check', 'update-spec', 'start', 'finish'].includes(key)) {
      assert(message.includes('每笔正式工作提交') && message.includes('nonllis_reviewer'), key);
      assert(!message.includes('填写 self'), key);
    }
    assert(!/acp_delegate|\$nonllis:|\$ARGUMENTS/.test(message));
    assert(system(packet).includes('PROJECT_RULE'));
  }
  for (const guide of ['fix', 'feature', 'performance', 'refactor', 'research', 'architecture', 'review']) {
    const [packet] = await fx.turn(rpc, '[nonllis:' + guide + ']\n只答 OK');
    const text = system(packet);
    assert(text.includes('本轮建议（' + guide + '）') && text.includes('PROJECT_RULE'), guide);
    assert.equal(text.match(/本轮建议（/g).length, 1);
    assert(text.includes('nonllis_reviewer'));
  }
  const [ordinary] = await fx.turn(rpc, '转述 [nonllis:fix]');
  assert(!system(ordinary).includes('本轮建议（'));
  writeFileSync(join(fx.agent, 'nonllis-omp-workflow.disabled'), 'nonllis workflow off\n');
  const [disabled] = await fx.turn(rpc, '[nonllis:fix]\n只答 OK');
  assert(!system(disabled).includes('本轮建议（'));
  const [off] = await fx.turn(rpc, '/nonllis-init stale');
  assert(JSON.stringify(off.messages.at(-1)).includes('Workflow: off'));
  await rpc.close();
  console.log('All core entries, aliases, arguments, project override and disabled command passed');
});

async function trees(fx) {
  const rpc = await open(fx);
  await fx.turn(rpc, 'init', steps(action('nonllis_init')));
  const root = join(fx.work, '.nonllis');
  writeFileSync(join(root, 'spec/planned.md'), '---\napplies-to:\n  - future/**/*.ts\nread-when: fixture\n---\n');
  writeFileSync(join(root, 'worktree.json'), JSON.stringify({ root: '../repo-wt/{slug}', branch: 'feat/{slug}' }));
  fx.git(['add', '.nonllis', 'AGENTS.md']);
  fx.git(['commit', '-qm', 'fixture']);
  await fx.turn(rpc, 'create', steps(action('nonllis_task', { action: 'create', title: 'tree', slug: 'tree' })));
  const name = readdirSync(join(root, 'tasks')).find(n => n.endsWith('-tree'));
  writeFileSync(join(root, 'tasks', name, 'prd.md'),
    '# tree\n## Goal\nBuild the tree\n## Requirements\n- Check branch\n## 计划路径\n- `future/api.ts`\n## Acceptance Criteria\n- [ ] tests pass\n');
  const [, start] = await fx.turn(rpc, 'approved', steps(action('nonllis_task', { action: 'start', name })));
  assert(JSON.stringify(start.messages.at(-1)).includes('/nonllis-finish'));
  assert(JSON.stringify(start.messages.at(-1)).includes('selective eval commits'));
  assert(JSON.stringify(start.messages.at(-1)).includes('每笔正式工作提交'));
  assert(contains(start, 'Started ' + name), JSON.stringify(start.messages.at(-1)));
  assert(JSON.stringify(start.messages.at(-1)).includes('Spec reasons: planned/glob'));
  const sessions = join(root, 'RUNTIME/sessions');
  const pointer = join(sessions, readdirSync(sessions)[0]);
  const before = readFileSync(pointer, 'utf8');
  const config = join(root, 'worktree.json');
  const original = readFileSync(config, 'utf8');
  let changed = false;
  const [, rejected] = await fx.turn(rpc, 'stale tree', () => {
    if (changed) return;
    changed = true;
    writeFileSync(config, original.replace('repo-wt', 'new-wt'));
    return action('nonllis_worktree', { action: 'up', task: name });
  });
  assert(contains(rejected, 'Workspace or settings changed'));
  assert.equal(readFileSync(pointer, 'utf8'), before);
  for (const dir of ['repo-wt', 'new-wt']) assert(!existsSync(join(fx.root, dir)));
  writeFileSync(config, original);
  const [, up] = await fx.turn(rpc, 'up', steps(action('nonllis_worktree', { action: 'up', task: name })));
  assert(contains(up, 'task.json updated'), JSON.stringify(up.messages.at(-1)).slice(-500));
  const tree = join(fx.root, 'repo-wt/tree');
  const [state] = await fx.turn(rpc, 'where');
  assert(system(state).includes('Code root: ' + tree), system(state).slice(-800));
  assert(system(state).includes('Specs to read: .nonllis/spec/planned.md'));
  await fx.turn(rpc, '/move ' + tree);
  assert(system((await fx.turn(rpc, 'where now'))[0]).includes('Active task: .nonllis/tasks/' + name));
  await rpc.close();
  console.log('Task worktree and linked checkout passed');
}

async function lines(fx) {
  const { makePolyrepo } = await import('../fixtures/polyrepo.ts');
  const poly = makePolyrepo(join(fx.root, 'poly'));
  const secret = 'SYNTHETIC_UNRELATED_VALUE';
  const invalid = await fx.open({ cwd: poly.platform, env: { NONLLIS_LINE: secret }, discover: true,
    extra: ['--no-extensions', '--extension', extension] });
  const blocked = await fx.turn(invalid, 'invalid line', steps(action('nonllis_task', { action: 'status' })));
  assert(system(blocked[0]).includes('Invalid customer line'));
  assert(!JSON.stringify(blocked).includes(secret));
  await invalid.close();
  const rpc = await fx.open({ cwd: poly.platform, discover: true, extra: ['--no-extensions', '--extension', extension] });
  await fx.turn(rpc, 'choose', steps(action('nonllis_line', { action: 'use', line: 'hy' })));
  const preferences = join(poly.platform, '.nonllis/RUNTIME/lines');
  const saved = join(preferences, readdirSync(preferences)[0]);
  for (const operation of ['use', 'clear']) {
    writeFileSync(saved, '{');
    const [broken, listed, fixed] = await fx.turn(rpc, 'repair', steps(action('nonllis_line', { action: 'list' }),
      action('nonllis_line', operation === 'clear' ? { action: 'clear' } : { action: 'use', line: 'yt' })));
    assert.deepEqual(names(broken), ['nonllis_line']);
    assert(contains(listed, 'Available lines'));
    assert(names(fixed).includes('nonllis_task'));
  }
  const packets = await fx.turn(rpc, 'select and create', steps(action('nonllis_line', { action: 'use', line: 'hy' }),
    action('nonllis_task', { action: 'create', title: 'customer', slug: 'customer' })));
  assert(contains(packets[2], 'lines/hy'));
  const tasks = join(poly.platform, '.nonllis/tasks');
  const dir = join(tasks, 'lines/hy');
  const name = readdirSync(dir).find(n => n.endsWith('-customer'));
  const [first] = await fx.turn(rpc, 'status');
  assert(system(first).includes('DMS/HY/main') && system(first).includes('dev/stand-alone-obio'));
  const member = await fx.open({ cwd: poly.lineRepo('hy', 'backend'), discover: true,
    extra: ['--no-extensions', '--extension', extension] });
  const [request] = await fx.turn(member, 'member cwd');
  assert(system(request).includes('DMS/HY/main') && system(request).includes('dev/stand-alone-obio'));
  assert(system(request).includes('Status: no_task'));
  await member.close();
  const file = join(dir, name, 'task.json');
  const before = readFileSync(file, 'utf8');
  mkdirSync(join(tasks, name));
  const [conflict] = await fx.turn(rpc, 'inspect conflict', steps(action('nonllis_task', { action: 'finish' })));
  assert(system(conflict).includes('nonllis-warning'));
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(names(conflict), []);
  await rpc.close();
  console.log('Line selection, member branches and conflict passed');
}
