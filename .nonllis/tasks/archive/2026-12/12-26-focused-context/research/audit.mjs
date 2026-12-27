// 从完整的成对明细重算。两个参数分别为基点和候选的运行目录，不输出请求正文。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const mod = path => import(pathToFileURL(resolve('bench', path + '.mjs')));
const { statistics } = await mod('report');
const { measure, valid, resources, breakdown, distribution } = await mod('report-metrics');
const { plan, digest, preset } = await mod('plan');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const id = r => [r.host, r.task, r.group, r.round, r.configHash].join('/');
const counts = c => [c.pass, c.fail, c.unknown, c.na];
const sum = fields => fields.every(Number.isSafeInteger) ? fields.reduce((a, v) => a + v, 0) : null;
function input(folder) {
  const manifest = json(folder + '/manifest.json');
  const preview = json(folder + '-preview.json');
  const raw = readFileSync(folder + '/results.jsonl', 'utf8');
  const rows = raw.trim().split('\n').map(JSON.parse);
  const end = rows.filter(valid);
  const meta = { kind: 'live', model: 'group/light-models', effort: 'high', rounds: 3, timeout: 480000,
    limit: 80, parallel: 6, seed: 42, endpointHash: digest('http://127.0.0.1:3425'), hosts: manifest.jobs[0].hosts };
  const focus = preview.blocks.map(block => block.task).join(',');
  const jobs = JSON.parse(JSON.stringify(plan(preset({ focus }).blocks, meta)));
  assert.deepEqual(manifest.jobs, jobs);
  assert.equal(preview.attempts, jobs.length);
  assert.equal(preview.protocol, 7);
  for (const key of ['kind', 'model', 'effort', 'rounds', 'timeout', 'limit', 'parallel', 'seed']) {
    assert.equal(preview[key], meta[key]);
  }
  assert.equal(preview.maxRequests, jobs.length * meta.limit);
  assert.equal(preview.buildHash, manifest.buildHash);
  assert.equal(preview.revision, manifest.revision);
  assert.deepEqual(end.map(id).sort(), jobs.map(id).sort());
  assert.equal(new Set(rows.map(r => r.attemptId)).size, rows.length);
  const expected = new Map(jobs.map(job => [id(job), job]));
  for (const r of rows) {
    assert(expected.has(id(r)) && r.runId === manifest.runId && r.model === meta.model && r.effort === meta.effort);
    for (const [key, value] of Object.entries(expected.get(id(r)))) assert.deepEqual(r[key], value, key);
    assert.equal(r.buildHash, manifest.buildHash);
    assert.equal(r.revision, manifest.revision);
  }
  const sha256 = createHash('sha256').update(raw).digest('hex');
  return { rows, end, manifest, sha256, preview };
}

function metrics(rows) {
  const end = rows.filter(valid);
  const m = measure(end);
  const all = resources(rows, m.strict.pass);
  const traffic = breakdown(rows);
  const terminal = breakdown(end);
  const times = rows.map(r => r.startedAt).sort();
  const bytes = field => terminal.missingRequests ? null : sum(end.flatMap(r => r.requests.map(q => q.bytes?.[field])));
  return {
    n: end.length, strict: m.strict.pass, business: counts(m.business), process: counts(m.process),
    first: counts(m.behavior.firstDelivery), review: counts(m.behavior.firstReview), deferral: counts(m.behavior.deferral),
    close: counts(m.close), scope: counts(m.scope), reasons: m.reasons,
    counters: Object.fromEntries(Object.entries(m.counters).map(([k, v]) => [k, [v.sum, v.missing]])),
    usage: all,
    attempts: rows.length, incidents: distribution(rows.filter(r => !valid(r)), r => r.reason ?? r.status),
    requests: traffic.requests, response: traffic.requestModels,
    gaps: [traffic.missingRequests, traffic.missingPhases, traffic.missingRoles],
    validBytes: [bytes('total'), bytes('instructions'), bytes('tools'), bytes('results')],
    validRequests: terminal.requests, validUsage: resources(end, m.strict.pass), median: m.wall.median,
    firstAndLastStart: [times[0], times.at(-1)],
  };
}

const [a, b] = process.argv.slice(2).map(input);
assert.notEqual(a.preview.buildHash, b.preview.buildHash);
assert.deepEqual(a.manifest.jobs, b.manifest.jobs);
assert.notEqual(a.manifest.runId, b.manifest.runId);
assert.equal(new Set([...a.rows, ...b.rows].map(r => r.attemptId)).size, a.rows.length + b.rows.length);
assert.deepEqual({ ...a.preview, revision: b.preview.revision, buildHash: b.preview.buildHash }, b.preview);
const report = statistics(b.rows, a.rows, { baseline: a.manifest, current: b.manifest });
assert.equal(report.matches, a.end.length);
for (const s of [report.baseline, report.current]) {
  assert.equal(s.coverage.unique, a.end.length);
  assert.equal(s.coverage.duplicate, 0);
  assert.equal(s.coverage.missing, 0);
}
const right = new Map(b.end.map(r => [id(r), r]));
const pairs = a.end.map(r => [r, right.get(id(r))]);
const pass = r => r.status === 'pass';
const delta = pairs => ({
  n: pairs.length,
  gains: pairs.filter(([x, y]) => !pass(x) && pass(y)).length,
  losses: pairs.filter(([x, y]) => pass(x) && !pass(y)).length,
  newProcessFailures: pairs.filter(([x, y]) => x.diagnostics?.process !== false && y.diagnostics?.process === false)
    .map(([x, y]) => [id(x), x.diagnostics?.process, y.diagnostics?.reasons]),
  differences: pairs.filter(([x, y]) => pass(x) !== pass(y) || x.diagnostics?.process !== y.diagnostics?.process)
    .map(([x, y]) => [id(x), ...[x, y].map(r => [r.status, r.diagnostics?.process, r.diagnostics?.reasons])]),
});
const buckets = { all: () => true, workflow: r => r.w, other: r => !r.w };
for (const host of ['pi', 'codex']) buckets[host] = r => r.host === host && r.w;
for (const key of new Set(a.end.map(r => r.group))) buckets[key] = r => r.group === key;
for (const key of new Set(a.end.map(r => r.task))) buckets['task/' + key] = r => r.task === key;
const summary = {};
for (const [name, include] of Object.entries(buckets)) {
  const subset = pairs.filter(([x]) => include(x));
  if (!subset.length) continue;
  summary[name] = { ...delta(subset), sides: [a, b].map(data => metrics(data.rows.filter(include))),
    rounds: [1, 2, 3].map(j => delta(subset.filter(([x]) => x.round === j))) };
}
const initial = {};
for (const [x, y] of pairs) {
  const first = r => r.requests.find(q => q.role === 'main')?.bytes?.instructions;
  const diff = Number.isFinite(first(x)) && Number.isFinite(first(y)) ? first(y) - first(x) : 'unknown';
  const counts = initial[x.host + '/' + x.group] ??= {};
  counts[diff] = (counts[diff] ?? 0) + 1;
}
const sha256 = [a.sha256, b.sha256];
const builds = [a, b].map(data => data.manifest.buildHash);
console.log(JSON.stringify({ builds, sha256, blocks: report.paired, matches: report.matches, initial, summary }, null, 2));
