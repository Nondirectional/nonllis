// Run from the repository root. Historical development measurements are
// used for a report reconciliation only, never to label a product change.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const { statistics, report } = await import(pathToFileURL(resolve('bench/report.mjs')));
const source = process.argv[2] ?? 'dist/bench/iteration-04-08';
const read = (name, file) => readFileSync(resolve(source, name, file), 'utf8').trim();
const runs = ['wave1-choice', 'wave1-choice-v2', 'wave1-review', 'wave2-race', 'wave2-adopt', 'wave3-close'];
const rows = (name) => read(name, 'results.jsonl').split('\n').map(JSON.parse);
const all = [];
for (const run of runs) {
  const current = JSON.parse(read(run, 'manifest.json')),
    data = rows(run);
  const result = statistics(data, [], { current });
  assert.deepEqual(result, statistics(data.toReversed(), [], { current }));
  assert.equal(report(data), report(data.toReversed()));
  const { summary, coverage, traffic } = result.current;
  assert.equal(coverage.unique, current.jobs.length);
  assert.equal(coverage.unique, data.length);
  assert.equal(summary.strict.pass, data.filter((r) => r.status === 'pass').length);
  for (const key of ['business', 'process', 'format']) {
    assert.equal(summary[key].pass, data.filter((r) => r.diagnostics[key] === true).length);
    assert.equal(summary[key].fail, data.filter((r) => r.diagnostics[key] === false).length);
  }
  for (const field of ['requests', 'total']) {
    const total = data.reduce((n, r) => n + r.usage[field], 0);
    assert.equal(summary.usage.known[field], total);
    for (const table of [traffic.byRole, traffic.byPhase]) {
      assert.equal(
        table.reduce((sum, x) => sum + x.known[field], 0),
        total,
      );
    }
  }
  assert.equal(summary.usage.perSuccess.actualUsd, null);
  assert.equal(traffic.requestModels.echo, summary.usage.known.requests);
  assert.equal(traffic.missingRequests + traffic.missingRoles + traffic.missingPhases, 0);
  assert.equal(result.paired, 0);
  all.push(...data);
}
const old = rows('pilot-01');
assert.match(report(all, old), /基线旧协议[\s\S]*有效尝试 12 条/);
assert.match(report(old, all), /当前旧协议[\s\S]*有效尝试 12 条/);
const s = statistics(all).current;
assert.equal(s.all.attempts, 28);
assert.equal(s.all.known.requests, 193);
assert.equal(s.all.known.total, 1353145);
assert.equal(s.runs.length, 6);
assert.equal(s.traffic.invisible, 193);
console.log({
  attempts: s.all.attempts,
  known: s.all.known,
  strict: s.summary.strict,
  business: s.summary.business,
  process: s.summary.process,
  backend: s.traffic.requestModels,
  legacy: old.length,
});
