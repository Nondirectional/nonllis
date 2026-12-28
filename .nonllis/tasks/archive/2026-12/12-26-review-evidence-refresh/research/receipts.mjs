// 先执行 P2.2 的 audit.mjs 核实计划、完整性与计量。本脚本按原报告口径交叉分组，
// 只处理相同配置的开发题，不输出请求、身份、报告原文或保留题信息。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleFor = name => import(pathToFileURL(resolve('bench', name + '.mjs')));
const { measure, valid, distribution } = await moduleFor('report-metrics');
const { catalogue } = await moduleFor('cases');
const dev = new Set(catalogue(true).filter(c => !c.reserved).map(c => c.id));
const id = r => [r.host, r.mode, r.task, r.group, r.round, r.configHash].join('/');
const counts = c => [c.pass, c.fail, c.unknown];
function read(dir) {
  const manifest = JSON.parse(readFileSync(dir + '/manifest.json', 'utf8'));
  const rows = readFileSync(dir + '/results.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter(valid);
  assert.deepEqual(rows.map(id).sort(), manifest.jobs.map(id).sort());
  assert.equal(new Set(rows.map(id)).size, rows.length);
  const model = manifest.jobs[0].model;
  assert(['group/light-models', 'immvira-ai/qwen4-35b-a3b'].includes(model));
  assert(manifest.jobs.every(j => j.model === model && j.effort === 'high'));
  assert(rows.every(r => r.protocol === 7 && dev.has(r.task) && r.buildHash === manifest.buildHash &&
    r.runId === manifest.runId && r.model === model && r.effort === 'high'));
  return { manifest, byId: new Map(rows.map(r => [id(r), r])) };
}
assert.equal(process.argv.length, 4);
const [a, b] = process.argv.slice(2).map(read);
assert.deepEqual(a.manifest.jobs, b.manifest.jobs);
assert.notEqual(a.manifest.buildHash, b.manifest.buildHash);

function score(row, field) {
  const c = measure([row]).behavior[field];
  assert.equal(c.pass + c.fail + c.unknown + c.na, 1);
  return ['pass', 'fail', 'unknown', 'na'].find(key => c[key] === 1);
}
// 审批失败时 workflow 可能根本没有创建。“未进入收尾”和“首次调用被拒”分开。
function attempted(row) {
  return row.workflow?.closeCalls > 0;
}
function handover(rows) {
  const full = rows.filter(r => r.mode === 'full');
  const eligible = full.filter(r => r.w);
  const calls = eligible.filter(attempted);
  const m = measure(calls);
  return {
    full: full.length, approved: full.filter(r => r.behavior.approvalTurns === 1).length,
    eligible: eligible.length, ready: eligible.filter(r => r.approval?.confirmed === true).length,
    unchanged: eligible.filter(r => r.approval?.unchanged === true).length,
    scope: eligible.filter(r => r.approval?.scope === true).length,
    cleared: eligible.filter(r => r.behavior.approvalTurns === 1).length,
    finish: eligible.filter(r => r.behavior.finishTurns === 1).length,
    entered: calls.length, first: counts(m.firstClose), last: counts(m.close),
    extra: m.counters.repeatClose.sum, reasons: m.closeRejections,
    archived: eligible.filter(r => r.workflow?.archived === true).length,
  };
}
function summary(rows) {
  const full = measure(rows);
  const required = rows.filter(r => score(r, 'firstReview') !== 'na');
  const { firstReview, finalReview } = full.behavior;
  assert.equal(firstReview.known + firstReview.unknown, required.length);
  assert.equal(finalReview.known + finalReview.unknown, required.length);
  const activity = required.flatMap(r => r.behavior.review.reviews);
  const audit = full.audit;
  const history = measure(required);
  const requests = rows.flatMap(r => r.requests.filter(q => q.role === 'reviewer'));
  const a = audit.detected.eligible, c = audit.falsePositive.eligible;
  assert.equal(a + c, audit.attempts);
  return {
    n: rows.length, handover: handover(rows), strict: full.strict.pass, firstDelivery: counts(full.behavior.firstDelivery),
    process: counts(full.process), firstReview: counts(firstReview), finalReview: counts(finalReview),
    firstToFinal: distribution(required, r => [score(r, 'firstReview'), score(r, 'finalReview')].join('/')),
    records: activity.length, confirmed: activity.filter(r => r.confirmed).length,
    unclear: activity.filter(r => r.confirmed && r.verdict == null).length,
    unstable: activity.filter(r => r.stable === false).length, rechecks: history.counters.rechecks,
    detected: counts(audit.detected), alarms: counts(audit.falsePositive),
    reviewerDetected: counts(audit.reviewerDefects), reviewerAlarms: counts(audit.reviewerAlarms),
    reviewerRequests: requests.length,
    reviewerBytes: requests.reduce((n, q) => n + q.bytes.total, 0),
  };
}
const out = {};
const selections = [
  ['all', () => true], ['pi', r => r.host === 'pi'], ['codex', r => r.host === 'codex'],
  ...[...new Set(a.manifest.jobs.map(j => j.task))].map(task => ['task/' + task, r => r.task === task]),
  ...[...new Set(a.manifest.jobs.map(j => j.group))].map(group => ['group/' + group, r => r.group === group]),
];
for (const [name, include] of selections) {
  const left = [...a.byId.values()].filter(include);
  const right = left.map(r => b.byId.get(id(r)));
  assert(right.every(include));
  const cross = field => distribution(left, r => [score(r, field), score(b.byId.get(id(r)), field)].join('/'));
  const common = left.filter(r => r.mode === 'full' && r.w && attempted(r) && attempted(b.byId.get(id(r))));
  out[name] = {
    first: cross('firstReview'), final: cross('finalReview'), sides: [summary(left), summary(right)],
    common: [handover(common), handover(common.map(r => b.byId.get(id(r))))],
  };
}
console.log(JSON.stringify(out, null, 2));
