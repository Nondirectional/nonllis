import { getCase } from './cases.mjs';

const expected = JSON.parse(/^```json[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(getCase('trace').answer)[1]);

function scanRoots(text) {
  const roots = [];
  const stack = [];
  let quote = false;
  let escape = false;
  for (let pos = 0; pos < text.length; pos++) {
    const ch = text[pos];
    if (quote) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') quote = false;
      continue;
    }
    if (ch === '"') {
      if (stack.length) quote = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      if (stack.length === 0) roots.push({ start: pos, kind: ch });
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      if (!stack.length) return null;
      const open = stack.pop();
      if ((open === '{' && ch !== '}') || (open === '[' && ch !== ']')) return null;
      if (stack.length === 0) roots[roots.length - 1].end = pos + 1;
    }
  }
  return stack.length === 0 && !quote ? roots : null;
}

function diagnoseFields(value) {
  const reasons = [];
  if (value.entry !== expected.entry) reasons.push('entry');
  if (
    !Array.isArray(value.chain) ||
    value.chain.length !== expected.chain.length ||
    value.chain.some((node, index) => node !== expected.chain[index])
  ) {
    reasons.push('chain');
  }
  if (value.signatureFunction !== expected.signatureFunction) reasons.push('signatureFunction');
  const cause = value.cause;
  if (!cause || typeof cause !== 'object' || Array.isArray(cause)) {
    reasons.push('cause.file', 'cause.symbol', 'cause.detail');
  } else {
    if (cause.file !== expected.cause.file) reasons.push('cause.file');
    if (cause.symbol !== expected.cause.symbol) reasons.push('cause.symbol');
    if (cause.detail !== expected.cause.detail) reasons.push('cause.detail');
  }
  return reasons;
}

export function diagnoseTrace(text) {
  if (typeof text !== 'string') {
    return { business: null, format: false, reasons: ['invalid_json'] };
  }
  // An index like chain[0] is prose. Arrays can contain objects but are never answers.
  const objects = scanRoots(text)?.filter((root) => root.kind === '{') ?? [];
  if (objects.length > 1) {
    return { business: null, format: false, reasons: ['ambiguous'] };
  }
  if (objects.length === 0) {
    return { business: null, format: false, reasons: ['invalid_json'] };
  }
  const root = objects[0];
  const candidate = text.slice(root.start, root.end);
  let value;
  try {
    value = JSON.parse(candidate);
  } catch {
    return { business: null, format: false, reasons: ['invalid_json'] };
  }
  // Only the language tag consumes non-JSON whitespace. Bare answers and the
  // end of a fenced body must use the whitespace accepted by JSON.parse.
  const fenced = /^```json([\s\S]*)```$/i.exec(text.trim());
  const body = fenced ? fenced[1].trimStart() : text;
  let format = true;
  try {
    const outer = JSON.parse(body);
    if (!outer || typeof outer !== 'object' || Array.isArray(outer))
      return { business: null, format: false, reasons: ['invalid_json'] };
  } catch {
    format = false;
  }
  const reasons = diagnoseFields(value);
  const business = reasons.length === 0;
  if (!format) reasons.unshift('format');
  return { business, format, reasons };
}
