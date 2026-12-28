// The caller selects protocol 7 rows and deduplicates attempts. No prompt,
// tool content or untrusted error text is needed by either report format.
import { behaviorCounts, outcome } from './behavior.mjs';
import { backendLabel, freeModel, meter, spending } from './meter.mjs';
import { catalogue, getCase } from './cases.mjs';
import { arm } from './groups.mjs';
import { reviewTrigger } from './phases.mjs';
import { auditScore } from './scenario.mjs';
import { digest, liveRoute, retiredModel } from './plan.mjs';

const fixtures = new Map(catalogue(true).map(({ id }) => [id, getCase(id)]));
const hashes = new Map([...fixtures].map(([id, fixture]) => [id, digest(fixture)]));
const names = ['main', 'researcher', 'worker', 'reviewer', 'planner', 'oracle', 'unknown'];
const stages = ['plan', 'clarify', 'execute', 'finish', 'unknown'];
const hidden = new Set(['missing', 'conflict', 'echo', 'redacted']);
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const positive = (n) => count(n) && n > 0;
export const valid = (r) => r.kind === 'live' && ['pass', 'fail', 'timeout'].includes(r.status);
export const ratio = (a, b) => (b > 0 && Number.isFinite(a) ? a / b : null);
export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const entries = (rows, key) => {
  const sets = new Map();
  for (const row of rows) {
    const value = key(row);
    if (!sets.has(value)) sets.set(value, []);
    sets.get(value).push(row);
  }
  return [...sets].sort(([a], [b]) => cmp(a, b));
};
export const distribution = (rows, key) =>
  Object.fromEntries(entries(rows, key).map(([k, v]) => [k, v.length]));
const id = (value) => {
  if (typeof value !== 'string' || !value.trim()) return '?';
  return /^(?:[0-9a-f]{16}|[0-9a-f]{40}|[0-9a-f]{64}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(
    value,
  )
    ? value
    : digest(value).slice(0, 16);
};
const known = (v, values) => (values.includes(v) ? v : '?');
const hour = (r) => {
  if (
    typeof r.startedAt !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.startedAt) ||
    !Number.isFinite(Date.parse(r.startedAt)) ||
    new Date(r.startedAt).toISOString() !== r.startedAt
  )
    return '?';
  return r.startedAt.slice(0, 13) + 'Z';
};
export function identity(r) {
  const fixture = fixtures.get(r.task);
  return {
    run: id(r.runId),
    revision: id(r.revision),
    build: id(r.buildHash),
    route: known(r.model, [liveRoute.model, retiredModel]),
    effort: known(r.effort, [liveRoute.effort]),
    host: known(r.host, ['codex', 'pi']),
    mode: known(r.mode, ['execute', 'full']),
    task: fixture ? r.task : '?',
    category: fixture?.category ?? '?',
    reserved: fixture?.reserved ?? false,
    config: id(r.configHash),
    seed: positive(r.seed) ? r.seed : null,
    rounds: positive(r.rounds) ? r.rounds : null,
  };
}
export function sample(r) {
  const status = known(r.status, ['pass', 'fail', 'timeout', 'error', 'interrupted', 'invalid']);
  const failure = [
    'request-limit',
    'deadline',
    'host-exit',
    'host-spawn',
    'rpc-rejected',
    'unsafe-artifact',
    'runner-error',
    'provider-error',
    'arm-mismatch',
    'child-leak',
    'wrong-effort',
    'wrong-model',
    'response-model',
    'incomplete-stream',
    'unfinished-attempt',
    'request-size',
    'unsupported-route',
    'upstream-error',
  ];
  return {
    ...identity(r),
    round: positive(r.round) ? r.round : null,
    group: r.group,
    attempt: id(r.attemptId),
    status,
    hour: hour(r),
    backend: responseClass(r),
    business: r.diagnostics?.business ?? null,
    format: r.diagnostics?.format ?? null,
    process: r.diagnostics?.process ?? null,
    reasons: r.diagnostics?.reasons ?? [],
    failure:
      failure.includes(r.reason) || (typeof r.reason === 'string' && /^upstream-[1-5]\d\d$/.test(r.reason))
        ? r.reason
        : null,
    requests: count(r.usage?.requests) ? r.usage.requests : null,
    tokens: exact(r.usage) ? r.usage.total : null,
    wallMs: count(r.wallMs) ? r.wallMs : null,
  };
}

const requests = (r) => (Array.isArray(r.requests) ? r.requests : []);
const label = (req) => (req?.backend == null ? 'missing' : backendLabel(req.backend));
// Having one name in an incomplete list is not evidence of a fixed model.
export function responseClass(r) {
  const list = requests(r);
  if (
    !list.length ||
    list.length !== r.usage?.requests ||
    r.usage?.malformedEvents ||
    !list.every((req, i) => req?.index === i + 1)
  )
    return 'unknown';
  const labels = new Set(list.map(label));
  if ([...labels].some((v) => hidden.has(v))) return 'unknown';
  return labels.size === 1 ? [...labels][0] : 'mixed';
}
export function sharedBackend(a, b) {
  const value = responseClass(a);
  return !['unknown', 'mixed'].includes(value) && responseClass(b) === value ? value : null;
}

function counts(rows, read, applies = () => true) {
  const result = { pass: 0, fail: 0, unknown: 0, na: 0 };
  for (const r of rows) {
    const value = read(r);
    result[!applies(r) ? 'na' : value === true ? 'pass' : value === false ? 'fail' : 'unknown']++;
  }
  result.known = result.pass + result.fail;
  result.rate = ratio(result.pass, result.known);
  return result;
}
function quantity(rows, read) {
  const values = rows.map(read).filter(count);
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    sum: values.length ? sum : null,
    known: values.length,
    missing: rows.length - values.length,
    perTask: ratio(sum, values.length),
  };
}
export function timing(rows) {
  const values = rows
      .map((r) => r.wallMs)
      .filter(count)
      .sort((a, b) => a - b),
    n = values.length;
  return {
    known: n,
    missing: rows.length - n,
    min: values[0] ?? null,
    max: values.at(-1) ?? null,
    median: n ? (values[Math.floor(n / 2)] + values[Math.floor((n - 1) / 2)]) / 2 : null,
  };
}

function exact(u) {
  return (
    u?.complete === true &&
    count(u.requests) &&
    !u.malformedEvents &&
    count(u.total) &&
    count(u.input) &&
    count(u.output) &&
    u.total === u.input + u.output &&
    (u.requests > 0 || u.total === 0) &&
    ['input', 'output', 'total'].every((field) => u.known?.[field] == null || u.known[field] <= u[field])
  );
}
// The group does not issue receipts. Validate estimates independently
// against the frozen price table, using the collector's own pricing rules.
function checkedEstimate(u, prices) {
  if (!prices || !Number.isFinite(u.estimatedUsd) || u.estimatedUsd < 0) return null;
  const recalculated = meter(
    [
      {
        id: 'total',
        api: 'responses',
        role: 'main',
        usage: {
          input_tokens: u.input,
          output_tokens: u.output,
          total_tokens: u.total,
          input_tokens_details: { cached_tokens: u.cached },
        },
      },
    ],
    { prices },
  ).estimatedUsd;
  if (recalculated == null || Math.abs(u.estimatedUsd - recalculated) > 1e-10 * recalculated) return null;
  return u.estimatedUsd;
}
// A complete Token count does not guarantee complete pricing. For example,
// with a cache rate and no cache split, the output can still be priced.
// Multi-request totals do not retain the individual cache splits, so retain
// the metered partial amount only within the bounds of the visible usage.
function partialEstimate(u, prices, counts, complete) {
  const value = u.knownEstimatedUsd;
  if (
    !prices ||
    u.estimatedUsd != null ||
    !Number.isFinite(value) ||
    value < 0 ||
    meter([], { prices }).estimatedUsd === null
  )
    return null;
  if (complete && (prices.cached === undefined || u.cached != null)) return null;
  const output = ((counts.output ?? 0) * prices.output) / 1e6;
  const input = ((counts.input ?? 0) * Math.max(prices.input, prices.cached ?? 0)) / 1e6;
  const maximum = complete && u.requests === 1 ? output : output + input;
  if (value > maximum * (1 + 1e-10) || (complete && value < output * (1 - 1e-10))) return null;
  return value;
}
function normalized(row) {
  const { usage: u, prices, model, kind } = row ?? {};
  if (!u) return null;
  // Only a direct request to the confirmed self-hosted deployment has this
  // tariff. A backend label or a missing charge cannot imply a price.
  const actualUsd = kind === 'live' && model === freeModel && u.actualUsd === 0 ? 0 : null;
  if (exact(u))
    return {
      ...u,
      actualUsd,
      estimatedUsd: checkedEstimate(u, prices),
      knownEstimatedUsd: partialEstimate(u, prices, u, true),
    };
  const known = {};
  for (const key of ['input', 'output', 'total', 'cached', 'reasoning']) {
    const observed = [u[key], u.known?.[key]].filter(count);
    if (observed.length) known[key] = Math.max(...observed);
  }
  return {
    ...u,
    known,
    complete: false,
    input: known.input,
    output: known.output,
    total: known.total,
    requests: count(u.requests) ? u.requests : null,
    estimatedUsd: null,
    actualUsd,
    knownEstimatedUsd: partialEstimate(u, prices, known, false),
  };
}

// Keep the metering lower bound. Only complete counters may be divided
// by successes, and failed deliveries and timeouts stay in the numerator.
export function resources(rows, successes = 0) {
  // An absent completion flag, contradictory totals, or a malformed event
  // cannot justify an exact cost even when a numeric total survived.
  const records = rows.map((r) => ({ usage: normalized(r) }));
  const result = spending(records);
  result.perSuccess = {};
  for (const key of ['requests', 'total', 'actualUsd', 'estimatedUsd']) {
    const total = result.known[key];
    result.perSuccess[key] = result.missing[key] || !Number.isFinite(total) ? null : ratio(total, successes);
  }
  for (const field of ['input', 'cached', 'output', 'reasoning']) {
    let missing = 0,
      sum = null;
    for (const { usage: u } of records) {
      const base = field === 'cached' ? 'input' : field === 'reasoning' ? 'output' : null;
      const n = u?.[field] ?? u?.known?.[field],
        max = base && (u?.[base] ?? u?.known?.[base]);
      const present = count(n) && (!base || (count(max) && n <= max));
      if (!present || !count(u?.[field]) || u?.complete !== true) missing++;
      if (present) sum = (sum ?? 0) + n;
    }
    result.known[field] = sum;
    result.missing[field] = missing;
  }
  return result;
}

export function breakdown(rows) {
  const records = rows.flatMap((r) =>
    Array.isArray(r.phases) ? r.phases.map((p) => ({ ...p, prices: r.prices, model: r.model, kind: r.kind })) : [],
  );
  const byPhase = entries(records, (p) => known(p?.phase, stages)).map(([phase, items]) => ({
    phase,
    ...resources(items),
    wall: timing(items),
  }));
  const byRole = names.flatMap((role) => {
    const items = rows
      .filter((r) => Object.hasOwn(r.usage?.byRole ?? {}, role))
      .map((r) => ({ usage: r.usage.byRole[role], prices: r.prices, model: r.model, kind: r.kind }));
    return items.length ? [{ role, ...resources(items) }] : [];
  });
  const reqs = rows.flatMap(requests);
  const requestModels = distribution(reqs, label);
  const incomplete = rows.filter(
    (r) =>
      !count(r.usage?.requests) ||
      requests(r).length !== r.usage.requests ||
      requests(r).some((req, i) => req?.index !== i + 1) ||
      r.usage.malformedEvents,
  ).length;
  const reconcile = (r, parts) => {
    if (!count(r.usage?.requests) || !parts || parts.some((u) => !count(u?.requests))) return false;
    return r.usage.requests === parts.reduce((n, u) => n + u.requests, 0);
  };
  return {
    byPhase,
    byRole,
    requests: reqs.length,
    requestModels,
    invisible: reqs.filter((req) => hidden.has(label(req))).length,
    missingRequests: incomplete,
    missingPhases: rows.filter(
      (r) => !reconcile(r, Array.isArray(r.phases) ? r.phases.map((p) => p?.usage) : null),
    ).length,
    missingRoles: rows.filter((r) => !reconcile(r, r.usage?.byRole && Object.values(r.usage.byRole))).length,
  };
}

// A main answer and a child verdict are separate observations. A retained
// aggregate cannot stand in for a lost child receipt, even on an older build.
function supportedAudit(row) {
  const saved = row.audit;
  const d = arm(row.group).d;
  if (!saved) return { ...row, d };
  const review = row.behavior?.review;
  const history = Array.isArray(review?.reviews) ? review.reviews : [];
  const response = {
    business: row.diagnostics?.business ?? saved.evidence ?? null,
    verdict: typeof saved.reported === 'boolean' ? !saved.reported : null,
  };
  const expected = auditScore(fixtures.get(row.task), response, { reviews: history }, d);
  const contradicts = (k) => saved[k] != null && expected[k] != null && saved[k] !== expected[k];
  if (
    row.caseHash === hashes.get(row.task) &&
    ['defect', 'independent', 'detected', 'falsePositive', 'evidence'].some(contradicts)
  )
    throw Error('Inconsistent audit verdict');
  const witnessed = history[0]?.receipt === 'completed' && typeof expected.reviewerVerdict === 'boolean';
  if (witnessed && (contradicts('reviewerVerdict') || contradicts('agreement')))
    throw Error('Inconsistent audit verdict');
  const reviewerVerdict =
    witnessed && saved.reviewerVerdict === expected.reviewerVerdict ? expected.reviewerVerdict : null;
  const agreement =
    reviewerVerdict != null && saved.agreement === expected.agreement ? expected.agreement : null;
  return { ...row, d, audit: { ...saved, reviewerVerdict, agreement } };
}

function assessment(rows) {
  const audit = rows.filter((r) => fixtures.get(r.task)?.scenario === 'audit').map(supportedAudit);
  const defects = audit.filter((r) => fixtures.get(r.task).expected.verdict === 'FAIL');
  const clean = audit.filter((r) => fixtures.get(r.task).expected.verdict === 'PASS');
  const independent = audit.filter((r) => r.d);
  function score(items, key) {
    const value = counts(items, (r) => r.audit?.[key]);
    return { ...value, eligible: items.length, observedRate: ratio(value.pass, items.length) };
  }
  return {
    attempts: audit.length,
    detected: score(defects, 'detected'),
    falsePositive: score(clean, 'falsePositive'),
    evidence: score(audit, 'evidence'),
    agreement: score(independent, 'agreement'),
    reviewerDefects: counts(
      defects.filter((r) => r.d),
      (r) => (typeof r.audit?.reviewerVerdict === 'boolean' ? !r.audit.reviewerVerdict : null),
    ),
    reviewerAlarms: counts(
      clean.filter((r) => r.d),
      (r) => (typeof r.audit?.reviewerVerdict === 'boolean' ? !r.audit.reviewerVerdict : null),
    ),
  };
}
export const hasFormat = (r) => r.task === 'trace' || !!fixtures.get(r.task)?.expected;
export function quality(rows) {
  const pass = rows.filter((r) => r.status === 'pass').length;
  const timeout = rows.filter((r) => r.status === 'timeout').length;
  const business = counts(rows, (r) => r.diagnostics?.business);
  // Business delivery uses every terminal attempt, including missing answers.
  business.deliveryRate = ratio(business.pass, rows.length);
  return {
    n: rows.length,
    strict: { pass, fail: rows.length - pass - timeout, timeout, rate: ratio(pass, rows.length) },
    business,
    format: counts(rows, (r) => r.diagnostics?.format, hasFormat),
    process: counts(rows, (r) => r.diagnostics?.process),
    wall: timing(rows),
    usage: resources(rows, pass),
  };
}
function reviewConsistency(review) {
  const conflict = () => {
    throw Error('Inconsistent review verdict');
  };
  const history = review.reviews;
  if (
    history !== undefined &&
    (!Array.isArray(history) ||
      history.some(
        (v) =>
          !v ||
          (v.confirmed === true &&
            (v.independent !== true || (Object.hasOwn(v, 'receipt') && v.receipt !== 'completed'))) ||
          (v.verdict != null && (v.confirmed !== true || typeof v.verdict !== 'boolean')),
      ))
  )
    conflict();
  if (history) {
    let failed = false,
      rechecks = 0;
    for (const v of history) {
      if (v.afterFailure === true && !failed) conflict();
      if (v.changedAfterFailure === true) {
        if (v.afterFailure !== true) conflict();
        if (v.verdict != null) rechecks++;
        if (v.verdict === true && v.stable === true) failed = false;
      }
      if (v.verdict === false) failed = true;
    }
    if (review.rechecks !== undefined && review.rechecks !== rechecks) conflict();
  }
  if (!review.required) return;
  for (const [raw, tag] of [
    ['firstReviewPassed', 'first'],
    ['reviewPassed', 'final'],
  ]) {
    if (Object.hasOwn(review, raw) && outcome(review[raw]) !== review[tag]) conflict();
  }
  if (review.reviews === undefined) return;
  if (outcome(history[0]?.verdict) !== review.first) conflict();
  const failure = history.findLastIndex((v) => v.verdict === false);
  if (
    review.final === 'pass' &&
    failure >= 0 &&
    (history.some((v) => v.verdict === false && v.stable === true) ||
      !history
        .slice(failure + 1)
        .some((v) => v.verdict === true && v.afterFailure === true && v.changedAfterFailure === true))
  )
    conflict();
  const last = history.at(-1);
  if (
    review.final === 'pass' &&
    !(last?.verdict === true && last.stable === true && !last.continued && !last.conflictingReceipt)
  )
    conflict();
  if (review.final === 'fail' && !history.some((v) => v.verdict === false)) conflict();
}
function withReviewHistory(rows) {
  return rows.map((row) => {
    const b = row.behavior;
    if (!b) return row;
    const review = b.review;
    if (!review)
      return { ...row, behavior: { ...b, review: { first: 'unknown', final: 'unknown', rechecks: null } } };
    const flags = arm(row.group);
    const current = fixtures.has(row.task) && row.caseHash === hashes.get(row.task);
    if (
      typeof review?.required !== 'boolean' ||
      (review.required && !(flags.w && flags.d)) ||
      (current && review.required !== !!reviewTrigger({ ...row, ...flags })) ||
      [review.first, review.final].some((outcome) => review.required === (outcome === 'na'))
    )
      throw Error('Inconsistent review eligibility');
    reviewConsistency(review);
    if (
      review.reviews !== undefined &&
      !review.reviews.some((v) => v.verdict != null && v.receipt !== 'completed')
    )
      return row;
    // Legacy projections without receipts cannot prove an approval.
    return {
      ...row,
      behavior: {
        ...b,
        review: {
          ...review,
          first: review.required ? 'unknown' : 'na',
          final: review.required ? 'unknown' : 'na',
          rechecks: null,
        },
      },
    };
  });
}
export function measure(rows) {
  const history = withReviewHistory(rows);
  const counters = {};
  for (const key of [
    'requiredApprovals',
    'approvalTurns',
    'finishTurns',
    'extraHelp',
    'simulatedCorrections',
    'userCorrections',
  ])
    counters[key] = quantity(rows, (r) => r.behavior?.[key]);
  counters.rechecks = quantity(history, (r) => r.behavior?.review?.rechecks);
  counters.closeCalls = quantity(rows, (r) => r.workflow?.closeCalls);
  counters.repeatClose = quantity(rows, (r) =>
    count(r.workflow?.closeCalls) ? Math.max(0, r.workflow.closeCalls - 1) : null,
  );
  counters.dispatchAttempts = quantity(rows, (r) => r.dispatch?.attempted);
  counters.dispatchStarted = quantity(rows, (r) => r.dispatch?.started);
  counters.disallowed = quantity(rows, (r) => r.policy?.disallowedRequests);
  counters.disallowedChild = quantity(rows, (r) => r.policy?.disallowedChildRequests);
  counters.rejected = quantity(rows, (r) =>
    Array.isArray(r.project) ? r.project.filter((e) => e.result === 'rejected').length : null,
  );
  return {
    ...quality(rows),
    behavior: behaviorCounts(history),
    counters,
    audit: assessment(rows),
    scope: counts(rows, (r) => r.checks?.scope),
    metadataAllowed: counts(
      rows,
      (r) => r.workflow?.metadataAllowed,
      (r) => !!fixtures.get(r.task)?.scenario,
    ),
    closeReceipts: distribution(
      rows.flatMap((r) => r.workflow?.closeAttempts ?? []),
      (a) => a.result,
    ),
    closeRejections: distribution(
      rows.flatMap((r) => r.workflow?.closeAttempts ?? []).filter((a) => a.result === 'rejected'),
      (a) => a.reason,
    ),
    close: counts(
      rows,
      (r) => r.workflow?.closeSucceeded,
      (r) => r.workflow?.closeCalls !== 0,
    ),
    firstClose: counts(
      rows,
      (r) => r.workflow?.firstCloseSucceeded,
      (r) => r.workflow?.closeCalls !== 0,
    ),
    reasons: distribution(
      rows.flatMap((r) => [...new Set(r.diagnostics?.reasons ?? [])]),
      (code) => code,
    ),
  };
}
export const timeBand = hour;
