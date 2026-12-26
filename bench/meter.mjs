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

function parseUsage(raw, api) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const inputDetails = api === 'responses' ? raw.input_tokens_details : raw.prompt_tokens_details;
  const outputDetails = api === 'responses' ? raw.output_tokens_details : raw.completion_tokens_details;
  const input = count(api === 'responses' ? raw.input_tokens : raw.prompt_tokens);
  const output = count(api === 'responses' ? raw.output_tokens : raw.completion_tokens);
  // Check each request before aggregation. Another request can hide a bad cache count.
  const cached = count(inputDetails?.cached_tokens);
  return {
    input,
    cached: input !== null && cached !== null && cached <= input ? cached : null,
    output,
    reasoning: count(outputDetails?.reasoning_tokens),
    complete: input !== null && output !== null,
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

function estimateUsd(counts, rates) {
  if (!rates || !counts || counts.input === null || counts.output === null) return null;
  if (rates.cached === null) {
    return (counts.input * rates.input + counts.output * rates.output) / 1_000_000;
  }
  if (counts.cached === null || counts.cached > counts.input) return null;
  const uncached = counts.input - counts.cached;
  return (uncached * rates.input + counts.cached * rates.cached + counts.output * rates.output) / 1_000_000;
}

function estimateKnownUsd(records, rates) {
  return records.reduce((sum, record) => {
    const estimate = record.conflict ? null : estimateUsd(record.counts, rates);
    return sum === null || estimate === null ? null : sum + estimate;
  }, 0);
}

function aggregate(records, rates, free) {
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
  const complete = records.every((record) => !record.conflict && record.counts?.complete);
  values.total = complete ? values.input + values.output : null;
  values.requests = records.length;
  values.complete = complete;
  values.actualUsd = free ? 0 : null;
  values.estimatedUsd = complete ? estimateKnownUsd(records, rates) : null;
  if (!values.complete) {
    values.known = {
      input: known.input ?? null,
      cached: known.cached ?? null,
      output: known.output ?? null,
      reasoning: known.reasoning ?? null,
      total: known.input !== null && known.output !== null ? known.input + known.output : null,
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
    const role = typeof event.role === 'string' ? event.role : '';
    let record = requests.get(event.id);
    if (!record) {
      record = { api: event.api, role, counts: null, conflict: false };
      requests.set(event.id, record);
    } else if (record.api !== event.api || record.role !== role) {
      record.conflict = true;
    }
    const counts = parseUsage(event.usage, event.api);
    if (counts) record.counts = counts;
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

  if (records.length === 0) {
    return {
      input: 0,
      cached: 0,
      output: 0,
      reasoning: 0,
      total: 0,
      requests: 0,
      complete: malformed === 0,
      actualUsd: free ? 0 : null,
      estimatedUsd: rates && malformed === 0 ? 0 : null,
      byRole: breakdown,
    };
  }
  const result = aggregate(records, rates, free);
  if (malformed > 0) result.complete = false;
  return { ...result, byRole: breakdown };
}
