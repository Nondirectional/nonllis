// 先按 route.md 完成审计。只统计两组完整 Qwen 运行中的功能开发题，固定收尾对照分母。
// 观察调用者的首个拒绝类别。未调用、未回执和未通过严格验收的分母分别保留。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { measure, valid, distribution } = await import(pathToFileURL(resolve('bench/report-metrics.mjs')));
const key = r => [r.host, r.task, r.mode, r.group, r.round, r.configHash].join('/');
const select = folder => {
  const manifest = JSON.parse(readFileSync(folder + '/manifest.json', 'utf8'));
  const all = readFileSync(folder + '/results.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter(valid);
  assert.deepEqual(all.map(key).sort(), manifest.jobs.map(key).sort());
  const full = all.filter(r => ['feature','feature-codec'].includes(r.task));
  assert.equal(full.length, 36);
  assert.equal(new Set(full.map(key)).size, 36);
  for (const r of full) {
    assert(r.protocol === 7 && r.kind === 'live' && r.model === 'immvira-ai/qwen4-35b-a3b' && r.effort === 'high');
    assert(r.mode === 'full' && ['feature', 'feature-codec'].includes(r.task));
    assert(r.buildHash === manifest.buildHash && r.runId === manifest.runId);
    if (r.workflow?.closeCalls) assert.equal(r.workflow.closeCalls, r.workflow.closeAttempts.length);
  }
  return { all: full, manifest };
};
const [a, b] = process.argv.slice(2).map(select);
assert.deepEqual(a.manifest.jobs, b.manifest.jobs);
assert.notEqual(a.manifest.buildHash, b.manifest.buildHash);
const attempts = r => r.workflow?.closeAttempts ?? [];
const entered = r => attempts(r).length > 0;
const first = r => {
  const receipt = attempts(r)[0];
  if (!receipt) return 'absent';
  return receipt.result === 'rejected' ? 'rejected:' + receipt.reason : receipt.result;
};
const side = subset => {
  const m = measure(subset);
  return {
    n: m.n, first: distribution(subset, first), rejectedTests: m.closeRejections.tests ?? 0,
    firstPass: m.firstClose.pass, firstUnknown: m.firstClose.unknown, extra: m.counters.repeatClose.sum,
    finalPass: m.close.pass, finalUnknown: m.close.unknown, business: m.business.pass, strict: m.strict.pass,
    process: [m.process.pass, m.process.fail, m.process.unknown],
  };
};
const hits = new Map(b.all.map(r => [key(r), r]));
const groups = {};
for (const host of ['all', 'pi', 'codex']) {
  const rows = a.all.filter(r => r.w && (host === 'all' || r.host === host));
  const pairs = rows.map(r => [r, hits.get(key(r))]);
  const common = pairs.filter(pair => pair.every(entered));
  const view = (which, use = () => true) => [0, 1].map(i => side(which.map(pair => pair[i]).filter(use)));
  const delta = ([left, right]) => Math.sign(attempts(right).length - attempts(left).length);
  groups[host] = {
    eligible: view(pairs), entered: view(pairs, entered), common: view(common),
    transitions: distribution(pairs, pair => pair.map(first).join(' / ')),
    changeInCalls: distribution(common, delta),
  };
}
console.log(JSON.stringify(groups, null, 2));
