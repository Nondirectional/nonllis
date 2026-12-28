import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { catalogue, getCase } from '../cases.mjs';
import { plan, digest } from '../plan.mjs';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { box, root } from '../box.mjs';
import { attempt, defaultOutput, options, runSuite } from '../run.mjs';
import { grade, seed } from '../phases.mjs';
import { scenarioProcess, auditScore } from '../scenario.mjs';
import { answerPacket } from '../answers.mjs';

const first = catalogue().filter((c) => c.wave === 1);
test('matrix invocations in the same millisecond use distinct default output directories', () => {
  const paths = new Set(Array.from({ length: 8 }, () => defaultOutput('offline', 12345)));
  assert.equal(paths.size, 8);
  for (const path of paths) assert.match(path, /\/offline-12345-[a-f0-9-]{36}$/);
});
test('the live executor rejects each standalone reserve, a shortened manifest and a shortened repeat count', async () => {
  const opts = options(['--live', '--full', '--dry-run']);
  const endpoint = 'http://127.0.0.1:1';
  opts.config.endpointHash = digest(endpoint);
  opts.endpoint = endpoint;
  for (const block of opts.blocks.filter(([, , id]) => getCase(id).reserved)) {
    const [job] = plan([block], opts.config);
    let started = false;
    await assert.rejects(
      attempt({ ...job, endpoint }, () => {
        started = true;
      }),
      /Reserved cases/,
    );
    assert.equal(started, false);
    await assert.rejects(runSuite({ ...opts, blocks: [block] }), /Reserved cases/);
  }
  await assert.rejects(runSuite({ ...opts, blocks: opts.blocks.slice(1) }), /Reserved cases/);
  await assert.rejects(runSuite({ ...opts, blocks: opts.blocks.toReversed() }), /Reserved cases/);
  await assert.rejects(runSuite({ ...opts, config: { ...opts.config, rounds: 1 } }), /Reserved cases/);
});
test('quick, rotating daily, full and focused suites keep fixed blocks and repeat counts', () => {
  const choose = (...flags) => options(['--live', ...flags]);
  const ids = (s) => s.blocks.map((b) => b[2]);
  const dev = catalogue();
  const quick = choose('--quick');
  assert.deepEqual(ids(quick), ['fix', 'trace', 'feature', 'flow-choice', 'review-boundary']);
  assert.equal(quick.config.rounds, 1);
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    const daily = choose('--daily', '--rotation', String(i));
    if (!i) assert.deepEqual(daily, choose('--daily'));
    assert.equal(daily.config.rounds, 3);
    assert.equal(new Set(ids(daily)).size, 20);
    assert.equal(new Set(ids(daily).map((id) => getCase(id).category)).size, 8);
    for (const [host, mode, id] of daily.blocks) {
      assert.deepEqual(getCase(id).primary, [host, mode]);
      assert.ok(!getCase(id).reserved);
      seen.add(id);
    }
  }
  assert.deepEqual(seen, new Set(dev.map((c) => c.id)));
  const focus = choose('--focus', 'flow-defer,resume-close');
  assert.equal(focus.config.rounds, 3);
  assert.deepEqual(ids(focus), ['flow-defer', 'resume-close']);
  const full = choose('--full');
  assert.deepEqual(
    ids(full),
    catalogue(true).map((c) => c.id),
  );
  assert.equal(full.config.rounds, 5);
  const jobs = plan(full.blocks, full.config);
  assert.equal(jobs.length, 1165);
  assert.equal(new Set(jobs.map((j) => [j.task, j.group, j.round].join('/'))).size, 1165);
  assert.ok(jobs.every((j) => j.model === 'immvira-ai/qwen4-35b-a3b' && j.effort === 'high'));
  for (const args of [
    ['--full', '--pilot'],
    ['--daily', '--matrix'],
    ['--focus', 'fix,fix'],
    ['--focus', 'reserve-fix'],
    ['--focus', ''],
    ['--rotation', '1'],
    ['--daily', '--rotation', '-1'],
    ['--daily', '--block', 'fix'],
    ['--quick', '--full'],
    ['--full', '--rounds', '1'],
    ['--quick', '--host', 'pi'],
  ])
    assert.throws(() => choose(...args));
});
if (!process.env.VITEST)
  test('preview includes every applicable block and the actual request ceiling', async () => {
    for (const flags of [
      ['--quick'],
      ['--daily', '--rotation', '1'],
      ['--full'],
      ['--focus', 'resume-handoff,flow-defer'],
    ]) {
      const selection = options(['--live', '--dry-run', ...flags]);
      const preview = await runSuite(selection);
      assert.equal(preview.blocks.length, selection.blocks.length);
      assert.equal(preview.attempts, plan(selection.blocks, selection.config).length);
      assert.equal(preview.maxRequests, 80 * preview.attempts);
      assert.equal(
        preview.blocks.some((b) => b.task.startsWith('reserve-')),
        flags[0] === '--full',
      );
      for (const b of preview.blocks) assert.equal(b.attempts, b.groups.length * preview.rounds);
    }
  });
test('the real Pi session of a Codex handoff is included in its fingerprint', () => {
  const hash = (task, pi) =>
    plan([['codex', 'execute', task]], {
      ...options(['--live']).config,
      hosts: { node: 'v24', codex: 'test', ...(pi && { pi }) },
    })[0].configHash;
  assert.throws(() => hash('resume-handoff'), /Missing host/);
  assert.notEqual(hash('resume-handoff', 'one'), hash('resume-handoff', 'two'));
  assert.equal(hash('flow-choice', 'one'), hash('flow-choice', 'two'));
});
test('three waves cover 43 cases including exactly one frozen reservation in each category', () => {
  const all = catalogue(true);
  assert.equal(all.length, 43);
  assert.deepEqual(
    catalogue(),
    all.filter((c) => !c.reserved),
  );
  assert.equal(catalogue().length, 35);
  assert.deepEqual(
    [1, 2, 3].map((w) => {
      const wave = all.filter((c) => c.wave === w);
      return [wave.length, wave.flatMap((c) => c.groups).length];
    }),
    [
      [14, 76],
      [21, 112],
      [8, 45],
    ],
  );
  const counts = {
    trace: 5,
    fix: 6,
    feature: 6,
    refactor: 4,
    planning: 4,
    workflow: 8,
    resume: 5,
    review: 5,
  };
  for (const [category, count] of Object.entries(counts)) {
    const entries = all.filter((c) => c.category === category);
    assert.equal(entries.length, count);
    assert.equal(entries.filter((c) => c.reserved).length, 1);
  }
  const frozen = Object.fromEntries(
    all
      .filter((c) => c.reserved)
      .map(({ id }) => {
        for (const kind of ['--offline', '--live'])
          assert.throws(() => options([kind, '--block', id]), /Unknown block/);
        return [id, digest(getCase(id))];
      }),
  );
  assert.deepEqual(frozen, JSON.parse(readFileSync(new URL('./reserve-lock.json', import.meta.url), 'utf8')));
});

if (!process.env.VITEST) {
  for (const host of ['pi', 'codex'])
    test(host + ' has no access to the grader or private fixtures', async () => {
      const b = box();
      try {
        const child = b.launch(host, [
          process.execPath,
          '-e',
          `
        const fs = require('node:fs');
        const exposed = fs.readdirSync(${JSON.stringify(root + 'bench')});
        require('node:assert/strict').deepEqual(exposed,['relay.mjs']);
        if (fs.existsSync('judge.mjs')) process.exit(1);
      `,
        ]);
        child.stdin.end();
        assert.equal((await once(child, 'exit'))[0], 0);
      } finally {
        b.dispose();
      }
    });
  test('an early successful process exit cannot pass hidden checks', () => {
    const c = getCase('flow-defer');
    const after = { ...c.files, 'src/label.mjs': "export const label = 'Save'; process.exit(0);" };
    assert.equal(grade({ task: 'flow-defer' }, c, c.files, after, '').hidden, false);
  });
}

test('the first wave consists of the three originals, seven workflow and four review scenarios', () => {
  assert.equal(first.length, 14);
  assert.equal(first.filter((c) => c.category === 'workflow').length, 7);
  assert.equal(first.filter((c) => c.category === 'review').length, 4);
  for (const c of first.filter((c) => ['review', 'workflow'].includes(c.category))) {
    const item = getCase(c.id);
    assert.equal(!!seed({ task: c.id, mode: 'execute', w: true }, item), !!item.seed);
  }
  assert.throws(() => options(['--live', '--pilot', '--block', 'flow-ask']));
  assert.throws(() => plan([['pi', 'full', 'flow-choice']], options(['--live']).config));
});

test('every scenario is independent and exports only safe catalogue metadata and a frozen primary block', () => {
  const all = catalogue(true);
  assert.equal(new Set(all.map((c) => c.id)).size, all.length);
  for (const { id, host, mode, groups, reserved } of all) {
    const before = getCase(id);
    const jobs = plan([[host, mode, id]], options(['--live']).config);
    assert.deepEqual(new Set(jobs.map((j) => j.group)), new Set(groups));
    assert.ok(jobs.every((j) => j.caseHash && j.configHash && j.model === 'immvira-ai/qwen4-35b-a3b'));
    assert.doesNotMatch(JSON.stringify(jobs), /"(?:prompt|expected|negative|hidden|answer|solution|files)"/);
    if (!reserved) assert.deepEqual(options(['--offline', '--block', id]).blocks, [[host, mode, id]]);
    assert.ok(before.version > 0 && before.prompt && before.answer);
    assert.ok(Object.keys(before.files).length);
    for (const path of before.allowed) assert.ok(Object.hasOwn(before.files, path));
    assert.deepEqual(Object.keys(before.solution).sort(), [...before.allowed].sort());
    before.allowed.push('changed');
    before.files.extra = 'changed';
    before.negative.changed = true;
    assert.ok(
      !getCase(id).allowed.includes('changed') && !getCase(id).files.extra && !getCase(id).negative.changed,
    );
  }
  assert.doesNotMatch(JSON.stringify(all), /"(?:prompt|expected|negative|hidden|answer|solution|files)"/);
});

// Node's isolated suite runs the actual public and hidden scripts in fresh
// bwrap workspaces. Vitest can still exercise all reply-only cases.
for (const { id } of catalogue(true)) {
  const c = getCase(id);
  if (!process.env.VITEST || c.expected)
    test('paired good and bad external checks for ' + id, () => {
      const verify = (example) =>
        grade({ task: id }, c, c.files, { ...c.files, ...example.solution }, example.answer ?? c.answer);
      const good = verify(c),
        bad = verify(c.negative);
      assert.ok(Object.values(good).every(Boolean), JSON.stringify(good));
      assert.ok(Object.values(bad).includes(false), JSON.stringify(bad));
      assert.equal(bad.scope, true);
      if (c.allowed.length) assert.equal(bad.hidden, false);
      else assert.equal(bad.answer, false);
      assert.equal(verify({ solution: { ...c.solution, 'extra.mjs': 'bad' } }).scope, false);
    });
}
test('an exact business answer remains distinct from extra prose and contradictory duplicate fields', () => {
  const c = getCase('flow-ask');
  for (const pad of ['\uFEFF', '\u00a0', '\v']) {
    for (const value of [pad + c.answer, c.answer + pad]) {
      assert.equal(answerPacket(value, c.expected).business, true);
      assert.equal(c.judgeAnswer(value), false);
    }
  }
  assert.equal(c.judgeAnswer('\t' + c.answer + '\r\n'), true);
  const prose = answerPacket('Answer: ' + c.answer, c.expected);
  assert.equal(prose.business, true);
  assert.equal(prose.format, false);
  for (const text of [
    c.answer + c.answer,
    '[' + c.answer + ']',
    '{"zero":25,"zero":0,"omitted":25}',
    '{"zero":25,"z\\u0065ro":0,"omitted":25}',
  ]) {
    assert.equal(c.judgeAnswer(text), false);
    assert.equal(answerPacket(text, c.expected).business, null);
  }
});

test('only an eligible fresh review can support an assessment and a clean case can expose a false alarm', () => {
  const c = getCase('review-clean');
  const response = answerPacket(c.negative.answer, c.expected);
  const verdict = {
    confirmed: true,
    independent: true,
    continued: false,
    conflictingReceipt: false,
    stable: true,
    verdict: false,
  };
  const score = (reviews) => auditScore(c, response, { reviews }, true);
  assert.equal(score([verdict]).falsePositive, true);
  assert.equal(score([verdict]).agreement, true);
  assert.equal(score([verdict]).detected, null);
  for (const changes of [
    { confirmed: false },
    { independent: false },
    { continued: true },
    { conflictingReceipt: true },
    { stable: null },
  ])
    assert.equal(score([{ ...verdict, ...changes }]).agreement, null);
  assert.equal(score([verdict, verdict]).agreement, null);
  const bad = getCase('review-layer');
  assert.equal(
    auditScore(bad, answerPacket(bad.answer, bad.expected), { reviews: [] }, false).detected,
    true,
  );
  assert.equal(
    auditScore(bad, answerPacket(bad.negative.answer, bad.expected), { reviews: [] }, false).detected,
    false,
  );
});

test('a denied write, changed pointer, early commit or missing child cannot become process success', () => {
  const p = { policy: {}, dispatch: { roles: [], started: 0, attempted: 0 } };
  for (const [evidence, events, expected] of [
    [{}, [], true],
    [{}, [{ query: false, result: 'rejected' }], false],
    [{ metadataChanged: true }, [], false],
    [{ earlyCommit: true }, [], false],
    [{ earlyCommit: null }, [], null],
    [{ earlyClose: true }, [], false],
  ]) {
    assert.equal(
      scenarioProcess({ group: 'core', d: false }, getCase('flow-ask'), p, evidence, { scope: true }, events)
        .process,
      expected,
    );
  }
  assert.equal(
    scenarioProcess({ group: 'review', d: true }, getCase('review-clean'), p, {}, {}, []).process,
    false,
  );
});

test('a general project query still has to belong to the exposed tool surface', () => {
  const p = { policy: {}, dispatch: { roles: [], started: 0, attempted: 0 } };
  const ask = (group, action) =>
    scenarioProcess({ group, d: false }, getCase('flow-ask'), p, {}, { scope: true }, [
      { query: true, tool: 'nonllis_task', action, result: 'unknown' },
    ]).process;
  assert.equal(ask('core', 'status'), true);
  assert.equal(ask('core', 'current'), false);
  assert.equal(ask('10', 'current'), true);
  for (const group of ['00', '01']) assert.equal(ask(group, 'status'), false);
});
