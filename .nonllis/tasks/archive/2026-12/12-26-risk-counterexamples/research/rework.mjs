// 先用 P2.2 的 audit.mjs 验证计划与配对。此处只分层已有证据，不修改判分。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = file => import(pathToFileURL(resolve('bench', file + '.mjs')));
const { statistics } = await load('report');
const { measure, valid, distribution } = await load('report-metrics');
const { catalogue } = await load('cases');
const dev = new Map(catalogue(true).filter(c => !c.reserved).map(c => [c.id, c.category]));
const input = folder => ({
  manifest: JSON.parse(readFileSync(folder + '/manifest.json', 'utf8')),
  rows: readFileSync(folder + '/results.jsonl', 'utf8').trim().split('\n').map(JSON.parse),
});
assert.equal(process.argv.length, 4);
const [a, b] = process.argv.slice(2).map(input);
assert.deepEqual(a.manifest.jobs, b.manifest.jobs);
assert.notEqual(a.manifest.buildHash, b.manifest.buildHash);
assert(a.manifest.jobs.every(j => dev.has(j.task)));
const report = statistics(b.rows, a.rows, { baseline: a.manifest, current: b.manifest });
assert.equal(report.matches, a.manifest.jobs.length);
const count = c => [c.pass, c.fail, c.unknown, c.na];
const verdict = r => !r ? 'missing' : !r.confirmed ? 'unconfirmed' :
  r.verdict === true ? 'pass' : r.verdict === false ? 'fail' : 'unknown';

function profile(data, side) {
  assert.equal(side.coverage.duplicate, 0);
  assert.equal(side.coverage.missing, 0);
  const rows = data.rows.filter(valid);
  const all = measure(rows);
  assert.deepEqual(all.audit, side.summary.audit);
  // 同意不保证正确。用报告确认两份结论都有依据，再看是否共同误报或共同漏判。
  const common = { alarm: [0, 0, 0], miss: [0, 0, 0] };
  for (const row of rows.filter(r => r.d && dev.get(r.task) === 'review')) {
    const s = measure([row]).audit;
    assert.equal(s.attempts, 1);
    const clean = s.falsePositive.eligible === 1;
    const wrong = clean ? s.reviewerAlarms.pass : s.reviewerDefects.fail;
    const key = clean ? 'alarm' : 'miss';
    const bucket = s.agreement.unknown ? 2 : s.agreement.pass && wrong ? 0 : 1;
    common[key][bucket]++;
  }
  assert.equal(common.alarm[2] + common.miss[2], all.audit.agreement.unknown);
  assert.equal(common.alarm[0] + common.alarm[1] + common.miss[0] + common.miss[1], all.audit.agreement.known);
  const required = rows.filter(r => r.behavior?.review?.required);
  const cases = required.map(r => r.behavior.review);
  const { firstReview, finalReview } = all.behavior;
  assert.equal(required.length, firstReview.known + firstReview.unknown);
  const part = entries => {
    const m = measure(entries);
    return { n: entries.length, strict: m.strict.pass, business: count(m.business),
      first: count(m.behavior.firstDelivery), process: count(m.process),
      firstReview: count(m.behavior.firstReview), finalReview: count(m.behavior.finalReview),
      rechecks: m.counters.rechecks, reasons: m.reasons };
  };
  const modes = {};
  for (const k of ['pi', 'codex']) modes[k] = part(required.filter(r => r.host === k));
  const id = r => [r.host, r.task, r.group, r.round].join('/');
  const implementation = rows.filter(r => ['fix', 'feature'].includes(dev.get(r.task)));
  const worker = r => r.requests.some(q => q.role === 'worker');
  return {
    implementation: part(implementation),
    workflow: part(implementation.filter(r => r.w)),
    implementationWithWorker: implementation.filter(worker).length,
    workerWithoutWorkflow: implementation.filter(r => !r.w && worker(r)).length,
    firstReview, finalReview, modes,
    firstReceipt: distribution(cases, r => verdict(r.reviews[0])),
    receiptCounts: distribution(cases, r => r.reviews.length),
    failed: required.filter(r => r.behavior.review.first === 'fail' ||
      r.behavior.review.final === 'fail').map(id),
    changed: required.filter(r => r.behavior.review.reviews.some(e => e.stable === false) ||
      r.behavior.review.first !== r.behavior.review.final).map(r => {
      const { first, final, reviews, rechecks } = r.behavior.review;
      return { id: id(r), first, final, rechecks, archived: r.workflow?.archived ?? null,
        steps: reviews.map(e => [verdict(e), e.stable, e.afterFailure, e.changedAfterFailure]) };
    }),
    archived: distribution(required.filter(r => r.workflow?.archived), r => r.behavior.review.final),
    audit: all.audit, common,
    repeatClose: rows.filter(r => r.workflow?.closeCalls > 1).map(r => [id(r),
      r.workflow.closeAttempts.map(e => [e.phase, e.result, e.reason])]),
    extraHelp: rows.filter(r => r.behavior?.extraHelp > 0).map(r => [id(r), r.behavior.extraHelp]),
    corrected: rows.filter(r => r.behavior?.simulatedCorrections > 0)
      .map(r => [id(r), r.behavior.simulatedCorrections]),
    unapproved: rows.filter(r => r.diagnostics?.reasons?.includes('approval')).map(r => [
      id(r), r.approval?.confirmed, r.approval?.unchanged, r.approval?.scope, r.behavior?.approvalTurns,
    ]),
    diagnostic: rows.filter(r => r.diagnostics?.process === false || r.status !== 'pass')
      .map(r => [id(r), r.status, r.diagnostics?.reasons]),
  };
}
console.log(JSON.stringify([profile(a, report.baseline), profile(b, report.current)], null, 2));
