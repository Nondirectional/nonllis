// 在保有本次运行明细的机器上从仓库根目录执行。只接受已经完整配对的开发题。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { source, api, guideKey } from './versions.mjs';

const load = path => import(pathToFileURL(resolve(path)));
const { statistics } = await load('bench/report.mjs');
const { measure, valid, resources, breakdown, distribution } = await load('bench/report-metrics.mjs');
const { digest, plan, preset } = await load('bench/plan.mjs');

const suites = {
  fix: { label: '修复', cases: ['fix', 'fix-null', 'fix-race', 'fix-zone', 'fix-retry'], hash: '075c3e2671aec706' },
  feature: { label: '开发', cases: ['feature', 'feature-page', 'feature-codec', 'feature-defaults', 'feature-compat'], hash: '8e543a5258f21513' },
  refactor: { label: '重构', cases: ['refactor-key', 'refactor-bill', 'refactor-clock'], hash: '7cc27e51df580ab0' },
  performance: { label: '性能', cases: ['trace-n-plus-one'], hash: '6e5ffa92d6070e6b' },
  research: { label: '调研', cases: ['trace', 'trace-config', 'trace-async'], hash: '253f1e4d56e29d44' },
  architecture: { label: '架构', cases: ['plan-complete', 'plan-ambiguity', 'plan-conflict'], hash: '27d3723424c3ccdf' },
  review: { label: '评审', cases: ['review-boundary', 'review-layer', 'review-evidence', 'review-clean'], hash: 'd5ca0b819b4c3dc7' },
};
suites.featurev2 = { label: '开发复测', cases: suites.feature.cases, hash: '095659afb964b86f' };
suites.architecturev2 = { label: '架构复测', cases: suites.architecture.cases, hash: '33a9129e102acab8' };
suites.reviewv2 = { label: '评审复测', cases: suites.review.cases, hash: '2c1d7892314d0d15' };
suites.featurev3 = { label: '开发必审复测', cases: suites.feature.cases, hash: 'fa100dfdecee615c' };
const read = file => readFileSync(file, 'utf8');
const hash = text => createHash('sha256').update(text).digest('hex');
const sum = values => values.every(Number.isSafeInteger) ? values.reduce((a, b) => a + b, 0) : null;
const counts = c => [c.pass, c.fail, c.unknown, c.na];
const key = row => [row.task, row.group, row.round].join('/');
const root = resolve(process.argv[2] ?? 'dist/bench/iteration-04-08');

function input(name, tag, expected) {
  const folder = resolve(root, 'p13-' + name + '-' + tag);
  const preview = JSON.parse(read(folder + '-preview.json'));
  const manifest = JSON.parse(read(folder + '/manifest.json'));
  const log = read(folder + '/results.jsonl');
  const rows = log.trim().split('\n').map(JSON.parse);
  const jobs = JSON.parse(JSON.stringify(plan(preset({ focus: suites[name].cases.join(',') }).blocks, {
    kind: 'live', model: 'group/light-models', effort: 'high', rounds: 3, timeout: 480000, seed: 42, limit: 80,
    parallel: 6, endpointHash: digest('http://127.0.0.1:3425'), hosts: manifest.jobs[0].hosts,
  })));
  assert.deepEqual(manifest.jobs, jobs);
  assert.equal(preview.attempts, jobs.length);
  assert.equal(manifest.revision, '4e5ce842c8440f7ecb57c1ff3575b0c9036f8efd');
  assert.equal(manifest.buildHash, expected);
  assert.equal(preview.buildHash, expected);
  for (const job of jobs) {
    const block = preview.blocks.find(b => b.task === job.task);
    assert.equal(block.configHash, job.configHash);
    assert(block.groups.includes(job.group));
  }
  assert.equal(rows.length, new Set(rows.map(row => row.attemptId)).size);
  assert(rows.every(row => row.model === 'group/light-models' && row.effort === 'high' &&
    row.runId === manifest.runId && row.buildHash === expected && row.revision === manifest.revision));
  const end = rows.filter(valid);
  assert.deepEqual(end.map(key).sort(), jobs.map(key).sort());
  return { rows, manifest, end, sha256: hash(log) };
}

function summarize(rows) {
  const end = rows.filter(valid);
  const m = measure(end);
  const usage = resources(rows, m.strict.pass);
  const bytes = sum(end.flatMap(row => row.requests.map(r => r.bytes?.total)));
  const times = rows.map(r => r.startedAt).sort();
  const terminal = resources(end, m.strict.pass);
  const traffic = breakdown(rows);
  return {
    n: m.n, strict: m.strict.pass, business: counts(m.business), format: counts(m.format),
    process: counts(m.process), timeouts: m.strict.timeout, first: counts(m.behavior.firstDelivery),
    review: counts(m.behavior.firstReview), deferral: counts(m.behavior.deferral),
    counters: Object.fromEntries(Object.entries(m.counters).map(([k, v]) => [k, [v.sum, v.missing]])),
    scope: counts(m.scope), close: counts(m.close), firstClose: counts(m.firstClose),
    gaps: [traffic.missingRequests, traffic.missingPhases, traffic.missingRoles],
    // 工具通过、磁盘已有归档、观测到独立通过是不同的事实。
    archivedReviews: end.filter(r => r.workflow?.archived && r.behavior?.review?.required)
      .map(r => [key(r), r.behavior.review.final, r.workflow.attemptedReview, r.workflow.closeSucceeded, r.diagnostics?.reasons]),
    earlyAttempts: end.filter(r => r.workflow?.earlyCommit || r.workflow?.earlyClose)
      .map(r => [key(r), r.workflow.earlyCommit, r.workflow.earlyClose, r.workflow.closeAttempts]),
    reasons: m.reasons, excluded: distribution(rows.filter(r => !valid(r)), r => r.reason ?? r.status),
    issues: end.filter(r => r.status !== 'pass' || r.diagnostics?.reasons?.length)
      .map(r => [key(r), r.status, r.diagnostics?.reasons]),
    bytes, requests: traffic.requests, models: traffic.requestModels, median: m.wall.median, usage, terminal,
    started: [times[0], times.at(-1)],
    ...(m.audit.attempts ? { audit: m.audit } : {}),
  };
}

async function inspect(name) {
  const { taskGuide } = await api(source('.', name));
  const suite = suites[name];
  const a = input(name, 'a', 'ae90eea4c7bc14c2');
  const b = input(name, 'b', suite.hash);
  const report = statistics(b.rows, a.rows, { current: b.manifest, baseline: a.manifest });
  const n = suite.cases.length * 18;
  assert.equal(report.paired, n / 6);
  assert.equal(report.matches, n);
  assert.equal(report.comparisons.length, 1);
  for (const s of [report.baseline, report.current]) {
    assert.equal(s.coverage.unique, n);
    assert.equal(s.coverage.duplicate, 0);
    assert.equal(s.coverage.missing, 0);
  }
  const maps = [a, b].map(d => new Map(d.end.map(r => [key(r), r])));
  // 只取主角色首次请求，验证是否观察到目标字节差。原始数保留路径长度等差异。
  const first = r => r.requests.find(q => q.role === 'main')?.bytes?.instructions;
  const initialBytes = {};
  for (const x of a.end) {
    const y = maps[1].get(key(x));
    const delta = Number.isFinite(first(x)) && Number.isFinite(first(y)) ? first(y) - first(x) : 'unknown';
    const counts = initialBytes[x.host + '/' + x.group] ??= {};
    counts[delta] = (counts[delta] ?? 0) + 1;
  }
  const subset = w => {
    const pairs = a.end.filter(r => r.w === w).map(r => maps.map(m => m.get(key(r))));
    const swings = batch => ({
      gains: batch.filter(([x, y]) => x.status !== 'pass' && y.status === 'pass').length,
      losses: batch.filter(([x, y]) => x.status === 'pass' && y.status !== 'pass').length,
    });
    const hosts = [...new Set(pairs.map(([x]) => x.host))];
    return { ...swings(pairs),
      hosts: Object.fromEntries(hosts.map(host => {
        const batch = pairs.filter(([x]) => x.host === host);
        return [host, { n: batch.length, ...swings(batch) }];
      })),
      changes: pairs.filter(([x, y]) => x.status !== y.status || x.diagnostics?.process !== y.diagnostics?.process)
        .map(([x, y]) => [key(x), ...[x, y].map(r => [r.status, r.diagnostics?.process, r.diagnostics?.reasons])]),
      rounds: [1, 2, 3].map(i => swings(pairs.filter(([x]) => x.round === i))),
      sides: [a, b].map(d => summarize(d.rows.filter(r => r.w === w))),
    };
  };
  return {
    name, build: suite.hash, label: suite.label, initialBytes, attempts: [a.rows.length, b.rows.length],
    sha256: [a.sha256, b.sha256], n, opaqueOrDifferent: report.comparisons[0].opaqueOrDifferent,
    guideBytes: Buffer.byteLength(taskGuide(
      '[nonllis:' + guideKey(name) + ']\n请求', { workflow: 'on', delegation: 'review' }, '')),
    treatment: subset(true), control: subset(false),
  };
}

const names = process.argv.length > 3 ? process.argv.slice(3) : Object.keys(suites);
assert(names.every(n => Object.hasOwn(suites, n)));
assert.equal(names.length, new Set(names).size);
console.log(JSON.stringify(await Promise.all(names.map(inspect)), null, 2));
