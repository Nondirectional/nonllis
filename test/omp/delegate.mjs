import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { action, tools, withFixture } from './fixture.mjs';
import { unpack } from './package.mjs';
import { definitions } from '../../omp/roles.mjs';

const read = path => readFileSync(path, 'utf8');
const roles = definitions(process.cwd());
const system = packet => JSON.stringify(packet.messages.filter(m => m.role === 'system'));
const child = packet => system(packet).includes('Only this assignment');
const done = 'DONE verified';
const suite = process.argv[2];

async function setup(fx, mode, options = {}) {
  const cli = unpack(fx);
  cli('install omp');
  if (mode !== 'review') cli('delegate ' + mode + ' omp');
  const config = join(fx.agent, 'config.yml');
  const settings = JSON.parse(read(config));
  settings.task.isolation = { enabled: true, apply: false };
  if (options.flat) settings.task.batch = false;
  if (options.override) settings.task.agentModelOverrides = { nonllis_oracle: 'fixture/probe' };
  if (options.models) {
    settings.task.perCallModel = 'on';
    settings.task.capEffortAtParent = options.capped ?? false;
    settings.modelRoles.smol = 'fixture/reviewer';
    const file = join(fx.agent, 'models.yml');
    const catalog = JSON.parse(read(file));
    catalog.providers.fixture.models[1].reasoning = true;
    writeFileSync(file, JSON.stringify(catalog));
  }
  writeFileSync(config, JSON.stringify(settings));
  if (options.shadow) {
    const dir = join(fx.work, '.omp/agents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'other.md'), roles.nonllis_worker.file);
  }
  const rpc = await fx.open({ discover: true });
  const run = async (step, respond = () => done, before) => {
    let first = true;
    const packets = await fx.turn(rpc, 'PRIVATE_PARENT', request => {
      if (child(request)) return respond(request);
      if (first) { first = false; before?.(); return step; }
    });
    const result = packets.at(-1).messages.filter(m => m.role === 'tool').at(-1)?.content;
    if (process.env.DEBUG_OMP) console.log(step.name, packets.map(p => [p.model, p.reasoning_effort, child(p)]), result?.slice(0, 400));
    return { packets, result, children: packets.filter(child) };
  };
  await run(action('nonllis_init'));
  fx.git(['add', '.nonllis', 'AGENTS.md']);
  fx.git(['commit', '-qm', 'initial']);
  const created = await run(action('nonllis_task', { action: 'create', title: 'Test', slug: 'test', tier: 'large' }));
  if (mode === 'on') {
    const notice = system(created.packets[0]);
    assert(!notice.includes('delegate even one lookup'));
    assert(notice.includes('无活动任务时自行调查'));
  }
  const dir = join(fx.work, '.nonllis/tasks');
  const name = readdirSync(dir).find(n => n.endsWith('-test'));
  const prd = join(dir, name, 'prd.md');
  writeFileSync(prd, '# Test\n## Goal\nTest\n## Requirements\n- Scope\n## Acceptance Criteria\n- [ ] verified\n');
  const target = join(fx.work, 'owned.txt');
  const dispatch = key => action('task', { context: 'PRIVATE_CONTEXT', tasks: [{ agent: 'nonllis_' + key,
    task: 'goal-' + key, solutionSpace: JSON.stringify({ acceptance: 'verify-' + key, read: [],
      ...(key === 'worker' ? { approvedTask: name, write: [target] } : {}) }) }] });
  if (mode === 'on') assert.equal((await run(dispatch('worker'))).children.length, 0);
  assert.match((await run(action('nonllis_task', { action: 'start', name }))).result, /Started/);
  return { rpc, name, target, prd, dispatch, run, cli };
}

async function positive(fx) {
  const { rpc, name, target, prd, dispatch, run } = await setup(fx, 'on');
  for (const key of ['researcher', 'planner', 'oracle', 'worker']) {
    let count = 0;
    const { packets, children, result } = await run(dispatch(key), () => ++count === 1 ?
      key === 'worker' ? action('write', { path: target, content: 'scoped' }) : action('read', { path: prd }) : done);
    assert(system(packets[0]).includes('Delegation: on.'));
    assert(system(packets[0]).includes('`nonllis_worker` via native task'));
    assert(system(packets[0]).includes('independent read-only `nonllis_reviewer`'));
    assert.equal(result, done);
    assert.equal(children.length, 2);
    for (const packet of children) {
      const messages = JSON.stringify(packet.messages);
      assert.deepEqual(tools(packet).sort(), key === 'worker' ? ['read', 'write'] : ['read']);
      assert.equal(packet.model, 'probe');
      for (const part of [name, prd, fx.work, 'goal-' + key, 'verify-' + key, roles['nonllis_' + key].body.split('\n').at(-1)]) {
        assert(messages.includes(part), part);
      }
      assert(!/PRIVATE_|主会话调度|Current omp nonllis state/.test(messages));
      if (key !== 'researcher') assert(!messages.includes('goal-researcher'));
    }
  }
  assert.equal(read(target).trim(), 'scoped');
  const preview = action('eval', { language: 'js', title: 'check', code: '// nonllis:preview ' +
    JSON.stringify({ subject: 'feat: scoped', files: [{ path: 'owned.txt', grep: 'scoped' }], tests: ['npm test passed'] }) });
  assert.match((await run(preview)).result, /nonllis_reviewer/);
  let first = true;
  const packets = await fx.turn(rpc, 'review', request => {
    if (system(request).includes('Read only the listed files')) {
      assert.deepEqual(tools(request), ['read']);
      return 'DONE PASS\nScoped candidate passed';
    }
    if (first) { first = false; return dispatch('reviewer'); }
  });
  assert.match(packets.at(-1).messages.filter(m => m.role === 'tool').at(-1).content, /nonllis:commit/);
  const committed = await run(action('eval', { language: 'js', title: 'commit scoped', code: '// nonllis:commit' }));
  assert.match(committed.result, /Verified work/);
  assert.equal(fx.git(['show', 'HEAD:owned.txt']), 'scoped');
  console.log('Passed five isolated roles, approved file write and on-mode review');
}

async function modes(fx, mode, shadow = false) {
  const { run, dispatch, target, cli } = await setup(fx, mode, { shadow });
  if (mode !== 'on') {
    const denied = await run(dispatch('oracle'));
    assert(!system(denied.packets[0]).includes('Delegation: on.'));
    assert.equal(denied.children.length, 0);
    assert(tools(denied.packets[0]).includes('task'));
    const roster = denied.packets[0].tools.find(t => t.function.name === 'task').function.description;
    assert(!/nonllis_(researcher|planner|oracle|worker)/.test(roster));
    assert.equal(roster.includes('nonllis_reviewer'), mode === 'review');
    assert.match(denied.result, /explicit/);
  } else if (shadow) {
    const denied = await run(dispatch('worker'));
    assert.equal(denied.children.length, 0);
    assert.match(denied.result, /Shadowed/);
  } else {
    const ignore = join(fx.work, '.gitignore');
    writeFileSync(ignore, 'owned.txt\n');
    const ignored = await run(dispatch('worker'));
    assert.equal(ignored.children.length, 0);
    assert.match(ignored.result, /Ignored/);
    writeFileSync(ignore, '');
    const hidden = await run(dispatch('worker'), () => {
      writeFileSync(ignore, 'owned.txt\n');
      return action('write', { path: target, content: 'hidden' });
    });
    assert.equal(hidden.children.length, 1);
    assert(!existsSync(target));
    writeFileSync(ignore, '');
    const isolated = dispatch('worker');
    isolated.args.tasks[0].isolated = true;
    assert.match((await run(isolated)).result, /isolated checkout/);
    const unsafe = dispatch('worker');
    const item = unsafe.args.tasks[0];
    item.solutionSpace = item.solutionSpace.replace('owned.txt', 'write\u00a0me');
    const plain = join(fx.work, 'write me');
    writeFileSync(plain, 'original');
    assert.equal((await run(unsafe)).children.length, 0);
    assert.equal(read(plain), 'original');
    const denied = await run(dispatch('worker'), () => action('write', { path: target + '.other', content: 'unexpected' }));
    assert(!existsSync(target + '.other'));
    assert.notEqual(denied.result, done);
    const nested = join(fx.work, 'nested');
    mkdirSync(nested);
    const moved = dispatch('worker');
    const nestedTask = moved.args.tasks[0];
    nestedTask.solutionSpace = nestedTask.solutionSpace.replace('owned.txt', 'nested/owned.txt');
    const nestedFile = join(nested, 'owned.txt');
    const relocated = await run(moved, () => {
      fx.git(['init', '-q', '-b', 'main', 'nested']);
      return action('write', { path: nestedFile, content: 'unexpected' });
    });
    assert.equal(relocated.children.length, 1);
    assert(!existsSync(nestedFile));
    const dir = join(fx.work, '.nonllis/RUNTIME/sessions');
    const pointer = join(dir, readdirSync(dir).find(n => n.startsWith('omp-')));
    const original = read(pointer);
    const changed = await run(dispatch('worker'), () => {
      writeFileSync(pointer, JSON.stringify({ ...JSON.parse(original), line: 'other' }));
      return action('write', { path: target, content: 'stale' });
    });
    assert.equal(changed.children.length, 1);
    assert(!existsSync(target));
    writeFileSync(pointer, original);
    const stale = await run(dispatch('worker'), () => done, () => cli('delegate review omp'));
    assert.equal(stale.children.length, 0);
    assert(!existsSync(target));
  }
  console.log('Passed mode', mode, shadow ? 'shadow' : '');
}

async function models(fx, enabled, capped = false) {
  const { run, dispatch } = await setup(fx, 'on', { models: enabled, capped });
  const file = join(fx.work, '.nonllis/agents.json');
  const config = join(fx.agent, 'config.yml');
  const original = read(config);
  const set = oracle => writeFileSync(file, JSON.stringify({ oracle }));
  set({ model: 'fixture/probe', thinking: 'high', omp: { model: 'fixture/reviewer' } });
  const selected = await run(dispatch('oracle'));
  if (capped) {
    assert.equal(selected.children.length, 0);
    assert.match(selected.result, /agents.json.*capEffortAtParent/);
  } else if (enabled) {
    assert.equal(selected.result, done);
    assert.equal(selected.children[0].model, 'reviewer');
    assert.equal(selected.children[0].reasoning_effort, 'high');
    set({ model: 'fixture/reviewer', omp: { thinking: 'medium' } });
    const shared = await run(dispatch('oracle'));
    assert.equal(shared.result, done);
    assert.equal(shared.children[0].reasoning_effort, 'medium');
    const changed = await run(dispatch('oracle'), () => done, () => set({ model: 'fixture/probe' }));
    assert.equal(changed.children.length, 0);
    assert.match(changed.result, /Changed .nonllis/);
  } else {
    assert.equal(selected.children.length, 0);
    assert.match(selected.result, /agents.json.*perCallModel/);
  }
  for (const pref of [{ model: 'fixture/unknown' }, { omp: { thinking: 'typo' } }, { model: 'fixture/*' },
    { model: 'fixture/probe', thinking: 'high' }]) {
    set(pref);
    const rejected = await run(dispatch('oracle'));
    assert.equal(rejected.children.length, 0);
    assert.match(rejected.result, /agents.json/);
  }
  assert.equal(read(config), original);
  console.log('Passed exact model grants and thinking checks', enabled);
}

if (suite === 'roles') await withFixture(positive);
else if (suite === 'modes') {
  for (const mode of ['review', 'on', 'off']) await withFixture(fx => modes(fx, mode));
  await withFixture(fx => modes(fx, 'on', true));
  await withFixture(async fx => {
    const { run, dispatch, target } = await setup(fx, 'on', { flat: true });
    const isolated = action('task', { ...dispatch('worker').args.tasks[0], isolated: true });
    assert.match((await run(isolated)).result, /isolated checkout/);
    assert(!existsSync(target));
    const flat = action('task', dispatch('planner').args.tasks[0]);
    assert.equal((await run(flat)).result, done);
    console.log('Passed native flat task');
  });
} else if (suite === 'models') {
  await withFixture(async fx => {
    const { run, dispatch } = await setup(fx, 'on', { models: true, override: true });
    writeFileSync(join(fx.work, '.nonllis/agents.json'), JSON.stringify({ oracle: { model: 'fixture/reviewer' } }));
    const denied = await run(dispatch('oracle'));
    assert.match(denied.result, /agents.json.*agentModelOverrides/);
    assert.equal(denied.children.length, 0);
    console.log('Passed native forced model conflict');
  });
  await withFixture(fx => models(fx, true, true));
  for (const enabled of [true, false]) await withFixture(fx => models(fx, enabled));
} else throw Error('Specify roles, modes or models');
