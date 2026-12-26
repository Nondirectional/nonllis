const FIELDS = ['input', 'cached', 'output', 'reasoning'];

// Only the original self-hosted deployment has a confirmed zero price.
export const freeModel = 'immvira-ai/qwen4-35b-a3b';

// Only model families and provider prefixes known to the benchmark are reportable.
// An arbitrary SSE string can contain credentials or request text.
const allowedBackend = /^(?:(?:immvira-ai|ollama|(?:mac\/)?workbuddy(?:-ai)?|auto|openai)\/)?(?:qwen\d+(?:\.\d+)?-\d+b-a\d+b|deepseek-v\d+(?:\.\d+)?-flash(?:-sg|:\d+)?|hy\d+\.\d+-flash|kimi-k\d+\.\d+-flash|gpt-\d+\.\d+-sol)$/i;
export function backendLabel(value) {
  if (['missing', 'echo', 'conflict', 'redacted'].includes(value)) return value;
  return typeof value === 'string' && value.length <= 120 && allowedBackend.test(value) ? value : 'redacted';
}

// Repeated stream packets describe one request. Conflicting fields must not
// turn into multiple observations or silently select the last model.
export function observeBackend(previous, model, route) {
  if (model === undefined || model === null || model === '') return previous;
  const label = model === route ? 'echo' :
    typeof model === 'string' && allowedBackend.test(model) ? backendLabel(model) : 'redacted';
  return previous === 'missing' || previous === label ? label : 'conflict';
}
export function jobUsage(job, events) {
  return meter(events, { free: job.kind === 'live' && job.model === freeModel, prices: job.prices });
}

const byteFields = ['tools', 'instructions', 'user', 'assistant', 'results', 'other'];
const roles = new Set(['main', 'researcher', 'worker', 'reviewer', 'planner', 'oracle']);
const phases = new Set(['plan', 'clarify', 'execute', 'finish']);

// Keep only counters and known labels. A streaming update may repeat a request ID.
export function requestSizes(events) {
  const requests = new Map();
  for (const { id, role, phase, bytes, backend } of events) {
    if (!id || requests.has(id)) continue;
    const valid = bytes && byteFields.every((key) => Number.isSafeInteger(bytes[key]) && bytes[key] >= 0)
      && byteFields.reduce((sum, key) => sum + bytes[key], 0) === bytes.total;
    requests.set(id, {
      index: requests.size + 1,
      role: roles.has(role) ? role : 'unknown',
      phase: phases.has(phase) ? phase : 'unknown',
      ...(backend === undefined ? {} : { backend: backendLabel(backend) }),
      bytes: valid ? Object.fromEntries(['total', ...byteFields].map((key) => [key, bytes[key]])) : null,
    });
  }
  return [...requests.values()];
}

function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

const tokens = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const observedTotal = Symbol('previously observed request tokens');
const invalidUsage = Symbol('malformed usage packet');
const highest = (...values) => values.reduce((max, n) =>
  n == null ? max : max === null ? n : Math.max(max, n), null);

// A missing field can be an incremental update. An explicitly invalid field
// cannot inherit its old value. Keep only numeric counters and a lower bound.
export function cumulativeUsage(prior, raw, api) {
  const input = api === 'responses' ? 'input_tokens' : 'prompt_tokens';
  const output = api === 'responses' ? 'output_tokens' : 'completion_tokens';
  const has = (object, key) => object != null && Object.hasOwn(object, key);
  const counter = key => tokens(has(raw, key) ? raw[key] : prior?.[key]);
  const current = { [input]: counter(input), [output]: counter(output) };
  current[invalidUsage] = prior?.[invalidUsage] === true || raw?.[invalidUsage] === true ||
    (raw != null && (typeof raw !== 'object' || Array.isArray(raw)));
  for (const [name, field] of [[input, 'cached_tokens'], [output, 'reasoning_tokens']]) {
    const key = name + '_details';
    const invalid = has(raw, key) && (!raw[key] || typeof raw[key] !== 'object' || Array.isArray(raw[key]));
    const changed = has(raw, name) && prior?.[name] != null && prior[name] !== current[name];
    const source = has(raw?.[key], field) || invalid || changed ? raw : prior;
    current[key] = { [field]: tokens(source?.[key]?.[field]) };
  }

  const subtotal = current[input] === null && current[output] === null ? null :
    (current[input] ?? 0) + (current[output] ?? 0);
  const previous = (prior?.[input] ?? 0) + (prior?.[output] ?? 0);
  const total = counter('total_tokens');
  // An exact previous total may be superseded by a growing component.
  // A repeated field must not make a contradictory total disappear.
  const superseded = !has(raw, 'total_tokens') && total !== null &&
    total === previous && subtotal !== null && subtotal > previous;
  if (!superseded && (has(raw, 'total_tokens') || has(prior, 'total_tokens'))) current.total_tokens = total;
  current[observedTotal] = highest(raw?.[observedTotal], prior?.[observedTotal], subtotal, total);
  return current;
}

function parseUsage(raw, api) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const inputDetails = api === 'responses' ? raw.input_tokens_details : raw.prompt_tokens_details;
  const outputDetails = api === 'responses' ? raw.output_tokens_details : raw.completion_tokens_details;
  const input = count(api === 'responses' ? raw.input_tokens : raw.prompt_tokens);
  const output = count(api === 'responses' ? raw.output_tokens : raw.completion_tokens);
  const reported = count(raw.total_tokens);
  const subtotal = input === null && output === null ? null : (input ?? 0) + (output ?? 0);
  // Check each request before aggregation. Another request can hide a bad cache count.
  const cached = count(inputDetails?.cached_tokens);
  return {
    input,
    cached: input !== null && cached !== null && cached <= input ? cached : null,
    output,
    reasoning: count(outputDetails?.reasoning_tokens),
    // A newer cumulative total can include work not yet broken down by the
    // stream. Use the larger observation once and never price the difference.
    knownTotal: highest(raw[observedTotal], reported, subtotal),
    complete: !raw[invalidUsage] && input !== null && output !== null &&
      (!Object.hasOwn(raw, 'total_tokens') || reported === subtotal),
  };
}

function parsePrices(prices) {
  if (!prices || typeof prices !== 'object' || typeof prices.version !== 'string' || !prices.version.trim())
    return null;
  const input = count(prices.input);
  const output = count(prices.output);
  const cached = prices.cached === undefined ? null : count(prices.cached);
  if (input === null || output === null || (prices.cached !== undefined && cached === null)) return null;
  return { input, output, cached };
}

function estimateUsd(counts, rates, partial = false) {
  if (!rates || !counts) return null;
  let input = null;
  if (counts.input !== null) {
    if (rates.cached === null) input = counts.input * rates.input;
    else if (counts.cached !== null && counts.cached <= counts.input)
      input = (counts.input - counts.cached) * rates.input + counts.cached * rates.cached;
  }
  const output = counts.output === null ? null : counts.output * rates.output;
  if (partial ? input === null && output === null : input === null || output === null) return null;
  return count(((input ?? 0) + (output ?? 0)) / 1_000_000);
}

function estimateKnownUsd(records, rates) {
  return records.reduce((sum, record) => {
    const estimate = record.conflict ? null : estimateUsd(record.counts, rates);
    return sum === null || estimate === null ? null : sum + estimate;
  }, 0);
}

function aggregate(records, rates, free, malformed = 0) {
  const known = {};
  const values = {};
  for (const field of FIELDS) {
    const present = records
      .map((record) => record.counts?.[field])
      .filter((value) => value !== null && value !== undefined);
    known[field] = present.length ? present.reduce((sum, value) => sum + value, 0) : null;
    values[field] = records.every(
      (record) => record.counts?.[field] !== null && record.counts?.[field] !== undefined,
    )
      ? known[field]
      : null;
  }
  const complete = malformed === 0 &&
    records.every((record) => !record.conflict && !record.partial && record.counts?.complete);
  values.total = complete ? values.input + values.output : null;
  values.requests = records.length;
  if (malformed) values.malformedEvents = malformed;
  values.complete = complete;
  values.actualUsd = free ? 0 : null;
  values.estimatedUsd = complete ? estimateKnownUsd(records, rates) : null;
  if (rates && values.estimatedUsd === null) {
    const priced = records.map(r => r.conflict ? null : estimateUsd(r.counts, rates, true))
      .filter(n => n !== null);
    if (priced.length) values.knownEstimatedUsd = priced.reduce((sum, n) => sum + n, 0);
  }
  if (!values.complete) {
    const totals = records.map(record => count(record.counts?.knownTotal)).filter(n => n !== null);
    values.known = {
      input: known.input ?? null,
      cached: known.cached ?? null,
      output: known.output ?? null,
      reasoning: known.reasoning ?? null,
      total: totals.length ? totals.reduce((sum, n) => sum + n, 0) : null,
    };
  }
  return values;
}

/**
 * 按本地请求 ID 归并主子线程的最终累计 usage，统一 Responses / Chat 口径并计价。
 * 缓存 token 是输入的子集，推理 token 是输出的子集；缺失字段保留 null，不补零。
 */
export function meter(events, { free = false, prices = null } = {}) {
  if (!Array.isArray(events)) throw new TypeError('meter: events must be an array');
  const rates = parsePrices(prices);
  const requests = new Map();
  let malformed = 0;

  for (const event of events) {
    if (
      !event ||
      typeof event !== 'object' ||
      Array.isArray(event) ||
      typeof event.id !== 'string' ||
      event.id === '' ||
      (event.api !== 'responses' && event.api !== 'chat')
    ) {
      malformed += 1;
      continue;
    }
    const role = roles.has(event.role) ? event.role : 'unknown';
    let record = requests.get(event.id);
    if (!record) {
      record = { api: event.api, role, counts: null, conflict: false };
      requests.set(event.id, record);
    } else if (record.api !== event.api || record.role !== role) {
      record.conflict = true;
    }
    if (event.partial !== undefined) record.partial = event.partial === true;
    record.usage = cumulativeUsage(record.usage, event.usage, event.api);
    record.counts = parseUsage(record.usage, event.api);
  }

  const records = [...requests.values()];
  const byRole = Object.create(null);
  for (const record of records) {
    (byRole[record.role] ??= []).push(record);
  }
  const breakdown = {};
  for (const [role, roleRecords] of Object.entries(byRole)) {
    breakdown[role] = aggregate(roleRecords, rates, free);
  }

  if (records.length === 0 && malformed === 0) {
    return {
      input: 0,
      cached: 0,
      output: 0,
      reasoning: 0,
      total: 0,
      requests: 0,
      complete: true,
      actualUsd: free ? 0 : null,
      estimatedUsd: rates ? 0 : null,
      byRole: breakdown,
    };
  }
  const result = aggregate(records, rates, free, malformed);
  return { ...result, byRole: breakdown };
}

// Callers deduplicate by run and attempt before passing completed rows and
// active snapshots. Missing counts refer to attempts, including partial ones.
export function spending(rows) {
  const fields = ['requests', 'total', 'actualUsd', 'estimatedUsd'];
  const known = Object.fromEntries(fields.map(field => [field, null]));
  const missing = Object.fromEntries(fields.map(field => [field, 0]));
  for (const { usage: u } of rows) {
    for (const field of fields) {
      let value = count(u?.[field]);
      const incomplete = (field === 'total' || field === 'estimatedUsd') && u?.complete === false;
      if (value === null || incomplete || (field === 'requests' && u?.malformedEvents > 0)) {
        missing[field]++;
        if (field === 'total') {
          const partial = ['input', 'output'].map(k => count(u?.known?.[k]) ?? count(u?.[k])).filter(n => n !== null);
          const amounts = [count(u?.known?.total), count(u?.total),
            partial.length ? partial.reduce((sum, n) => sum + n, 0) : null].filter(n => n !== null);
          value = amounts.length ? Math.max(...amounts) : null;
        }
        if (field === 'estimatedUsd') value = count(u?.knownEstimatedUsd) ?? value;
      }
      if (value !== null) known[field] = (known[field] ?? 0) + value;
    }
  }
  return { attempts: rows.length, known, missing };
}
