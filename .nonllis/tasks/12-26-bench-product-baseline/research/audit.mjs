// Run from a checkout with the frozen P0.7 harness. Read-only. Do not
// regenerate historical jobs with a different scoring protocol.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const harness = async (name) => import(pathToFileURL(resolve('bench', name + '.mjs')));
const { statistics } = await harness('report');
const { blocksOf } = await harness('report-seven');
const { hasFormat, distribution } = await harness('report-metrics');
const { plan, preset, digest } = await harness('plan');
const { spending } = await harness('meter');
const partial = process.argv.includes('--partial');
const path = resolve(
  process.argv.slice(2).find((v) => !v.startsWith('--')) ?? 'dist/bench/iteration-04-08/baseline-040',
);
const text = (file) => readFileSync(file, 'utf8');
const hash = (v) => createHash('sha256').update(v).digest('hex');
const preview = text(path + '-preview.json');
assert.equal(hash(preview), 'c2f2f3bda25e1d2a2d8daee36f412cea503c1a74c7664a239b6465dc6d67fed8');
const manifest = text(path + '/manifest.json');
assert.equal(hash(manifest), 'b1202421ff88654b074d67ef443429b9cd4190aea3f1cb701b3a7719bde0ba6a');
const meta = JSON.parse(manifest);
assert.equal(meta.revision, '9dd87b17f9020034a653b406d6fe3b937434093c');
assert.equal(meta.buildHash, '9d817e00819ae993');
assert.equal(meta.runId, '3db1f97d-02b4-438b-8abb-c788a32abdef');
const { blocks, rounds } = preset({ full: true });
const jobs = plan(blocks, {
  rounds,
  kind: 'live',
  seed: 42,
  limit: 80,
  timeout: 480000,
  parallel: 8,
  endpointHash: digest('http://127.0.0.1:3425'),
  model: 'group/light-models',
  effort: 'high',
  hosts: { node: 'v24.24.0', pi: '1.9.0', codex: 'codex-cli 0.180.0' },
});
assert.equal(jobs.length, 1165);
assert.deepEqual(meta.jobs, JSON.parse(JSON.stringify(jobs)));
const summary = JSON.parse(preview);
for (const block of summary.blocks) {
  const subset = jobs.filter((j) => j.task === block.task);
  assert.equal(subset.length, block.attempts);
  assert.ok(subset.every((j) => j.configHash === block.configHash && block.groups.includes(j.group)));
}
const log = text(path + '/results.jsonl');
const rows = log.trim().split('\n').filter(Boolean).map(JSON.parse);
const analysis = statistics(rows, [], { current: meta });
const report = analysis.current;
const end = rows.filter((r) => ['pass', 'fail', 'timeout'].includes(r.status));
assert.equal(new Set(rows.map((r) => r.attemptId)).size, rows.length);
assert.equal(report.coverage.duplicate, 0);
assert.equal(report.coverage.unique, end.length);
assert.equal(report.summary.n, end.length);
assert.ok(rows.every((r) => r.usage?.actualUsd == null && r.usage?.estimatedUsd == null));
for (const [source, claim] of [
  [rows, report.all],
  [end, report.summary.usage],
]) {
  const bill = spending(source);
  for (const key of Object.keys(bill.known)) {
    assert.equal(bill.known[key], claim.known[key]);
    assert.equal(bill.missing[key], claim.missing[key]);
  }
}
for (const field of ['business', 'process', 'format']) {
  for (const truth of [true, false]) {
    const n = end.filter(
      (r) => (field !== 'format' || hasFormat(r)) && r.diagnostics?.[field] === truth,
    ).length;
    assert.equal(n, report.summary[field][truth ? 'pass' : 'fail']);
  }
}
assert.equal(report.summary.strict.pass, end.filter((r) => r.status === 'pass').length);
const complete = [...blocksOf(rows).values()].filter((v) => v.complete);
const traffic = report.traffic;
const requests = rows.flatMap((r) => r.requests);
const bytes = requests.map((r) => r.bytes?.total);
const signed = end.filter((r) => r.behavior?.review?.required);
const reviews = signed.map((r) => r.behavior.review.reviews[0]);
const first = reviews.filter((r) => r?.confirmed && typeof r.verdict === 'boolean');
const exposure = distribution(reviews, (r) =>
  !r ? 'absent' : !r.confirmed ? 'unconfirmed' : r.verdict == null ? 'ambiguous' : String(r.verdict),
);
const { summary: s } = report;
const parts = (v) => [v.pass, v.fail, v.unknown, v.na];
const { firstReview } = s.behavior;
assert.equal(firstReview.known, first.length);
assert.equal(firstReview.pass, first.filter((r) => r.verdict).length);
assert.equal(traffic.requests, requests.length);
const reasons = distribution(
  rows.filter((r) => r.status !== 'pass'),
  (r) => r.reason ?? r.status,
);
const errors = end.filter((r) => r.diagnostics?.process === false);
const starts = end
  .filter((r) => r.diagnostics?.reasons?.includes('task_missing'))
  .map((r) => r.project.filter((e) => e.tool === 'nonllis_task' && e.action === 'start'));
const rejectedWrong = (e) => e.target === false && e.result === 'rejected';
const recovered = starts.filter((events) => {
  const at = events.findIndex(rejectedWrong);
  return (
    at >= 0 &&
    events.slice(at + 1).some((e) => !e.child && e.target && e.result === 'success' && e.beforeEdits === true)
  );
});
const fields = [
  'earlyCommit',
  'earlyClose',
  'readOnlyTaskChange',
  'changedAfterFinish',
  'disallowedDispatch',
  'coreWrite',
];
const violations = Object.fromEntries(
  fields.map((f) => [f, distribution(end, (r) => String(r.workflow?.[f] ?? 'unknown'))]),
);
if (!partial) {
  assert.ok(!existsSync(path + '/pending.json'));
  assert.equal(hash(log), '5078aec230addab6ecd5321e058a29d9e0e4e8bfd030676dfbfeffa768208eae');
  assert.equal(end.length, jobs.length);
  assert.equal(report.coverage.missing, 0);
  assert.equal(report.stability.series, 233);
  assert.equal(analysis.blocks.length, 215);
  assert.equal(complete.length, 215);
  assert.equal(traffic.missingRequests + traffic.missingRoles + traffic.missingPhases, 0);
  for (const slice of [traffic.byRole, traffic.byPhase]) {
    for (const field of ['requests', 'total']) {
      assert.equal(slice.reduce((n, v) => n + v.known[field], 0), report.all.known[field]);
    }
  }
  assert.deepEqual(statistics(rows.toReversed(), [], { current: meta }).current, report);
}
const total = report.all;
const items = (v) => [
  v.n,
  v.strict.pass,
  v.business.pass,
  v.process.pass,
  v.process.fail,
  v.process.unknown,
  v.wall.median,
  v.usage.known.requests,
  v.usage.known.total,
  v.usage.missing.total,
];
console.log(
  JSON.stringify(
    {
      manifest: hash(manifest),
      log: hash(log),
      attempts: rows.length,
      terminals: end.length,
      missing: report.coverage.missing,
      comparableBlocks: complete.length,
      eligible: complete.reduce((s, v) => s + v.rows.length, 0),
      excluded: report.excluded,
      time: [
        rows.map((r) => r.startedAt).sort()[0],
        rows
          .map((r) => r.startedAt)
          .sort()
          .at(-1),
      ],
      known: total.known,
      unpriced: total.missing,
      models: report.traffic.requestModels,
      observed: items(report.summary),
      strict: s.strict,
      wall: s.wall,
      process: parts(s.process),
      format: parts(s.format),
      business: parts(s.business),
      terminalCost: s.usage,
      violations,
      reasonsByStatus: reasons,
      firstReceipts: exposure,
      incomplete: [traffic.missingRequests, traffic.missingRoles, traffic.missingPhases],
      requestBytes: bytes.every(Number.isSafeInteger) ? bytes.reduce((a, b) => a + b, 0) : null,
      failedFlow: distribution(errors, (r) => r.host + '/' + r.group),
      close: [parts(s.firstClose), parts(s.close)],
      closeReasons: s.closeRejections,
      startIssues: {
        total: starts.length,
        rejectedWrongTarget: starts.filter((events) => events.some(rejectedWrong)).length,
        laterAcceptedBeforeEdits: recovered.length,
        noAttempt: starts.filter((events) => events.length === 0).length,
      },
      matched: analysis.contrasts.map((v) => [
        v.label,
        v.n,
        v.wins,
        v.losses,
        v.process.known,
        v.process.current,
        v.process.baseline,
      ]),
      seriesPasses: distribution(
        report.layers.filter((v) => v.complete),
        (v) => v.strict.pass,
      ),
      strata: Object.fromEntries(
        ['group', 'category', 'host', 'set', 'round', 'time'].map((k) => [
          k,
          Object.fromEntries(report.slices[k].map((v) => [v.label, items(v)])),
        ]),
      ),
      stability: report.stability,
      behavior: report.summary.behavior,
      reviews: report.summary.audit,
      counters: report.summary.counters,
      reasons: report.summary.reasons,
      roles: report.traffic.byRole.map((v) => [v.role, v.known.requests, v.known.total, v.missing.total]),
      phases: report.traffic.byPhase.map((v) => [v.phase, v.known.requests, v.known.total, v.missing.total]),
    },
    null,
    2,
  ),
);
