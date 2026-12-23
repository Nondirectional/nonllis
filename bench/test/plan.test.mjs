import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { plan, pilot, matrix } from '../plan.mjs';
import { attempt, options, resume, runSuite } from '../run.mjs';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('a round filter never changes the manifest protocol or allows a different endpoint', async () => {
  const opts = options(['--offline', '--pilot', '--rounds', '3']);
  assert.ok(plan(pilot, opts.config).every((job) => job.protocol === 5));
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
    { w: !job.w },
    { runId: { secret: 'SECRET' } },
    { endpoint: 'https://example.invalid' },
    { debug: 'SECRET' },
    { round: 2 },
  ]) {
    await assert.rejects(attempt({ ...job, ...invalid }, () => { saved = true; }));
  }
  assert.equal(saved, false);
});

test('explicit model, host versions, and price order survive the programmatic plan', () => {
  const { config } = options(['--live']);
  const model = 'ollama/deepseek-v4.1-flash:1214';
  const prices = { version: 'v1', input: .15, cached: .003, output: .60 };
  const hosts = { node: 'v24', pi: '1.9.0', codex: 'codex-cli 0.179.0' };
  const jobs = plan(pilot, { ...config, model, prices, hosts });
  assert.equal(jobs[0].model, model);
  assert.equal(JSON.stringify(jobs[0].prices), JSON.stringify(prices));
  assert.deepEqual(jobs[0].hosts, hosts);
  assert.notEqual(jobs[0].configHash, plan(pilot, { ...config, model, prices })[0].configHash);
});

test('pilot orders whole four-arm blocks deterministically', () => {
  const { config } = options(['--live', '--pilot']);
  const jobs = plan(pilot, config);
  assert.equal(jobs.length, 12);
  assert.equal(plan(matrix, config).length, 16);
  assert.deepEqual(jobs, plan(pilot, config));
  for (let i = 0; i < 12; i += 4) {
    const block = jobs.slice(i, i + 4);
    assert.deepEqual(block.map((j) => j.group).sort(), ['00', '01', '10', '11']);
    assert.equal(new Set(block.map((j) => j.configHash)).size, 1);
  }
  assert.equal(plan(pilot, { ...config, rounds: 3 }).length, 36);
});
test('protocol 5 supports a two-task measurement while keeping trace available for three-task comparisons', () => {
  const { config } = options(['--live', '--pilot']);
  const two = plan([pilot[0], pilot[2]], config);
  assert.equal(two.length, 8);
  assert.deepEqual([...new Set(two.map((job) => job.task))], ['fix', 'feature']);
  assert.ok(two.every((job) => job.protocol === 5));
  assert.equal(plan(pilot, config).length, 12);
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
    first.every((job) => job.group[0] === (job.w ? '1' : '0') && job.group[1] === (job.d ? '1' : '0')),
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
