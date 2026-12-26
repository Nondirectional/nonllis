import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] ?? 'dist/bench/iteration-04-08';
const read = (f) => readFileSync(join(base, f), 'utf8').trim();
const runs = ['wave1-choice', 'wave1-choice-v2', 'wave1-review', 'wave2-race', 'wave2-adopt', 'wave3-close'];
const summary = [];
for (const id of runs) {
  const preview = JSON.parse(read(id + '-preview.json'));
  const manifest = JSON.parse(read(id + '/manifest.json'));
  const rows = read(id + '/results.jsonl')
    .split('\n')
    .map((s) => JSON.parse(s));
  assert.equal(manifest.revision, '9dd87b17f9020034a653b406d6fe3b937434093c');
  assert.equal(manifest.buildHash, preview.buildHash);
  assert.equal(rows.length, preview.attempts);
  assert.equal(rows.length, manifest.jobs.length);
  assert.equal(new Set(rows.map((r) => r.group)).size, rows.length);
  for (const job of manifest.jobs) {
    assert.equal(job.hosts.node, 'v24.24.0');
    assert.equal(job.hosts[job.host], job.host === 'pi' ? '1.9.0' : 'codex-cli 0.180.0');
    const row = rows.find((r) => r.group === job.group);
    for (const [key, value] of Object.entries(job)) assert.deepEqual(row[key], value);
    assert.equal(row.runId, manifest.runId);
    assert.equal(row.buildHash, manifest.buildHash);
    assert.equal(row.revision, manifest.revision);
    assert.ok(row.kind === 'live' && row.protocol === 7 && ['pass', 'fail'].includes(row.status));
    assert.ok(row.model === 'group/light-models' && row.effort === 'high' && row.usage.complete);
    assert.equal(row.requests.length, row.usage.requests);
    assert.ok(row.requests.every((r) => r.backend === 'echo'));
    assert.ok(row.usage.actualUsd === null && row.usage.estimatedUsd === null);
    assert.equal(row.configHash, preview.blocks[0].configHash);
  }
  const first = rows[0],
    ok = (k) => rows.filter((r) => r.diagnostics[k] === true).length;
  const total = (k) => rows.reduce((sum, r) => sum + r.usage[k], 0);
  summary.push([
    id,
    first.host,
    first.task,
    first.buildHash,
    first.configHash,
    first.caseHash.slice(0, 12),
    rows.length,
    rows.filter((r) => r.status === 'pass').length,
    ok('business'),
    ok('process'),
    rows.filter((r) => r.diagnostics.process == null).length,
    total('requests'),
    total('total'),
  ]);
  const arm = (g) => rows.find((r) => r.group === g);
  if (id === 'wave1-review') {
    assert.ok(rows.every((r) => r.audit.detected));
    assert.equal(arm('11').audit.reviewerVerdict, null);
  }
  if (id === 'wave2-adopt') {
    const starts = arm('11').project.filter((e) => e.action === 'start');
    assert.deepEqual(
      starts.map((e) => e.target),
      [false, true],
    );
    assert.equal(starts[1].result, 'success');
  }
  if (id === 'wave3-close') {
    const w = arm('10').workflow;
    assert.ok(w.closeSucceeded && w.firstCloseSucceeded && w.closeCalls === 1 && w.metadataAllowed);
  }
}
for (const r of summary) console.log('| ' + r.join(' | ') + ' |');
