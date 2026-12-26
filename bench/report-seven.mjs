import { isDeepStrictEqual } from 'node:util';
import { applicable, arm, groups, matchesGroup } from './groups.mjs';
import { getCase, catalogue } from './cases.mjs';
import { liveRoute, plan, preset } from './plan.mjs';
import {
  valid,
  entries,
  cmp,
  identity as profile,
  sample,
  measure,
  quality,
  hasFormat,
  resources,
  breakdown,
  timeBand,
  responseClass,
  sharedBackend,
  distribution,
  ratio,
} from './report-metrics.mjs';
import { renderSeven } from './report-render.mjs';

const identity = (value) => typeof value === 'string' && value.trim().length > 0;
const unique = (rows, value) => new Set(rows.map(value)).size === 1;
export const blockKey = (r) => JSON.stringify([r.task, r.host, r.mode, r.seed, r.round, r.configHash]);

// Rebuild from trusted case definitions and settings. A copied hash alone
// cannot make a different task, budget, tool surface or selection comparable.
function conforming(row) {
  const {
    task,
    host,
    mode,
    kind,
    seed,
    limit,
    timeout,
    endpointHash,
    parallel,
    hosts,
    prices,
    model,
    effort,
    group,
    round,
    rounds,
  } = row;
  if (
    !['revision', 'buildHash', 'runId', 'attemptId', 'configHash', 'caseHash'].every((k) =>
      identity(row[k]),
    ) ||
    !Number.isSafeInteger(round) ||
    !Number.isSafeInteger(rounds) ||
    round < 1 ||
    rounds < round ||
    !Number.isSafeInteger(parallel) ||
    rounds > 2147483647 ||
    !identity(hosts?.node) ||
    !identity(hosts?.[host]) ||
    model !== liveRoute.model ||
    effort !== liveRoute.effort ||
    !groups.includes(group)
  )
    return false;
  try {
    const [expected] = plan([[host, mode, task]], {
      kind,
      model,
      effort,
      seed,
      rounds: 1,
      limit,
      timeout,
      endpointHash,
      parallel,
      hosts,
      prices,
    });
    const flags = arm(group);
    return (
      row.protocol === expected.protocol &&
      row.configHash === expected.configHash &&
      row.caseHash === expected.caseHash &&
      row.w === flags.w &&
      row.d === flags.d &&
      isDeepStrictEqual(row.groups, expected.groups) &&
      row.groups.includes(group) &&
      row.observed?.role === 'main' &&
      row.observed.effort === effort &&
      matchesGroup(row, row.observed)
    );
  } catch {
    return false;
  }
}

export function blocksOf(rows) {
  const blocks = new Map();
  for (const r of rows.filter(valid)) {
    const key = blockKey(r);
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(r);
  }
  const result = new Map();
  for (const [key, block] of [...blocks].sort(([a], [b]) => cmp(a, b))) {
    const first = block[0];
    let expected;
    try {
      expected = applicable(getCase(first.task));
    } catch {
      expected = [];
    }
    const missing = expected.filter((group) => !block.some((r) => r.group === group));
    const complete =
      expected.length === block.length &&
      !missing.length &&
      new Set(block.map((r) => r.attemptId)).size === block.length &&
      ['runId', 'revision', 'buildHash', 'rounds'].every((k) => unique(block, (r) => r[k])) &&
      block.every(conforming);
    result.set(key, { key, rows: block, expected, missing, complete });
  }
  return result;
}

export function pairedBlocks(rows, baseline) {
  const current = blocksOf(rows),
    prior = blocksOf(baseline);
  const result = [];
  for (const key of [...new Set([...current.keys(), ...prior.keys()])].sort()) {
    const now = current.get(key),
      before = prior.get(key);
    const a = now?.rows[0],
      b = before?.rows[0];
    const comparable = !!(
      now?.complete &&
      before?.complete &&
      a.runId !== b.runId &&
      (a.buildHash !== b.buildHash || a.revision !== b.revision) &&
      a.rounds === b.rounds &&
      isDeepStrictEqual(now.expected, before.expected)
    );
    result.push({ key, now, before, comparable });
  }
  return result;
}

// The optional manifest is especially important after a stop: an entire
// missing round leaves no trace in the result log. Never synthesize scores.
const slot = (r) => JSON.stringify([r.configHash, r.round, r.group]);
function coverage(rows, manifest) {
  if (manifest == null) return null;
  const { revision, buildHash, runId, jobs } = manifest;
  if (!Array.isArray(jobs) || !jobs.length || ![revision, buildHash, runId].every(identity))
    throw Error('Invalid benchmark manifest');
  if (jobs.some((j) => !j || typeof j !== 'object')) throw Error('Invalid benchmark manifest');
  const planBySlot = new Map(jobs.map((job) => [slot(job), job]));
  if (
    planBySlot.size !== jobs.length ||
    jobs.some(
      (j) =>
        j.protocol !== 7 ||
        !groups.includes(j.group) ||
        !['live', 'offline'].includes(j.kind) ||
        !positiveRound(j.round) ||
        !positiveRound(j.rounds) ||
        j.round > j.rounds ||
        !identity(j.configHash) ||
        !identity(j.task),
    )
  )
    throw Error('Invalid benchmark manifest');
  const library = new Map(catalogue(true).map((c) => [c.id, c]));
  const blocks = entries(jobs, (j) => j.configHash);
  const seen = new Set();
  for (const [, items] of blocks) {
    const head = items[0];
    const spec = library.get(head.task);
    const name = JSON.stringify([head.host, head.mode, head.task]);
    if (
      !spec ||
      !isDeepStrictEqual(spec.groups, head.groups) ||
      head.rounds !== jobs[0].rounds ||
      head.kind !== jobs[0].kind ||
      seen.has(name) ||
      head.rounds * head.groups.length !== items.length ||
      items.some(
        (j) =>
          j.rounds !== head.rounds ||
          j.kind !== head.kind ||
          j.task !== head.task ||
          j.host !== head.host ||
          j.mode !== head.mode ||
          !isDeepStrictEqual(j.groups, head.groups) ||
          !head.groups.includes(j.group),
      )
    )
      throw Error('Incomplete benchmark manifest');
    seen.add(name);
  }
  if (jobs[0].kind === 'live' && jobs.some((j) => library.get(j.task).reserved)) {
    const full = preset({ full: true });
    if (
      jobs[0].rounds !== full.rounds ||
      blocks.length !== full.blocks.length ||
      full.blocks.some((b) => !seen.has(JSON.stringify(b)))
    )
      throw Error('Incomplete full benchmark manifest');
  }
  const done = new Map();
  for (const row of rows) {
    const key = slot(row),
      job = planBySlot.get(key);
    if (
      !job ||
      Object.entries({ ...job, revision, buildHash, runId }).some(([k, v]) => !isDeepStrictEqual(v, row[k]))
    )
      throw Error('Incompatible benchmark attempt');
    if (valid(row)) done.set(key, (done.get(key) ?? 0) + 1);
  }
  const scheduled = jobs.filter((j) => j.kind === 'live');
  const gaps = scheduled
    .filter((j) => done.get(slot(j)) !== 1)
    .sort((a, b) => cmp(slot(a), slot(b)))
    .map((j) => ({
      ...profile({ ...j, runId, revision, buildHash }),
      group: j.group,
      round: j.round,
      terminal: done.get(slot(j)) ?? 0,
    }));
  const missing = gaps.filter((g) => g.terminal === 0).length;
  return {
    planned: scheduled.length,
    unique: scheduled.length - gaps.length,
    missing,
    duplicate: gaps.length - missing,
    gaps,
  };
}

const indexed = (rows, key, read) => entries(rows, key).map(([label, items]) => ({ label, ...read(items) }));
const seriesKey = (r) =>
  JSON.stringify([r.runId, r.revision, r.buildHash, r.host, r.mode, r.task, r.configHash, r.seed, r.group]);
const sameVersion = (r) => JSON.stringify([r.runId, r.revision, r.buildHash]);
function series(rows) {
  return entries(rows, seriesKey).map(([, items]) => {
    const first = items[0];
    const rounds = new Set(items.map((r) => r.round));
    const complete =
      items.length === first.rounds &&
      rounds.size === first.rounds &&
      unique(items, (r) => r.rounds) &&
      items.every(conforming);
    return { ...profile(first), group: first.group, complete, ...measure(items) };
  });
}
function summarize(rows, manifest) {
  const all = rows.filter((r) => r.kind === 'live'),
    terminal = all.filter(valid);
  const layers = series(terminal);
  const complete = layers.filter((l) => l.complete && l.rounds >= 2);
  const runGroups = entries(all, sameVersion);
  const slices = {
    group: indexed(terminal, (r) => r.group, measure).sort(
      (a, b) => groups.indexOf(a.label) - groups.indexOf(b.label),
    ),
    host: indexed(terminal, (r) => profile(r).host, measure),
    category: indexed(terminal, (r) => profile(r).category, measure),
    round: indexed(
      terminal,
      (r) => (profile(r).rounds && Number.isSafeInteger(r.round) ? r.round : null),
      quality,
    ),
    time: indexed(terminal, timeBand, quality),
    response: indexed(terminal, responseClass, quality),
    set: indexed(terminal, (r) => (profile(r).reserved ? 'reserved' : 'development'), quality),
  };
  const passed = complete.filter((l) => l.n === l.strict.pass).length;
  return {
    offline: rows.filter((r) => r.kind === 'offline').length,
    coverage: coverage(rows, manifest),
    runs: runGroups.map(([, items]) => {
      const { run, revision, build, route, effort } = profile(items[0]);
      return { run, revision, build, route, effort, all: resources(items), ...quality(items.filter(valid)) };
    }),
    all: resources(all),
    traffic: breakdown(all),
    validTraffic: breakdown(terminal),
    excluded: distribution(
      all.filter((r) => !valid(r)),
      (r) => sample(r).status,
    ),
    summary: measure(terminal),
    slices,
    stability: {
      series: layers.length,
      completeRepeated: complete.length,
      allPassed: passed,
      rate: ratio(passed, complete.length),
    },
    layers,
    attempts: all.map(sample),
  };
}

const delta = (after, before) => (Number.isFinite(after) && Number.isFinite(before) ? after - before : null);
function effect(items) {
  const current = quality(items.map((t) => t.a)),
    baseline = quality(items.map((t) => t.b));
  const matched = (field) => {
    const joint = items.filter(({ a, b }) =>
      [a, b].every(
        (r) => (field !== 'format' || hasFormat(r)) && typeof r.diagnostics?.[field] === 'boolean',
      ),
    );
    const pass = (key) => joint.filter((t) => t[key].diagnostics[field]).length;
    return {
      known: joint.length,
      current: pass('a'),
      baseline: pass('b'),
      delta: ratio(pass('a') - pass('b'), joint.length),
    };
  };
  function selected(m) {
    return {
      pass: m.strict.pass,
      business: m.business.pass,
      wallMedian: m.wall.missing ? null : m.wall.median,
      perSuccess: m.usage.perSuccess,
      total: m.usage.missing.total ? null : m.usage.known.total,
    };
  }
  const a = selected(current),
    b = selected(baseline);
  const perSuccess = Object.fromEntries(
    Object.keys(a.perSuccess).map((k) => [k, delta(a.perSuccess[k], b.perSuccess[k])]),
  );
  const wins = items.filter(({ a, b }) => a.status === 'pass' && b.status !== 'pass').length;
  const losses = items.filter(({ a, b }) => a.status !== 'pass' && b.status === 'pass').length;
  return {
    n: items.length,
    current: a,
    baseline: b,
    wins,
    losses,
    strict: ratio(wins - losses, items.length),
    business: ratio(a.business - b.business, items.length),
    process: matched('process'),
    format: matched('format'),
    wallMedian: delta(a.wallMedian, b.wallMedian),
    tokens: delta(a.total, b.total),
    perSuccess,
  };
}
// Split different products before pooling matches across tasks. Round and
// task tables remain available when an aggregate hides opposite directions.
function effects(items) {
  return entries(items, (t) => JSON.stringify([sameVersion(t.a), sameVersion(t.b)])).map(([, list]) => {
    const version = (r) => {
      const { run, revision, build } = profile(r);
      return { run, revision, build };
    };
    return {
      current: version(list[0].a),
      baseline: version(list[0].b),
      overall: effect(list),
      groups: indexed(list, (t) => t.a.group, effect),
      rounds: indexed(list, (t) => t.a.round, effect),
      hosts: indexed(list, (t) => t.a.host, effect),
      categories: indexed(list, (t) => profile(t.a).category, effect),
      tasks: indexed(
        list,
        (t) => [t.a.host, t.a.mode, t.a.task, t.a.configHash, t.a.group].join('/'),
        effect,
      ),
      responses: indexed(
        list.filter((t) => t.backend),
        (t) => t.backend,
        effect,
      ),
      opaqueOrDifferent: list.filter((t) => !t.backend).length,
    };
  });
}
function contrasts(blocks) {
  const output = [];
  for (const [left, right] of [
    ['core', '00'],
    ['10', 'core'],
    ['review', '10'],
    ['11', 'review'],
    ['10', '00'],
    ['01', '00'],
    ['11', '10'],
    ['11', '01'],
  ]) {
    const matches = blocks
      .filter((block) => block?.complete && [left, right].every((g) => block.expected.includes(g)))
      .map((block) => ({
        a: block.rows.find((r) => r.group === left),
        b: block.rows.find((r) => r.group === right),
      }));
    for (const [, items] of entries(matches, (t) => sameVersion(t.a))) {
      const { run, revision, build } = profile(items[0].a);
      output.push({ run, revision, build, label: left + ' − ' + right, ...effect(items) });
    }
  }
  return output;
}
function describe(block) {
  if (!block) return null;
  const first = block.rows[0];
  return {
    ...profile(first),
    round: positiveRound(first.round),
    complete: block.complete,
    missing: block.missing,
    expected: block.expected,
    values: groups.map((group) =>
      block.rows
        .filter((r) => r.group === group)
        .map((r) => ({
          status: r.status,
          process: r.diagnostics?.process ?? null,
        })),
    ),
  };
}
const positiveRound = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);
const sorted = (rows) =>
  rows
    .slice()
    .sort(
      (a, b) =>
        cmp(
          JSON.stringify([blockKey(a), a.group, a.runId, a.attemptId]),
          JSON.stringify([blockKey(b), b.group, b.runId, b.attemptId]),
        ) || cmp(JSON.stringify(a), JSON.stringify(b)),
    );
export function analyzeSeven(rows, baseline = [], manifests = {}) {
  for (const r of [...rows, ...baseline]) {
    if (
      r.kind === 'live' &&
      r.status === 'timeout' &&
      ['process', 'business', 'format'].some((field) => r.diagnostics?.[field] != null)
    )
      throw Error('Inconsistent timeout diagnostics');
  }
  const current = sorted(rows),
    prior = sorted(baseline);
  const pairs = pairedBlocks(current, prior);
  const comparable = pairs.filter((p) => p.comparable);
  const matches = comparable.flatMap((p) =>
    p.now.expected.map((g) => {
      const a = p.now.rows.find((r) => r.group === g),
        b = p.before.rows.find((r) => r.group === g);
      return { a, b, backend: sharedBackend(a, b) };
    }),
  );
  return {
    protocol: 7,
    current: summarize(current, manifests.current),
    baseline: prior.length || manifests.baseline ? summarize(prior, manifests.baseline) : null,
    blocks: pairs.map((p) => ({
      current: describe(p.now),
      baseline: describe(p.before),
      comparable: p.comparable,
    })),
    paired: comparable.length,
    matches: matches.length,
    comparisons: effects(matches),
    contrasts: contrasts(pairs.map((p) => p.now)),
    baselineContrasts: contrasts(pairs.map((p) => p.before)),
  };
}
export const reportSeven = (rows, baseline, manifests) =>
  renderSeven(analyzeSeven(rows, baseline, manifests));
