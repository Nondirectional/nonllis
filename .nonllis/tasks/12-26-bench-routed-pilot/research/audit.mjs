// Offline cross-check for this frozen pilot. Reads only the saved preview and run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const [dir, previewFile] = process.argv.slice(2);
const preview = JSON.parse(readFileSync(previewFile, 'utf8'));
const read = file => readFileSync(join(dir, file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const raw = read('results.jsonl');
const rows = raw.trim().split('\n').map(JSON.parse);
const digest = createHash('sha256').update(raw).digest('hex');
assert(!existsSync(join(dir, 'pending.json')));
assert.equal(preview.revision, manifest.revision);
assert.equal(preview.buildHash, manifest.buildHash);
assert.equal(preview.attempts, manifest.jobs.length);
assert.equal(preview.maxRequests, manifest.jobs.reduce((n, j) => n + j.limit, 0));
assert.equal(preview.blocks.length, 3);
assert.deepEqual([preview.attempts, preview.maxRequests, preview.kind, preview.model, preview.effort,
  preview.rounds, preview.seed, preview.limit, preview.timeout, preview.protocol, preview.parallel],
  [12, 960, 'live', 'group/light-models', 'high', 1, 42, 80, 480000, 6, 2]);
const entries = new Map();
const key = r => [r.configHash, r.round, r.group].join('/');
for (const b of preview.blocks) {
  const jobs = manifest.jobs.filter(j => j.configHash === b.configHash);
  assert.equal(jobs.length, 4);
  assert.deepEqual(jobs.map(j => j.group).sort(), ['00', '01', '10', '11']);
  assert.deepEqual(b.groups, jobs.map(j => j.group).sort());
  assert.equal(b.attempts, jobs.length);
  for (const j of jobs) {
    for (const field of ['kind','model','effort','rounds','seed','limit','timeout','protocol','parallel'])
      assert.equal(j[field], preview[field]);
    for (const field of ['host', 'mode', 'task']) assert.equal(j[field], b[field]);
    entries.set(key(j), j);
  }
}
assert.equal(entries.size, 12);
assert.deepEqual([...new Set([...entries.values()].map(r => [r.host, r.mode, r.task].join('/')))].sort(),
  ['codex/execute/fix', 'pi/execute/trace', 'pi/full/feature']);
assert.doesNotMatch(raw, /"(?:messages|instructionsText|answerText|prompt|apiKey|authorization|endpoint|cwd)"\s*:|\/home\/|Bearer /i);
assert.equal(new Set(rows.map(r => r.attemptId)).size, rows.length);
const completed = new Set();
const groups = {}, responses = {}, roles = {};
const add = (m, k) => { m[k] = (m[k] ?? 0) + 1; };
function checkUsage(usage, requests) {
  assert(usage.complete);
  assert.equal(usage.requests, requests.length);
  assert.deepEqual(Object.keys(usage.byRole).sort(), [...new Set(requests.map(q => q.role))].sort());
  for (const [role, u] of Object.entries(usage.byRole)) {
    assert.equal(u.requests, requests.filter(q => q.role === role).length);
    assert(u.complete);
  }
  for (const field of ['requests', 'input', 'cached', 'output', 'total'])
    assert.equal(Object.values(usage.byRole).reduce((n, u) => n + u[field], 0), usage[field]);
}
const total = { attempts: rows.length, requests: 0, input: 0, cached: 0, output: 0, tokens: 0, wallMs: 0 };
for (const r of rows) {
  const job = entries.get(key(r));
  assert(job);
  for (const [name, value] of Object.entries(job)) assert.deepEqual(r[name], value);
  for (const name of ['runId', 'revision', 'buildHash']) assert.equal(r[name], manifest[name]);
  if (['pass','fail','timeout'].includes(r.status)) {
    assert(!completed.has(key(r)));
    completed.add(key(r));
  }
  const g = groups[r.task] ??= { statuses: {}, reasons: {}, requests: 0, tokens: 0 };
  add(g.statuses, r.status);
  if (r.reason) add(g.reasons, r.reason);
  assert.equal(r.observed.effort, 'high');
  assert.equal(r.observed.role, 'main');
  assert.equal(r.observed.taskEntry, r.w);
  assert.equal(r.observed.agentEntry, r.d);
  assert.equal(r.requests.length, r.usage.requests);
  assert(r.requests.length <= r.limit);
  assert.equal(r.usage.actualUsd, null);
  assert.equal(r.usage.estimatedUsd, null);
  checkUsage(r.usage, r.requests);
  assert.deepEqual(r.phases.map(p => p.phase), [...new Set(r.requests.map(q => q.phase))]);
  for (const p of r.phases) checkUsage(p.usage, r.requests.filter(q => q.phase === p.phase));
  for (const field of ['requests', 'input', 'cached', 'output', 'total']) {
    assert.equal(r.phases.reduce((n, p) => n + p.usage[field], 0), r.usage[field]);
    for (const [role, u] of Object.entries(r.usage.byRole))
      assert.equal(r.phases.reduce((n, p) => n + (p.usage.byRole[role]?.[field] ?? 0), 0), u[field]);
  }
  for (const [i, req] of r.requests.entries()) {
    assert.equal(req.index, i + 1);
    assert.deepEqual(Object.keys(req).sort(), ['backend','bytes','index','phase','role']);
    if (!r.d) assert.equal(req.role, 'main');
    add(roles, req.role);
    add(responses, req.backend);
  }
  for (const field of ['requests','input','output','cached']) {
    const value = r.usage[field];
    total[field] = total[field] == null || value == null ? null : total[field] + value;
  }
  if (r.usage.complete) assert.equal(r.usage.total, r.usage.input + r.usage.output);
  const cost = r.usage.total;
  g.requests += r.usage.requests;
  g.tokens = cost == null || g.tokens == null ? null : g.tokens + cost;
  total.tokens = cost == null || total.tokens == null ? null : total.tokens + cost;
  total.wallMs += r.wallMs;
}
assert.equal(completed.size, 12);
assert.equal(Object.values(roles).reduce((a, b) => a + b), total.requests);
console.log(JSON.stringify({ digest, groups, roles, responses, total }, null, 2));
