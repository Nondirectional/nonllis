// Keep CLI accounting identical to the report without bundling private scenarios.
import { freeModel, meter, spending } from './meter.mjs';

export const count = (n) => Number.isSafeInteger(n) && n >= 0;
export const ratio = (a, b) => (b > 0 && Number.isFinite(a) ? a / b : null);

export function exact(u) {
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
