import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { plan, pilot, matrix } from '../plan.mjs';
import { options, resume } from '../run.mjs';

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
