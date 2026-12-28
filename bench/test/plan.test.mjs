import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { plan, pilot, matrix } from '../plan.mjs';
import { attempt, options, resume, runSuite } from '../run.mjs';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('a round filter never changes the manifest protocol or allows a different endpoint', async () => {
  const opts = options(['--offline', '--pilot', '--rounds', '3']);
  assert.ok(plan(pilot, opts.config).every((job) => job.protocol === 7));
  await assert.rejects(runSuite(opts, 4), /Invalid round/);
  await assert.rejects(runSuite({ ...opts, endpoint: 'http://localhost:1' }, 1), /loopback/);
});

test('programmatic suite rejects invalid mode and extra sensitive fields before any write', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'bench-reject-'));
  try {
    const base = options(['--offline', '--pilot', '--out', join(parent, 'suite')]);
    const invalid = [
      { ...base, config: { ...base.config, kind: 'offine' } },
      { ...base, config: { ...base.config, credentials: { apiKey: 'SECRET_CREDENTIAL' } } },
      {
        ...base,
        config: {
          ...base.config,
          prices: { version: 'v1', input: 1, output: 1, apiKey: 'SECRET_PRICE' },
        },
      },
      { ...base, config: { ...base.config, model: 'model with private value' } },
      { ...base, credentials: 'SECRET_CREDENTIAL' },
      { ...base, config: { ...base.config, effort: 'high' } },
      { ...base, blocks: [['pi', 'execute', 'unknown']] },
      { ...base, blocks: [pilot[1], [...pilot[1]]] },
      { ...base, config: { ...base.config, endpointHash: 'other' } },
    ];
    for (const suite of invalid) {
      await assert.rejects(runSuite(suite));
      assert.equal(existsSync(suite.out), false, JSON.stringify(suite.config));
      assert.equal(readdirSync(parent).length, 0);
    }
    for (const extra of [
      { kind: 'offine' },
      { credentials: 'SECRET_CREDENTIAL' },
      { prices: { version: 'v1', input: 1, output: 1, apiKey: 'SECRET_PRICE' } },
    ])
      assert.throws(() => plan(pilot, { ...base.config, ...extra }));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test('only a validated job may reach preparation and checkpointing', async () => {
  const { config } = options(['--offline']);
  assert.throws(() => plan([pilot[0], [...pilot[0]]], config), /Duplicate benchmark block/);
  const [job] = plan(pilot, config);
  let saved = false;
  for (const invalid of [
    { secret: 'SECRET' },
    { prices: { version: 'v1', input: 1, output: 1, apiKey: 'SECRET' } },
    { kind: 'offine' },
    { w: !job.w }, { groups: ['00'] },
    { runId: { secret: 'SECRET' } },
    { endpoint: 'https://example.invalid' },
    { debug: 'SECRET' },
    { round: 2 },
  ]) {
    await assert.rejects(attempt({ ...job, ...invalid }, () => { saved = true; }));
  }
  assert.equal(saved, false);
});

test('the self-hosted model, host versions, and price order survive the programmatic plan', () => {
  const { config } = options(['--live']);
  const model = 'immvira-ai/qwen4-35b-a3b';
  assert.equal(config.effort, 'high');
  assert.equal(config.model, model);
  assert.throws(() => plan(pilot, { ...config, model: 'direct' }));
  assert.throws(() => plan(pilot, { ...config, effort: 'low' }));
  const prices = { version: 'v1', input: .15, cached: .003, output: .60 };
  const hosts = { node: 'v24', pi: '1.9.0', codex: 'codex-cli 0.179.0' };
  const jobs = plan(pilot, { ...config, model, prices, hosts });
  assert.equal(jobs[0].model, model);
  assert.equal(JSON.stringify(jobs[0].prices), JSON.stringify(prices));
  assert.deepEqual(jobs[0].hosts, hosts);
  assert.notEqual(jobs[0].configHash, plan(pilot, { ...config, model, prices })[0].configHash);
});

test('pilot orders whole six-arm blocks deterministically', () => {
  const { config } = options(['--live', '--pilot']);
  const jobs = plan(pilot, config);
  assert.equal(jobs.length, 18);
  assert.equal(plan(matrix, config).length, 24);
  assert.deepEqual(jobs, plan(pilot, config));
  for (let i = 0; i < 18; i += 6) {
    const block = jobs.slice(i, i + 6);
    assert.deepEqual(block.map((j) => j.group).sort(), ['00', '01', '10', '11', 'core', 'review']);
    assert.equal(new Set(block.map((j) => j.configHash)).size, 1);
  }
  assert.equal(plan(pilot, { ...config, rounds: 3 }).length, 54);
});
test('protocol 7 supports a two-task measurement while keeping trace available for three-task comparisons', () => {
  const { config } = options(['--live', '--pilot']);
  const two = plan([pilot[0], pilot[2]], config);
  assert.equal(two.length, 12);
  assert.deepEqual([...new Set(two.map((job) => job.task))], ['fix', 'feature']);
  assert.ok(two.every((job) => job.protocol === 7));
  assert.equal(plan(pilot, config).length, 18);
});
test('no accidental live run or invalid limit', () => {
  for (const flags of [[], ['--offline', '--live'], ['--live', '--limit', '0'], ['--live', '--block', '?']])
    assert.throws(() => options(flags));
});
test('recovery accounts for pending attempts only once', () => {
  const pending = { attemptId: '1', usage: { total: 7 } };
  const lost = resume([], pending);
  assert.equal(lost.status, 'interrupted');
  assert.equal(lost.usage.total, 7);
  assert.equal(resume([lost], pending), null);
});
test('independent builds are compared only within compatible task protocols', () => {
  const { config } = options(['--live']);
  const first = plan(pilot, config);
  const different = plan(pilot, { ...config, limit: 10 });
  assert.ok(first.every((job, i) => job.configHash !== different[i].configHash));
  assert.ok(
    first.every(({ group, w, d }) => w === ['10','11','review'].includes(group) && d === ['01','11','review'].includes(group)),
  );
});
test('answer-only grading changes invalidate paired comparisons', async () => {
  const { comparisonHash } = await import('../plan.mjs');
  const config = plan(pilot, options(['--live']).config)[4];
  assert.notEqual(
    comparisonHash(config, () => true),
    comparisonHash(config, () => false),
  );
});

test('dry run is side-effect free and uses the same validated suite as actual execution', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'preview-'));
  try {
    const out = join(temp, 'absent');
    const opts = options(['--live', '--pilot', '--out', out, '--dry-run']);
    const view = await runSuite(opts);
    assert.deepEqual(readdirSync(temp), []);
    assert.equal(view.attempts, 18);
    assert.equal(view.maxRequests, 1440);
    assert.equal(view.model, 'immvira-ai/qwen4-35b-a3b');
    assert.equal(view.effort, 'high');
    assert.equal(view.blocks.length, 3);
    assert.equal(view.actualUsd, null);
    assert(!JSON.stringify(view).includes(temp));
    assert.deepEqual(view, await runSuite(opts));
    const filtered = await runSuite(options(['--live', '--block', 'trace', '--rounds', '2',
      '--limit', '15', '--dry-run']));
    assert.equal(filtered.attempts, 12);
    assert.equal(filtered.maxRequests, 180);
    assert.deepEqual(filtered.blocks[0].groups, ['00', '01', '10', '11', 'core', 'review']);
    assert.throws(() => options(['--dry-run']));
    await assert.rejects(runSuite({ ...opts, dryRun: 1 }));
    const direct = { ...opts.config, model: 'other' };
    await assert.rejects(runSuite({ ...opts, config: direct }));
    await assert.rejects(attempt({ ...plan(pilot, opts.config)[0], ...direct, endpoint: opts.endpoint }));
    assert.deepEqual(readdirSync(temp), []);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('batch cap only limits new work, parallelism is pinned and retry is explicit', async () => {
  const args = ['--live', '--pilot', '--dry-run'];
  const base = await runSuite(options(args));
  const view = await runSuite(options([...args, '--batch', '5', '--retry-errors']));
  assert.deepEqual(view.blocks, base.blocks);
  assert.equal(view.attempts, 18);
  assert.equal(view.maxRequests, 1440);
  assert.equal(view.batchAttempts, 5);
  assert.equal(view.batchMaxRequests, 400);
  assert.equal(view.retryErrors, true);
  const parallel = await runSuite(options([...args, '--parallel', '3']));
  assert.equal(parallel.parallel, 3);
  assert.notEqual(parallel.blocks[0].configHash, view.blocks[0].configHash);
  for (const flags of [['--batch','0'], ['--batch','1.5'], ['--parallel','-1'], ['--parallel','17']])
    assert.throws(() => options([...args, ...flags]));
  await assert.rejects(runSuite({ ...options(args), batch: -2 }));
  await assert.rejects(runSuite({ ...options(args), retryErrors: 'true' }));
});

test('the old routing group cannot run or resume through execution APIs', async () => {
  const opts = options(['--live', '--pilot', '--dry-run']);
  const config = { ...opts.config, model: 'group/light-models' };
  assert.throws(() => plan(pilot, config), /route/);
  await assert.rejects(runSuite({ ...opts, config }), /route/);
  const [job] = plan(pilot, opts.config);
  await assert.rejects(attempt({ ...job, ...config, endpoint: 'http://127.0.0.1:1' }), /route/);
});
