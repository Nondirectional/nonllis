// 从仓库根离线复算。只比较已冻结的两份清单，不从历史路由或缺组样本推断变化。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { statistics } = await import(pathToFileURL(resolve('bench/report.mjs')));
const root = 'dist/bench/iteration-04-08/p52-qwen';
const read = file => readFileSync(root + '/' + file, 'utf8');
const digest = data => createHash('sha256').update(data).digest('hex');
const partial = process.argv.includes('--partial');
const recheck = process.argv.includes('--recheck');
const expected = recheck ? 18 : 1165;
const sets = ['base', 'candidate'].map((name, i) => {
  const side = recheck ? 'recheck-' + name : name;
  const manifest = JSON.parse(read(side + '/manifest.json'));
  const text = read(side + '/results.jsonl');
  const rows = text.trim().split('\n').filter(Boolean).map(JSON.parse);
  assert.equal(manifest.buildHash, ['b56610107b014dea', 'ebcfc58bd199c0df'][i]);
  assert.equal(manifest.jobs.length, expected);
  assert.equal(new Set(manifest.jobs.map(job => job.configHash)).size, recheck ? 1 : 43);
  const id = r => JSON.stringify([r.configHash, r.round, r.group]);
  const jobs = new Map(manifest.jobs.map(job => [id(job), job]));
  assert.equal(jobs.size, expected);
  for (const job of manifest.jobs) {
    if (recheck) assert.equal(job.task, 'feature-codec');
    assert.deepEqual([job.protocol, job.kind, job.model, job.effort, job.seed, job.rounds, job.parallel, job.limit, job.timeout],
      [7, 'live', 'immvira-ai/qwen4-35b-a3b', 'high', 42, recheck ? 3 : 5, 8, 80, 480000]);
  }
  assert.equal(new Set(rows.map(r => r.attemptId)).size, rows.length);
  for (const r of rows) {
    const job = jobs.get(id(r));
    assert.ok(job);
    for (const key of ['revision', 'buildHash', 'runId']) assert.equal(r[key], manifest[key]);
    for (const [key, value] of Object.entries(job)) assert.deepEqual(r[key], value);
  }
  const cli = JSON.parse(execFileSync(process.execPath, ['dist/cli.mjs','stats','--run',root + '/' + side,'--json']));
  console.log(side, manifest.runId, digest(text), rows.length);
  return { rows, manifest, cli };
});
const [a, b] = sets;
assert.deepEqual(a.manifest.jobs, b.manifest.jobs);
assert.notEqual(a.manifest.runId, b.manifest.runId);
const report = statistics(b.rows, a.rows, { current: b.manifest, baseline: a.manifest });
for (const [i, r] of [report.baseline, report.current].entries()) {
  const { total, rounds } = sets[i].cli;
  assert.equal(r.coverage.duplicate, 0);
  if (!partial) assert.equal(r.coverage.unique, expected);
  assert.equal(total.attempts, r.all.attempts);
  assert.equal(total.valid, r.summary.n);
  assert.equal(total.strict, r.summary.strict.pass);
  assert.equal(total.business, r.summary.business.pass);
  assert.equal(total.businessUnknown, r.summary.business.unknown);
  assert.equal(total.timeouts, r.summary.strict.timeout);
  for (const [k, v] of Object.entries(total.firstReview)) assert.equal(v, r.summary.behavior.firstReview[k]);
  assert.deepEqual(total.cost.known, r.all.known);
  assert.deepEqual(total.cost.missing, r.all.missing);
  assert.deepEqual(total.cost.perSuccess, r.summary.usage.perSuccess);
  for (const row of rounds.filter(t => t.valid)) {
    const actual = r.slices.round.find(t => Number(t.label) === row.round);
    assert.equal(row.strict, actual.strict.pass);
    assert.deepEqual(row.cost.perSuccess, actual.usage.perSuccess);
  }
  const required = sets[i].rows.filter(x => ['pass', 'fail', 'timeout'].includes(x.status) && x.behavior?.review?.required);
  const closed = required.filter(x => x.workflow?.closeSucceeded);
  console.log('required', required.length, 'closed', closed.length,
    closed.reduce((counts, x) => {
      counts[x.behavior.review.final]++;
      return counts;
    }, { pass: 0, fail: 0, unknown: 0 }));
  console.log(r.coverage.unique, r.summary.strict, r.summary.business, total.firstReview, r.all.known);
}
if (!partial) {
  assert.equal(report.paired, recheck ? 3 : 215);
  assert.equal(report.matches, expected);
  assert.equal(report.comparisons.length, 1);
  assert.deepEqual(report, JSON.parse(read(recheck ? 'recheck.json' : 'comparison.json')));
}
console.log('paired', report.paired, 'matches', report.matches);
