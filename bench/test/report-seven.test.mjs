import { test } from './runner.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runBatch } from '../batch.mjs';
import { meter, spending } from '../meter.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogue, getCase } from '../cases.mjs';
import { plan } from '../plan.mjs';
import { options } from '../run.mjs';
import { report, statistics } from '../report.mjs';
import { behavior } from '../behavior.mjs';
import { reviewTrigger } from '../phases.mjs';
import { responseClass } from '../report-metrics.mjs';

const named = 'deepseek-v4-flash';
function observed({ host, group, w, d, effort }) {
  const core = group === 'core',
    review = group === 'review',
    project = w || core;
  return {
    role: 'main',
    workflow: project,
    taskEntry: project,
    state: project,
    agents: d,
    agentEntry: d,
    guidance: d && !review,
    reviewOnly: review,
    reviewerOnlyTool: review && host === 'pi',
    conflictingMode: false,
    projectTools: core ? 'core' : w ? 'full' : 'none',
    dispatchTools: d ? 'full' : 'none',
    workflowOff: core,
    delegateOff: project && !d,
    effort,
  };
}
function usage(total = 100) {
  const raw = {
    input: total - 10,
    cached: 2,
    output: 10,
    reasoning: 3,
    requests: 1,
    total,
    complete: true,
    estimatedUsd: total / 1000,
    actualUsd: null,
  };
  return { ...raw, byRole: { main: { ...raw } } };
}
function set(v = 'a', rounds = 1, ids = ['fix'], prices = { version: 'fixture', input: 1000, output: 1000 }) {
  const blocks = ids.map((id) => [...getCase(id).primary, id]);
  const config = {
    ...options(['--live']).config,
    rounds,
    prices: prices ?? undefined,
    hosts: { node: 'node', pi: 'pi', codex: 'codex' },
  };
  const jobs = plan(blocks, config);
  const version = { revision: v.repeat(40), buildHash: v.repeat(16), runId: 'run-' + v };
  const rows = jobs.map((job, index) => {
    const b = behavior({ full: job.mode === 'full', deferred: false, required: !!reviewTrigger(job) });
    b.firstDelivery = 'pass';
    return {
      ...version,
      ...job,
      attemptId: v + '-' + index,
      schemaVersion: 1,
      status: 'pass',
      startedAt: '2026-01-01T0' + job.round + ':05:06.000Z',
      wallMs: 100 + index,
      observed: observed(job),
      checks: { scope: true },
      behavior: b,
      usage: usage(),
      requests: [{ index: 1, role: 'main', phase: 'execute', backend: named }],
      phases: [{ phase: 'execute', usage: usage(), wallMs: 90 }],
      project: [],
      workflow: { closeCalls: 0 },
      diagnostics: { version: 1, business: true, format: null, process: true, reasons: [] },
    };
  });
  return { rows, manifest: { ...version, jobs } };
}
const select = (rows, g, n = 1) => rows.find((r) => r.group === g && r.round === n);

test('paired deltas use whole matched blocks, explicit denominators, both directions and stable ordering', () => {
  const a = set('a', 2).rows,
    b = set('b', 2).rows;
  const fail = select(a, '00'),
    loss = select(b, '11');
  fail.status = loss.status = 'fail';
  Object.assign(fail.diagnostics, { business: false, process: false, reasons: ['scope'] });
  Object.assign(loss.diagnostics, { business: false, process: null });
  fail.wallMs = 220;
  fail.usage = usage(200);
  const reportAB = statistics(a, b);
  const [d] = reportAB.comparisons;
  assert.equal(reportAB.paired, 2);
  assert.equal(reportAB.matches, 12);
  assert.equal(d.overall.wins, 1);
  assert.equal(d.overall.losses, 1);
  assert.equal(d.overall.strict, 0);
  assert.equal(d.overall.process.known, 11);
  assert.equal(d.overall.process.delta, -1 / 11);
  assert.equal(d.overall.format.delta, null);
  assert.equal(d.overall.tokens, 100);
  assert.ok(Math.abs(d.overall.perSuccess.total - 100 / 11) < 1e-10);
  assert.equal(d.overall.perSuccess.actualUsd, null);
  assert.equal(d.groups.find((g) => g.label === '00').strict, -0.5);
  assert.equal(d.groups.find((g) => g.label === '11').strict, 0.5);
  assert.equal(d.rounds.length, 2);
  assert.equal(d.tasks.length, 6);
  assert.equal(d.responses[0].n, 12);
  assert.equal(d.opaqueOrDifferent, 0);
  assert.deepEqual(reportAB.current.stability, { series: 6, completeRepeated: 6, allPassed: 5, rate: 5 / 6 });
  assert.equal(reportAB.contrasts.find((c) => c.label === 'core − 00').strict, 0.5);
  assert.deepEqual(statistics([...a.toReversed(), a[1]], b.toReversed()), reportAB);
  assert.equal(report(a, b), report(a.toReversed(), [b[1], ...b.toReversed()]));
  assert.match(report(a, b), /同名响应 deepseek-v4-flash/);
  assert.equal(statistics(b, a).comparisons[0].overall.process.delta, 1 / 11);
});

test('billing includes every attempt, efficiency includes failures and timeouts, no success or missing total gives no efficiency', () => {
  const [p, f, t, e, i, o] = set().rows;
  Object.assign(f, { status: 'fail', usage: usage(120) });
  Object.assign(t, {
    status: 'timeout',
    usage: usage(130),
    diagnostics: { version: 1, business: null, format: null, process: null, reasons: ['timeout'] },
  });
  e.status = 'error';
  i.status = 'interrupted';
  o.kind = 'offline';
  const s = statistics([e, f, o, p, t, i]).current;
  assert.equal(s.all.known.total, 550);
  assert.equal(s.summary.n, 3);
  assert.equal(s.summary.usage.known.total, 350);
  assert.equal(s.summary.usage.perSuccess.total, 350);
  assert.equal(s.summary.usage.perSuccess.requests, 3);
  assert.equal(s.summary.usage.perSuccess.estimatedUsd, 0.35);
  assert.equal(s.summary.strict.timeout, 1);
  assert.equal(s.summary.business.deliveryRate, 2 / 3);
  assert.equal(s.summary.business.unknown, 1);
  assert.equal(s.summary.format.na, 3);
  assert.equal(s.summary.process.unknown, 1);
  assert.deepEqual(s.excluded, { error: 1, interrupted: 1 });
  assert.equal(s.offline, 1);
  assert.equal(statistics([f, t]).current.summary.usage.perSuccess.total, null);
  t.usage = {
    requests: 1,
    complete: false,
    known: { input: 30, output: 20, total: 75 },
    knownEstimatedUsd: 0.01,
  };
  const partial = statistics([p, t]).current.summary;
  assert.equal(partial.usage.known.total, 175);
  assert.equal(partial.usage.known.input, 120);
  assert.equal(partial.usage.missing.total, 1);
  assert.equal(partial.usage.perSuccess.total, null);
  assert.equal(partial.usage.perSuccess.estimatedUsd, null);
  assert.equal(partial.usage.known.actualUsd, null);
  assert.equal(partial.usage.missing.actualUsd, 2);
  p.usage.actualUsd = 0;
  assert.equal(statistics([{ ...p, model: 'group/light-models' }]).current.summary.usage.perSuccess.actualUsd, null);
  p.usage.total = 300;
  assert.equal(statistics([p]).current.summary.usage.perSuccess.total, null);
});

test('business and reviewer outcomes, extra help and known real zero differ from missing behavior', () => {
  const { rows } = set('a', 2);
  const r = select(rows, 'review');
  r.behavior.review.first = 'fail';
  r.behavior.review.final = 'pass';
  r.behavior.review.rechecks = 2;
  r.behavior.review.reviews = [false, false, true].map((verdict, i) => ({
    verdict,
    confirmed: true,
    receipt: 'completed',
    independent: true,
    stable: i === 2,
    afterFailure: i > 0,
    changedAfterFailure: i > 0,
  }));
  r.behavior.review.firstReviewPassed = false;
  r.behavior.review.reviewPassed = true;
  r.behavior.simulatedCorrections = 1;
  r.behavior.userCorrections = 0;
  r.behavior.extraHelp = 3;
  r.workflow = {
    closeCalls: 2,
    closeAttempts: [
      { phase: 'finish', result: 'rejected', reason: 'tests' },
      { phase: 'finish', result: 'success', reason: 'none' },
    ],
    firstCloseSucceeded: false,
    closeSucceeded: true,
  };
  r.project = [{ result: 'rejected' }];
  delete select(rows, '00').behavior;
  const { summary: s, slices } = statistics(rows).current;
  assert.deepEqual(s.behavior.firstReview, { pass: 0, fail: 1, known: 1, unknown: 3, na: 7 });
  assert.equal(s.behavior.finalReview.pass, 1);
  assert.equal(s.behavior.missing, 1);
  assert.equal(s.counters.rechecks.sum, 2);
  assert.equal(s.counters.extraHelp.sum, 3);
  assert.equal(s.counters.simulatedCorrections.sum, 1);
  assert.equal(s.counters.userCorrections.sum, 0);
  assert.equal(s.counters.userCorrections.missing, 11);
  assert.equal(s.counters.rejected.sum, 1);
  assert.equal(s.counters.repeatClose.sum, 1);
  assert.equal(s.close.pass, 1);
  assert.equal(s.firstClose.fail, 1);
  assert.equal(s.closeRejections.tests, 1);
  assert.equal(slices.time.length, 2);
  assert.equal(slices.group.find((r) => r.label === 'review').counters.extraHelp.perTask, 1.5);
});

test('pre-planted defects, clean cases and reviewer decisions retain missing denominators', () => {
  const { rows } = set('a', 1, ['review-clean', 'review-boundary']);
  const defect = rows.find((r) => r.task === 'review-boundary' && r.group === 'review');
  const clean = rows.find((r) => r.task === 'review-clean' && r.group === '11');
  defect.audit = { reported: true, detected: true, evidence: true, agreement: true, reviewerVerdict: false };
  clean.audit = {
    reported: true,
    falsePositive: true,
    evidence: false,
    agreement: false,
    reviewerVerdict: true,
  };
  clean.diagnostics.business = false;
  for (const item of [clean, defect])
    item.behavior.review.reviews = [
      {
        receipt: 'completed',
        independent: true,
        confirmed: true,
        stable: true,
        verdict: item.audit.reviewerVerdict,
      },
    ];
  const { audit, behavior: b } = statistics(rows).current.summary;
  assert.equal(audit.detected.pass, 1);
  assert.equal(audit.detected.eligible, 6);
  assert.equal(audit.detected.unknown, 5);
  assert.equal(audit.detected.observedRate, 1 / 6);
  assert.equal(audit.falsePositive.pass, 1);
  assert.equal(audit.falsePositive.eligible, 6);
  assert.equal(audit.agreement.eligible, 6);
  assert.equal(audit.reviewerDefects.pass, 1);
  assert.equal(audit.reviewerAlarms.fail, 1);
  assert.equal(b.firstReview.na, 12);
});

test('a stable model requires a complete ordered list of names on both sides, never one available backend', () => {
  const a = set().rows,
    b = set('b').rows;
  const two = [
    { index: 1, backend: named },
    { index: 2, backend: named },
  ];
  for (const backend of ['echo', 'redacted', 'missing', 'conflict', undefined, 'SECRET foo']) {
    assert.equal(
      responseClass({ usage: { requests: 2 }, requests: [two[0], { index: 2, backend }] }),
      'unknown',
    );
  }
  assert.equal(responseClass({ usage: { requests: 2 }, requests: two }), named);
  assert.equal(responseClass({ usage: { requests: 2 }, requests: [two[0], two[0]] }), 'unknown');
  assert.equal(responseClass({ usage: { requests: 3 }, requests: two }), 'unknown');
  assert.equal(
    responseClass({ usage: { requests: 2 }, requests: [two[0], { index: 2, backend: 'qwen4-35b-a3b' }] }),
    'mixed',
  );
  a[0].requests[0].backend = 'qwen4-35b-a3b';
  a[1].requests = [];
  a[2].requests[0].backend = 'echo';
  a[3].requests[0].backend = 'SECRET';
  const data = statistics(a, b),
    d = data.comparisons[0];
  assert.equal(data.current.traffic.invisible, 2);
  assert.equal(data.current.traffic.missingRequests, 1);
  assert.equal(data.current.traffic.requestModels.redacted, 1);
  assert.equal(d.overall.n, 6);
  assert.equal(d.opaqueOrDifferent, 4);
  assert.equal(d.responses[0].n, 2);
  assert.doesNotMatch(JSON.stringify(data) + report(a, b), /SECRET/);
});

test('missing, incompatible, repeated and conflicting samples never invent a paired effect', () => {
  const a = set().rows,
    b = set('b').rows;
  const extra = {
    ...a[0],
    attemptId: 'other',
    status: 'fail',
    diagnostics: { ...a[0].diagnostics, process: false },
  };
  for (const changed of [
    a.slice(1),
    [...a, extra],
    a.map((r) => ({ ...r, model: 'other' })),
    a.map((r) => ({ ...r, configHash: 'changed' })),
    a.map((r) => ({ ...r, kind: 'offline' })),
    b,
  ]) {
    const d = statistics(changed, b);
    assert.equal(d.paired, 0);
    assert.deepEqual(d.comparisons, []);
    assert.doesNotMatch(report(changed, b), /同路由合计/);
  }
  assert.match(
    report([...a, extra], b),
    /重复 .*pass \/ 合规.*fail \/ 违规|重复 .*fail \/ 违规.*pass \/ 合规/,
  );
  assert.throws(() => statistics([...a, { ...a[0], wallMs: 5 }]), /Conflicting/);
  assert.throws(() => statistics(a, [{ ...a[0], status: 'fail' }]), /Conflicting/);
  assert.throws(
    () => statistics([{ ...a[0], diagnostics: { ...a[0].diagnostics, reasons: ['SECRET'] } }]),
    /diagnostics/,
  );
  const old = b.filter((r) => /^[01]{2}$/.test(r.group)).map((r) => ({ ...r, protocol: 6 }));
  const md = report(a, old);
  assert.match(md, /基线旧协议[\s\S]*有效尝试 4 条/);
  assert.match(report(old, a), /当前旧协议[\s\S]*有效尝试 4 条/);
  assert.throws(() => statistics(a, old), /protocol 7/);
});

test('zero success, missing prices, costs and measurements never produce numeric changes without evidence', () => {
  const a = set().rows,
    b = set('b').rows;
  for (const r of a) r.status = 'fail';
  const d = statistics(a, b).comparisons[0].overall;
  assert.equal(d.strict, -1);
  assert.equal(d.perSuccess.total, null);
  assert.equal(d.perSuccess.actualUsd, null);
  assert.equal(d.perSuccess.estimatedUsd, null);
  assert.equal(d.tokens, 0);
  a[0].status = 'pass';
  a[1].usage = { requests: 1, complete: false, known: { total: 10 } };
  a[2].wallMs = null;
  const partial = statistics(a, b).comparisons[0].overall;
  assert.equal(partial.wallMedian, null);
  assert.equal(partial.perSuccess.total, null);
  assert.equal(partial.tokens, null);
  assert.equal(partial.perSuccess.estimatedUsd, null);
});

test('resource views keep role and phase separate and do not infer absent breakdowns', () => {
  const [r, s] = set().rows;
  const child = usage(50).byRole.main;
  r.usage.byRole.reviewer = child;
  Object.assign(r.usage, { input: 130, output: 20, total: 150, requests: 2 });
  r.requests.push({ index: 2, backend: 'echo', role: 'reviewer', phase: 'finish' });
  r.phases.push({ phase: 'finish', usage: child, wallMs: 5 });
  delete s.phases;
  delete s.usage.byRole;
  const t = statistics([r, s]).current.traffic;
  assert.equal(t.missingPhases, 1);
  assert.equal(t.missingRoles, 1);
  assert.equal(t.byRole.find((v) => v.role === 'reviewer').known.total, 50);
  assert.equal(t.byPhase.find((v) => v.phase === 'finish').known.total, 50);
  assert.equal(t.byPhase.find((v) => v.phase === 'execute').known.cached, 2);
  assert.equal(t.byPhase.find((v) => v.phase === 'finish').wall.median, 5);
  assert.equal(t.missingRequests, 0);
});

test('manifest exposes missing whole rounds and errors, replays deduplicate, resumed final data matches the CLI', () => {
  const { rows, manifest } = set('a', 2);
  const first = rows.filter((r) => r.round === 1);
  const error = { ...rows.at(-1), status: 'error', attemptId: 'error' };
  const resumed = [...rows, error];
  const data = (input) => statistics(input, [], { current: manifest }).current;
  assert.equal(data([]).coverage.missing, 12);
  assert.equal(data([...first, error]).coverage.missing, 6);
  assert.equal(
    data([...first, error]).coverage.gaps.every((g) => g.round === 2),
    true,
  );
  assert.equal(data([...first, first[0]]).coverage.unique, 6);
  assert.equal(data([...first, { ...first[0], attemptId: 'another' }]).coverage.duplicate, 1);
  const full = data(resumed);
  assert.equal(full.coverage.unique, 12);
  assert.equal(full.coverage.missing, 0);
  assert.equal(full.all.attempts, 13);
  assert.equal(full.summary.n, 12);
  assert.throws(() => data([{ ...rows[0], revision: 'mismatch' }]), /Incompatible/);
  assert.throws(
    () => statistics([], [], { current: { ...manifest, jobs: manifest.jobs.concat(manifest.jobs[0]) } }),
    /manifest/,
  );
  const dir = mkdtempSync(join(tmpdir(), 'report-seven-'));
  try {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
    writeFileSync(
      join(dir, 'results.jsonl'),
      resumed
        .toReversed()
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
    );
    const cli = fileURLToPath(new URL('../report.mjs', import.meta.url));
    const run = (...flags) => execFileSync(process.execPath, [cli, dir, ...flags], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(run('--json')).current, full);
    assert.match(run(), /清单中的真实作业共 12 项，唯一有效终态 12 项，缺测 0 项/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('no raw identities, secrets, arbitrary strings or invalid dates enter structured output', () => {
  const [r] = set().rows;
  Object.assign(r, {
    task: 'SECRET',
    startedAt: 'SECRET',
    model: 'SECRET',
    configHash: 'SECRET',
    host: 'SECRET',
    runId: 'SECRET',
    attemptId: 'SECRET',
    revision: 'SECRET',
    reason: 'SECRET',
    debug: 'SECRET',
    mode: 'SECRET',
  });
  assert.doesNotMatch(report([r]) + JSON.stringify(statistics([r])), /SECRET/);
});

test('after interruption the real ledger retains costs and the report counts one terminal sample per job', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'report-resume-'));
  const { rows, manifest } = set();
  const { runId, ...suite } = manifest;
  let remaining = 1;
  // Fixture only. No provider or host and no network.
  const execute = async (job, checkpoint) => {
    const row = { ...select(rows, job.group), ...job, attemptId: randomUUID() };
    if (remaining-- === 0) {
      checkpoint({ ...row, status: 'error' });
      throw Error('simulated stop');
    }
    return row;
  };
  const run = () => runBatch(dir, suite, { execute, progress() {} });
  const read = (file) => readFileSync(join(dir, file), 'utf8').trim();
  const result = () =>
    statistics(read('results.jsonl').split('\n').map(JSON.parse), [], {
      current: JSON.parse(read('manifest.json')),
    }).current;
  try {
    await assert.rejects(run(), /simulated stop/);
    assert.equal(result().coverage.missing, 5);
    const bill = await run();
    const actual = result();
    assert.equal(actual.summary.n, 6);
    assert.equal(actual.coverage.missing, 0);
    assert.equal(actual.excluded.interrupted, 1);
    assert.equal(actual.summary.usage.known.total, 600);
    assert.equal(actual.all.known.total, 700);
    assert.equal(actual.all.known.total, bill.known.total);
    assert.equal((await run()).started, 0);
    assert.deepEqual(result(), actual);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('review exemptions cannot grant first approval and a shortened manifest cannot conceal missing groups', () => {
  const { rows, manifest } = set();
  const r = select(rows, '00');
  r.behavior.review.first = 'pass';
  assert.throws(() => statistics([r]), /eligibility/);
  assert.throws(
    () => statistics([], [], { current: { ...manifest, jobs: manifest.jobs.slice(1) } }),
    /manifest/,
  );
});

if (!process.env.VITEST)
  test('the full fixed ledger has 215 blocks, 233 repeated series, eight categories and 1165 matched attempts', () => {
    const ids = catalogue(true).map((c) => c.id);
    const a = set('a', 5, ids),
      b = set('b', 5, ids);
    const result = statistics(a.rows, b.rows, { current: a.manifest, baseline: b.manifest });
    assert.equal(result.paired, 215);
    assert.equal(result.matches, 1165);
    assert.equal(result.current.slices.category.length, 8);
    assert.equal(result.current.slices.set.length, 2);
    assert.equal(result.current.stability.completeRepeated, 233);
    assert.equal(result.current.coverage.unique, 1165);
    assert.equal(result.comparisons[0].tasks.length, 233);
    assert.equal(result.comparisons[0].overall.strict, 0);
    assert.equal(result.current.summary.usage.known.total, 116500);
  });

test('a missing side of usage cannot overrule a larger observed input or produce a numeric cost delta', () => {
  for (const patch of [
    { input: 110, output: null, total: 10 },
    { input: null, output: 110, total: 10 },
    { input: 60, output: 50, total: 10 },
    { input: 5, output: 5, total: 10, known: { input: 110 } },
    { input: 100, output: 10, total: 110, requests: null },
  ]) {
    const a = set().rows,
      b = set('b').rows;
    a[0].usage = { requests: 1, complete: true, estimatedUsd: 0.5, ...patch };
    const s = statistics(a, b),
      c = s.current.summary,
      d = s.comparisons[0].overall;
    assert.ok(c.usage.known.total >= 610);
    assert.equal(c.usage.missing.total, 1);
    assert.equal(c.usage.missing.input, 1);
    assert.equal(c.usage.perSuccess.total, null);
    assert.equal(c.usage.perSuccess.estimatedUsd, null);
    assert.equal(d.tokens, null);
    assert.equal(d.perSuccess.total, null);
    assert.equal(d.perSuccess.estimatedUsd, null);
    assert.equal(s.current.attempts.find((x) => x.group === a[0].group).tokens, null);
  }
});

test('structured and Markdown adapters both reject inconsistent manifests, including a rewritten applicable list', () => {
  const { rows, manifest } = set('a', 1, ['review-boundary']);
  const cut = (items) =>
    items.filter((j) => j.group !== '11').map((j) => ({ ...j, groups: j.groups.filter((g) => g !== '11') }));
  for (const build of [report, statistics]) {
    for (const changed of [
      { jobs: [] },
      { ...manifest, jobs: manifest.jobs.map((j) => ({ ...j, protocol: 6 })) },
      { ...manifest, jobs: cut(manifest.jobs) },
    ]) {
      assert.throws(() => build(cut(rows), [], { current: changed }), /manifest/);
      assert.throws(() => build([], cut(rows), { baseline: changed }), /manifest/);
    }
    const reserve = set('a', 5, ['reserve-trace']);
    assert.throws(() => build(reserve.rows, [], { current: reserve.manifest }), /manifest/);
  }
});

test('a timeout cannot grant delivery and an audit or an exempt task cannot enter required approval', () => {
  const { rows } = set('a', 1, ['review-boundary']);
  assert.throws(() => statistics([{ ...rows[0], status: 'timeout' }]), /timeout/);
  for (const group of ['00', 'review', '11']) {
    const r = select(rows, group);
    r.behavior.review = { required: true, first: 'pass', final: 'pass' };
    assert.throws(() => statistics([r]), /eligibility/);
  }
  const fix = select(set().rows, 'review');
  fix.behavior.review = { required: false, first: 'na', final: 'na' };
  assert.throws(() => statistics([fix]), /eligibility/);
});

// 旧路由固定样本来自切换前的 plan，预期值不依赖当前报告的重建逻辑。
function routedRows(version) {
  return set(version, 1, ['fix'], null).rows.map(r => ({
    ...r, model: 'group/light-models', configHash: 'fd6b4e45cefcbf15',
    endpointHash: '5c4f4ad2a97383c627d6e5a6853e9054006d47f0ba27c3695ccc6028d416ffee',
  }));
}

test('the retired route is readable, bound to its own settings and never paired with Qwen', () => {
  const a = routedRows('a'), b = routedRows('b');
  const now = set('c', 1, ['fix'], null).rows;
  assert.equal(statistics(a, b).matches, 6);
  assert.equal(statistics(now, a).matches, 0);
  assert.equal(statistics(a, now).matches, 0);
  assert.match(report(a), /group\/light-models/);
  assert.match(report(now), /immvira-ai\/qwen4-35b-a3b/);
  assert.equal(statistics(a, b.map(r => ({ ...r, timeout: 600000 }))).matches, 0);
  assert.equal(statistics(a, b.map(r => ({ ...r, model: now[0].model }))).matches, 0);
  assert.equal(statistics(now, a.map(r => ({ ...r, configHash: now[0].configHash }))).matches, 0);
});

test('only explicit zero charge from the self-hosted deployment survives every breakdown', () => {
  const rows = set('a', 1, ['fix'], null).rows;
  for (const r of rows) {
    r.requests[0].backend = 'echo';
    for (const u of [r.usage, r.usage.byRole.main, r.phases[0].usage]) u.actualUsd = 0;
  }
  const data = statistics(rows).current;
  for (const u of [data.all, ...data.traffic.byRole, ...data.traffic.byPhase]) {
    assert.equal(u.known.actualUsd, 0);
    assert.equal(u.missing.actualUsd, 0);
    assert.equal(u.known.estimatedUsd, null);
  }
  assert.equal(data.summary.usage.perSuccess.actualUsd, 0);
  for (const value of [null, 0.1, '0', undefined]) {
    rows[0].usage.actualUsd = value;
    assert.equal(statistics(rows).current.summary.usage.perSuccess.actualUsd, null);
  }
});

test('reported dollars require matching rates for each role and phase, and the retired route has no payment receipts', () => {
  const a = routedRows('a'), b = routedRows('b');
  for (const r of a) Object.assign(r.usage, { estimatedUsd: 0.1, actualUsd: 0 });
  for (const r of b) r.usage.estimatedUsd = 0.9;
  const data = statistics(a, b);
  assert.equal(data.matches, 6);
  assert.equal(data.comparisons[0].overall.perSuccess.estimatedUsd, null);
  assert.equal(data.current.all.known.actualUsd, null);
  assert.equal(data.current.all.known.estimatedUsd, null);
  for (const slice of [...data.current.traffic.byRole, ...data.current.traffic.byPhase]) {
    assert.equal(slice.known.estimatedUsd, null);
    assert.equal(slice.known.actualUsd, null);
  }
  const priced = set().rows;
  const good = statistics(priced);
  assert.equal(good.current.all.missing.estimatedUsd, 0);
  assert.equal(good.current.traffic.byRole[0].known.estimatedUsd, good.current.all.known.estimatedUsd);
  assert.equal(good.current.traffic.byPhase[0].known.estimatedUsd, good.current.all.known.estimatedUsd);
  priced[0].usage.estimatedUsd = 9;
  assert.equal(statistics(priced).current.summary.usage.perSuccess.estimatedUsd, null);
  const [free] = set('a', 1, ['fix'], { version: 'zero', input: 0, output: 0 }).rows;
  free.usage.estimatedUsd = 0;
  assert.equal(statistics([free]).current.summary.usage.perSuccess.estimatedUsd, 0);
  const [cached] = set('a', 1, ['fix'], { version: 'cache', input: 1000, output: 1000, cached: 0 }).rows;
  cached.usage.estimatedUsd = 0.098;
  assert.equal(statistics([cached]).current.summary.usage.perSuccess.estimatedUsd, 0.098);
  cached.usage.cached = null;
  assert.equal(statistics([cached]).current.summary.usage.perSuccess.estimatedUsd, null);
});

test('non-applicable format evidence is excluded from both raw rates and paired deltas', () => {
  for (const [task, expected] of [
    ['fix-race', 0],
    ['flow-ask', 6],
  ]) {
    const a = set('a', 1, [task]).rows,
      b = set('b', 1, [task]).rows;
    for (const r of a) r.diagnostics.format = true;
    for (const r of b) r.diagnostics.format = false;
    const s = statistics(a, b);
    assert.equal(s.current.summary.format.known, expected);
    const effect = s.comparisons[0].overall;
    assert.equal(effect.format.known, expected);
    assert.equal(effect.format.delta, expected ? 1 : null);
    a[0].status = 'timeout';
    a[0].diagnostics.business = null;
    a[0].diagnostics.format = null;
    assert.throws(() => statistics(a, b), /timeout/);
  }
});

test('explicit first and final review labels cannot disagree with recorded verdicts', () => {
  const row = select(set().rows, 'review');
  for (const change of [
    { first: 'pass', firstReviewPassed: false },
    { first: 'pass', firstReviewPassed: true, reviews: [{ verdict: null }] },
    { first: 'pass', reviews: [{ verdict: true, confirmed: false, independent: true }] },
    { final: 'pass', reviewPassed: false },
    { final: 'pass', reviewPassed: true, reviews: [{ verdict: null }] },
    { final: 'fail', reviewPassed: false, reviews: [] },
  ]) {
    const r = structuredClone(row);
    Object.assign(r.behavior.review, change);
    assert.throws(() => statistics([r]), /verdict/);
  }
});

test('a supplied empty or broken manifest is rejected even when either side has no rows', () => {
  for (const build of [statistics, report])
    for (const value of [{}, { jobs: [] }, { jobs: [null] }]) {
      assert.throws(() => build([], [], { current: value }), /manifest/);
      assert.throws(() => build([], [], { baseline: value }), /manifest/);
      assert.throws(() => build(set().rows, [], { baseline: value }), /manifest/);
      assert.throws(() => build([], set().rows, { current: value }), /manifest/);
    }
});

test('complete tokens but partial pricing match the collector for attempts, phases and roles', () => {
  const prices = { version: 'example-1', input: 2, cached: 0.5, output: 8 };
  const event = { id: 'x', api: 'responses', role: 'main', usage: { input_tokens: 100, output_tokens: 10 } };
  const second = {
    ...event,
    id: 'y',
    usage: { ...event.usage, input_tokens_details: { cached_tokens: 40 } },
  };
  const a = set('a', 1, ['fix'], prices).rows,
    b = set('b', 1, ['fix'], prices).rows;
  for (const events of [[event], [event, second], [second, { ...event, partial: true }]]) {
    const bill = meter(events, { prices });
    assert.equal(bill.estimatedUsd, null);
    assert.ok(bill.knownEstimatedUsd > 0);
    const r = { ...a[0], usage: bill, phases: [{ phase: 'execute', usage: bill }] };
    const s = statistics([r]).current;
    for (const resource of [s.all, s.summary.usage, s.traffic.byRole[0], s.traffic.byPhase[0]]) {
      assert.equal(resource.known.estimatedUsd, spending([r]).known.estimatedUsd);
      assert.equal(resource.missing.estimatedUsd, 1);
      assert.equal(resource.perSuccess.estimatedUsd, null);
    }
    const compared = statistics([r, ...a.slice(1)], b);
    assert.equal(compared.comparisons[0].overall.perSuccess.estimatedUsd, null);
    for (const amount of [-1, 1]) {
      const bad = { ...r, usage: { ...bill, knownEstimatedUsd: amount } };
      assert.equal(statistics([bad]).current.all.known.estimatedUsd, null);
    }
    assert.equal(statistics([{ ...r, prices: undefined }]).current.all.known.estimatedUsd, null);
  }
});

test('final approval after a failure requires a new verified repair, not a second unchanged verdict', () => {
  const item = select(set().rows, 'review');
  const first = {
    confirmed: true,
    receipt: 'completed',
    independent: true,
    verdict: false,
    stable: false,
    afterFailure: false,
    changedAfterFailure: null,
  };
  const second = { ...first, verdict: true, afterFailure: true, changedAfterFailure: false, stable: true };
  const r = item.behavior.review;
  Object.assign(r, {
    first: 'fail',
    firstReviewPassed: false,
    final: 'pass',
    reviewPassed: true,
    rechecks: 0,
    reviews: [first, second],
  });
  assert.throws(() => statistics([item]), /verdict/);
  second.changedAfterFailure = true;
  assert.throws(() => statistics([item]), /verdict/);
  r.rechecks = 1;
  assert.equal(statistics([item]).current.summary.behavior.finalReview.pass, 1);
  first.stable = true;
  assert.throws(() => statistics([item]), /verdict/);
  delete r.reviews;
  const s = statistics([item]).current.summary;
  assert.equal(s.behavior.finalReview.unknown, 1);
  assert.equal(s.counters.rechecks.sum, null);
});

test('an explicit cancelled or failed receipt cannot substantiate a verdict even with a confirmation flag', () => {
  const r = select(set().rows, 'review');
  const record = { verdict: true, independent: true, confirmed: true, stable: true, receipt: 'completed' };
  Object.assign(r.behavior.review, {
    first: 'pass',
    firstReviewPassed: true,
    final: 'pass',
    reviewPassed: true,
    reviews: [record],
  });
  assert.equal(statistics([r]).current.summary.behavior.firstReview.pass, 1);
  for (const receipt of ['cancelled', 'failed', 'error', 'unknown', null]) {
    record.receipt = receipt;
    assert.throws(() => statistics([r]), /verdict/);
  }
  const audit = select(set('a', 1, ['review-clean']).rows, '11');
  audit.audit = { reported: false, agreement: true, reviewerVerdict: true };
  assert.equal(statistics([audit]).current.summary.audit.agreement.unknown, 1);
  audit.behavior.review.reviews = [record];
  assert.throws(() => statistics([audit]), /review verdict/);
  record.receipt = 'completed';
  assert.equal(statistics([audit]).current.summary.audit.agreement.pass, 1);
});

test('missing scopes sort by their original configuration fingerprint even after projection', () => {
  const { manifest, rows } = set('a', 2, ['fix', 'trace']);
  const forward = { current: manifest },
    reverse = { current: { ...manifest, jobs: manifest.jobs.toReversed() } };
  for (const selected of [[], rows.slice(1, 4)]) {
    assert.deepEqual(statistics(selected, [], forward), statistics(selected.toReversed(), [], reverse));
    assert.equal(report(selected, [], forward), report(selected.toReversed(), [], reverse));
  }
});

test('missing child evidence never upgrades a cached audit result, with or without main diagnostics', () => {
  for (const task of ['review-clean', 'review-boundary']) {
    const r = select(set('a', 1, [task]).rows, '01');
    const defect = task === 'review-boundary';
    r.audit = {
      defect,
      independent: true,
      reported: defect,
      detected: defect ? true : null,
      falsePositive: defect ? null : false,
      evidence: true,
      reviewerVerdict: !defect,
      agreement: true,
    };
    const first = {
      receipt: 'completed',
      independent: true,
      confirmed: true,
      stable: true,
      verdict: !defect,
    };
    r.behavior.review.reviews = [first];
    assert.equal(statistics([r]).current.summary.audit.agreement.pass, 1);
    for (const variant of [
      'missing',
      'no-review',
      'no-list',
      'empty',
      'ambiguous',
      'missing-receipt',
      'no-evidence',
    ]) {
      const row = structuredClone(r);
      if (variant === 'missing') delete row.behavior;
      if (variant === 'no-review') delete row.behavior.review;
      if (variant === 'no-list') delete row.behavior.review.reviews;
      if (variant === 'no-evidence') delete row.diagnostics;
      if (['empty', 'no-evidence'].includes(variant)) row.behavior.review.reviews = [];
      if (variant === 'ambiguous') row.behavior.review.reviews[0].verdict = null;
      if (variant === 'missing-receipt') delete row.behavior.review.reviews[0].receipt;
      const a = statistics([row]).current.summary.audit;
      assert.equal(a.evidence.pass, 1);
      assert.equal(a.agreement.unknown, 1);
      assert.equal((defect ? a.reviewerDefects : a.reviewerAlarms).unknown, 1);
      assert.equal((defect ? a.detected : a.falsePositive).known, 1);
    }
    first.verdict = defect;
    assert.throws(() => statistics([r]), /audit verdict/);
  }
});

test('a recheck must have a prior failure even when the summary and the flags agree', () => {
  for (const group of ['review', '00']) {
    const r = select(set().rows, group);
    const review = r.behavior.review;
    const record = {
      verdict: true,
      receipt: 'completed',
      independent: true,
      confirmed: true,
      stable: true,
      afterFailure: true,
      changedAfterFailure: true,
    };
    Object.assign(review, { reviews: [record], rechecks: 1, firstReviewPassed: true, reviewPassed: true });
    if (review.required) Object.assign(review, { first: 'pass', final: 'pass' });
    assert.throws(() => statistics([r]), /review verdict/);
    record.afterFailure = false;
    assert.throws(() => statistics([r]), /review verdict/);
    record.changedAfterFailure = null;
    review.rechecks = 0;
    assert.equal(statistics([r]).current.summary.counters.rechecks.sum, 0);
  }
});
